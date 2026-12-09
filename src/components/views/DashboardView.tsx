import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../client/api.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { formatTanggalID, formatWaktuID } from '../../shared/businessRules.ts';
import type { SafeUser } from '../../shared/types.ts';
import { LoadingState, StatusBadge } from '../ui/CommonUI.tsx';

interface DashboardData {
  role: string;
  unitScope: string;
  stats: {
    totalLaptop: number;
    tersedia: number;
    dipesan: number;
    dipinjam: number;
    pemeliharaan: number;
    rusak: number;
    nonaktif: number;
  };
  counts: {
    pengajuanMenunggu: number;
    pengajuanDisetujui: number;
    totalPengajuan: number;
    peminjamanAktif: number;
    perluSerahTerima: number;
    totalPengembalian: number;
    perluPemeriksaan: number;
    unreadNotifications: number;
  };
  unitComparison: {
    SMP: { total: number; tersedia: number; dipinjam: number; pemeliharaan: number };
    SMA: { total: number; tersedia: number; dipinjam: number; pemeliharaan: number };
  };
  monthlySeries: Array<{ bulan: string; jumlahPeminjaman: number; unitSmp: number; unitSma: number }>;
  recentLogs: Array<{ log_id: string; username: string; aksi: string; detail: string; waktu: string }>;
  activeLoans: Array<{
    peminjaman_id: string;
    nomor_transaksi: string;
    nama_peminjam: string;
    unit_pendidikan: string;
    tanggal_rencana_kembali: string;
    status_transaksi: string;
  }>;
  pendingRequests: Array<{
    pengajuan_id: string;
    nomor_pengajuan: string;
    nama_peminjam: string;
    unit_pendidikan: string;
    mata_pelajaran: string;
    keperluan: string;
    jumlah_laptop: number;
    tanggal_peminjaman: string;
    mulai_dari_jam: string;
    sampai_jam: string;
  }>;
}

export function DashboardView({
  user,
  onNavigate,
}: {
  user: SafeUser;
  onNavigate: (tab: string) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<DashboardData>('/api/dashboard');
      setData(res.data);
      setError('');
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Gagal memuat dashboard.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard(false);
  }, [user.user_id]);

  useRealtimeSync(() => loadDashboard(true));

  if (loading) return <LoadingState message="Memuat ringkasan dashboard..." />;
  if (error || !data) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-sm text-red-800">
        {error || 'Data dashboard tidak tersedia.'}
      </div>
    );
  }

  const maxMonthly = Math.max(1, ...data.monthlySeries.map((m) => m.jumlahPeminjaman));

  const kpiCards =
    user.role_code === 'PEMINJAM'
      ? [
          { label: 'Total Pengajuan Saya', value: data.counts.totalPengajuan, sub: 'Semua riwayat' },
          { label: 'Menunggu Persetujuan', value: data.counts.pengajuanMenunggu, sub: 'Dalam tinjauan' },
          { label: 'Pengajuan Disetujui', value: data.counts.pengajuanDisetujui, sub: 'Siap / berjalan' },
          { label: 'Peminjaman Aktif', value: data.counts.peminjamanAktif, sub: 'Unit sedang dipakai' },
          { label: 'Laptop Tersedia', value: data.stats.tersedia, sub: `Unit ${data.unitScope}` },
          { label: 'Notifikasi Belum Dibaca', value: data.counts.unreadNotifications, sub: 'Pemberitahuan' },
        ]
      : user.role_code === 'PETUGAS'
      ? [
          { label: 'Laptop Tersedia', value: data.stats.tersedia, sub: `Dari ${data.stats.totalLaptop} unit` },
          { label: 'Menunggu Persetujuan', value: data.counts.pengajuanMenunggu, sub: 'Perlu diproses' },
          { label: 'Perlu Serah Terima', value: data.counts.perluSerahTerima, sub: 'Sudah disetujui' },
          { label: 'Peminjaman Aktif', value: data.counts.peminjamanAktif, sub: 'Harus dikembalikan' },
          { label: 'Perlu Pemeriksaan', value: data.counts.perluPemeriksaan, sub: 'Temuan pengembalian' },
          { label: 'Dalam Pemeliharaan', value: data.stats.pemeliharaan + data.stats.rusak, sub: 'Unit tidak tersedia' },
        ]
      : [
          { label: 'Total Inventaris', value: data.stats.totalLaptop, sub: 'SMP & SMA IT' },
          { label: 'Laptop Tersedia', value: data.stats.tersedia, sub: 'Siap dipinjam' },
          { label: 'Sedang Dipesan', value: data.stats.dipesan, sub: 'Menunggu serah terima' },
          { label: 'Sedang Dipinjam', value: data.stats.dipinjam, sub: 'Aktif digunakan' },
          { label: 'Pemeliharaan', value: data.stats.pemeliharaan, sub: 'Sedang diperbaiki' },
          { label: 'Kondisi Rusak', value: data.stats.rusak, sub: 'Perlu tindak lanjut' },
          { label: 'Pengajuan Menunggu', value: data.counts.pengajuanMenunggu, sub: 'Antrean persetujuan' },
          { label: 'Peminjaman Aktif', value: data.counts.peminjamanAktif, sub: `${data.counts.totalPengembalian} total kembali` },
        ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {user.nama_role} · Akses Unit: {data.unitScope}
          </p>
          <h1 className="text-2xl font-bold text-[#17365D] mt-1">
            Selamat Datang, {user.nama_lengkap}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('catalog')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
          >
            Buka Katalog Laptop
            <ArrowRight className="w-4 h-4" />
          </button>
          {user.role_code === 'PEMINJAM' ? (
            <button
              type="button"
              onClick={() => onNavigate('borrowing')}
              className="px-4 py-2 text-sm font-medium text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              Ajukan Peminjaman
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('approval')}
              className="px-4 py-2 text-sm font-medium text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              Tinjau Pengajuan ({data.counts.pengajuanMenunggu})
            </button>
          )}
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500">{card.label}</div>
            <div className="text-3xl font-bold text-[#17365D] mt-2 tabular-nums">{card.value}</div>
            <div className="text-xs text-slate-500 mt-1">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts & Unit Comparison (Admin & Petugas) */}
      {user.role_code !== 'PEMINJAM' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
            <h2 className="text-base font-semibold text-[#17365D]">Distribusi Inventaris SMP vs SMA</h2>
            <p className="text-xs text-slate-500 mt-0.5">Perbandingan ketersediaan perangkat per unit pendidikan</p>
            <div className="mt-5 space-y-5">
              {(['SMA', 'SMP'] as const).map((unit) => {
                const u = data.unitComparison[unit];
                const availPct = u.total > 0 ? Math.round((u.tersedia / u.total) * 100) : 0;
                const loanPct = u.total > 0 ? Math.round((u.dipinjam / u.total) * 100) : 0;
                return (
                  <div key={unit} className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold text-slate-800">Unit {unit} IT Albashiroh</span>
                      <span className="text-xs font-mono text-slate-600 tabular-nums">
                        {u.tersedia} tersedia · {u.dipinjam} dipinjam · {u.total} total
                      </span>
                    </div>
                    <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden flex">
                      <div style={{ width: `${availPct}%` }} className="bg-emerald-600 h-full" title={`Tersedia: ${u.tersedia}`} />
                      <div style={{ width: `${loanPct}%` }} className="bg-[#2563EB] h-full" title={`Dipinjam: ${u.dipinjam}`} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-6 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" /> Tersedia
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" /> Dipinjam / Dipesan
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-200" /> Pemeliharaan / Lainnya
              </span>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
            <h2 className="text-base font-semibold text-[#17365D]">Grafik Transaksi Peminjaman (6 Bulan Terakhir)</h2>
            <p className="text-xs text-slate-500 mt-0.5">Jumlah transaksi peminjaman yang disetujui per bulan</p>
            <div className="mt-6 grid grid-cols-6 gap-3 items-end h-40">
              {data.monthlySeries.map((item) => {
                const heightPct = Math.max(8, Math.round((item.jumlahPeminjaman / maxMonthly) * 100));
                return (
                  <div key={item.bulan} className="flex flex-col items-center justify-end h-full">
                    <span className="text-xs font-mono font-semibold text-[#17365D] mb-1 tabular-nums">
                      {item.jumlahPeminjaman}
                    </span>
                    <div className="w-full max-w-[44px] bg-slate-100 rounded-t-md h-28 flex items-end overflow-hidden">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className="w-full bg-[#17365D] rounded-t-md transition-all"
                      />
                    </div>
                    <span className="text-xs text-slate-600 mt-2 whitespace-nowrap">{item.bulan}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Operational Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Requests */}
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#17365D]">Antrean Pengajuan Terbaru</h2>
            <button
              type="button"
              onClick={() => onNavigate(user.role_code === 'PEMINJAM' ? 'borrowing' : 'approval')}
              className="text-xs font-medium text-[#2563EB] hover:underline"
            >
              Lihat semua
            </button>
          </div>
          {data.pendingRequests.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">Tidak ada pengajuan menunggu persetujuan.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.pendingRequests.map((req) => (
                <div key={req.pengajuan_id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{req.keperluan}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">{req.nomor_pengajuan}</span> · {req.nama_peminjam} · {req.unit_pendidikan} · {req.mata_pelajaran}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-semibold text-[#17365D] tabular-nums">{req.jumlah_laptop} unit</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {formatTanggalID(req.tanggal_peminjaman)} · {req.mulai_dari_jam}–{req.sampai_jam}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Loans or Recent Logs */}
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#17365D]">
              {user.role_code === 'PEMINJAM' ? 'Jadwal Pengembalian Aktif' : 'Peminjaman Aktif & Jatuh Tempo'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('loans')}
              className="text-xs font-medium text-[#2563EB] hover:underline"
            >
              Buka transaksi
            </button>
          </div>
          {data.activeLoans.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">Belum ada transaksi peminjaman aktif.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.activeLoans.map((loan) => (
                <div key={loan.peminjaman_id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{loan.nama_peminjam}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">{loan.nomor_transaksi}</span> · Unit {loan.unit_pendidikan} · Kembali{' '}
                      <span className="font-mono tabular-nums">{formatTanggalID(loan.tanggal_rencana_kembali)}</span>
                    </div>
                  </div>
                  <StatusBadge status={loan.status_transaksi} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Activity Log */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-[#17365D]">Aktivitas Terbaru</h2>
          {user.role_code !== 'PEMINJAM' && (
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-[#2563EB] hover:underline"
            >
              Riwayat lengkap
            </button>
          )}
        </div>
        {data.recentLogs.length === 0 ? (
          <p className="text-sm text-slate-500">Belum ada catatan aktivitas.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2 pr-4">Waktu</th>
                  <th className="py-2 pr-4">Pengguna</th>
                  <th className="py-2 pr-4">Aksi</th>
                  <th className="py-2">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentLogs.map((log) => (
                  <tr key={log.log_id}>
                    <td className="py-2.5 pr-4 text-xs font-mono text-slate-500 whitespace-nowrap tabular-nums">
                      {formatWaktuID(log.waktu)}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-slate-800 whitespace-nowrap">{log.username}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#17365D] whitespace-nowrap">{log.aksi}</td>
                    <td className="py-2.5 text-slate-600">{log.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
