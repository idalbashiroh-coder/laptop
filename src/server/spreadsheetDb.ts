import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBundledGasConfigSnapshot, getBundledWorkbookSnapshot } from './bundledData.ts';
import {
  buildAutoCreatedWorkbookPlan,
  buildGasExportPayload,
  buildSpreadsheetMLWorkbook,
  computeGasSyncDigest,
  mergeGasImportedWorkbook,
  validateDatabaseIntegrity,
  validateGasWebAppUrl,
  type AutoCreateDatabaseMode,
} from '../shared/businessRules.ts';
import {
  WORKSHEET_SCHEMAS,
  type DatabaseValidationReport,
  type KategoriRecord,
  type LaptopRecord,
  type LogAktivitasRecord,
  type LokasiRecord,
  type NotifikasiRecord,
  type PeminjamRecord,
  type PengajuanRecord,
  type PengaturanRecord,
  type RiwayatStatusRecord,
  type RoleCode,
  type RoleRecord,
  type SafeUser,
  type SpreadsheetWorkbook,
  type UserRecord,
  type WorksheetName,
} from '../shared/types.ts';

function resolveRepoDataDir(): string {
  let moduleDataDir = '';
  try {
    moduleDataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');
  } catch {
    moduleDataDir = '';
  }
  const candidates = [
    path.resolve(process.cwd(), 'data'),
    path.resolve(process.cwd(), '..', 'data'),
    '/var/task/data',
    ...(moduleDataDir ? [moduleDataDir] : []),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

const SERVERLESS_DATA_DIR = path.resolve(os.tmpdir(), 'albashiroh-db');

function isDirectoryWritable(dir: string): boolean {
  try {
    if (fs.existsSync(dir)) {
      fs.accessSync(dir, fs.constants.W_OK);
      return true;
    }
    fs.accessSync(path.dirname(dir), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function isServerlessRuntime(): boolean {
  if (
    Boolean(
      process.env.VERCEL ||
        process.env.VERCEL_ENV ||
        process.env.VERCEL_URL ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
    )
  ) {
    return true;
  }
  return !isDirectoryWritable(resolveRepoDataDir());
}

function getDataDir(): string {
  return isServerlessRuntime() ? SERVERLESS_DATA_DIR : resolveRepoDataDir();
}

export function getDbFilePath(): string {
  return path.resolve(getDataDir(), 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json');
}

function getXlsFilePath(): string {
  return path.resolve(getDataDir(), 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls');
}

function getGasConfigFilePath(): string {
  return path.resolve(getDataDir(), 'gas-connector-config.json');
}

function getBackupDir(): string {
  return path.resolve(getDataDir(), 'backups');
}

function seedServerlessDataDirIfNeeded(): void {
  const repoDataDir = resolveRepoDataDir();
  const dataDir = getDataDir();
  if (dataDir === repoDataDir) return;
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const dbDest = path.resolve(dataDir, 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json');
  if (!fs.existsSync(dbDest)) {
    let seededFromDisk = false;
    const dbSrc = path.resolve(repoDataDir, 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json');
    if (fs.existsSync(dbSrc)) {
      try {
        const raw = fs.readFileSync(dbSrc, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<SpreadsheetWorkbook>;
        const bundled = getBundledWorkbookSnapshot();
        const diskLaptopCount = parsed?.sheets?.LAPTOP?.length ?? 0;
        const bundledLaptopCount = bundled?.sheets?.LAPTOP?.length ?? 0;
        if (diskLaptopCount > 0 || bundledLaptopCount === 0) {
          fs.writeFileSync(dbDest, raw, 'utf-8');
          seededFromDisk = true;
        }
      } catch {
        seededFromDisk = false;
      }
    }
    if (!seededFromDisk) {
      const bundled = getBundledWorkbookSnapshot();
      if (bundled) {
        try {
          fs.writeFileSync(dbDest, JSON.stringify(bundled, null, 2), 'utf-8');
        } catch {
          // Non-fatal bundled seed fallback
        }
      }
    }
  }

  const gasDest = path.resolve(dataDir, 'gas-connector-config.json');
  if (!fs.existsSync(gasDest)) {
    let gasSeeded = false;
    const gasSrc = path.resolve(repoDataDir, 'gas-connector-config.json');
    if (fs.existsSync(gasSrc)) {
      try {
        fs.copyFileSync(gasSrc, gasDest);
        gasSeeded = true;
      } catch {
        gasSeeded = false;
      }
    }
    if (!gasSeeded) {
      const bundledGas = getBundledGasConfigSnapshot();
      if (bundledGas) {
        try {
          fs.writeFileSync(gasDest, JSON.stringify(bundledGas, null, 2), 'utf-8');
        } catch {
          // Non-fatal bundled gas config fallback
        }
      }
    }
  }

  const xlsDest = path.resolve(dataDir, 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls');
  if (!fs.existsSync(xlsDest)) {
    const xlsSrc = path.resolve(repoDataDir, 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls');
    if (fs.existsSync(xlsSrc)) {
      try {
        fs.copyFileSync(xlsSrc, xlsDest);
      } catch {
        // Non-fatal artifact copy failure
      }
    }
  }
}

export const DEFAULT_GAS_WEBAPP_URL =
  process.env.GAS_WEBAPP_URL?.trim() ||
  'https://script.google.com/macros/s/AKfycbzJ-yoYbgLmIu8vIhrvzHUD10sqR2f27ssarJ536xt0wGjK3IWnl5FqowZee9ol6qb_/exec';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
let fallbackProcessSessionKey: string | null = null;

interface SessionEntry {
  token: string;
  userId: string;
  expiresAt: number;
}

interface SessionTokenPayload {
  uid: string;
  exp: number;
  jti: string;
}

const activeSessions = new Map<string, SessionEntry>();
const revokedTokens = new Set<string>();

export interface DatabaseSyncEvent {
  version: string;
  updatedAt: string;
  source: 'app_mutation' | 'external_file';
}

type DatabaseChangeListener = (event: DatabaseSyncEvent) => void;
const changeListeners = new Set<DatabaseChangeListener>();
let currentDbHash = '';
let currentDbUpdatedAt = '';
let watcherStarted = false;

function computeContentHash(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
}

function refreshHashFromDiskSync(): { hash: string; updatedAt: string } {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) {
    return { hash: currentDbHash, updatedAt: currentDbUpdatedAt };
  }
  const raw = fs.readFileSync(dbFile, 'utf-8');
  const hash = computeContentHash(raw);
  let updatedAt = currentDbUpdatedAt;
  try {
    const parsed = JSON.parse(raw) as Partial<SpreadsheetWorkbook>;
    if (parsed.meta?.last_updated_at) {
      updatedAt = parsed.meta.last_updated_at;
    }
  } catch {
    // Keep existing timestamp if JSON is mid-write
  }
  currentDbHash = hash;
  currentDbUpdatedAt = updatedAt;
  return { hash, updatedAt };
}

export function getDatabaseVersion(): { version: string; updatedAt: string } {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if ((!currentDbHash || isServerlessRuntime()) && fs.existsSync(dbFile)) {
    const { hash, updatedAt } = refreshHashFromDiskSync();
    return { version: hash, updatedAt };
  }
  return { version: currentDbHash, updatedAt: currentDbUpdatedAt };
}

export function subscribeWorkbookChanges(listener: DatabaseChangeListener): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function emitWorkbookChange(event: DatabaseSyncEvent): void {
  for (const listener of changeListeners) {
    try {
      listener(event);
    } catch {
      // Ignore individual subscriber delivery failure
    }
  }
}

export function startSpreadsheetWatcher(): void {
  if (watcherStarted || isServerlessRuntime()) return;
  watcherStarted = true;
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  refreshHashFromDiskSync();

  let debounceTimer: NodeJS.Timeout | null = null;
  const checkExternalModification = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!fs.existsSync(dbFile)) return;
      try {
        const raw = fs.readFileSync(dbFile, 'utf-8');
        const nextHash = computeContentHash(raw);
        if (!nextHash || nextHash === currentDbHash) return;

        // Validate JSON before treating external modification as ready
        JSON.parse(raw);
        const wb = readWorkbook();
        const finalRaw = fs.readFileSync(dbFile, 'utf-8');
        currentDbHash = computeContentHash(finalRaw);
        currentDbUpdatedAt = wb.meta.last_updated_at;
        emitWorkbookChange({
          version: currentDbHash,
          updatedAt: currentDbUpdatedAt,
          source: 'external_file',
        });
      } catch {
        // Ignore transient partial-write errors until the external writer finishes
      }
    }, 90);
  };

  try {
    const dirWatcher = fs.watch(dataDir, { persistent: false }, (_eventType, filename) => {
      if (!filename || filename === path.basename(dbFile)) {
        checkExternalModification();
      }
    });
    dirWatcher.on('error', () => {
      // Non-fatal; fs.watchFile fallback remains active
    });
  } catch {
    // Fallback below handles environments without fs.watch
  }

  fs.watchFile(dbFile, { persistent: false, interval: 450 }, (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) {
      checkExternalModification();
    }
  });
}

// LockService equivalent: serializes critical database transactions
let lockQueue: Promise<unknown> = Promise.resolve();

export async function withLock<T>(fn: () => Promise<T> | T): Promise<T> {
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const previous = lockQueue;
  lockQueue = previous.then(() => current, () => current);
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function generateId(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

function resolveSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  // Derive deterministically from the persisted GAS sync token so stateless
  // HMAC tokens stay valid across Vercel serverless function invocations.
  const persisted = readPersistedGasFile();
  let seed = persisted?.syncToken?.trim() ?? '';
  if (!seed) {
    seedServerlessDataDirIfNeeded();
    const dbFile = getDbFilePath();
    if (fs.existsSync(dbFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(dbFile, 'utf-8')) as Partial<SpreadsheetWorkbook>;
        seed = parsed.sheets?.PENGATURAN?.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai?.trim() ?? '';
      } catch {
        // Ignore unreadable DB file during key derivation
      }
    }
  }
  if (seed) {
    return crypto.createHmac('sha256', seed).update('albashiroh-session-key-v1').digest('hex');
  }
  if (!fallbackProcessSessionKey) {
    fallbackProcessSessionKey = crypto.randomBytes(32).toString('hex');
  }
  return fallbackProcessSessionKey;
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload: SessionTokenPayload = {
    uid: userId,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', resolveSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  const token = `v1.${payloadB64}.${sig}`;
  activeSessions.set(token, { token, userId, expiresAt });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

function verifySessionToken(token: string): string | null {
  if (!token || revokedTokens.has(token)) return null;
  const entry = activeSessions.get(token);
  if (entry) {
    if (Date.now() > entry.expiresAt) {
      activeSessions.delete(token);
      return null;
    }
    return entry.userId;
  }
  if (!token.startsWith('v1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = crypto
    .createHmac('sha256', resolveSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (!decoded.uid || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded.uid;
  } catch {
    return null;
  }
}

export function getSessionUser(token: string | undefined, wb: SpreadsheetWorkbook): SafeUser | null {
  if (!token) return null;
  const userId = verifySessionToken(token);
  if (!userId) return null;
  const user = wb.sheets.USERS.find((u) => u.user_id === userId && u.status_aktif);
  if (!user) return null;
  return toSafeUser(user, wb);
}

export function revokeSession(token: string | undefined): void {
  if (token) {
    activeSessions.delete(token);
    if (revokedTokens.size > 2000) {
      revokedTokens.clear();
    }
    revokedTokens.add(token);
  }
}

export function toSafeUser(user: UserRecord, wb: SpreadsheetWorkbook): SafeUser {
  const role = wb.sheets.ROLES.find((r) => r.role_id === user.role_id);
  const peminjam = wb.sheets.PEMINJAM.find((p) => p.user_id === user.user_id);
  return {
    user_id: user.user_id,
    username: user.username,
    nama_lengkap: user.nama_lengkap,
    email: user.email,
    role_id: user.role_id,
    role_code: (role?.kode_role ?? 'PEMINJAM') as RoleCode,
    nama_role: role?.nama_role ?? 'Peminjam',
    unit_akses: user.unit_akses,
    status_aktif: user.status_aktif,
    last_login: user.last_login,
    peminjam_id: peminjam?.peminjam_id,
  };
}

function buildDefaultRoles(): RoleRecord[] {
  return [
    {
      role_id: 'ROL-ADMIN',
      kode_role: 'SUPER_ADMIN',
      nama_role: 'Super Admin',
      deskripsi: 'Akses penuh seluruh unit SMP & SMA, manajemen pengguna, database, dan pengaturan.',
      permissions_json: JSON.stringify(['ALL']),
      is_active: true,
    },
    {
      role_id: 'ROL-PETUGAS',
      kode_role: 'PETUGAS',
      nama_role: 'Petugas Inventaris',
      deskripsi: 'Pengelolaan inventaris laptop, persetujuan pengajuan, serah terima, pengembalian, dan pemeliharaan.',
      permissions_json: JSON.stringify(['INVENTORY', 'APPROVAL', 'LOAN', 'RETURN', 'MAINTENANCE', 'REPORTS']),
      is_active: true,
    },
    {
      role_id: 'ROL-PEMINJAM',
      kode_role: 'PEMINJAM',
      nama_role: 'Peminjam (Guru / Staf / Siswa)',
      deskripsi: 'Melihat katalog laptop, mengajukan peminjaman, dan memantau riwayat peminjaman pribadi.',
      permissions_json: JSON.stringify(['CATALOG', 'REQUEST', 'MY_LOANS']),
      is_active: true,
    },
  ];
}

function buildDefaultSettings(now: string): PengaturanRecord[] {
  return [
    {
      kunci: 'NAMA_INSTITUSI',
      nilai: 'SMA & SMP IT ALBASHIROH TUREN',
      kategori: 'IDENTITAS',
      deskripsi: 'Nama resmi institusi pada header aplikasi, laporan, dan kartu bukti peminjaman.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'ALAMAT_INSTITUSI',
      nilai: 'Jl. Panglima Sudirman No. 45, Turen, Kab. Malang, Jawa Timur',
      kategori: 'IDENTITAS',
      deskripsi: 'Alamat resmi sekolah untuk kop laporan administrasi.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'MAX_LAPTOP_PER_PENGAJUAN',
      nilai: '10',
      kategori: 'PEMINJAMAN',
      deskripsi: 'Batas maksimal jumlah unit laptop dalam satu pengajuan peminjaman.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'MAX_DURASI_HARI',
      nilai: '7',
      kategori: 'PEMINJAMAN',
      deskripsi: 'Batas maksimal durasi peminjaman dalam hitungan hari.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'BATASI_PETUGAS_PER_UNIT',
      nilai: 'true',
      kategori: 'AKSES',
      deskripsi: 'Jika true, Petugas dengan unit SMP/SMA hanya dapat memproses unit masing-masing.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'ZONA_WAKTU',
      nilai: 'Asia/Jakarta',
      kategori: 'SISTEM',
      deskripsi: 'Zona waktu standar operasional aplikasi.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'GAS_WEBAPP_URL',
      nilai: DEFAULT_GAS_WEBAPP_URL,
      kategori: 'INTEGRASI',
      deskripsi: 'URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
    {
      kunci: 'GAS_AUTO_SYNC',
      nilai: 'true',
      kategori: 'INTEGRASI',
      deskripsi: 'Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).',
      updated_at: now,
      updated_by: 'SYSTEM',
    },
  ];
}

function buildDefaultCategories(): KategoriRecord[] {
  return [
    {
      kategori_id: 'KAT-01',
      kode_kategori: 'ULT',
      nama_kategori: 'Ultrabook Produktivitas',
      deskripsi: 'Laptop ringan untuk guru, presentasi, dan administrasi pembelajaran.',
      is_active: true,
    },
    {
      kategori_id: 'KAT-02',
      kode_kategori: 'REG',
      nama_kategori: 'Laptop Pembelajaran Reguler',
      deskripsi: 'Laptop standar untuk praktikum informatika, ANBK, dan ujian berbasis komputer.',
      is_active: true,
    },
    {
      kategori_id: 'KAT-03',
      kode_kategori: 'EDU',
      nama_kategori: 'Classroom Chromebook / Edu',
      deskripsi: 'Perangkat kelas ringkas dan tahan benturan untuk siswa SMP/SMA.',
      is_active: true,
    },
    {
      kategori_id: 'KAT-04',
      kode_kategori: 'MM',
      nama_kategori: 'Laptop Desain & Multimedia',
      deskripsi: 'Laptop spesifikasi tinggi untuk editing, desain grafis, dan pemrograman.',
      is_active: true,
    },
  ];
}

function buildDefaultLocations(): LokasiRecord[] {
  return [
    {
      lokasi_id: 'LOK-SMP-01',
      kode_lokasi: 'SMP-LAB1',
      nama_lokasi: 'Lab Komputer SMP IT',
      unit_pendidikan: 'SMP',
      gedung_ruang: 'Gedung Ibnu Sina Lt. 2',
      penanggung_jawab: 'Koordinator Lab SMP',
      is_active: true,
    },
    {
      lokasi_id: 'LOK-SMP-02',
      kode_lokasi: 'SMP-GURU',
      nama_lokasi: 'Ruang Sarpras SMP IT',
      unit_pendidikan: 'SMP',
      gedung_ruang: 'Gedung Utama Lt. 1',
      penanggung_jawab: 'Waka Sarpras SMP',
      is_active: true,
    },
    {
      lokasi_id: 'LOK-SMA-01',
      kode_lokasi: 'SMA-LAB1',
      nama_lokasi: 'Lab Komputer SMA IT',
      unit_pendidikan: 'SMA',
      gedung_ruang: 'Gedung Al-Khawarizmi Lt. 2',
      penanggung_jawab: 'Koordinator Lab SMA',
      is_active: true,
    },
    {
      lokasi_id: 'LOK-SMA-02',
      kode_lokasi: 'SMA-MM',
      nama_lokasi: 'Ruang Multimedia SMA IT',
      unit_pendidikan: 'SMA',
      gedung_ruang: 'Gedung Al-Khawarizmi Lt. 1',
      penanggung_jawab: 'Staf ICT SMA',
      is_active: true,
    },
  ];
}

function createEmptyWorkbookStruct(now: string): SpreadsheetWorkbook {
  const headers = {} as Record<WorksheetName, string[]>;
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }

  return {
    meta: {
      spreadsheet_name: 'DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH',
      schema_version: '1.0.0',
      timezone: 'Asia/Jakarta',
      initialized_at: now,
      last_updated_at: now,
    },
    headers,
    sheets: {
      USERS: [],
      ROLES: buildDefaultRoles(),
      PEMINJAM: [],
      LAPTOP: [],
      KATEGORI: buildDefaultCategories(),
      LOKASI: buildDefaultLocations(),
      PENGAJUAN: [],
      PEMINJAMAN: [],
      DETAIL_PEMINJAMAN: [],
      PENGEMBALIAN: [],
      DETAIL_PENGEMBALIAN: [],
      PEMELIHARAAN: [],
      RIWAYAT_STATUS: [],
      LOG_AKTIVITAS: [],
      PENGATURAN: buildDefaultSettings(now),
      NOTIFIKASI: [],
    },
  };
}

export function readWorkbook(): SpreadsheetWorkbook {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) {
    return setupDatabaseSync();
  }
  const raw = fs.readFileSync(dbFile, 'utf-8');
  const parsed = JSON.parse(raw) as SpreadsheetWorkbook;
  if (
    parsed.headers?.PENGAJUAN?.includes('nama_kegiatan') ||
    parsed.headers?.PENGAJUAN?.includes('tanggal_mulai') ||
    parsed.headers?.PEMINJAM?.includes('no_hp') ||
    parsed.headers?.PEMINJAM?.includes('email')
  ) {
    return setupDatabaseSync();
  }
  return parsed;
}

let gasPushTimer: NodeJS.Timeout | null = null;
let gasPushInFlight = false;
let gasPullInFlight = false;
let gasAutoPullStarted = false;
let lastLocalMutationAt = 0;
let lastGasPushCompletedAt = 0;
let lastSyncedGasDigest = '';
let needsServerlessGasFlush = false;
let lastServerlessPullAttemptAt = 0;

export function recordSyncedGasDigest(wb: SpreadsheetWorkbook): void {
  lastSyncedGasDigest = computeGasSyncDigest(wb.sheets);
}

export function describeNonJsonGasResponse(rawText: string, httpStatus: number): string {
  const trimmed = rawText.trim().toLowerCase();
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
    if (
      trimmed.includes('accounts.google.com') ||
      trimmed.includes('servicelogin') ||
      trimmed.includes('sign in')
    ) {
      return `Google Apps Script meminta login Google (HTTP ${httpStatus}). Di editor Apps Script, buka Terapkan -> Kelola deployment -> ubah "Yang memiliki akses" menjadi "Siapa saja", lalu gunakan URL berakhiran /exec.`;
    }
    return `Google Apps Script mengembalikan halaman HTML bukan JSON (HTTP ${httpStatus}). Pastikan Code.gs sudah disimpan, di-deploy sebagai Aplikasi web (Deployment baru) dengan akses "Siapa saja", dan URL berakhiran /exec.`;
  }
  return `Respon dari URL Web App bukan JSON yang valid (HTTP ${httpStatus}). Pastikan kode Code.gs sudah diterapkan sebagai Aplikasi Web.`;
}

export async function testGasConnectionLive(actorUsername = 'SYSTEM'): Promise<{
  connected: boolean;
  webAppUrl: string;
  spreadsheetName: string;
  worksheetCount: number;
  laptopCount: number;
  autoSyncOnChange: boolean | null;
  latencyMs: number;
  message: string;
}> {
  const cfg = await withLock(() => getOrCreateGasConfigSync(actorUsername));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error('URL Web App Google Apps Script belum diisi atau tidak valid.');
  }
  const t0 = Date.now();
  const pullUrl = new URL(urlCheck.normalized);
  pullUrl.searchParams.set('action', 'pull');
  pullUrl.searchParams.set('token', cfg.syncToken);
  const gasRes = await fetch(pullUrl.toString(), {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  const text = await gasRes.text();
  let gasJson: {
    success?: boolean;
    message?: string;
    data?: {
      spreadsheetName?: string;
      sheets?: Partial<Record<WorksheetName, unknown[]>>;
    };
  } = {};
  try {
    gasJson = JSON.parse(text) as typeof gasJson;
  } catch {
    throw new Error(describeNonJsonGasResponse(text, gasRes.status));
  }
  if (!gasRes.ok || !gasJson.success || !gasJson.data?.sheets) {
    throw new Error(gasJson.message || 'Google Apps Script menolak permintaan sinkronisasi.');
  }
  const sheets = gasJson.data.sheets;
  const laptopRows = Array.isArray(sheets.LAPTOP) ? sheets.LAPTOP : [];
  const activeLaptops = laptopRows.filter(
    (item) => item && typeof item === 'object' && !(item as Record<string, unknown>).is_deleted
  );
  const latencyMs = Date.now() - t0;
  return {
    connected: true,
    webAppUrl: urlCheck.normalized,
    spreadsheetName: gasJson.data.spreadsheetName || cfg.spreadsheetName,
    worksheetCount: Object.keys(sheets).length,
    laptopCount: activeLaptops.length,
    autoSyncOnChange: cfg.autoSync,
    latencyMs,
    message: `Terhubung ke "${gasJson.data.spreadsheetName || 'Google Spreadsheet'}" (${activeLaptops.length} laptop aktif, ${latencyMs} ms).`,
  };
}

export async function pushWorkbookToGasNow(options?: {
  actor?: { user_id: string; username: string; role: string };
  logAction?: boolean;
}): Promise<{ syncedAt: string; message: string }> {
  const cfg = await withLock(() => getOrCreateGasConfigSync(options?.actor?.username ?? 'SYSTEM'));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error('Isi dan simpan URL Web App Google Apps Script terlebih dahulu.');
  }

  gasPushInFlight = true;
  try {
    const wb = readWorkbook();
    const payload = buildGasExportPayload(wb);
    const pushedDigest = computeGasSyncDigest(wb.sheets);

    const gasRes = await fetch(urlCheck.normalized, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: cfg.syncToken, ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(30000),
    });

    const text = await gasRes.text();
    let gasJson: { success?: boolean; message?: string } = {};
    try {
      gasJson = JSON.parse(text) as { success?: boolean; message?: string };
    } catch {
      throw new Error(describeNonJsonGasResponse(text, gasRes.status));
    }
    if (!gasRes.ok || !gasJson.success) {
      throw new Error(gasJson.message || 'Gagal mengirim data ke Google Apps Script.');
    }

    lastSyncedGasDigest = pushedDigest;
    lastGasPushCompletedAt = Date.now();
    const now = new Date().toISOString();

    await withLock(() => {
      const latest = readWorkbook();
      upsertSettingEntry(latest, {
        kunci: 'GAS_LAST_SYNC_AT',
        nilai: now,
        kategori: 'INTEGRASI',
        deskripsi: 'Waktu sinkronisasi terakhir dengan Google Apps Script.',
        updatedBy: options?.actor?.username ?? 'AUTO_SYNC',
        now,
      });
      if (options?.logAction && options?.actor) {
        appendLog(
          latest,
          options.actor,
          'PUSH_GOOGLE_SHEETS',
          'DATABASE',
          'GAS_BRIDGE',
          'Mengirim 16 worksheet database ke Google Spreadsheet (Google Drive) melalui Google Apps Script.'
        );
      }
      writeWorkbook(latest, { skipGasPush: true });
      writeSpreadsheetFileArtifact(latest);

      const curToken = latest.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? cfg.syncToken;
      const curUrl = latest.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? cfg.webAppUrl;
      const curAuto = latest.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_AUTO_SYNC')
        ? latest.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true'
        : cfg.autoSync;
      writePersistedGasFile({
        syncToken: curToken,
        webAppUrl: curUrl,
        autoSync: curAuto,
        lastSyncAt: now,
        updatedAt: now,
      });
    });

    return {
      syncedAt: now,
      message: gasJson.message || '16 worksheet berhasil dikirim dan tersimpan di Google Spreadsheet (Google Drive).',
    };
  } finally {
    gasPushInFlight = false;
  }
}

export async function pullWorkbookFromGasNow(options?: {
  forceApply?: boolean;
  timeoutMs?: number;
  actor?: { user_id: string; username: string; role: string };
  logAction?: boolean;
}): Promise<{
  changed: boolean;
  syncedAt: string;
  totalRecords: number;
  backupFilename: string | null;
}> {
  const cfg = await withLock(() => getOrCreateGasConfigSync(options?.actor?.username ?? 'SYSTEM'));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error('Isi dan simpan URL Web App Google Apps Script terlebih dahulu.');
  }

  gasPullInFlight = true;
  try {
    const pullUrl = new URL(urlCheck.normalized);
    pullUrl.searchParams.set('action', 'pull');
    pullUrl.searchParams.set('token', cfg.syncToken);
    const gasRes = await fetch(pullUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(options?.timeoutMs ?? 25000),
    });
    const text = await gasRes.text();
    let gasJson: {
      success?: boolean;
      message?: string;
      data?: { sheets?: Partial<Record<WorksheetName, unknown>> };
    } = {};
    try {
      gasJson = JSON.parse(text) as typeof gasJson;
    } catch {
      throw new Error(describeNonJsonGasResponse(text, gasRes.status));
    }
    if (!gasRes.ok || !gasJson.success || !gasJson.data?.sheets) {
      throw new Error(gasJson.message || 'Gagal menarik data dari Google Spreadsheet.');
    }

    const incomingSheets = gasJson.data.sheets;
    const incomingDigest = computeGasSyncDigest(incomingSheets);

    return await withLock(() => {
      const current = readWorkbook();
      const localDigest = computeGasSyncDigest(current.sheets);
      if (
        !options?.forceApply &&
        (incomingDigest === localDigest || (lastSyncedGasDigest && incomingDigest === lastSyncedGasDigest))
      ) {
        return {
          changed: false,
          syncedAt: cfg.lastSyncAt || new Date().toISOString(),
          totalRecords: 0,
          backupFilename: null,
        };
      }

      const incomingHasNoCoreData =
        (!Array.isArray(incomingSheets.ROLES) || incomingSheets.ROLES.length === 0) &&
        (!Array.isArray(incomingSheets.USERS) || incomingSheets.USERS.length === 0) &&
        (!Array.isArray(incomingSheets.LAPTOP) || incomingSheets.LAPTOP.length === 0);
      const localHasCoreData = current.sheets.LAPTOP.length > 0 || current.sheets.USERS.length > 0;
      if (!options?.forceApply && incomingHasNoCoreData && localHasCoreData) {
        return {
          changed: false,
          syncedAt: cfg.lastSyncAt || new Date().toISOString(),
          totalRecords: 0,
          backupFilename: null,
        };
      }

      const now = new Date().toISOString();
      const merged = mergeGasImportedWorkbook({
        existing: current,
        incomingSheets,
        now,
      });
      if (!merged.workbook) {
        throw new Error(merged.error ?? 'Data Google Spreadsheet tidak lolos validasi.');
      }

      const dbFile = getDbFilePath();
      const backupFilename =
        incomingDigest !== localDigest && fs.existsSync(dbFile)
          ? saveSafetyBackupSnapshot(fs.readFileSync(dbFile, 'utf-8'), 'BACKUP_PULL_GAS')
          : null;

      upsertSettingEntry(merged.workbook, {
        kunci: 'GAS_LAST_SYNC_AT',
        nilai: now,
        kategori: 'INTEGRASI',
        deskripsi: 'Waktu sinkronisasi terakhir dengan Google Apps Script.',
        updatedBy: options?.actor?.username ?? 'AUTO_SYNC',
        now,
      });

      if (options?.logAction || incomingDigest !== localDigest) {
        appendLog(
          merged.workbook,
          options?.actor ?? { user_id: 'GAS-BRIDGE', username: 'google-apps-script', role: 'INTEGRASI' },
          'PULL_GOOGLE_SHEETS',
          'DATABASE',
          'GAS_BRIDGE',
          `Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (${merged.report?.total_records ?? 0} total baris).`
        );
      }

      lastSyncedGasDigest = incomingDigest;
      writeWorkbook(merged.workbook, { skipGasPush: true });
      writeSpreadsheetFileArtifact(merged.workbook);

      const curToken = merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? cfg.syncToken;
      const curUrl = merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? cfg.webAppUrl;
      const curAuto = merged.workbook.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_AUTO_SYNC')
        ? merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true'
        : cfg.autoSync;
      writePersistedGasFile({
        syncToken: curToken,
        webAppUrl: curUrl,
        autoSync: curAuto,
        lastSyncAt: now,
        updatedAt: now,
      });

      return {
        changed: incomingDigest !== localDigest,
        syncedAt: now,
        totalRecords: merged.report?.total_records ?? 0,
        backupFilename,
      };
    });
  } finally {
    gasPullInFlight = false;
  }
}

export function startGasAutoPullWatcher(): void {
  if (gasAutoPullStarted || isServerlessRuntime()) return;
  gasAutoPullStarted = true;

  const timer = setInterval(() => {
    void (async () => {
      try {
        if (gasPushTimer || gasPushInFlight || gasPullInFlight) return;
        const nowMs = Date.now();
        if (nowMs - lastLocalMutationAt < 4500 || nowMs - lastGasPushCompletedAt < 4500) {
          return;
        }
        const wb = readWorkbook();
        const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true';
        const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
        const token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
        const check = validateGasWebAppUrl(rawUrl);
        if (!autoSync || !check.valid || !check.normalized || !token) return;

        await pullWorkbookFromGasNow({ forceApply: false });
      } catch {
        // Non-fatal background sync error; retry on next poll interval
      }
    })();
  }, 5000);
  timer.unref?.();
}

export function hasPendingServerlessGasFlush(): boolean {
  return needsServerlessGasFlush;
}

export async function flushServerlessGasPushIfNeeded(timeoutMs = 8000): Promise<void> {
  if (!needsServerlessGasFlush) return;
  needsServerlessGasFlush = false;
  try {
    const wb = readWorkbook();
    const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true';
    const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
    const token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
    const check = validateGasWebAppUrl(rawUrl);
    if (!autoSync || !check.valid || !check.normalized || !token) return;
    await Promise.race([
      pushWorkbookToGasNow({ logAction: false }),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Non-fatal background sync error on serverless
  }
}

let activeServerlessSyncPromise: Promise<void> | null = null;
let serverlessGasHydrated = false;

export function hasServerlessGasHydrated(): boolean {
  return serverlessGasHydrated;
}

export async function syncFromGasIfServerlessIdle(minIntervalMs = 12000, timeoutMs = 9200): Promise<void> {
  if (!isServerlessRuntime()) return;
  if (activeServerlessSyncPromise) {
    await activeServerlessSyncPromise;
    return;
  }
  if (gasPushInFlight || gasPullInFlight || needsServerlessGasFlush) return;
  const nowMs = Date.now();
  if (nowMs - lastLocalMutationAt < 4500 || nowMs - lastGasPushCompletedAt < 4500) {
    return;
  }
  if (nowMs - lastServerlessPullAttemptAt < minIntervalMs) {
    return;
  }
  lastServerlessPullAttemptAt = nowMs;

  const task = (async () => {
    try {
      const wb = readWorkbook();
      const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true';
      const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
      const token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
      const check = validateGasWebAppUrl(rawUrl);
      if (!autoSync || !check.valid || !check.normalized || !token) return;
      await pullWorkbookFromGasNow({ forceApply: false, timeoutMs });
      serverlessGasHydrated = true;
    } catch {
      // Allow quick retry on subsequent requests when GAS cold-start times out or fails
      lastServerlessPullAttemptAt = Date.now() - Math.max(0, minIntervalMs - 2000);
    } finally {
      activeServerlessSyncPromise = null;
    }
  })();

  activeServerlessSyncPromise = task;
  await task;
}

function scheduleBackgroundGasPush(): void {
  if (isServerlessRuntime()) {
    needsServerlessGasFlush = true;
    return;
  }
  if (gasPushTimer) clearTimeout(gasPushTimer);
  gasPushTimer = setTimeout(() => {
    gasPushTimer = null;
    void (async () => {
      try {
        const wb = readWorkbook();
        const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true';
        const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
        const token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
        const check = validateGasWebAppUrl(rawUrl);
        if (!autoSync || !check.valid || !check.normalized || !token) return;
        await pushWorkbookToGasNow({ logAction: false });
      } catch {
        // Non-fatal background sync error
      }
    })();
  }, 1000);
}

export function writeWorkbook(wb: SpreadsheetWorkbook, options?: { skipGasPush?: boolean }): void {
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  wb.meta.last_updated_at = new Date().toISOString();
  const serialized = JSON.stringify(wb, null, 2);
  const nextHash = computeContentHash(serialized);
  currentDbHash = nextHash;
  currentDbUpdatedAt = wb.meta.last_updated_at;

  const tmpFile = `${dbFile}.tmp`;
  fs.writeFileSync(tmpFile, serialized, 'utf-8');
  fs.renameSync(tmpFile, dbFile);

  emitWorkbookChange({
    version: nextHash,
    updatedAt: wb.meta.last_updated_at,
    source: 'app_mutation',
  });

  if (!options?.skipGasPush) {
    lastLocalMutationAt = Date.now();
    scheduleBackgroundGasPush();
  }
}

/**
 * Non-destructive setupDatabase(): ensures all 16 worksheets, ordered headers,
 * initial roles, and baseline configuration exist without deleting existing records.
 */
export function setupDatabaseSync(): SpreadsheetWorkbook {
  seedServerlessDataDirIfNeeded();
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const now = new Date().toISOString();
  if (!fs.existsSync(dbFile)) {
    const fresh = createEmptyWorkbookStruct(now);
    hydrateGasSettingsIntoWorkbook(fresh, 'SYSTEM');
    if (!fresh.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_SYNC_TOKEN' && p.nilai)) {
      upsertSettingEntry(fresh, {
        kunci: 'GAS_SYNC_TOKEN',
        nilai: crypto.randomBytes(24).toString('hex'),
        kategori: 'INTEGRASI',
        deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
        updatedBy: 'SYSTEM',
        now,
      });
    }
    writeWorkbook(fresh, { skipGasPush: true });
    writePersistedGasFile({
      syncToken: fresh.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '',
      webAppUrl: fresh.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? DEFAULT_GAS_WEBAPP_URL,
      autoSync: fresh.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai !== 'false',
      lastSyncAt: fresh.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '',
      updatedAt: now,
    });
    return fresh;
  }

  const existing = JSON.parse(fs.readFileSync(dbFile, 'utf-8')) as Partial<SpreadsheetWorkbook>;
  const fresh = createEmptyWorkbookStruct(now);
  const merged: SpreadsheetWorkbook = {
    meta: {
      ...fresh.meta,
      ...(existing.meta ?? {}),
      last_updated_at: now,
    },
    headers: { ...fresh.headers },
    sheets: {
      USERS: existing.sheets?.USERS ?? [],
      ROLES: existing.sheets?.ROLES?.length ? existing.sheets.ROLES : fresh.sheets.ROLES,
      PEMINJAM: existing.sheets?.PEMINJAM ?? [],
      LAPTOP: existing.sheets?.LAPTOP ?? [],
      KATEGORI: existing.sheets?.KATEGORI?.length ? existing.sheets.KATEGORI : fresh.sheets.KATEGORI,
      LOKASI: existing.sheets?.LOKASI?.length ? existing.sheets.LOKASI : fresh.sheets.LOKASI,
      PENGAJUAN: existing.sheets?.PENGAJUAN ?? [],
      PEMINJAMAN: existing.sheets?.PEMINJAMAN ?? [],
      DETAIL_PEMINJAMAN: existing.sheets?.DETAIL_PEMINJAMAN ?? [],
      PENGEMBALIAN: existing.sheets?.PENGEMBALIAN ?? [],
      DETAIL_PENGEMBALIAN: existing.sheets?.DETAIL_PENGEMBALIAN ?? [],
      PEMELIHARAAN: existing.sheets?.PEMELIHARAAN ?? [],
      RIWAYAT_STATUS: existing.sheets?.RIWAYAT_STATUS ?? [],
      LOG_AKTIVITAS: existing.sheets?.LOG_AKTIVITAS ?? [],
      PENGATURAN: existing.sheets?.PENGATURAN?.length ? existing.sheets.PENGATURAN : fresh.sheets.PENGATURAN,
      NOTIFIKASI: existing.sheets?.NOTIFIKASI ?? [],
    },
  };

  const hasLegacyKegiatan = existing.headers?.PENGAJUAN?.includes('nama_kegiatan');
  const hasLegacyDates = existing.headers?.PENGAJUAN?.includes('tanggal_mulai');
  if (hasLegacyKegiatan || hasLegacyDates) {
    merged.sheets.PENGAJUAN = merged.sheets.PENGAJUAN.map((row) => {
      const legacy = { ...(row as unknown as Record<string, unknown>) };
      if (hasLegacyKegiatan) {
        const oldKeperluan = String(legacy.keperluan ?? '');
        const oldKegiatan = String(legacy.nama_kegiatan ?? '');
        delete legacy.nama_kegiatan;
        legacy.mata_pelajaran = oldKeperluan;
        legacy.keperluan = oldKegiatan;
      }
      if (hasLegacyDates) {
        const rawMulai = String(legacy.tanggal_mulai ?? '');
        const rawSelesai = String(legacy.tanggal_selesai ?? '');
        const dateOnly = rawMulai.slice(0, 10) || now.slice(0, 10);
        const startTimeMatch = rawMulai.match(/T(\d{2}:\d{2})/);
        const endTimeMatch = rawSelesai.match(/T(\d{2}:\d{2})/);
        delete legacy.tanggal_mulai;
        delete legacy.tanggal_selesai;
        legacy.tanggal_peminjaman = dateOnly;
        legacy.mulai_dari_jam = startTimeMatch ? startTimeMatch[1] : '07:00';
        legacy.sampai_jam = endTimeMatch ? endTimeMatch[1] : '15:00';
      }
      return legacy as unknown as PengajuanRecord;
    });
  }

  const hasLegacyBorrowerContact =
    existing.headers?.PEMINJAM?.includes('no_hp') || existing.headers?.PEMINJAM?.includes('email');
  if (hasLegacyBorrowerContact) {
    merged.sheets.PEMINJAM = merged.sheets.PEMINJAM.map((row) => {
      const legacy = { ...(row as unknown as Record<string, unknown>) };
      delete legacy.no_hp;
      delete legacy.email;
      return legacy as unknown as PeminjamRecord;
    });
  }

  hydrateGasSettingsIntoWorkbook(merged, 'SYSTEM');

  // Ensure every default setting key exists (and populate empty SYSTEM GAS_WEBAPP_URL)
  for (const defSetting of fresh.sheets.PENGATURAN) {
    const existingSetting = merged.sheets.PENGATURAN.find((s) => s.kunci === defSetting.kunci);
    if (!existingSetting) {
      merged.sheets.PENGATURAN.push(defSetting);
    } else if (
      defSetting.kunci === 'GAS_WEBAPP_URL' &&
      !String(existingSetting.nilai ?? '').trim() &&
      existingSetting.updated_by === 'SYSTEM'
    ) {
      existingSetting.nilai = defSetting.nilai;
      existingSetting.updated_at = now;
    }
  }

  if (!merged.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_SYNC_TOKEN' && p.nilai)) {
    upsertSettingEntry(merged, {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: crypto.randomBytes(24).toString('hex'),
      kategori: 'INTEGRASI',
      deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
      updatedBy: 'SYSTEM',
      now,
    });
  }

  writeWorkbook(merged, { skipGasPush: true });
  writePersistedGasFile({
    syncToken: merged.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '',
    webAppUrl: merged.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? DEFAULT_GAS_WEBAPP_URL,
    autoSync: merged.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai !== 'false',
    lastSyncAt: merged.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '',
    updatedAt: now,
  });
  return merged;
}

export function validateDatabaseSync(): DatabaseValidationReport {
  const wb = readWorkbook();
  return validateDatabaseIntegrity(wb);
}

export function appendLog(
  wb: SpreadsheetWorkbook,
  actor: { user_id: string; username: string; role: string },
  aksi: string,
  modul: string,
  targetId: string,
  detail: string
): void {
  const entry: LogAktivitasRecord = {
    log_id: generateId('LOG'),
    user_id: actor.user_id,
    username: actor.username,
    role: actor.role,
    aksi,
    modul,
    target_id: targetId,
    detail,
    waktu: new Date().toISOString(),
  };
  wb.sheets.LOG_AKTIVITAS.unshift(entry);
}

export function appendStatusHistory(
  wb: SpreadsheetWorkbook,
  params: {
    laptop_id: string;
    status_lama: string;
    status_baru: string;
    kondisi_lama: string;
    kondisi_baru: string;
    referensi_transaksi: string;
    keterangan: string;
    diubah_oleh: string;
  }
): void {
  const record: RiwayatStatusRecord = {
    riwayat_id: generateId('RWY'),
    ...params,
    waktu_perubahan: new Date().toISOString(),
  };
  wb.sheets.RIWAYAT_STATUS.unshift(record);
}

export function createNotificationRecord(
  wb: SpreadsheetWorkbook,
  params: {
    user_id: string;
    judul: string;
    pesan: string;
    tipe: NotifikasiRecord['tipe'];
    referensi_id: string;
  }
): void {
  wb.sheets.NOTIFIKASI.unshift({
    notifikasi_id: generateId('NTF'),
    user_id: params.user_id,
    judul: params.judul,
    pesan: params.pesan,
    tipe: params.tipe,
    referensi_id: params.referensi_id,
    sudah_dibaca: false,
    created_at: new Date().toISOString(),
  });
}

export function createBackupSync(actorUsername: string): { filename: string; path: string; created_at: string; size_bytes: number } {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const wb = readWorkbook();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `BACKUP_ALBASHIROH_${stamp}.json`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error('Path backup tidak valid.');
  }
  const content = JSON.stringify(wb, null, 2);
  fs.writeFileSync(targetPath, content, 'utf-8');

  appendLog(
    wb,
    { user_id: 'SYSTEM', username: actorUsername, role: 'SUPER_ADMIN' },
    'BACKUP_DATABASE',
    'DATABASE',
    filename,
    `Membuat salinan backup database (${filename})`
  );
  writeWorkbook(wb);

  return {
    filename,
    path: `data/backups/${filename}`,
    created_at: new Date().toISOString(),
    size_bytes: Buffer.byteLength(content, 'utf-8'),
  };
}

export function listBackupsSync(): Array<{ filename: string; created_at: string; size_bytes: number }> {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) return [];
  const files = fs.readdirSync(backupDir).filter((f) => f.endsWith('.json'));
  return files
    .map((filename) => {
      const fullPath = path.resolve(backupDir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        created_at: stat.mtime.toISOString(),
        size_bytes: stat.size,
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function writeSpreadsheetFileArtifact(wb: SpreadsheetWorkbook): {
  filename: string;
  path: string;
  size_bytes: number;
} {
  const dataDir = getDataDir();
  const xlsFile = getXlsFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const sheets = WORKSHEET_SCHEMAS.map((schema) => {
    const rows = (wb.sheets[schema.name] as unknown as Array<Record<string, unknown>>).map((row) =>
      schema.name === 'USERS' ? { ...row, password_hash: '[TERENKRIPSI]' } : row
    );
    return {
      name: schema.name,
      columns: schema.columns,
      rows,
    };
  });
  const xml = buildSpreadsheetMLWorkbook(sheets);
  const tmpXls = `${xlsFile}.tmp`;
  fs.writeFileSync(tmpXls, xml, 'utf-8');
  fs.renameSync(tmpXls, xlsFile);

  const filename = path.basename(xlsFile);
  return {
    filename,
    path: `data/${filename}`,
    size_bytes: Buffer.byteLength(xml, 'utf-8'),
  };
}

export function autoCreateSpreadsheetDatabaseSync(params: {
  mode: AutoCreateDatabaseMode;
  includeSampleData: boolean;
  actor: { user_id: string; username: string; role: string };
}): {
  meta: SpreadsheetWorkbook['meta'];
  worksheetCount: number;
  totalRecords: number;
  summary: Record<WorksheetName, number>;
  mode: AutoCreateDatabaseMode;
  includeSampleData: boolean;
  backupFilename: string | null;
  xlsFilename: string;
  xlsPath: string;
  xlsSizeBytes: number;
} {
  seedServerlessDataDirIfNeeded();
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  const backupDir = getBackupDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  let existing: Partial<SpreadsheetWorkbook> | null = null;
  let backupFilename: string | null = null;

  if (fs.existsSync(dbFile)) {
    try {
      const raw = fs.readFileSync(dbFile, 'utf-8');
      existing = JSON.parse(raw) as Partial<SpreadsheetWorkbook>;
      if (params.mode === 'fresh_reset') {
        if (!fs.existsSync(backupDir)) {
          fs.mkdirSync(backupDir, { recursive: true });
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupFilename = `BACKUP_AUTO_RESET_${stamp}.json`;
        const targetBackup = path.resolve(backupDir, backupFilename);
        if (targetBackup.startsWith(backupDir + path.sep)) {
          fs.writeFileSync(targetBackup, raw, 'utf-8');
        }
      }
    } catch {
      existing = null;
    }
  }

  const now = new Date().toISOString();
  const plan = buildAutoCreatedWorkbookPlan({
    mode: params.mode,
    existing,
    defaults: {
      roles: buildDefaultRoles(),
      categories: buildDefaultCategories(),
      locations: buildDefaultLocations(),
      settings: buildDefaultSettings(now),
    },
    now,
  });

  if (params.includeSampleData) {
    const adminHash =
      plan.workbook.sheets.USERS.find((u) => u.role_id === 'ROL-ADMIN' && u.password_hash.includes(':'))
        ?.password_hash ?? hashPassword(crypto.randomBytes(16).toString('hex'));
    seedSampleSchoolData(plan.workbook, adminHash, now);
  }

  appendLog(
    plan.workbook,
    params.actor,
    'BUAT_DATABASE_OTOMATIS',
    'DATABASE',
    'WORKBOOK_16_SHEET',
    `Membuat database spreadsheet 16 worksheet otomatis (mode: ${params.mode}, data contoh: ${params.includeSampleData ? 'ya' : 'tidak'}).`
  );

  hydrateGasSettingsIntoWorkbook(plan.workbook, params.actor.username);
  writeWorkbook(plan.workbook);
  const xlsArtifact = writeSpreadsheetFileArtifact(plan.workbook);

  const curToken = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
  const curUrl = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
  const curAuto = plan.workbook.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_AUTO_SYNC')
    ? plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true'
    : true;
  const curLast = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '';
  if (curToken || curUrl) {
    writePersistedGasFile({
      syncToken: curToken,
      webAppUrl: curUrl,
      autoSync: curAuto,
      lastSyncAt: curLast,
      updatedAt: now,
    });
  }

  const summary = {} as Record<WorksheetName, number>;
  let totalRecords = 0;
  for (const schema of WORKSHEET_SCHEMAS) {
    const count = plan.workbook.sheets[schema.name].length;
    summary[schema.name] = count;
    totalRecords += count;
  }

  return {
    meta: plan.workbook.meta,
    worksheetCount: WORKSHEET_SCHEMAS.length,
    totalRecords,
    summary,
    mode: params.mode,
    includeSampleData: params.includeSampleData,
    backupFilename,
    xlsFilename: xlsArtifact.filename,
    xlsPath: xlsArtifact.path,
    xlsSizeBytes: xlsArtifact.size_bytes,
  };
}

export function upsertSettingEntry(
  wb: SpreadsheetWorkbook,
  params: {
    kunci: string;
    nilai: string;
    kategori: string;
    deskripsi: string;
    updatedBy: string;
    now: string;
  }
): void {
  const existing = wb.sheets.PENGATURAN.find((p) => p.kunci === params.kunci);
  if (existing) {
    existing.nilai = params.nilai;
    existing.updated_at = params.now;
    existing.updated_by = params.updatedBy;
  } else {
    wb.sheets.PENGATURAN.push({
      kunci: params.kunci,
      nilai: params.nilai,
      kategori: params.kategori,
      deskripsi: params.deskripsi,
      updated_at: params.now,
      updated_by: params.updatedBy,
    });
  }
}

export interface GasBridgeConfig {
  syncToken: string;
  webAppUrl: string;
  autoSync: boolean;
  lastSyncAt: string;
  spreadsheetName: string;
}

interface PersistedGasConfigFile {
  syncToken?: string;
  webAppUrl?: string;
  autoSync?: boolean;
  lastSyncAt?: string;
  updatedAt?: string;
}

function readPersistedGasFile(): PersistedGasConfigFile | null {
  try {
    seedServerlessDataDirIfNeeded();
    const candidates = [getGasConfigFilePath(), path.resolve(resolveRepoDataDir(), 'gas-connector-config.json')];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedGasConfigFile;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
    return getBundledGasConfigSnapshot();
  } catch {
    return getBundledGasConfigSnapshot();
  }
}

function writePersistedGasFile(cfg: PersistedGasConfigFile): void {
  try {
    const dataDir = getDataDir();
    const gasConfigFile = getGasConfigFilePath();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const tmp = `${gasConfigFile}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          syncToken: cfg.syncToken ?? '',
          webAppUrl: cfg.webAppUrl ?? '',
          autoSync: cfg.autoSync ?? true,
          lastSyncAt: cfg.lastSyncAt ?? '',
          updatedAt: cfg.updatedAt ?? new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );
    fs.renameSync(tmp, gasConfigFile);
  } catch {
    // Non-fatal file mirror failure
  }
}

function hydrateGasSettingsIntoWorkbook(wb: SpreadsheetWorkbook, actorUsername = 'SYSTEM'): boolean {
  const persisted = readPersistedGasFile();
  if (!persisted) return false;
  const now = new Date().toISOString();
  let changed = false;

  const curToken = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
  if (!curToken && persisted.syncToken) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: persisted.syncToken,
      kategori: 'INTEGRASI',
      deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }

  const existingUrlRow = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL');
  const curUrl = existingUrlRow?.nilai ?? '';
  if (
    (!curUrl || existingUrlRow?.updated_by === 'SYSTEM') &&
    persisted.webAppUrl &&
    persisted.webAppUrl !== curUrl
  ) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_WEBAPP_URL',
      nilai: persisted.webAppUrl,
      kategori: 'INTEGRASI',
      deskripsi: 'URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }

  if (!wb.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_AUTO_SYNC') && persisted.autoSync !== undefined) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_AUTO_SYNC',
      nilai: persisted.autoSync ? 'true' : 'false',
      kategori: 'INTEGRASI',
      deskripsi: 'Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }

  const curLast = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '';
  if (!curLast && persisted.lastSyncAt) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_LAST_SYNC_AT',
      nilai: persisted.lastSyncAt,
      kategori: 'INTEGRASI',
      deskripsi: 'Waktu sinkronisasi terakhir dengan Google Apps Script.',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }

  return changed;
}

export function getOrCreateGasConfigSync(actorUsername = 'SYSTEM'): GasBridgeConfig {
  const wb = readWorkbook();
  const now = new Date().toISOString();
  let changed = hydrateGasSettingsIntoWorkbook(wb, actorUsername);

  let token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
  if (!token) {
    token = crypto.randomBytes(24).toString('hex');
    upsertSettingEntry(wb, {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: token,
      kategori: 'INTEGRASI',
      deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }

  let webAppUrlSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL');
  if (!webAppUrlSetting || (!webAppUrlSetting.nilai && webAppUrlSetting.updated_by === 'SYSTEM')) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_WEBAPP_URL',
      nilai: DEFAULT_GAS_WEBAPP_URL,
      kategori: 'INTEGRASI',
      deskripsi: 'URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.',
      updatedBy: 'SYSTEM',
      now,
    });
    webAppUrlSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL');
    changed = true;
  }
  const webAppUrl = webAppUrlSetting?.nilai ?? DEFAULT_GAS_WEBAPP_URL;
  const autoSyncSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC');
  if (!autoSyncSetting) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_AUTO_SYNC',
      nilai: 'true',
      kategori: 'INTEGRASI',
      deskripsi: 'Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).',
      updatedBy: actorUsername,
      now,
    });
    changed = true;
  }
  const autoSync = autoSyncSetting ? autoSyncSetting.nilai === 'true' : true;
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '';

  if (changed) {
    writeWorkbook(wb, { skipGasPush: true });
  }

  writePersistedGasFile({
    syncToken: token,
    webAppUrl,
    autoSync,
    lastSyncAt,
    updatedAt: now,
  });

  return {
    syncToken: token,
    webAppUrl,
    autoSync,
    lastSyncAt,
    spreadsheetName: wb.meta.spreadsheet_name,
  };
}

export function updateGasConfigSync(params: {
  webAppUrl: string;
  autoSync: boolean;
  syncToken?: string;
  actor: { user_id: string; username: string; role: string };
}): GasBridgeConfig {
  const wb = readWorkbook();
  hydrateGasSettingsIntoWorkbook(wb, params.actor.username);
  const now = new Date().toISOString();
  const providedToken = String(params.syncToken ?? '').trim();
  if (providedToken.length >= 16) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: providedToken,
      kategori: 'INTEGRASI',
      deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
      updatedBy: params.actor.username,
      now,
    });
  } else if (!wb.sheets.PENGATURAN.some((p) => p.kunci === 'GAS_SYNC_TOKEN' && p.nilai)) {
    upsertSettingEntry(wb, {
      kunci: 'GAS_SYNC_TOKEN',
      nilai: crypto.randomBytes(24).toString('hex'),
      kategori: 'INTEGRASI',
      deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
      updatedBy: params.actor.username,
      now,
    });
  }
  upsertSettingEntry(wb, {
    kunci: 'GAS_WEBAPP_URL',
    nilai: params.webAppUrl,
    kategori: 'INTEGRASI',
    deskripsi: 'URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.',
    updatedBy: params.actor.username,
    now,
  });
  upsertSettingEntry(wb, {
    kunci: 'GAS_AUTO_SYNC',
    nilai: params.autoSync ? 'true' : 'false',
    kategori: 'INTEGRASI',
    deskripsi: 'Aktifkan pengiriman otomatis ke Google Apps Script saat data berubah.',
    updatedBy: params.actor.username,
    now,
  });
  appendLog(
    wb,
    params.actor,
    'KONFIGURASI_APPS_SCRIPT',
    'DATABASE',
    'GAS_BRIDGE',
    `Memperbarui koneksi Google Apps Script (auto-sync: ${params.autoSync ? 'aktif' : 'nonaktif'}).`
  );
  writeWorkbook(wb, { skipGasPush: true });

  const token = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '';
  writePersistedGasFile({
    syncToken: token,
    webAppUrl: params.webAppUrl,
    autoSync: params.autoSync,
    lastSyncAt,
    updatedAt: now,
  });

  return getOrCreateGasConfigSync(params.actor.username);
}

export function regenerateGasTokenSync(actor: {
  user_id: string;
  username: string;
  role: string;
}): GasBridgeConfig {
  const wb = readWorkbook();
  hydrateGasSettingsIntoWorkbook(wb, actor.username);
  const now = new Date().toISOString();
  const nextToken = crypto.randomBytes(24).toString('hex');
  upsertSettingEntry(wb, {
    kunci: 'GAS_SYNC_TOKEN',
    nilai: nextToken,
    kategori: 'INTEGRASI',
    deskripsi: 'Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.',
    updatedBy: actor.username,
    now,
  });
  appendLog(
    wb,
    actor,
    'REGENERATE_GAS_TOKEN',
    'DATABASE',
    'GAS_BRIDGE',
    'Membuat ulang token sinkronisasi Google Apps Script.'
  );
  writeWorkbook(wb, { skipGasPush: true });

  const webAppUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_WEBAPP_URL')?.nilai ?? '';
  const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_AUTO_SYNC')?.nilai === 'true';
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_LAST_SYNC_AT')?.nilai ?? '';
  writePersistedGasFile({
    syncToken: nextToken,
    webAppUrl,
    autoSync,
    lastSyncAt,
    updatedAt: now,
  });

  return getOrCreateGasConfigSync(actor.username);
}

export function verifyGasTokenTimingSafe(providedToken: string | undefined, expectedToken: string): boolean {
  if (!providedToken || !expectedToken) return false;
  const a = Buffer.from(providedToken.trim(), 'utf8');
  const b = Buffer.from(expectedToken.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function saveSafetyBackupSnapshot(rawContent: string, prefix = 'BACKUP_GAS_SYNC'): string {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${prefix}_${stamp}.json`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error('Path backup tidak valid.');
  }
  fs.writeFileSync(targetPath, rawContent, 'utf-8');
  return filename;
}

export function isBootstrapNeeded(wb: SpreadsheetWorkbook): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return false;
  }
  const hasAdmin = wb.sheets.USERS.some((u) => u.role_id === 'ROL-ADMIN' && u.password_hash.includes(':'));
  return !hasAdmin;
}

export function seedSampleSchoolData(wb: SpreadsheetWorkbook, sharedDemoPasswordHash: string, now: string): void {
  // Sample staff & borrowers using the administrator-supplied initial setup password hash
  const sampleUsers: UserRecord[] = [
    {
      user_id: 'USR-PETUGAS-SMA',
      username: 'petugas.sma',
      nama_lengkap: 'Ustadz Farhan Hidayat (Petugas SMA)',
      email: 'petugas.sma@albashiroh.sch.id',
      password_hash: sharedDemoPasswordHash,
      role_id: 'ROL-PETUGAS',
      unit_akses: 'SMA',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-PETUGAS-SMP',
      username: 'petugas.smp',
      nama_lengkap: 'Ustadzah Nurul Aini (Petugas SMP)',
      email: 'petugas.smp@albashiroh.sch.id',
      password_hash: sharedDemoPasswordHash,
      role_id: 'ROL-PETUGAS',
      unit_akses: 'SMP',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-PEMINJAM-SMA',
      username: 'guru.sma',
      nama_lengkap: 'Ustadz Ahmad Fauzi, S.Kom',
      email: 'guru.sma@albashiroh.sch.id',
      password_hash: sharedDemoPasswordHash,
      role_id: 'ROL-PEMINJAM',
      unit_akses: 'SMA',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    },
    {
      user_id: 'USR-PEMINJAM-SMP',
      username: 'guru.smp',
      nama_lengkap: 'Ustadzah Siti Aminah, S.Pd',
      email: 'guru.smp@albashiroh.sch.id',
      password_hash: sharedDemoPasswordHash,
      role_id: 'ROL-PEMINJAM',
      unit_akses: 'SMP',
      status_aktif: true,
      failed_attempts: 0,
      locked_until: '',
      last_login: '',
      created_at: now,
      updated_at: now,
    },
  ];

  for (const u of sampleUsers) {
    if (!wb.sheets.USERS.some((x) => x.user_id === u.user_id)) {
      wb.sheets.USERS.push(u);
    }
  }

  const sampleBorrowers: PeminjamRecord[] = [
    {
      peminjam_id: 'PMJ-SMA-01',
      user_id: 'USR-PEMINJAM-SMA',
      nomor_induk: 'G-SMA-014',
      nama_lengkap: 'Ustadz Ahmad Fauzi, S.Kom',
      unit_pendidikan: 'SMA',
      tipe_peminjam: 'GURU',
      kelas_jabatan: 'Guru Informatika SMA',
      status_aktif: true,
      created_at: now,
    },
    {
      peminjam_id: 'PMJ-SMP-01',
      user_id: 'USR-PEMINJAM-SMP',
      nomor_induk: 'G-SMP-009',
      nama_lengkap: 'Ustadzah Siti Aminah, S.Pd',
      unit_pendidikan: 'SMP',
      tipe_peminjam: 'GURU',
      kelas_jabatan: 'Wali Kelas 8A SMP',
      status_aktif: true,
      created_at: now,
    },
    {
      peminjam_id: 'PMJ-SMA-02',
      user_id: '',
      nomor_induk: '0081234502',
      nama_lengkap: 'Muhammad Rayhan Pratama',
      unit_pendidikan: 'SMA',
      tipe_peminjam: 'SISWA',
      kelas_jabatan: 'XI IPA 1',
      status_aktif: true,
      created_at: now,
    },
    {
      peminjam_id: 'PMJ-SMP-02',
      user_id: '',
      nomor_induk: '0091234501',
      nama_lengkap: 'Fathimah Az-Zahra',
      unit_pendidikan: 'SMP',
      tipe_peminjam: 'SISWA',
      kelas_jabatan: '8B SMP IT',
      status_aktif: true,
      created_at: now,
    },
    {
      peminjam_id: 'PMJ-SMA-03',
      user_id: '',
      nomor_induk: 'STF-SMA-01',
      nama_lengkap: 'Bagus Setiawan, A.Md',
      unit_pendidikan: 'SMA',
      tipe_peminjam: 'STAF',
      kelas_jabatan: 'Staf Tata Usaha SMA',
      status_aktif: true,
      created_at: now,
    },
  ];

  for (const b of sampleBorrowers) {
    if (!wb.sheets.PEMINJAM.some((x) => x.peminjam_id === b.peminjam_id)) {
      wb.sheets.PEMINJAM.push(b);
    }
  }

  if (wb.sheets.LAPTOP.length === 0) {
    const sampleLaptops: LaptopRecord[] = [
      {
        laptop_id: 'LPT-DEMO-01',
        kode_inventaris: 'LPT-SMA-001',
        merek: 'Lenovo',
        model: 'ThinkPad L14 Gen 4',
        nomor_seri: 'PF4A9101',
        prosesor: 'Intel Core i5-1335U',
        ram: '16 GB DDR4',
        penyimpanan: '512 GB NVMe SSD',
        ukuran_layar: '14 inci FHD',
        sistem_operasi: 'Windows 11 Pro',
        tahun_pembelian: 2025,
        kategori_id: 'KAT-01',
        lokasi_id: 'LOK-SMA-01',
        unit_kepemilikan: 'SMA',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg',
        aksesori_json: JSON.stringify(['Charger USB-C 65W', 'Tas Laptop', 'Mouse Wireless']),
        catatan: '[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-02',
        kode_inventaris: 'LPT-SMA-002',
        merek: 'ASUS',
        model: 'VivoBook 14 A1404',
        nomor_seri: 'R7N0CX0421',
        prosesor: 'Intel Core i5-1235U',
        ram: '8 GB DDR4',
        penyimpanan: '512 GB SSD',
        ukuran_layar: '14 inci FHD',
        sistem_operasi: 'Windows 11 Home',
        tahun_pembelian: 2024,
        kategori_id: 'KAT-02',
        lokasi_id: 'LOK-SMA-01',
        unit_kepemilikan: 'SMA',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_asus_vivobook_1796651822147.jpg',
        aksesori_json: JSON.stringify(['Charger Original', 'Tas Slempang']),
        catatan: '[Data Contoh] Unit reguler ruang Lab Komputer SMA.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-03',
        kode_inventaris: 'LPT-SMA-003',
        merek: 'HP',
        model: 'ProBook 440 G10',
        nomor_seri: '5CD34811XY',
        prosesor: 'Intel Core i7-1355U',
        ram: '16 GB DDR4',
        penyimpanan: '1 TB SSD',
        ukuran_layar: '14 inci IPS',
        sistem_operasi: 'Windows 11 Pro',
        tahun_pembelian: 2025,
        kategori_id: 'KAT-04',
        lokasi_id: 'LOK-SMA-02',
        unit_kepemilikan: 'SMA',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_hp_probook_1796651820410.jpg',
        aksesori_json: JSON.stringify(['Charger Original', 'Tas Ransel', 'Mouse']),
        catatan: '[Data Contoh] Khusus multimedia dan olimpiade informatika.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-04',
        kode_inventaris: 'LPT-SMA-004',
        merek: 'Lenovo',
        model: 'ThinkPad L14 Gen 3',
        nomor_seri: 'PF3B7740',
        prosesor: 'AMD Ryzen 5 Pro',
        ram: '16 GB DDR4',
        penyimpanan: '512 GB SSD',
        ukuran_layar: '14 inci FHD',
        sistem_operasi: 'Windows 11 Pro',
        tahun_pembelian: 2024,
        kategori_id: 'KAT-01',
        lokasi_id: 'LOK-SMA-01',
        unit_kepemilikan: 'SMA',
        kondisi: 'CUKUP',
        status: 'PEMELIHARAAN',
        foto_url: '/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg',
        aksesori_json: JSON.stringify(['Charger USB-C']),
        catatan: '[Data Contoh] Sedang kalibrasi baterai dan pembersihan kipas.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-05',
        kode_inventaris: 'LPT-SMP-001',
        merek: 'Acer',
        model: 'Chromebook Spin 511',
        nomor_seri: 'NXH9GSN001',
        prosesor: 'Intel Celeron N4500',
        ram: '8 GB LPDDR4X',
        penyimpanan: '128 GB eMMC',
        ukuran_layar: '11.6 inci Touch',
        sistem_operasi: 'ChromeOS Education',
        tahun_pembelian: 2025,
        kategori_id: 'KAT-03',
        lokasi_id: 'LOK-SMP-01',
        unit_kepemilikan: 'SMP',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_chromebook_edu_1796651821599.jpg',
        aksesori_json: JSON.stringify(['Charger USB-C', 'Stylus Pen']),
        catatan: '[Data Contoh] Perangkat praktik siswa SMP IT.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-06',
        kode_inventaris: 'LPT-SMP-002',
        merek: 'Acer',
        model: 'Chromebook Spin 511',
        nomor_seri: 'NXH9GSN002',
        prosesor: 'Intel Celeron N4500',
        ram: '8 GB LPDDR4X',
        penyimpanan: '128 GB eMMC',
        ukuran_layar: '11.6 inci Touch',
        sistem_operasi: 'ChromeOS Education',
        tahun_pembelian: 2025,
        kategori_id: 'KAT-03',
        lokasi_id: 'LOK-SMP-01',
        unit_kepemilikan: 'SMP',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_chromebook_edu_1796651821599.jpg',
        aksesori_json: JSON.stringify(['Charger USB-C']),
        catatan: '[Data Contoh] Siap digunakan untuk ujian CBT SMP.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-07',
        kode_inventaris: 'LPT-SMP-003',
        merek: 'HP',
        model: 'ProBook 445 G9',
        nomor_seri: '5CD2910099',
        prosesor: 'AMD Ryzen 5 5625U',
        ram: '8 GB DDR4',
        penyimpanan: '256 GB SSD',
        ukuran_layar: '14 inci FHD',
        sistem_operasi: 'Windows 11 Home',
        tahun_pembelian: 2024,
        kategori_id: 'KAT-02',
        lokasi_id: 'LOK-SMP-02',
        unit_kepemilikan: 'SMP',
        kondisi: 'BAIK',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_hp_probook_1796651820410.jpg',
        aksesori_json: JSON.stringify(['Charger Original', 'Tas Laptop']),
        catatan: '[Data Contoh] Unit presentasi guru SMP IT.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
      {
        laptop_id: 'LPT-DEMO-08',
        kode_inventaris: 'LPT-SMP-004',
        merek: 'ASUS',
        model: 'VivoBook Go 14',
        nomor_seri: 'R4N0CV8812',
        prosesor: 'AMD Ryzen 3 7320U',
        ram: '8 GB LPDDR5',
        penyimpanan: '256 GB SSD',
        ukuran_layar: '14 inci FHD',
        sistem_operasi: 'Windows 11 Home',
        tahun_pembelian: 2024,
        kategori_id: 'KAT-02',
        lokasi_id: 'LOK-SMP-01',
        unit_kepemilikan: 'SMP',
        kondisi: 'CUKUP',
        status: 'TERSEDIA',
        foto_url: '/src/assets/images/laptop_asus_vivobook_1796651822147.jpg',
        aksesori_json: JSON.stringify(['Charger Original']),
        catatan: '[Data Contoh] Kondisi fisik 90%, performa normal.',
        is_deleted: false,
        created_at: now,
        updated_at: now,
      },
    ];

    wb.sheets.LAPTOP.push(...sampleLaptops);
    wb.sheets.PEMELIHARAAN.push({
      pemeliharaan_id: 'MNT-DEMO-01',
      kode_pemeliharaan: 'MNT-202612-001',
      laptop_id: 'LPT-DEMO-04',
      jenis_kerusakan: 'Baterai cepat habis & suhu tinggi',
      tanggal_mulai: '2026-12-05',
      teknisi: 'Teknisi ICT Albashiroh',
      tindakan_perbaikan: 'Pembersihan heatsink, ganti thermal paste, kalibrasi baterai',
      biaya_idr: 175000,
      status_perbaikan: 'PROSES',
      tanggal_selesai: '',
      catatan: '[Data Contoh] Estimasi selesai 2 hari kerja.',
      created_by: 'SYSTEM',
      created_at: now,
      updated_at: now,
    });
  }
}
