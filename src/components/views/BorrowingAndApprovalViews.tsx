import { ArrowLeft, Check, CheckCircle2, Plus, Search, UserCheck, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../client/api.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { formatTanggalID, getTodayJakartaISO } from '../../shared/businessRules.ts';
import type {
  LaptopRecord,
  PeminjamRecord,
  PengajuanRecord,
  PublicBorrowerOption,
  SafeUser,
  UnitPendidikan,
} from '../../shared/types.ts';
import { ConfirmDialog, EmptyState, LoadingState, Modal, StatusBadge } from '../ui/CommonUI.tsx';

interface EnrichedRequest extends PengajuanRecord {
  nama_peminjam: string;
  tipe_peminjam: string;
  preferred_laptops: Array<{ laptop_id: string; kode_inventaris: string; merek: string; model: string }>;
}

interface PublicRequestReceipt {
  pengajuan_id: string;
  nomor_pengajuan: string;
  nama_peminjam: string;
  nomor_induk: string;
  unit_pendidikan: UnitPendidikan;
  kelas_jabatan: string;
  mata_pelajaran: string;
  keperluan: string;
  tanggal_peminjaman: string;
  mulai_dari_jam: string;
  sampai_jam: string;
  jumlah_laptop: number;
  status_pengajuan: string;
  catatan_persetujuan?: string;
  preferred_laptops?: Array<{ kode_inventaris: string; merek: string; model: string }>;
}

export function BorrowingView({
  user,
  preselectedLaptop,
  onClearPreselected,
  onNotify,
  onBackToCatalog,
}: {
  user: SafeUser | null;
  preselectedLaptop: LaptopRecord | null;
  onClearPreselected: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onBackToCatalog?: () => void;
}) {
  const isPublic = !user;
  const [requests, setRequests] = useState<EnrichedRequest[]>([]);
  const [borrowers, setBorrowers] = useState<PeminjamRecord[]>([]);
  const [availableLaptops, setAvailableLaptops] = useState<LaptopRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(isPublic || Boolean(preselectedLaptop));

  // Public borrower lookup state (NISN/NIP or >=3 chars name)
  const [borrowerQuery, setBorrowerQuery] = useState('');
  const [borrowerMatches, setBorrowerMatches] = useState<PublicBorrowerOption[]>([]);
  const [searchingBorrowers, setSearchingBorrowers] = useState(false);
  const [minCharHint, setMinCharHint] = useState(false);
  const [selectedPublicBorrower, setSelectedPublicBorrower] = useState<PublicBorrowerOption | null>(null);
  const [publicReceipt, setPublicReceipt] = useState<PublicRequestReceipt | null>(null);

  // Public status check state
  const [statusNomor, setStatusNomor] = useState('');
  const [statusNisn, setStatusNisn] = useState('');
  const [statusChecking, setStatusChecking] = useState(false);
  const [statusResult, setStatusResult] = useState<PublicRequestReceipt | null>(null);

  const today = getTodayJakartaISO();
  const [peminjamId, setPeminjamId] = useState(user?.peminjam_id ?? '');
  const [unitPendidikan, setUnitPendidikan] = useState<UnitPendidikan>(
    preselectedLaptop?.unit_kepemilikan ?? (user?.unit_akses === 'SMP' ? 'SMP' : 'SMA')
  );
  const [kelasJabatan, setKelasJabatan] = useState('');
  const [mataPelajaran, setMataPelajaran] = useState('');
  const [keperluan, setKeperluan] = useState('');
  const [tanggalPeminjaman, setTanggalPeminjaman] = useState(today);
  const [mulaiDariJam, setMulaiDariJam] = useState('07:30');
  const [sampaiJam, setSampaiJam] = useState('12:00');
  const [jumlahLaptop, setJumlahLaptop] = useState(1);
  const [selectedLaptopIds, setSelectedLaptopIds] = useState<string[]>(
    preselectedLaptop ? [preselectedLaptop.laptop_id] : []
  );
  const [keterangan, setKeterangan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<EnrichedRequest | null>(null);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      if (isPublic) {
        const catRes = await apiRequest<{ items: LaptopRecord[] }>('/api/catalog?status=TERSEDIA');
        setAvailableLaptops(catRes.data.items);
      } else {
        const [reqRes, borRes, catRes] = await Promise.all([
          apiRequest<EnrichedRequest[]>('/api/requests'),
          apiRequest<PeminjamRecord[]>('/api/borrowers'),
          apiRequest<{ items: LaptopRecord[] }>('/api/catalog?status=TERSEDIA'),
        ]);
        setRequests(reqRes.data);
        setBorrowers(borRes.data);
        setAvailableLaptops(catRes.data.items);
        if (!silent && !peminjamId && borRes.data.length > 0) {
          setPeminjamId(borRes.data[0].peminjam_id);
          setKelasJabatan(borRes.data[0].kelas_jabatan);
        }
      }
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat data pengajuan.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, [isPublic]);

  useRealtimeSync(() => loadData(true));

  useEffect(() => {
    if (preselectedLaptop) {
      setShowForm(true);
      setPublicReceipt(null);
      setUnitPendidikan(preselectedLaptop.unit_kepemilikan);
      setSelectedLaptopIds([preselectedLaptop.laptop_id]);
      setJumlahLaptop(1);
    }
  }, [preselectedLaptop]);

  // Debounced public borrower search (NISN/NIP or >= 3 characters name)
  useEffect(() => {
    const q = borrowerQuery.trim();
    if (!q) {
      setBorrowerMatches([]);
      setMinCharHint(false);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingBorrowers(true);
      try {
        const res = await apiRequest<{ items: PublicBorrowerOption[]; requiresMinChars: boolean }>(
          `/api/public/borrowers/search?q=${encodeURIComponent(q)}`
        );
        setBorrowerMatches(res.data.items);
        setMinCharHint(res.data.requiresMinChars);
      } catch {
        setBorrowerMatches([]);
      } finally {
        setSearchingBorrowers(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [borrowerQuery]);

  const handleSelectPublicBorrower = (option: PublicBorrowerOption) => {
    setSelectedPublicBorrower(option);
    setPeminjamId(option.peminjam_id);
    setUnitPendidikan(option.unit_pendidikan);
    setKelasJabatan(option.kelas_jabatan);
    setBorrowerQuery('');
    setBorrowerMatches([]);
    setMinCharHint(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPublic && !selectedPublicBorrower) {
      onNotify('error', 'Silakan cari dan pilih data peminjam berdasarkan NISN/NIP atau minimal 3 karakter nama.');
      return;
    }

    if (!mulaiDariJam || !sampaiJam || sampaiJam <= mulaiDariJam) {
      onNotify('error', 'Sampai Jam harus lebih akhir dari Mulai Dari Jam pada hari yang sama.');
      return;
    }

    setSubmitting(true);
    try {
      if (isPublic) {
        const res = await apiRequest<PublicRequestReceipt>('/api/public/requests', {
          method: 'POST',
          body: {
            peminjam_id: selectedPublicBorrower!.peminjam_id,
            nomor_induk: selectedPublicBorrower!.nomor_induk,
            unit_pendidikan: unitPendidikan,
            kelas_jabatan: kelasJabatan || selectedPublicBorrower!.kelas_jabatan,
            mata_pelajaran: mataPelajaran,
            keperluan,
            tanggal_peminjaman: tanggalPeminjaman,
            mulai_dari_jam: mulaiDariJam,
            sampai_jam: sampaiJam,
            jumlah_laptop: jumlahLaptop,
            laptop_pilihan_ids: selectedLaptopIds.slice(0, jumlahLaptop),
            keterangan,
            idempotency_key: `PUB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          },
        });
        setPublicReceipt(res.data);
        setStatusNomor(res.data.nomor_pengajuan);
        setStatusNisn(res.data.nomor_induk);
        onNotify('success', `Pengajuan ${res.data.nomor_pengajuan} berhasil dikirim.`);
        setMataPelajaran('');
        setKeperluan('');
        setKeterangan('');
        setSelectedLaptopIds([]);
        onClearPreselected();
      } else {
        await apiRequest('/api/requests', {
          method: 'POST',
          body: {
            peminjam_id: peminjamId,
            unit_pendidikan: unitPendidikan,
            kelas_jabatan: kelasJabatan || 'Guru / Siswa',
            mata_pelajaran: mataPelajaran,
            keperluan,
            tanggal_peminjaman: tanggalPeminjaman,
            mulai_dari_jam: mulaiDariJam,
            sampai_jam: sampaiJam,
            jumlah_laptop: jumlahLaptop,
            laptop_pilihan_ids: selectedLaptopIds.slice(0, jumlahLaptop),
            keterangan,
            idempotency_key: `REQ-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          },
        });
        onNotify('success', 'Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan petugas.');
        setShowForm(false);
        setMataPelajaran('');
        setKeperluan('');
        setKeterangan('');
        setSelectedLaptopIds([]);
        onClearPreselected();
      }
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengirim pengajuan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublicStatusCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusChecking(true);
    try {
      const qs = new URLSearchParams({
        nomor: statusNomor.trim(),
        nomor_induk: statusNisn.trim(),
      });
      const res = await apiRequest<PublicRequestReceipt>(`/api/public/requests/status?${qs.toString()}`);
      setStatusResult(res.data);
    } catch (err) {
      setStatusResult(null);
      onNotify('error', err instanceof Error ? err.message : 'Pengajuan tidak ditemukan.');
    } finally {
      setStatusChecking(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/requests/${cancelTarget.pengajuan_id}/cancel`, { method: 'POST' });
      onNotify('success', `Pengajuan ${cancelTarget.nomor_pengajuan} berhasil dibatalkan.`);
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.');
    } finally {
      setSubmitting(false);
    }
  };

  const togglePreferred = (id: string) => {
    setSelectedLaptopIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= jumlahLaptop) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">
            {isPublic ? 'Formulir Pengajuan Peminjaman Publik' : 'Pengajuan Peminjaman Laptop'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {isPublic
              ? 'Cari peminjam dengan NISN/NIP atau minimal 3 karakter nama, lalu lengkapi jadwal peminjaman tanpa perlu login.'
              : 'Ajukan permohonan peminjaman laptop untuk kegiatan belajar mengajar, ujian, atau tugas sekolah.'}
          </p>
        </div>
        {isPublic ? (
          onBackToCatalog && (
            <button
              type="button"
              onClick={onBackToCatalog}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg self-start whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              Kembali ke Katalog
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => setShowForm(!showForm)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg self-start whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {showForm ? 'Tutup Form Pengajuan' : 'Buat Pengajuan Baru'}
          </button>
        )}
      </div>

      {/* Public Confirmation Receipt */}
      {isPublic && publicReceipt && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
              <div>
                <h2 className="text-base font-bold text-emerald-950">Pengajuan Peminjaman Berhasil Dikirim</h2>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Catat nomor pengajuan Anda di bawah ini untuk verifikasi saat pengambilan perangkat ke petugas.
                </p>
              </div>
            </div>
            <StatusBadge status={publicReceipt.status_pengajuan} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white border border-emerald-200 rounded-lg p-4 text-xs">
            <div>
              <div className="text-slate-500">Nomor Pengajuan</div>
              <div className="font-mono text-sm font-bold text-[#17365D] mt-0.5">{publicReceipt.nomor_pengajuan}</div>
            </div>
            <div>
              <div className="text-slate-500">Peminjam</div>
              <div className="font-semibold text-slate-900 mt-0.5">{publicReceipt.nama_peminjam}</div>
              <div className="font-mono text-slate-500">{publicReceipt.nomor_induk}</div>
            </div>
            <div>
              <div className="text-slate-500">Unit / Mapel / Keperluan</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {publicReceipt.unit_pendidikan} · {publicReceipt.kelas_jabatan}
              </div>
              <div className="text-slate-600">{publicReceipt.mata_pelajaran} — {publicReceipt.keperluan}</div>
            </div>
            <div>
              <div className="text-slate-500">Jadwal (1 Hari) & Jumlah</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                {formatTanggalID(publicReceipt.tanggal_peminjaman)} · {publicReceipt.mulai_dari_jam}–{publicReceipt.sampai_jam} WIB
              </div>
              <div className="text-slate-600">{publicReceipt.jumlah_laptop} unit laptop</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setPublicReceipt(null);
                setSelectedPublicBorrower(null);
                setShowForm(true);
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
            >
              Ajukan Peminjaman Lain
            </button>
            {onBackToCatalog && (
              <button
                type="button"
                onClick={onBackToCatalog}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Kembali ke Katalog Laptop
              </button>
            )}
          </div>
        </div>
      )}

      {showForm && !(isPublic && publicReceipt) && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <h2 className="text-base font-semibold text-[#17365D]">Formulir Pengajuan Peminjaman</h2>

          {/* Public Borrower Lookup (NISN/NIP or >= 3 char name) */}
          {isPublic && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="public-borrower-search" className="text-sm font-semibold text-[#17365D]">
                  1. Identitas Peminjam (Guru / Staf / Siswa)
                </label>
                {selectedPublicBorrower && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPublicBorrower(null);
                      setPeminjamId('');
                      setKelasJabatan('');
                    }}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    Ganti Peminjam
                  </button>
                )}
              </div>

              {selectedPublicBorrower ? (
                <div className="bg-white border border-emerald-300 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 shrink-0">
                      <UserCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-semibold text-slate-900">{selectedPublicBorrower.nama_lengkap}</div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        NISN / NIP: <span className="font-mono font-semibold text-[#17365D]">{selectedPublicBorrower.nomor_induk}</span>{' '}
                        · {selectedPublicBorrower.tipe_peminjam} · Unit {selectedPublicBorrower.unit_pendidikan}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Kelas / Jabatan: {selectedPublicBorrower.kelas_jabatan}
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded self-start">
                    Data Terverifikasi
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="public-borrower-search"
                      type="text"
                      value={borrowerQuery}
                      onChange={(e) => setBorrowerQuery(e.target.value)}
                      placeholder="Masukkan NISN / NIP atau ketik minimal 3 karakter nama..."
                      className="w-full pl-9 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>

                  {minCharHint && (
                    <p className="text-xs text-amber-700">
                      Ketik minimal 3 karakter nama atau masukkan NISN/NIP untuk menampilkan data peminjam.
                    </p>
                  )}

                  {searchingBorrowers && (
                    <p className="text-xs text-slate-500">Mencari data peminjam...</p>
                  )}

                  {!searchingBorrowers && borrowerQuery.trim().length >= 3 && borrowerMatches.length === 0 && (
                    <p className="text-xs text-slate-500">
                      Data peminjam tidak ditemukan. Pastikan NISN/NIP atau ejaan nama Anda sudah terdaftar di sekolah.
                    </p>
                  )}

                  {borrowerMatches.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
                      {borrowerMatches.map((b) => (
                        <button
                          key={b.peminjam_id}
                          type="button"
                          onClick={() => handleSelectPublicBorrower(b)}
                          className="w-full text-left px-4 py-2.5 hover:bg-blue-50 transition-colors flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-sm font-semibold text-slate-900">{b.nama_lengkap}</div>
                            <div className="text-xs text-slate-500">
                              <span className="font-mono font-medium text-[#17365D]">{b.nomor_induk}</span> · {b.tipe_peminjam} ·{' '}
                              {b.kelas_jabatan}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-700 rounded shrink-0">
                            Unit {b.unit_pendidikan}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {!isPublic && user.role_code !== 'PEMINJAM' && (
              <div>
                <label htmlFor="req-borrower" className="block text-sm font-medium text-slate-700 mb-1">
                  Nama Peminjam
                </label>
                <select
                  id="req-borrower"
                  required
                  value={peminjamId}
                  onChange={(e) => {
                    const chosen = borrowers.find((b) => b.peminjam_id === e.target.value);
                    setPeminjamId(e.target.value);
                    if (chosen) {
                      setUnitPendidikan(chosen.unit_pendidikan);
                      setKelasJabatan(chosen.kelas_jabatan);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {borrowers.map((b) => (
                    <option key={b.peminjam_id} value={b.peminjam_id}>
                      {b.nama_lengkap} ({b.unit_pendidikan} · {b.kelas_jabatan})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="req-unit" className="block text-sm font-medium text-slate-700 mb-1">
                Unit Pendidikan
              </label>
              <select
                id="req-unit"
                value={unitPendidikan}
                onChange={(e) => setUnitPendidikan(e.target.value as UnitPendidikan)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="SMA">SMA IT Albashiroh</option>
                <option value="SMP">SMP IT Albashiroh</option>
              </select>
            </div>

            <div>
              <label htmlFor="req-kelas" className="block text-sm font-medium text-slate-700 mb-1">
                Kelas / Jabatan
              </label>
              <input
                id="req-kelas"
                type="text"
                required
                value={kelasJabatan}
                onChange={(e) => setKelasJabatan(e.target.value)}
                placeholder="Contoh: Guru Informatika / XI IPA 1"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="req-mapel" className="block text-sm font-medium text-slate-700 mb-1">
                Mata Pelajaran
              </label>
              <input
                id="req-mapel"
                type="text"
                list="mapel-suggestions"
                required
                value={mataPelajaran}
                onChange={(e) => setMataPelajaran(e.target.value)}
                placeholder="Contoh: Informatika / Matematika / Umum"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
              <datalist id="mapel-suggestions">
                <option value="Informatika / TIK" />
                <option value="Matematika" />
                <option value="IPA (Fisika / Biologi / Kimia)" />
                <option value="IPS (Sejarah / Ekonomi / Geografi)" />
                <option value="Bahasa Indonesia" />
                <option value="Bahasa Inggris" />
                <option value="Bahasa Arab" />
                <option value="Pendidikan Agama Islam" />
                <option value="Tahfidz / Al-Qur'an" />
                <option value="PPKn" />
                <option value="Seni Budaya / Prakarya" />
                <option value="Kegiatan Sekolah / Non-Mapel" />
              </datalist>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="req-keperluan" className="block text-sm font-medium text-slate-700 mb-1">
                Keperluan
              </label>
              <input
                id="req-keperluan"
                type="text"
                required
                value={keperluan}
                onChange={(e) => setKeperluan(e.target.value)}
                placeholder="Contoh: Pembelajaran Kelas / Praktikum Pemrograman Web / Ujian CBT"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="req-qty" className="block text-sm font-medium text-slate-700 mb-1">
                Jumlah Laptop
              </label>
              <input
                id="req-qty"
                type="number"
                min={1}
                max={10}
                required
                value={jumlahLaptop}
                onChange={(e) => setJumlahLaptop(Math.max(1, Number(e.target.value)))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="req-tanggal" className="block text-sm font-medium text-slate-700 mb-1">
                Tanggal Peminjaman
              </label>
              <input
                id="req-tanggal"
                type="date"
                required
                value={tanggalPeminjaman}
                onChange={(e) => setTanggalPeminjaman(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <p className="text-[11px] text-slate-500 mt-1">Hanya berlaku 1 hari pada tanggal tersebut.</p>
            </div>

            <div>
              <label htmlFor="req-jam-mulai" className="block text-sm font-medium text-slate-700 mb-1">
                Mulai Dari Jam
              </label>
              <input
                id="req-jam-mulai"
                type="time"
                required
                value={mulaiDariJam}
                onChange={(e) => setMulaiDariJam(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="req-jam-selesai" className="block text-sm font-medium text-slate-700 mb-1">
                Sampai Jam
              </label>
              <input
                id="req-jam-selesai"
                type="time"
                required
                min={mulaiDariJam}
                value={sampaiJam}
                onChange={(e) => setSampaiJam(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <div className="text-sm font-medium text-slate-700 mb-2">
              Laptop Pilihan (Opsional — maksimal {jumlahLaptop} unit tersedia)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-40 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-lg">
              {availableLaptops.map((l) => {
                const checked = selectedLaptopIds.includes(l.laptop_id);
                return (
                  <label
                    key={l.laptop_id}
                    className={`flex items-center gap-2 p-2 rounded border text-xs cursor-pointer ${
                      checked ? 'bg-blue-50 border-[#2563EB] text-[#17365D]' : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePreferred(l.laptop_id)}
                    />
                    <span className="truncate">
                      <span className="font-mono font-semibold">{l.kode_inventaris}</span> · {l.merek}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="req-note" className="block text-sm font-medium text-slate-700 mb-1">
              Keterangan Tambahan
            </label>
            <textarea
              id="req-note"
              rows={2}
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              placeholder="Catatan ruang penggunaan atau kebutuhan aplikasi khusus (opsional)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                onClearPreselected();
              }}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Mengirim...' : 'Kirim Pengajuan'}
            </button>
          </div>
        </form>
      )}

      {/* Authenticated Request Table OR Public Status Lookup */}
      {isPublic ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#17365D]">Cek Status Pengajuan Saya</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Masukkan nomor pengajuan dan NISN/NIP Anda untuk melihat apakah permohonan sudah disetujui petugas.
            </p>
          </div>
          <form onSubmit={handlePublicStatusCheck} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <input
              type="text"
              required
              value={statusNomor}
              onChange={(e) => setStatusNomor(e.target.value)}
              placeholder="Nomor Pengajuan (mis. REQ-202612-0001)"
              className="sm:col-span-5 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              required
              value={statusNisn}
              onChange={(e) => setStatusNisn(e.target.value)}
              placeholder="NISN / NIP Peminjam"
              className="sm:col-span-5 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <button
              type="submit"
              disabled={statusChecking}
              className="sm:col-span-2 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg disabled:opacity-50"
            >
              {statusChecking ? 'Mencari...' : 'Cek Status'}
            </button>
          </form>

          {statusResult && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
              <div>
                <div className="font-mono font-bold text-[#17365D]">{statusResult.nomor_pengajuan}</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {statusResult.nama_peminjam} · {statusResult.mata_pelajaran} — {statusResult.keperluan}
                </div>
                <div className="text-slate-600 mt-0.5">
                  {formatTanggalID(statusResult.tanggal_peminjaman)} · {statusResult.mulai_dari_jam}–{statusResult.sampai_jam} WIB ·{' '}
                  {statusResult.jumlah_laptop} unit
                </div>
                {statusResult.catatan_persetujuan && (
                  <div className="text-slate-700 mt-1 italic">Catatan Petugas: {statusResult.catatan_persetujuan}</div>
                )}
              </div>
              <StatusBadge status={statusResult.status_pengajuan} />
            </div>
          )}
        </div>
      ) : loading ? (
        <LoadingState message="Memuat daftar pengajuan..." />
      ) : requests.length === 0 ? (
        <EmptyState
          title="Belum ada pengajuan peminjaman"
          description="Klik tombol 'Buat Pengajuan Baru' untuk mengajukan peminjaman laptop."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">No. Pengajuan</th>
                  <th className="py-3 px-4">Peminjam</th>
                  <th className="py-3 px-4">Mata Pelajaran & Keperluan</th>
                  <th className="py-3 px-4">Waktu Peminjaman</th>
                  <th className="py-3 px-4 text-right">Jumlah</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.map((r) => (
                  <tr key={r.pengajuan_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D] whitespace-nowrap">
                      {r.nomor_pengajuan}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.nama_peminjam}</div>
                      <div className="text-xs text-slate-500">
                        Unit {r.unit_pendidikan} · {r.kelas_jabatan}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.mata_pelajaran}</div>
                      <div className="text-xs text-slate-500">{r.keperluan}</div>
                      {r.catatan_persetujuan && (
                        <div className="text-xs text-slate-600 mt-0.5 italic">Catatan: {r.catatan_persetujuan}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                      <div>{formatTanggalID(r.tanggal_peminjaman)}</div>
                      <div className="text-slate-500">{r.mulai_dari_jam} – {r.sampai_jam} WIB</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">{r.jumlah_laptop}</td>
                    <td className="py-3 px-4">
                      <StatusBadge status={r.status_pengajuan} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {r.status_pengajuan === 'MENUNGGU_PERSETUJUAN' &&
                        user &&
                        (user.role_code === 'SUPER_ADMIN' ||
                          (user.role_code === 'PEMINJAM' && r.peminjam_id === user.peminjam_id)) && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(r)}
                            className="px-3 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 whitespace-nowrap"
                          >
                            Batalkan
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Batalkan Pengajuan?"
        message={`Pengajuan ${cancelTarget?.nomor_pengajuan} (${cancelTarget?.mata_pelajaran} — ${cancelTarget?.keperluan}) akan dibatalkan.`}
        confirmLabel="Ya, Batalkan Pengajuan"
        danger
        loading={submitting}
        onConfirm={handleCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}

export function ApprovalView({
  onNotify,
  onApprovedNavigateLoans,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
  onApprovedNavigateLoans: () => void;
}) {
  const [requests, setRequests] = useState<EnrichedRequest[]>([]);
  const [availableLaptops, setAvailableLaptops] = useState<LaptopRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeApprove, setActiveApprove] = useState<EnrichedRequest | null>(null);
  const [chosenIds, setChosenIds] = useState<string[]>([]);
  const [guruMapel, setGuruMapel] = useState('');
  const [approveNote, setApproveNote] = useState('Disetujui untuk kegiatan pembelajaran.');

  const [activeReject, setActiveReject] = useState<EnrichedRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [reqRes, catRes] = await Promise.all([
        apiRequest<EnrichedRequest[]>('/api/requests'),
        apiRequest<{ items: LaptopRecord[] }>('/api/catalog?status=TERSEDIA'),
      ]);
      setRequests(reqRes.data);
      setAvailableLaptops(catRes.data.items);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat daftar persetujuan.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  useRealtimeSync(() => loadData(true));

  const openApproveModal = (req: EnrichedRequest) => {
    setActiveApprove(req);
    const preferredAvailable = req.preferred_laptops
      .map((p) => p.laptop_id)
      .filter((id) => availableLaptops.some((l) => l.laptop_id === id));
    setChosenIds(preferredAvailable.slice(0, req.jumlah_laptop));
    setGuruMapel('');
    setApproveNote('Disetujui dan perangkat dialokasikan.');
  };

  const toggleAllocate = (id: string, max: number) => {
    setChosenIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= max) return prev;
      return [...prev, id];
    });
  };

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeApprove) return;
    if (chosenIds.length !== activeApprove.jumlah_laptop) {
      onNotify('error', `Pilih tepat ${activeApprove.jumlah_laptop} unit laptop untuk dialokasikan.`);
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest(`/api/requests/${activeApprove.pengajuan_id}/approve`, {
        method: 'POST',
        body: {
          laptop_ids: chosenIds,
          nama_guru_mapel: guruMapel,
          catatan_persetujuan: approveNote,
          idempotency_key: `APR-${activeApprove.pengajuan_id}-${Date.now()}`,
        },
      });
      onNotify('success', `Pengajuan ${activeApprove.nomor_pengajuan} disetujui dan transaksi peminjaman dibuat.`);
      setActiveApprove(null);
      await loadData();
      onApprovedNavigateLoans();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyetujui pengajuan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReject) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/requests/${activeReject.pengajuan_id}/reject`, {
        method: 'POST',
        body: { catatan_persetujuan: rejectReason },
      });
      onNotify('success', `Pengajuan ${activeReject.nomor_pengajuan} telah ditolak.`);
      setActiveReject(null);
      setRejectReason('');
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menolak pengajuan.');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingList = requests.filter((r) => r.status_pengajuan === 'MENUNGGU_PERSETUJUAN');
  const processedList = requests.filter((r) => r.status_pengajuan !== 'MENUNGGU_PERSETUJUAN');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#17365D]">Persetujuan Pengajuan Peminjaman</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Tinjau permohonan masuk, periksa ketersediaan unit, dan alokasikan laptop secara aman.
        </p>
      </div>

      {loading ? (
        <LoadingState message="Memuat antrean persetujuan..." />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#17365D]">
                Menunggu Persetujuan ({pendingList.length})
              </h2>
            </div>
            {pendingList.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Tidak ada pengajuan baru yang menunggu persetujuan.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">No. Pengajuan</th>
                      <th className="py-3 px-4">Pemohon</th>
                      <th className="py-3 px-4">Mata Pelajaran & Keperluan</th>
                      <th className="py-3 px-4">Tanggal & Jam</th>
                      <th className="py-3 px-4 text-right">Kebutuhan</th>
                      <th className="py-3 px-4 text-right">Tindakan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingList.map((r) => (
                      <tr key={r.pengajuan_id}>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D] whitespace-nowrap">
                          {r.nomor_pengajuan}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{r.nama_peminjam}</div>
                          <div className="text-xs text-slate-500">
                            Unit {r.unit_pendidikan} · {r.kelas_jabatan}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800">{r.mata_pelajaran}</div>
                          <div className="text-xs text-slate-500">{r.keperluan}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          <div>{formatTanggalID(r.tanggal_peminjaman)}</div>
                          <div className="text-slate-500">{r.mulai_dari_jam} – {r.sampai_jam} WIB</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                          {r.jumlah_laptop} unit
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openApproveModal(r)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Alokasi & Setujui
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveReject(r)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md whitespace-nowrap"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Tolak
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {processedList.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-semibold text-slate-700">Riwayat Keputusan Sebelumnya</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-2.5 px-4">No. Pengajuan</th>
                      <th className="py-2.5 px-4">Pemohon</th>
                      <th className="py-2.5 px-4">Mata Pelajaran</th>
                      <th className="py-2.5 px-4">Keperluan</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Catatan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {processedList.slice(0, 10).map((r) => (
                      <tr key={r.pengajuan_id}>
                        <td className="py-2.5 px-4 font-mono text-xs">{r.nomor_pengajuan}</td>
                        <td className="py-2.5 px-4">{r.nama_peminjam} ({r.unit_pendidikan})</td>
                        <td className="py-2.5 px-4">{r.mata_pelajaran}</td>
                        <td className="py-2.5 px-4">{r.keperluan}</td>
                        <td className="py-2.5 px-4"><StatusBadge status={r.status_pengajuan} /></td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">{r.catatan_persetujuan || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Approve & Allocate Modal */}
      <Modal
        open={Boolean(activeApprove)}
        title={`Alokasi Perangkat — ${activeApprove?.nomor_pengajuan ?? ''}`}
        onClose={() => setActiveApprove(null)}
        maxWidth="max-w-2xl"
      >
        {activeApprove && (
          <form onSubmit={handleApproveSubmit} className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1">
              <div>
                <span className="font-semibold">Pemohon:</span> {activeApprove.nama_peminjam} (Unit {activeApprove.unit_pendidikan} ·{' '}
                {activeApprove.kelas_jabatan})
              </div>
              <div>
                <span className="font-semibold">Mata Pelajaran:</span> {activeApprove.mata_pelajaran} ·{' '}
                <span className="font-semibold">Keperluan:</span> {activeApprove.keperluan} ({formatTanggalID(activeApprove.tanggal_peminjaman)} ·{' '}
                {activeApprove.mulai_dari_jam}–{activeApprove.sampai_jam} WIB)
              </div>
              <div>
                <span className="font-semibold">Jumlah dibutuhkan:</span>{' '}
                <span className="font-mono font-bold text-[#17365D]">{activeApprove.jumlah_laptop} unit</span> (Terpilih:{' '}
                <span className="font-mono font-bold">{chosenIds.length}</span>)
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Pilih Laptop Tersedia untuk Dialokasikan ({chosenIds.length}/{activeApprove.jumlah_laptop})
              </label>
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {availableLaptops.length === 0 ? (
                  <p className="p-4 text-xs text-red-600">Tidak ada laptop berstatus TERSEDIA saat ini.</p>
                ) : (
                  availableLaptops.map((l) => {
                    const selected = chosenIds.includes(l.laptop_id);
                    return (
                      <label
                        key={l.laptop_id}
                        className={`flex items-center justify-between p-3 text-xs cursor-pointer ${
                          selected ? 'bg-blue-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleAllocate(l.laptop_id, activeApprove.jumlah_laptop)}
                          />
                          <div>
                            <span className="font-mono font-semibold text-[#17365D]">{l.kode_inventaris}</span> · {l.merek}{' '}
                            {l.model}
                            <div className="text-slate-500">
                              Unit {l.unit_kepemilikan} · {l.prosesor} · Kondisi {l.kondisi}
                            </div>
                          </div>
                        </div>
                        <StatusBadge status={l.status} />
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="apr-guru" className="block text-sm font-medium text-slate-700 mb-1">
                  Nama Guru Mata Pelajaran (untuk Kartu 7×10 cm)
                </label>
                <input
                  id="apr-guru"
                  type="text"
                  value={guruMapel}
                  onChange={(e) => setGuruMapel(e.target.value)}
                  placeholder="Contoh: Ust. Hendra, S.Kom"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="apr-note" className="block text-sm font-medium text-slate-700 mb-1">
                  Catatan Persetujuan
                </label>
                <input
                  id="apr-note"
                  type="text"
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveApprove(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || chosenIds.length !== activeApprove.jumlah_laptop}
                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Memproses...' : 'Setujui & Buat Transaksi'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reject Modal */}
      <Modal
        open={Boolean(activeReject)}
        title={`Tolak Pengajuan — ${activeReject?.nomor_pengajuan ?? ''}`}
        onClose={() => setActiveReject(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRejectSubmit} className="space-y-4">
          <div>
            <label htmlFor="rej-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Alasan Penolakan (Wajib)
            </label>
            <textarea
              id="rej-reason"
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Jelaskan alasan penolakan pengajuan..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setActiveReject(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
            >
              {submitting ? 'Menolak...' : 'Konfirmasi Penolakan'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
