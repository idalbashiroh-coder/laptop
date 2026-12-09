import {
  Check,
  CheckCheck,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  Download,
  Edit3,
  FilePlus2,
  FileSpreadsheet,
  Link2,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiRequest, downloadAuthorizedFile } from '../../client/api.ts';
import {
  clearClientGasConnectionCache,
  readClientGasConnectionCache,
  writeClientGasConnectionCache,
} from '../../client/gasStorage.ts';
import { useRealtimeSync } from '../../client/useRealtimeSync.ts';
import { formatTanggalID, formatWaktuID, type AutoCreateDatabaseMode } from '../../shared/businessRules.ts';
import type {
  DatabaseValidationReport,
  LogAktivitasRecord,
  NotifikasiRecord,
  PeminjamRecord,
  PengaturanRecord,
  RiwayatStatusRecord,
  RoleRecord,
  SafeUser,
  UnitAkses,
  UnitPendidikan,
  WorksheetName,
} from '../../shared/types.ts';
import { ConfirmDialog, EmptyState, LoadingState, Modal, StatusBadge } from '../ui/CommonUI.tsx';

// ==================== 12 OFFICIAL REPORTS VIEW ====================
const REPORT_OPTIONS = [
  { value: 'SEMUA_INVENTARIS', label: '1. Laporan Seluruh Inventaris Laptop' },
  { value: 'INVENTARIS_UNIT', label: '2. Laporan Inventaris Berdasarkan Unit SMP/SMA' },
  { value: 'LAPTOP_TERSEDIA', label: '3. Laporan Laptop Tersedia' },
  { value: 'LAPTOP_DIPINJAM', label: '4. Laporan Laptop Dipinjam' },
  { value: 'LAPTOP_RUSAK', label: '5. Laporan Laptop Rusak & Pemeliharaan' },
  { value: 'PEMELIHARAAN', label: '6. Laporan Pemeliharaan' },
  { value: 'PENGAJUAN', label: '7. Laporan Pengajuan Peminjaman' },
  { value: 'PEMINJAMAN', label: '8. Laporan Transaksi Peminjaman' },
  { value: 'PENGEMBALIAN', label: '9. Laporan Pengembalian' },
  { value: 'KETERLAMBATAN', label: '10. Laporan Keterlambatan Pengembalian' },
  { value: 'RIWAYAT_PEMINJAM', label: '11. Laporan Riwayat per Peminjam' },
  { value: 'PENGGUNAAN_BULANAN', label: '12. Laporan Penggunaan Laptop per Bulan' },
];

interface ReportResponse {
  title: string;
  reportType: string;
  institusi: string;
  alamat: string;
  generatedAt: string;
  generatedBy: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export function ReportsView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [reportType, setReportType] = useState('SEMUA_INVENTARIS');
  const [unit, setUnit] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const buildQuery = () => {
    const qs = new URLSearchParams({ type: reportType });
    if (unit) qs.set('unit', unit);
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    if (search) qs.set('search', search);
    return qs;
  };

  const loadReport = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = buildQuery();
      const res = await apiRequest<ReportResponse>(`/api/reports?${qs.toString()}`);
      setReport(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal membuat laporan.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadReport(false);
  }, [reportType, unit]);

  useRealtimeSync(() => loadReport(true));

  const handleExportExcel = async () => {
    try {
      const qs = buildQuery();
      qs.set('format', 'xls');
      await downloadAuthorizedFile(`/api/reports?${qs.toString()}`, `LAPORAN_${reportType}_ALBASHIROH.xls`);
      onNotify('success', 'Laporan Excel (.xls) berhasil diunduh.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengekspor Excel.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Laporan Administrasi & Ekspor</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            12 jenis laporan resmi SMA & SMP IT Albashiroh Turen dengan cetak langsung (PDF) dan ekspor Excel.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Ekspor Excel (.xls)
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            Cetak / Simpan PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end no-print">
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-slate-600 mb-1">Jenis Laporan</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {REPORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Unit</label>
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">SMP & SMA</option>
            <option value="SMP">SMP</option>
            <option value="SMA">SMA</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Dari Tanggal</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Sampai Tanggal</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-2 flex gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <button
            type="button"
            onClick={() => void loadReport(false)}
            className="px-3 py-2 text-xs font-semibold text-white bg-[#17365D] rounded-lg whitespace-nowrap"
          >
            Terapkan
          </button>
        </div>
      </div>

      {/* Printable Official School Report */}
      {loading ? (
        <LoadingState message="Menyusun laporan..." />
      ) : report ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 md:p-8 print-report-a4">
          <div className="flex items-center gap-4 pb-4 border-b-2 border-[#17365D]">
            <img
              src="/src/assets/images/school_emblem_albashiroh_1796651821678.jpg"
              alt="Logo Albashiroh"
              referrerPolicy="no-referrer"
              className="w-14 h-14 object-contain shrink-0"
            />
            <div>
              <div className="text-base font-bold text-[#17365D]">{report.institusi}</div>
              <div className="text-xs text-slate-600">{report.alamat}</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{report.title}</div>
            </div>
          </div>

          <div className="flex flex-wrap justify-between text-xs text-slate-500 mt-3 mb-4">
            <span>Dicetak oleh: {report.generatedBy}</span>
            <span className="font-mono tabular-nums">
              Tanggal cetak: {formatWaktuID(report.generatedAt)} · Total baris: {report.rows.length}
            </span>
          </div>

          {report.rows.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">Tidak ada data pada filter yang dipilih.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-[#17365D] text-white">
                    <th className="border border-slate-300 px-3 py-2">No</th>
                    {report.columns.map((col) => (
                      <th key={col} className="border border-slate-300 px-3 py-2 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row, idx) => (
                    <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50' : ''}>
                      <td className="border border-slate-300 px-3 py-2 font-mono tabular-nums">{idx + 1}</td>
                      {report.columns.map((col) => (
                        <td key={col} className="border border-slate-300 px-3 py-2">
                          {String(row[col] ?? '-')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ==================== 16-WORKSHEET SPREADSHEET DATABASE VIEW ====================
export function DatabaseAdminView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [activeSheet, setActiveSheet] = useState<WorksheetName>('LAPTOP');
  const [data, setData] = useState<{
    meta: { spreadsheet_name: string; schema_version: string; last_updated_at: string };
    overview: Array<{ name: WorksheetName; primaryKey: string; columnCount: number; rowCount: number; description: string }>;
    activeSheet: { name: WorksheetName; primaryKey: string; columns: string[]; rows: Array<Record<string, unknown>> };
    backups: Array<{ filename: string; created_at: string; size_bytes: number }>;
  } | null>(null);
  const [validation, setValidation] = useState<DatabaseValidationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAutoCreateModal, setShowAutoCreateModal] = useState(false);
  const [autoCreateMode, setAutoCreateMode] = useState<AutoCreateDatabaseMode>('complete_missing');
  const [includeSampleData, setIncludeSampleData] = useState(true);
  const [downloadXlsAfter, setDownloadXlsAfter] = useState(true);
  const [creatingDb, setCreatingDb] = useState(false);
  const [showGasModal, setShowGasModal] = useState(false);
  const [gasTab, setGasTab] = useState<'script' | 'connect'>('script');
  const [gasLoading, setGasLoading] = useState(false);
  const [gasSaving, setGasSaving] = useState(false);
  const [gasSyncing, setGasSyncing] = useState<'push' | 'pull' | null>(null);
  const [gasCopied, setGasCopied] = useState(false);
  const [gasConfig, setGasConfig] = useState<{
    syncToken: string;
    webAppUrl: string;
    autoSync: boolean;
    lastSyncAt: string;
    spreadsheetName: string;
    appBaseUrl: string;
    scriptCode: string;
    initialPush?: { attempted: boolean; success: boolean; syncedAt?: string; error?: string };
  } | null>(null);
  const [gasWebAppUrlInput, setGasWebAppUrlInput] = useState('');
  const [gasAutoSyncInput, setGasAutoSyncInput] = useState(true);
  const [gasTesting, setGasTesting] = useState(false);
  const [gasDiag, setGasDiag] = useState<{
    connected: boolean;
    spreadsheetName: string;
    laptopCount: number;
    latencyMs: number;
    message: string;
  } | null>(null);

  const loadSheet = async (sheet: WorksheetName, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<typeof data>(`/api/database/sheets?sheet=${sheet}`);
      setData(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat database spreadsheet.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadSheet(activeSheet, false);
  }, [activeSheet]);

  useEffect(() => {
    void loadGasConfig({ silent: true, syncInputs: true });
  }, []);

  useRealtimeSync(() => {
    void loadSheet(activeSheet, true);
    void loadGasConfig({ silent: true, syncInputs: !showGasModal });
  });

  const handleValidate = async () => {
    try {
      const res = await apiRequest<DatabaseValidationReport>('/api/database/validate');
      setValidation(res.data);
      onNotify(res.data.valid ? 'success' : 'error', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal validasi database.');
    }
  };

  const handleSetup = async () => {
    try {
      const res = await apiRequest<{ worksheetCount: number }>('/api/database/setup', { method: 'POST' });
      onNotify('success', res.message);
      await loadSheet(activeSheet);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menjalankan setupDatabase.');
    }
  };

  const handleBackup = async () => {
    try {
      const res = await apiRequest<{ filename: string }>('/api/database/backup', { method: 'POST' });
      onNotify('success', `Backup ${res.data.filename} tersimpan.`);
      await loadSheet(activeSheet);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat backup.');
    }
  };

  const handleExportWorkbook = async () => {
    try {
      await downloadAuthorizedFile(
        '/api/database/export-workbook',
        'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls'
      );
      onNotify('success', 'Workbook 16 worksheet (.xls) berhasil diunduh.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunduh workbook.');
    }
  };

  const handleAutoCreateDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingDb(true);
    try {
      const res = await apiRequest<{
        worksheetCount: number;
        totalRecords: number;
        backupFilename: string | null;
        xlsFilename: string;
      }>('/api/database/auto-create', {
        method: 'POST',
        body: {
          mode: autoCreateMode,
          include_sample_data: includeSampleData,
        },
      });
      setShowAutoCreateModal(false);
      await loadSheet(activeSheet);
      try {
        const valRes = await apiRequest<DatabaseValidationReport>('/api/database/validate');
        setValidation(valRes.data);
      } catch {
        // Validation preview refresh is optional
      }
      if (downloadXlsAfter) {
        await downloadAuthorizedFile('/api/database/export-workbook', res.data.xlsFilename);
      }
      const backupNote = res.data.backupFilename ? ` Backup otomatis: ${res.data.backupFilename}.` : '';
      onNotify(
        'success',
        `Database spreadsheet 16 sheet berhasil dibuat otomatis (${res.data.totalRecords} baris).${backupNote}`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat database spreadsheet secara otomatis.');
    } finally {
      setCreatingDb(false);
    }
  };

  const loadGasConfig = async (options?: { silent?: boolean; syncInputs?: boolean }) => {
    const silent = options?.silent ?? false;
    const syncInputs = options?.syncInputs ?? true;
    if (!silent) setGasLoading(true);
    try {
      const res = await apiRequest<NonNullable<typeof gasConfig>>('/api/database/gas-config');
      let effectiveData = res.data;

      if (!effectiveData.webAppUrl) {
        const cached = readClientGasConnectionCache();
        if (cached?.webAppUrl) {
          try {
            const restored = await apiRequest<NonNullable<typeof gasConfig>>('/api/database/gas-config', {
              method: 'PUT',
              body: {
                web_app_url: cached.webAppUrl,
                auto_sync: cached.autoSync,
                restore_from_client: true,
              },
            });
            effectiveData = restored.data;
          } catch {
            // Keep existing server response if restore fails
          }
        }
      }

      if (effectiveData.webAppUrl) {
        writeClientGasConnectionCache({
          webAppUrl: effectiveData.webAppUrl,
          autoSync: effectiveData.autoSync,
        });
      }

      setGasConfig(effectiveData);
      if (syncInputs) {
        setGasWebAppUrlInput(effectiveData.webAppUrl);
        setGasAutoSyncInput(effectiveData.autoSync);
      }
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat Google Apps Script.');
      }
    } finally {
      if (!silent) setGasLoading(false);
    }
  };

  const openGasModal = (tab: 'script' | 'connect' = 'script') => {
    setGasTab(tab);
    setShowGasModal(true);
    setGasCopied(false);
    void loadGasConfig({ silent: false, syncInputs: true });
  };

  const handleCopyGasCode = async () => {
    if (!gasConfig?.scriptCode) return;
    try {
      await navigator.clipboard.writeText(gasConfig.scriptCode);
      setGasCopied(true);
      onNotify('success', 'Kode Google Apps Script (Code.gs) berhasil disalin ke clipboard.');
      setTimeout(() => setGasCopied(false), 2500);
    } catch {
      onNotify('error', 'Gagal menyalin otomatis. Silakan blok kode pada kotak skrip lalu salin manual.');
    }
  };

  const handleDownloadGasCode = () => {
    if (!gasConfig?.scriptCode) return;
    const blob = new Blob([gasConfig.scriptCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Code.gs';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('success', 'File Google Apps Script (Code.gs) berhasil diunduh.');
  };

  const handleRegenerateGasToken = async () => {
    setGasSaving(true);
    try {
      const res = await apiRequest<NonNullable<typeof gasConfig>>('/api/database/gas-regenerate-token', {
        method: 'POST',
      });
      setGasConfig(res.data);
      onNotify('success', 'Token sinkronisasi diperbarui. Tempel ulang kode Code.gs terbaru ke Apps Script Anda.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memperbarui token sinkronisasi.');
    } finally {
      setGasSaving(false);
    }
  };

  const saveGasConnectionSettings = async (options?: { skipInitialPush?: boolean }): Promise<boolean> => {
    setGasSaving(true);
    try {
      const trimmedUrl = gasWebAppUrlInput.trim();
      const effectiveAutoSync = trimmedUrl && !gasConfig?.webAppUrl ? true : gasAutoSyncInput;
      const res = await apiRequest<NonNullable<typeof gasConfig>>('/api/database/gas-config', {
        method: 'PUT',
        body: {
          web_app_url: trimmedUrl,
          auto_sync: effectiveAutoSync,
          skip_initial_push: options?.skipInitialPush ?? false,
        },
      });
      setGasConfig(res.data);
      setGasWebAppUrlInput(res.data.webAppUrl);
      setGasAutoSyncInput(res.data.autoSync);

      if (res.data.webAppUrl) {
        writeClientGasConnectionCache({
          webAppUrl: res.data.webAppUrl,
          autoSync: res.data.autoSync,
        });
      } else {
        clearClientGasConnectionCache();
      }

      if (res.data.initialPush?.attempted) {
        if (res.data.initialPush.success) {
          onNotify('success', 'Koneksi GAS disimpan dan 16 worksheet otomatis tersimpan ke Google Spreadsheet (Google Drive).');
        } else {
          onNotify(
            'error',
            `URL GAS tersimpan permanen, tetapi sinkronisasi otomatis ke Google Drive gagal: ${res.data.initialPush.error ?? 'Periksa deployment Apps Script.'}`
          );
          return false;
        }
      } else {
        onNotify('success', res.message || 'Konfigurasi koneksi Google Apps Script berhasil disimpan.');
      }
      await loadSheet(activeSheet, true);
      return true;
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi Apps Script.');
      return false;
    } finally {
      setGasSaving(false);
    }
  };

  const handleSaveGasConfigForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveGasConnectionSettings();
  };

  const handleGasSync = async (direction: 'push' | 'pull') => {
    if (
      gasConfig &&
      (gasWebAppUrlInput.trim() !== gasConfig.webAppUrl || gasAutoSyncInput !== gasConfig.autoSync)
    ) {
      const saved = await saveGasConnectionSettings({ skipInitialPush: true });
      if (!saved) return;
    }
    setGasSyncing(direction);
    try {
      const res = await apiRequest<{ syncedAt?: string; totalRecords?: number }>(
        direction === 'push' ? '/api/database/gas-push' : '/api/database/gas-pull',
        { method: 'POST' }
      );
      onNotify('success', res.message);
      await loadGasConfig();
      await loadSheet(activeSheet);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error
          ? err.message
          : direction === 'push'
            ? 'Gagal mengirim data ke Google Sheets.'
            : 'Gagal menarik data dari Google Sheets.'
      );
    } finally {
      setGasSyncing(null);
    }
  };

  const handleTestGasConnection = async () => {
    if (
      gasConfig &&
      (gasWebAppUrlInput.trim() !== gasConfig.webAppUrl || gasAutoSyncInput !== gasConfig.autoSync)
    ) {
      const saved = await saveGasConnectionSettings({ skipInitialPush: true });
      if (!saved) return;
    }
    setGasTesting(true);
    try {
      const res = await apiRequest<NonNullable<typeof gasDiag>>('/api/database/gas-test', {
        method: 'POST',
      });
      setGasDiag(res.data);
      onNotify('success', res.data.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke Google Apps Script.';
      setGasDiag({
        connected: false,
        spreadsheetName: '-',
        laptopCount: 0,
        latencyMs: 0,
        message: msg,
      });
      onNotify('error', msg);
    } finally {
      setGasTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Database Spreadsheet (16 Worksheet)</h1>
          <p className="text-sm text-slate-600 mt-0.5 font-mono">
            {data?.meta.spreadsheet_name ?? 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAutoCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            Buat Database Spreadsheet Otomatis
          </button>
          <button
            type="button"
            onClick={() => openGasModal('script')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#17365D] bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5" />
            Google Apps Script (.gs)
          </button>
          <button
            type="button"
            onClick={handleSetup}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sinkronisasi Skema (setupDatabase)
          </button>
          <button
            type="button"
            onClick={handleValidate}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#17365D] bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Validasi Integritas (validateDatabase)
          </button>
          <button
            type="button"
            onClick={handleBackup}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5" />
            Buat Backup
          </button>
          <button
            type="button"
            onClick={handleExportWorkbook}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor 16 Sheet (.xls)
          </button>
        </div>
      </div>

      {/* Persistent Google Apps Script Connection Status Panel */}
      <div
        data-testid="gas-status-panel"
        className={`rounded-lg border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
          gasConfig?.webAppUrl
            ? 'bg-emerald-50/70 border-emerald-200 text-slate-800'
            : 'bg-slate-50 border-slate-200 text-slate-700'
        }`}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <Link2 className={`w-4 h-4 shrink-0 ${gasConfig?.webAppUrl ? 'text-emerald-700' : 'text-slate-500'}`} />
            <span className={gasConfig?.webAppUrl ? 'text-emerald-900' : 'text-slate-800'}>
              {gasConfig?.webAppUrl
                ? gasConfig.autoSync
                  ? 'Google Apps Script Terhubung (Sinkronisasi Dua Arah Otomatis Aktif)'
                  : 'Google Apps Script Tersimpan (Sinkronisasi Otomatis Nonaktif)'
                : 'Google Apps Script Belum Dihubungkan'}
            </span>
          </div>
          {gasConfig?.webAppUrl ? (
            <div className="text-xs text-slate-600 space-y-0.5">
              <div className="font-mono text-[11px] text-slate-800 truncate" title={gasConfig.webAppUrl}>
                {gasConfig.webAppUrl}
              </div>
              {gasConfig.lastSyncAt && (
                <div className="text-[11px] text-slate-500 font-mono">
                  Sinkronisasi terakhir: {formatWaktuID(gasConfig.lastSyncAt)}
                </div>
              )}
              {gasDiag && (
                <div
                  className={`text-[11px] font-medium ${
                    gasDiag.connected ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
                  {gasDiag.message}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Tempel URL Web App Google Apps Script sekali pada tab Koneksi Web App agar data tersinkronisasi otomatis ke Google Sheets.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {gasConfig?.webAppUrl && (
            <button
              type="button"
              disabled={gasTesting}
              onClick={handleTestGasConnection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-lg whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${gasTesting ? 'animate-spin' : ''}`} />
              {gasTesting ? 'Menguji...' : 'Uji Koneksi GAS'}
            </button>
          )}
          <button
            type="button"
            onClick={() => openGasModal('connect')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#17365D] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5" />
            {gasConfig?.webAppUrl ? 'Kelola Koneksi GAS' : 'Hubungkan Apps Script'}
          </button>
        </div>
      </div>

      {validation && (
        <div
          className={`p-4 rounded-lg border text-sm ${
            validation.valid ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>
              Hasil validateDatabase(): {validation.valid ? 'SELURUH RELASI & KUNCI VALID' : 'DITEMUKAN MASALAH INTEGRITAS'}
            </span>
            <span className="font-mono text-xs tabular-nums">
              {validation.worksheet_count} Worksheet · {validation.total_records} Total Baris
            </span>
          </div>
          {validation.issues.length > 0 && (
            <ul className="mt-2 list-disc list-inside text-xs space-y-1">
              {validation.issues.map((issue, idx) => (
                <li key={idx}>
                  [{issue.severity}] {issue.worksheet}: {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 16 Worksheet Tabs */}
      {data && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
            {data.overview.map((ws) => (
              <button
                key={ws.name}
                type="button"
                onClick={() => setActiveSheet(ws.name)}
                className={`px-2.5 py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap ${
                  activeSheet === ws.name
                    ? 'bg-[#17365D] text-white border-[#17365D]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {ws.name} <span className="opacity-75">({ws.rowCount})</span>
              </button>
            ))}
          </div>

          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Worksheet: <strong className="font-mono text-[#17365D]">{data.activeSheet.name}</strong> · PK:{' '}
              <span className="font-mono">{data.activeSheet.primaryKey}</span>
            </span>
            <span className="font-mono tabular-nums">
              {data.activeSheet.columns.length} Kolom · {data.activeSheet.rows.length} Baris
            </span>
          </div>

          {loading ? (
            <LoadingState message="Membaca worksheet..." />
          ) : (
            <div className="overflow-x-auto max-h-[440px]">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="sticky top-0 bg-slate-100 z-10">
                  <tr>
                    <th className="border-b border-r border-slate-200 px-3 py-2 font-mono text-slate-500">#</th>
                    {data.activeSheet.columns.map((col) => (
                      <th
                        key={col}
                        className="border-b border-r border-slate-200 px-3 py-2 font-mono font-semibold text-[#17365D] whitespace-nowrap"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.activeSheet.rows.length === 0 ? (
                    <tr>
                      <td colSpan={data.activeSheet.columns.length + 1} className="p-6 text-center text-slate-500">
                        Worksheet ini belum memiliki baris data.
                      </td>
                    </tr>
                  ) : (
                    data.activeSheet.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="border-r border-slate-100 px-3 py-2 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                        {data.activeSheet.columns.map((col) => (
                          <td
                            key={col}
                            className="border-r border-slate-100 px-3 py-2 font-mono text-slate-700 max-w-xs truncate"
                            title={String(row[col] ?? '')}
                          >
                            {String(row[col] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {data && data.backups.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-[#17365D] mb-3">Riwayat File Backup Tersimpan</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {data.backups.slice(0, 6).map((b) => (
              <div key={b.filename} className="py-2 flex items-center justify-between">
                <span className="font-mono font-medium text-slate-800">{b.filename}</span>
                <span className="font-mono text-slate-500 tabular-nums">
                  {formatWaktuID(b.created_at)} · {Math.round(b.size_bytes / 1024)} KB
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal
        open={showAutoCreateModal}
        title="Buat Database Spreadsheet Otomatis (16 Sheet)"
        onClose={() => {
          if (!creatingDb) setShowAutoCreateModal(false);
        }}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleAutoCreateDatabase} className="space-y-4">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Sistem akan membuat dan menyusun file database spreadsheet lengkap berisi <strong>16 worksheet</strong> standar (<span className="font-mono">USERS, ROLES, PEMINJAM, LAPTOP, KATEGORI, LOKASI, PENGAJUAN, PEMINJAMAN, DETAIL_PEMINJAMAN, PENGEMBALIAN, DETAIL_PENGEMBALIAN, PEMELIHARAAN, RIWAYAT_STATUS, LOG_AKTIVITAS, PENGATURAN, NOTIFIKASI</span>) beserta header kolom dan master data awal.
          </p>

          <div className="space-y-2.5">
            <span className="block text-xs font-semibold text-slate-700">Pilih Mode Pembuatan</span>
            <label
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                autoCreateMode === 'complete_missing'
                  ? 'border-emerald-600 bg-emerald-50/60'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="auto-create-mode"
                value="complete_missing"
                checked={autoCreateMode === 'complete_missing'}
                onChange={() => setAutoCreateMode('complete_missing')}
                className="mt-0.5 text-emerald-700"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-900">Lengkapi &amp; Bangun Otomatis (Aman — Data Lama Tetap Tersimpan)</div>
                <div className="text-slate-600 mt-0.5">
                  Membuat worksheet/header yang belum tersedia, melengkapi master role, kategori, lokasi, serta pengaturan tanpa menghapus data laptop atau transaksi yang sudah ada.
                </div>
              </div>
            </label>

            <label
              className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                autoCreateMode === 'fresh_reset'
                  ? 'border-amber-600 bg-amber-50/60'
                  : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="auto-create-mode"
                value="fresh_reset"
                checked={autoCreateMode === 'fresh_reset'}
                onChange={() => setAutoCreateMode('fresh_reset')}
                className="mt-0.5 text-amber-700"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-900">Buat Ulang Database 16 Sheet Baru (Backup Otomatis Dulu)</div>
                <div className="text-slate-600 mt-0.5">
                  Mencadangkan database saat ini secara otomatis ke folder backup, lalu membentuk struktur database 16 sheet baru yang bersih (akun Super Admin tetap dipertahankan).
                </div>
              </div>
            </label>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSampleData}
                onChange={(e) => setIncludeSampleData(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#17365D]"
              />
              <span className="text-xs text-slate-700">
                Sertakan data contoh sekolah (8 laptop SMP &amp; SMA, 5 peminjam contoh, serta akun petugas &amp; guru bila inventaris masih kosong).
              </span>
            </label>

            <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={downloadXlsAfter}
                onChange={(e) => setDownloadXlsAfter(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#17365D]"
              />
              <span className="text-xs text-slate-700">
                Otomatis unduh salinan file Spreadsheet 16 sheet (<span className="font-mono">.xls</span>) setelah pembuatan selesai.
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={creatingDb}
              onClick={() => setShowAutoCreateModal(false)}
              className="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creatingDb}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
            >
              <FilePlus2 className="w-4 h-4" />
              {creatingDb ? 'Membuat Database...' : 'Buat Database Sekarang'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={showGasModal}
        title="Google Apps Script — Penghubung Database 16 Sheet"
        onClose={() => {
          if (!gasSaving && !gasSyncing) setShowGasModal(false);
        }}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setGasTab('script')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                gasTab === 'script' ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Kode Google Apps Script (Code.gs)
            </button>
            <button
              type="button"
              onClick={() => setGasTab('connect')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                gasTab === 'connect' ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Koneksi Web App &amp; Sinkronisasi
            </button>
          </div>

          {gasLoading ? (
            <LoadingState message="Menyiapkan kode Google Apps Script..." />
          ) : gasTab === 'script' ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-slate-700 space-y-1.5">
                <div className="font-semibold text-[#17365D]">Langkah Menghubungkan Google Spreadsheet dengan Database 16 Sheet:</div>
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    Buka Google Spreadsheet Anda (atau unggah file <span className="font-mono">.xls</span> hasil <em>Buat Database Spreadsheet Otomatis</em> ke Google Drive lalu buka dengan Google Sheets).
                  </li>
                  <li>
                    Klik menu <strong>Ekstensi → Apps Script</strong>, hapus kode bawaan, lalu tempel kode <span className="font-mono">Code.gs</span> di bawah dan simpan.
                  </li>
                  <li>
                    Muat ulang Google Sheets untuk memakai menu <strong>Katalog Laptop Albashiroh</strong> (Tarik Data / Kirim Perubahan ke Aplikasi).
                  </li>
                  <li>
                    Untuk sinkronisasi dua arah dari aplikasi web: klik <strong>Terapkan → Deployment baru → Aplikasi web</strong> (akses: <em>Siapa saja</em>), lalu tempel URL-nya pada tab <strong>Koneksi Web App</strong>.
                  </li>
                </ol>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyGasCode}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
                  >
                    {gasCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {gasCopied ? 'Tersalin!' : 'Salin Kode Code.gs'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadGasCode}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh Code.gs
                  </button>
                </div>
                <button
                  type="button"
                  disabled={gasSaving}
                  onClick={handleRegenerateGasToken}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Buat Ulang Token Sinkronisasi
                </button>
              </div>

              <div>
                <label htmlFor="gas-script-preview" className="sr-only">
                  Kode Google Apps Script Code.gs
                </label>
                <textarea
                  id="gas-script-preview"
                  readOnly
                  value={gasConfig?.scriptCode ?? ''}
                  rows={14}
                  className="w-full p-3 font-mono text-[11px] leading-relaxed bg-slate-900 text-slate-100 border border-slate-700 rounded-lg focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveGasConfigForm} className="space-y-4">
              <div>
                <label htmlFor="gas-webapp-url" className="block text-xs font-semibold text-slate-700 mb-1">
                  URL Web App Google Apps Script
                </label>
                <input
                  id="gas-webapp-url"
                  type="url"
                  value={gasWebAppUrlInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGasWebAppUrlInput(val);
                    if (val.trim() && !gasConfig?.webAppUrl) {
                      setGasAutoSyncInput(true);
                    }
                  }}
                  placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Sekali memasukkan URL Web App Google Apps Script berakhiran <span className="font-mono">/exec</span> dan menekan Simpan, seluruh 16 worksheet langsung tersimpan ke Google Spreadsheet di Google Drive Anda.
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gasAutoSyncInput}
                  onChange={(e) => setGasAutoSyncInput(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#17365D]"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  Sinkronisasi dua arah otomatis aktif: perubahan di aplikasi otomatis tersimpan ke Google Drive, dan perubahan pada Google Spreadsheet otomatis tampil di aplikasi.
                </span>
              </label>

              {gasConfig?.lastSyncAt && (
                <p className="text-xs text-slate-600 font-mono">
                  Sinkronisasi terakhir: {formatWaktuID(gasConfig.lastSyncAt)}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={gasSaving || gasSyncing !== null}
                    onClick={() => handleGasSync('push')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {gasSyncing === 'push' ? 'Mengirim...' : 'Kirim ke Google Sheets (Push)'}
                  </button>
                  <button
                    type="button"
                    disabled={gasSaving || gasSyncing !== null}
                    onClick={() => handleGasSync('pull')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#17365D] bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {gasSyncing === 'pull' ? 'Menarik...' : 'Tarik dari Google Sheets (Pull)'}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={gasSaving || gasSyncing !== null}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg disabled:opacity-50"
                >
                  {gasSaving ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
                </button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}

// ==================== USERS & BORROWERS ====================
export function UserManagementView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);

  const [username, setUsername] = useState('');
  const [namaLengkap, setNamaLengkap] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('ROL-PETUGAS');
  const [unitAkses, setUnitAkses] = useState<UnitAkses>('SMA');
  const [submitting, setSubmitting] = useState(false);

  const loadUsers = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<{ users: SafeUser[]; roles: RoleRecord[] }>('/api/users');
      setUsers(res.data.users);
      setRoles(res.data.roles);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat pengguna.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers(false);
  }, []);

  useRealtimeSync(() => loadUsers(true));

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: { username, nama_lengkap: namaLengkap, email, password, role_id: roleId, unit_akses: unitAkses },
      });
      onNotify('success', `Akun ${username} berhasil dibuat.`);
      setShowModal(false);
      setUsername('');
      setNamaLengkap('');
      setEmail('');
      setPassword('');
      await loadUsers();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat akun.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (u: SafeUser) => {
    try {
      await apiRequest(`/api/users/${u.user_id}`, {
        method: 'PUT',
        body: { status_aktif: !u.status_aktif },
      });
      onNotify('success', `Status akun ${u.username} diperbarui.`);
      await loadUsers();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Manajemen Pengguna & Hak Akses</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Kelola akun Super Admin, Petugas SMP/SMA, dan Peminjam dengan pembatasan unit pendidikan.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg self-start whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" />
          Tambah Pengguna
        </button>
      </div>

      {loading ? (
        <LoadingState message="Memuat daftar pengguna..." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Username</th>
                  <th className="py-3 px-4">Nama Lengkap</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Akses Unit</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.user_id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D]">{u.username}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{u.nama_lengkap}</div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">{u.nama_role}</td>
                    <td className="py-3 px-4 text-xs font-mono">{u.unit_akses}</td>
                    <td className="py-3 px-4">
                      <StatusBadge status={u.status_aktif ? 'AKTIF' : 'NONAKTIF'} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleActive(u)}
                        className="px-3 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50"
                      >
                        {u.status_aktif ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={showModal} title="Tambah Akun Pengguna" onClose={() => setShowModal(false)} maxWidth="max-w-lg">
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap</label>
            <input
              type="text"
              required
              value={namaLengkap}
              onChange={(e) => setNamaLengkap(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {roles.map((r) => (
                  <option key={r.role_id} value={r.role_id}>
                    {r.nama_role}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit Akses</label>
              <select
                value={unitAkses}
                onChange={(e) => setUnitAkses(e.target.value as UnitAkses)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="SEMUA">SEMUA (SMP & SMA)</option>
                <option value="SMA">SMA</option>
                <option value="SMP">SMP</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Kata Sandi Awal (min. 6 karakter)</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" disabled={submitting} className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg">
              Simpan Akun
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function BorrowerManagementView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [list, setList] = useState<PeminjamRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingBorrower, setEditingBorrower] = useState<PeminjamRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PeminjamRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [nomorInduk, setNomorInduk] = useState('');
  const [nama, setNama] = useState('');
  const [unit, setUnit] = useState<UnitPendidikan>('SMA');
  const [tipe, setTipe] = useState<'GURU' | 'STAF' | 'SISWA'>('GURU');
  const [kelasJabatan, setKelasJabatan] = useState('');
  const [statusAktif, setStatusAktif] = useState(true);

  const loadBorrowers = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<PeminjamRecord[]>('/api/borrowers');
      setList(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat peminjam.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadBorrowers(false);
  }, []);

  useRealtimeSync(() => loadBorrowers(true));

  const openCreateModal = () => {
    setEditingBorrower(null);
    setNomorInduk('');
    setNama('');
    setUnit('SMA');
    setTipe('GURU');
    setKelasJabatan('');
    setStatusAktif(true);
    setShowModal(true);
  };

  const openEditModal = (b: PeminjamRecord) => {
    setEditingBorrower(b);
    setNomorInduk(b.nomor_induk);
    setNama(b.nama_lengkap);
    setUnit(b.unit_pendidikan);
    setTipe(b.tipe_peminjam);
    setKelasJabatan(b.kelas_jabatan);
    setStatusAktif(b.status_aktif);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingBorrower) {
        await apiRequest(`/api/borrowers/${editingBorrower.peminjam_id}`, {
          method: 'PUT',
          body: {
            nomor_induk: nomorInduk,
            nama_lengkap: nama,
            unit_pendidikan: unit,
            tipe_peminjam: tipe,
            kelas_jabatan: kelasJabatan,
            status_aktif: statusAktif,
          },
        });
        onNotify('success', `Data peminjam ${nama} berhasil diperbarui.`);
      } else {
        await apiRequest('/api/borrowers', {
          method: 'POST',
          body: {
            nomor_induk: nomorInduk,
            nama_lengkap: nama,
            unit_pendidikan: unit,
            tipe_peminjam: tipe,
            kelas_jabatan: kelasJabatan,
          },
        });
        onNotify('success', `Data peminjam ${nama} berhasil ditambahkan.`);
      }
      setShowModal(false);
      setEditingBorrower(null);
      await loadBorrowers();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan data peminjam.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (b: PeminjamRecord) => {
    try {
      await apiRequest(`/api/borrowers/${b.peminjam_id}`, {
        method: 'PUT',
        body: { status_aktif: !b.status_aktif },
      });
      onNotify('success', `Status peminjam ${b.nama_lengkap} diperbarui.`);
      await loadBorrowers();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memperbarui status.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/borrowers/${deleteTarget.peminjam_id}`, {
        method: 'DELETE',
      });
      onNotify('success', `Data peminjam ${deleteTarget.nama_lengkap} berhasil dihapus.`);
      setDeleteTarget(null);
      await loadBorrowers();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menghapus peminjam.');
      setDeleteTarget(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Data Peminjam (Guru, Staf & Siswa)</h1>
          <p className="text-sm text-slate-600 mt-0.5">Kelola profil peminjam resmi unit SMP & SMA IT Albashiroh Turen.</p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg self-start whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" />
          Tambah Peminjam
        </button>
      </div>

      {loading ? (
        <LoadingState message="Memuat data peminjam..." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">NIP / NIS</th>
                  <th className="py-3 px-4">Nama Lengkap</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4">Tipe & Kelas/Jabatan</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((b) => (
                  <tr key={b.peminjam_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#17365D] whitespace-nowrap">{b.nomor_induk}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{b.nama_lengkap}</td>
                    <td className="py-3 px-4">{b.unit_pendidikan}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {b.tipe_peminjam} · {b.kelas_jabatan}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={b.status_aktif ? 'AKTIF' : 'NONAKTIF'} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(b)}
                          aria-label={`Edit ${b.nama_lengkap}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#17365D] bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleStatus(b)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          {b.status_aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(b)}
                          aria-label={`Hapus ${b.nama_lengkap}`}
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
      )}

      <Modal
        open={showModal}
        title={editingBorrower ? `Edit Data Peminjam — ${editingBorrower.nama_lengkap}` : 'Tambah Data Peminjam'}
        onClose={() => {
          setShowModal(false);
          setEditingBorrower(null);
        }}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="bor-induk" className="block text-xs font-medium text-slate-700 mb-1">
                NIP / NIS / Nomor Induk
              </label>
              <input
                id="bor-induk"
                type="text"
                required
                value={nomorInduk}
                onChange={(e) => setNomorInduk(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label htmlFor="bor-unit" className="block text-xs font-medium text-slate-700 mb-1">
                Unit Pendidikan
              </label>
              <select
                id="bor-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as UnitPendidikan)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="SMA">SMA</option>
                <option value="SMP">SMP</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="bor-nama" className="block text-xs font-medium text-slate-700 mb-1">
              Nama Lengkap
            </label>
            <input
              id="bor-nama"
              type="text"
              required
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="bor-tipe" className="block text-xs font-medium text-slate-700 mb-1">
                Tipe
              </label>
              <select
                id="bor-tipe"
                value={tipe}
                onChange={(e) => setTipe(e.target.value as 'GURU' | 'STAF' | 'SISWA')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="GURU">Guru</option>
                <option value="STAF">Staf</option>
                <option value="SISWA">Siswa</option>
              </select>
            </div>
            <div>
              <label htmlFor="bor-kelas" className="block text-xs font-medium text-slate-700 mb-1">
                Kelas / Jabatan
              </label>
              <input
                id="bor-kelas"
                type="text"
                required
                value={kelasJabatan}
                onChange={(e) => setKelasJabatan(e.target.value)}
                placeholder="Guru Mapel / XI IPA 1"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          {editingBorrower && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={statusAktif}
                onChange={(e) => setStatusAktif(e.target.checked)}
              />
              Status peminjam aktif (dapat mengajukan peminjaman)
            </label>
          )}
          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setShowModal(false);
                setEditingBorrower(null);
              }}
              className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : editingBorrower ? 'Simpan Perubahan' : 'Simpan Peminjam'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Data Peminjam?"
        message={`Data peminjam "${deleteTarget?.nama_lengkap}" (${deleteTarget?.nomor_induk}) akan dihapus secara permanen.`}
        confirmLabel="Ya, Hapus Peminjam"
        danger
        loading={submitting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// ==================== HISTORY, NOTIFICATIONS, SETTINGS ====================
export function HistoryView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [subTab, setSubTab] = useState<'logs' | 'status'>('logs');
  const [logs, setLogs] = useState<LogAktivitasRecord[]>([]);
  const [statusHistory, setStatusHistory] = useState<Array<RiwayatStatusRecord & { kode_inventaris: string }>>([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<{ logs: LogAktivitasRecord[]; statusHistory: Array<RiwayatStatusRecord & { kode_inventaris: string }> }>('/api/logs');
      setLogs(res.data.logs);
      setStatusHistory(res.data.statusHistory);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat riwayat.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs(false);
  }, []);

  useRealtimeSync(() => loadLogs(true));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Riwayat Status & Log Aktivitas</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Rekaman audit permanen seluruh perubahan status perangkat dan aktivitas pengguna (tidak dapat dihapus).
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
              subTab === 'logs' ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600'
            }`}
          >
            Log Aktivitas ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('status')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
              subTab === 'status' ? 'bg-white text-[#17365D] shadow-sm' : 'text-slate-600'
            }`}
          >
            Riwayat Status Laptop ({statusHistory.length})
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Memuat catatan audit..." />
      ) : subTab === 'logs' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="py-3 px-4">Waktu</th>
                  <th className="py-3 px-4">Pengguna</th>
                  <th className="py-3 px-4">Peran</th>
                  <th className="py-3 px-4">Aksi</th>
                  <th className="py-3 px-4">Modul</th>
                  <th className="py-3 px-4">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.log_id}>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap tabular-nums text-slate-500">{formatWaktuID(l.waktu)}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{l.username}</td>
                    <td className="py-2.5 px-4 font-mono">{l.role}</td>
                    <td className="py-2.5 px-4 font-mono text-[#17365D]">{l.aksi}</td>
                    <td className="py-2.5 px-4">{l.modul}</td>
                    <td className="py-2.5 px-4 text-slate-600">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="py-3 px-4">Waktu</th>
                  <th className="py-3 px-4">Kode Laptop</th>
                  <th className="py-3 px-4">Perubahan Status</th>
                  <th className="py-3 px-4">Referensi</th>
                  <th className="py-3 px-4">Diubah Oleh</th>
                  <th className="py-3 px-4">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statusHistory.map((r) => (
                  <tr key={r.riwayat_id}>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap tabular-nums text-slate-500">{formatWaktuID(r.waktu_perubahan)}</td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#17365D]">{r.kode_inventaris}</td>
                    <td className="py-2.5 px-4 font-mono">
                      {r.status_lama} → <strong>{r.status_baru}</strong>
                    </td>
                    <td className="py-2.5 px-4 font-mono">{r.referensi_transaksi}</td>
                    <td className="py-2.5 px-4">{r.diubah_oleh}</td>
                    <td className="py-2.5 px-4 text-slate-600">{r.keterangan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationsView({
  onNotify,
  onCountUpdated,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
  onCountUpdated: () => void;
}) {
  const [items, setItems] = useState<NotifikasiRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadNotifications = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<NotifikasiRecord[]>('/api/notifications');
      setItems(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat notifikasi.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadNotifications(false);
  }, []);

  useRealtimeSync(() => {
    void loadNotifications(true);
    onCountUpdated();
  });

  const markRead = async (id: string) => {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
    await loadNotifications();
    onCountUpdated();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17365D]">Pusat Notifikasi</h1>
          <p className="text-sm text-slate-600 mt-0.5">Pemberitahuan pengajuan, persetujuan, pengingat, dan pengembalian.</p>
        </div>
        {items.some((i) => !i.sudah_dibaca) && (
          <button
            type="button"
            onClick={() => markRead('all')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#17365D] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4" />
            Tandai Semua Dibaca
          </button>
        )}
      </div>

      {loading ? (
        <LoadingState message="Memuat notifikasi..." />
      ) : items.length === 0 ? (
        <EmptyState title="Tidak ada notifikasi" description="Semua pemberitahuan aktivitas Anda akan muncul di sini." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {items.map((n) => (
            <div key={n.notifikasi_id} className={`p-4 flex items-start justify-between gap-4 ${n.sudah_dibaca ? 'bg-white' : 'bg-blue-50/40'}`}>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{n.judul}</span>
                  {!n.sudah_dibaca && (
                    <span className="text-[11px] font-semibold text-[#2563EB]">Baru</span>
                  )}
                </div>
                <p className="text-sm text-slate-600 mt-0.5">{n.pesan}</p>
                <p className="text-xs font-mono text-slate-400 mt-1 tabular-nums">{formatWaktuID(n.created_at)}</p>
              </div>
              {!n.sudah_dibaca && (
                <button
                  type="button"
                  onClick={() => markRead(n.notifikasi_id)}
                  className="px-3 py-1 text-xs font-medium text-[#17365D] bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Tandai Dibaca
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  onNotify,
}: {
  onNotify: (type: 'success' | 'error', message: string) => void;
}) {
  const [settings, setSettings] = useState<PengaturanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const loadSettings = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<PengaturanRecord[]>('/api/settings');
      setSettings(res.data);
    } catch (err) {
      if (!silent) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memuat pengaturan.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings(false);
  }, []);

  useRealtimeSync(() => {
    if (!dirty && !saving) {
      void loadSettings(true);
    }
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<PengaturanRecord[]>('/api/settings', {
        method: 'PUT',
        body: { settings: settings.map((s) => ({ kunci: s.kunci, nilai: s.nilai })) },
      });
      setSettings(res.data);
      setDirty(false);
      onNotify('success', 'Pengaturan aplikasi berhasil disimpan.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Memuat pengaturan..." />;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-[#17365D]">Pengaturan Aplikasi</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Konfigurasi identitas sekolah, batas peminjaman, dan pembatasan akses unit petugas.
        </p>
      </div>

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        {settings.map((s, idx) => (
          <div key={s.kunci} className="pb-4 border-b border-slate-100 last:border-b-0 last:pb-0">
            <label htmlFor={`set-${s.kunci}`} className="block text-sm font-semibold text-slate-800">
              {s.kunci}
            </label>
            <p className="text-xs text-slate-500 mb-2">{s.deskripsi}</p>
            <input
              id={`set-${s.kunci}`}
              type="text"
              value={s.nilai}
              onChange={(e) => {
                const next = [...settings];
                next[idx] = { ...s, nilai: e.target.value };
                setSettings(next);
                setDirty(true);
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        ))}
        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 text-sm font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg"
          >
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>
      </form>
    </div>
  );
}
