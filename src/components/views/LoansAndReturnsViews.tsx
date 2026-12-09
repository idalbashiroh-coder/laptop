import { CheckCircle, CheckSquare, ClipboardCheck, Printer, Search } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../client/api.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { F4_PAGE_CONFIG, formatTanggalID, paginateCardsForF4 } from '../../shared/businessRules.ts';
import type { DetailPeminjamanRecord, LaptopCondition, PeminjamanRecord, SafeUser } from '../../shared/types.ts';
import { LoanCardPrintModal, LoanCardsF4PrintModal, type PrintableLoanData } from '../print/LoanCardPrintModal.tsx';
import { EmptyState, LoadingState, Modal, StatusBadge } from '../ui/CommonUI.tsx';

interface EnrichedLoan extends PeminjamanRecord {
  nama_institusi: string;
  nama_peminjam: string;
  kelas_jabatan: string;
  mata_pelajaran: string;
  keperluan: string;
  tanggal_peminjaman?: string;
  mulai_dari_jam?: string;
  sampai_jam?: string;
  nama_petugas: string;
  kelengkapan_serah: string[];
  items: Array<
    DetailPeminjamanRecord & {
      merek: string;
      model: string;
      prosesor: string;
      ram: string;
    }
  >;
}

export function LoanManagementView({
  user,
  onNotify,
}: {
  user: SafeUser;
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [loans, setLoans] = useState<EnrichedLoan[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [handoverTarget, setHandoverTarget] = useState<EnrichedLoan | null>(null);
  const [handoverDate, setHandoverDate] = useState(new Date().toISOString().slice(0, 10));
  const [guruMapel, setGuruMapel] = useState('');
  const [accessories, setAccessories] = useState<string[]>(['Charger', 'Tas Laptop']);
  const [handoverNote, setHandoverNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [printLoan, setPrintLoan] = useState<PrintableLoanData | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedLoanIds, setSelectedLoanIds] = useState<string[]>([]);
  const [batchPrintLoans, setBatchPrintLoans] = useState<PrintableLoanData[] | null>(null);

  const toPrintableLoan = (loan: EnrichedLoan): PrintableLoanData => ({
    nomor_transaksi: loan.nomor_transaksi,
    nama_institusi: loan.nama_institusi,
    nama_peminjam: loan.nama_peminjam,
    unit_pendidikan: loan.unit_pendidikan,
    kelas_jabatan: loan.kelas_jabatan,
    mata_pelajaran: loan.mata_pelajaran,
    keperluan: loan.keperluan,
    tanggal_peminjaman: loan.tanggal_peminjaman,
    mulai_dari_jam: loan.mulai_dari_jam,
    sampai_jam: loan.sampai_jam,
    tanggal_serah_terima: loan.tanggal_serah_terima || loan.created_at,
    tanggal_rencana_kembali: loan.tanggal_rencana_kembali,
    nama_guru_mapel: loan.nama_guru_mapel,
    nama_petugas: loan.nama_petugas,
    items: loan.items.map((i) => ({
      kode_inventaris: i.kode_inventaris,
      merek: i.merek,
      model: i.model,
    })),
  });

  const loadLoans = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<EnrichedLoan[]>('/api/loans');
      setLoans(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat data peminjaman.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadLoans(false);
  }, []);

  useRealtimeSync(() => loadLoans(true));

  const openHandover = (loan: EnrichedLoan) => {
    setHandoverTarget(loan);
    setHandoverDate(new Date().toISOString().slice(0, 10));
    setGuruMapel(loan.nama_guru_mapel || '');
    setAccessories(loan.kelengkapan_serah.length ? loan.kelengkapan_serah : ['Charger', 'Tas Laptop']);
    setHandoverNote('');
  };

  const handleHandoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/loans/${handoverTarget.peminjaman_id}/handover`, {
        method: 'POST',
        body: {
          tanggal_serah_terima: handoverDate,
          nama_guru_mapel: guruMapel,
          kelengkapan_serah: accessories,
          catatan_serah: handoverNote,
        },
      });
      onNotify('success', `Serah terima ${handoverTarget.nomor_transaksi} berhasil dicatat.`);
      setHandoverTarget(null);
      await loadLoans();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mencatat serah terima.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleAccessory = (item: string) => {
    setAccessories((prev) => (prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]));
  };

  const filtered = loans.filter((l) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      l.nomor_transaksi.toLowerCase().includes(q) ||
      l.nama_peminjam.toLowerCase().includes(q) ||
      l.items.some((i) => i.kode_inventaris.toLowerCase().includes(q))
    );
  });

  const canManage = user.role_code === 'SUPER_ADMIN' || user.role_code === 'PETUGAS';

  const filteredIds = filtered.map((l) => l.peminjaman_id);
  const selectedFilteredCount = filteredIds.filter((id) => selectedLoanIds.includes(id)).length;
  const allFilteredSelected = filteredIds.length > 0 && selectedFilteredCount === filteredIds.length;
  const selectedLoans = loans.filter((l) => selectedLoanIds.includes(l.peminjaman_id));
  const selectedF4SheetCount = paginateCardsForF4(selectedLoans, F4_PAGE_CONFIG.cardsPerPage).length;

  const toggleLoanSelection = (loanId: string) => {
    setSelectedLoanIds((prev) =>
      prev.includes(loanId) ? prev.filter((id) => id !== loanId) : [...prev, loanId]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedLoanIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedLoanIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedLoanIds([]);
  };

  const openBatchPrintF4 = () => {
    if (selectedLoans.length === 0) {
      onNotify('error', 'Pilih minimal satu kartu peminjaman untuk dicetak ke kertas F4.');
      return;
    }
    setBatchPrintLoans(selectedLoans.map(toPrintableLoan));
  };

  const isPrintModalOpen = Boolean(printLoan || (batchPrintLoans && batchPrintLoans.length > 0));

  return (
    <>
      <div className={isPrintModalOpen ? 'space-y-6 no-print' : 'space-y-6'}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#17365D]">Peminjaman & Serah Terima</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Catat serah terima perangkat, pantau status transaksi aktif, dan cetak kartu bukti peminjaman 7 × 10 cm atau cetak banyak dalam kertas F4.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                aria-label="Cari nomor transaksi atau peminjam"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari no. transaksi / peminjam..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
            {!selectionMode ? (
              <button
                type="button"
                onClick={() => setSelectionMode(true)}
                disabled={filtered.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap disabled:opacity-50"
              >
                <CheckSquare className="w-4 h-4" />
                Pilih Kartu Cetak F4
              </button>
            ) : (
              <button
                type="button"
                onClick={exitSelectionMode}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                Batal Pilih Kartu
              </button>
            )}
          </div>
        </div>

        {selectionMode && (
          <div className="bg-blue-50/70 border border-[#17365D]/25 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-sm text-[#17365D]">
              <span className="font-bold tabular-nums">{selectedLoans.length} kartu dipilih</span>
              <span className="text-xs text-slate-600 ml-2">
                ({selectedF4SheetCount} lembar F4 · maks. {F4_PAGE_CONFIG.cardsPerPage} kartu/lembar)
              </span>
            </div>
            <div className="flex items-center flex-wrap gap-2">
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                disabled={filtered.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap disabled:opacity-50"
              >
                {allFilteredSelected ? 'Batal Pilih Semua' : `Pilih Semua (${filtered.length})`}
              </button>
              <button
                type="button"
                onClick={openBatchPrintF4}
                disabled={selectedLoans.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                Cetak Terpilih (F4){selectedLoans.length > 0 ? ` · ${selectedLoans.length}` : ''}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <LoadingState message="Memuat transaksi peminjaman..." />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Belum ada transaksi peminjaman"
            description="Transaksi peminjaman akan dibuat secara otomatis setelah pengajuan disetujui petugas."
          />
        ) : (
          <div className="space-y-4">
            {filtered.map((loan) => {
              const awaitingHandover = loan.items.some((i) => i.status_item === 'DIPESAN');
              const isSelected = selectedLoanIds.includes(loan.peminjaman_id);
              return (
                <div
                  key={loan.peminjaman_id}
                  className={`bg-white rounded-lg p-5 border transition-colors ${
                    selectionMode && isSelected
                      ? 'border-[#17365D] ring-1 ring-[#17365D]/30 bg-blue-50/15'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-100">
                    <div className="flex items-start gap-3">
                      {selectionMode && (
                        <label className="pt-0.5 inline-flex items-center cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            aria-label={`Pilih kartu ${loan.nomor_transaksi} — ${loan.nama_peminjam}`}
                            checked={isSelected}
                            onChange={() => toggleLoanSelection(loan.peminjaman_id)}
                            className="w-4 h-4 rounded border-slate-300 text-[#17365D] focus:ring-[#2563EB]"
                          />
                        </label>
                      )}
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono text-sm font-bold text-[#17365D]">{loan.nomor_transaksi}</span>
                          <StatusBadge status={loan.status_transaksi} />
                          <span className="text-xs text-slate-500">Unit {loan.unit_pendidikan}</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 mt-1">
                          {loan.nama_peminjam} <span className="font-normal text-slate-500">({loan.kelas_jabatan})</span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Mapel: {loan.mata_pelajaran} · Keperluan: {loan.keperluan} · Jadwal:{' '}
                          <span className="font-mono tabular-nums">
                            {formatTanggalID(loan.tanggal_peminjaman || loan.tanggal_rencana_kembali)}
                            {loan.mulai_dari_jam && loan.mulai_dari_jam !== '-' ? ` (${loan.mulai_dari_jam}–${loan.sampai_jam} WIB)` : ''}
                          </span>{' '}
                          · Serah Terima:{' '}
                          <span className="font-mono tabular-nums">
                            {loan.tanggal_serah_terima ? formatTanggalID(loan.tanggal_serah_terima) : 'Menunggu pengambilan'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {canManage && awaitingHandover && loan.status_transaksi === 'AKTIF' && (
                        <button
                          type="button"
                          onClick={() => openHandover(loan)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
                        >
                          <ClipboardCheck className="w-4 h-4" />
                          Proses Serah Terima
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPrintLoan(toPrintableLoan(loan))}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        <Printer className="w-4 h-4" />
                        Kartu 7×10 cm
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {loan.items.map((item) => (
                      <div
                        key={item.detail_peminjaman_id}
                        className="p-2.5 rounded border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-mono font-semibold text-[#17365D]">{item.kode_inventaris}</div>
                          <div className="text-slate-600">
                            {item.merek} {item.model}
                          </div>
                        </div>
                        <StatusBadge status={item.status_item} />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Handover Modal */}
      <Modal
        open={Boolean(handoverTarget)}
        title={`Serah Terima Perangkat — ${handoverTarget?.nomor_transaksi ?? ''}`}
        onClose={() => setHandoverTarget(null)}
        maxWidth="max-w-lg"
      >
        {handoverTarget && (
          <form onSubmit={handleHandoverSubmit} className="space-y-4">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
              Peminjam: <span className="font-semibold">{handoverTarget.nama_peminjam}</span> ·{' '}
              {handoverTarget.items.length} unit laptop ({handoverTarget.items.map((i) => i.kode_inventaris).join(', ')})
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ho-date" className="block text-sm font-medium text-slate-700 mb-1">
                  Tanggal Serah Terima
                </label>
                <input
                  id="ho-date"
                  type="date"
                  required
                  value={handoverDate}
                  onChange={(e) => setHandoverDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="ho-guru" className="block text-sm font-medium text-slate-700 mb-1">
                  Guru Mata Pelajaran
                </label>
                <input
                  id="ho-guru"
                  type="text"
                  value={guruMapel}
                  onChange={(e) => setGuruMapel(e.target.value)}
                  placeholder="Nama guru pengampu"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-700 mb-1.5">Kelengkapan yang Diserahkan</span>
              <div className="flex flex-wrap gap-2">
                {['Charger', 'Tas Laptop', 'Mouse Wireless', 'Kabel HDMI / Dongle'].map((acc) => (
                  <label key={acc} className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-md text-xs bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={accessories.includes(acc)}
                      onChange={() => toggleAccessory(acc)}
                    />
                    {acc}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="ho-note" className="block text-sm font-medium text-slate-700 mb-1">
                Catatan Serah Terima
              </label>
              <textarea
                id="ho-note"
                rows={2}
                value={handoverNote}
                onChange={(e) => setHandoverNote(e.target.value)}
                placeholder="Kondisi fisik awal atau catatan khusus"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setHandoverTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
              >
                {submitting ? 'Menyimpan...' : 'Konfirmasi Serah Terima'}
              </button>
            </div>
          </form>
        )}
      </Modal>
      </div>

      <LoanCardPrintModal loan={printLoan} onClose={() => setPrintLoan(null)} />
      <LoanCardsF4PrintModal loans={batchPrintLoans} onClose={() => setBatchPrintLoans(null)} />
    </>
  );
}

interface ReturnHeaderView {
  pengembalian_id: string;
  nomor_pengembalian: string;
  nomor_transaksi: string;
  nama_peminjam: string;
  unit_pendidikan: string;
  tanggal_pengembalian: string;
  status_pengembalian: string;
  catatan_umum: string;
  details: Array<{
    detail_pengembalian_id: string;
    kode_inventaris: string;
    merek: string;
    model: string;
    kondisi_saat_kembali: string;
    status_pemeriksaan: string;
    tindak_lanjut_status: string;
    catatan_kerusakan: string;
  }>;
}

interface ReturnItemFormState {
  selected: boolean;
  kondisi_saat_kembali: LaptopCondition;
  status_pemeriksaan: 'LAYAK' | 'PERLU_PEMELIHARAAN' | 'RUSAK';
  kelengkapan_kembali: string[];
  catatan_kerusakan: string;
  foto_kondisi_url: string;
}

export function ReturnView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [openLoans, setOpenLoans] = useState<EnrichedLoan[]>([]);
  const [returns, setReturns] = useState<ReturnHeaderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [selectedLoan, setSelectedLoan] = useState<EnrichedLoan | null>(null);
  const [returnDate, setReturnDate] = useState(new Date().toISOString().slice(0, 10));
  const [generalNote, setGeneralNote] = useState('');
  const [itemStates, setItemStates] = useState<Record<string, ReturnItemFormState>>({});
  const [submitting, setSubmitting] = useState(false);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [loanRes, retRes] = await Promise.all([
        apiRequest<EnrichedLoan[]>('/api/loans'),
        apiRequest<ReturnHeaderView[]>('/api/returns'),
      ]);
      setOpenLoans(
        loanRes.data.filter((l) => l.status_transaksi === 'AKTIF' || l.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN')
      );
      setReturns(retRes.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat data pengembalian.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  useRealtimeSync(() => loadData(true));

  const openReturnModal = (loan: EnrichedLoan) => {
    setSelectedLoan(loan);
    setReturnDate(new Date().toISOString().slice(0, 10));
    setGeneralNote('');
    const map: Record<string, ReturnItemFormState> = {};
    for (const item of loan.items) {
      if (item.status_item !== 'DIKEMBALIKAN') {
        map[item.detail_peminjaman_id] = {
          selected: true,
          kondisi_saat_kembali: 'BAIK',
          status_pemeriksaan: 'LAYAK',
          kelengkapan_kembali: ['Charger', 'Tas Laptop'],
          catatan_kerusakan: '',
          foto_kondisi_url: '',
        };
      }
    }
    setItemStates(map);
  };

  const handlePhotoUpload = (detailId: string, file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_800_000) {
      onNotify('error', 'Ukuran foto kondisi maksimal 1,8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      setItemStates((prev) => ({
        ...prev,
        [detailId]: { ...prev[detailId], foto_kondisi_url: dataUrl },
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLoan) return;
    const chosenItems = Object.entries(itemStates)
      .filter(([, st]) => st.selected)
      .map(([detailId, st]) => ({
        detail_peminjaman_id: detailId,
        kondisi_saat_kembali: st.kondisi_saat_kembali,
        status_pemeriksaan: st.status_pemeriksaan,
        kelengkapan_kembali: st.kelengkapan_kembali,
        ada_kerusakan: st.status_pemeriksaan !== 'LAYAK',
        catatan_kerusakan: st.catatan_kerusakan,
        foto_kondisi_url: st.foto_kondisi_url,
      }));

    if (chosenItems.length === 0) {
      onNotify('error', 'Pilih minimal satu laptop yang dikembalikan.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/returns/process', {
        method: 'POST',
        body: {
          peminjaman_id: selectedLoan.peminjaman_id,
          tanggal_pengembalian: returnDate,
          catatan_umum: generalNote,
          items: chosenItems,
          idempotency_key: `RET-${selectedLoan.peminjaman_id}-${Date.now()}`,
        },
      });
      onNotify('success', `Pengembalian ${chosenItems.length} unit laptop berhasil diproses.`);
      setSelectedLoan(null);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memproses pengembalian.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredOpenLoans = openLoans.filter((l) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return l.nomor_transaksi.toLowerCase().includes(q) || l.nama_peminjam.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Pengembalian & Pemeriksaan Kondisi</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Mendukung pengembalian penuh maupun bertahap (sebagian) dengan pemeriksaan kelayakan perangkat.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            aria-label="Cari nomor transaksi pengembalian"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari no. transaksi..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState message="Memuat daftar pengembalian..." />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-[#17365D]">
                Transaksi Belum Selesai ({filteredOpenLoans.length})
              </h2>
            </div>
            {filteredOpenLoans.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Tidak ada transaksi aktif yang menunggu pengembalian.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredOpenLoans.map((loan) => {
                  const unreturned = loan.items.filter((i) => i.status_item !== 'DIKEMBALIKAN');
                  return (
                    <div key={loan.peminjaman_id} className="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#17365D]">{loan.nomor_transaksi}</span>
                          <StatusBadge status={loan.status_transaksi} />
                        </div>
                        <div className="text-sm font-medium text-slate-900 mt-1">
                          {loan.nama_peminjam} · Unit {loan.unit_pendidikan}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Belum dikembalikan ({unreturned.length} unit):{' '}
                          <span className="font-mono font-medium text-slate-700">
                            {unreturned.map((u) => u.kode_inventaris).join(', ')}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openReturnModal(loan)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg self-start whitespace-nowrap"
                      >
                        <CheckCircle className="w-4 h-4" />
                        Periksa & Terima Kembali
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-700">Riwayat Pengembalian Tercatat</h2>
            </div>
            {returns.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">Belum ada riwayat pengembalian.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">No. Pengembalian</th>
                      <th className="py-3 px-4">No. Transaksi</th>
                      <th className="py-3 px-4">Peminjam</th>
                      <th className="py-3 px-4">Tanggal</th>
                      <th className="py-3 px-4">Perangkat & Hasil</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {returns.map((ret) => (
                      <tr key={ret.pengembalian_id}>
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D]">{ret.nomor_pengembalian}</td>
                        <td className="py-3 px-4 font-mono text-xs">{ret.nomor_transaksi}</td>
                        <td className="py-3 px-4">{ret.nama_peminjam} ({ret.unit_pendidikan})</td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums">{formatTanggalID(ret.tanggal_pengembalian)}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {ret.details.map((d) => `${d.kode_inventaris} (${d.status_pemeriksaan})`).join(', ')}
                        </td>
                        <td className="py-3 px-4"><StatusBadge status={ret.status_pengembalian} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Return Inspection Modal */}
      <Modal
        open={Boolean(selectedLoan)}
        title={`Pemeriksaan Pengembalian — ${selectedLoan?.nomor_transaksi ?? ''}`}
        onClose={() => setSelectedLoan(null)}
        maxWidth="max-w-3xl"
      >
        {selectedLoan && (
          <form onSubmit={handleReturnSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ret-date" className="block text-sm font-medium text-slate-700 mb-1">
                  Tanggal Pengembalian
                </label>
                <input
                  id="ret-date"
                  type="date"
                  required
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="ret-note" className="block text-sm font-medium text-slate-700 mb-1">
                  Catatan Umum
                </label>
                <input
                  id="ret-note"
                  type="text"
                  value={generalNote}
                  onChange={(e) => setGeneralNote(e.target.value)}
                  placeholder="Catatan serah terima kembali"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-semibold text-[#17365D]">
                Daftar Laptop yang Dikembalikan (Centang untuk pengembalian bertahap/penuh)
              </div>
              {selectedLoan.items
                .filter((i) => i.status_item !== 'DIKEMBALIKAN')
                .map((item) => {
                  const st = itemStates[item.detail_peminjaman_id];
                  if (!st) return null;
                  return (
                    <div key={item.detail_peminjaman_id} className="p-4 border border-slate-200 rounded-lg bg-slate-50 space-y-3">
                      <label className="flex items-center justify-between cursor-pointer">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={st.selected}
                            onChange={(e) =>
                              setItemStates((prev) => ({
                                ...prev,
                                [item.detail_peminjaman_id]: { ...st, selected: e.target.checked },
                              }))
                            }
                          />
                          <span className="font-mono text-sm font-bold text-[#17365D]">{item.kode_inventaris}</span>
                          <span className="text-sm text-slate-700">{item.merek} {item.model}</span>
                        </div>
                      </label>

                      {st.selected && (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">Hasil Pemeriksaan</label>
                            <select
                              value={st.status_pemeriksaan}
                              onChange={(e) =>
                                setItemStates((prev) => ({
                                  ...prev,
                                  [item.detail_peminjaman_id]: {
                                    ...st,
                                    status_pemeriksaan: e.target.value as ReturnItemFormState['status_pemeriksaan'],
                                    kondisi_saat_kembali: e.target.value === 'RUSAK' ? 'RUSAK' : st.kondisi_saat_kembali,
                                  },
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="LAYAK">Layak (Kembali TERSEDIA)</option>
                              <option value="PERLU_PEMELIHARAAN">Perlu Pemeliharaan</option>
                              <option value="RUSAK">Rusak</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">Kondisi Fisik</label>
                            <select
                              value={st.kondisi_saat_kembali}
                              onChange={(e) =>
                                setItemStates((prev) => ({
                                  ...prev,
                                  [item.detail_peminjaman_id]: {
                                    ...st,
                                    kondisi_saat_kembali: e.target.value as LaptopCondition,
                                  },
                                }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="BAIK">Baik</option>
                              <option value="CUKUP">Cukup</option>
                              <option value="RUSAK">Rusak</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">Foto Kondisi (Opsional)</label>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => handlePhotoUpload(item.detail_peminjaman_id, e.target.files?.[0])}
                              className="w-full text-xs text-slate-600"
                            />
                          </div>

                          <div className="md:col-span-3">
                            <input
                              type="text"
                              value={st.catatan_kerusakan}
                              onChange={(e) =>
                                setItemStates((prev) => ({
                                  ...prev,
                                  [item.detail_peminjaman_id]: { ...st, catatan_kerusakan: e.target.value },
                                }))
                              }
                              placeholder="Catatan pemeriksaan / kelengkapan aksesori / kerusakan jika ada"
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setSelectedLoan(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
              >
                {submitting ? 'Memproses...' : 'Simpan Pemeriksaan & Pengembalian'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
