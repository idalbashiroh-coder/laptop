import { Printer, Scissors, X } from 'lucide-react';
import { useState } from 'react';
import { F4_PAGE_CONFIG, formatTanggalID, paginateCardsForF4 } from '../../shared/businessRules.ts';

export interface PrintableLoanData {
  nomor_transaksi: string;
  nama_institusi?: string;
  nama_peminjam: string;
  unit_pendidikan: string;
  kelas_jabatan: string;
  mata_pelajaran?: string;
  keperluan: string;
  tanggal_peminjaman?: string;
  mulai_dari_jam?: string;
  sampai_jam?: string;
  tanggal_serah_terima: string;
  tanggal_rencana_kembali: string;
  nama_guru_mapel: string;
  nama_petugas: string;
  items: Array<{
    kode_inventaris: string;
    merek: string;
    model: string;
  }>;
}

export function LoanCard7x10({
  loan,
  cutGuide = false,
}: {
  loan: PrintableLoanData;
  cutGuide?: boolean;
}) {
  return (
    <div
      className={cutGuide ? 'p-[1mm] border border-dashed border-slate-400 print:border-slate-400' : ''}
      style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
    >
      <div
        className="print-card-7x10 mx-auto bg-white border-2 border-[#17365D] text-slate-900 flex flex-col justify-between"
        style={{ width: '70mm', minHeight: '100mm', padding: '3.5mm' }}
      >
        <div>
          {/* Header */}
          <div className="flex items-center gap-2 pb-2 border-b border-[#17365D]">
            <img
              src="/src/assets/images/school_emblem_albashiroh_1796651821678.jpg"
              alt="Logo Sekolah Albashiroh"
              referrerPolicy="no-referrer"
              className="w-8 h-8 object-contain shrink-0"
            />
            <div className="leading-tight">
              <div className="text-[8px] font-bold tracking-wide text-[#17365D]">
                {loan.nama_institusi || 'SMA & SMP IT ALBASHIROH TUREN'}
              </div>
              <div className="text-[10px] font-bold text-slate-900 mt-0.5">
                KARTU BUKTI PEMINJAMAN LAPTOP
              </div>
            </div>
          </div>

          {/* Transaction ID */}
          <div className="mt-1.5 py-1 px-1.5 bg-slate-50 border border-slate-200 flex items-center justify-between text-[8.5px]">
            <span className="text-slate-600">No. Transaksi</span>
            <span className="font-mono font-semibold text-[#17365D] tabular-nums">{loan.nomor_transaksi}</span>
          </div>

          {/* Borrower Metadata */}
          <table className="w-full text-[8.5px] mt-1.5 border-collapse">
            <tbody>
              <tr>
                <td className="py-0.5 text-slate-600 w-[24mm]">Peminjam</td>
                <td className="py-0.5 font-semibold">: {loan.nama_peminjam}</td>
              </tr>
              <tr>
                <td className="py-0.5 text-slate-600">Unit / Kelas</td>
                <td className="py-0.5">: {loan.unit_pendidikan} · {loan.kelas_jabatan}</td>
              </tr>
              <tr>
                <td className="py-0.5 text-slate-600">Mata Pelajaran</td>
                <td className="py-0.5">: {loan.mata_pelajaran || '-'}</td>
              </tr>
              <tr>
                <td className="py-0.5 text-slate-600">Keperluan</td>
                <td className="py-0.5">: {loan.keperluan}</td>
              </tr>
              <tr>
                <td className="py-0.5 text-slate-600">Tanggal Pinjam</td>
                <td className="py-0.5 font-mono tabular-nums">
                  : {formatTanggalID(loan.tanggal_peminjaman || loan.tanggal_serah_terima)} (1 Hari)
                </td>
              </tr>
              <tr>
                <td className="py-0.5 text-slate-600">Jam Pinjam</td>
                <td className="py-0.5 font-mono tabular-nums">
                  :{' '}
                  {loan.mulai_dari_jam && loan.mulai_dari_jam !== '-'
                    ? `${loan.mulai_dari_jam} – ${loan.sampai_jam} WIB`
                    : formatTanggalID(loan.tanggal_rencana_kembali)}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Laptop List */}
          <div className="mt-2">
            <div className="text-[8px] font-semibold text-[#17365D] mb-0.5">Daftar Laptop ({loan.items.length} Unit):</div>
            <table className="w-full text-[8px] border border-slate-300 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-300 px-1 py-0.5 text-left">Kode Inv.</th>
                  <th className="border border-slate-300 px-1 py-0.5 text-left">Perangkat</th>
                </tr>
              </thead>
              <tbody>
                {loan.items.map((item) => (
                  <tr key={item.kode_inventaris}>
                    <td className="border border-slate-300 px-1 py-0.5 font-mono font-medium">{item.kode_inventaris}</td>
                    <td className="border border-slate-300 px-1 py-0.5">{item.merek} {item.model}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3 Signatures */}
        <div className="mt-3 pt-2 border-t border-slate-200 grid grid-cols-3 gap-1.5 text-center text-[7.5px]">
          <div>
            <div className="text-slate-600">Peminjam</div>
            <div className="h-7" />
            <div className="font-semibold border-t border-slate-400 pt-0.5 text-[7px] leading-tight break-words">{loan.nama_peminjam}</div>
          </div>
          <div>
            <div className="text-slate-600">Guru Mapel</div>
            <div className="h-7" />
            <div className="font-semibold border-t border-slate-400 pt-0.5 text-[7px] leading-tight break-words">{loan.nama_guru_mapel || '(..............)'}</div>
          </div>
          <div>
            <div className="text-slate-600">Petugas</div>
            <div className="h-7" />
            <div className="font-semibold border-t border-slate-400 pt-0.5 text-[7px] leading-tight break-words">{loan.nama_petugas}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LoanCardPrintModal({
  loan,
  onClose,
}: {
  loan: PrintableLoanData | null;
  onClose: () => void;
}) {
  if (!loan) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto print:static print:bg-transparent print:p-0">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-xl p-6 print:border-0 print:shadow-none print:p-0 print:max-w-none">
        <div className="flex items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200 no-print">
          <div>
            <h2 className="text-base font-semibold text-[#17365D]">Pratinjau Kartu Bukti Peminjaman (7 × 10 cm)</h2>
            <p className="text-xs text-slate-500">Proporsi cetak presisi 70mm × 100mm siap cetak.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#17365D] rounded-lg hover:bg-[#102642] whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Cetak Kartu
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau kartu"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <LoanCard7x10 loan={loan} />
      </div>
    </div>
  );
}

export function LoanCardsF4PrintModal({
  loans,
  onClose,
}: {
  loans: PrintableLoanData[] | null;
  onClose: () => void;
}) {
  const [showCutGuide, setShowCutGuide] = useState(true);

  if (!loans || loans.length === 0) return null;

  const pages = paginateCardsForF4(loans, F4_PAGE_CONFIG.cardsPerPage);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pratinjau Cetak Banyak Kartu Kertas F4"
      className="fixed inset-0 z-50 bg-slate-900/70 overflow-y-auto p-3 sm:p-6 print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="max-w-5xl mx-auto space-y-5 print:max-w-none print:space-y-0">
        {/* Sticky Print Toolbar */}
        <div className="sticky top-0 z-10 bg-white rounded-xl border border-slate-200 shadow-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
          <div>
            <h2 className="text-base font-bold text-[#17365D]">
              Cetak Massal Kartu Peminjaman — Kertas {F4_PAGE_CONFIG.paperName} ({F4_PAGE_CONFIG.widthMm} × {F4_PAGE_CONFIG.heightMm} mm)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {loans.length} kartu dipilih · {pages.length} lembar F4 ({F4_PAGE_CONFIG.columns} × {F4_PAGE_CONFIG.rows} kartu ukuran 7 × 10 cm per lembar)
            </p>
          </div>
          <div className="flex items-center flex-wrap gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCutGuide}
                onChange={(e) => setShowCutGuide(e.target.checked)}
              />
              <Scissors className="w-3.5 h-3.5 text-slate-500" />
              Garis potong
            </label>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#17365D] hover:bg-[#102642] rounded-lg whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Cetak Kertas F4
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau cetak F4"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* F4 Sheet Previews */}
        <div className="space-y-6 print:space-y-0">
          {pages.map((pageLoans, pageIdx) => (
            <div key={pageIdx} className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
              <div className="text-xs font-semibold text-slate-200 mb-1.5 text-center no-print">
                Lembar F4 #{pageIdx + 1} dari {pages.length} ({pageLoans.length} kartu)
              </div>
              <div
                data-testid={`f4-sheet-${pageIdx + 1}`}
                className="print-f4-sheet mx-auto bg-white border border-slate-300 shadow-lg"
                style={{
                  width: `${F4_PAGE_CONFIG.widthMm}mm`,
                  minHeight: `${F4_PAGE_CONFIG.heightMm}mm`,
                  padding: '7mm',
                }}
              >
                <div
                  className="print-f4-grid grid justify-center"
                  style={{
                    gridTemplateColumns: `repeat(${F4_PAGE_CONFIG.columns}, ${F4_PAGE_CONFIG.cardWidthMm}mm)`,
                    gap: '4mm 10mm',
                  }}
                >
                  {pageLoans.map((loan) => (
                    <LoanCard7x10 key={loan.nomor_transaksi} loan={loan} cutGuide={showCutGuide} />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
