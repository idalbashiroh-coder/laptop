import {
  WORKSHEET_SCHEMAS,
  type DatabaseValidationReport,
  type DetailPeminjamanRecord,
  type DetailPengembalianRecord,
  type KategoriRecord,
  type LaptopRecord,
  type LoanStatus,
  type LokasiRecord,
  type PemeliharaanRecord,
  type PeminjamanRecord,
  type PeminjamRecord,
  type PengajuanRecord,
  type PengaturanRecord,
  type PublicBorrowerOption,
  type RoleCode,
  type RoleRecord,
  type SafeUser,
  type SpreadsheetWorkbook,
  type UnitAkses,
  type UnitPendidikan,
  type UserRecord,
  type WorksheetName,
} from './types';

export function formatTanggalID(isoDate: string | undefined | null): string {
  if (!isoDate) return '-';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    const match = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    return String(isoDate);
  }
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(parsed);
}

export function formatWaktuID(isoDate: string | undefined | null): string {
  if (!isoDate) return '-';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return String(isoDate);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

export function formatRupiah(amount: number | undefined | null): string {
  const num = Number(amount ?? 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Number.isFinite(num) ? num : 0);
}

export function safeJsonParse<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getTodayJakartaISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseBoundaryMs(value: string, isEnd: boolean): number {
  const trimmed = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T${isEnd ? '23:59:59' : '00:00:00'}+07:00`).getTime();
  }
  return new Date(trimmed).getTime();
}

export function datesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  const a1 = parseBoundaryMs(startA, false);
  const a2 = parseBoundaryMs(endA, true);
  const b1 = parseBoundaryMs(startB, false);
  const b2 = parseBoundaryMs(endB, true);
  if ([a1, a2, b1, b2].some((v) => Number.isNaN(v))) {
    return false;
  }
  return a1 <= b2 && b1 <= a2;
}

export function isLaptopBookable(laptop: LaptopRecord): boolean {
  if (laptop.is_deleted) return false;
  if (laptop.status !== 'TERSEDIA') return false;
  if (laptop.kondisi === 'RUSAK') return false;
  return true;
}

export function hasLaptopScheduleConflict(
  laptopId: string,
  startDate: string,
  endDate: string,
  loans: PeminjamanRecord[],
  loanDetails: DetailPeminjamanRecord[],
  excludeLoanId?: string,
  requests?: PengajuanRecord[]
): boolean {
  const activeLoans = new Map<string, PeminjamanRecord>();
  for (const loan of loans) {
    if (excludeLoanId && loan.peminjaman_id === excludeLoanId) continue;
    if (loan.status_transaksi === 'AKTIF' || loan.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN') {
      activeLoans.set(loan.peminjaman_id, loan);
    }
  }

  for (const detail of loanDetails) {
    if (detail.laptop_id !== laptopId) continue;
    if (detail.status_item === 'DIKEMBALIKAN') continue;
    const parentLoan = activeLoans.get(detail.peminjaman_id);
    if (!parentLoan) continue;
    const linkedReq = requests?.find((r) => r.pengajuan_id === parentLoan.pengajuan_id);
    const existingStart = linkedReq
      ? `${linkedReq.tanggal_peminjaman}T${linkedReq.mulai_dari_jam}:00+07:00`
      : parentLoan.tanggal_serah_terima || parentLoan.created_at;
    const existingEnd = linkedReq
      ? `${linkedReq.tanggal_peminjaman}T${linkedReq.sampai_jam}:00+07:00`
      : parentLoan.tanggal_rencana_kembali;
    if (datesOverlap(startDate, endDate, existingStart, existingEnd)) {
      return true;
    }
  }
  return false;
}

export interface RequestValidationParams {
  borrower: PeminjamRecord | undefined;
  tanggalPeminjaman: string;
  mulaiDariJam: string;
  sampaiJam: string;
  jumlahLaptop: number;
  maxLaptopPerRequest: number;
  preferredLaptopIds: string[];
  laptops: LaptopRecord[];
  loans: PeminjamanRecord[];
  loanDetails: DetailPeminjamanRecord[];
  requests?: PengajuanRecord[];
}

function parseTimeMinutes(hhmm: string): number | null {
  const m = String(hhmm ?? '').trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function validateBorrowingRequest(params: RequestValidationParams): {
  valid: boolean;
  error?: string;
} {
  if (!params.borrower) {
    return { valid: false, error: 'Data peminjam tidak ditemukan.' };
  }
  if (!params.borrower.status_aktif) {
    return { valid: false, error: 'Akun peminjam berstatus nonaktif dan tidak dapat mengajukan peminjaman.' };
  }

  const dateStr = String(params.tanggalPeminjaman ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN(new Date(`${dateStr}T00:00:00+07:00`).getTime())) {
    return { valid: false, error: 'Tanggal peminjaman harus valid (berlaku 1 hari pada tanggal tersebut).' };
  }

  const startMins = parseTimeMinutes(params.mulaiDariJam);
  const endMins = parseTimeMinutes(params.sampaiJam);
  if (startMins === null || endMins === null) {
    return { valid: false, error: 'Jam mulai (Mulai Dari Jam) dan jam selesai (Sampai Jam) harus valid (format JJ:MM).' };
  }
  if (endMins <= startMins) {
    return { valid: false, error: 'Sampai Jam harus lebih akhir dari Mulai Dari Jam pada hari yang sama.' };
  }

  if (!Number.isInteger(params.jumlahLaptop) || params.jumlahLaptop < 1) {
    return { valid: false, error: 'Jumlah laptop minimal 1 unit.' };
  }
  if (params.jumlahLaptop > params.maxLaptopPerRequest) {
    return {
      valid: false,
      error: `Jumlah laptop melebihi batas maksimal (${params.maxLaptopPerRequest} unit per pengajuan).`,
    };
  }

  if (params.preferredLaptopIds.length > params.jumlahLaptop) {
    return {
      valid: false,
      error: 'Jumlah laptop pilihan melebihi jumlah laptop yang diajukan.',
    };
  }

  const startIso = `${dateStr}T${params.mulaiDariJam.trim()}:00+07:00`;
  const endIso = `${dateStr}T${params.sampaiJam.trim()}:00+07:00`;

  for (const id of params.preferredLaptopIds) {
    const laptop = params.laptops.find((l) => l.laptop_id === id && !l.is_deleted);
    if (!laptop) {
      return { valid: false, error: `Laptop pilihan (${id}) tidak ditemukan.` };
    }
    if (laptop.kondisi === 'RUSAK' || laptop.status === 'RUSAK') {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} sedang rusak dan tidak dapat dipinjam.`,
      };
    }
    if (laptop.status === 'PEMELIHARAAN') {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} sedang dalam pemeliharaan.`,
      };
    }
    if (laptop.status !== 'TERSEDIA') {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} tidak tersedia (status: ${laptop.status}).`,
      };
    }
    if (
      hasLaptopScheduleConflict(
        id,
        startIso,
        endIso,
        params.loans,
        params.loanDetails,
        undefined,
        params.requests
      )
    ) {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} memiliki benturan jadwal peminjaman pada jam tersebut.`,
      };
    }
  }

  return { valid: true };
}

export function canCancelRequest(request: PengajuanRecord, user: SafeUser): boolean {
  if (request.status_pengajuan !== 'MENUNGGU_PERSETUJUAN') {
    return false;
  }
  if (user.role_code === 'SUPER_ADMIN') return true;
  if (user.role_code === 'PEMINJAM') {
    return Boolean(user.peminjam_id && user.peminjam_id === request.peminjam_id);
  }
  return false;
}

export function canDeleteBorrower(
  peminjamId: string,
  requests: PengajuanRecord[],
  loans: PeminjamanRecord[]
): { allowed: boolean; reason?: string } {
  const hasRequest = requests.some((r) => r.peminjam_id === peminjamId);
  const hasLoan = loans.some((l) => l.peminjam_id === peminjamId);
  if (hasRequest || hasLoan) {
    return {
      allowed: false,
      reason:
        'Peminjam tidak dapat dihapus karena masih memiliki riwayat pengajuan atau transaksi peminjaman. Gunakan tombol Nonaktifkan jika sudah tidak aktif.',
    };
  }
  return { allowed: true };
}

export function canDeleteLaptop(params: {
  laptop: LaptopRecord;
  requests: PengajuanRecord[];
  loanDetails: DetailPeminjamanRecord[];
  returnDetails: DetailPengembalianRecord[];
  maintenances: PemeliharaanRecord[];
}): { allowed: boolean; reason?: string } {
  const { laptop, requests, loanDetails, returnDetails, maintenances } = params;
  if (laptop.status === 'DIPESAN' || laptop.status === 'DIPINJAM') {
    return {
      allowed: false,
      reason: `Laptop ${laptop.kode_inventaris} tidak dapat dihapus karena sedang berstatus ${laptop.status}.`,
    };
  }
  const hasLoanDetail = loanDetails.some((d) => d.laptop_id === laptop.laptop_id);
  const hasReturnDetail = returnDetails.some((rd) => rd.laptop_id === laptop.laptop_id);
  const hasMaintenance = maintenances.some((m) => m.laptop_id === laptop.laptop_id);
  const hasActiveRequest = requests.some((req) => {
    if (req.status_pengajuan !== 'MENUNGGU_PERSETUJUAN' && req.status_pengajuan !== 'DISETUJUI') {
      return false;
    }
    return safeJsonParse<string[]>(req.laptop_pilihan_ids_json, []).includes(laptop.laptop_id);
  });

  if (hasLoanDetail || hasReturnDetail || hasMaintenance || hasActiveRequest) {
    return {
      allowed: false,
      reason:
        'Laptop tidak dapat dihapus karena sudah tercatat pada pengajuan aktif, peminjaman, pengembalian, atau riwayat pemeliharaan. Gunakan tombol Nonaktifkan jika perangkat sudah tidak dipakai.',
    };
  }

  return { allowed: true };
}

export type PermissionAction =
  | 'VIEW_ALL_UNITS'
  | 'MANAGE_USERS'
  | 'MANAGE_SETTINGS'
  | 'MANAGE_DATABASE'
  | 'VIEW_LOGS'
  | 'MANAGE_INVENTORY'
  | 'MANAGE_BORROWERS'
  | 'APPROVE_REQUESTS'
  | 'HANDOVER_LOAN'
  | 'PROCESS_RETURN'
  | 'MANAGE_MAINTENANCE'
  | 'VIEW_REPORTS'
  | 'CREATE_REQUEST';

const ROLE_PERMISSION_MAP: Record<RoleCode, PermissionAction[]> = {
  SUPER_ADMIN: [
    'VIEW_ALL_UNITS',
    'MANAGE_USERS',
    'MANAGE_SETTINGS',
    'MANAGE_DATABASE',
    'VIEW_LOGS',
    'MANAGE_INVENTORY',
    'MANAGE_BORROWERS',
    'APPROVE_REQUESTS',
    'HANDOVER_LOAN',
    'PROCESS_RETURN',
    'MANAGE_MAINTENANCE',
    'VIEW_REPORTS',
    'CREATE_REQUEST',
  ],
  PETUGAS: [
    'VIEW_LOGS',
    'MANAGE_INVENTORY',
    'MANAGE_BORROWERS',
    'APPROVE_REQUESTS',
    'HANDOVER_LOAN',
    'PROCESS_RETURN',
    'MANAGE_MAINTENANCE',
    'VIEW_REPORTS',
  ],
  PEMINJAM: ['CREATE_REQUEST'],
};

export function checkPermission(
  roleCode: RoleCode,
  unitAkses: UnitAkses,
  action: PermissionAction,
  targetUnit?: UnitPendidikan
): boolean {
  const allowedActions = ROLE_PERMISSION_MAP[roleCode] ?? [];
  if (!allowedActions.includes(action)) {
    return false;
  }
  if (roleCode === 'SUPER_ADMIN' || unitAkses === 'SEMUA' || !targetUnit) {
    return true;
  }
  return unitAkses === targetUnit;
}

export function computeLoanStatusAfterReturn(items: DetailPeminjamanRecord[]): LoanStatus {
  if (items.length === 0) return 'SELESAI';
  const returnedCount = items.filter((item) => item.status_item === 'DIKEMBALIKAN').length;
  if (returnedCount === 0) return 'AKTIF';
  if (returnedCount < items.length) return 'SEBAGIAN_DIKEMBALIKAN';
  return 'SELESAI';
}

export function validateDatabaseIntegrity(workbook: SpreadsheetWorkbook): DatabaseValidationReport {
  const issues: DatabaseValidationReport['issues'] = [];
  const summary = {} as Record<WorksheetName, number>;

  for (const schema of WORKSHEET_SCHEMAS) {
    const rows = workbook.sheets[schema.name] as unknown as Array<Record<string, unknown>> | undefined;
    const headers = workbook.headers?.[schema.name];

    if (!Array.isArray(rows)) {
      issues.push({
        severity: 'ERROR',
        worksheet: schema.name,
        message: `Worksheet ${schema.name} tidak ditemukan atau format tidak valid.`,
      });
      summary[schema.name] = 0;
      continue;
    }

    summary[schema.name] = rows.length;

    if (!Array.isArray(headers) || headers.join('|') !== schema.columns.join('|')) {
      issues.push({
        severity: 'ERROR',
        worksheet: schema.name,
        message: `Header kolom worksheet ${schema.name} tidak sesuai skema standar.`,
      });
    }

    const seenKeys = new Set<string>();
    for (const row of rows) {
      const pk = String(row[schema.primaryKey] ?? '').trim();
      if (!pk) {
        issues.push({
          severity: 'ERROR',
          worksheet: schema.name,
          message: `Baris tanpa Primary Key (${schema.primaryKey}) ditemukan.`,
        });
      } else if (seenKeys.has(pk)) {
        issues.push({
          severity: 'ERROR',
          worksheet: schema.name,
          message: `Duplikasi Primary Key '${pk}' pada kolom ${schema.primaryKey}.`,
        });
      } else {
        seenKeys.add(pk);
      }
    }
  }

  // Unique business keys: LAPTOP.kode_inventaris & PEMINJAMAN.nomor_transaksi
  const invCodes = new Set<string>();
  for (const laptop of workbook.sheets.LAPTOP) {
    const code = laptop.kode_inventaris.trim().toUpperCase();
    if (!code) {
      issues.push({ severity: 'ERROR', worksheet: 'LAPTOP', message: `Laptop ${laptop.laptop_id} belum memiliki kode_inventaris.` });
    } else if (invCodes.has(code)) {
      issues.push({ severity: 'ERROR', worksheet: 'LAPTOP', message: `Duplikasi kode_inventaris '${code}'.` });
    }
    invCodes.add(code);
  }

  const trxNumbers = new Set<string>();
  for (const loan of workbook.sheets.PEMINJAMAN) {
    const trx = loan.nomor_transaksi.trim().toUpperCase();
    if (trxNumbers.has(trx)) {
      issues.push({ severity: 'ERROR', worksheet: 'PEMINJAMAN', message: `Duplikasi nomor_transaksi '${trx}'.` });
    }
    trxNumbers.add(trx);
  }

  // Foreign Key Checks
  const roleIds = new Set(workbook.sheets.ROLES.map((r) => r.role_id));
  const userIds = new Set(workbook.sheets.USERS.map((u) => u.user_id));
  const peminjamIds = new Set(workbook.sheets.PEMINJAM.map((p) => p.peminjam_id));
  const laptopIds = new Set(workbook.sheets.LAPTOP.map((l) => l.laptop_id));
  const pengajuanIds = new Set(workbook.sheets.PENGAJUAN.map((q) => q.pengajuan_id));
  const peminjamanIds = new Set(workbook.sheets.PEMINJAMAN.map((m) => m.peminjaman_id));
  const detailPeminjamanIds = new Set(workbook.sheets.DETAIL_PEMINJAMAN.map((d) => d.detail_peminjaman_id));
  const pengembalianIds = new Set(workbook.sheets.PENGEMBALIAN.map((k) => k.pengembalian_id));

  for (const u of workbook.sheets.USERS) {
    if (!roleIds.has(u.role_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'USERS', message: `User ${u.user_id} merujuk role_id '${u.role_id}' yang tidak ada.` });
    }
  }
  for (const p of workbook.sheets.PEMINJAM) {
    if (p.user_id && !userIds.has(p.user_id)) {
      issues.push({ severity: 'WARNING', worksheet: 'PEMINJAM', message: `Peminjam ${p.peminjam_id} merujuk user_id '${p.user_id}' yang tidak ada.` });
    }
  }
  for (const req of workbook.sheets.PENGAJUAN) {
    if (!peminjamIds.has(req.peminjam_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'PENGAJUAN', message: `Pengajuan ${req.pengajuan_id} merujuk peminjam_id '${req.peminjam_id}' yang tidak valid.` });
    }
  }
  for (const loan of workbook.sheets.PEMINJAMAN) {
    if (loan.pengajuan_id && !pengajuanIds.has(loan.pengajuan_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'PEMINJAMAN', message: `Peminjaman ${loan.peminjaman_id} merujuk pengajuan_id '${loan.pengajuan_id}' yang tidak valid.` });
    }
    if (!peminjamIds.has(loan.peminjam_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'PEMINJAMAN', message: `Peminjaman ${loan.peminjaman_id} merujuk peminjam_id '${loan.peminjam_id}' yang tidak valid.` });
    }
  }
  for (const d of workbook.sheets.DETAIL_PEMINJAMAN) {
    if (!peminjamanIds.has(d.peminjaman_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'DETAIL_PEMINJAMAN', message: `Detail ${d.detail_peminjaman_id} merujuk peminjaman_id '${d.peminjaman_id}' yang tidak valid.` });
    }
    if (!laptopIds.has(d.laptop_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'DETAIL_PEMINJAMAN', message: `Detail ${d.detail_peminjaman_id} merujuk laptop_id '${d.laptop_id}' yang tidak valid.` });
    }
  }
  for (const ret of workbook.sheets.PENGEMBALIAN) {
    if (!peminjamanIds.has(ret.peminjaman_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'PENGEMBALIAN', message: `Pengembalian ${ret.pengembalian_id} merujuk peminjaman_id '${ret.peminjaman_id}' yang tidak valid.` });
    }
  }
  for (const rd of workbook.sheets.DETAIL_PENGEMBALIAN) {
    if (!pengembalianIds.has(rd.pengembalian_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'DETAIL_PENGEMBALIAN', message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk pengembalian_id '${rd.pengembalian_id}' yang tidak valid.` });
    }
    if (!detailPeminjamanIds.has(rd.detail_peminjaman_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'DETAIL_PENGEMBALIAN', message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk detail_peminjaman_id '${rd.detail_peminjaman_id}' yang tidak valid.` });
    }
    if (!laptopIds.has(rd.laptop_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'DETAIL_PENGEMBALIAN', message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk laptop_id '${rd.laptop_id}' yang tidak valid.` });
    }
  }
  for (const m of workbook.sheets.PEMELIHARAAN) {
    if (!laptopIds.has(m.laptop_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'PEMELIHARAAN', message: `Pemeliharaan ${m.pemeliharaan_id} merujuk laptop_id '${m.laptop_id}' yang tidak valid.` });
    }
  }
  for (const r of workbook.sheets.RIWAYAT_STATUS) {
    if (!laptopIds.has(r.laptop_id)) {
      issues.push({ severity: 'ERROR', worksheet: 'RIWAYAT_STATUS', message: `Riwayat ${r.riwayat_id} merujuk laptop_id '${r.laptop_id}' yang tidak valid.` });
    }
  }

  // Consistency check: Laptops with active unreturned DETAIL_PEMINJAMAN should be DIPESAN or DIPINJAM
  const activeAllocatedLaptopIds = new Set<string>();
  const activeLoanIdSet = new Set(
    workbook.sheets.PEMINJAMAN.filter(
      (l) => l.status_transaksi === 'AKTIF' || l.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN'
    ).map((l) => l.peminjaman_id)
  );
  for (const d of workbook.sheets.DETAIL_PEMINJAMAN) {
    if (activeLoanIdSet.has(d.peminjaman_id) && d.status_item !== 'DIKEMBALIKAN') {
      activeAllocatedLaptopIds.add(d.laptop_id);
    }
  }
  for (const l of workbook.sheets.LAPTOP) {
    if (activeAllocatedLaptopIds.has(l.laptop_id) && l.status === 'TERSEDIA') {
      issues.push({
        severity: 'WARNING',
        worksheet: 'LAPTOP',
        message: `Laptop ${l.kode_inventaris} memiliki transaksi aktif tetapi berstatus TERSEDIA.`,
      });
    }
  }

  const totalRecords = Object.values(summary).reduce((acc, n) => acc + n, 0);
  return {
    valid: issues.filter((i) => i.severity === 'ERROR').length === 0,
    checked_at: new Date().toISOString(),
    worksheet_count: WORKSHEET_SCHEMAS.length,
    total_records: totalRecords,
    issues,
    summary,
  };
}

function escapeXml(value: unknown): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSpreadsheetMLWorkbook(
  sheets: Array<{ name: string; columns: string[]; rows: Array<Record<string, unknown>> }>
): string {
  const worksheetXml = sheets
    .map((sheet) => {
      const safeName = escapeXml(sheet.name.slice(0, 31));
      const headerRow = `<Row ss:StyleID="Header">${sheet.columns
        .map((col) => `<Cell><Data ss:Type="String">${escapeXml(col)}</Data></Cell>`)
        .join('')}</Row>`;
      const dataRows = sheet.rows
        .map((row) => {
          const cells = sheet.columns
            .map((col) => {
              const rawVal = row[col];
              if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
                return `<Cell><Data ss:Type="Number">${rawVal}</Data></Cell>`;
              }
              return `<Cell><Data ss:Type="String">${escapeXml(
                typeof rawVal === 'object' && rawVal !== null ? JSON.stringify(rawVal) : rawVal ?? ''
              )}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cells}</Row>`;
        })
        .join('');
      return `<Worksheet ss:Name="${safeName}"><Table>${headerRow}${dataRows}</Table></Worksheet>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#17365D" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${worksheetXml}
</Workbook>`;
}

/**
 * Search active borrowers by NISN/NIP (nomor_induk) or >= 3 characters of name.
 * Strips private contact info (no_hp, email, user_id) for public lookup safety.
 */
export function searchPublicBorrowers(
  borrowers: PeminjamRecord[],
  query: string,
  limit = 15
): PublicBorrowerOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const matches = borrowers.filter((b) => {
    if (!b.status_aktif) return false;
    const idLower = b.nomor_induk.trim().toLowerCase();
    const nameLower = b.nama_lengkap.trim().toLowerCase();

    if (q.length >= 2 && idLower === q) {
      return true;
    }
    if (q.length < 3) {
      return false;
    }
    return idLower.includes(q) || nameLower.includes(q);
  });

  return matches.slice(0, limit).map((b) => ({
    peminjam_id: b.peminjam_id,
    nomor_induk: b.nomor_induk,
    nama_lengkap: b.nama_lengkap,
    unit_pendidikan: b.unit_pendidikan,
    tipe_peminjam: b.tipe_peminjam,
    kelas_jabatan: b.kelas_jabatan,
  }));
}

export const F4_PAGE_CONFIG = {
  paperName: 'F4 (Folio)',
  widthMm: 215,
  heightMm: 330,
  cardWidthMm: 70,
  cardHeightMm: 100,
  columns: 2,
  rows: 3,
  cardsPerPage: 6,
} as const;

export function paginateCardsForF4<T>(
  cards: readonly T[],
  cardsPerPage: number = F4_PAGE_CONFIG.cardsPerPage
): T[][] {
  if (cards.length === 0) return [];
  const size = Number.isFinite(cardsPerPage) && cardsPerPage >= 1 ? Math.floor(cardsPerPage) : F4_PAGE_CONFIG.cardsPerPage;
  const pages: T[][] = [];
  for (let i = 0; i < cards.length; i += size) {
    pages.push(cards.slice(i, i + size));
  }
  return pages;
}

export function shouldSyncDatabaseVersion(
  knownVersion: string | null,
  incomingVersion: string | null | undefined
): boolean {
  if (!incomingVersion) return false;
  if (!knownVersion) return false;
  return knownVersion !== incomingVersion;
}

export type AutoCreateDatabaseMode = 'complete_missing' | 'fresh_reset';

export interface AutoCreateWorkbookPlanInput {
  mode: AutoCreateDatabaseMode;
  existing?: Partial<SpreadsheetWorkbook> | null;
  defaults: {
    roles: RoleRecord[];
    categories: KategoriRecord[];
    locations: LokasiRecord[];
    settings: PengaturanRecord[];
  };
  now: string;
}

export interface AutoCreateWorkbookPlanResult {
  workbook: SpreadsheetWorkbook;
  worksheetCount: number;
  totalRecords: number;
  preservedAdminsCount: number;
  summary: Record<WorksheetName, number>;
}

export function buildAutoCreatedWorkbookPlan(
  input: AutoCreateWorkbookPlanInput
): AutoCreateWorkbookPlanResult {
  const { mode, existing, defaults, now } = input;
  const headers = {} as Record<WorksheetName, string[]>;
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }

  const existingSheets = existing?.sheets;
  const preservedAdmins: UserRecord[] = Array.isArray(existingSheets?.USERS)
    ? existingSheets.USERS.filter((u) => u.role_id === 'ROL-ADMIN')
    : [];

  let workbook: SpreadsheetWorkbook;

  if (mode === 'fresh_reset') {
    const preservedGasSettings = Array.isArray(existingSheets?.PENGATURAN)
      ? existingSheets.PENGATURAN.filter((s) => String(s.kunci ?? '').startsWith('GAS_')).map((s) => ({ ...s }))
      : [];
    const resetSettings = defaults.settings.map((s) => ({ ...s }));
    for (const gs of preservedGasSettings) {
      if (!resetSettings.some((s) => s.kunci === gs.kunci)) {
        resetSettings.push(gs);
      }
    }

    workbook = {
      meta: {
        spreadsheet_name: 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH',
        schema_version: '1.0.0',
        timezone: 'Asia/Jakarta',
        initialized_at: now,
        last_updated_at: now,
      },
      headers,
      sheets: {
        USERS: preservedAdmins.map((u) => ({ ...u })),
        ROLES: defaults.roles.map((r) => ({ ...r })),
        PEMINJAM: [],
        LAPTOP: [],
        KATEGORI: defaults.categories.map((c) => ({ ...c })),
        LOKASI: defaults.locations.map((l) => ({ ...l })),
        PENGAJUAN: [],
        PEMINJAMAN: [],
        DETAIL_PEMINJAMAN: [],
        PENGEMBALIAN: [],
        DETAIL_PENGEMBALIAN: [],
        PEMELIHARAAN: [],
        RIWAYAT_STATUS: [],
        LOG_AKTIVITAS: [],
        PENGATURAN: resetSettings,
        NOTIFIKASI: [],
      },
    };
  } else {
    const existingSettings = Array.isArray(existingSheets?.PENGATURAN)
      ? existingSheets.PENGATURAN.map((s) => ({ ...s }))
      : [];
    for (const defSetting of defaults.settings) {
      if (!existingSettings.some((s) => s.kunci === defSetting.kunci)) {
        existingSettings.push({ ...defSetting });
      }
    }

    workbook = {
      meta: {
        spreadsheet_name: existing?.meta?.spreadsheet_name || 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH',
        schema_version: existing?.meta?.schema_version || '1.0.0',
        timezone: existing?.meta?.timezone || 'Asia/Jakarta',
        initialized_at: existing?.meta?.initialized_at || now,
        last_updated_at: now,
      },
      headers,
      sheets: {
        USERS: Array.isArray(existingSheets?.USERS) ? existingSheets.USERS.map((x) => ({ ...x })) : [],
        ROLES: existingSheets?.ROLES?.length ? existingSheets.ROLES.map((x) => ({ ...x })) : defaults.roles.map((r) => ({ ...r })),
        PEMINJAM: Array.isArray(existingSheets?.PEMINJAM) ? existingSheets.PEMINJAM.map((x) => ({ ...x })) : [],
        LAPTOP: Array.isArray(existingSheets?.LAPTOP) ? existingSheets.LAPTOP.map((x) => ({ ...x })) : [],
        KATEGORI: existingSheets?.KATEGORI?.length ? existingSheets.KATEGORI.map((x) => ({ ...x })) : defaults.categories.map((c) => ({ ...c })),
        LOKASI: existingSheets?.LOKASI?.length ? existingSheets.LOKASI.map((x) => ({ ...x })) : defaults.locations.map((l) => ({ ...l })),
        PENGAJUAN: Array.isArray(existingSheets?.PENGAJUAN) ? existingSheets.PENGAJUAN.map((x) => ({ ...x })) : [],
        PEMINJAMAN: Array.isArray(existingSheets?.PEMINJAMAN) ? existingSheets.PEMINJAMAN.map((x) => ({ ...x })) : [],
        DETAIL_PEMINJAMAN: Array.isArray(existingSheets?.DETAIL_PEMINJAMAN) ? existingSheets.DETAIL_PEMINJAMAN.map((x) => ({ ...x })) : [],
        PENGEMBALIAN: Array.isArray(existingSheets?.PENGEMBALIAN) ? existingSheets.PENGEMBALIAN.map((x) => ({ ...x })) : [],
        DETAIL_PENGEMBALIAN: Array.isArray(existingSheets?.DETAIL_PENGEMBALIAN) ? existingSheets.DETAIL_PENGEMBALIAN.map((x) => ({ ...x })) : [],
        PEMELIHARAAN: Array.isArray(existingSheets?.PEMELIHARAAN) ? existingSheets.PEMELIHARAAN.map((x) => ({ ...x })) : [],
        RIWAYAT_STATUS: Array.isArray(existingSheets?.RIWAYAT_STATUS) ? existingSheets.RIWAYAT_STATUS.map((x) => ({ ...x })) : [],
        LOG_AKTIVITAS: Array.isArray(existingSheets?.LOG_AKTIVITAS) ? existingSheets.LOG_AKTIVITAS.map((x) => ({ ...x })) : [],
        PENGATURAN: existingSettings.length ? existingSettings : defaults.settings.map((s) => ({ ...s })),
        NOTIFIKASI: Array.isArray(existingSheets?.NOTIFIKASI) ? existingSheets.NOTIFIKASI.map((x) => ({ ...x })) : [],
      },
    };
  }

  const summary = {} as Record<WorksheetName, number>;
  let totalRecords = 0;
  for (const schema of WORKSHEET_SCHEMAS) {
    const count = workbook.sheets[schema.name].length;
    summary[schema.name] = count;
    totalRecords += count;
  }

  return {
    workbook,
    worksheetCount: WORKSHEET_SCHEMAS.length,
    totalRecords,
    preservedAdminsCount: preservedAdmins.length,
    summary,
  };
}

export function validateGasWebAppUrl(rawUrl: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Format URL Web App Google Apps Script tidak valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'URL Web App Google Apps Script wajib menggunakan protokol HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isGoogleScriptHost = host === 'script.google.com' || host === 'script.googleusercontent.com';
  if (!isGoogleScriptHost) {
    return {
      valid: false,
      error: 'Host URL harus berasal dari script.google.com atau script.googleusercontent.com.',
    };
  }
  if (host === 'script.google.com' && !parsed.pathname.startsWith('/macros/') && !parsed.pathname.startsWith('/a/')) {
    return {
      valid: false,
      error: 'URL Web App Google Apps Script harus berformat https://script.google.com/macros/s/.../exec.',
    };
  }
  if (parsed.pathname.endsWith('/dev')) {
    return {
      valid: false,
      error: 'Gunakan URL Web App produksi yang berakhiran /exec (bukan URL uji /dev).',
    };
  }
  return { valid: true, normalized: parsed.toString() };
}

export const GAS_PASSWORD_MASK = '[TERENKRIPSI_SERVER]';
export const GAS_TOKEN_MASK = '[TOKEN_TERENKRIPSI_SERVER]';

export function buildGasExportPayload(wb: SpreadsheetWorkbook): {
  meta: SpreadsheetWorkbook['meta'];
  schemas: Array<{ name: WorksheetName; columns: string[] }>;
  sheets: Record<WorksheetName, Array<Record<string, unknown>>>;
} {
  const sheets = {} as Record<WorksheetName, Array<Record<string, unknown>>>;
  for (const schema of WORKSHEET_SCHEMAS) {
    const rawRows = (wb.sheets[schema.name] ?? []) as unknown as Array<Record<string, unknown>>;
    sheets[schema.name] = rawRows.map((row) => {
      if (schema.name === 'USERS') {
        return { ...row, password_hash: GAS_PASSWORD_MASK };
      }
      if (schema.name === 'PENGATURAN' && row.kunci === 'GAS_SYNC_TOKEN') {
        return { ...row, nilai: GAS_TOKEN_MASK };
      }
      return { ...row };
    });
  }
  return {
    meta: wb.meta,
    schemas: WORKSHEET_SCHEMAS.map((s) => ({ name: s.name, columns: [...s.columns] })),
    sheets,
  };
}

export function computeGasSyncDigest(sheets: Partial<Record<WorksheetName, unknown>>): string {
  const canonical: Record<string, Array<Record<string, unknown>>> = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    const rawList = Array.isArray(sheets[schema.name]) ? (sheets[schema.name] as unknown[]) : [];
    const normalizedRows: Array<Record<string, unknown>> = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const src = item as Record<string, unknown>;
      if (schema.name === 'PENGATURAN' && String(src.kunci ?? '').startsWith('GAS_')) {
        continue;
      }
      if (schema.name === 'LOG_AKTIVITAS' && String(src.target_id ?? '') === 'GAS_BRIDGE') {
        continue;
      }
      const clean: Record<string, unknown> = {};
      for (const col of schema.columns) {
        if (schema.name === 'USERS' && col === 'password_hash') {
          continue;
        }
        clean[col] = src[col] !== undefined && src[col] !== null ? src[col] : '';
      }
      normalizedRows.push(clean);
    }
    canonical[schema.name] = normalizedRows;
  }
  return JSON.stringify(canonical);
}

export function mergeGasImportedWorkbook(params: {
  existing: SpreadsheetWorkbook;
  incomingSheets: Partial<Record<WorksheetName, unknown>>;
  now: string;
}): { workbook?: SpreadsheetWorkbook; error?: string; report?: DatabaseValidationReport } {
  const { existing, incomingSheets, now } = params;
  if (!incomingSheets || typeof incomingSheets !== 'object') {
    return { error: 'Payload sheets dari Google Spreadsheet tidak valid.' };
  }

  const headers = {} as Record<WorksheetName, string[]>;
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }

  const existingUsersById = new Map(existing.sheets.USERS.map((u) => [u.user_id, u]));
  const existingGasSettings = existing.sheets.PENGATURAN.filter((p) => String(p.kunci ?? '').startsWith('GAS_'));
  const nextSheets = {} as SpreadsheetWorkbook['sheets'];

  for (const schema of WORKSHEET_SCHEMAS) {
    const incomingRaw = incomingSheets[schema.name];
    if (!Array.isArray(incomingRaw)) {
      (nextSheets as Record<string, unknown[]>)[schema.name] = [...(existing.sheets[schema.name] as unknown[])];
      continue;
    }

    const normalizedRows = incomingRaw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((row) => {
        const clean: Record<string, unknown> = {};
        for (const col of schema.columns) {
          clean[col] = row[col] !== undefined && row[col] !== null ? row[col] : '';
        }
        if (schema.name === 'USERS') {
          const userId = String(clean.user_id ?? '');
          const prevUser = existingUsersById.get(userId);
          const incomingHash = String(clean.password_hash ?? '').trim();
          if ((!incomingHash || incomingHash === GAS_PASSWORD_MASK) && prevUser) {
            clean.password_hash = prevUser.password_hash;
          }
        }
        if (schema.name === 'PENGATURAN') {
          const key = String(clean.kunci ?? '');
          const prevSetting = existingGasSettings.find((s) => s.kunci === key);
          if (key.startsWith('GAS_') && prevSetting) {
            clean.nilai = prevSetting.nilai;
            clean.updated_at = prevSetting.updated_at;
            clean.updated_by = prevSetting.updated_by;
          }
        }
        return clean;
      });

    if (schema.name === 'PENGATURAN') {
      for (const gs of existingGasSettings) {
        if (!normalizedRows.some((r) => String(r.kunci ?? '') === gs.kunci)) {
          normalizedRows.push({ ...gs });
        }
      }
    }

    (nextSheets as Record<string, unknown[]>)[schema.name] = normalizedRows;
  }

  const candidate: SpreadsheetWorkbook = {
    meta: {
      ...existing.meta,
      last_updated_at: now,
    },
    headers,
    sheets: nextSheets,
  };

  const report = validateDatabaseIntegrity(candidate);
  if (!report.valid) {
    const topIssues = report.issues
      .filter((i) => i.severity === 'ERROR')
      .slice(0, 3)
      .map((i) => `${i.worksheet}: ${i.message}`)
      .join('; ');
    return {
      error: `Validasi integritas data Google Spreadsheet gagal: ${topIssues}`,
      report,
    };
  }

  return { workbook: candidate, report };
}

export function generateGoogleAppsScriptCode(params: {
  appBaseUrl: string;
  syncToken: string;
  spreadsheetName?: string;
}): string {
  const cleanUrl = String(params.appBaseUrl ?? '').replace(/\/+$/, '');
  const safeToken = String(params.syncToken ?? '');
  const spreadsheetName = params.spreadsheetName || 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH';
  const schemaLines = WORKSHEET_SCHEMAS.map(
    (s) => `  { name: '${s.name}', columns: ${JSON.stringify(s.columns)} }`
  ).join(',\n');

  return `/**
 * GOOGLE APPS SCRIPT CONNECTOR — KATALOG PEMINJAMAN LAPTOP
 * Institusi : SMA & SMP IT ALBASHIROH TUREN
 * Database  : ${spreadsheetName} (16 Worksheet)
 *
 * Cara Pasang:
 * 1. Buka Google Spreadsheet Anda -> klik Ekstensi -> Apps Script.
 * 2. Hapus isi editor, lalu tempel seluruh kode ini dan Simpan (Ctrl+S).
 * 3. Jalankan fungsi setup16SheetsStructure() sekali dari editor Apps Script
 *    (mengaktifkan struktur 16 sheet + auto-sync otomatis saat sheet diubah).
 * 4. Klik Terapkan -> Deployment baru -> Jenis: Aplikasi web
 *    -> Yang memiliki akses: Siapa saja -> Terapkan, lalu tempel URL /exec
 *    ke menu Database 16 Sheet di aplikasi web.
 */

const ALBASHIROH_CONFIG = {
  SPREADSHEET_NAME: ${JSON.stringify(spreadsheetName)},
  APP_BASE_URL: ${JSON.stringify(cleanUrl)},
  SYNC_TOKEN: ${JSON.stringify(safeToken)},
  AUTO_SYNC_ON_CHANGE: true,
};

const WORKSHEET_SCHEMAS = [
${schemaLines}
];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Katalog Laptop Albashiroh')
    .addItem('1. Buat / Lengkapi 16 Worksheet & Header', 'setup16SheetsStructure')
    .addItem('2. Tarik Data Terbaru dari Aplikasi (Pull)', 'syncFromApp')
    .addItem('3. Kirim Perubahan Sheet ke Aplikasi (Push)', 'pushToApp')
    .addItem('4. Aktifkan Auto-Sync saat Sheet Diedit', 'enableAutoSyncOnChangeTrigger')
    .addToUi();
}

/**
 * Membuat seluruh 16 worksheet beserta header kolom resmi dan memasang
 * trigger sinkronisasi otomatis saat spreadsheet diubah.
 */
function setup16SheetsStructure() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensure16SheetsInitialized_(ss, true);

  if (ALBASHIROH_CONFIG.AUTO_SYNC_ON_CHANGE) {
    try {
      ensureAutoSyncTriggerInstalled_(ss);
    } catch (_) {
      // Abaikan jika izin trigger belum diberikan saat dipanggil dari Web App
    }
  }

  return 'Struktur 16 worksheet & auto-sync on change siap digunakan.';
}

function ensure16SheetsInitialized_(ss, forceFormat) {
  let modifiedStructure = false;
  WORKSHEET_SCHEMAS.forEach(function (schema) {
    let sheet = ss.getSheetByName(schema.name);
    let isNewSheet = false;
    if (!sheet) {
      sheet = ss.insertSheet(schema.name);
      isNewSheet = true;
      modifiedStructure = true;
    }

    if (forceFormat || isNewSheet || sheet.getLastRow() === 0) {
      const headerRange = sheet.getRange(1, 1, 1, schema.columns.length);
      headerRange.setValues([schema.columns]);
      headerRange
        .setFontWeight('bold')
        .setFontColor('#FFFFFF')
        .setBackground('#17365D');
      sheet.setFrozenRows(1);
    }
  });

  if (forceFormat || modifiedStructure) {
    const defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && ss.getSheets().length > WORKSHEET_SCHEMAS.length && defaultSheet.getLastRow() === 0) {
      ss.deleteSheet(defaultSheet);
    }
  }
}

function enableAutoSyncOnChangeTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureAutoSyncTriggerInstalled_(ss);
  showAlertSafe_('Auto-Sync saat sheet diedit berhasil diaktifkan.');
}

function ensureAutoSyncTriggerInstalled_(ss) {
  const existing = ScriptApp.getUserTriggers(ss);
  let hasEdit = false;
  let hasChange = false;
  existing.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'handleSpreadsheetChange') {
      if (trigger.getEventType() === ScriptApp.EventType.ON_EDIT) hasEdit = true;
      if (trigger.getEventType() === ScriptApp.EventType.ON_CHANGE) hasChange = true;
    }
  });
  if (!hasEdit) {
    ScriptApp.newTrigger('handleSpreadsheetChange').forSpreadsheet(ss).onEdit().create();
  }
  if (!hasChange) {
    ScriptApp.newTrigger('handleSpreadsheetChange').forSpreadsheet(ss).onChange().create();
  }
}

/**
 * Handler sinkronisasi otomatis saat ada perubahan data di Google Spreadsheet.
 */
function handleSpreadsheetChange(e) {
  if (!ALBASHIROH_CONFIG.AUTO_SYNC_ON_CHANGE) return;
  if (!ALBASHIROH_CONFIG.APP_BASE_URL || !ALBASHIROH_CONFIG.SYNC_TOKEN) return;

  try {
    const props = PropertiesService.getScriptProperties();
    const lastAppWriteMs = Number(props.getProperty('LAST_APP_WRITE_MS') || '0');
    if (Date.now() - lastAppWriteMs < 5000) {
      return;
    }

    if (e && e.range && typeof e.range.getSheet === 'function') {
      const sheetName = e.range.getSheet().getName();
      const isOfficialSheet = WORKSHEET_SCHEMAS.some(function (s) { return s.name === sheetName; });
      if (!isOfficialSheet) return;
      if (typeof e.range.getRow === 'function' && e.range.getRow() <= 1) return;
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    pushWorkbookInternal_(ss, false);
  } catch (err) {
    Logger.log('Auto-sync on change gagal: ' + (err && err.message ? err.message : String(err)));
  }
}

/**
 * Mengambil seluruh data 16 worksheet dari server aplikasi web
 * dan menulisnya otomatis ke Google Spreadsheet ini.
 */
function syncFromApp() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const url = ALBASHIROH_CONFIG.APP_BASE_URL + '/api/database/gas-export';
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: {
      'X-GAS-Token': ALBASHIROH_CONFIG.SYNC_TOKEN,
    },
    muteHttpExceptions: true,
  });

  const code = response.getResponseCode();
  const body = parseJsonResponse_(response, code);
  if (code < 200 || code >= 300 || !body.success) {
    throw new Error(body.message || 'Gagal menarik data dari aplikasi (HTTP ' + code + ').');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    markAppWriteTimestamp_();
    applyPayloadToSpreadsheet_(ss, body.data);
  } finally {
    lock.releaseLock();
  }
  showAlertSafe_('Sinkronisasi berhasil! 16 worksheet telah diperbarui dari aplikasi.');
}

/**
 * Mengirim data 16 worksheet dari Google Spreadsheet ke server aplikasi web.
 */
function pushToApp() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  pushWorkbookInternal_(ss, true);
}

function pushWorkbookInternal_(ss, interactive) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    if (interactive) {
      throw new Error('Sinkronisasi lain sedang berjalan. Coba beberapa detik lagi.');
    }
    return;
  }

  try {
    const payload = readWorkbookFromSpreadsheet_(ss);
    const url = ALBASHIROH_CONFIG.APP_BASE_URL + '/api/database/gas-import';
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'X-GAS-Token': ALBASHIROH_CONFIG.SYNC_TOKEN,
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });

    const code = response.getResponseCode();
    const body = parseJsonResponse_(response, code);
    if (code < 200 || code >= 300 || !body.success) {
      throw new Error(body.message || 'Gagal mengirim data ke aplikasi (HTTP ' + code + ').');
    }

    if (interactive) {
      showAlertSafe_('Berhasil! Data Google Spreadsheet telah tersimpan di aplikasi.');
    }
  } finally {
    lock.releaseLock();
  }
}

function markAppWriteTimestamp_() {
  try {
    PropertiesService.getScriptProperties().setProperty('LAST_APP_WRITE_MS', String(Date.now()));
  } catch (_) {
    // Abaikan jika script properties tidak tersedia
  }
}

function showAlertSafe_(msg) {
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (_) {
    Logger.log(msg);
  }
}

function parseJsonResponse_(response, code) {
  const raw = response.getContentText() || '';
  try {
    return JSON.parse(raw || '{}');
  } catch (err) {
    const lower = raw.trim().toLowerCase();
    if (lower.indexOf('<!doctype') === 0 || lower.indexOf('<html') === 0) {
      throw new Error(
        'Server aplikasi mengembalikan halaman HTML (HTTP ' +
          code +
          '). Pastikan APP_BASE_URL benar dan API serverless aktif.'
      );
    }
    throw new Error('Respon server bukan JSON yang valid (HTTP ' + code + '). ' + raw.slice(0, 140));
  }
}

/**
 * Web App Endpoint GET: dipanggil oleh aplikasi web saat menarik data dari Google Sheets.
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (!isAuthorizedRequest_(params.token)) {
      return jsonResponse_({ success: false, message: 'Token sinkronisasi tidak valid.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (params.action === 'ping') {
      return jsonResponse_({
        success: true,
        spreadsheetName: ss.getName(),
        worksheetCount: WORKSHEET_SCHEMAS.length,
        autoSyncOnChange: Boolean(ALBASHIROH_CONFIG.AUTO_SYNC_ON_CHANGE),
      });
    }

    const data = readWorkbookFromSpreadsheet_(ss);
    return jsonResponse_({
      success: true,
      message: 'Data 16 worksheet Google Spreadsheet berhasil dibaca.',
      data: data,
    });
  } catch (err) {
    return jsonResponse_({
      success: false,
      message: err && err.message ? err.message : String(err),
    });
  }
}

/**
 * Web App Endpoint POST: dipanggil otomatis oleh aplikasi web saat Push / update data.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonResponse_({
      success: false,
      message: 'Google Spreadsheet sedang memproses sinkronisasi lain. Ulangi sesaat lagi.',
    });
  }

  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const payload = JSON.parse(raw);
    if (!isAuthorizedRequest_(payload.token)) {
      return jsonResponse_({ success: false, message: 'Token sinkronisasi tidak valid.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    markAppWriteTimestamp_();
    applyPayloadToSpreadsheet_(ss, payload);
    return jsonResponse_({
      success: true,
      message: '16 worksheet berhasil diperbarui pada Google Spreadsheet.',
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return jsonResponse_({
      success: false,
      message: err && err.message ? err.message : String(err),
    });
  } finally {
    lock.releaseLock();
  }
}

function isAuthorizedRequest_(token) {
  return Boolean(token && String(token) === String(ALBASHIROH_CONFIG.SYNC_TOKEN));
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function applyPayloadToSpreadsheet_(ss, data) {
  ensure16SheetsInitialized_(ss, false);
  const sheetsData = (data && data.sheets) || {};

  WORKSHEET_SCHEMAS.forEach(function (schema) {
    const sheet = ss.getSheetByName(schema.name);
    if (!sheet) return;
    const rows = Array.isArray(sheetsData[schema.name]) ? sheetsData[schema.name] : [];

    const maxRows = sheet.getMaxRows();
    if (maxRows > 1) {
      sheet.getRange(2, 1, maxRows - 1, Math.max(sheet.getMaxColumns(), schema.columns.length)).clearContent();
    }

    const existingHeader = sheet.getRange(1, 1, 1, schema.columns.length).getValues()[0];
    const headerMismatch = schema.columns.some(function (col, idx) {
      return String(existingHeader[idx] || '').trim() !== col;
    });
    if (headerMismatch) {
      const hdrRange = sheet.getRange(1, 1, 1, schema.columns.length);
      hdrRange.setValues([schema.columns]);
      hdrRange.setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#17365D');
      sheet.setFrozenRows(1);
    }

    if (rows.length > 0) {
      const matrix = rows.map(function (row) {
        return schema.columns.map(function (col) {
          const val = row && row[col] !== undefined && row[col] !== null ? row[col] : '';
          return typeof val === 'object' ? JSON.stringify(val) : val;
        });
      });
      const dataRange = sheet.getRange(2, 1, matrix.length, schema.columns.length);
      dataRange.setNumberFormat('@');
      dataRange.setValues(matrix);
    }
  });
}

function readWorkbookFromSpreadsheet_(ss) {
  const sheets = {};
  WORKSHEET_SCHEMAS.forEach(function (schema) {
    const sheet = ss.getSheetByName(schema.name);
    if (!sheet || sheet.getLastRow() <= 1) {
      sheets[schema.name] = [];
      return;
    }
    const values = sheet.getRange(1, 1, sheet.getLastRow(), schema.columns.length).getValues();
    const headerRow = values[0].map(function (h) { return String(h).trim(); });
    const records = [];

    for (var r = 1; r < values.length; r++) {
      const rowArr = values[r];
      const hasAnyValue = rowArr.some(function (cell) { return cell !== '' && cell !== null; });
      if (!hasAnyValue) continue;

      const obj = {};
      schema.columns.forEach(function (col, idx) {
        const colPos = headerRow.indexOf(col);
        const rawVal = colPos >= 0 ? rowArr[colPos] : rowArr[idx];
        obj[col] = coerceCellValue_(col, rawVal);
      });
      records.push(obj);
    }
    sheets[schema.name] = records;
  });

  return {
    spreadsheetName: ss.getName(),
    exportedAt: new Date().toISOString(),
    sheets: sheets,
  };
}

function coerceCellValue_(columnName, val) {
  if (val instanceof Date) {
    if (columnName.indexOf('tanggal_') === 0) {
      return Utilities.formatDate(val, 'Asia/Jakarta', 'yyyy-MM-dd');
    }
    if (columnName === 'mulai_dari_jam' || columnName === 'sampai_jam') {
      return Utilities.formatDate(val, 'Asia/Jakarta', 'HH:mm');
    }
    return val.toISOString();
  }
  if (typeof val === 'boolean') {
    return val;
  }
  const str = String(val === undefined || val === null ? '' : val).trim();
  const lower = str.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  if (
    columnName === 'tahun_pembelian' ||
    columnName === 'failed_attempts' ||
    columnName === 'jumlah_laptop' ||
    columnName === 'biaya_idr'
  ) {
    const n = Number(str);
    return isNaN(n) ? 0 : n;
  }
  return str;
}
`;
}



