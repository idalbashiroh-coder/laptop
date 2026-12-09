import { CheckCircle2, Edit3, Plus, Power, Trash2, Wrench } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../client/api.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { formatRupiah, formatTanggalID } from '../../shared/businessRules.ts';
import type {
  KategoriRecord,
  LaptopCondition,
  LaptopRecord,
  LaptopStatus,
  LokasiRecord,
  PemeliharaanRecord,
  UnitPendidikan,
} from '../../shared/types.ts';
import { ConfirmDialog, EmptyState, LoadingState, Modal, StatusBadge } from '../ui/CommonUI.tsx';

interface InventoryLaptop extends LaptopRecord {
  nama_kategori: string;
  nama_lokasi: string;
  aksesori: string[];
}

const PRESET_PHOTOS = [
  { label: 'ThinkPad Hitam', url: '/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg' },
  { label: 'VivoBook Silver', url: '/src/assets/images/laptop_asus_vivobook_1796651822147.jpg' },
  { label: 'ProBook Aluminium', url: '/src/assets/images/laptop_hp_probook_1796651820410.jpg' },
  { label: 'Chromebook Edu', url: '/src/assets/images/laptop_chromebook_edu_1796651821599.jpg' },
];

export function InventoryView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [subTab, setSubTab] = useState<'laptop' | 'kategori' | 'lokasi'>('laptop');
  const [laptops, setLaptops] = useState<InventoryLaptop[]>([]);
  const [categories, setCategories] = useState<KategoriRecord[]>([]);
  const [locations, setLocations] = useState<LokasiRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [showLaptopModal, setShowLaptopModal] = useState(false);
  const [editingLaptop, setEditingLaptop] = useState<InventoryLaptop | null>(null);
  const [formState, setFormState] = useState({
    kode_inventaris: '',
    merek: '',
    model: '',
    nomor_seri: '',
    prosesor: 'Intel Core i5',
    ram: '8 GB',
    penyimpanan: '512 GB SSD',
    ukuran_layar: '14 inci FHD',
    sistem_operasi: 'Windows 11',
    tahun_pembelian: 2025,
    kategori_id: 'KAT-02',
    lokasi_id: 'LOK-SMA-01',
    unit_kepemilikan: 'SMA' as UnitPendidikan,
    kondisi: 'BAIK' as LaptopCondition,
    status: 'TERSEDIA' as LaptopStatus,
    foto_url: PRESET_PHOTOS[0].url,
    aksesoriText: 'Charger Original, Tas Laptop',
    catatan: '',
  });
  const [saving, setSaving] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<InventoryLaptop | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InventoryLaptop | null>(null);

  // Category & Location forms
  const [katKode, setKatKode] = useState('');
  const [katNama, setKatNama] = useState('');
  const [katDesk, setKatDesk] = useState('');
  const [lokKode, setLokKode] = useState('');
  const [lokNama, setLokNama] = useState('');
  const [lokUnit, setLokUnit] = useState<UnitPendidikan>('SMA');
  const [lokRuang, setLokRuang] = useState('');

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<{
        items: InventoryLaptop[];
        categories: KategoriRecord[];
        locations: LokasiRecord[];
      }>('/api/laptops');
      setLaptops(res.data.items);
      setCategories(res.data.categories);
      setLocations(res.data.locations);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat inventaris.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  useRealtimeSync(() => loadData(true));

  const openCreateModal = () => {
    setEditingLaptop(null);
    setFormState({
      kode_inventaris: '',
      merek: '',
      model: '',
      nomor_seri: '',
      prosesor: 'Intel Core i5',
      ram: '8 GB DDR4',
      penyimpanan: '512 GB SSD',
      ukuran_layar: '14 inci FHD',
      sistem_operasi: 'Windows 11',
      tahun_pembelian: 2025,
      kategori_id: categories[0]?.kategori_id ?? 'KAT-02',
      lokasi_id: locations[0]?.lokasi_id ?? 'LOK-SMA-01',
      unit_kepemilikan: 'SMA',
      kondisi: 'BAIK',
      status: 'TERSEDIA',
      foto_url: PRESET_PHOTOS[0].url,
      aksesoriText: 'Charger Original, Tas Laptop',
      catatan: '',
    });
    setShowLaptopModal(true);
  };

  const openEditModal = (l: InventoryLaptop) => {
    setEditingLaptop(l);
    setFormState({
      kode_inventaris: l.kode_inventaris,
      merek: l.merek,
      model: l.model,
      nomor_seri: l.nomor_seri,
      prosesor: l.prosesor,
      ram: l.ram,
      penyimpanan: l.penyimpanan,
      ukuran_layar: l.ukuran_layar,
      sistem_operasi: l.sistem_operasi,
      tahun_pembelian: l.tahun_pembelian,
      kategori_id: l.kategori_id,
      lokasi_id: l.lokasi_id,
      unit_kepemilikan: l.unit_kepemilikan,
      kondisi: l.kondisi,
      status: l.status,
      foto_url: l.foto_url || PRESET_PHOTOS[0].url,
      aksesoriText: l.aksesori.join(', '),
      catatan: l.catatan,
    });
    setShowLaptopModal(true);
  };

  const handlePhotoFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_800_000) {
      onNotify('error', 'Ukuran foto maksimal 1,8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFormState((prev) => ({ ...prev, foto_url: String(reader.result ?? '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveLaptop = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...formState,
        aksesori: formState.aksesoriText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingLaptop) {
        await apiRequest(`/api/laptops/${editingLaptop.laptop_id}`, { method: 'PUT', body: payload });
        onNotify('success', `Data laptop ${formState.kode_inventaris} berhasil diperbarui.`);
      } else {
        await apiRequest('/api/laptops', { method: 'POST', body: payload });
        onNotify('success', `Laptop ${formState.kode_inventaris} berhasil ditambahkan.`);
      }
      setShowLaptopModal(false);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan data laptop.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/laptops/${deactivateTarget.laptop_id}`, {
        method: 'PUT',
        body: { status: 'NONAKTIF', alasan_perubahan: 'Dinonaktifkan dari daftar inventaris aktif' },
      });
      onNotify('success', `Laptop ${deactivateTarget.kode_inventaris} dinonaktifkan.`);
      setDeactivateTarget(null);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menonaktifkan laptop.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLaptop = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/laptops/${deleteTarget.laptop_id}`, {
        method: 'DELETE',
      });
      onNotify(
        'success',
        `Laptop ${deleteTarget.kode_inventaris} berhasil dihapus dari inventaris dan database spreadsheet.`
      );
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menghapus laptop.');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/categories', {
        method: 'POST',
        body: { kode_kategori: katKode, nama_kategori: katNama, deskripsi: katDesk },
      });
      onNotify('success', 'Kategori baru ditambahkan.');
      setKatKode('');
      setKatNama('');
      setKatDesk('');
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menambah kategori.');
    }
  };

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/locations', {
        method: 'POST',
        body: { kode_lokasi: lokKode, nama_lokasi: lokNama, unit_pendidikan: lokUnit, gedung_ruang: lokRuang },
      });
      onNotify('success', 'Lokasi baru ditambahkan.');
      setLokKode('');
      setLokNama('');
      setLokRuang('');
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menambah lokasi.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Inventaris Laptop, Kategori & Lokasi</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Kelola master data perangkat dengan kode inventaris unik, kategori, dan lokasi penyimpanan SMP/SMA.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {([
              ['laptop', 'Data Laptop'],
              ['kategori', 'Kategori'],
              ['lokasi', 'Lokasi'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                  subTab === key ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {subTab === 'laptop' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Tambah Laptop
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState message="Memuat data inventaris..." />
      ) : subTab === 'laptop' ? (
        laptops.length === 0 ? (
          <EmptyState
            title="Inventaris laptop masih kosong"
            description="Tambahkan unit laptop pertama sekolah Anda dengan kode inventaris unik."
            action={
              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg"
              >
                Tambah Laptop Pertama
              </button>
            }
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Kode Inv.</th>
                    <th className="py-3 px-4">Perangkat</th>
                    <th className="py-3 px-4">Unit</th>
                    <th className="py-3 px-4">Spesifikasi</th>
                    <th className="py-3 px-4">Lokasi</th>
                    <th className="py-3 px-4">Kondisi</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {laptops.map((l) => (
                    <tr key={l.laptop_id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D] whitespace-nowrap">
                        {l.kode_inventaris}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {l.merek} {l.model}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">{l.nomor_seri || '-'}</div>
                      </td>
                      <td className="py-3 px-4 font-medium">{l.unit_kepemilikan}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {l.prosesor} · {l.ram} · {l.penyimpanan}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{l.nama_lokasi}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={l.kondisi} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={l.status} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(l)}
                            aria-label={`Edit ${l.kode_inventaris}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#17365D] bg-white border border-slate-300 rounded hover:bg-slate-50"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          {l.status !== 'NONAKTIF' && (
                            <button
                              type="button"
                              onClick={() => setDeactivateTarget(l)}
                              aria-label={`Nonaktifkan ${l.kode_inventaris}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                            >
                              <Power className="w-3.5 h-3.5" />
                              Nonaktifkan
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(l)}
                            aria-label={`Hapus ${l.kode_inventaris}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : subTab === 'kategori' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleAddCategory} className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start">
            <h2 className="text-base font-semibold text-[#17365D]">Tambah Kategori</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kode Kategori</label>
              <input
                type="text"
                required
                value={katKode}
                onChange={(e) => setKatKode(e.target.value)}
                placeholder="Contoh: LAB"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nama Kategori</label>
              <input
                type="text"
                required
                value={katNama}
                onChange={(e) => setKatNama(e.target.value)}
                placeholder="Contoh: Laptop Ujian ANBK"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deskripsi</label>
              <input
                type="text"
                value={katDesk}
                onChange={(e) => setKatDesk(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button type="submit" className="w-full py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg">
              Simpan Kategori
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Kode</th>
                  <th className="py-3 px-4">Nama Kategori</th>
                  <th className="py-3 px-4">Deskripsi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.map((c) => (
                  <tr key={c.kategori_id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D]">{c.kode_kategori}</td>
                    <td className="py-3 px-4 font-medium">{c.nama_kategori}</td>
                    <td className="py-3 px-4 text-slate-600 text-xs">{c.deskripsi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleAddLocation} className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start">
            <h2 className="text-base font-semibold text-[#17365D]">Tambah Lokasi Penyimpanan</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kode Lokasi</label>
              <input
                type="text"
                required
                value={lokKode}
                onChange={(e) => setLokKode(e.target.value)}
                placeholder="Contoh: SMA-LAB2"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lokasi</label>
              <input
                type="text"
                required
                value={lokNama}
                onChange={(e) => setLokNama(e.target.value)}
                placeholder="Contoh: Ruang Lab Bahasa SMA"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit Pendidikan</label>
              <select
                value={lokUnit}
                onChange={(e) => setLokUnit(e.target.value as UnitPendidikan)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="SMA">SMA</option>
                <option value="SMP">SMP</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gedung / Ruang</label>
              <input
                type="text"
                value={lokRuang}
                onChange={(e) => setLokRuang(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button type="submit" className="w-full py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg">
              Simpan Lokasi
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Kode</th>
                  <th className="py-3 px-4">Lokasi</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4">Gedung / Ruang</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {locations.map((loc) => (
                  <tr key={loc.lokasi_id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D]">{loc.kode_lokasi}</td>
                    <td className="py-3 px-4 font-medium">{loc.nama_lokasi}</td>
                    <td className="py-3 px-4">{loc.unit_pendidikan}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{loc.gedung_ruang}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Laptop Form Modal */}
      <Modal
        open={showLaptopModal}
        title={editingLaptop ? `Edit Laptop — ${editingLaptop.kode_inventaris}` : 'Tambah Laptop Baru'}
        onClose={() => setShowLaptopModal(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveLaptop} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kode Inventaris (Unik)</label>
              <input
                type="text"
                required
                value={formState.kode_inventaris}
                onChange={(e) => setFormState({ ...formState, kode_inventaris: e.target.value })}
                placeholder="LPT-SMA-005"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Merek</label>
              <input
                type="text"
                required
                value={formState.merek}
                onChange={(e) => setFormState({ ...formState, merek: e.target.value })}
                placeholder="Lenovo / ASUS / HP"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
              <input
                type="text"
                required
                value={formState.model}
                onChange={(e) => setFormState({ ...formState, model: e.target.value })}
                placeholder="ThinkPad L14"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nomor Seri</label>
              <input
                type="text"
                value={formState.nomor_seri}
                onChange={(e) => setFormState({ ...formState, nomor_seri: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Prosesor</label>
              <input
                type="text"
                value={formState.prosesor}
                onChange={(e) => setFormState({ ...formState, prosesor: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">RAM</label>
              <input
                type="text"
                value={formState.ram}
                onChange={(e) => setFormState({ ...formState, ram: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Penyimpanan</label>
              <input
                type="text"
                value={formState.penyimpanan}
                onChange={(e) => setFormState({ ...formState, penyimpanan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ukuran Layar</label>
              <input
                type="text"
                value={formState.ukuran_layar}
                onChange={(e) => setFormState({ ...formState, ukuran_layar: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Sistem Operasi</label>
              <input
                type="text"
                value={formState.sistem_operasi}
                onChange={(e) => setFormState({ ...formState, sistem_operasi: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit Kepemilikan</label>
              <select
                value={formState.unit_kepemilikan}
                onChange={(e) => setFormState({ ...formState, unit_kepemilikan: e.target.value as UnitPendidikan })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="SMA">SMA</option>
                <option value="SMP">SMP</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kategori</label>
              <select
                value={formState.kategori_id}
                onChange={(e) => setFormState({ ...formState, kategori_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {categories.map((c) => (
                  <option key={c.kategori_id} value={c.kategori_id}>
                    {c.nama_kategori}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lokasi</label>
              <select
                value={formState.lokasi_id}
                onChange={(e) => setFormState({ ...formState, lokasi_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {locations.map((loc) => (
                  <option key={loc.lokasi_id} value={loc.lokasi_id}>
                    {loc.nama_lokasi} ({loc.unit_pendidikan})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kondisi</label>
              <select
                value={formState.kondisi}
                onChange={(e) => setFormState({ ...formState, kondisi: e.target.value as LaptopCondition })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="BAIK">Baik</option>
                <option value="CUKUP">Cukup</option>
                <option value="RUSAK">Rusak</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) => setFormState({ ...formState, status: e.target.value as LaptopStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="TERSEDIA">Tersedia</option>
                <option value="PEMELIHARAAN">Pemeliharaan</option>
                <option value="RUSAK">Rusak</option>
                <option value="NONAKTIF">Nonaktif</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tahun Pembelian</label>
              <input
                type="number"
                value={formState.tahun_pembelian}
                onChange={(e) => setFormState({ ...formState, tahun_pembelian: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Pilih Foto Katalog atau Unggah</label>
              <select
                value={PRESET_PHOTOS.some((p) => p.url === formState.foto_url) ? formState.foto_url : ''}
                onChange={(e) => {
                  if (e.target.value) setFormState({ ...formState, foto_url: e.target.value });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white mb-2"
              >
                <option value="">-- Unggahan kustom / pilih preset --</option>
                {PRESET_PHOTOS.map((p) => (
                  <option key={p.url} value={p.url}>
                    {p.label}
                  </option>
                ))}
              </select>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handlePhotoFile(e.target.files?.[0])}
                className="text-xs text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Aksesori (pisahkan dengan koma)</label>
              <input
                type="text"
                value={formState.aksesoriText}
                onChange={(e) => setFormState({ ...formState, aksesoriText: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <label className="block text-xs font-medium text-slate-700 mt-2 mb-1">Catatan</label>
              <input
                type="text"
                value={formState.catatan}
                onChange={(e) => setFormState({ ...formState, catatan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setShowLaptopModal(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg"
            >
              {saving ? 'Menyimpan...' : 'Simpan Data Laptop'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title="Nonaktifkan Laptop?"
        message={`Laptop ${deactivateTarget?.kode_inventaris} akan diubah statusnya menjadi NONAKTIF dan tidak muncul di katalog peminjaman.`}
        confirmLabel="Ya, Nonaktifkan"
        danger
        loading={saving}
        onConfirm={handleDeactivate}
        onCancel={() => setDeactivateTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Laptop Permanen?"
        message={`Laptop ${deleteTarget?.kode_inventaris} (${deleteTarget?.merek} ${deleteTarget?.model}) akan dihapus secara permanen dari inventaris dan tidak lagi muncul di database spreadsheet (16 Sheet maupun Google Sheets).`}
        confirmLabel="Ya, Hapus Permanen"
        danger
        loading={saving}
        onConfirm={handleDeleteLaptop}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

interface EnrichedMaintenance extends PemeliharaanRecord {
  kode_inventaris: string;
  merek: string;
  model: string;
  unit_kepemilikan: string;
}

export function MaintenanceView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [list, setList] = useState<EnrichedMaintenance[]>([]);
  const [laptops, setLaptops] = useState<InventoryLaptop[]>([]);
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(false);
  const [laptopId, setLaptopId] = useState('');
  const [jenisKerusakan, setJenisKerusakan] = useState('');
  const [teknisi, setTeknisi] = useState('Tim ICT Albashiroh');
  const [tindakan, setTindakan] = useState('');
  const [biaya, setBiaya] = useState(0);

  const [completeTarget, setCompleteTarget] = useState<EnrichedMaintenance | null>(null);
  const [completeAction, setCompleteAction] = useState('');
  const [completeCost, setCompleteCost] = useState(0);
  const [completeResult, setCompleteResult] = useState<'TERSEDIA' | 'RUSAK'>('TERSEDIA');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [mRes, lRes] = await Promise.all([
        apiRequest<EnrichedMaintenance[]>('/api/maintenance'),
        apiRequest<{ items: InventoryLaptop[] }>('/api/laptops'),
      ]);
      setList(mRes.data);
      const eligible = lRes.data.items.filter((l) => l.status !== 'DIPINJAM' && l.status !== 'DIPESAN');
      setLaptops(eligible);
      if (!silent && !laptopId && eligible.length > 0) setLaptopId(eligible[0].laptop_id);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat pemeliharaan.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  useRealtimeSync(() => loadData(true));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/maintenance', {
        method: 'POST',
        body: {
          laptop_id: laptopId,
          jenis_kerusakan: jenisKerusakan,
          teknisi,
          tindakan_perbaikan: tindakan,
          biaya_idr: biaya,
        },
      });
      onNotify('success', 'Tiket pemeliharaan dibuat. Status laptop kini PEMELIHARAAN.');
      setShowCreate(false);
      setJenisKerusakan('');
      setTindakan('');
      setBiaya(0);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat tiket pemeliharaan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/maintenance/${completeTarget.pemeliharaan_id}/complete`, {
        method: 'POST',
        body: {
          tindakan_perbaikan: completeAction,
          biaya_idr: completeCost,
          hasil_status: completeResult,
          hasil_kondisi: completeResult === 'RUSAK' ? 'RUSAK' : 'BAIK',
        },
      });
      onNotify('success', `Pemeliharaan ${completeTarget.kode_pemeliharaan} selesai.`);
      setCompleteTarget(null);
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyelesaikan pemeliharaan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Pemeliharaan & Perbaikan Laptop</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Catat diagnosa kerusakan, teknisi, biaya perbaikan (IDR), dan penyelesaian servis perangkat.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg self-start whitespace-nowrap"
        >
          <Wrench className="w-4 h-4" />
          Catat Pemeliharaan Baru
        </button>
      </div>

      {loading ? (
        <LoadingState message="Memuat daftar pemeliharaan..." />
      ) : list.length === 0 ? (
        <EmptyState
          title="Belum ada catatan pemeliharaan"
          description="Seluruh perangkat dalam kondisi operasional normal."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Kode Tiket</th>
                  <th className="py-3 px-4">Laptop</th>
                  <th className="py-3 px-4">Kerusakan & Tindakan</th>
                  <th className="py-3 px-4">Teknisi</th>
                  <th className="py-3 px-4">Tgl Mulai / Selesai</th>
                  <th className="py-3 px-4 text-right">Biaya</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((m) => (
                  <tr key={m.pemeliharaan_id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D]">{m.kode_pemeliharaan}</td>
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-semibold">{m.kode_inventaris}</div>
                      <div className="text-xs text-slate-500">{m.merek} {m.model}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{m.jenis_kerusakan}</div>
                      <div className="text-xs text-slate-500">{m.tindakan_perbaikan || '-'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">{m.teknisi}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums">
                      {formatTanggalID(m.tanggal_mulai)}
                      {m.tanggal_selesai ? ` → ${formatTanggalID(m.tanggal_selesai)}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatRupiah(m.biaya_idr)}</td>
                    <td className="py-3 px-4"><StatusBadge status={m.status_perbaikan} /></td>
                    <td className="py-3 px-4 text-right">
                      {m.status_perbaikan !== 'SELESAI' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompleteTarget(m);
                            setCompleteAction(m.tindakan_perbaikan || 'Perbaikan selesai dan diuji normal');
                            setCompleteCost(m.biaya_idr);
                            setCompleteResult('TERSEDIA');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Selesaikan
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

      <Modal open={showCreate} title="Catat Pemeliharaan Laptop" onClose={() => setShowCreate(false)} maxWidth="max-w-lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Pilih Laptop</label>
            <select
              required
              value={laptopId}
              onChange={(e) => setLaptopId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {laptops.map((l) => (
                <option key={l.laptop_id} value={l.laptop_id}>
                  {l.kode_inventaris} — {l.merek} {l.model} ({l.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Jenis Kerusakan / Keluhan</label>
            <input
              type="text"
              required
              value={jenisKerusakan}
              onChange={(e) => setJenisKerusakan(e.target.value)}
              placeholder="Contoh: Keyboard macet / Install ulang OS"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Teknisi</label>
              <input
                type="text"
                required
                value={teknisi}
                onChange={(e) => setTeknisi(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Estimasi Biaya (IDR)</label>
              <input
                type="number"
                min={0}
                value={biaya}
                onChange={(e) => setBiaya(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Rencana Tindakan</label>
            <textarea
              rows={2}
              value={tindakan}
              onChange={(e) => setTindakan(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg">
              Simpan Tiket
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(completeTarget)}
        title={`Selesaikan Pemeliharaan — ${completeTarget?.kode_pemeliharaan ?? ''}`}
        onClose={() => setCompleteTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleComplete} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Tindakan Perbaikan yang Dilakukan</label>
            <textarea
              rows={2}
              required
              value={completeAction}
              onChange={(e) => setCompleteAction(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Total Biaya Akhir (IDR)</label>
            <input
              type="number"
              min={0}
              value={completeCost}
              onChange={(e) => setCompleteCost(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Status Akhir Perangkat</label>
            <select
              value={completeResult}
              onChange={(e) => setCompleteResult(e.target.value as 'TERSEDIA' | 'RUSAK')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="TERSEDIA">Layak Pakai (TERSEDIA kembali di katalog)</option>
              <option value="RUSAK">Tidak Dapat Diperbaiki (RUSAK)</option>
            </select>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setCompleteTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg">
              Selesaikan Servis
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
