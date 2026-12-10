import { ArrowUpDown, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../client/api.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { formatTanggalID } from '../../shared/businessRules.ts';
import type { LaptopRecord } from '../../shared/types.ts';
import { EmptyState, LaptopPhoto, LoadingState, Modal, StatusBadge } from '../ui/CommonUI.tsx';

interface CatalogLaptop extends LaptopRecord {
  nama_kategori: string;
  nama_lokasi: string;
  aksesori: string[];
  bookable: boolean;
}

interface LaptopDetailPayload {
  laptop: CatalogLaptop;
  loanHistory: Array<{
    detail_peminjaman_id: string;
    nomor_transaksi: string;
    nama_peminjam: string;
    tanggal_serah_terima: string;
    tanggal_rencana_kembali: string;
    status_transaksi: string;
  }>;
  maintenanceHistory: Array<{
    pemeliharaan_id: string;
    kode_pemeliharaan: string;
    jenis_kerusakan: string;
    tanggal_mulai: string;
    status_perbaikan: string;
  }>;
  statusHistory: Array<{
    riwayat_id: string;
    status_lama: string;
    status_baru: string;
    keterangan: string;
    waktu_perubahan: string;
  }>;
}

export function CatalogView({
  onRequestBorrowLaptop,
}: {
  onRequestBorrowLaptop: (laptop: CatalogLaptop) => void;
}) {
  const [items, setItems] = useState<CatalogLaptop[]>([]);
  const [brands, setBrands] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [conditionFilter, setConditionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState<'kode' | 'nama'>('kode');

  const [detailData, setDetailData] = useState<LaptopDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadCatalog = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (unitFilter) qs.set('unit', unitFilter);
      if (brandFilter) qs.set('merek', brandFilter);
      if (conditionFilter) qs.set('kondisi', conditionFilter);
      if (statusFilter) qs.set('status', statusFilter);
      qs.set('sort', sortBy);

      const res = await apiRequest<{ items: CatalogLaptop[]; brands: string[] }>(`/api/catalog?${qs.toString()}`);
      setItems(res.data.items);
      setBrands(res.data.brands);
      setLoadError('');
    } catch (err) {
      if (!silent) {
        setLoadError(err instanceof Error ? err.message : 'Gagal memuat katalog laptop dari server.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, [unitFilter, brandFilter, conditionFilter, statusFilter, sortBy]);

  useEffect(() => {
    const hasFilter = Boolean(search || unitFilter || brandFilter || conditionFilter || statusFilter);
    if (loading || items.length > 0 || hasFilter) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await fetch('/api/sync/version');
        } catch {
          // Non-fatal pre-retry sync check
        }
        void loadCatalog(true);
      })();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [loading, items.length, search, unitFilter, brandFilter, conditionFilter, statusFilter]);

  const openDetail = async (laptopId: string, silent = false) => {
    if (!silent) setDetailLoading(true);
    try {
      const res = await apiRequest<LaptopDetailPayload>(`/api/laptops/${laptopId}`);
      setDetailData(res.data);
    } finally {
      if (!silent) setDetailLoading(false);
    }
  };

  useRealtimeSync(() => {
    void loadCatalog(true);
    if (detailData?.laptop?.laptop_id) {
      void openDetail(detailData.laptop.laptop_id, true);
    }
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Katalog Laptop Sekolah</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Daftar perangkat laptop unit SMP & SMA IT Albashiroh Turen beserta spesifikasi dan status ketersediaan.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          {(['', 'SMP', 'SMA'] as const).map((u) => (
            <button
              key={u || 'ALL'}
              type="button"
              onClick={() => setUnitFilter(u)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                unitFilter === u ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {u === '' ? 'Semua Unit' : `Unit ${u}`}
            </button>
          ))}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadCatalog();
          }}
          className="md:col-span-4 relative flex items-center"
        >
          <Search className="w-4 h-4 text-slate-400 absolute left-3" />
          <input
            type="text"
            aria-label="Cari kode atau merek laptop"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode inventaris, merek, model..."
            className="w-full pl-9 pr-16 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
          <button
            type="submit"
            className="absolute right-1.5 px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
          >
            Cari
          </button>
        </form>

        <div className="md:col-span-2">
          <select
            aria-label="Filter merek"
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Semua Merek</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <select
            aria-label="Filter kondisi"
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Semua Kondisi</option>
            <option value="BAIK">Baik</option>
            <option value="CUKUP">Cukup</option>
            <option value="RUSAK">Rusak</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <select
            aria-label="Filter status ketersediaan"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Semua Status</option>
            <option value="TERSEDIA">Tersedia</option>
            <option value="DIPESAN">Dipesan</option>
            <option value="DIPINJAM">Dipinjam</option>
            <option value="PEMELIHARAAN">Pemeliharaan</option>
            <option value="RUSAK">Rusak</option>
          </select>
        </div>

        <div className="md:col-span-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSortBy(sortBy === 'kode' ? 'nama' : 'kode')}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowUpDown className="w-4 h-4" />
            Urut: {sortBy === 'kode' ? 'Kode' : 'Nama'}
          </button>
        </div>
      </div>

      {/* Catalog Grid */}
      {loading ? (
        <LoadingState message="Memuat katalog laptop..." />
      ) : loadError && items.length === 0 ? (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-6 text-center space-y-3">
          <p className="text-sm font-medium text-red-800">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadCatalog()}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#17365D] rounded-lg hover:bg-[#102642]"
          >
            Muat Ulang Katalog
          </button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="Tidak ada laptop yang sesuai"
          description="Coba ubah filter unit, merek, status, atau kata kunci pencarian Anda."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setUnitFilter('');
                setBrandFilter('');
                setConditionFilter('');
                setStatusFilter('');
              }}
              className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] rounded-lg"
            >
              Reset Filter
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {items.map((laptop) => (
            <article
              key={laptop.laptop_id}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col justify-between"
            >
              <div>
                <LaptopPhoto src={laptop.foto_url} alt={`${laptop.merek} ${laptop.model}`} className="w-full h-48 object-cover" />
                <div className="p-5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-[#17365D]">{laptop.kode_inventaris}</span>
                    <span>Unit {laptop.unit_kepemilikan}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 mt-1">
                    {laptop.merek} {laptop.model}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {laptop.nama_lokasi} · Kondisi {laptop.kondisi}
                  </p>

                  <dl className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Prosesor</dt>
                      <dd className="font-medium text-slate-800 text-right">{laptop.prosesor}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">RAM / Storage</dt>
                      <dd className="font-medium text-slate-800 text-right">
                        {laptop.ram} · {laptop.penyimpanan}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                <StatusBadge status={laptop.status} />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openDetail(laptop.laptop_id)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
                  >
                    Detail
                  </button>
                  {laptop.bookable && (
                    <button
                      type="button"
                      onClick={() => onRequestBorrowLaptop(laptop)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-md whitespace-nowrap"
                    >
                      Pinjam
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Detail Modal */}
      <Modal
        open={Boolean(detailData) || detailLoading}
        title={detailData ? `Detail Perangkat — ${detailData.laptop.kode_inventaris}` : 'Memuat Detail'}
        onClose={() => setDetailData(null)}
        maxWidth="max-w-3xl"
      >
        {detailLoading ? (
          <LoadingState message="Mengambil spesifikasi dan riwayat perangkat..." />
        ) : detailData ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              <div className="md:col-span-5 rounded-lg overflow-hidden border border-slate-200">
                <LaptopPhoto
                  src={detailData.laptop.foto_url}
                  alt={`${detailData.laptop.merek} ${detailData.laptop.model}`}
                  className="w-full h-48 object-cover"
                />
              </div>
              <div className="md:col-span-7 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl font-bold text-slate-900">
                    {detailData.laptop.merek} {detailData.laptop.model}
                  </h3>
                  <StatusBadge status={detailData.laptop.status} />
                </div>
                <p className="text-xs text-slate-500">
                  Kode: <span className="font-mono font-semibold">{detailData.laptop.kode_inventaris}</span> · Unit{' '}
                  {detailData.laptop.unit_kepemilikan} · Lokasi: {detailData.laptop.nama_lokasi}
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs pt-2">
                  <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                    <div className="text-slate-500">Prosesor</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{detailData.laptop.prosesor}</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                    <div className="text-slate-500">Memori & Penyimpanan</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {detailData.laptop.ram} / {detailData.laptop.penyimpanan}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                    <div className="text-slate-500">Layar & OS</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {detailData.laptop.ukuran_layar} · {detailData.laptop.sistem_operasi}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                    <div className="text-slate-500">Nomor Seri / Tahun</div>
                    <div className="font-mono font-semibold text-slate-900 mt-0.5">
                      {detailData.laptop.nomor_seri || '-'} ({detailData.laptop.tahun_pembelian})
                    </div>
                  </div>
                </div>
                <div className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">Kelengkapan:</span>{' '}
                  {detailData.laptop.aksesori.join(', ') || '-'}
                </div>
              </div>
            </div>

            {detailData.laptop.catatan && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                <span className="font-semibold">Catatan:</span> {detailData.laptop.catatan}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <h4 className="text-sm font-semibold text-[#17365D] mb-2">Riwayat Peminjaman</h4>
                {detailData.loanHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">Belum pernah dipinjam.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {detailData.loanHistory.slice(0, 5).map((h) => (
                      <li key={h.detail_peminjaman_id} className="p-2.5 border border-slate-200 rounded">
                        <div className="font-mono font-semibold text-slate-800">{h.nomor_transaksi}</div>
                        <div className="text-slate-500 mt-0.5">
                          {h.nama_peminjam} · Kembali {formatTanggalID(h.tanggal_rencana_kembali)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4 className="text-sm font-semibold text-[#17365D] mb-2">Riwayat Status</h4>
                {detailData.statusHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">Belum ada perubahan status.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {detailData.statusHistory.slice(0, 5).map((s) => (
                      <li key={s.riwayat_id} className="p-2.5 border border-slate-200 rounded">
                        <div className="font-semibold text-slate-800">
                          {s.status_lama} → {s.status_baru}
                        </div>
                        <div className="text-slate-500 mt-0.5">{s.keterangan}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {detailData.laptop.bookable && (
              <div className="flex justify-end pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    const chosen = detailData.laptop;
                    setDetailData(null);
                    onRequestBorrowLaptop(chosen);
                  }}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
                >
                  Ajukan Peminjaman Laptop Ini
                </button>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
