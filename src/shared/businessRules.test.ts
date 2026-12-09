import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoCreatedWorkbookPlan,
  buildGasExportPayload,
  canCancelRequest,
  canDeleteBorrower,
  canDeleteLaptop,
  checkPermission,
  computeGasSyncDigest,
  computeLoanStatusAfterReturn,
  datesOverlap,
  F4_PAGE_CONFIG,
  formatRupiah,
  formatTanggalID,
  GAS_PASSWORD_MASK,
  GAS_TOKEN_MASK,
  generateGoogleAppsScriptCode,
  hasLaptopScheduleConflict,
  isLaptopBookable,
  mergeGasImportedWorkbook,
  paginateCardsForF4,
  searchPublicBorrowers,
  shouldSyncDatabaseVersion,
  validateBorrowingRequest,
  validateDatabaseIntegrity,
  validateGasWebAppUrl,
} from './businessRules';
import { WORKSHEET_SCHEMAS, type LaptopRecord, type PeminjamanRecord, type PeminjamRecord, type PengajuanRecord, type SafeUser, type SpreadsheetWorkbook } from './types';

function createEmptyWorkbook(): SpreadsheetWorkbook {
  const headers = {} as SpreadsheetWorkbook['headers'];
  for (const s of WORKSHEET_SCHEMAS) {
    headers[s.name] = [...s.columns];
  }
  return {
    meta: {
      spreadsheet_name: 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH',
      schema_version: '1.0.0',
      timezone: 'Asia/Jakarta',
      initialized_at: '2026-12-07T00:00:00.000Z',
      last_updated_at: '2026-12-07T00:00:00.000Z',
    },
    headers,
    sheets: {
      USERS: [],
      ROLES: [
        { role_id: 'ROL-1', kode_role: 'SUPER_ADMIN', nama_role: 'Super Admin', deskripsi: 'Full', permissions_json: '[]', is_active: true },
        { role_id: 'ROL-2', kode_role: 'PETUGAS', nama_role: 'Petugas', deskripsi: 'Ops', permissions_json: '[]', is_active: true },
        { role_id: 'ROL-3', kode_role: 'PEMINJAM', nama_role: 'Peminjam', deskripsi: 'User', permissions_json: '[]', is_active: true },
      ],
      PEMINJAM: [],
      LAPTOP: [],
      KATEGORI: [],
      LOKASI: [],
      PENGAJUAN: [],
      PEMINJAMAN: [],
      DETAIL_PEMINJAMAN: [],
      PENGEMBALIAN: [],
      DETAIL_PENGEMBALIAN: [],
      PEMELIHARAAN: [],
      RIWAYAT_STATUS: [],
      LOG_AKTIVITAS: [],
      PENGATURAN: [],
      NOTIFIKASI: [],
    },
  };
}

const sampleLaptop: LaptopRecord = {
  laptop_id: 'LPT-001',
  kode_inventaris: 'LPT-SMA-001',
  merek: 'Lenovo',
  model: 'ThinkPad L14',
  nomor_seri: 'SN-001',
  prosesor: 'Intel Core i5',
  ram: '16 GB',
  penyimpanan: '512 GB SSD',
  ukuran_layar: '14 inci',
  sistem_operasi: 'Windows 11',
  tahun_pembelian: 2025,
  kategori_id: 'KAT-1',
  lokasi_id: 'LOK-1',
  unit_kepemilikan: 'SMA',
  kondisi: 'BAIK',
  status: 'TERSEDIA',
  foto_url: '',
  aksesori_json: '["Charger","Tas"]',
  catatan: '',
  is_deleted: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const sampleBorrower: PeminjamRecord = {
  peminjam_id: 'PMJ-001',
  user_id: 'USR-003',
  nomor_induk: '19880101',
  nama_lengkap: 'Ustadz Ahmad',
  unit_pendidikan: 'SMA',
  tipe_peminjam: 'GURU',
  kelas_jabatan: 'Guru Informatika',
  status_aktif: true,
  created_at: '2026-01-01T00:00:00.000Z',
};

test('datesOverlap detects overlapping and non-overlapping ranges', () => {
  assert.equal(datesOverlap('2026-12-10', '2026-12-12', '2026-12-11', '2026-12-15'), true);
  assert.equal(datesOverlap('2026-12-10', '2026-12-12', '2026-12-12', '2026-12-14'), true);
  assert.equal(datesOverlap('2026-12-10', '2026-12-12', '2026-12-13', '2026-12-15'), false);
});

test('isLaptopBookable rejects damaged, maintenance, or deleted laptops', () => {
  assert.equal(isLaptopBookable(sampleLaptop), true);
  assert.equal(isLaptopBookable({ ...sampleLaptop, status: 'PEMELIHARAAN' }), false);
  assert.equal(isLaptopBookable({ ...sampleLaptop, kondisi: 'RUSAK' }), false);
  assert.equal(isLaptopBookable({ ...sampleLaptop, is_deleted: true }), false);
});

test('validateBorrowingRequest catches inactive borrower, invalid time ranges, and same-day schedule conflicts', () => {
  const activeLoan: PeminjamanRecord = {
    peminjaman_id: 'PJM-001',
    nomor_transaksi: 'TRX-202612-001',
    pengajuan_id: 'PGJ-001',
    peminjam_id: 'PMJ-001',
    unit_pendidikan: 'SMA',
    tanggal_serah_terima: '2026-12-10T08:00:00+07:00',
    tanggal_rencana_kembali: '2026-12-10T11:00:00+07:00',
    petugas_serah_id: 'USR-002',
    nama_guru_mapel: 'Ahmad',
    kelengkapan_serah_json: '[]',
    catatan_serah: '',
    status_transaksi: 'AKTIF',
    idempotency_key: 'k1',
    created_at: '2026-12-10T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z',
  };

  const conflictResult = hasLaptopScheduleConflict(
    'LPT-001',
    '2026-12-10T10:00:00+07:00',
    '2026-12-10T12:00:00+07:00',
    [activeLoan],
    [
      {
        detail_peminjaman_id: 'DPM-001',
        peminjaman_id: 'PJM-001',
        laptop_id: 'LPT-001',
        kode_inventaris: 'LPT-SMA-001',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIPINJAM',
        created_at: '2026-12-10T00:00:00.000Z',
      },
    ]
  );
  assert.equal(conflictResult, true);

  const nonConflictSameDay = hasLaptopScheduleConflict(
    'LPT-001',
    '2026-12-10T12:00:00+07:00',
    '2026-12-10T14:00:00+07:00',
    [activeLoan],
    [
      {
        detail_peminjaman_id: 'DPM-001',
        peminjaman_id: 'PJM-001',
        laptop_id: 'LPT-001',
        kode_inventaris: 'LPT-SMA-001',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIPINJAM',
        created_at: '2026-12-10T00:00:00.000Z',
      },
    ]
  );
  assert.equal(nonConflictSameDay, false);

  const inactiveCheck = validateBorrowingRequest({
    borrower: { ...sampleBorrower, status_aktif: false },
    tanggalPeminjaman: '2026-12-10',
    mulaiDariJam: '08:00',
    sampaiJam: '10:00',
    jumlahLaptop: 1,
    maxLaptopPerRequest: 10,
    preferredLaptopIds: [],
    laptops: [sampleLaptop],
    loans: [],
    loanDetails: [],
  });
  assert.equal(inactiveCheck.valid, false);

  const badTimeCheck = validateBorrowingRequest({
    borrower: sampleBorrower,
    tanggalPeminjaman: '2026-12-16',
    mulaiDariJam: '11:00',
    sampaiJam: '09:00',
    jumlahLaptop: 1,
    maxLaptopPerRequest: 10,
    preferredLaptopIds: [],
    laptops: [sampleLaptop],
    loans: [],
    loanDetails: [],
  });
  assert.equal(badTimeCheck.valid, false);

  const validCheck = validateBorrowingRequest({
    borrower: sampleBorrower,
    tanggalPeminjaman: '2026-12-10',
    mulaiDariJam: '13:00',
    sampaiJam: '15:00',
    jumlahLaptop: 1,
    maxLaptopPerRequest: 10,
    preferredLaptopIds: ['LPT-001'],
    laptops: [sampleLaptop],
    loans: [activeLoan],
    loanDetails: [
      {
        detail_peminjaman_id: 'DPM-001',
        peminjaman_id: 'PJM-001',
        laptop_id: 'LPT-001',
        kode_inventaris: 'LPT-SMA-001',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIPINJAM',
        created_at: '2026-12-10T00:00:00.000Z',
      },
    ],
  });
  assert.equal(validCheck.valid, true);
});

test('computeLoanStatusAfterReturn handles partial and full returns', () => {
  assert.equal(
    computeLoanStatusAfterReturn([
      {
        detail_peminjaman_id: '1',
        peminjaman_id: 'P1',
        laptop_id: 'L1',
        kode_inventaris: 'K1',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIKEMBALIKAN',
        created_at: '',
      },
      {
        detail_peminjaman_id: '2',
        peminjaman_id: 'P1',
        laptop_id: 'L2',
        kode_inventaris: 'K2',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIPINJAM',
        created_at: '',
      },
    ]),
    'SEBAGIAN_DIKEMBALIKAN'
  );

  assert.equal(
    computeLoanStatusAfterReturn([
      {
        detail_peminjaman_id: '1',
        peminjaman_id: 'P1',
        laptop_id: 'L1',
        kode_inventaris: 'K1',
        kondisi_saat_dipinjam: 'BAIK',
        kelengkapan_json: '[]',
        status_item: 'DIKEMBALIKAN',
        created_at: '',
      },
    ]),
    'SELESAI'
  );
});

test('RBAC and cancel rules enforce role and unit boundaries', () => {
  assert.equal(checkPermission('SUPER_ADMIN', 'SEMUA', 'MANAGE_USERS'), true);
  assert.equal(checkPermission('PETUGAS', 'SMP', 'MANAGE_USERS'), false);
  assert.equal(checkPermission('PETUGAS', 'SMP', 'APPROVE_REQUESTS', 'SMP'), true);
  assert.equal(checkPermission('PETUGAS', 'SMP', 'APPROVE_REQUESTS', 'SMA'), false);
  assert.equal(checkPermission('PEMINJAM', 'SMA', 'APPROVE_REQUESTS', 'SMA'), false);

  const req: PengajuanRecord = {
    pengajuan_id: 'PGJ-1',
    nomor_pengajuan: 'REQ-1',
    peminjam_id: 'PMJ-001',
    unit_pendidikan: 'SMA',
    kelas_jabatan: 'Guru',
    mata_pelajaran: 'Informatika',
    keperluan: 'UAS',
    tanggal_peminjaman: '2026-12-10',
    mulai_dari_jam: '08:00',
    sampai_jam: '10:30',
    jumlah_laptop: 1,
    laptop_pilihan_ids_json: '[]',
    keterangan: '',
    status_pengajuan: 'MENUNGGU_PERSETUJUAN',
    diproses_oleh: '',
    waktu_proses: '',
    catatan_persetujuan: '',
    idempotency_key: '1',
    created_at: '',
    updated_at: '',
  };

  const owner: SafeUser = {
    user_id: 'USR-3',
    username: 'ahmad',
    nama_lengkap: 'Ahmad',
    email: 'a@b.c',
    role_id: 'ROL-3',
    role_code: 'PEMINJAM',
    nama_role: 'Peminjam',
    unit_akses: 'SMA',
    status_aktif: true,
    last_login: '',
    peminjam_id: 'PMJ-001',
  };

  const other: SafeUser = { ...owner, user_id: 'USR-4', peminjam_id: 'PMJ-999' };
  assert.equal(canCancelRequest(req, owner), true);
  assert.equal(canCancelRequest(req, other), false);
  assert.equal(canCancelRequest({ ...req, status_pengajuan: 'DISETUJUI' }, owner), false);
});

test('validateDatabaseIntegrity checks 16 worksheets, unique codes, and foreign keys', () => {
  const wb = createEmptyWorkbook();
  wb.sheets.LAPTOP.push(sampleLaptop);
  const validReport = validateDatabaseIntegrity(wb);
  assert.equal(validReport.valid, true);
  assert.equal(validReport.worksheet_count, 16);
  const pengajuanSchema = WORKSHEET_SCHEMAS.find((s) => s.name === 'PENGAJUAN');
  assert.ok(pengajuanSchema?.columns.includes('mata_pelajaran'));
  assert.ok(pengajuanSchema?.columns.includes('keperluan'));
  assert.ok(pengajuanSchema?.columns.includes('tanggal_peminjaman'));
  assert.ok(pengajuanSchema?.columns.includes('mulai_dari_jam'));
  assert.ok(pengajuanSchema?.columns.includes('sampai_jam'));
  assert.equal(pengajuanSchema?.columns.includes('nama_kegiatan'), false);
  assert.equal(pengajuanSchema?.columns.includes('tanggal_mulai'), false);
  assert.equal(pengajuanSchema?.columns.includes('tanggal_selesai'), false);
  const peminjamSchema = WORKSHEET_SCHEMAS.find((s) => s.name === 'PEMINJAM');
  assert.equal(peminjamSchema?.columns.includes('no_hp'), false);
  assert.equal(peminjamSchema?.columns.includes('email'), false);

  // Inject duplicate inventory code
  wb.sheets.LAPTOP.push({ ...sampleLaptop, laptop_id: 'LPT-002' });
  const invalidReport = validateDatabaseIntegrity(wb);
  assert.equal(invalidReport.valid, false);
  assert.ok(invalidReport.issues.some((i) => i.message.includes('Duplikasi kode_inventaris')));
});

test('Indonesian formatting helpers format DD/MM/YYYY and IDR', () => {
  assert.equal(formatTanggalID('2026-12-07'), '07/12/2026');
  assert.match(formatRupiah(250000), /Rp\s?250\.000/);
});

test('searchPublicBorrowers enforces >=3 char name search, supports NISN lookup, and strips private PII', () => {
  const list: PeminjamRecord[] = [
    sampleBorrower,
    {
      ...sampleBorrower,
      peminjam_id: 'PMJ-002',
      nomor_induk: '0091234501',
      nama_lengkap: 'Fathimah Az-Zahra',
      unit_pendidikan: 'SMP',
      tipe_peminjam: 'SISWA',
      kelas_jabatan: 'Kelas 8B SMP',
    },
    {
      ...sampleBorrower,
      peminjam_id: 'PMJ-003',
      nomor_induk: '0091234599',
      nama_lengkap: 'Ahmad Nonaktif',
      status_aktif: false,
    },
  ];

  // Fewer than 3 chars must return empty
  assert.equal(searchPublicBorrowers(list, 'Ah').length, 0);

  // >= 3 chars name search returns active matches only
  const byName = searchPublicBorrowers(list, 'ahm');
  assert.equal(byName.length, 1);
  assert.equal(byName[0].peminjam_id, 'PMJ-001');
  assert.equal('no_hp' in byName[0], false);
  assert.equal('email' in byName[0], false);

  // NISN lookup returns exact student
  const byNisn = searchPublicBorrowers(list, '0091234501');
  assert.equal(byNisn.length, 1);
  assert.equal(byNisn[0].nama_lengkap, 'Fathimah Az-Zahra');
  assert.equal(byNisn[0].tipe_peminjam, 'SISWA');
});

test('canDeleteBorrower blocks deletion when linked requests or loans exist', () => {
  assert.deepEqual(canDeleteBorrower('PMJ-UNUSED', [], []), { allowed: true });

  const req: PengajuanRecord = {
    pengajuan_id: 'PGJ-1',
    nomor_pengajuan: 'REQ-1',
    peminjam_id: 'PMJ-001',
    unit_pendidikan: 'SMA',
    kelas_jabatan: 'Guru',
    mata_pelajaran: 'Informatika',
    keperluan: 'UAS',
    tanggal_peminjaman: '2026-12-10',
    mulai_dari_jam: '08:00',
    sampai_jam: '10:30',
    jumlah_laptop: 1,
    laptop_pilihan_ids_json: '[]',
    keterangan: '',
    status_pengajuan: 'MENUNGGU_PERSETUJUAN',
    diproses_oleh: '',
    waktu_proses: '',
    catatan_persetujuan: '',
    idempotency_key: '1',
    created_at: '',
    updated_at: '',
  };
  assert.equal(canDeleteBorrower('PMJ-001', [req], []).allowed, false);
});

test('canDeleteLaptop allows deleting unused laptops and blocks laptops with active status or transaction history', () => {
  assert.deepEqual(
    canDeleteLaptop({
      laptop: sampleLaptop,
      requests: [],
      loanDetails: [],
      returnDetails: [],
      maintenances: [],
    }),
    { allowed: true }
  );

  assert.equal(
    canDeleteLaptop({
      laptop: { ...sampleLaptop, status: 'DIPINJAM' },
      requests: [],
      loanDetails: [],
      returnDetails: [],
      maintenances: [],
    }).allowed,
    false
  );

  assert.equal(
    canDeleteLaptop({
      laptop: sampleLaptop,
      requests: [
        {
          pengajuan_id: 'PGJ-1',
          nomor_pengajuan: 'REQ-1',
          peminjam_id: 'PMJ-001',
          unit_pendidikan: 'SMA',
          kelas_jabatan: 'Guru',
          mata_pelajaran: 'Informatika',
          keperluan: 'UAS',
          tanggal_peminjaman: '2026-12-10',
          mulai_dari_jam: '08:00',
          sampai_jam: '10:30',
          jumlah_laptop: 1,
          laptop_pilihan_ids_json: JSON.stringify([sampleLaptop.laptop_id]),
          keterangan: '',
          status_pengajuan: 'MENUNGGU_PERSETUJUAN',
          diproses_oleh: '',
          waktu_proses: '',
          catatan_persetujuan: '',
          idempotency_key: '1',
          created_at: '',
          updated_at: '',
        },
      ],
      loanDetails: [],
      returnDetails: [],
      maintenances: [],
    }).allowed,
    false
  );

  assert.equal(
    canDeleteLaptop({
      laptop: sampleLaptop,
      requests: [],
      loanDetails: [],
      returnDetails: [],
      maintenances: [
        {
          pemeliharaan_id: 'MNT-1',
          kode_pemeliharaan: 'MNT-202612-001',
          laptop_id: sampleLaptop.laptop_id,
          jenis_kerusakan: 'Baterai',
          tanggal_mulai: '2026-12-01',
          teknisi: 'ICT',
          tindakan_perbaikan: 'Cek',
          biaya_idr: 0,
          status_perbaikan: 'PROSES',
          tanggal_selesai: '',
          catatan: '',
          created_by: 'admin',
          created_at: '',
          updated_at: '',
        },
      ],
    }).allowed,
    false
  );
});

test('paginateCardsForF4 splits selected loan cards into 6-per-page F4 sheets', () => {
  assert.equal(F4_PAGE_CONFIG.widthMm, 215);
  assert.equal(F4_PAGE_CONFIG.heightMm, 330);
  assert.equal(F4_PAGE_CONFIG.cardsPerPage, 6);

  assert.deepEqual(paginateCardsForF4([]), []);
  assert.deepEqual(paginateCardsForF4(['A', 'B', 'C']), [['A', 'B', 'C']]);

  const seven = ['1', '2', '3', '4', '5', '6', '7'];
  assert.deepEqual(paginateCardsForF4(seven), [
    ['1', '2', '3', '4', '5', '6'],
    ['7'],
  ]);

  const thirteen = Array.from({ length: 13 }, (_, idx) => idx + 1);
  const pages = paginateCardsForF4(thirteen);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].length, 6);
  assert.equal(pages[1].length, 6);
  assert.deepEqual(pages[2], [13]);
});

test('shouldSyncDatabaseVersion triggers sync only when known version differs from incoming version', () => {
  assert.equal(shouldSyncDatabaseVersion(null, 'abc123'), false);
  assert.equal(shouldSyncDatabaseVersion('abc123', null), false);
  assert.equal(shouldSyncDatabaseVersion('abc123', 'abc123'), false);
  assert.equal(shouldSyncDatabaseVersion('abc123', 'def456'), true);
});

test('buildAutoCreatedWorkbookPlan completes missing 16 sheets safely and supports fresh reset preserving admins', () => {
  const now = '2026-12-07T08:00:00.000Z';
  const defaults = {
    roles: [
      { role_id: 'ROL-ADMIN', kode_role: 'SUPER_ADMIN' as const, nama_role: 'Super Admin', deskripsi: 'Full', permissions_json: '["ALL"]', is_active: true },
      { role_id: 'ROL-PETUGAS', kode_role: 'PETUGAS' as const, nama_role: 'Petugas', deskripsi: 'Ops', permissions_json: '[]', is_active: true },
      { role_id: 'ROL-PEMINJAM', kode_role: 'PEMINJAM' as const, nama_role: 'Peminjam', deskripsi: 'User', permissions_json: '[]', is_active: true },
    ],
    categories: [
      { kategori_id: 'KAT-01', kode_kategori: 'ULT', nama_kategori: 'Ultrabook', deskripsi: 'Desc', is_active: true },
    ],
    locations: [
      { lokasi_id: 'LOK-SMA-01', kode_lokasi: 'SMA-LAB1', nama_lokasi: 'Lab SMA', unit_pendidikan: 'SMA' as const, gedung_ruang: 'Lt 2', penanggung_jawab: 'ICT', is_active: true },
    ],
    settings: [
      { kunci: 'NAMA_INSTITUSI', nilai: 'SMA & SMP IT ALBASHIROH TUREN', kategori: 'IDENTITAS', deskripsi: 'Inst', updated_at: now, updated_by: 'SYSTEM' },
    ],
  };

  const existing = createEmptyWorkbook();
  existing.sheets.ROLES = [...defaults.roles];
  existing.sheets.USERS.push(
    {
      user_id: 'USR-ADM',
      username: 'admin',
      nama_lengkap: 'Admin Utama',
      email: 'admin@albashiroh.sch.id',
      password_hash: 'salt:hash',
      role_id: 'ROL-ADMIN',
      unit_akses: 'SEMUA',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-STF',
      username: 'petugas.sma',
      nama_lengkap: 'Petugas SMA',
      email: 'p@albashiroh.sch.id',
      password_hash: 'salt:hash',
      role_id: 'ROL-PETUGAS',
      unit_akses: 'SMA',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    }
  );
  existing.sheets.LAPTOP.push(sampleLaptop);
  existing.sheets.PEMINJAM.push(sampleBorrower);

  // Mode 1: complete_missing preserves existing laptops, borrowers, and users while filling defaults
  const completed = buildAutoCreatedWorkbookPlan({
    mode: 'complete_missing',
    existing,
    defaults,
    now,
  });
  assert.equal(completed.worksheetCount, 16);
  assert.equal(completed.workbook.sheets.LAPTOP.length, 1);
  assert.equal(completed.workbook.sheets.PEMINJAM.length, 1);
  assert.equal(completed.workbook.sheets.USERS.length, 2);
  assert.equal(completed.workbook.sheets.KATEGORI.length, 1);
  assert.equal(completed.workbook.sheets.LOKASI.length, 1);
  assert.equal(completed.workbook.sheets.PENGATURAN.length, 1);
  assert.equal(validateDatabaseIntegrity(completed.workbook).valid, true);

  // Mode 2: fresh_reset resets operational sheets, keeps ROL-ADMIN user, restores master tables
  const fresh = buildAutoCreatedWorkbookPlan({
    mode: 'fresh_reset',
    existing,
    defaults,
    now,
  });
  assert.equal(fresh.worksheetCount, 16);
  assert.equal(fresh.preservedAdminsCount, 1);
  assert.equal(fresh.workbook.sheets.USERS.length, 1);
  assert.equal(fresh.workbook.sheets.USERS[0].user_id, 'USR-ADM');
  assert.equal(fresh.workbook.sheets.LAPTOP.length, 0);
  assert.equal(fresh.workbook.sheets.PEMINJAM.length, 0);
  assert.equal(fresh.workbook.sheets.ROLES.length, 3);
  assert.equal(validateDatabaseIntegrity(fresh.workbook).valid, true);
});

test('validateGasWebAppUrl enforces HTTPS and Google Apps Script allowlisted hosts', () => {
  assert.equal(validateGasWebAppUrl('').valid, true);
  assert.equal(validateGasWebAppUrl('https://script.google.com/macros/s/AKfycb12345/exec').valid, true);
  assert.equal(validateGasWebAppUrl('https://script.googleusercontent.com/macros/echo?user=1').valid, true);

  assert.equal(validateGasWebAppUrl('http://script.google.com/macros/s/abc/exec').valid, false);
  assert.equal(validateGasWebAppUrl('https://script.google.com/macros/s/abc/dev').valid, false);
  assert.equal(validateGasWebAppUrl('http://127.0.0.1:8080/exec').valid, false);
  assert.equal(validateGasWebAppUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateGasWebAppUrl('https://example.com/macros/s/abc/exec').valid, false);
});

test('generateGoogleAppsScriptCode includes all 16 worksheets, URL, token, auto-sync on change, and locked handlers', () => {
  const code = generateGoogleAppsScriptCode({
    appBaseUrl: 'https://laptop.albashiroh.sch.id/',
    syncToken: 'tok_demo_9988',
  });
  assert.ok(code.includes('https://laptop.albashiroh.sch.id'));
  assert.ok(code.includes('tok_demo_9988'));
  assert.ok(code.includes('AUTO_SYNC_ON_CHANGE: true'));
  assert.ok(code.includes('setup16SheetsStructure'));
  assert.ok(code.includes('handleSpreadsheetChange'));
  assert.ok(code.includes('enableAutoSyncOnChangeTrigger'));
  assert.ok(code.includes('LockService.getScriptLock()'));
  assert.ok(code.includes('syncFromApp'));
  assert.ok(code.includes('pushToApp'));
  assert.ok(code.includes('parseJsonResponse_'));
  assert.ok(code.includes('doGet'));
  assert.ok(code.includes('doPost'));
  for (const s of WORKSHEET_SCHEMAS) {
    assert.ok(code.includes(`name: '${s.name}'`), `Missing schema ${s.name}`);
  }
});

test('buildGasExportPayload masks password hashes and mergeGasImportedWorkbook restores them safely', () => {
  const wb = createEmptyWorkbook();
  wb.sheets.USERS.push({
    user_id: 'USR-ADM',
    username: 'admin',
    nama_lengkap: 'Admin',
    email: 'admin@albashiroh.sch.id',
    password_hash: 'real_salt:real_hash',
    role_id: 'ROL-1',
    unit_akses: 'SEMUA',
    status_aktif: true,
    failed_attempts: 0,
    locked_until: '',
    last_login: '',
    created_at: '',
    updated_at: '',
  });
  wb.sheets.LAPTOP.push(sampleLaptop);
  wb.sheets.PENGATURAN.push(
    {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: 'secret_tok_abc123',
      kategori: 'INTEGRASI',
      deskripsi: 'Token',
      updated_at: '',
      updated_by: 'admin',
    },
    {
      kunci: 'GAS_WEBAPP_URL',
      nilai: 'https://script.google.com/macros/s/AKfycbPinned123/exec',
      kategori: 'INTEGRASI',
      deskripsi: 'URL',
      updated_at: '',
      updated_by: 'admin',
    },
    {
      kunci: 'GAS_AUTO_SYNC',
      nilai: 'true',
      kategori: 'INTEGRASI',
      deskripsi: 'Auto',
      updated_at: '',
      updated_by: 'admin',
    }
  );

  // Fresh reset must preserve existing GAS connection settings
  const resetPlan = buildAutoCreatedWorkbookPlan({
    mode: 'fresh_reset',
    existing: wb,
    defaults: {
      roles: [],
      categories: [],
      locations: [],
      settings: [],
    },
    now: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(
    resetPlan.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai,
    'https://script.google.com/macros/s/AKfycbPinned123/exec'
  );

  const exported = buildGasExportPayload(wb);
  assert.equal(exported.sheets.USERS[0].password_hash, GAS_PASSWORD_MASK);
  assert.equal(exported.sheets.PENGATURAN[0].nilai, GAS_TOKEN_MASK);
  assert.equal(exported.sheets.LAPTOP[0].kode_inventaris, 'LPT-SMA-001');

  // Digest remains identical between masked export and server workbook
  assert.equal(computeGasSyncDigest(wb.sheets), computeGasSyncDigest(exported.sheets));

  // Edit laptop model and simulate stale empty GAS_WEBAPP_URL in incoming Google Sheet
  const editedSheets = {
    ...exported.sheets,
    PENGATURAN: exported.sheets.PENGATURAN.map((row) =>
      row.kunci === 'GAS_WEBAPP_URL' ? { ...row, nilai: '' } : row
    ),
    LAPTOP: [{ ...exported.sheets.LAPTOP[0], model: 'ThinkPad L14 Gen 5' }],
  };
  assert.notEqual(computeGasSyncDigest(wb.sheets), computeGasSyncDigest(editedSheets));

  const merged = mergeGasImportedWorkbook({
    existing: wb,
    incomingSheets: editedSheets,
    now: '2026-12-08T10:00:00.000Z',
  });
  assert.ok(merged.workbook);
  assert.equal(merged.workbook.sheets.USERS[0].password_hash, 'real_salt:real_hash');
  assert.equal(merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai, 'secret_tok_abc123');
  assert.equal(
    merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai,
    'https://script.google.com/macros/s/AKfycbPinned123/exec'
  );
  assert.equal(merged.workbook.sheets.LAPTOP[0].model, 'ThinkPad L14 Gen 5');
});



