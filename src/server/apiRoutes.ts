import {
  createMiniRouter,
  type MiniNextFunction as NextFunction,
  type MiniRequest as Request,
  type MiniResponse as Response,
  type MiniRouter,
} from './miniRouter.ts';
import {
  buildGasExportPayload,
  buildSpreadsheetMLWorkbook,
  canCancelRequest,
  canDeleteBorrower,
  canDeleteLaptop,
  checkPermission,
  computeLoanStatusAfterReturn,
  generateGoogleAppsScriptCode,
  hasLaptopScheduleConflict,
  isLaptopBookable,
  mergeGasImportedWorkbook,
  safeJsonParse,
  searchPublicBorrowers,
  validateBorrowingRequest,
  validateGasWebAppUrl,
  type AutoCreateDatabaseMode,
} from '../shared/businessRules.ts';
import {
  WORKSHEET_SCHEMAS,
  type ApiResponse,
  type DetailPeminjamanRecord,
  type DetailPengembalianRecord,
  type LaptopCondition,
  type LaptopRecord,
  type LaptopStatus,
  type PemeliharaanRecord,
  type PeminjamanRecord,
  type PeminjamRecord,
  type PengajuanRecord,
  type PengembalianRecord,
  type SafeUser,
  type SpreadsheetWorkbook,
  type UnitAkses,
  type UnitPendidikan,
  type WorksheetName,
} from '../shared/types.ts';
import fs from 'node:fs';
import {
  appendLog,
  appendStatusHistory,
  autoCreateSpreadsheetDatabaseSync,
  createBackupSync,
  createNotificationRecord,
  createSession,
  generateId,
  getDatabaseVersion,
  getDbFilePath,
  getOrCreateGasConfigSync,
  getSessionUser,
  hashPassword,
  isBootstrapNeeded,
  isServerlessRuntime,
  listBackupsSync,
  pullWorkbookFromGasNow,
  pushWorkbookToGasNow,
  readWorkbook,
  recordSyncedGasDigest,
  regenerateGasTokenSync,
  revokeSession,
  saveSafetyBackupSnapshot,
  seedSampleSchoolData,
  setupDatabaseSync,
  syncFromGasIfServerlessIdle,
  testGasConnectionLive,
  toSafeUser,
  updateGasConfigSync,
  upsertSettingEntry,
  validateDatabaseSync,
  verifyGasTokenTimingSafe,
  verifyPassword,
  withLock,
  writeWorkbook,
} from './spreadsheetDb.ts';

interface AuthedRequest extends Request {
  currentUser?: SafeUser;
  authToken?: string;
}

function sendOk<T>(res: Response, message: string, data: T, status = 200): void {
  const payload: ApiResponse<T> = {
    success: true,
    message,
    data,
    timestamp: new Date().toISOString(),
  };
  res.status(status).json(payload);
}

function sendErr(res: Response, message: string, status = 400, data: unknown = null): void {
  const payload: ApiResponse<unknown> = {
    success: false,
    message,
    data,
    timestamp: new Date().toISOString(),
  };
  res.status(status).json(payload);
}

interface RouteErrResult {
  error: string;
  status: number;
}

function isRouteErr(val: unknown): val is RouteErrResult {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'error' in val &&
      typeof (val as { error?: unknown }).error === 'string' &&
      'status' in val &&
      typeof (val as { status?: unknown }).status === 'number'
  );
}

function validateSafePhotoUrl(url: unknown): string {
  const val = String(url ?? '').trim();
  if (!val) return '';
  if (val.startsWith('/src/assets/images/') && !val.includes('..')) {
    return val;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
    if (val.length > 2_800_000) {
      throw new Error('Ukuran foto terlalu besar (maksimal 2 MB).');
    }
    return val;
  }
  throw new Error('Format foto harus berupa unggahan gambar PNG/JPG/WEBP atau aset lokal yang valid.');
}

function extractBearerToken(req: Request): string | undefined {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice(7).trim();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const wb = readWorkbook();
  const user = getSessionUser(token, wb);
  if (!user) {
    sendErr(res, 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.', 401);
    return;
  }
  req.currentUser = user;
  req.authToken = token;
  next();
}

function optionalAuthUser(req: Request, wb: SpreadsheetWorkbook): SafeUser | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  return getSessionUser(token, wb);
}

function getEffectiveUnitScope(user: SafeUser, wb: SpreadsheetWorkbook): UnitPendidikan | null {
  if (user.role_code === 'SUPER_ADMIN') return null;
  if (user.role_code === 'PEMINJAM') {
    return user.unit_akses === 'SMP' || user.unit_akses === 'SMA' ? user.unit_akses : null;
  }
  const restrictSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === 'BATASI_PETUGAS_PER_UNIT');
  const restrict = restrictSetting ? restrictSetting.nilai !== 'false' : true;
  if (restrict && (user.unit_akses === 'SMP' || user.unit_akses === 'SMA')) {
    return user.unit_akses;
  }
  return null;
}

export function createApiRouter(): MiniRouter {
  const router = createMiniRouter();

  // ==================== AUTH ROUTES ====================
  router.get('/auth/status', (_req, res) => {
    const wb = readWorkbook();
    const inst = wb.sheets.PENGATURAN.find((p) => p.kunci === 'NAMA_INSTITUSI')?.nilai ?? 'SMA & SMP IT ALBASHIROH TUREN';
    sendOk(res, 'Status sistem tersedia', {
      needsBootstrap: isBootstrapNeeded(wb),
      hasEnvPasscode: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
      schoolName: inst,
      worksheetCount: WORKSHEET_SCHEMAS.length,
    });
  });

  router.get('/sync/version', async (_req, res) => {
    if (isServerlessRuntime()) {
      await syncFromGasIfServerlessIdle();
    }
    sendOk(res, 'Versi sinkronisasi database spreadsheet', getDatabaseVersion());
  });

  router.post('/auth/bootstrap', async (req, res) => {
    try {
      const result = await withLock(() => {
        const wb = setupDatabaseSync();
        if (!isBootstrapNeeded(wb)) {
          return { error: 'Sistem sudah diaktivasi. Silakan masuk menggunakan akun terdaftar.', status: 403 as const };
        }

        const namaLengkap = String(req.body?.nama_lengkap ?? 'Administrator ICT Albashiroh').trim();
        const username = String(req.body?.username ?? 'admin').trim().toLowerCase();
        const email = String(req.body?.email ?? 'admin@albashiroh.sch.id').trim().toLowerCase();
        const password = String(req.body?.password ?? '');
        const includeSampleData = req.body?.include_sample_data !== false;

        if (!username || username.length < 3) {
          return { error: 'Username minimal 3 karakter.', status: 400 as const };
        }
        if (!password || password.length < 6) {
          return { error: 'Password minimal 6 karakter.', status: 400 as const };
        }

        const now = new Date().toISOString();
        const passwordHash = hashPassword(password);
        const adminId = generateId('USR');
        wb.sheets.USERS.push({
          user_id: adminId,
          username,
          nama_lengkap: namaLengkap,
          email,
          password_hash: passwordHash,
          role_id: 'ROL-ADMIN',
          unit_akses: 'SEMUA',
          status_aktif: true,
          failed_attempts: 0,
          locked_until: '',
          last_login: now,
          created_at: now,
          updated_at: now,
        });

        if (includeSampleData) {
          seedSampleSchoolData(wb, passwordHash, now);
        }

        appendLog(
          wb,
          { user_id: adminId, username, role: 'SUPER_ADMIN' },
          'BOOTSTRAP_SYSTEM',
          'AUTH',
          adminId,
          `Aktivasi akun Super Admin awal (${username})${includeSampleData ? ' beserta data contoh sekolah' : ''}.`
        );
        writeWorkbook(wb);

        const session = createSession(adminId);
        const safeUser = toSafeUser(wb.sheets.USERS.find((u) => u.user_id === adminId)!, wb);
        return { user: safeUser, token: session.token, expiresAt: session.expiresAt };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Aktivasi Super Admin berhasil.', result, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal melakukan aktivasi sistem.', 500);
    }
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const identifier = String(req.body?.identifier ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!identifier || !password) {
        sendErr(res, 'Username/email dan password wajib diisi.', 400);
        return;
      }

      const result = await withLock(() => {
        const wb = readWorkbook();

        // Support server-side ADMIN_PASSCODE env override if configured
        const envPasscode = process.env.ADMIN_PASSCODE?.trim();
        let user = wb.sheets.USERS.find(
          (u) => u.username.toLowerCase() === identifier || u.email.toLowerCase() === identifier
        );

        if (envPasscode && identifier === 'admin' && password === envPasscode) {
          if (!user) {
            const now = new Date().toISOString();
            user = {
              user_id: 'USR-ENV-ADMIN',
              username: 'admin',
              nama_lengkap: 'Super Admin Sistem',
              email: 'admin@albashiroh.sch.id',
              password_hash: hashPassword(envPasscode),
              role_id: 'ROL-ADMIN',
              unit_akses: 'SEMUA',
              status_aktif: true,
              failed_attempts: 0,
              locked_until: '',
              last_login: now,
              created_at: now,
              updated_at: now,
            };
            wb.sheets.USERS.push(user);
          }
          user.last_login = new Date().toISOString();
          writeWorkbook(wb, { skipGasPush: isServerlessRuntime() });
          const session = createSession(user.user_id);
          return { user: toSafeUser(user, wb), token: session.token, expiresAt: session.expiresAt };
        }

        if (!user) {
          return { error: 'Username/email atau password salah.', status: 401 as const };
        }
        if (!user.status_aktif) {
          return { error: 'Akun Anda dinonaktifkan. Hubungi Super Admin.', status: 403 as const };
        }
        if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
          return { error: 'Terlalu banyak percobaan gagal. Coba lagi beberapa menit.', status: 429 as const };
        }

        const passwordOk = verifyPassword(password, user.password_hash);
        if (!passwordOk) {
          user.failed_attempts = (user.failed_attempts ?? 0) + 1;
          if (user.failed_attempts >= 5) {
            user.locked_until = new Date(Date.now() + 5 * 60 * 1000).toISOString();
          }
          user.updated_at = new Date().toISOString();
          writeWorkbook(wb, { skipGasPush: isServerlessRuntime() });
          return { error: 'Username/email atau password salah.', status: 401 as const };
        }

        const now = new Date().toISOString();
        user.failed_attempts = 0;
        user.locked_until = '';
        user.last_login = now;
        user.updated_at = now;
        const safeUser = toSafeUser(user, wb);
        appendLog(wb, { user_id: safeUser.user_id, username: safeUser.username, role: safeUser.role_code }, 'LOGIN', 'AUTH', safeUser.user_id, `Login berhasil (${safeUser.role_code}).`);
        writeWorkbook(wb, { skipGasPush: isServerlessRuntime() });

        const session = createSession(user.user_id);
        return { user: safeUser, token: session.token, expiresAt: session.expiresAt };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Login berhasil.', result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal memproses login.', 500);
    }
  });

  router.post('/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    await withLock(() => {
      const wb = readWorkbook();
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'LOGOUT', 'AUTH', user.user_id, 'Pengguna keluar dari sistem.');
      writeWorkbook(wb, { skipGasPush: isServerlessRuntime() });
    });
    revokeSession(req.authToken);
    sendOk(res, 'Logout berhasil.', null);
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    sendOk(res, 'Data sesi aktif', { user: req.currentUser });
  });

  router.post('/auth/password', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const currentPassword = String(req.body?.current_password ?? '');
    const newPassword = String(req.body?.new_password ?? '');
    if (!currentPassword || newPassword.length < 6) {
      sendErr(res, 'Password baru minimal 6 karakter dan password lama wajib diisi.', 400);
      return;
    }

    const result = await withLock(() => {
      const wb = readWorkbook();
      const target = wb.sheets.USERS.find((u) => u.user_id === user.user_id);
      if (!target || !verifyPassword(currentPassword, target.password_hash)) {
        return { error: 'Password lama tidak sesuai.', status: 400 as const };
      }
      target.password_hash = hashPassword(newPassword);
      target.updated_at = new Date().toISOString();
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'UBAH_PASSWORD', 'AUTH', user.user_id, 'Pengguna memperbarui password.');
      writeWorkbook(wb);
      return { ok: true };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Password berhasil diperbarui.', null);
  });

  // ==================== DASHBOARD ====================
  router.get('/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);

    const activeLaptops = wb.sheets.LAPTOP.filter(
      (l) => !l.is_deleted && (!unitScope || l.unit_kepemilikan === unitScope)
    );

    const stats = {
      totalLaptop: activeLaptops.length,
      tersedia: activeLaptops.filter((l) => l.status === 'TERSEDIA').length,
      dipesan: activeLaptops.filter((l) => l.status === 'DIPESAN').length,
      dipinjam: activeLaptops.filter((l) => l.status === 'DIPINJAM').length,
      pemeliharaan: activeLaptops.filter((l) => l.status === 'PEMELIHARAAN').length,
      rusak: activeLaptops.filter((l) => l.status === 'RUSAK').length,
      nonaktif: activeLaptops.filter((l) => l.status === 'NONAKTIF').length,
    };

    const visibleRequests = wb.sheets.PENGAJUAN.filter((r) => {
      if (user.role_code === 'PEMINJAM') return r.peminjam_id === user.peminjam_id;
      return !unitScope || r.unit_pendidikan === unitScope;
    });

    const visibleLoans = wb.sheets.PEMINJAMAN.filter((l) => {
      if (user.role_code === 'PEMINJAM') return l.peminjam_id === user.peminjam_id;
      return !unitScope || l.unit_pendidikan === unitScope;
    });

    const visibleReturns = wb.sheets.PENGEMBALIAN.filter((ret) => {
      const parentLoan = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      if (!parentLoan) return false;
      if (user.role_code === 'PEMINJAM') return parentLoan.peminjam_id === user.peminjam_id;
      return !unitScope || parentLoan.unit_pendidikan === unitScope;
    });

    // SMP vs SMA breakdown
    const allLaptops = wb.sheets.LAPTOP.filter((l) => !l.is_deleted);
    const unitComparison = {
      SMP: {
        total: allLaptops.filter((l) => l.unit_kepemilikan === 'SMP').length,
        tersedia: allLaptops.filter((l) => l.unit_kepemilikan === 'SMP' && l.status === 'TERSEDIA').length,
        dipinjam: allLaptops.filter((l) => l.unit_kepemilikan === 'SMP' && (l.status === 'DIPINJAM' || l.status === 'DIPESAN')).length,
        pemeliharaan: allLaptops.filter((l) => l.unit_kepemilikan === 'SMP' && (l.status === 'PEMELIHARAAN' || l.status === 'RUSAK')).length,
      },
      SMA: {
        total: allLaptops.filter((l) => l.unit_kepemilikan === 'SMA').length,
        tersedia: allLaptops.filter((l) => l.unit_kepemilikan === 'SMA' && l.status === 'TERSEDIA').length,
        dipinjam: allLaptops.filter((l) => l.unit_kepemilikan === 'SMA' && (l.status === 'DIPINJAM' || l.status === 'DIPESAN')).length,
        pemeliharaan: allLaptops.filter((l) => l.unit_kepemilikan === 'SMA' && (l.status === 'PEMELIHARAAN' || l.status === 'RUSAK')).length,
      },
    };

    // Monthly chart (last 6 months)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const now = new Date();
    const monthlySeries = Array.from({ length: 6 }, (_, idx) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - idx), 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const loansInMonth = visibleLoans.filter((l) => l.created_at.startsWith(ym));
      return {
        bulan: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
        jumlahPeminjaman: loansInMonth.length,
        unitSmp: loansInMonth.filter((l) => l.unit_pendidikan === 'SMP').length,
        unitSma: loansInMonth.filter((l) => l.unit_pendidikan === 'SMA').length,
      };
    });

    const unreadNotifications = wb.sheets.NOTIFIKASI.filter(
      (n) => n.user_id === user.user_id && !n.sudah_dibaca
    ).length;

    const recentLogs =
      user.role_code === 'PEMINJAM'
        ? wb.sheets.LOG_AKTIVITAS.filter((l) => l.user_id === user.user_id).slice(0, 8)
        : wb.sheets.LOG_AKTIVITAS.slice(0, 10);

    sendOk(res, 'Data dashboard berhasil dimuat', {
      role: user.role_code,
      unitScope: unitScope ?? 'SEMUA',
      stats,
      counts: {
        pengajuanMenunggu: visibleRequests.filter((r) => r.status_pengajuan === 'MENUNGGU_PERSETUJUAN').length,
        pengajuanDisetujui: visibleRequests.filter((r) => r.status_pengajuan === 'DISETUJUI').length,
        totalPengajuan: visibleRequests.length,
        peminjamanAktif: visibleLoans.filter((l) => l.status_transaksi === 'AKTIF' || l.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN').length,
        perluSerahTerima: visibleLoans.filter((l) => !l.tanggal_serah_terima && l.status_transaksi === 'AKTIF').length,
        totalPengembalian: visibleReturns.length,
        perluPemeriksaan: visibleReturns.filter((r) => r.status_pengembalian === 'PERLU_PEMERIKSAAN').length,
        unreadNotifications,
      },
      unitComparison,
      monthlySeries,
      recentLogs,
      activeLoans: visibleLoans
        .filter((l) => l.status_transaksi === 'AKTIF' || l.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN')
        .slice(0, 6)
        .map((l) => ({
          ...l,
          nama_peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id)?.nama_lengkap ?? '-',
        })),
      pendingRequests: visibleRequests
        .filter((r) => r.status_pengajuan === 'MENUNGGU_PERSETUJUAN')
        .slice(0, 6)
        .map((r) => ({
          ...r,
          nama_peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id)?.nama_lengkap ?? '-',
        })),
    });
  });

  // ==================== CATALOG & INVENTORY ====================
  // ==================== CATALOG & INVENTORY (PUBLIC READ) ====================
  router.get('/catalog', (req, res) => {
    const wb = readWorkbook();
    const { search = '', unit = '', merek = '', kondisi = '', status = '', sort = 'kode' } = req.query;

    let items = wb.sheets.LAPTOP.filter((l) => !l.is_deleted && l.status !== 'NONAKTIF');
    if (unit === 'SMP' || unit === 'SMA') {
      items = items.filter((l) => l.unit_kepemilikan === unit);
    }
    if (merek) {
      items = items.filter((l) => l.merek.toLowerCase() === String(merek).toLowerCase());
    }
    if (kondisi) {
      items = items.filter((l) => l.kondisi === String(kondisi));
    }
    if (status) {
      items = items.filter((l) => l.status === String(status));
    }
    if (search) {
      const q = String(search).toLowerCase();
      items = items.filter(
        (l) =>
          l.kode_inventaris.toLowerCase().includes(q) ||
          l.merek.toLowerCase().includes(q) ||
          l.model.toLowerCase().includes(q) ||
          l.prosesor.toLowerCase().includes(q)
      );
    }

    items.sort((a, b) => {
      if (sort === 'nama') {
        return `${a.merek} ${a.model}`.localeCompare(`${b.merek} ${b.model}`);
      }
      return a.kode_inventaris.localeCompare(b.kode_inventaris);
    });

    const enriched = items.map((l) => ({
      ...l,
      nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === l.kategori_id)?.nama_kategori ?? '-',
      nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? '-',
      aksesori: safeJsonParse<string[]>(l.aksesori_json, []),
      bookable: isLaptopBookable(l),
    }));

    sendOk(res, 'Katalog laptop dimuat', {
      items: enriched,
      brands: Array.from(new Set(wb.sheets.LAPTOP.filter((l) => !l.is_deleted).map((l) => l.merek))).sort(),
    });
  });

  router.get('/laptops', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY')) {
      sendErr(res, 'Anda tidak memiliki akses ke manajemen inventaris.', 403);
      return;
    }
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const items = wb.sheets.LAPTOP.filter((l) => !unitScope || l.unit_kepemilikan === unitScope).map((l) => ({
      ...l,
      nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === l.kategori_id)?.nama_kategori ?? '-',
      nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? '-',
      aksesori: safeJsonParse<string[]>(l.aksesori_json, []),
    }));
    sendOk(res, 'Data inventaris laptop', {
      items,
      categories: wb.sheets.KATEGORI,
      locations: wb.sheets.LOKASI,
    });
  });

  router.get('/laptops/:id', (req, res) => {
    const wb = readWorkbook();
    const caller = optionalAuthUser(req, wb);
    const isStaff = caller?.role_code === 'SUPER_ADMIN' || caller?.role_code === 'PETUGAS';

    const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === req.params.id && !l.is_deleted);
    if (!laptop) {
      sendErr(res, 'Laptop tidak ditemukan.', 404);
      return;
    }
    const loanHistory = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.laptop_id === laptop.laptop_id).map((d) => {
      const parent = wb.sheets.PEMINJAMAN.find((p) => p.peminjaman_id === d.peminjaman_id);
      const peminjam = wb.sheets.PEMINJAM.find((pm) => pm.peminjam_id === parent?.peminjam_id);
      return {
        ...d,
        nomor_transaksi: parent?.nomor_transaksi ?? '-',
        nama_peminjam: isStaff ? (peminjam?.nama_lengkap ?? '-') : 'Tercatat',
        tanggal_serah_terima: parent?.tanggal_serah_terima ?? '',
        tanggal_rencana_kembali: parent?.tanggal_rencana_kembali ?? '',
        status_transaksi: parent?.status_transaksi ?? '',
      };
    });
    const maintenanceHistory = isStaff ? wb.sheets.PEMELIHARAAN.filter((m) => m.laptop_id === laptop.laptop_id) : [];
    const statusHistory = wb.sheets.RIWAYAT_STATUS.filter((r) => r.laptop_id === laptop.laptop_id).map((r) =>
      isStaff ? r : { ...r, diubah_oleh: 'Petugas' }
    );

    sendOk(res, 'Detail laptop ditemukan', {
      laptop: {
        ...laptop,
        nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === laptop.kategori_id)?.nama_kategori ?? '-',
        nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === laptop.lokasi_id)?.nama_lokasi ?? '-',
        aksesori: safeJsonParse<string[]>(laptop.aksesori_json, []),
        bookable: isLaptopBookable(laptop),
      },
      loanHistory,
      maintenanceHistory,
      statusHistory,
    });
  });

  router.post('/laptops', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const unitKepemilikan = (req.body?.unit_kepemilikan === 'SMP' ? 'SMP' : 'SMA') as UnitPendidikan;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY', unitKepemilikan)) {
      sendErr(res, 'Anda tidak memiliki hak menambah inventaris untuk unit ini.', 403);
      return;
    }

    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const kodeInventaris = String(req.body?.kode_inventaris ?? '').trim().toUpperCase();
        const merek = String(req.body?.merek ?? '').trim();
        const model = String(req.body?.model ?? '').trim();
        if (!kodeInventaris || !merek || !model) {
          return { error: 'Kode inventaris, merek, dan model wajib diisi.', status: 400 as const };
        }
        if (wb.sheets.LAPTOP.some((l) => l.kode_inventaris.toUpperCase() === kodeInventaris)) {
          return { error: `Kode inventaris '${kodeInventaris}' sudah terdaftar.`, status: 409 as const };
        }

        const fotoUrl = validateSafePhotoUrl(req.body?.foto_url);
        const now = new Date().toISOString();
        const newLaptop: LaptopRecord = {
          laptop_id: generateId('LPT'),
          kode_inventaris: kodeInventaris,
          merek,
          model,
          nomor_seri: String(req.body?.nomor_seri ?? '').trim(),
          prosesor: String(req.body?.prosesor ?? '').trim(),
          ram: String(req.body?.ram ?? '').trim(),
          penyimpanan: String(req.body?.penyimpanan ?? '').trim(),
          ukuran_layar: String(req.body?.ukuran_layar ?? '14 inci').trim(),
          sistem_operasi: String(req.body?.sistem_operasi ?? 'Windows 11').trim(),
          tahun_pembelian: Number(req.body?.tahun_pembelian ?? new Date().getFullYear()),
          kategori_id: String(req.body?.kategori_id ?? 'KAT-02'),
          lokasi_id: String(req.body?.lokasi_id ?? (unitKepemilikan === 'SMP' ? 'LOK-SMP-01' : 'LOK-SMA-01')),
          unit_kepemilikan: unitKepemilikan,
          kondisi: (req.body?.kondisi ?? 'BAIK') as LaptopCondition,
          status: (req.body?.status ?? 'TERSEDIA') as LaptopStatus,
          foto_url: fotoUrl || '/src/assets/images/laptop_hp_probook_1796651820410.jpg',
          aksesori_json: JSON.stringify(Array.isArray(req.body?.aksesori) ? req.body.aksesori : ['Charger Original']),
          catatan: String(req.body?.catatan ?? '').trim(),
          is_deleted: false,
          created_at: now,
          updated_at: now,
        };

        wb.sheets.LAPTOP.push(newLaptop);
        appendStatusHistory(wb, {
          laptop_id: newLaptop.laptop_id,
          status_lama: '-',
          status_baru: newLaptop.status,
          kondisi_lama: '-',
          kondisi_baru: newLaptop.kondisi,
          referensi_transaksi: 'REGISTRASI_AWAL',
          keterangan: 'Penambahan inventaris laptop baru',
          diubah_oleh: user.username,
        });
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_LAPTOP', 'INVENTARIS', newLaptop.laptop_id, `Menambahkan laptop ${newLaptop.kode_inventaris} (${merek} ${model}).`);
        writeWorkbook(wb);
        return { laptop: newLaptop };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Laptop berhasil ditambahkan ke inventaris.', result.laptop, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal menambah laptop.', 400);
    }
  });

  router.put('/laptops/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idx = wb.sheets.LAPTOP.findIndex((l) => l.laptop_id === req.params.id);
        if (idx === -1) return { error: 'Laptop tidak ditemukan.', status: 404 as const };
        const existing = wb.sheets.LAPTOP[idx];

        if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY', existing.unit_kepemilikan)) {
          return { error: 'Anda tidak memiliki hak mengubah inventaris unit ini.', status: 403 as const };
        }

        const nextCode = String(req.body?.kode_inventaris ?? existing.kode_inventaris).trim().toUpperCase();
        if (wb.sheets.LAPTOP.some((l) => l.laptop_id !== existing.laptop_id && l.kode_inventaris.toUpperCase() === nextCode)) {
          return { error: `Kode inventaris '${nextCode}' sudah digunakan laptop lain.`, status: 409 as const };
        }

        const fotoUrl = req.body?.foto_url !== undefined ? validateSafePhotoUrl(req.body.foto_url) : existing.foto_url;
        const nextStatus = (req.body?.status ?? existing.status) as LaptopStatus;
        const nextCondition = (req.body?.kondisi ?? existing.kondisi) as LaptopCondition;

        const updated: LaptopRecord = {
          ...existing,
          kode_inventaris: nextCode,
          merek: String(req.body?.merek ?? existing.merek).trim(),
          model: String(req.body?.model ?? existing.model).trim(),
          nomor_seri: String(req.body?.nomor_seri ?? existing.nomor_seri).trim(),
          prosesor: String(req.body?.prosesor ?? existing.prosesor).trim(),
          ram: String(req.body?.ram ?? existing.ram).trim(),
          penyimpanan: String(req.body?.penyimpanan ?? existing.penyimpanan).trim(),
          ukuran_layar: String(req.body?.ukuran_layar ?? existing.ukuran_layar).trim(),
          sistem_operasi: String(req.body?.sistem_operasi ?? existing.sistem_operasi).trim(),
          tahun_pembelian: Number(req.body?.tahun_pembelian ?? existing.tahun_pembelian),
          kategori_id: String(req.body?.kategori_id ?? existing.kategori_id),
          lokasi_id: String(req.body?.lokasi_id ?? existing.lokasi_id),
          unit_kepemilikan: (req.body?.unit_kepemilikan ?? existing.unit_kepemilikan) as UnitPendidikan,
          kondisi: nextCondition,
          status: nextStatus,
          foto_url: fotoUrl || existing.foto_url,
          aksesori_json: Array.isArray(req.body?.aksesori) ? JSON.stringify(req.body.aksesori) : existing.aksesori_json,
          catatan: String(req.body?.catatan ?? existing.catatan).trim(),
          is_deleted: req.body?.is_deleted !== undefined ? Boolean(req.body.is_deleted) : existing.is_deleted,
          updated_at: new Date().toISOString(),
        };

        wb.sheets.LAPTOP[idx] = updated;
        if (existing.status !== updated.status || existing.kondisi !== updated.kondisi) {
          appendStatusHistory(wb, {
            laptop_id: updated.laptop_id,
            status_lama: existing.status,
            status_baru: updated.status,
            kondisi_lama: existing.kondisi,
            kondisi_baru: updated.kondisi,
            referensi_transaksi: 'EDIT_INVENTARIS',
            keterangan: String(req.body?.alasan_perubahan ?? 'Pembaruan data inventaris oleh petugas'),
            diubah_oleh: user.username,
          });
        }
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'EDIT_LAPTOP', 'INVENTARIS', updated.laptop_id, `Memperbarui laptop ${updated.kode_inventaris}.`);
        writeWorkbook(wb);
        return { laptop: updated };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Data laptop berhasil diperbarui.', result.laptop);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal memperbarui laptop.', 400);
    }
  });

  router.delete('/laptops/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idx = wb.sheets.LAPTOP.findIndex((l) => l.laptop_id === req.params.id);
        if (idx === -1) return { error: 'Laptop tidak ditemukan.', status: 404 as const };
        const existing = wb.sheets.LAPTOP[idx];

        if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY', existing.unit_kepemilikan)) {
          return { error: 'Anda tidak memiliki hak menghapus inventaris unit ini.', status: 403 as const };
        }

        const integrityCheck = canDeleteLaptop({
          laptop: existing,
          requests: wb.sheets.PENGAJUAN,
          loanDetails: wb.sheets.DETAIL_PEMINJAMAN,
          returnDetails: wb.sheets.DETAIL_PENGEMBALIAN,
          maintenances: wb.sheets.PEMELIHARAAN,
        });
        if (!integrityCheck.allowed) {
          return { error: integrityCheck.reason ?? 'Laptop tidak dapat dihapus.', status: 409 as const };
        }

        wb.sheets.LAPTOP.splice(idx, 1);
        wb.sheets.RIWAYAT_STATUS = wb.sheets.RIWAYAT_STATUS.filter(
          (r) => r.laptop_id !== existing.laptop_id
        );
        for (const reqRow of wb.sheets.PENGAJUAN) {
          const picked = safeJsonParse<string[]>(reqRow.laptop_pilihan_ids_json, []);
          if (picked.includes(existing.laptop_id)) {
            reqRow.laptop_pilihan_ids_json = JSON.stringify(picked.filter((id) => id !== existing.laptop_id));
          }
        }

        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          'HAPUS_LAPTOP',
          'INVENTARIS',
          existing.laptop_id,
          `Menghapus permanen laptop ${existing.kode_inventaris} (${existing.merek} ${existing.model}) dari database spreadsheet.`
        );
        writeWorkbook(wb);
        return { deleted: existing };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(
        res,
        `Laptop ${result.deleted.kode_inventaris} berhasil dihapus dari inventaris dan database spreadsheet.`,
        result.deleted
      );
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal menghapus laptop.', 400);
    }
  });

  // Categories & Locations CRUD
  router.get('/categories', requireAuth, (_req, res) => {
    const wb = readWorkbook();
    sendOk(res, 'Daftar kategori', wb.sheets.KATEGORI);
  });

  router.post('/categories', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const nama = String(req.body?.nama_kategori ?? '').trim();
    const kode = String(req.body?.kode_kategori ?? '').trim().toUpperCase();
    if (!nama || !kode) {
      sendErr(res, 'Kode dan nama kategori wajib diisi.', 400);
      return;
    }
    const created = await withLock(() => {
      const wb = readWorkbook();
      const rec = {
        kategori_id: generateId('KAT'),
        kode_kategori: kode,
        nama_kategori: nama,
        deskripsi: String(req.body?.deskripsi ?? '').trim(),
        is_active: true,
      };
      wb.sheets.KATEGORI.push(rec);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_KATEGORI', 'KATEGORI', rec.kategori_id, `Menambahkan kategori ${nama}.`);
      writeWorkbook(wb);
      return rec;
    });
    sendOk(res, 'Kategori ditambahkan.', created, 201);
  });

  router.get('/locations', requireAuth, (_req, res) => {
    const wb = readWorkbook();
    sendOk(res, 'Daftar lokasi', wb.sheets.LOKASI);
  });

  router.post('/locations', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_INVENTORY')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const nama = String(req.body?.nama_lokasi ?? '').trim();
    const kode = String(req.body?.kode_lokasi ?? '').trim().toUpperCase();
    const unit = (req.body?.unit_pendidikan === 'SMP' ? 'SMP' : 'SMA') as UnitPendidikan;
    if (!nama || !kode) {
      sendErr(res, 'Kode dan nama lokasi wajib diisi.', 400);
      return;
    }
    const created = await withLock(() => {
      const wb = readWorkbook();
      const rec = {
        lokasi_id: generateId('LOK'),
        kode_lokasi: kode,
        nama_lokasi: nama,
        unit_pendidikan: unit,
        gedung_ruang: String(req.body?.gedung_ruang ?? '').trim(),
        penanggung_jawab: String(req.body?.penanggung_jawab ?? '').trim(),
        is_active: true,
      };
      wb.sheets.LOKASI.push(rec);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_LOKASI', 'LOKASI', rec.lokasi_id, `Menambahkan lokasi ${nama} (${unit}).`);
      writeWorkbook(wb);
      return rec;
    });
    sendOk(res, 'Lokasi ditambahkan.', created, 201);
  });

  // ==================== BORROWERS & USERS ====================
  router.get('/borrowers', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    if (user.role_code === 'PEMINJAM') {
      const own = wb.sheets.PEMINJAM.filter((p) => p.peminjam_id === user.peminjam_id);
      sendOk(res, 'Profil peminjam', own);
      return;
    }
    const unitScope = getEffectiveUnitScope(user, wb);
    const list = wb.sheets.PEMINJAM.filter((p) => !unitScope || p.unit_pendidikan === unitScope);
    sendOk(res, 'Daftar peminjam', list);
  });

  router.post('/borrowers', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const unit = (req.body?.unit_pendidikan === 'SMP' ? 'SMP' : 'SMA') as UnitPendidikan;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_BORROWERS', unit)) {
      sendErr(res, 'Akses ditolak untuk menambah peminjam unit ini.', 403);
      return;
    }
    const nama = String(req.body?.nama_lengkap ?? '').trim();
    const nomorInduk = String(req.body?.nomor_induk ?? '').trim();
    if (!nama || !nomorInduk) {
      sendErr(res, 'Nama lengkap dan nomor induk (NIP/NIS) wajib diisi.', 400);
      return;
    }

    const result = await withLock(() => {
      const wb = readWorkbook();
      if (wb.sheets.PEMINJAM.some((p) => p.nomor_induk === nomorInduk)) {
        return { error: `Nomor induk '${nomorInduk}' sudah terdaftar.`, status: 409 as const };
      }
      const created: PeminjamRecord = {
        peminjam_id: generateId('PMJ'),
        user_id: String(req.body?.user_id ?? ''),
        nomor_induk: nomorInduk,
        nama_lengkap: nama,
        unit_pendidikan: unit,
        tipe_peminjam: (req.body?.tipe_peminjam ?? 'GURU') as PeminjamRecord['tipe_peminjam'],
        kelas_jabatan: String(req.body?.kelas_jabatan ?? '').trim(),
        status_aktif: true,
        created_at: new Date().toISOString(),
      };
      wb.sheets.PEMINJAM.push(created);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_PEMINJAM', 'PEMINJAM', created.peminjam_id, `Menambahkan peminjam ${nama} (${unit}).`);
      writeWorkbook(wb);
      return { borrower: created };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Data peminjam berhasil ditambahkan.', result.borrower, 201);
  });

  router.put('/borrowers/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAM.findIndex((p) => p.peminjam_id === req.params.id);
      if (idx === -1) return { error: 'Peminjam tidak ditemukan.', status: 404 as const };
      const existing = wb.sheets.PEMINJAM[idx];
      const targetUnit = (
        req.body?.unit_pendidikan === 'SMP' || req.body?.unit_pendidikan === 'SMA'
          ? req.body.unit_pendidikan
          : existing.unit_pendidikan
      ) as UnitPendidikan;

      if (
        !checkPermission(user.role_code, user.unit_akses, 'MANAGE_BORROWERS', existing.unit_pendidikan) ||
        !checkPermission(user.role_code, user.unit_akses, 'MANAGE_BORROWERS', targetUnit)
      ) {
        return { error: 'Akses ditolak.', status: 403 as const };
      }

      const nextNomorInduk = String(req.body?.nomor_induk ?? existing.nomor_induk).trim();
      const nextNama = String(req.body?.nama_lengkap ?? existing.nama_lengkap).trim();
      if (!nextNomorInduk || !nextNama) {
        return { error: 'Nomor induk (NIP/NIS) dan nama lengkap wajib diisi.', status: 400 as const };
      }
      if (wb.sheets.PEMINJAM.some((p) => p.peminjam_id !== existing.peminjam_id && p.nomor_induk === nextNomorInduk)) {
        return { error: `Nomor induk '${nextNomorInduk}' sudah terdaftar pada peminjam lain.`, status: 409 as const };
      }

      wb.sheets.PEMINJAM[idx] = {
        ...existing,
        nomor_induk: nextNomorInduk,
        nama_lengkap: nextNama,
        unit_pendidikan: targetUnit,
        tipe_peminjam: (req.body?.tipe_peminjam ?? existing.tipe_peminjam) as PeminjamRecord['tipe_peminjam'],
        kelas_jabatan: String(req.body?.kelas_jabatan ?? existing.kelas_jabatan).trim(),
        status_aktif: req.body?.status_aktif !== undefined ? Boolean(req.body.status_aktif) : existing.status_aktif,
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'EDIT_PEMINJAM', 'PEMINJAM', existing.peminjam_id, `Memperbarui peminjam ${wb.sheets.PEMINJAM[idx].nama_lengkap}.`);
      writeWorkbook(wb);
      return { borrower: wb.sheets.PEMINJAM[idx] };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Data peminjam diperbarui.', result.borrower);
  });

  router.delete('/borrowers/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAM.findIndex((p) => p.peminjam_id === req.params.id);
      if (idx === -1) return { error: 'Peminjam tidak ditemukan.', status: 404 as const };
      const existing = wb.sheets.PEMINJAM[idx];
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_BORROWERS', existing.unit_pendidikan)) {
        return { error: 'Akses ditolak untuk menghapus peminjam unit ini.', status: 403 as const };
      }

      const integrityCheck = canDeleteBorrower(
        existing.peminjam_id,
        wb.sheets.PENGAJUAN,
        wb.sheets.PEMINJAMAN
      );
      if (!integrityCheck.allowed) {
        return { error: integrityCheck.reason ?? 'Peminjam tidak dapat dihapus.', status: 409 as const };
      }

      wb.sheets.PEMINJAM.splice(idx, 1);
      appendLog(
        wb,
        { user_id: user.user_id, username: user.username, role: user.role_code },
        'HAPUS_PEMINJAM',
        'PEMINJAM',
        existing.peminjam_id,
        `Menghapus peminjam ${existing.nama_lengkap} (${existing.nomor_induk}).`
      );
      writeWorkbook(wb);
      return { deleted: existing };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Data peminjam berhasil dihapus.', result.deleted);
  });

  router.get('/users', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_USERS')) {
      sendErr(res, 'Hanya Super Admin yang dapat mengelola akun pengguna.', 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(res, 'Daftar pengguna sistem', {
      users: wb.sheets.USERS.map((u) => toSafeUser(u, wb)),
      roles: wb.sheets.ROLES,
    });
  });

  router.post('/users', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_USERS')) {
      sendErr(res, 'Hanya Super Admin yang dapat menambah akun pengguna.', 403);
      return;
    }
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const namaLengkap = String(req.body?.nama_lengkap ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const roleId = String(req.body?.role_id ?? 'ROL-PEMINJAM');
    const unitAkses = (req.body?.unit_akses ?? 'SMA') as UnitAkses;

    if (!username || !namaLengkap || password.length < 6) {
      sendErr(res, 'Username, nama lengkap, dan password minimal 6 karakter wajib diisi.', 400);
      return;
    }

    const result = await withLock(() => {
      const wb = readWorkbook();
      if (wb.sheets.USERS.some((u) => u.username.toLowerCase() === username || (email && u.email.toLowerCase() === email))) {
        return { error: 'Username atau email sudah digunakan.', status: 409 as const };
      }
      if (!wb.sheets.ROLES.some((r) => r.role_id === roleId)) {
        return { error: 'Role tidak valid.', status: 400 as const };
      }
      const now = new Date().toISOString();
      const userId = generateId('USR');
      wb.sheets.USERS.push({
        user_id: userId,
        username,
        nama_lengkap: namaLengkap,
        email: email || `${username}@albashiroh.sch.id`,
        password_hash: hashPassword(password),
        role_id: roleId,
        unit_akses: unitAkses,
        status_aktif: true,
        failed_attempts: 0,
        locked_until: '',
        last_login: '',
        created_at: now,
        updated_at: now,
      });

      // Automatically link or create PEMINJAM profile if role is PEMINJAM
      if (roleId === 'ROL-PEMINJAM') {
        wb.sheets.PEMINJAM.push({
          peminjam_id: generateId('PMJ'),
          user_id: userId,
          nomor_induk: String(req.body?.nomor_induk ?? generateId('NI')).trim(),
          nama_lengkap: namaLengkap,
          unit_pendidikan: unitAkses === 'SMP' ? 'SMP' : 'SMA',
          tipe_peminjam: (req.body?.tipe_peminjam ?? 'GURU') as PeminjamRecord['tipe_peminjam'],
          kelas_jabatan: String(req.body?.kelas_jabatan ?? 'Guru / Staf').trim(),
          status_aktif: true,
          created_at: now,
        });
      }

      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_USER', 'USERS', userId, `Menambahkan akun ${username} (${roleId}).`);
      writeWorkbook(wb);
      return { created: toSafeUser(wb.sheets.USERS.find((u) => u.user_id === userId)!, wb) };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Akun pengguna berhasil dibuat.', result.created, 201);
  });

  router.put('/users/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_USERS')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.USERS.findIndex((u) => u.user_id === req.params.id);
      if (idx === -1) return { error: 'Pengguna tidak ditemukan.', status: 404 as const };
      const existing = wb.sheets.USERS[idx];
      if (existing.user_id === user.user_id && req.body?.status_aktif === false) {
        return { error: 'Anda tidak dapat menonaktifkan akun sendiri.', status: 400 as const };
      }

      wb.sheets.USERS[idx] = {
        ...existing,
        nama_lengkap: String(req.body?.nama_lengkap ?? existing.nama_lengkap).trim(),
        role_id: String(req.body?.role_id ?? existing.role_id),
        unit_akses: (req.body?.unit_akses ?? existing.unit_akses) as UnitAkses,
        status_aktif: req.body?.status_aktif !== undefined ? Boolean(req.body.status_aktif) : existing.status_aktif,
        password_hash: req.body?.new_password && String(req.body.new_password).length >= 6
          ? hashPassword(String(req.body.new_password))
          : existing.password_hash,
        updated_at: new Date().toISOString(),
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'EDIT_USER', 'USERS', existing.user_id, `Memperbarui akun ${existing.username}.`);
      writeWorkbook(wb);
      return { updated: toSafeUser(wb.sheets.USERS[idx], wb) };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Data pengguna diperbarui.', result.updated);
  });

  // ==================== BORROWING REQUESTS ====================
  router.get('/requests', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);

    let requests = wb.sheets.PENGAJUAN;
    if (user.role_code === 'PEMINJAM') {
      requests = requests.filter((r) => r.peminjam_id === user.peminjam_id);
    } else if (unitScope) {
      requests = requests.filter((r) => r.unit_pendidikan === unitScope);
    }

    const enriched = requests.map((r) => {
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id);
      const preferredIds = safeJsonParse<string[]>(r.laptop_pilihan_ids_json, []);
      const preferredLaptops = preferredIds
        .map((id) => wb.sheets.LAPTOP.find((l) => l.laptop_id === id))
        .filter(Boolean)
        .map((l) => ({ laptop_id: l!.laptop_id, kode_inventaris: l!.kode_inventaris, merek: l!.merek, model: l!.model }));
      return {
        ...r,
        nama_peminjam: borrower?.nama_lengkap ?? '-',
        tipe_peminjam: borrower?.tipe_peminjam ?? '-',
        preferred_laptops: preferredLaptops,
      };
    });

    sendOk(res, 'Daftar pengajuan peminjaman', enriched);
  });

  router.post('/requests', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idempotencyKey = String(req.body?.idempotency_key ?? '').trim();
        if (idempotencyKey) {
          const dup = wb.sheets.PENGAJUAN.find((r) => r.idempotency_key === idempotencyKey);
          if (dup) {
            return { request: dup, deduplicated: true };
          }
        }

        let peminjamId = String(req.body?.peminjam_id ?? '').trim();
        if (user.role_code === 'PEMINJAM') {
          if (!user.peminjam_id) {
            // Auto-create borrower profile linked to this user if missing
            const newBorrower: PeminjamRecord = {
              peminjam_id: generateId('PMJ'),
              user_id: user.user_id,
              nomor_induk: generateId('NI'),
              nama_lengkap: user.nama_lengkap,
              unit_pendidikan: user.unit_akses === 'SMP' ? 'SMP' : 'SMA',
              tipe_peminjam: 'GURU',
              kelas_jabatan: String(req.body?.kelas_jabatan ?? 'Guru / Staf').trim(),
              status_aktif: true,
              created_at: new Date().toISOString(),
            };
            wb.sheets.PEMINJAM.push(newBorrower);
            peminjamId = newBorrower.peminjam_id;
          } else {
            peminjamId = user.peminjam_id;
          }
        }

        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === peminjamId);
        const maxPerRequest = Number(
          wb.sheets.PENGATURAN.find((p) => p.kunci === 'MAX_LAPTOP_PER_PENGAJUAN')?.nilai ?? 10
        );
        const preferredIds: string[] = Array.isArray(req.body?.laptop_pilihan_ids)
          ? req.body.laptop_pilihan_ids.map(String)
          : [];
        const jumlahLaptop = Number(req.body?.jumlah_laptop ?? 1);
        const tanggalPeminjaman = String(req.body?.tanggal_peminjaman ?? '').trim();
        const mulaiDariJam = String(req.body?.mulai_dari_jam ?? '').trim();
        const sampaiJam = String(req.body?.sampai_jam ?? '').trim();
        const mataPelajaran = String(req.body?.mata_pelajaran ?? '').trim();
        const keperluan = String(req.body?.keperluan ?? '').trim();

        if (!mataPelajaran || !keperluan) {
          return { error: 'Mata pelajaran dan keperluan wajib diisi.', status: 400 as const };
        }

        const validation = validateBorrowingRequest({
          borrower,
          tanggalPeminjaman,
          mulaiDariJam,
          sampaiJam,
          jumlahLaptop,
          maxLaptopPerRequest: maxPerRequest,
          preferredLaptopIds: preferredIds,
          laptops: wb.sheets.LAPTOP,
          loans: wb.sheets.PEMINJAMAN,
          loanDetails: wb.sheets.DETAIL_PEMINJAMAN,
          requests: wb.sheets.PENGAJUAN,
        });

        if (!validation.valid) {
          return { error: validation.error ?? 'Pengajuan tidak valid.', status: 400 as const };
        }

        const now = new Date().toISOString();
        const pengajuanId = generateId('PGJ');
        const seq = String(wb.sheets.PENGAJUAN.length + 1).padStart(4, '0');
        const created: PengajuanRecord = {
          pengajuan_id: pengajuanId,
          nomor_pengajuan: `REQ-${now.slice(0, 7).replace('-', '')}-${seq}`,
          peminjam_id: borrower!.peminjam_id,
          unit_pendidikan: (req.body?.unit_pendidikan === 'SMP' || req.body?.unit_pendidikan === 'SMA'
            ? req.body.unit_pendidikan
            : borrower!.unit_pendidikan) as UnitPendidikan,
          kelas_jabatan: String(req.body?.kelas_jabatan ?? borrower!.kelas_jabatan).trim(),
          mata_pelajaran: mataPelajaran,
          keperluan,
          tanggal_peminjaman: tanggalPeminjaman,
          mulai_dari_jam: mulaiDariJam,
          sampai_jam: sampaiJam,
          jumlah_laptop: jumlahLaptop,
          laptop_pilihan_ids_json: JSON.stringify(preferredIds),
          keterangan: String(req.body?.keterangan ?? '').trim(),
          status_pengajuan: 'MENUNGGU_PERSETUJUAN',
          diproses_oleh: '',
          waktu_proses: '',
          catatan_persetujuan: '',
          idempotency_key: idempotencyKey || generateId('IDEMP'),
          created_at: now,
          updated_at: now,
        };

        wb.sheets.PENGAJUAN.unshift(created);
        if (borrower?.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: 'Pengajuan Peminjaman Terkirim',
            pesan: `Pengajuan ${created.nomor_pengajuan} (${created.jumlah_laptop} unit) menunggu persetujuan petugas.`,
            tipe: 'INFO',
            referensi_id: created.pengajuan_id,
          });
        }
        // Notify relevant staff
        for (const staff of wb.sheets.USERS) {
          if ((staff.role_id === 'ROL-ADMIN' || staff.role_id === 'ROL-PETUGAS') && (staff.unit_akses === 'SEMUA' || staff.unit_akses === created.unit_pendidikan)) {
            createNotificationRecord(wb, {
              user_id: staff.user_id,
              judul: 'Pengajuan Baru Masuk',
              pesan: `${borrower!.nama_lengkap} (${created.unit_pendidikan}) mengajukan ${created.jumlah_laptop} laptop untuk ${created.keperluan} (${created.mata_pelajaran}).`,
              tipe: 'INFO',
              referensi_id: created.pengajuan_id,
            });
          }
        }
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'AJUKAN_PEMINJAMAN', 'PENGAJUAN', created.pengajuan_id, `Pengajuan ${created.nomor_pengajuan} sejumlah ${created.jumlah_laptop} unit.`);
        writeWorkbook(wb);
        return { request: created, deduplicated: false };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan.', result.request, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal mengirim pengajuan.', 500);
    }
  });

  // ==================== PUBLIC BORROWER LOOKUP & REQUESTS ====================
  router.get('/public/borrowers/search', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const wb = readWorkbook();
    const items = searchPublicBorrowers(wb.sheets.PEMINJAM, q, 15);
    sendOk(res, 'Hasil pencarian peminjam', {
      items,
      requiresMinChars: q.length > 0 && q.length < 3 && items.length === 0,
    });
  });

  router.post('/public/requests', async (req, res) => {
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idempotencyKey = String(req.body?.idempotency_key ?? '').trim();
        if (idempotencyKey) {
          const dup = wb.sheets.PENGAJUAN.find((r) => r.idempotency_key === idempotencyKey);
          if (dup) {
            const dupBorrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === dup.peminjam_id);
            return {
              summary: {
                pengajuan_id: dup.pengajuan_id,
                nomor_pengajuan: dup.nomor_pengajuan,
                nama_peminjam: dupBorrower?.nama_lengkap ?? '-',
                nomor_induk: dupBorrower?.nomor_induk ?? '-',
                unit_pendidikan: dup.unit_pendidikan,
                kelas_jabatan: dup.kelas_jabatan,
                mata_pelajaran: dup.mata_pelajaran,
                keperluan: dup.keperluan,
                tanggal_peminjaman: dup.tanggal_peminjaman,
                mulai_dari_jam: dup.mulai_dari_jam,
                sampai_jam: dup.sampai_jam,
                jumlah_laptop: dup.jumlah_laptop,
                status_pengajuan: dup.status_pengajuan,
              },
            };
          }
        }

        const peminjamId = String(req.body?.peminjam_id ?? '').trim();
        const nomorIndukInput = String(req.body?.nomor_induk ?? '').trim();
        if (!peminjamId) {
          return { error: 'Silakan cari dan pilih data peminjam berdasarkan NISN/NIP atau minimal 3 karakter nama.', status: 400 as const };
        }

        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === peminjamId);
        if (!borrower) {
          return { error: 'Data peminjam tidak ditemukan. Pastikan NISN/NIP atau nama sudah terdaftar.', status: 404 as const };
        }
        if (nomorIndukInput && borrower.nomor_induk.toLowerCase() !== nomorIndukInput.toLowerCase()) {
          return { error: 'NISN/NIP tidak cocok dengan data peminjam terpilih.', status: 400 as const };
        }

        const maxPerRequest = Number(
          wb.sheets.PENGATURAN.find((p) => p.kunci === 'MAX_LAPTOP_PER_PENGAJUAN')?.nilai ?? 10
        );
        const preferredIds: string[] = Array.isArray(req.body?.laptop_pilihan_ids)
          ? req.body.laptop_pilihan_ids.map(String)
          : [];
        const jumlahLaptop = Number(req.body?.jumlah_laptop ?? 1);
        const tanggalPeminjaman = String(req.body?.tanggal_peminjaman ?? '').trim();
        const mulaiDariJam = String(req.body?.mulai_dari_jam ?? '').trim();
        const sampaiJam = String(req.body?.sampai_jam ?? '').trim();
        const mataPelajaran = String(req.body?.mata_pelajaran ?? '').trim();
        const keperluan = String(req.body?.keperluan ?? '').trim();

        if (!mataPelajaran || !keperluan) {
          return { error: 'Mata pelajaran dan keperluan wajib diisi.', status: 400 as const };
        }

        const validation = validateBorrowingRequest({
          borrower,
          tanggalPeminjaman,
          mulaiDariJam,
          sampaiJam,
          jumlahLaptop,
          maxLaptopPerRequest: maxPerRequest,
          preferredLaptopIds: preferredIds,
          laptops: wb.sheets.LAPTOP,
          loans: wb.sheets.PEMINJAMAN,
          loanDetails: wb.sheets.DETAIL_PEMINJAMAN,
          requests: wb.sheets.PENGAJUAN,
        });

        if (!validation.valid) {
          return { error: validation.error ?? 'Pengajuan tidak valid.', status: 400 as const };
        }

        const now = new Date().toISOString();
        const pengajuanId = generateId('PGJ');
        const seq = String(wb.sheets.PENGAJUAN.length + 1).padStart(4, '0');
        const created: PengajuanRecord = {
          pengajuan_id: pengajuanId,
          nomor_pengajuan: `REQ-${now.slice(0, 7).replace('-', '')}-${seq}`,
          peminjam_id: borrower.peminjam_id,
          unit_pendidikan: (req.body?.unit_pendidikan === 'SMP' || req.body?.unit_pendidikan === 'SMA'
            ? req.body.unit_pendidikan
            : borrower.unit_pendidikan) as UnitPendidikan,
          kelas_jabatan: String(req.body?.kelas_jabatan ?? borrower.kelas_jabatan).trim() || borrower.kelas_jabatan,
          mata_pelajaran: mataPelajaran,
          keperluan,
          tanggal_peminjaman: tanggalPeminjaman,
          mulai_dari_jam: mulaiDariJam,
          sampai_jam: sampaiJam,
          jumlah_laptop: jumlahLaptop,
          laptop_pilihan_ids_json: JSON.stringify(preferredIds),
          keterangan: String(req.body?.keterangan ?? '').trim(),
          status_pengajuan: 'MENUNGGU_PERSETUJUAN',
          diproses_oleh: '',
          waktu_proses: '',
          catatan_persetujuan: '',
          idempotency_key: idempotencyKey || generateId('IDEMP'),
          created_at: now,
          updated_at: now,
        };

        wb.sheets.PENGAJUAN.unshift(created);
        if (borrower.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: 'Pengajuan Peminjaman Terkirim',
            pesan: `Pengajuan ${created.nomor_pengajuan} (${created.jumlah_laptop} unit) menunggu persetujuan petugas.`,
            tipe: 'INFO',
            referensi_id: created.pengajuan_id,
          });
        }
        for (const staff of wb.sheets.USERS) {
          if ((staff.role_id === 'ROL-ADMIN' || staff.role_id === 'ROL-PETUGAS') && (staff.unit_akses === 'SEMUA' || staff.unit_akses === created.unit_pendidikan)) {
            createNotificationRecord(wb, {
              user_id: staff.user_id,
              judul: 'Pengajuan Publik Baru Masuk',
              pesan: `${borrower.nama_lengkap} (${created.unit_pendidikan}) mengajukan ${created.jumlah_laptop} laptop untuk ${created.keperluan} (${created.mata_pelajaran}).`,
              tipe: 'INFO',
              referensi_id: created.pengajuan_id,
            });
          }
        }
        appendLog(
          wb,
          { user_id: borrower.peminjam_id, username: `PUBLIK:${borrower.nomor_induk}`, role: 'PUBLIK' },
          'AJUKAN_PEMINJAMAN_PUBLIK',
          'PENGAJUAN',
          created.pengajuan_id,
          `Pengajuan publik ${created.nomor_pengajuan} oleh ${borrower.nama_lengkap} sejumlah ${created.jumlah_laptop} unit.`
        );
        writeWorkbook(wb);

        const preferredLaptops = preferredIds
          .map((id) => wb.sheets.LAPTOP.find((l) => l.laptop_id === id))
          .filter(Boolean)
          .map((l) => ({ kode_inventaris: l!.kode_inventaris, merek: l!.merek, model: l!.model }));

        return {
          summary: {
            pengajuan_id: created.pengajuan_id,
            nomor_pengajuan: created.nomor_pengajuan,
            nama_peminjam: borrower.nama_lengkap,
            nomor_induk: borrower.nomor_induk,
            unit_pendidikan: created.unit_pendidikan,
            kelas_jabatan: created.kelas_jabatan,
            mata_pelajaran: created.mata_pelajaran,
            keperluan: created.keperluan,
            tanggal_peminjaman: created.tanggal_peminjaman,
            mulai_dari_jam: created.mulai_dari_jam,
            sampai_jam: created.sampai_jam,
            jumlah_laptop: created.jumlah_laptop,
            status_pengajuan: created.status_pengajuan,
            preferred_laptops: preferredLaptops,
          },
        };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan petugas.', result.summary, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal mengirim pengajuan.', 500);
    }
  });

  router.get('/public/requests/status', (req, res) => {
    const nomor = String(req.query.nomor ?? '').trim().toUpperCase();
    const nomorInduk = String(req.query.nomor_induk ?? '').trim().toLowerCase();
    if (!nomor || !nomorInduk) {
      sendErr(res, 'Masukkan nomor pengajuan dan NISN/NIP peminjam.', 400);
      return;
    }
    const wb = readWorkbook();
    const found = wb.sheets.PENGAJUAN.find((r) => r.nomor_pengajuan.toUpperCase() === nomor);
    if (!found) {
      sendErr(res, 'Pengajuan tidak ditemukan atau NISN/NIP tidak sesuai.', 404);
      return;
    }
    const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === found.peminjam_id);
    if (!borrower || borrower.nomor_induk.toLowerCase() !== nomorInduk) {
      sendErr(res, 'Pengajuan tidak ditemukan atau NISN/NIP tidak sesuai.', 404);
      return;
    }
    sendOk(res, 'Status pengajuan ditemukan', {
      nomor_pengajuan: found.nomor_pengajuan,
      nama_peminjam: borrower.nama_lengkap,
      unit_pendidikan: found.unit_pendidikan,
      kelas_jabatan: found.kelas_jabatan,
      mata_pelajaran: found.mata_pelajaran,
      keperluan: found.keperluan,
      tanggal_peminjaman: found.tanggal_peminjaman,
      mulai_dari_jam: found.mulai_dari_jam,
      sampai_jam: found.sampai_jam,
      jumlah_laptop: found.jumlah_laptop,
      status_pengajuan: found.status_pengajuan,
      catatan_persetujuan: found.catatan_persetujuan,
    });
  });

  router.post('/requests/:id/cancel', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
      if (idx === -1) return { error: 'Pengajuan tidak ditemukan.', status: 404 as const };
      const existing = wb.sheets.PENGAJUAN[idx];
      if (!canCancelRequest(existing, user)) {
        return { error: 'Anda tidak dapat membatalkan pengajuan ini atau status sudah diproses.', status: 403 as const };
      }
      const now = new Date().toISOString();
      wb.sheets.PENGAJUAN[idx] = {
        ...existing,
        status_pengajuan: 'DIBATALKAN',
        diproses_oleh: user.user_id,
        waktu_proses: now,
        catatan_persetujuan: 'Dibatalkan oleh pemohon/admin.',
        updated_at: now,
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'BATAL_PENGAJUAN', 'PENGAJUAN', existing.pengajuan_id, `Pengajuan ${existing.nomor_pengajuan} dibatalkan.`);
      writeWorkbook(wb);
      return { request: wb.sheets.PENGAJUAN[idx] };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Pengajuan berhasil dibatalkan.', result.request);
  });

  // ==================== APPROVAL & LOAN CREATION (ATOMIC LOCKED TRANSACTION) ====================
  router.post('/requests/:id/approve', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const reqIdx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
        if (reqIdx === -1) return { error: 'Pengajuan tidak ditemukan.', status: 404 as const };
        const pengajuan = wb.sheets.PENGAJUAN[reqIdx];

        if (!checkPermission(user.role_code, user.unit_akses, 'APPROVE_REQUESTS', pengajuan.unit_pendidikan)) {
          return { error: 'Anda tidak memiliki hak menyetujui pengajuan untuk unit ini.', status: 403 as const };
        }
        if (pengajuan.status_pengajuan !== 'MENUNGGU_PERSETUJUAN') {
          return { error: `Pengajuan sudah berstatus ${pengajuan.status_pengajuan} dan tidak boleh disetujui dua kali.`, status: 409 as const };
        }

        const idempotencyKey = String(req.body?.idempotency_key ?? '').trim();
        if (idempotencyKey && wb.sheets.PEMINJAMAN.some((l) => l.idempotency_key === idempotencyKey)) {
          return { error: 'Transaksi persetujuan ini sudah diproses sebelumnya.', status: 409 as const };
        }

        const allocatedIds: string[] = Array.isArray(req.body?.laptop_ids)
          ? Array.from(new Set(req.body.laptop_ids.map(String)))
          : [];

        if (allocatedIds.length !== pengajuan.jumlah_laptop) {
          return {
            error: `Harap pilih tepat ${pengajuan.jumlah_laptop} unit laptop yang akan dialokasikan.`,
            status: 400 as const,
          };
        }

        // Re-verify availability and conflicts under LockService before ANY write
        const laptopsToAllocate: LaptopRecord[] = [];
        for (const laptopId of allocatedIds) {
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === laptopId);
          if (!laptop || !isLaptopBookable(laptop)) {
            return {
              error: `Laptop ${laptop?.kode_inventaris ?? laptopId} sudah tidak tersedia untuk dialokasikan.`,
              status: 409 as const,
            };
          }
          if (
            hasLaptopScheduleConflict(
              laptopId,
              `${pengajuan.tanggal_peminjaman}T${pengajuan.mulai_dari_jam}:00+07:00`,
              `${pengajuan.tanggal_peminjaman}T${pengajuan.sampai_jam}:00+07:00`,
              wb.sheets.PEMINJAMAN,
              wb.sheets.DETAIL_PEMINJAMAN,
              undefined,
              wb.sheets.PENGAJUAN
            )
          ) {
            return {
              error: `Laptop ${laptop.kode_inventaris} memiliki benturan jadwal dengan transaksi aktif lain.`,
              status: 409 as const,
            };
          }
          laptopsToAllocate.push(laptop);
        }

        const now = new Date().toISOString();
        const catatanPersetujuan = String(req.body?.catatan_persetujuan ?? 'Disetujui dan unit telah dialokasikan.').trim();
        const namaGuruMapel = String(req.body?.nama_guru_mapel ?? '').trim();

        // Update request
        wb.sheets.PENGAJUAN[reqIdx] = {
          ...pengajuan,
          status_pengajuan: 'DISETUJUI',
          diproses_oleh: user.user_id,
          waktu_proses: now,
          catatan_persetujuan: catatanPersetujuan,
          updated_at: now,
        };

        // Create PEMINJAMAN header
        const peminjamanId = generateId('PJM');
        const seq = String(wb.sheets.PEMINJAMAN.length + 1).padStart(4, '0');
        const nomorTransaksi = `TRX-${now.slice(0, 7).replace('-', '')}-${seq}`;
        const loanRecord: PeminjamanRecord = {
          peminjaman_id: peminjamanId,
          nomor_transaksi: nomorTransaksi,
          pengajuan_id: pengajuan.pengajuan_id,
          peminjam_id: pengajuan.peminjam_id,
          unit_pendidikan: pengajuan.unit_pendidikan,
          tanggal_serah_terima: '', // Filled at physical handover
          tanggal_rencana_kembali: `${pengajuan.tanggal_peminjaman}T${pengajuan.sampai_jam}:00+07:00`,
          petugas_serah_id: user.user_id,
          nama_guru_mapel: namaGuruMapel,
          kelengkapan_serah_json: JSON.stringify(['Charger', 'Tas Laptop']),
          catatan_serah: '',
          status_transaksi: 'AKTIF',
          idempotency_key: idempotencyKey || generateId('IDEMP'),
          created_at: now,
          updated_at: now,
        };
        wb.sheets.PEMINJAMAN.unshift(loanRecord);

        // Create DETAIL_PEMINJAMAN and update LAPTOP status -> DIPESAN (awaiting handover)
        for (const laptop of laptopsToAllocate) {
          const detail: DetailPeminjamanRecord = {
            detail_peminjaman_id: generateId('DPM'),
            peminjaman_id: peminjamanId,
            laptop_id: laptop.laptop_id,
            kode_inventaris: laptop.kode_inventaris,
            kondisi_saat_dipinjam: laptop.kondisi,
            kelengkapan_json: laptop.aksesori_json,
            status_item: 'DIPESAN',
            created_at: now,
          };
          wb.sheets.DETAIL_PEMINJAMAN.push(detail);

          const prevStatus = laptop.status;
          laptop.status = 'DIPESAN';
          laptop.updated_at = now;

          appendStatusHistory(wb, {
            laptop_id: laptop.laptop_id,
            status_lama: prevStatus,
            status_baru: 'DIPESAN',
            kondisi_lama: laptop.kondisi,
            kondisi_baru: laptop.kondisi,
            referensi_transaksi: nomorTransaksi,
            keterangan: `Dialokasikan untuk pengajuan ${pengajuan.nomor_pengajuan}`,
            diubah_oleh: user.username,
          });
        }

        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === pengajuan.peminjam_id);
        if (borrower?.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: 'Pengajuan Disetujui — Siap Diambil',
            pesan: `Pengajuan ${pengajuan.nomor_pengajuan} disetujui (${nomorTransaksi}). Silakan ambil ${laptopsToAllocate.length} laptop di ruang petugas.`,
            tipe: 'SUKSES',
            referensi_id: peminjamanId,
          });
        }

        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          'SETUJUI_PENGAJUAN',
          'PERSETUJUAN',
          pengajuan.pengajuan_id,
          `Menyetujui ${pengajuan.nomor_pengajuan} -> ${nomorTransaksi} (${laptopsToAllocate.map((l) => l.kode_inventaris).join(', ')}).`
        );
        writeWorkbook(wb);
        return { loan: loanRecord, allocated: laptopsToAllocate.map((l) => l.kode_inventaris) };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Pengajuan disetujui dan transaksi peminjaman berhasil dibuat.', result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal menyetujui pengajuan.', 500);
    }
  });

  router.post('/requests/:id/reject', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
      if (idx === -1) return { error: 'Pengajuan tidak ditemukan.', status: 404 as const };
      const pengajuan = wb.sheets.PENGAJUAN[idx];

      if (!checkPermission(user.role_code, user.unit_akses, 'APPROVE_REQUESTS', pengajuan.unit_pendidikan)) {
        return { error: 'Akses ditolak.', status: 403 as const };
      }
      if (pengajuan.status_pengajuan !== 'MENUNGGU_PERSETUJUAN') {
        return { error: 'Pengajuan sudah diproses sebelumnya.', status: 409 as const };
      }
      const catatan = String(req.body?.catatan_persetujuan ?? '').trim();
      if (!catatan) {
        return { error: 'Catatan alasan penolakan wajib diisi.', status: 400 as const };
      }

      const now = new Date().toISOString();
      wb.sheets.PENGAJUAN[idx] = {
        ...pengajuan,
        status_pengajuan: 'DITOLAK',
        diproses_oleh: user.user_id,
        waktu_proses: now,
        catatan_persetujuan: catatan,
        updated_at: now,
      };

      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === pengajuan.peminjam_id);
      if (borrower?.user_id) {
        createNotificationRecord(wb, {
          user_id: borrower.user_id,
          judul: 'Pengajuan Ditolak',
          pesan: `Pengajuan ${pengajuan.nomor_pengajuan} ditolak: ${catatan}`,
          tipe: 'DITOLAK',
          referensi_id: pengajuan.pengajuan_id,
        });
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TOLAK_PENGAJUAN', 'PERSETUJUAN', pengajuan.pengajuan_id, `Menolak ${pengajuan.nomor_pengajuan}: ${catatan}`);
      writeWorkbook(wb);
      return { request: wb.sheets.PENGAJUAN[idx] };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Pengajuan ditolak.', result.request);
  });

  // ==================== LOANS & HANDOVER ====================
  router.get('/loans', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);

    let loans = wb.sheets.PEMINJAMAN;
    if (user.role_code === 'PEMINJAM') {
      loans = loans.filter((l) => l.peminjam_id === user.peminjam_id);
    } else if (unitScope) {
      loans = loans.filter((l) => l.unit_pendidikan === unitScope);
    }

    const instName = wb.sheets.PENGATURAN.find((p) => p.kunci === 'NAMA_INSTITUSI')?.nilai ?? 'SMA & SMP IT ALBASHIROH TUREN';

    const enriched = loans.map((l) => {
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id);
      const reqRecord = wb.sheets.PENGAJUAN.find((r) => r.pengajuan_id === l.pengajuan_id);
      const staff = wb.sheets.USERS.find((u) => u.user_id === l.petugas_serah_id);
      const items = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === l.peminjaman_id).map((d) => {
        const laptop = wb.sheets.LAPTOP.find((lp) => lp.laptop_id === d.laptop_id);
        return {
          ...d,
          merek: laptop?.merek ?? '-',
          model: laptop?.model ?? '-',
          prosesor: laptop?.prosesor ?? '-',
          ram: laptop?.ram ?? '-',
          kelengkapan: safeJsonParse<string[]>(d.kelengkapan_json, []),
        };
      });

      return {
        ...l,
        nama_institusi: instName,
        nama_peminjam: borrower?.nama_lengkap ?? '-',
        kelas_jabatan: reqRecord?.kelas_jabatan ?? borrower?.kelas_jabatan ?? '-',
        mata_pelajaran: reqRecord?.mata_pelajaran ?? '-',
        keperluan: reqRecord?.keperluan ?? '-',
        tanggal_peminjaman: reqRecord?.tanggal_peminjaman ?? (l.tanggal_rencana_kembali ? l.tanggal_rencana_kembali.slice(0, 10) : ''),
        mulai_dari_jam: reqRecord?.mulai_dari_jam ?? '-',
        sampai_jam: reqRecord?.sampai_jam ?? '-',
        nama_petugas: staff?.nama_lengkap ?? '-',
        kelengkapan_serah: safeJsonParse<string[]>(l.kelengkapan_serah_json, []),
        items,
      };
    });

    sendOk(res, 'Daftar transaksi peminjaman', enriched);
  });

  router.post('/loans/:id/handover', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAMAN.findIndex((l) => l.peminjaman_id === req.params.id);
      if (idx === -1) return { error: 'Transaksi peminjaman tidak ditemukan.', status: 404 as const };
      const loan = wb.sheets.PEMINJAMAN[idx];

      if (!checkPermission(user.role_code, user.unit_akses, 'HANDOVER_LOAN', loan.unit_pendidikan)) {
        return { error: 'Akses ditolak untuk serah terima unit ini.', status: 403 as const };
      }
      if (loan.status_transaksi !== 'AKTIF') {
        return { error: 'Serah terima hanya dapat dilakukan pada transaksi berstatus AKTIF.', status: 409 as const };
      }

      const now = new Date().toISOString();
      const tanggalSerah = String(req.body?.tanggal_serah_terima ?? now.slice(0, 10));
      const kelengkapan = Array.isArray(req.body?.kelengkapan_serah) ? req.body.kelengkapan_serah : ['Charger', 'Tas Laptop'];
      const namaGuruMapel = String(req.body?.nama_guru_mapel ?? loan.nama_guru_mapel ?? '').trim();
      const catatanSerah = String(req.body?.catatan_serah ?? '').trim();

      wb.sheets.PEMINJAMAN[idx] = {
        ...loan,
        tanggal_serah_terima: tanggalSerah,
        petugas_serah_id: user.user_id,
        nama_guru_mapel: namaGuruMapel,
        kelengkapan_serah_json: JSON.stringify(kelengkapan),
        catatan_serah: catatanSerah,
        updated_at: now,
      };

      const details = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === loan.peminjaman_id);
      for (const detail of details) {
        if (detail.status_item === 'DIPESAN') {
          detail.status_item = 'DIPINJAM';
          detail.kelengkapan_json = JSON.stringify(kelengkapan);
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === detail.laptop_id);
          if (laptop) {
            const oldStatus = laptop.status;
            laptop.status = 'DIPINJAM';
            laptop.updated_at = now;
            appendStatusHistory(wb, {
              laptop_id: laptop.laptop_id,
              status_lama: oldStatus,
              status_baru: 'DIPINJAM',
              kondisi_lama: laptop.kondisi,
              kondisi_baru: laptop.kondisi,
              referensi_transaksi: loan.nomor_transaksi,
              keterangan: 'Serah terima fisik laptop kepada peminjam',
              diubah_oleh: user.username,
            });
          }
        }
      }

      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'SERAH_TERIMA', 'PEMINJAMAN', loan.peminjaman_id, `Serah terima transaksi ${loan.nomor_transaksi}.`);
      writeWorkbook(wb);
      return { loan: wb.sheets.PEMINJAMAN[idx] };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Serah terima laptop berhasil dicatat.', result.loan);
  });

  // ==================== RETURNS & INSPECTION ====================
  router.get('/returns', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);

    const returns = wb.sheets.PENGEMBALIAN.filter((ret) => {
      const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      if (!parent) return false;
      if (user.role_code === 'PEMINJAM') return parent.peminjam_id === user.peminjam_id;
      return !unitScope || parent.unit_pendidikan === unitScope;
    }).map((ret) => {
      const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === parent?.peminjam_id);
      const staff = wb.sheets.USERS.find((u) => u.user_id === ret.petugas_penerima_id);
      const details = wb.sheets.DETAIL_PENGEMBALIAN.filter((d) => d.pengembalian_id === ret.pengembalian_id).map((d) => {
        const laptop = wb.sheets.LAPTOP.find((lp) => lp.laptop_id === d.laptop_id);
        return {
          ...d,
          kode_inventaris: laptop?.kode_inventaris ?? '-',
          merek: laptop?.merek ?? '-',
          model: laptop?.model ?? '-',
        };
      });
      return {
        ...ret,
        nomor_transaksi: parent?.nomor_transaksi ?? '-',
        nama_peminjam: borrower?.nama_lengkap ?? '-',
        unit_pendidikan: parent?.unit_pendidikan ?? '-',
        nama_petugas: staff?.nama_lengkap ?? '-',
        details,
      };
    });

    sendOk(res, 'Daftar pengembalian', returns);
  });

  router.post('/returns/process', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const peminjamanId = String(req.body?.peminjaman_id ?? '');
        const loanIdx = wb.sheets.PEMINJAMAN.findIndex((l) => l.peminjaman_id === peminjamanId);
        if (loanIdx === -1) return { error: 'Transaksi peminjaman tidak ditemukan.', status: 404 as const };
        const loan = wb.sheets.PEMINJAMAN[loanIdx];

        if (!checkPermission(user.role_code, user.unit_akses, 'PROCESS_RETURN', loan.unit_pendidikan)) {
          return { error: 'Anda tidak memiliki hak memproses pengembalian untuk unit ini.', status: 403 as const };
        }
        if (loan.status_transaksi === 'SELESAI' || loan.status_transaksi === 'DIBATALKAN') {
          return { error: 'Seluruh unit pada transaksi ini sudah dikembalikan.', status: 409 as const };
        }

        const idempotencyKey = String(req.body?.idempotency_key ?? '').trim();
        if (idempotencyKey && wb.sheets.PENGEMBALIAN.some((r) => r.idempotency_key === idempotencyKey)) {
          return { error: 'Pengembalian dengan kunci transaksi ini sudah tercatat.', status: 409 as const };
        }

        const itemsInput = Array.isArray(req.body?.items) ? req.body.items : [];
        if (itemsInput.length === 0) {
          return { error: 'Pilih minimal satu laptop yang dikembalikan.', status: 400 as const };
        }

        // Validate all items before applying any changes
        const validatedItems: Array<{
          detailRecord: DetailPeminjamanRecord;
          laptop: LaptopRecord;
          kondisiKembali: LaptopCondition;
          kelengkapanKembali: string[];
          statusPemeriksaan: 'LAYAK' | 'PERLU_PEMELIHARAAN' | 'RUSAK';
          adaKerusakan: boolean;
          catatanKerusakan: string;
          fotoKondisiUrl: string;
          tindakLanjutStatus: LaptopStatus;
        }> = [];

        for (const item of itemsInput) {
          const detailId = String(item.detail_peminjaman_id ?? '');
          const detailRecord = wb.sheets.DETAIL_PEMINJAMAN.find(
            (d) => d.detail_peminjaman_id === detailId && d.peminjaman_id === loan.peminjaman_id
          );
          if (!detailRecord) {
            return { error: `Item detail peminjaman (${detailId}) tidak ditemukan.`, status: 404 as const };
          }
          if (detailRecord.status_item === 'DIKEMBALIKAN') {
            return {
              error: `Laptop ${detailRecord.kode_inventaris} sudah dikembalikan sebelumnya (dicegah pengembalian ganda).`,
              status: 409 as const,
            };
          }
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === detailRecord.laptop_id);
          if (!laptop) {
            return { error: `Data laptop ${detailRecord.kode_inventaris} tidak ditemukan.`, status: 404 as const };
          }

          const statusPemeriksaan = (item.status_pemeriksaan ?? 'LAYAK') as 'LAYAK' | 'PERLU_PEMELIHARAAN' | 'RUSAK';
          const kondisiKembali = (item.kondisi_saat_kembali ?? (statusPemeriksaan === 'RUSAK' ? 'RUSAK' : 'BAIK')) as LaptopCondition;
          const adaKerusakan = statusPemeriksaan !== 'LAYAK' || kondisiKembali === 'RUSAK' || Boolean(item.ada_kerusakan);

          let tindakLanjutStatus: LaptopStatus = 'TERSEDIA';
          if (statusPemeriksaan === 'RUSAK' || kondisiKembali === 'RUSAK') {
            tindakLanjutStatus = 'RUSAK';
          } else if (statusPemeriksaan === 'PERLU_PEMELIHARAAN') {
            tindakLanjutStatus = 'PEMELIHARAAN';
          }

          const fotoKondisiUrl = item.foto_kondisi_url ? validateSafePhotoUrl(item.foto_kondisi_url) : '';

          validatedItems.push({
            detailRecord,
            laptop,
            kondisiKembali,
            kelengkapanKembali: Array.isArray(item.kelengkapan_kembali) ? item.kelengkapan_kembali : ['Charger'],
            statusPemeriksaan,
            adaKerusakan,
            catatanKerusakan: String(item.catatan_kerusakan ?? '').trim(),
            fotoKondisiUrl,
            tindakLanjutStatus,
          });
        }

        const now = new Date().toISOString();
        const pengembalianId = generateId('KMB');
        const seq = String(wb.sheets.PENGEMBALIAN.length + 1).padStart(4, '0');
        const nomorPengembalian = `RET-${now.slice(0, 7).replace('-', '')}-${seq}`;
        const hasAnyDamage = validatedItems.some((i) => i.adaKerusakan);

        const returnHeader: PengembalianRecord = {
          pengembalian_id: pengembalianId,
          nomor_pengembalian: nomorPengembalian,
          peminjaman_id: loan.peminjaman_id,
          tanggal_pengembalian: String(req.body?.tanggal_pengembalian ?? now.slice(0, 10)),
          petugas_penerima_id: user.user_id,
          status_pengembalian: hasAnyDamage ? 'PERLU_PEMERIKSAAN' : 'SELESAI',
          catatan_umum: String(req.body?.catatan_umum ?? '').trim(),
          idempotency_key: idempotencyKey || generateId('IDEMP'),
          created_at: now,
        };
        wb.sheets.PENGEMBALIAN.unshift(returnHeader);

        for (const vi of validatedItems) {
          const detailReturn: DetailPengembalianRecord = {
            detail_pengembalian_id: generateId('DKM'),
            pengembalian_id: pengembalianId,
            detail_peminjaman_id: vi.detailRecord.detail_peminjaman_id,
            laptop_id: vi.laptop.laptop_id,
            kondisi_saat_kembali: vi.kondisiKembali,
            kelengkapan_kembali_json: JSON.stringify(vi.kelengkapanKembali),
            status_pemeriksaan: vi.statusPemeriksaan,
            ada_kerusakan: vi.adaKerusakan,
            catatan_kerusakan: vi.catatanKerusakan,
            foto_kondisi_url: vi.fotoKondisiUrl,
            tindak_lanjut_status: vi.tindakLanjutStatus,
            created_at: now,
          };
          wb.sheets.DETAIL_PENGEMBALIAN.push(detailReturn);

          vi.detailRecord.status_item = 'DIKEMBALIKAN';

          const oldStatus = vi.laptop.status;
          const oldCond = vi.laptop.kondisi;
          vi.laptop.status = vi.tindakLanjutStatus;
          vi.laptop.kondisi = vi.kondisiKembali;
          vi.laptop.updated_at = now;

          appendStatusHistory(wb, {
            laptop_id: vi.laptop.laptop_id,
            status_lama: oldStatus,
            status_baru: vi.tindakLanjutStatus,
            kondisi_lama: oldCond,
            kondisi_baru: vi.kondisiKembali,
            referensi_transaksi: nomorPengembalian,
            keterangan: vi.adaKerusakan
              ? `Dikembalikan dengan catatan kerusakan: ${vi.catatanKerusakan || vi.statusPemeriksaan}`
              : 'Pengembalian selesai dan dinyatakan layak',
            diubah_oleh: user.username,
          });

          // Automatically open maintenance ticket if PERLU_PEMELIHARAAN or RUSAK
          if (vi.tindakLanjutStatus === 'PEMELIHARAAN' || vi.tindakLanjutStatus === 'RUSAK') {
            const mntId = generateId('MNT');
            const mntSeq = String(wb.sheets.PEMELIHARAAN.length + 1).padStart(4, '0');
            wb.sheets.PEMELIHARAAN.unshift({
              pemeliharaan_id: mntId,
              kode_pemeliharaan: `MNT-${now.slice(0, 7).replace('-', '')}-${mntSeq}`,
              laptop_id: vi.laptop.laptop_id,
              jenis_kerusakan: vi.catatanKerusakan || 'Temuan saat pemeriksaan pengembalian',
              tanggal_mulai: returnHeader.tanggal_pengembalian,
              teknisi: 'Tim ICT Albashiroh',
              tindakan_perbaikan: 'Menunggu diagnosa lanjutan',
              biaya_idr: 0,
              status_perbaikan: 'MENUNGGU',
              tanggal_selesai: '',
              catatan: `Otomatis dibuat dari ${nomorPengembalian}`,
              created_by: user.username,
              created_at: now,
              updated_at: now,
            });
          }
        }

        const allLoanDetails = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === loan.peminjaman_id);
        loan.status_transaksi = computeLoanStatusAfterReturn(allLoanDetails);
        loan.updated_at = now;

        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === loan.peminjam_id);
        if (borrower?.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: 'Pengembalian Laptop Dicatat',
            pesan: `Pengembalian ${validatedItems.length} unit pada transaksi ${loan.nomor_transaksi} telah diproses (${nomorPengembalian}).`,
            tipe: hasAnyDamage ? 'PERINGATAN' : 'SUKSES',
            referensi_id: pengembalianId,
          });
        }

        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          'PROSES_PENGEMBALIAN',
          'PENGEMBALIAN',
          pengembalianId,
          `Memproses pengembalian ${nomorPengembalian} (${validatedItems.length} unit, status transaksi: ${loan.status_transaksi}).`
        );
        writeWorkbook(wb);

        return { pengembalian: returnHeader, status_transaksi: loan.status_transaksi };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Pengembalian laptop berhasil dicatat dan diperiksa.', result, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal memproses pengembalian.', 400);
    }
  });

  // ==================== MAINTENANCE ====================
  router.get('/maintenance', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_MAINTENANCE')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);

    const list = wb.sheets.PEMELIHARAAN.filter((m) => {
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === m.laptop_id);
      if (!laptop) return true;
      return !unitScope || laptop.unit_kepemilikan === unitScope;
    }).map((m) => {
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === m.laptop_id);
      return {
        ...m,
        kode_inventaris: laptop?.kode_inventaris ?? '-',
        merek: laptop?.merek ?? '-',
        model: laptop?.model ?? '-',
        unit_kepemilikan: laptop?.unit_kepemilikan ?? '-',
      };
    });

    sendOk(res, 'Daftar pemeliharaan laptop', list);
  });

  router.post('/maintenance', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const laptopId = String(req.body?.laptop_id ?? '');
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === laptopId && !l.is_deleted);
      if (!laptop) return { error: 'Laptop tidak ditemukan.', status: 404 as const };
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_MAINTENANCE', laptop.unit_kepemilikan)) {
        return { error: 'Akses ditolak untuk unit ini.', status: 403 as const };
      }
      if (laptop.status === 'DIPINJAM' || laptop.status === 'DIPESAN') {
        return { error: 'Laptop sedang dipinjam/dipesan dan tidak bisa masuk pemeliharaan sebelum dikembalikan.', status: 409 as const };
      }

      const jenisKerusakan = String(req.body?.jenis_kerusakan ?? '').trim();
      const teknisi = String(req.body?.teknisi ?? '').trim();
      if (!jenisKerusakan || !teknisi) {
        return { error: 'Jenis kerusakan dan nama teknisi wajib diisi.', status: 400 as const };
      }

      const now = new Date().toISOString();
      const mntId = generateId('MNT');
      const seq = String(wb.sheets.PEMELIHARAAN.length + 1).padStart(4, '0');
      const record: PemeliharaanRecord = {
        pemeliharaan_id: mntId,
        kode_pemeliharaan: `MNT-${now.slice(0, 7).replace('-', '')}-${seq}`,
        laptop_id: laptop.laptop_id,
        jenis_kerusakan: jenisKerusakan,
        tanggal_mulai: String(req.body?.tanggal_mulai ?? now.slice(0, 10)),
        teknisi,
        tindakan_perbaikan: String(req.body?.tindakan_perbaikan ?? '').trim(),
        biaya_idr: Math.max(0, Number(req.body?.biaya_idr ?? 0)),
        status_perbaikan: 'PROSES',
        tanggal_selesai: '',
        catatan: String(req.body?.catatan ?? '').trim(),
        created_by: user.username,
        created_at: now,
        updated_at: now,
      };
      wb.sheets.PEMELIHARAAN.unshift(record);

      const oldStatus = laptop.status;
      laptop.status = 'PEMELIHARAAN';
      laptop.updated_at = now;
      appendStatusHistory(wb, {
        laptop_id: laptop.laptop_id,
        status_lama: oldStatus,
        status_baru: 'PEMELIHARAAN',
        kondisi_lama: laptop.kondisi,
        kondisi_baru: laptop.kondisi,
        referensi_transaksi: record.kode_pemeliharaan,
        keterangan: `Masuk pemeliharaan: ${jenisKerusakan}`,
        diubah_oleh: user.username,
      });
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'TAMBAH_PEMELIHARAAN', 'PEMELIHARAAN', mntId, `Memulai pemeliharaan ${laptop.kode_inventaris}: ${jenisKerusakan}`);
      writeWorkbook(wb);
      return { maintenance: record };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Tiket pemeliharaan berhasil dibuat.', result.maintenance, 201);
  });

  router.post('/maintenance/:id/complete', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMELIHARAAN.findIndex((m) => m.pemeliharaan_id === req.params.id);
      if (idx === -1) return { error: 'Data pemeliharaan tidak ditemukan.', status: 404 as const };
      const mnt = wb.sheets.PEMELIHARAAN[idx];
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === mnt.laptop_id);
      if (!laptop) return { error: 'Laptop tidak ditemukan.', status: 404 as const };
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_MAINTENANCE', laptop.unit_kepemilikan)) {
        return { error: 'Akses ditolak.', status: 403 as const };
      }
      if (mnt.status_perbaikan === 'SELESAI') {
        return { error: 'Pemeliharaan sudah diselesaikan.', status: 409 as const };
      }

      const now = new Date().toISOString();
      const hasilStatus = (req.body?.hasil_status === 'RUSAK' ? 'RUSAK' : 'TERSEDIA') as LaptopStatus;
      const hasilKondisi = (req.body?.hasil_kondisi ?? (hasilStatus === 'RUSAK' ? 'RUSAK' : 'BAIK')) as LaptopCondition;

      wb.sheets.PEMELIHARAAN[idx] = {
        ...mnt,
        tindakan_perbaikan: String(req.body?.tindakan_perbaikan ?? mnt.tindakan_perbaikan).trim(),
        biaya_idr: Math.max(0, Number(req.body?.biaya_idr ?? mnt.biaya_idr)),
        status_perbaikan: 'SELESAI',
        tanggal_selesai: String(req.body?.tanggal_selesai ?? now.slice(0, 10)),
        catatan: String(req.body?.catatan ?? mnt.catatan).trim(),
        updated_at: now,
      };

      const oldStatus = laptop.status;
      const oldCond = laptop.kondisi;
      laptop.status = hasilStatus;
      laptop.kondisi = hasilKondisi;
      laptop.updated_at = now;

      appendStatusHistory(wb, {
        laptop_id: laptop.laptop_id,
        status_lama: oldStatus,
        status_baru: hasilStatus,
        kondisi_lama: oldCond,
        kondisi_baru: hasilKondisi,
        referensi_transaksi: mnt.kode_pemeliharaan,
        keterangan: `Pemeliharaan selesai (${wb.sheets.PEMELIHARAAN[idx].tindakan_perbaikan})`,
        diubah_oleh: user.username,
      });
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'SELESAI_PEMELIHARAAN', 'PEMELIHARAAN', mnt.pemeliharaan_id, `Menyelesaikan pemeliharaan ${laptop.kode_inventaris} -> ${hasilStatus}.`);
      writeWorkbook(wb);
      return { maintenance: wb.sheets.PEMELIHARAAN[idx] };
    });

    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, 'Pemeliharaan laptop berhasil diselesaikan.', result.maintenance);
  });

  // ==================== REPORTS (ALL 12 REPORT TYPES) ====================
  router.get('/reports', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'VIEW_REPORTS')) {
      sendErr(res, 'Akses ditolak untuk melihat laporan administrasi.', 403);
      return;
    }

    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const reportType = String(req.query.type ?? 'SEMUA_INVENTARIS');
    const unitFilter = unitScope ?? (req.query.unit === 'SMP' || req.query.unit === 'SMA' ? req.query.unit : '');
    const statusFilter = String(req.query.status ?? '');
    const startDate = String(req.query.startDate ?? '');
    const endDate = String(req.query.endDate ?? '');
    const search = String(req.query.search ?? '').toLowerCase();

    const instName = wb.sheets.PENGATURAN.find((p) => p.kunci === 'NAMA_INSTITUSI')?.nilai ?? 'SMA & SMP IT ALBASHIROH TUREN';
    const instAddress = wb.sheets.PENGATURAN.find((p) => p.kunci === 'ALAMAT_INSTITUSI')?.nilai ?? '';

    const inDateRange = (dateStr: string) => {
      if (!dateStr) return true;
      const d = dateStr.slice(0, 10);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    };

    let title = 'Laporan Inventaris Laptop';
    let columns: string[] = [];
    let rows: Array<Record<string, unknown>> = [];

    const laptops = wb.sheets.LAPTOP.filter((l) => !l.is_deleted).filter((l) => (!unitFilter || l.unit_kepemilikan === unitFilter));

    if (
      ['SEMUA_INVENTARIS', 'INVENTARIS_UNIT', 'LAPTOP_TERSEDIA', 'LAPTOP_DIPINJAM', 'LAPTOP_RUSAK'].includes(reportType)
    ) {
      let filtered = laptops;
      if (reportType === 'LAPTOP_TERSEDIA') {
        title = 'Laporan Laptop Tersedia';
        filtered = filtered.filter((l) => l.status === 'TERSEDIA');
      } else if (reportType === 'LAPTOP_DIPINJAM') {
        title = 'Laporan Laptop Sedang Dipinjam / Dipesan';
        filtered = filtered.filter((l) => l.status === 'DIPINJAM' || l.status === 'DIPESAN');
      } else if (reportType === 'LAPTOP_RUSAK') {
        title = 'Laporan Laptop Rusak & Pemeliharaan';
        filtered = filtered.filter((l) => l.status === 'RUSAK' || l.kondisi === 'RUSAK' || l.status === 'PEMELIHARAAN');
      } else if (reportType === 'INVENTARIS_UNIT') {
        title = `Laporan Inventaris Laptop Unit ${unitFilter || 'SMP & SMA'}`;
      } else {
        title = 'Laporan Seluruh Inventaris Laptop';
      }

      if (statusFilter) filtered = filtered.filter((l) => l.status === statusFilter);
      if (search) {
        filtered = filtered.filter(
          (l) =>
            l.kode_inventaris.toLowerCase().includes(search) ||
            `${l.merek} ${l.model}`.toLowerCase().includes(search)
        );
      }

      columns = ['Kode Inventaris', 'Unit', 'Merek & Model', 'Spesifikasi', 'Lokasi', 'Kondisi', 'Status'];
      rows = filtered.map((l) => ({
        'Kode Inventaris': l.kode_inventaris,
        Unit: l.unit_kepemilikan,
        'Merek & Model': `${l.merek} ${l.model}`,
        Spesifikasi: `${l.prosesor} / ${l.ram} / ${l.penyimpanan}`,
        Lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? '-',
        Kondisi: l.kondisi,
        Status: l.status,
      }));
    } else if (reportType === 'PEMELIHARAAN') {
      title = 'Laporan Pemeliharaan Laptop';
      const filtered = wb.sheets.PEMELIHARAAN.filter((m) => {
        const l = wb.sheets.LAPTOP.find((x) => x.laptop_id === m.laptop_id);
        if (unitFilter && l?.unit_kepemilikan !== unitFilter) return false;
        if (statusFilter && m.status_perbaikan !== statusFilter) return false;
        if (!inDateRange(m.tanggal_mulai)) return false;
        if (search && !(l?.kode_inventaris.toLowerCase().includes(search) || m.jenis_kerusakan.toLowerCase().includes(search))) return false;
        return true;
      });
      columns = ['Kode Tiket', 'Kode Laptop', 'Unit', 'Jenis Kerusakan', 'Teknisi', 'Tanggal Mulai', 'Biaya (IDR)', 'Status'];
      rows = filtered.map((m) => {
        const l = wb.sheets.LAPTOP.find((x) => x.laptop_id === m.laptop_id);
        return {
          'Kode Tiket': m.kode_pemeliharaan,
          'Kode Laptop': l?.kode_inventaris ?? '-',
          Unit: l?.unit_kepemilikan ?? '-',
          'Jenis Kerusakan': m.jenis_kerusakan,
          Teknisi: m.teknisi,
          'Tanggal Mulai': m.tanggal_mulai,
          'Biaya (IDR)': m.biaya_idr,
          Status: m.status_perbaikan,
        };
      });
    } else if (reportType === 'PENGAJUAN') {
      title = 'Laporan Pengajuan Peminjaman';
      const filtered = wb.sheets.PENGAJUAN.filter((r) => {
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id);
        if (unitFilter && r.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && r.status_pengajuan !== statusFilter) return false;
        if (!inDateRange(r.tanggal_peminjaman)) return false;
        if (search && !(r.nomor_pengajuan.toLowerCase().includes(search) || (b?.nama_lengkap ?? '').toLowerCase().includes(search))) return false;
        return true;
      });
      columns = ['No. Pengajuan', 'Peminjam', 'Unit', 'Mata Pelajaran', 'Keperluan', 'Tanggal Peminjaman', 'Mulai Dari Jam', 'Sampai Jam', 'Jumlah', 'Status'];
      rows = filtered.map((r) => ({
        'No. Pengajuan': r.nomor_pengajuan,
        Peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id)?.nama_lengkap ?? '-',
        Unit: r.unit_pendidikan,
        'Mata Pelajaran': r.mata_pelajaran,
        Keperluan: r.keperluan,
        'Tanggal Peminjaman': r.tanggal_peminjaman,
        'Mulai Dari Jam': r.mulai_dari_jam,
        'Sampai Jam': r.sampai_jam,
        Jumlah: r.jumlah_laptop,
        Status: r.status_pengajuan,
      }));
    } else if (['PEMINJAMAN', 'KETERLAMBATAN', 'RIWAYAT_PEMINJAM'].includes(reportType)) {
      const todayIso = new Date().toISOString().slice(0, 10);
      title =
        reportType === 'KETERLAMBATAN'
          ? 'Laporan Keterlambatan Pengembalian'
          : reportType === 'RIWAYAT_PEMINJAM'
          ? 'Laporan Riwayat Peminjaman per Peminjam'
          : 'Laporan Transaksi Peminjaman';

      const filtered = wb.sheets.PEMINJAMAN.filter((l) => {
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id);
        if (unitFilter && l.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && l.status_transaksi !== statusFilter) return false;
        if (!inDateRange(l.created_at)) return false;
        if (reportType === 'KETERLAMBATAN') {
          const isOpen = l.status_transaksi === 'AKTIF' || l.status_transaksi === 'SEBAGIAN_DIKEMBALIKAN';
          if (!isOpen || l.tanggal_rencana_kembali.slice(0, 10) >= todayIso) return false;
        }
        if (search && !(l.nomor_transaksi.toLowerCase().includes(search) || (b?.nama_lengkap ?? '').toLowerCase().includes(search))) {
          return false;
        }
        return true;
      });

      columns = ['No. Transaksi', 'Peminjam', 'Unit', 'Tgl Serah Terima', 'Rencana Kembali', 'Daftar Laptop', 'Status'];
      rows = filtered.map((l) => {
        const details = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === l.peminjaman_id);
        return {
          'No. Transaksi': l.nomor_transaksi,
          Peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id)?.nama_lengkap ?? '-',
          Unit: l.unit_pendidikan,
          'Tgl Serah Terima': l.tanggal_serah_terima || 'Belum diambil',
          'Rencana Kembali': l.tanggal_rencana_kembali,
          'Daftar Laptop': details.map((d) => d.kode_inventaris).join(', '),
          Status: l.status_transaksi,
        };
      });
    } else if (reportType === 'PENGEMBALIAN') {
      title = 'Laporan Pengembalian Laptop';
      const filtered = wb.sheets.PENGEMBALIAN.filter((ret) => {
        const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
        if (unitFilter && parent?.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && ret.status_pengembalian !== statusFilter) return false;
        if (!inDateRange(ret.tanggal_pengembalian)) return false;
        return true;
      });
      columns = ['No. Pengembalian', 'No. Transaksi', 'Peminjam', 'Unit', 'Tanggal Kembali', 'Status Pemeriksaan', 'Catatan'];
      rows = filtered.map((ret) => {
        const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === parent?.peminjam_id);
        return {
          'No. Pengembalian': ret.nomor_pengembalian,
          'No. Transaksi': parent?.nomor_transaksi ?? '-',
          Peminjam: b?.nama_lengkap ?? '-',
          Unit: parent?.unit_pendidikan ?? '-',
          'Tanggal Kembali': ret.tanggal_pengembalian,
          'Status Pemeriksaan': ret.status_pengembalian,
          Catatan: ret.catatan_umum || '-',
        };
      });
    } else if (reportType === 'PENGGUNAAN_BULANAN') {
      title = 'Laporan Penggunaan Laptop per Bulan';
      const byMonth = new Map<string, { bulan: string; totalTransaksi: number; unitSmp: number; unitSma: number; totalLaptop: number }>();
      for (const loan of wb.sheets.PEMINJAMAN) {
        if (unitFilter && loan.unit_pendidikan !== unitFilter) continue;
        const ym = loan.created_at.slice(0, 7);
        const cur = byMonth.get(ym) ?? { bulan: ym, totalTransaksi: 0, unitSmp: 0, unitSma: 0, totalLaptop: 0 };
        cur.totalTransaksi += 1;
        if (loan.unit_pendidikan === 'SMP') cur.unitSmp += 1;
        else cur.unitSma += 1;
        cur.totalLaptop += wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === loan.peminjaman_id).length;
        byMonth.set(ym, cur);
      }
      columns = ['Periode (YYYY-MM)', 'Total Transaksi', 'Transaksi SMP', 'Transaksi SMA', 'Total Unit Dipinjam'];
      rows = Array.from(byMonth.values())
        .sort((a, b) => b.bulan.localeCompare(a.bulan))
        .map((r) => ({
          'Periode (YYYY-MM)': r.bulan,
          'Total Transaksi': r.totalTransaksi,
          'Transaksi SMP': r.unitSmp,
          'Transaksi SMA': r.unitSma,
          'Total Unit Dipinjam': r.totalLaptop,
        }));
    }

    if (req.query.format === 'xls') {
      const xml = buildSpreadsheetMLWorkbook([{ name: reportType.slice(0, 31), columns, rows }]);
      res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="LAPORAN_${reportType}_ALBASHIROH.xls"`);
      res.send(xml);
      return;
    }

    sendOk(res, 'Laporan berhasil dibuat', {
      title,
      reportType,
      institusi: instName,
      alamat: instAddress,
      generatedAt: new Date().toISOString(),
      generatedBy: user.nama_lengkap,
      columns,
      rows,
    });
  });

  // ==================== LOGS, NOTIFICATIONS, SETTINGS ====================
  router.get('/logs', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'VIEW_LOGS')) {
      sendErr(res, 'Akses ditolak untuk melihat log aktivitas.', 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(res, 'Log aktivitas dan riwayat status', {
      logs: wb.sheets.LOG_AKTIVITAS.slice(0, 200),
      statusHistory: wb.sheets.RIWAYAT_STATUS.slice(0, 200).map((r) => ({
        ...r,
        kode_inventaris: wb.sheets.LAPTOP.find((l) => l.laptop_id === r.laptop_id)?.kode_inventaris ?? r.laptop_id,
      })),
    });
  });

  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const wb = readWorkbook();
    const list = wb.sheets.NOTIFIKASI.filter((n) => n.user_id === user.user_id);
    sendOk(res, 'Daftar notifikasi', list);
  });

  router.post('/notifications/:id/read', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    await withLock(() => {
      const wb = readWorkbook();
      if (req.params.id === 'all') {
        for (const n of wb.sheets.NOTIFIKASI) {
          if (n.user_id === user.user_id) n.sudah_dibaca = true;
        }
      } else {
        const item = wb.sheets.NOTIFIKASI.find((n) => n.notifikasi_id === req.params.id && n.user_id === user.user_id);
        if (item) item.sudah_dibaca = true;
      }
      writeWorkbook(wb);
    });
    sendOk(res, 'Notifikasi diperbarui.', null);
  });

  router.get('/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_SETTINGS')) {
      sendErr(res, 'Hanya Super Admin yang dapat mengakses pengaturan sistem.', 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(
      res,
      'Pengaturan aplikasi',
      wb.sheets.PENGATURAN.filter((p) => !p.kunci.startsWith('GAS_'))
    );
  });

  router.put('/settings', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_SETTINGS')) {
      sendErr(res, 'Hanya Super Admin yang dapat mengubah pengaturan sistem.', 403);
      return;
    }
    const updates = Array.isArray(req.body?.settings) ? req.body.settings : [];
    const saved = await withLock(() => {
      const wb = readWorkbook();
      const now = new Date().toISOString();
      for (const item of updates) {
        const key = String(item.kunci ?? '').trim();
        const val = String(item.nilai ?? '').trim();
        const found = wb.sheets.PENGATURAN.find((p) => p.kunci === key);
        if (found) {
          found.nilai = val;
          found.updated_at = now;
          found.updated_by = user.username;
        }
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, 'UBAH_PENGATURAN', 'PENGATURAN', 'SYSTEM', 'Memperbarui konfigurasi aplikasi.');
      writeWorkbook(wb);
      return wb.sheets.PENGATURAN;
    });
    sendOk(res, 'Pengaturan berhasil disimpan.', saved);
  });

  // ==================== DATABASE SPREADSHEET ENGINE (16 WORKSHEETS) ====================
  router.get('/database/sheets', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Hanya Super Admin yang dapat mengakses Database Spreadsheet.', 403);
      return;
    }
    const wb = readWorkbook();
    const requestedSheet = String(req.query.sheet ?? 'LAPTOP') as WorksheetName;
    const schema = WORKSHEET_SCHEMAS.find((s) => s.name === requestedSheet) ?? WORKSHEET_SCHEMAS[0];

    // Mask sensitive fields before returning worksheet rows in general viewer
    const rawRows = (wb.sheets[schema.name] ?? []) as unknown as Array<Record<string, unknown>>;
    const safeRows =
      schema.name === 'USERS'
        ? rawRows.map((row) => ({ ...row, password_hash: '[TERENKRIPSI_SCRYPT]' }))
        : schema.name === 'PENGATURAN'
          ? rawRows.map((row) =>
              row.kunci === 'GAS_SYNC_TOKEN' ? { ...row, nilai: '[TOKEN_SINKRONISASI_APPS_SCRIPT]' } : row
            )
          : rawRows;

    const overview = WORKSHEET_SCHEMAS.map((s) => ({
      name: s.name,
      primaryKey: s.primaryKey,
      columnCount: s.columns.length,
      rowCount: (wb.sheets[s.name] ?? []).length,
      description: s.description,
    }));

    sendOk(res, 'Data worksheet spreadsheet', {
      meta: wb.meta,
      overview,
      activeSheet: {
        ...schema,
        rows: safeRows,
      },
      backups: listBackupsSync(),
    });
  });

  router.post('/database/setup', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const wb = await withLock(() => {
      const updated = setupDatabaseSync();
      appendLog(updated, { user_id: user.user_id, username: user.username, role: user.role_code }, 'SETUP_DATABASE', 'DATABASE', 'WORKBOOK', 'Menjalankan setupDatabase() non-destruktif.');
      writeWorkbook(updated);
      return updated;
    });
    sendOk(res, 'Inisialisasi & sinkronisasi struktur 16 worksheet selesai tanpa menghapus data.', {
      meta: wb.meta,
      worksheetCount: WORKSHEET_SCHEMAS.length,
    });
  });

  router.post('/database/auto-create', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Hanya Super Admin yang dapat membuat database spreadsheet secara otomatis.', 403);
      return;
    }
    const mode: AutoCreateDatabaseMode = req.body?.mode === 'fresh_reset' ? 'fresh_reset' : 'complete_missing';
    const includeSampleData = req.body?.include_sample_data !== false;

    const result = await withLock(() =>
      autoCreateSpreadsheetDatabaseSync({
        mode,
        includeSampleData,
        actor: { user_id: user.user_id, username: user.username, role: user.role_code },
      })
    );

    sendOk(
      res,
      `Database spreadsheet 16 worksheet berhasil dibuat secara otomatis (${result.totalRecords} total baris).`,
      result,
      201
    );
  });

  router.get('/database/validate', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const report = validateDatabaseSync();
    sendOk(res, report.valid ? 'Integritas database valid.' : 'Ditemukan ketidaksesuaian integritas database.', report);
  });

  router.post('/database/backup', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const backup = await withLock(() => createBackupSync(user.username));
    sendOk(res, `Backup ${backup.filename} berhasil dibuat.`, backup, 201);
  });

  router.get('/database/export-workbook', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
      sendErr(res, 'Akses ditolak.', 403);
      return;
    }
    const wb = readWorkbook();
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
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls"');
    res.send(xml);
  });

  // ==================== GOOGLE APPS SCRIPT CONNECTOR ====================
  const resolveAppBaseUrl = (req: Request): string => {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl && /^https?:\/\//i.test(envUrl) && !envUrl.includes('MY_APP_URL')) {
      return envUrl.replace(/\/+$/, '');
    }
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] ?? req.get('host') ?? 'localhost:3000').split(',')[0].trim();
    return `${proto}://${host}`;
  };

  const describeNonJsonGasResponse = (rawText: string, httpStatus: number): string => {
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
  };

  router.get('/database/gas-config', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Hanya Super Admin yang dapat mengelola Google Apps Script.', 403);
        return;
      }
      const cfg = await withLock(() => getOrCreateGasConfigSync(user.username));
      const appBaseUrl = resolveAppBaseUrl(req);
      const scriptCode = generateGoogleAppsScriptCode({
        appBaseUrl,
        syncToken: cfg.syncToken,
        spreadsheetName: cfg.spreadsheetName,
      });
      sendOk(res, 'Konfigurasi & script Google Apps Script berhasil dimuat.', {
        ...cfg,
        appBaseUrl,
        scriptCode,
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal memuat konfigurasi Google Apps Script.', 500);
    }
  });

  router.put('/database/gas-config', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Akses ditolak.', 403);
        return;
      }
      const urlCheck = validateGasWebAppUrl(String(req.body?.web_app_url ?? ''));
      if (!urlCheck.valid) {
        sendErr(res, urlCheck.error ?? 'URL Web App Google Apps Script tidak valid.', 400);
        return;
      }
      const normalizedUrl = urlCheck.normalized ?? '';
      const autoSync =
        req.body?.auto_sync !== undefined ? Boolean(req.body.auto_sync) : Boolean(normalizedUrl);
      const syncToken =
        typeof req.body?.sync_token === 'string' && req.body.sync_token.trim().length >= 16
          ? req.body.sync_token.trim()
          : undefined;
      const restoreFromClient = Boolean(req.body?.restore_from_client);
      const actor = { user_id: user.user_id, username: user.username, role: user.role_code };

      let cfg = await withLock(() =>
        updateGasConfigSync({
          webAppUrl: normalizedUrl,
          autoSync,
          syncToken,
          actor,
        })
      );

      let initialPush: { attempted: boolean; success: boolean; syncedAt?: string; error?: string } = {
        attempted: false,
        success: false,
      };

      if (normalizedUrl && autoSync && !req.body?.skip_initial_push) {
        initialPush.attempted = true;
        if (restoreFromClient) {
          try {
            const pullRes = await pullWorkbookFromGasNow({ forceApply: true, actor, logAction: false });
            initialPush = { attempted: true, success: true, syncedAt: pullRes.syncedAt };
            cfg = await withLock(() => getOrCreateGasConfigSync(user.username));
          } catch (pullErr) {
            const wb = readWorkbook();
            const hasLocalData = wb.sheets.LAPTOP.length > 0 || wb.sheets.PEMINJAMAN.length > 0;
            if (hasLocalData) {
              try {
                const pushRes = await pushWorkbookToGasNow({ actor, logAction: false });
                initialPush = { attempted: true, success: true, syncedAt: pushRes.syncedAt };
                cfg = await withLock(() => getOrCreateGasConfigSync(user.username));
              } catch (pushErr) {
                initialPush = {
                  attempted: true,
                  success: false,
                  error: pushErr instanceof Error ? pushErr.message : 'Gagal menyinkronkan ulang ke Google Drive.',
                };
              }
            } else {
              initialPush = {
                attempted: true,
                success: false,
                error: pullErr instanceof Error ? pullErr.message : 'Gagal menarik data awal dari Google Drive.',
              };
            }
          }
        } else {
          try {
            const pushResult = await pushWorkbookToGasNow({ actor, logAction: true });
            initialPush = { attempted: true, success: true, syncedAt: pushResult.syncedAt };
            cfg = await withLock(() => getOrCreateGasConfigSync(user.username));
          } catch (pushErr) {
            initialPush = {
              attempted: true,
              success: false,
              error: pushErr instanceof Error ? pushErr.message : 'Gagal mengirim otomatis ke Google Drive.',
            };
          }
        }
      }

      const appBaseUrl = resolveAppBaseUrl(req);
      const okMsg = initialPush.attempted
        ? initialPush.success
          ? restoreFromClient
            ? 'Koneksi GAS dipulihkan dan data tersinkronisasi otomatis dengan Google Spreadsheet.'
            : 'Koneksi GAS disimpan dan 16 worksheet otomatis tersimpan ke Google Spreadsheet (Google Drive).'
          : 'URL Web App GAS disimpan, namun sinkronisasi dengan Google Drive belum berhasil.'
        : 'Konfigurasi koneksi Google Apps Script disimpan.';

      sendOk(res, okMsg, {
        ...cfg,
        appBaseUrl,
        scriptCode: generateGoogleAppsScriptCode({
          appBaseUrl,
          syncToken: cfg.syncToken,
          spreadsheetName: cfg.spreadsheetName,
        }),
        initialPush,
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi Google Apps Script.', 500);
    }
  });

  router.post('/database/gas-regenerate-token', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Akses ditolak.', 403);
        return;
      }
      const cfg = await withLock(() =>
        regenerateGasTokenSync({
          user_id: user.user_id,
          username: user.username,
          role: user.role_code,
        })
      );
      const appBaseUrl = resolveAppBaseUrl(req);
      sendOk(res, 'Token sinkronisasi Google Apps Script berhasil diperbarui.', {
        ...cfg,
        appBaseUrl,
        scriptCode: generateGoogleAppsScriptCode({
          appBaseUrl,
          syncToken: cfg.syncToken,
          spreadsheetName: cfg.spreadsheetName,
        }),
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal memperbarui token sinkronisasi.', 500);
    }
  });

  router.post('/database/gas-push', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Akses ditolak.', 403);
        return;
      }
      const result = await pushWorkbookToGasNow({
        actor: { user_id: user.user_id, username: user.username, role: user.role_code },
        logAction: true,
      });
      sendOk(res, result.message, { syncedAt: result.syncedAt });
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : 'Gagal mengirim data ke Google Apps Script.',
        502
      );
    }
  });

  router.post('/database/gas-pull', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Akses ditolak.', 403);
        return;
      }
      const result = await pullWorkbookFromGasNow({
        forceApply: true,
        actor: { user_id: user.user_id, username: user.username, role: user.role_code },
        logAction: true,
      });
      sendOk(res, `Data Google Spreadsheet berhasil ditarik (${result.totalRecords} total baris).`, result);
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : 'Gagal menarik data dari Google Spreadsheet.',
        502
      );
    }
  });

  router.post('/database/gas-test', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!checkPermission(user.role_code, user.unit_akses, 'MANAGE_DATABASE')) {
        sendErr(res, 'Akses ditolak.', 403);
        return;
      }
      const diag = await testGasConnectionLive(user.username);
      sendOk(res, diag.message, diag);
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : 'Gagal menguji koneksi ke Google Apps Script.',
        502
      );
    }
  });

  // Endpoints called directly by Google Apps Script (Code.gs) using X-GAS-Token
  router.get('/database/gas-export', async (req, res) => {
    try {
      const providedToken = String(req.headers['x-gas-token'] ?? extractBearerToken(req) ?? '');
      const cfg = await withLock(() => getOrCreateGasConfigSync());
      if (!verifyGasTokenTimingSafe(providedToken, cfg.syncToken)) {
        sendErr(res, 'Token sinkronisasi Google Apps Script tidak valid.', 401);
        return;
      }
      const wb = readWorkbook();
      sendOk(res, 'Data 16 worksheet siap disinkronkan ke Google Sheets.', buildGasExportPayload(wb));
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal mengekspor data worksheet.', 500);
    }
  });

  router.post('/database/gas-import', async (req, res) => {
    try {
      const providedToken = String(req.headers['x-gas-token'] ?? extractBearerToken(req) ?? '');
      const cfg = await withLock(() => getOrCreateGasConfigSync());
      if (!verifyGasTokenTimingSafe(providedToken, cfg.syncToken)) {
        sendErr(res, 'Token sinkronisasi Google Apps Script tidak valid.', 401);
        return;
      }

      const incomingSheets = req.body?.sheets as Partial<Record<WorksheetName, unknown>> | undefined;
      const result = await withLock(() => {
        const current = readWorkbook();
        const now = new Date().toISOString();
        const merged = mergeGasImportedWorkbook({
          existing: current,
          incomingSheets: incomingSheets ?? {},
          now,
        });
        if (!merged.workbook) {
          return { error: merged.error ?? 'Data Google Spreadsheet tidak valid.', status: 400 as const };
        }
        const dbPath = getDbFilePath();
        const backupFilename = fs.existsSync(dbPath)
          ? saveSafetyBackupSnapshot(fs.readFileSync(dbPath, 'utf-8'), 'BACKUP_PUSH_GAS')
          : null;

        upsertSettingEntry(merged.workbook, {
          kunci: 'GAS_LAST_SYNC_AT',
          nilai: now,
          kategori: 'INTEGRASI',
          deskripsi: 'Waktu sinkronisasi terakhir dengan Google Apps Script.',
          updatedBy: 'GOOGLE_APPS_SCRIPT',
          now,
        });
        appendLog(
          merged.workbook,
          { user_id: 'GAS-BRIDGE', username: 'google-apps-script', role: 'INTEGRASI' },
          'IMPORT_DARI_APPS_SCRIPT',
          'DATABASE',
          'GAS_BRIDGE',
          `Menerima pembaruan 16 worksheet dari Google Spreadsheet (${merged.report?.total_records ?? 0} total baris).`
        );
        recordSyncedGasDigest(merged.workbook);
        writeWorkbook(merged.workbook, { skipGasPush: true });
        return {
          syncedAt: now,
          totalRecords: merged.report?.total_records ?? 0,
          backupFilename,
        };
      });

      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, 'Data dari Google Spreadsheet berhasil disimpan ke database aplikasi.', result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : 'Gagal menyimpan data dari Google Spreadsheet.', 500);
    }
  });

  // Always return JSON for unmatched API routes or unexpected API errors (never fall through to HTML)
  router.use((_req: Request, res: Response) => {
    sendErr(res, 'Endpoint API tidak ditemukan.', 404);
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal server API.';
    sendErr(res, message, 500);
  });

  return router;
}
