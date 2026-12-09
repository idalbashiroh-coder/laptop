import { AlertTriangle, CheckCircle2, Info, Laptop, Loader2, X } from 'lucide-react';
import React, { useState } from 'react';

const STATUS_STYLE_MAP: Record<string, { label: string; cls: string }> = {
  TERSEDIA: { label: 'Tersedia', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  DIPESAN: { label: 'Dipesan', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  DIPINJAM: { label: 'Dipinjam', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  PEMELIHARAAN: { label: 'Pemeliharaan', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  RUSAK: { label: 'Rusak', cls: 'bg-red-50 text-red-800 border-red-200' },
  NONAKTIF: { label: 'Nonaktif', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  BAIK: { label: 'Baik', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  CUKUP: { label: 'Cukup', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  MENUNGGU_PERSETUJUAN: { label: 'Menunggu Persetujuan', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  DISETUJUI: { label: 'Disetujui', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  DITOLAK: { label: 'Ditolak', cls: 'bg-red-50 text-red-800 border-red-200' },
  DIBATALKAN: { label: 'Dibatalkan', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  AKTIF: { label: 'Aktif', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  SEBAGIAN_DIKEMBALIKAN: { label: 'Sebagian Kembali', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  SELESAI: { label: 'Selesai', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  DIPROSES: { label: 'Diproses', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  PERLU_PEMERIKSAAN: { label: 'Perlu Pemeriksaan', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  MENUNGGU: { label: 'Menunggu', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  PROSES: { label: 'Dalam Perbaikan', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  DIKEMBALIKAN: { label: 'Dikembalikan', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  LAYAK: { label: 'Layak', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

export function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_STYLE_MAP[status] ?? {
    label: status,
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

export function LaptopPhoto({
  src,
  alt,
  className = 'w-full h-44 object-cover',
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 text-slate-400 border-b border-slate-200 ${className}`}
        aria-label={alt}
      >
        <Laptop className="w-10 h-10 mb-1 text-slate-400" />
        <span className="text-xs font-medium text-slate-500">Perangkat Sekolah</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function LoadingState({ message = 'Memuat data...' }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-slate-500">
      <Loader2 className="w-7 h-7 animate-spin text-[#17365D] mb-3" />
      <p className="text-sm font-medium">{message}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
      <div className="mx-auto w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center mb-3 text-slate-500">
        <Info className="w-5 h-5" />
      </div>
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`bg-white border border-slate-200 rounded-xl shadow-lg w-full ${maxWidth} max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold text-[#17365D]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Tutup ${title}`}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Ya, Lanjutkan',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-white border border-slate-200 rounded-xl shadow-lg w-full max-w-md p-6">
        <div className="flex items-start gap-3">
          <div className={`p-2 rounded-lg shrink-0 ${danger ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            <p className="text-sm text-slate-600 mt-1">{message}</p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 mt-6">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 text-sm font-medium text-white rounded-lg ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#17365D] hover:bg-[#102642]'
            } disabled:opacity-50`}
          >
            {loading ? 'Memproses...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastBanner({
  toast,
  onClose,
}: {
  toast: { type: 'success' | 'error'; message: string } | null;
  onClose: () => void;
}) {
  if (!toast) return null;
  const isErr = toast.type === 'error';
  return (
    <div
      role="status"
      className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-lg border shadow-md max-w-md no-print ${
        isErr ? 'bg-red-50 border-red-200 text-red-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'
      }`}
    >
      {isErr ? <AlertTriangle className="w-5 h-5 shrink-0 text-red-600" /> : <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />}
      <span className="text-sm font-medium">{toast.message}</span>
      <button type="button" onClick={onClose} aria-label="Tutup notifikasi" className="ml-2 p-1 rounded hover:bg-black/5">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
