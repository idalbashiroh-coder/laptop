// Pre-bundled pure-ESM serverless API entrypoint for Vercel


// src/server/miniRouter.ts
function compileRoutePath(pattern) {
  const paramNames = [];
  const normalized = pattern.startsWith("/") ? pattern : `/${pattern}`;
  if (normalized === "/") {
    return { regex: /^\/?$/, paramNames };
  }
  const parts = normalized.split("/").filter(Boolean);
  const regexParts = parts.map((segment) => {
    if (segment.startsWith(":")) {
      paramNames.push(segment.slice(1));
      return "([^/]+)";
    }
    return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return {
    regex: new RegExp(`^/${regexParts.join("/")}/?$`),
    paramNames
  };
}
function createMiniResponse(raw) {
  const res = {
    raw,
    get statusCode() {
      return raw.statusCode;
    },
    set statusCode(code) {
      raw.statusCode = code;
    },
    status(code) {
      raw.statusCode = code;
      return res;
    },
    setHeader(name, value) {
      raw.setHeader(name, value);
      return res;
    },
    json(payload) {
      if (!raw.headersSent && !raw.getHeader("Content-Type")) {
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      if (!raw.writableEnded) {
        raw.end(JSON.stringify(payload));
      }
    },
    send(payload) {
      if (payload === null || payload === void 0) {
        if (!raw.writableEnded) raw.end("");
        return;
      }
      if (typeof payload === "string" || Buffer.isBuffer(payload)) {
        if (!raw.headersSent && !raw.getHeader("Content-Type")) {
          raw.setHeader("Content-Type", "text/plain; charset=utf-8");
        }
        if (!raw.writableEnded) raw.end(payload);
        return;
      }
      res.json(payload);
    }
  };
  return res;
}
async function parseJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return {};
  }
  if (req.readableEnded) {
    const preParsed = req.body;
    if (preParsed && typeof preParsed === "object") {
      return preParsed;
    }
    if (typeof preParsed === "string" && preParsed.trim()) {
      return JSON.parse(preParsed);
    }
    return {};
  }
  const rawText = await new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    req.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(new Error("Ukuran payload JSON melebihi batas 4 MB."));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      reject(err);
    });
  });
  if (!rawText.trim()) return {};
  const parsed = JSON.parse(rawText);
  if (parsed && typeof parsed === "object") {
    return parsed;
  }
  return {};
}
var MiniRouter = class {
  constructor() {
    this.routes = [];
    this.fallbackMiddlewares = [];
    this.errorMiddlewares = [];
  }
  get(pathPattern, ...handlers) {
    this.addRoute("GET", pathPattern, handlers);
  }
  post(pathPattern, ...handlers) {
    this.addRoute("POST", pathPattern, handlers);
  }
  put(pathPattern, ...handlers) {
    this.addRoute("PUT", pathPattern, handlers);
  }
  delete(pathPattern, ...handlers) {
    this.addRoute("DELETE", pathPattern, handlers);
  }
  use(fn) {
    if (fn.length >= 4) {
      this.errorMiddlewares.push(fn);
    } else {
      this.fallbackMiddlewares.push(fn);
    }
  }
  addRoute(method, pathPattern, handlers) {
    const { regex, paramNames } = compileRoutePath(pathPattern);
    this.routes.push({ method, regex, paramNames, handlers });
  }
  async handle(rawReq, rawRes, basePrefix = "/api") {
    const res = createMiniResponse(rawRes);
    const fullUrl = rawReq.originalUrl || rawReq.url || "/";
    const parsedUrl = new URL(fullUrl, "http://localhost");
    let routePath = parsedUrl.pathname;
    if (basePrefix && routePath.startsWith(basePrefix)) {
      routePath = routePath.slice(basePrefix.length) || "/";
    }
    if (!routePath.startsWith("/")) {
      routePath = `/${routePath}`;
    }
    const query = {};
    for (const [key, value] of parsedUrl.searchParams.entries()) {
      const existing = query[key];
      if (existing === void 0) {
        query[key] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        query[key] = [existing, value];
      }
    }
    const headers = rawReq.headers;
    const xProto = headers["x-forwarded-proto"];
    const protoRaw = Array.isArray(xProto) ? xProto[0] : xProto;
    const protocol = protoRaw ? String(protoRaw).split(",")[0].trim() : "http";
    const req = {
      raw: rawReq,
      method: (rawReq.method ?? "GET").toUpperCase(),
      url: fullUrl,
      pathname: routePath,
      headers,
      params: {},
      query,
      body: {},
      protocol,
      get(name) {
        const val = headers[name.toLowerCase()];
        return Array.isArray(val) ? val[0] : val;
      }
    };
    if (req.method === "OPTIONS") {
      rawRes.statusCode = 204;
      rawRes.end();
      return;
    }
    try {
      req.body = await parseJsonBody(rawReq);
    } catch (parseErr) {
      await this.runErrorHandlers(parseErr, req, res);
      return;
    }
    let matchedRoute = null;
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const match = routePath.match(route.regex);
      if (match) {
        matchedRoute = route;
        const params = {};
        for (let i = 0; i < route.paramNames.length; i++) {
          params[route.paramNames[i]] = decodeURIComponent(match[i + 1] ?? "");
        }
        req.params = params;
        break;
      }
    }
    if (matchedRoute) {
      try {
        for (const fn of matchedRoute.handlers) {
          if (rawRes.writableEnded || rawRes.headersSent) return;
          let nextCalled = false;
          let nextErr;
          const next = (err) => {
            nextCalled = true;
            if (err !== void 0) nextErr = err;
          };
          await fn(req, res, next);
          if (nextErr !== void 0) {
            await this.runErrorHandlers(nextErr, req, res);
            return;
          }
          if (!nextCalled || rawRes.writableEnded || rawRes.headersSent) {
            return;
          }
        }
      } catch (routeErr) {
        await this.runErrorHandlers(routeErr, req, res);
        return;
      }
    }
    try {
      for (const fn of this.fallbackMiddlewares) {
        if (rawRes.writableEnded || rawRes.headersSent) return;
        let nextCalled = false;
        let nextErr;
        await fn(req, res, (err) => {
          nextCalled = true;
          if (err !== void 0) nextErr = err;
        });
        if (nextErr !== void 0) {
          await this.runErrorHandlers(nextErr, req, res);
          return;
        }
        if (!nextCalled || rawRes.writableEnded || rawRes.headersSent) {
          return;
        }
      }
    } catch (fallbackErr) {
      await this.runErrorHandlers(fallbackErr, req, res);
      return;
    }
    if (!rawRes.writableEnded && !rawRes.headersSent) {
      res.status(404).json({
        success: false,
        message: "Endpoint API tidak ditemukan.",
        data: null,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
  }
  async runErrorHandlers(err, req, res) {
    if (res.raw.writableEnded || res.raw.headersSent) return;
    for (const errFn of this.errorMiddlewares) {
      try {
        let nextCalled = false;
        await errFn(err, req, res, () => {
          nextCalled = true;
        });
        if (!nextCalled || res.raw.writableEnded || res.raw.headersSent) {
          return;
        }
      } catch {
        break;
      }
    }
    if (!res.raw.writableEnded && !res.raw.headersSent) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : "Terjadi kesalahan internal server.",
        data: null,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
  }
};
function createMiniRouter() {
  return new MiniRouter();
}

// src/shared/types.ts
var WORKSHEET_SCHEMAS = [
  {
    name: "USERS",
    primaryKey: "user_id",
    columns: [
      "user_id",
      "username",
      "nama_lengkap",
      "email",
      "password_hash",
      "role_id",
      "unit_akses",
      "status_aktif",
      "failed_attempts",
      "locked_until",
      "last_login",
      "created_at",
      "updated_at"
    ],
    description: "Akun pengguna sistem (Super Admin, Petugas, Peminjam)"
  },
  {
    name: "ROLES",
    primaryKey: "role_id",
    columns: ["role_id", "kode_role", "nama_role", "deskripsi", "permissions_json", "is_active"],
    description: "Master hak akses (RBAC) aplikasi"
  },
  {
    name: "PEMINJAM",
    primaryKey: "peminjam_id",
    columns: [
      "peminjam_id",
      "user_id",
      "nomor_induk",
      "nama_lengkap",
      "unit_pendidikan",
      "tipe_peminjam",
      "kelas_jabatan",
      "status_aktif",
      "created_at"
    ],
    description: "Profil guru, staf, dan siswa peminjam unit SMP & SMA"
  },
  {
    name: "LAPTOP",
    primaryKey: "laptop_id",
    columns: [
      "laptop_id",
      "kode_inventaris",
      "merek",
      "model",
      "nomor_seri",
      "prosesor",
      "ram",
      "penyimpanan",
      "ukuran_layar",
      "sistem_operasi",
      "tahun_pembelian",
      "kategori_id",
      "lokasi_id",
      "unit_kepemilikan",
      "kondisi",
      "status",
      "foto_url",
      "aksesori_json",
      "catatan",
      "is_deleted",
      "created_at",
      "updated_at"
    ],
    description: "Data induk inventaris laptop sekolah"
  },
  {
    name: "KATEGORI",
    primaryKey: "kategori_id",
    columns: ["kategori_id", "kode_kategori", "nama_kategori", "deskripsi", "is_active"],
    description: "Kategori perangkat laptop"
  },
  {
    name: "LOKASI",
    primaryKey: "lokasi_id",
    columns: [
      "lokasi_id",
      "kode_lokasi",
      "nama_lokasi",
      "unit_pendidikan",
      "gedung_ruang",
      "penanggung_jawab",
      "is_active"
    ],
    description: "Lokasi penyimpanan dan ruang kelas/lab SMP & SMA"
  },
  {
    name: "PENGAJUAN",
    primaryKey: "pengajuan_id",
    columns: [
      "pengajuan_id",
      "nomor_pengajuan",
      "peminjam_id",
      "unit_pendidikan",
      "kelas_jabatan",
      "mata_pelajaran",
      "keperluan",
      "tanggal_peminjaman",
      "mulai_dari_jam",
      "sampai_jam",
      "jumlah_laptop",
      "laptop_pilihan_ids_json",
      "keterangan",
      "status_pengajuan",
      "diproses_oleh",
      "waktu_proses",
      "catatan_persetujuan",
      "idempotency_key",
      "created_at",
      "updated_at"
    ],
    description: "Permohonan pengajuan peminjaman laptop"
  },
  {
    name: "PEMINJAMAN",
    primaryKey: "peminjaman_id",
    columns: [
      "peminjaman_id",
      "nomor_transaksi",
      "pengajuan_id",
      "peminjam_id",
      "unit_pendidikan",
      "tanggal_serah_terima",
      "tanggal_rencana_kembali",
      "petugas_serah_id",
      "nama_guru_mapel",
      "kelengkapan_serah_json",
      "catatan_serah",
      "status_transaksi",
      "idempotency_key",
      "created_at",
      "updated_at"
    ],
    description: "Header transaksi peminjaman & serah terima"
  },
  {
    name: "DETAIL_PEMINJAMAN",
    primaryKey: "detail_peminjaman_id",
    columns: [
      "detail_peminjaman_id",
      "peminjaman_id",
      "laptop_id",
      "kode_inventaris",
      "kondisi_saat_dipinjam",
      "kelengkapan_json",
      "status_item",
      "created_at"
    ],
    description: "Detail unit laptop yang dialokasikan per transaksi peminjaman"
  },
  {
    name: "PENGEMBALIAN",
    primaryKey: "pengembalian_id",
    columns: [
      "pengembalian_id",
      "nomor_pengembalian",
      "peminjaman_id",
      "tanggal_pengembalian",
      "petugas_penerima_id",
      "status_pengembalian",
      "catatan_umum",
      "idempotency_key",
      "created_at"
    ],
    description: "Header transaksi pengembalian perangkat"
  },
  {
    name: "DETAIL_PENGEMBALIAN",
    primaryKey: "detail_pengembalian_id",
    columns: [
      "detail_pengembalian_id",
      "pengembalian_id",
      "detail_peminjaman_id",
      "laptop_id",
      "kondisi_saat_kembali",
      "kelengkapan_kembali_json",
      "status_pemeriksaan",
      "ada_kerusakan",
      "catatan_kerusakan",
      "foto_kondisi_url",
      "tindak_lanjut_status",
      "created_at"
    ],
    description: "Hasil pemeriksaan per laptop saat dikembalikan"
  },
  {
    name: "PEMELIHARAAN",
    primaryKey: "pemeliharaan_id",
    columns: [
      "pemeliharaan_id",
      "kode_pemeliharaan",
      "laptop_id",
      "jenis_kerusakan",
      "tanggal_mulai",
      "teknisi",
      "tindakan_perbaikan",
      "biaya_idr",
      "status_perbaikan",
      "tanggal_selesai",
      "catatan",
      "created_by",
      "created_at",
      "updated_at"
    ],
    description: "Pencatatan perbaikan dan pemeliharaan laptop"
  },
  {
    name: "RIWAYAT_STATUS",
    primaryKey: "riwayat_id",
    columns: [
      "riwayat_id",
      "laptop_id",
      "status_lama",
      "status_baru",
      "kondisi_lama",
      "kondisi_baru",
      "referensi_transaksi",
      "keterangan",
      "diubah_oleh",
      "waktu_perubahan"
    ],
    description: "Jejak perubahan status dan kondisi setiap laptop"
  },
  {
    name: "LOG_AKTIVITAS",
    primaryKey: "log_id",
    columns: ["log_id", "user_id", "username", "role", "aksi", "modul", "target_id", "detail", "waktu"],
    description: "Audit trail seluruh aktivitas penting sistem"
  },
  {
    name: "PENGATURAN",
    primaryKey: "kunci",
    columns: ["kunci", "nilai", "kategori", "deskripsi", "updated_at", "updated_by"],
    description: "Konfigurasi operasional aplikasi sekolah"
  },
  {
    name: "NOTIFIKASI",
    primaryKey: "notifikasi_id",
    columns: [
      "notifikasi_id",
      "user_id",
      "judul",
      "pesan",
      "tipe",
      "referensi_id",
      "sudah_dibaca",
      "created_at"
    ],
    description: "Notifikasi dalam aplikasi untuk peminjam dan petugas"
  }
];

// src/shared/businessRules.ts
function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function parseBoundaryMs(value, isEnd) {
  const trimmed = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return (/* @__PURE__ */ new Date(`${trimmed}T${isEnd ? "23:59:59" : "00:00:00"}+07:00`)).getTime();
  }
  return new Date(trimmed).getTime();
}
function datesOverlap(startA, endA, startB, endB) {
  const a1 = parseBoundaryMs(startA, false);
  const a2 = parseBoundaryMs(endA, true);
  const b1 = parseBoundaryMs(startB, false);
  const b2 = parseBoundaryMs(endB, true);
  if ([a1, a2, b1, b2].some((v) => Number.isNaN(v))) {
    return false;
  }
  return a1 <= b2 && b1 <= a2;
}
function isLaptopBookable(laptop) {
  if (laptop.is_deleted) return false;
  if (laptop.status !== "TERSEDIA") return false;
  if (laptop.kondisi === "RUSAK") return false;
  return true;
}
function hasLaptopScheduleConflict(laptopId, startDate, endDate, loans, loanDetails, excludeLoanId, requests) {
  const activeLoans = /* @__PURE__ */ new Map();
  for (const loan of loans) {
    if (excludeLoanId && loan.peminjaman_id === excludeLoanId) continue;
    if (loan.status_transaksi === "AKTIF" || loan.status_transaksi === "SEBAGIAN_DIKEMBALIKAN") {
      activeLoans.set(loan.peminjaman_id, loan);
    }
  }
  for (const detail of loanDetails) {
    if (detail.laptop_id !== laptopId) continue;
    if (detail.status_item === "DIKEMBALIKAN") continue;
    const parentLoan = activeLoans.get(detail.peminjaman_id);
    if (!parentLoan) continue;
    const linkedReq = requests?.find((r) => r.pengajuan_id === parentLoan.pengajuan_id);
    const existingStart = linkedReq ? `${linkedReq.tanggal_peminjaman}T${linkedReq.mulai_dari_jam}:00+07:00` : parentLoan.tanggal_serah_terima || parentLoan.created_at;
    const existingEnd = linkedReq ? `${linkedReq.tanggal_peminjaman}T${linkedReq.sampai_jam}:00+07:00` : parentLoan.tanggal_rencana_kembali;
    if (datesOverlap(startDate, endDate, existingStart, existingEnd)) {
      return true;
    }
  }
  return false;
}
function parseTimeMinutes(hhmm) {
  const m = String(hhmm ?? "").trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
function validateBorrowingRequest(params) {
  if (!params.borrower) {
    return { valid: false, error: "Data peminjam tidak ditemukan." };
  }
  if (!params.borrower.status_aktif) {
    return { valid: false, error: "Akun peminjam berstatus nonaktif dan tidak dapat mengajukan peminjaman." };
  }
  const dateStr = String(params.tanggalPeminjaman ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN((/* @__PURE__ */ new Date(`${dateStr}T00:00:00+07:00`)).getTime())) {
    return { valid: false, error: "Tanggal peminjaman harus valid (berlaku 1 hari pada tanggal tersebut)." };
  }
  const startMins = parseTimeMinutes(params.mulaiDariJam);
  const endMins = parseTimeMinutes(params.sampaiJam);
  if (startMins === null || endMins === null) {
    return { valid: false, error: "Jam mulai (Mulai Dari Jam) dan jam selesai (Sampai Jam) harus valid (format JJ:MM)." };
  }
  if (endMins <= startMins) {
    return { valid: false, error: "Sampai Jam harus lebih akhir dari Mulai Dari Jam pada hari yang sama." };
  }
  if (!Number.isInteger(params.jumlahLaptop) || params.jumlahLaptop < 1) {
    return { valid: false, error: "Jumlah laptop minimal 1 unit." };
  }
  if (params.jumlahLaptop > params.maxLaptopPerRequest) {
    return {
      valid: false,
      error: `Jumlah laptop melebihi batas maksimal (${params.maxLaptopPerRequest} unit per pengajuan).`
    };
  }
  if (params.preferredLaptopIds.length > params.jumlahLaptop) {
    return {
      valid: false,
      error: "Jumlah laptop pilihan melebihi jumlah laptop yang diajukan."
    };
  }
  const startIso = `${dateStr}T${params.mulaiDariJam.trim()}:00+07:00`;
  const endIso = `${dateStr}T${params.sampaiJam.trim()}:00+07:00`;
  for (const id of params.preferredLaptopIds) {
    const laptop = params.laptops.find((l) => l.laptop_id === id && !l.is_deleted);
    if (!laptop) {
      return { valid: false, error: `Laptop pilihan (${id}) tidak ditemukan.` };
    }
    if (laptop.kondisi === "RUSAK" || laptop.status === "RUSAK") {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} sedang rusak dan tidak dapat dipinjam.`
      };
    }
    if (laptop.status === "PEMELIHARAAN") {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} sedang dalam pemeliharaan.`
      };
    }
    if (laptop.status !== "TERSEDIA") {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} tidak tersedia (status: ${laptop.status}).`
      };
    }
    if (hasLaptopScheduleConflict(
      id,
      startIso,
      endIso,
      params.loans,
      params.loanDetails,
      void 0,
      params.requests
    )) {
      return {
        valid: false,
        error: `Laptop ${laptop.kode_inventaris} memiliki benturan jadwal peminjaman pada jam tersebut.`
      };
    }
  }
  return { valid: true };
}
function canCancelRequest(request, user) {
  if (request.status_pengajuan !== "MENUNGGU_PERSETUJUAN") {
    return false;
  }
  if (user.role_code === "SUPER_ADMIN") return true;
  if (user.role_code === "PEMINJAM") {
    return Boolean(user.peminjam_id && user.peminjam_id === request.peminjam_id);
  }
  return false;
}
function canDeleteBorrower(peminjamId, requests, loans) {
  const hasRequest = requests.some((r) => r.peminjam_id === peminjamId);
  const hasLoan = loans.some((l) => l.peminjam_id === peminjamId);
  if (hasRequest || hasLoan) {
    return {
      allowed: false,
      reason: "Peminjam tidak dapat dihapus karena masih memiliki riwayat pengajuan atau transaksi peminjaman. Gunakan tombol Nonaktifkan jika sudah tidak aktif."
    };
  }
  return { allowed: true };
}
function canDeleteLaptop(params) {
  const { laptop, requests, loanDetails, returnDetails, maintenances } = params;
  if (laptop.status === "DIPESAN" || laptop.status === "DIPINJAM") {
    return {
      allowed: false,
      reason: `Laptop ${laptop.kode_inventaris} tidak dapat dihapus karena sedang berstatus ${laptop.status}.`
    };
  }
  const hasLoanDetail = loanDetails.some((d) => d.laptop_id === laptop.laptop_id);
  const hasReturnDetail = returnDetails.some((rd) => rd.laptop_id === laptop.laptop_id);
  const hasMaintenance = maintenances.some((m) => m.laptop_id === laptop.laptop_id);
  const hasActiveRequest = requests.some((req) => {
    if (req.status_pengajuan !== "MENUNGGU_PERSETUJUAN" && req.status_pengajuan !== "DISETUJUI") {
      return false;
    }
    return safeJsonParse(req.laptop_pilihan_ids_json, []).includes(laptop.laptop_id);
  });
  if (hasLoanDetail || hasReturnDetail || hasMaintenance || hasActiveRequest) {
    return {
      allowed: false,
      reason: "Laptop tidak dapat dihapus karena sudah tercatat pada pengajuan aktif, peminjaman, pengembalian, atau riwayat pemeliharaan. Gunakan tombol Nonaktifkan jika perangkat sudah tidak dipakai."
    };
  }
  return { allowed: true };
}
var ROLE_PERMISSION_MAP = {
  SUPER_ADMIN: [
    "VIEW_ALL_UNITS",
    "MANAGE_USERS",
    "MANAGE_SETTINGS",
    "MANAGE_DATABASE",
    "VIEW_LOGS",
    "MANAGE_INVENTORY",
    "MANAGE_BORROWERS",
    "APPROVE_REQUESTS",
    "HANDOVER_LOAN",
    "PROCESS_RETURN",
    "MANAGE_MAINTENANCE",
    "VIEW_REPORTS",
    "CREATE_REQUEST"
  ],
  PETUGAS: [
    "VIEW_LOGS",
    "MANAGE_INVENTORY",
    "MANAGE_BORROWERS",
    "APPROVE_REQUESTS",
    "HANDOVER_LOAN",
    "PROCESS_RETURN",
    "MANAGE_MAINTENANCE",
    "VIEW_REPORTS"
  ],
  PEMINJAM: ["CREATE_REQUEST"]
};
function checkPermission(roleCode, unitAkses, action, targetUnit) {
  const allowedActions = ROLE_PERMISSION_MAP[roleCode] ?? [];
  if (!allowedActions.includes(action)) {
    return false;
  }
  if (roleCode === "SUPER_ADMIN" || unitAkses === "SEMUA" || !targetUnit) {
    return true;
  }
  return unitAkses === targetUnit;
}
function computeLoanStatusAfterReturn(items) {
  if (items.length === 0) return "SELESAI";
  const returnedCount = items.filter((item) => item.status_item === "DIKEMBALIKAN").length;
  if (returnedCount === 0) return "AKTIF";
  if (returnedCount < items.length) return "SEBAGIAN_DIKEMBALIKAN";
  return "SELESAI";
}
function validateDatabaseIntegrity(workbook) {
  const issues = [];
  const summary = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    const rows = workbook.sheets[schema.name];
    const headers = workbook.headers?.[schema.name];
    if (!Array.isArray(rows)) {
      issues.push({
        severity: "ERROR",
        worksheet: schema.name,
        message: `Worksheet ${schema.name} tidak ditemukan atau format tidak valid.`
      });
      summary[schema.name] = 0;
      continue;
    }
    summary[schema.name] = rows.length;
    if (!Array.isArray(headers) || headers.join("|") !== schema.columns.join("|")) {
      issues.push({
        severity: "ERROR",
        worksheet: schema.name,
        message: `Header kolom worksheet ${schema.name} tidak sesuai skema standar.`
      });
    }
    const seenKeys = /* @__PURE__ */ new Set();
    for (const row of rows) {
      const pk = String(row[schema.primaryKey] ?? "").trim();
      if (!pk) {
        issues.push({
          severity: "ERROR",
          worksheet: schema.name,
          message: `Baris tanpa Primary Key (${schema.primaryKey}) ditemukan.`
        });
      } else if (seenKeys.has(pk)) {
        issues.push({
          severity: "ERROR",
          worksheet: schema.name,
          message: `Duplikasi Primary Key '${pk}' pada kolom ${schema.primaryKey}.`
        });
      } else {
        seenKeys.add(pk);
      }
    }
  }
  const invCodes = /* @__PURE__ */ new Set();
  for (const laptop of workbook.sheets.LAPTOP) {
    const code = laptop.kode_inventaris.trim().toUpperCase();
    if (!code) {
      issues.push({ severity: "ERROR", worksheet: "LAPTOP", message: `Laptop ${laptop.laptop_id} belum memiliki kode_inventaris.` });
    } else if (invCodes.has(code)) {
      issues.push({ severity: "ERROR", worksheet: "LAPTOP", message: `Duplikasi kode_inventaris '${code}'.` });
    }
    invCodes.add(code);
  }
  const trxNumbers = /* @__PURE__ */ new Set();
  for (const loan of workbook.sheets.PEMINJAMAN) {
    const trx = loan.nomor_transaksi.trim().toUpperCase();
    if (trxNumbers.has(trx)) {
      issues.push({ severity: "ERROR", worksheet: "PEMINJAMAN", message: `Duplikasi nomor_transaksi '${trx}'.` });
    }
    trxNumbers.add(trx);
  }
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
      issues.push({ severity: "ERROR", worksheet: "USERS", message: `User ${u.user_id} merujuk role_id '${u.role_id}' yang tidak ada.` });
    }
  }
  for (const p of workbook.sheets.PEMINJAM) {
    if (p.user_id && !userIds.has(p.user_id)) {
      issues.push({ severity: "WARNING", worksheet: "PEMINJAM", message: `Peminjam ${p.peminjam_id} merujuk user_id '${p.user_id}' yang tidak ada.` });
    }
  }
  for (const req of workbook.sheets.PENGAJUAN) {
    if (!peminjamIds.has(req.peminjam_id)) {
      issues.push({ severity: "ERROR", worksheet: "PENGAJUAN", message: `Pengajuan ${req.pengajuan_id} merujuk peminjam_id '${req.peminjam_id}' yang tidak valid.` });
    }
  }
  for (const loan of workbook.sheets.PEMINJAMAN) {
    if (loan.pengajuan_id && !pengajuanIds.has(loan.pengajuan_id)) {
      issues.push({ severity: "ERROR", worksheet: "PEMINJAMAN", message: `Peminjaman ${loan.peminjaman_id} merujuk pengajuan_id '${loan.pengajuan_id}' yang tidak valid.` });
    }
    if (!peminjamIds.has(loan.peminjam_id)) {
      issues.push({ severity: "ERROR", worksheet: "PEMINJAMAN", message: `Peminjaman ${loan.peminjaman_id} merujuk peminjam_id '${loan.peminjam_id}' yang tidak valid.` });
    }
  }
  for (const d of workbook.sheets.DETAIL_PEMINJAMAN) {
    if (!peminjamanIds.has(d.peminjaman_id)) {
      issues.push({ severity: "ERROR", worksheet: "DETAIL_PEMINJAMAN", message: `Detail ${d.detail_peminjaman_id} merujuk peminjaman_id '${d.peminjaman_id}' yang tidak valid.` });
    }
    if (!laptopIds.has(d.laptop_id)) {
      issues.push({ severity: "ERROR", worksheet: "DETAIL_PEMINJAMAN", message: `Detail ${d.detail_peminjaman_id} merujuk laptop_id '${d.laptop_id}' yang tidak valid.` });
    }
  }
  for (const ret of workbook.sheets.PENGEMBALIAN) {
    if (!peminjamanIds.has(ret.peminjaman_id)) {
      issues.push({ severity: "ERROR", worksheet: "PENGEMBALIAN", message: `Pengembalian ${ret.pengembalian_id} merujuk peminjaman_id '${ret.peminjaman_id}' yang tidak valid.` });
    }
  }
  for (const rd of workbook.sheets.DETAIL_PENGEMBALIAN) {
    if (!pengembalianIds.has(rd.pengembalian_id)) {
      issues.push({ severity: "ERROR", worksheet: "DETAIL_PENGEMBALIAN", message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk pengembalian_id '${rd.pengembalian_id}' yang tidak valid.` });
    }
    if (!detailPeminjamanIds.has(rd.detail_peminjaman_id)) {
      issues.push({ severity: "ERROR", worksheet: "DETAIL_PENGEMBALIAN", message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk detail_peminjaman_id '${rd.detail_peminjaman_id}' yang tidak valid.` });
    }
    if (!laptopIds.has(rd.laptop_id)) {
      issues.push({ severity: "ERROR", worksheet: "DETAIL_PENGEMBALIAN", message: `Detail pengembalian ${rd.detail_pengembalian_id} merujuk laptop_id '${rd.laptop_id}' yang tidak valid.` });
    }
  }
  for (const m of workbook.sheets.PEMELIHARAAN) {
    if (!laptopIds.has(m.laptop_id)) {
      issues.push({ severity: "ERROR", worksheet: "PEMELIHARAAN", message: `Pemeliharaan ${m.pemeliharaan_id} merujuk laptop_id '${m.laptop_id}' yang tidak valid.` });
    }
  }
  for (const r of workbook.sheets.RIWAYAT_STATUS) {
    if (!laptopIds.has(r.laptop_id)) {
      issues.push({ severity: "ERROR", worksheet: "RIWAYAT_STATUS", message: `Riwayat ${r.riwayat_id} merujuk laptop_id '${r.laptop_id}' yang tidak valid.` });
    }
  }
  const activeAllocatedLaptopIds = /* @__PURE__ */ new Set();
  const activeLoanIdSet = new Set(
    workbook.sheets.PEMINJAMAN.filter(
      (l) => l.status_transaksi === "AKTIF" || l.status_transaksi === "SEBAGIAN_DIKEMBALIKAN"
    ).map((l) => l.peminjaman_id)
  );
  for (const d of workbook.sheets.DETAIL_PEMINJAMAN) {
    if (activeLoanIdSet.has(d.peminjaman_id) && d.status_item !== "DIKEMBALIKAN") {
      activeAllocatedLaptopIds.add(d.laptop_id);
    }
  }
  for (const l of workbook.sheets.LAPTOP) {
    if (activeAllocatedLaptopIds.has(l.laptop_id) && l.status === "TERSEDIA") {
      issues.push({
        severity: "WARNING",
        worksheet: "LAPTOP",
        message: `Laptop ${l.kode_inventaris} memiliki transaksi aktif tetapi berstatus TERSEDIA.`
      });
    }
  }
  const totalRecords = Object.values(summary).reduce((acc, n) => acc + n, 0);
  return {
    valid: issues.filter((i) => i.severity === "ERROR").length === 0,
    checked_at: (/* @__PURE__ */ new Date()).toISOString(),
    worksheet_count: WORKSHEET_SCHEMAS.length,
    total_records: totalRecords,
    issues,
    summary
  };
}
function escapeXml(value) {
  const str = String(value ?? "");
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function buildSpreadsheetMLWorkbook(sheets) {
  const worksheetXml = sheets.map((sheet) => {
    const safeName = escapeXml(sheet.name.slice(0, 31));
    const headerRow = `<Row ss:StyleID="Header">${sheet.columns.map((col) => `<Cell><Data ss:Type="String">${escapeXml(col)}</Data></Cell>`).join("")}</Row>`;
    const dataRows = sheet.rows.map((row) => {
      const cells = sheet.columns.map((col) => {
        const rawVal = row[col];
        if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
          return `<Cell><Data ss:Type="Number">${rawVal}</Data></Cell>`;
        }
        return `<Cell><Data ss:Type="String">${escapeXml(
          typeof rawVal === "object" && rawVal !== null ? JSON.stringify(rawVal) : rawVal ?? ""
        )}</Data></Cell>`;
      }).join("");
      return `<Row>${cells}</Row>`;
    }).join("");
    return `<Worksheet ss:Name="${safeName}"><Table>${headerRow}${dataRows}</Table></Worksheet>`;
  }).join("");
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
function searchPublicBorrowers(borrowers, query, limit = 15) {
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
    kelas_jabatan: b.kelas_jabatan
  }));
}
function buildAutoCreatedWorkbookPlan(input) {
  const { mode, existing, defaults, now } = input;
  const headers = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }
  const existingSheets = existing?.sheets;
  const preservedAdmins = Array.isArray(existingSheets?.USERS) ? existingSheets.USERS.filter((u) => u.role_id === "ROL-ADMIN") : [];
  let workbook;
  if (mode === "fresh_reset") {
    const preservedGasSettings = Array.isArray(existingSheets?.PENGATURAN) ? existingSheets.PENGATURAN.filter((s) => String(s.kunci ?? "").startsWith("GAS_")).map((s) => ({ ...s })) : [];
    const resetSettings = defaults.settings.map((s) => ({ ...s }));
    for (const gs of preservedGasSettings) {
      if (!resetSettings.some((s) => s.kunci === gs.kunci)) {
        resetSettings.push(gs);
      }
    }
    workbook = {
      meta: {
        spreadsheet_name: "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH",
        schema_version: "1.0.0",
        timezone: "Asia/Jakarta",
        initialized_at: now,
        last_updated_at: now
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
        NOTIFIKASI: []
      }
    };
  } else {
    const existingSettings = Array.isArray(existingSheets?.PENGATURAN) ? existingSheets.PENGATURAN.map((s) => ({ ...s })) : [];
    for (const defSetting of defaults.settings) {
      if (!existingSettings.some((s) => s.kunci === defSetting.kunci)) {
        existingSettings.push({ ...defSetting });
      }
    }
    workbook = {
      meta: {
        spreadsheet_name: existing?.meta?.spreadsheet_name || "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH",
        schema_version: existing?.meta?.schema_version || "1.0.0",
        timezone: existing?.meta?.timezone || "Asia/Jakarta",
        initialized_at: existing?.meta?.initialized_at || now,
        last_updated_at: now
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
        NOTIFIKASI: Array.isArray(existingSheets?.NOTIFIKASI) ? existingSheets.NOTIFIKASI.map((x) => ({ ...x })) : []
      }
    };
  }
  const summary = {};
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
    summary
  };
}
function validateGasWebAppUrl(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    return { valid: true, normalized: "" };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Format URL Web App Google Apps Script tidak valid." };
  }
  if (parsed.protocol !== "https:") {
    return { valid: false, error: "URL Web App Google Apps Script wajib menggunakan protokol HTTPS." };
  }
  const host = parsed.hostname.toLowerCase();
  const isGoogleScriptHost = host === "script.google.com" || host === "script.googleusercontent.com";
  if (!isGoogleScriptHost) {
    return {
      valid: false,
      error: "Host URL harus berasal dari script.google.com atau script.googleusercontent.com."
    };
  }
  if (host === "script.google.com" && !parsed.pathname.startsWith("/macros/") && !parsed.pathname.startsWith("/a/")) {
    return {
      valid: false,
      error: "URL Web App Google Apps Script harus berformat https://script.google.com/macros/s/.../exec."
    };
  }
  if (parsed.pathname.endsWith("/dev")) {
    return {
      valid: false,
      error: "Gunakan URL Web App produksi yang berakhiran /exec (bukan URL uji /dev)."
    };
  }
  return { valid: true, normalized: parsed.toString() };
}
var GAS_PASSWORD_MASK = "[TERENKRIPSI_SERVER]";
var GAS_TOKEN_MASK = "[TOKEN_TERENKRIPSI_SERVER]";
function buildGasExportPayload(wb) {
  const sheets = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    const rawRows = wb.sheets[schema.name] ?? [];
    sheets[schema.name] = rawRows.map((row) => {
      if (schema.name === "USERS") {
        return { ...row, password_hash: GAS_PASSWORD_MASK };
      }
      if (schema.name === "PENGATURAN" && row.kunci === "GAS_SYNC_TOKEN") {
        return { ...row, nilai: GAS_TOKEN_MASK };
      }
      return { ...row };
    });
  }
  return {
    meta: wb.meta,
    schemas: WORKSHEET_SCHEMAS.map((s) => ({ name: s.name, columns: [...s.columns] })),
    sheets
  };
}
function computeGasSyncDigest(sheets) {
  const canonical = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    const rawList = Array.isArray(sheets[schema.name]) ? sheets[schema.name] : [];
    const normalizedRows = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const src = item;
      if (schema.name === "PENGATURAN" && String(src.kunci ?? "").startsWith("GAS_")) {
        continue;
      }
      if (schema.name === "LOG_AKTIVITAS" && String(src.target_id ?? "") === "GAS_BRIDGE") {
        continue;
      }
      const clean = {};
      for (const col of schema.columns) {
        if (schema.name === "USERS" && col === "password_hash") {
          continue;
        }
        clean[col] = src[col] !== void 0 && src[col] !== null ? src[col] : "";
      }
      normalizedRows.push(clean);
    }
    canonical[schema.name] = normalizedRows;
  }
  return JSON.stringify(canonical);
}
function mergeGasImportedWorkbook(params) {
  const { existing, incomingSheets, now } = params;
  if (!incomingSheets || typeof incomingSheets !== "object") {
    return { error: "Payload sheets dari Google Spreadsheet tidak valid." };
  }
  const headers = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }
  const existingUsersById = new Map(existing.sheets.USERS.map((u) => [u.user_id, u]));
  const existingGasSettings = existing.sheets.PENGATURAN.filter((p) => String(p.kunci ?? "").startsWith("GAS_"));
  const nextSheets = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    const incomingRaw = incomingSheets[schema.name];
    if (!Array.isArray(incomingRaw)) {
      nextSheets[schema.name] = [...existing.sheets[schema.name]];
      continue;
    }
    const normalizedRows = incomingRaw.filter((item) => Boolean(item && typeof item === "object")).map((row) => {
      const clean = {};
      for (const col of schema.columns) {
        clean[col] = row[col] !== void 0 && row[col] !== null ? row[col] : "";
      }
      if (schema.name === "USERS") {
        const userId = String(clean.user_id ?? "");
        const prevUser = existingUsersById.get(userId);
        const incomingHash = String(clean.password_hash ?? "").trim();
        if ((!incomingHash || incomingHash === GAS_PASSWORD_MASK) && prevUser) {
          clean.password_hash = prevUser.password_hash;
        }
      }
      if (schema.name === "PENGATURAN") {
        const key = String(clean.kunci ?? "");
        const prevSetting = existingGasSettings.find((s) => s.kunci === key);
        if (key.startsWith("GAS_") && prevSetting) {
          clean.nilai = prevSetting.nilai;
          clean.updated_at = prevSetting.updated_at;
          clean.updated_by = prevSetting.updated_by;
        }
      }
      return clean;
    });
    if (schema.name === "PENGATURAN") {
      for (const gs of existingGasSettings) {
        if (!normalizedRows.some((r) => String(r.kunci ?? "") === gs.kunci)) {
          normalizedRows.push({ ...gs });
        }
      }
    }
    nextSheets[schema.name] = normalizedRows;
  }
  const candidate = {
    meta: {
      ...existing.meta,
      last_updated_at: now
    },
    headers,
    sheets: nextSheets
  };
  const report = validateDatabaseIntegrity(candidate);
  if (!report.valid) {
    const topIssues = report.issues.filter((i) => i.severity === "ERROR").slice(0, 3).map((i) => `${i.worksheet}: ${i.message}`).join("; ");
    return {
      error: `Validasi integritas data Google Spreadsheet gagal: ${topIssues}`,
      report
    };
  }
  return { workbook: candidate, report };
}
function generateGoogleAppsScriptCode(params) {
  const cleanUrl = String(params.appBaseUrl ?? "").replace(/\/+$/, "");
  const safeToken = String(params.syncToken ?? "");
  const spreadsheetName = params.spreadsheetName || "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH";
  const schemaLines = WORKSHEET_SCHEMAS.map(
    (s) => `  { name: '${s.name}', columns: ${JSON.stringify(s.columns)} }`
  ).join(",\n");
  return `/**
 * GOOGLE APPS SCRIPT CONNECTOR \u2014 KATALOG PEMINJAMAN LAPTOP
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

// src/server/apiRoutes.ts
import fs2 from "node:fs";

// src/server/spreadsheetDb.ts
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// data/gas-connector-config.json
var gas_connector_config_default = {
  syncToken: "4a64f8c809e08e4c046590bf78c245956cc72a52ed8d1203",
  webAppUrl: "https://script.google.com/macros/s/AKfycbzJ-yoYbgLmIu8vIhrvzHUD10sqR2f27ssarJ536xt0wGjK3IWnl5FqowZee9ol6qb_/exec",
  autoSync: true,
  lastSyncAt: "2026-12-09T15:29:56.214Z",
  updatedAt: "2026-12-10T15:31:46.543Z"
};

// data/DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json
var DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH_default = {
  meta: {
    spreadsheet_name: "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH",
    schema_version: "1.0.0",
    timezone: "Asia/Jakarta",
    initialized_at: "2026-12-07T14:09:29.005Z",
    last_updated_at: "2026-12-10T15:31:26.536Z"
  },
  headers: {
    USERS: [
      "user_id",
      "username",
      "nama_lengkap",
      "email",
      "password_hash",
      "role_id",
      "unit_akses",
      "status_aktif",
      "failed_attempts",
      "locked_until",
      "last_login",
      "created_at",
      "updated_at"
    ],
    ROLES: [
      "role_id",
      "kode_role",
      "nama_role",
      "deskripsi",
      "permissions_json",
      "is_active"
    ],
    PEMINJAM: [
      "peminjam_id",
      "user_id",
      "nomor_induk",
      "nama_lengkap",
      "unit_pendidikan",
      "tipe_peminjam",
      "kelas_jabatan",
      "status_aktif",
      "created_at"
    ],
    LAPTOP: [
      "laptop_id",
      "kode_inventaris",
      "merek",
      "model",
      "nomor_seri",
      "prosesor",
      "ram",
      "penyimpanan",
      "ukuran_layar",
      "sistem_operasi",
      "tahun_pembelian",
      "kategori_id",
      "lokasi_id",
      "unit_kepemilikan",
      "kondisi",
      "status",
      "foto_url",
      "aksesori_json",
      "catatan",
      "is_deleted",
      "created_at",
      "updated_at"
    ],
    KATEGORI: [
      "kategori_id",
      "kode_kategori",
      "nama_kategori",
      "deskripsi",
      "is_active"
    ],
    LOKASI: [
      "lokasi_id",
      "kode_lokasi",
      "nama_lokasi",
      "unit_pendidikan",
      "gedung_ruang",
      "penanggung_jawab",
      "is_active"
    ],
    PENGAJUAN: [
      "pengajuan_id",
      "nomor_pengajuan",
      "peminjam_id",
      "unit_pendidikan",
      "kelas_jabatan",
      "mata_pelajaran",
      "keperluan",
      "tanggal_peminjaman",
      "mulai_dari_jam",
      "sampai_jam",
      "jumlah_laptop",
      "laptop_pilihan_ids_json",
      "keterangan",
      "status_pengajuan",
      "diproses_oleh",
      "waktu_proses",
      "catatan_persetujuan",
      "idempotency_key",
      "created_at",
      "updated_at"
    ],
    PEMINJAMAN: [
      "peminjaman_id",
      "nomor_transaksi",
      "pengajuan_id",
      "peminjam_id",
      "unit_pendidikan",
      "tanggal_serah_terima",
      "tanggal_rencana_kembali",
      "petugas_serah_id",
      "nama_guru_mapel",
      "kelengkapan_serah_json",
      "catatan_serah",
      "status_transaksi",
      "idempotency_key",
      "created_at",
      "updated_at"
    ],
    DETAIL_PEMINJAMAN: [
      "detail_peminjaman_id",
      "peminjaman_id",
      "laptop_id",
      "kode_inventaris",
      "kondisi_saat_dipinjam",
      "kelengkapan_json",
      "status_item",
      "created_at"
    ],
    PENGEMBALIAN: [
      "pengembalian_id",
      "nomor_pengembalian",
      "peminjaman_id",
      "tanggal_pengembalian",
      "petugas_penerima_id",
      "status_pengembalian",
      "catatan_umum",
      "idempotency_key",
      "created_at"
    ],
    DETAIL_PENGEMBALIAN: [
      "detail_pengembalian_id",
      "pengembalian_id",
      "detail_peminjaman_id",
      "laptop_id",
      "kondisi_saat_kembali",
      "kelengkapan_kembali_json",
      "status_pemeriksaan",
      "ada_kerusakan",
      "catatan_kerusakan",
      "foto_kondisi_url",
      "tindak_lanjut_status",
      "created_at"
    ],
    PEMELIHARAAN: [
      "pemeliharaan_id",
      "kode_pemeliharaan",
      "laptop_id",
      "jenis_kerusakan",
      "tanggal_mulai",
      "teknisi",
      "tindakan_perbaikan",
      "biaya_idr",
      "status_perbaikan",
      "tanggal_selesai",
      "catatan",
      "created_by",
      "created_at",
      "updated_at"
    ],
    RIWAYAT_STATUS: [
      "riwayat_id",
      "laptop_id",
      "status_lama",
      "status_baru",
      "kondisi_lama",
      "kondisi_baru",
      "referensi_transaksi",
      "keterangan",
      "diubah_oleh",
      "waktu_perubahan"
    ],
    LOG_AKTIVITAS: [
      "log_id",
      "user_id",
      "username",
      "role",
      "aksi",
      "modul",
      "target_id",
      "detail",
      "waktu"
    ],
    PENGATURAN: [
      "kunci",
      "nilai",
      "kategori",
      "deskripsi",
      "updated_at",
      "updated_by"
    ],
    NOTIFIKASI: [
      "notifikasi_id",
      "user_id",
      "judul",
      "pesan",
      "tipe",
      "referensi_id",
      "sudah_dibaca",
      "created_at"
    ]
  },
  sheets: {
    USERS: [
      {
        user_id: "USR-261207-D12B16",
        username: "admin",
        nama_lengkap: "Administrator ICT Albashiroh",
        email: "admin@albashiroh.sch.id",
        password_hash: "f1b670fdde50865097ef6ebd0c8004d1:9a09401775e31f32ff449756a336ce44f7e584a4b2261770ee6506d8b667e0d8797574a1bac95ebfdbab3f9599cd244ab3110e1aa3dcb59b31d55c8dbcdc6013",
        role_id: "ROL-ADMIN",
        unit_akses: "SEMUA",
        status_aktif: true,
        failed_attempts: 0,
        locked_until: "",
        last_login: "2026-12-09T14:45:44.447Z",
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T14:45:44.447Z"
      },
      {
        user_id: "USR-PETUGAS-SMA",
        username: "petugas.sma",
        nama_lengkap: "Ustadzah Nadya (Petugas SMA)",
        email: "petugas.sma@albashiroh.sch.id",
        password_hash: "f1b670fdde50865097ef6ebd0c8004d1:9a09401775e31f32ff449756a336ce44f7e584a4b2261770ee6506d8b667e0d8797574a1bac95ebfdbab3f9599cd244ab3110e1aa3dcb59b31d55c8dbcdc6013",
        role_id: "ROL-PETUGAS",
        unit_akses: "SMA",
        status_aktif: true,
        failed_attempts: 0,
        locked_until: "",
        last_login: "",
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-07T14:14:36.276Z"
      },
      {
        user_id: "USR-PETUGAS-SMP",
        username: "petugas.smp",
        nama_lengkap: "Ustadzah Putri Nur (Petugas SMP)",
        email: "petugas.smp@albashiroh.sch.id",
        password_hash: "f1b670fdde50865097ef6ebd0c8004d1:9a09401775e31f32ff449756a336ce44f7e584a4b2261770ee6506d8b667e0d8797574a1bac95ebfdbab3f9599cd244ab3110e1aa3dcb59b31d55c8dbcdc6013",
        role_id: "ROL-PETUGAS",
        unit_akses: "SMP",
        status_aktif: true,
        failed_attempts: 0,
        locked_until: "",
        last_login: "2026-12-09T13:50:25.298Z",
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:50:25.298Z"
      },
      {
        user_id: "USR-PEMINJAM-SMA",
        username: "guru.sma",
        nama_lengkap: "Ustadz Ahmad Fauzi, S.Kom",
        email: "guru.sma@albashiroh.sch.id",
        password_hash: "f1b670fdde50865097ef6ebd0c8004d1:9a09401775e31f32ff449756a336ce44f7e584a4b2261770ee6506d8b667e0d8797574a1bac95ebfdbab3f9599cd244ab3110e1aa3dcb59b31d55c8dbcdc6013",
        role_id: "ROL-PEMINJAM",
        unit_akses: "SMA",
        status_aktif: true,
        failed_attempts: 0,
        locked_until: "",
        last_login: "",
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-07T14:14:36.276Z"
      },
      {
        user_id: "USR-PEMINJAM-SMP",
        username: "guru.smp",
        nama_lengkap: "Ustadzah Siti Aminah, S.Pd",
        email: "guru.smp@albashiroh.sch.id",
        password_hash: "f1b670fdde50865097ef6ebd0c8004d1:9a09401775e31f32ff449756a336ce44f7e584a4b2261770ee6506d8b667e0d8797574a1bac95ebfdbab3f9599cd244ab3110e1aa3dcb59b31d55c8dbcdc6013",
        role_id: "ROL-PEMINJAM",
        unit_akses: "SMP",
        status_aktif: true,
        failed_attempts: 0,
        locked_until: "",
        last_login: "",
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-07T14:14:36.276Z"
      }
    ],
    ROLES: [
      {
        role_id: "ROL-ADMIN",
        kode_role: "SUPER_ADMIN",
        nama_role: "Super Admin",
        deskripsi: "Akses penuh seluruh unit SMP & SMA, manajemen pengguna, database, dan pengaturan.",
        permissions_json: '["ALL"]',
        is_active: true
      },
      {
        role_id: "ROL-PETUGAS",
        kode_role: "PETUGAS",
        nama_role: "Petugas Inventaris",
        deskripsi: "Pengelolaan inventaris laptop, persetujuan pengajuan, serah terima, pengembalian, dan pemeliharaan.",
        permissions_json: '["INVENTORY","APPROVAL","LOAN","RETURN","MAINTENANCE","REPORTS"]',
        is_active: true
      },
      {
        role_id: "ROL-PEMINJAM",
        kode_role: "PEMINJAM",
        nama_role: "Peminjam (Guru / Staf / Siswa)",
        deskripsi: "Melihat katalog laptop, mengajukan peminjaman, dan memantau riwayat peminjaman pribadi.",
        permissions_json: '["CATALOG","REQUEST","MY_LOANS"]',
        is_active: true
      }
    ],
    PEMINJAM: [
      {
        peminjam_id: "PMJ-SMA-01",
        user_id: "USR-PEMINJAM-SMA",
        nomor_induk: "G-SMA-014",
        nama_lengkap: "Ustadz Ahmad Fauzi, S.Kom",
        unit_pendidikan: "SMA",
        tipe_peminjam: "GURU",
        kelas_jabatan: "Guru Informatika SMA",
        status_aktif: true,
        created_at: "2026-12-07T14:14:36.276Z"
      },
      {
        peminjam_id: "PMJ-SMP-01",
        user_id: "USR-PEMINJAM-SMP",
        nomor_induk: "G-SMP-009",
        nama_lengkap: "Ustadzah Siti Aminah, S.Pd",
        unit_pendidikan: "SMP",
        tipe_peminjam: "GURU",
        kelas_jabatan: "Wali Kelas 8A SMP",
        status_aktif: true,
        created_at: "2026-12-07T14:14:36.276Z"
      },
      {
        peminjam_id: "PMJ-SMA-02",
        user_id: "",
        nomor_induk: "S-SMA-2026-041",
        nama_lengkap: "Muhammad Rayhan Pratama",
        unit_pendidikan: "SMA",
        tipe_peminjam: "SISWA",
        kelas_jabatan: "XI IPA 1",
        status_aktif: true,
        created_at: "2026-12-07T14:14:36.276Z"
      }
    ],
    LAPTOP: [
      {
        laptop_id: "LPT-DEMO-01",
        kode_inventaris: "LPT-SMP-001",
        merek: "Notebook/Zyrex 1",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN001",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-02",
        kode_inventaris: "LPT-SMP-002",
        merek: "Notebook/Zyrex 2",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN002",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-03",
        kode_inventaris: "LPT-SMP-003",
        merek: "Notebook/Zyrex 3",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN003",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-04",
        kode_inventaris: "LPT-SMP-004",
        merek: "Notebook/Zyrex 4",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN004",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-05",
        kode_inventaris: "LPT-SMP-005",
        merek: "Notebook/Zyrex 5",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN005",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-06",
        kode_inventaris: "LPT-SMP-006",
        merek: "Notebook/Zyrex 6",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN006",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-07",
        kode_inventaris: "LPT-SMP-007",
        merek: "Notebook/Zyrex 7",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN007",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-08",
        kode_inventaris: "LPT-SMP-008",
        merek: "Notebook/Zyrex 8",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN008",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-09",
        kode_inventaris: "LPT-SMP-009",
        merek: "Notebook/Zyrex 9",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN009",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-10",
        kode_inventaris: "LPT-SMP-010",
        merek: "Notebook/Zyrex 10",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN010",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-11",
        kode_inventaris: "LPT-SMP-011",
        merek: "Notebook/Zyrex 11",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN011",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-12",
        kode_inventaris: "LPT-SMP-012",
        merek: "Notebook/Zyrex 12",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN012",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-13",
        kode_inventaris: "LPT-SMP-013",
        merek: "Notebook/Zyrex 13",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN013",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-14",
        kode_inventaris: "LPT-SMP-014",
        merek: "Notebook/Zyrex 14",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN014",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-15",
        kode_inventaris: "LPT-SMP-015",
        merek: "Notebook/Zyrex 15",
        model: "Sekolah (Bantuan Pemerintah)",
        nomor_seri: "NXH9GSN015",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2024,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-16",
        kode_inventaris: "LPT-SMP-016",
        merek: "Lenovo",
        model: "Fahda (11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-17",
        kode_inventaris: "LPT-SMP-017",
        merek: "NEC",
        model: "Kinan(11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-18",
        kode_inventaris: "LPT-SMP-018",
        merek: "DELL",
        model: "Bul-Bin (12)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-19",
        kode_inventaris: "LPT-SMP-019",
        merek: "Lenovo Thinkpad",
        model: "Fara(11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-20",
        kode_inventaris: "LPT-SMP-020",
        merek: "HP",
        model: "Fitria(9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-21",
        kode_inventaris: "LPT-SMP-021",
        merek: "Lenovo",
        model: "Aulia(9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-22",
        kode_inventaris: "LPT-SMP-022",
        merek: "Asus",
        model: "Hilma(9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-23",
        kode_inventaris: "LPT-SMP-023",
        merek: "Macbook",
        model: "Lyna(7)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-24",
        kode_inventaris: "LPT-SMP-024",
        merek: "HP",
        model: "Asma(11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-25",
        kode_inventaris: "LPT-SMP-025",
        merek: "Lenovo",
        model: "Athar(11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-26",
        kode_inventaris: "LPT-SMP-026",
        merek: "Macbook",
        model: "Hilmi(8)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-27",
        kode_inventaris: "LPT-SMP-027",
        merek: "HP",
        model: "Iqbal(8)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-28",
        kode_inventaris: "LPT-SMP-028",
        merek: "Lenovo",
        model: "Naufal(8)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-29",
        kode_inventaris: "LPT-SMP-029",
        merek: "Asus",
        model: "Nawwaf(8)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-30",
        kode_inventaris: "LPT-SMP-030",
        merek: "Asus",
        model: "MM(11)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-31",
        kode_inventaris: "LPT-SMP-031",
        merek: "HP",
        model: "Farhan(9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-32",
        kode_inventaris: "LPT-SMP-032",
        merek: "Asus",
        model: "Jagad(9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-33",
        kode_inventaris: "LPT-SMP-033",
        merek: "asus",
        model: "fia (9)",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      },
      {
        laptop_id: "LPT-DEMO-34",
        kode_inventaris: "LPT-SMP-034",
        merek: "asus",
        model: "hasna",
        nomor_seri: "",
        prosesor: "",
        ram: "",
        penyimpanan: "",
        ukuran_layar: "",
        sistem_operasi: "",
        tahun_pembelian: 0,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: '["Charger USB-C 65W","Tas Laptop","Mouse Wireless"]',
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: "2026-12-07T14:14:36.276Z",
        updated_at: "2026-12-09T13:55:13.122Z"
      }
    ],
    KATEGORI: [
      {
        kategori_id: "KAT-01",
        kode_kategori: "ULT",
        nama_kategori: "Ultrabook Produktivitas",
        deskripsi: "Laptop ringan untuk guru, presentasi, dan administrasi pembelajaran.",
        is_active: true
      },
      {
        kategori_id: "KAT-02",
        kode_kategori: "REG",
        nama_kategori: "Laptop Pembelajaran Reguler",
        deskripsi: "Laptop standar untuk praktikum informatika, ANBK, dan ujian berbasis komputer.",
        is_active: true
      },
      {
        kategori_id: "KAT-03",
        kode_kategori: "EDU",
        nama_kategori: "Classroom Chromebook / Edu",
        deskripsi: "Perangkat kelas ringkas dan tahan benturan untuk siswa SMP/SMA.",
        is_active: true
      },
      {
        kategori_id: "KAT-04",
        kode_kategori: "MM",
        nama_kategori: "Laptop Desain & Multimedia",
        deskripsi: "Laptop spesifikasi tinggi untuk editing, desain grafis, dan pemrograman.",
        is_active: true
      }
    ],
    LOKASI: [
      {
        lokasi_id: "LOK-SMP-01",
        kode_lokasi: "SMP-RM",
        nama_lokasi: "Ruang Multimedia SMP IT",
        unit_pendidikan: "SMP",
        gedung_ruang: "Gedung Ibnu Sina Lt. 2",
        penanggung_jawab: "Koordinator Lab SMP",
        is_active: true
      },
      {
        lokasi_id: "LOK-SMP-02",
        kode_lokasi: "SMP-GURU",
        nama_lokasi: "Ruang Sarpras SMP IT",
        unit_pendidikan: "SMP",
        gedung_ruang: "Gedung Utama Lt. 1",
        penanggung_jawab: "Waka Sarpras SMP",
        is_active: true
      },
      {
        lokasi_id: "LOK-SMA-01",
        kode_lokasi: "SMA-LAB1",
        nama_lokasi: "Lab Komputer SMA IT",
        unit_pendidikan: "SMA",
        gedung_ruang: "Gedung Al-Khawarizmi Lt. 2",
        penanggung_jawab: "Koordinator Lab SMA",
        is_active: true
      },
      {
        lokasi_id: "LOK-SMA-02",
        kode_lokasi: "SMA-MM",
        nama_lokasi: "Ruang Multimedia SMA IT",
        unit_pendidikan: "SMA",
        gedung_ruang: "Gedung Al-Khawarizmi Lt. 1",
        penanggung_jawab: "Staf ICT SMA",
        is_active: true
      }
    ],
    PENGAJUAN: [],
    PEMINJAMAN: [],
    DETAIL_PEMINJAMAN: [],
    PENGEMBALIAN: [],
    DETAIL_PENGEMBALIAN: [],
    PEMELIHARAAN: [],
    RIWAYAT_STATUS: [],
    LOG_AKTIVITAS: [
      {
        log_id: "LOG-261209-CA5929",
        user_id: "GAS-BRIDGE",
        username: "google-apps-script",
        role: "INTEGRASI",
        aksi: "PULL_GOOGLE_SHEETS",
        modul: "DATABASE",
        target_id: "GAS_BRIDGE",
        detail: "Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (72 total baris).",
        waktu: "2026-12-09T15:29:56.216Z"
      },
      {
        log_id: "LOG-261209-0E3703",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGOUT",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Pengguna keluar dari sistem.",
        waktu: "2026-12-09T15:26:03.930Z"
      },
      {
        log_id: "LOG-261209-399E9A",
        user_id: "GAS-BRIDGE",
        username: "google-apps-script",
        role: "INTEGRASI",
        aksi: "PULL_GOOGLE_SHEETS",
        modul: "DATABASE",
        target_id: "GAS_BRIDGE",
        detail: "Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (70 total baris).",
        waktu: "2026-12-09T15:26:00.130Z"
      },
      {
        log_id: "LOG-261209-8EB6FC",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGIN",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Login berhasil (SUPER_ADMIN).",
        waktu: "2026-12-09T14:45:44.447Z"
      },
      {
        log_id: "LOG-261209-A7F5CB",
        user_id: "GAS-BRIDGE",
        username: "google-apps-script",
        role: "INTEGRASI",
        aksi: "PULL_GOOGLE_SHEETS",
        modul: "DATABASE",
        target_id: "GAS_BRIDGE",
        detail: "Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (68 total baris).",
        waktu: "2026-12-09T14:44:22.164Z"
      },
      {
        log_id: "LOG-261209-160149",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGOUT",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Pengguna keluar dari sistem.",
        waktu: "2026-12-09T14:44:00.892Z"
      },
      {
        log_id: "LOG-261209-F2E085",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGIN",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Login berhasil (SUPER_ADMIN).",
        waktu: "2026-12-09T14:42:49.525Z"
      },
      {
        log_id: "LOG-261209-1DA672",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGOUT",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Pengguna keluar dari sistem.",
        waktu: "2026-12-09T14:24:31.109Z"
      },
      {
        log_id: "LOG-261209-00E96A",
        user_id: "GAS-BRIDGE",
        username: "google-apps-script",
        role: "INTEGRASI",
        aksi: "PULL_GOOGLE_SHEETS",
        modul: "DATABASE",
        target_id: "GAS_BRIDGE",
        detail: "Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (64 total baris).",
        waktu: "2026-12-09T14:23:12.495Z"
      },
      {
        log_id: "LOG-261209-C7EE1D",
        user_id: "USR-261207-D12B16",
        username: "admin",
        role: "SUPER_ADMIN",
        aksi: "LOGIN",
        modul: "AUTH",
        target_id: "USR-261207-D12B16",
        detail: "Login berhasil (SUPER_ADMIN).",
        waktu: "2026-12-09T14:13:37.550Z"
      }
    ],
    PENGATURAN: [
      {
        kunci: "NAMA_INSTITUSI",
        nilai: "SMA & SMP IT ALBASHIROH TUREN",
        kategori: "IDENTITAS",
        deskripsi: "Nama resmi institusi pada header aplikasi, laporan, dan kartu bukti peminjaman.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "ALAMAT_INSTITUSI",
        nilai: "Jalan Tendean Ds. tanggung Kec. Turen Kab. Malang",
        kategori: "IDENTITAS",
        deskripsi: "Alamat resmi sekolah untuk kop laporan administrasi.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "MAX_LAPTOP_PER_PENGAJUAN",
        nilai: "10",
        kategori: "PEMINJAMAN",
        deskripsi: "Batas maksimal jumlah unit laptop dalam satu pengajuan peminjaman.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "MAX_DURASI_HARI",
        nilai: "7",
        kategori: "PEMINJAMAN",
        deskripsi: "Batas maksimal durasi peminjaman dalam hitungan hari.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "BATASI_PETUGAS_PER_UNIT",
        nilai: true,
        kategori: "AKSES",
        deskripsi: "Jika true, Petugas dengan unit SMP/SMA hanya dapat memproses unit masing-masing.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "ZONA_WAKTU",
        nilai: "Asia/Jakarta",
        kategori: "SISTEM",
        deskripsi: "Zona waktu standar operasional aplikasi.",
        updated_at: "2026-12-07T14:09:29.005Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "GAS_SYNC_TOKEN",
        nilai: "4a64f8c809e08e4c046590bf78c245956cc72a52ed8d1203",
        kategori: "INTEGRASI",
        deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
        updated_at: "2026-12-09T13:36:15.621Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "GAS_AUTO_SYNC",
        nilai: "true",
        kategori: "INTEGRASI",
        deskripsi: "Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).",
        updated_at: "2026-12-09T13:36:15.621Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "GAS_WEBAPP_URL",
        nilai: "https://script.google.com/macros/s/AKfycbzJ-yoYbgLmIu8vIhrvzHUD10sqR2f27ssarJ536xt0wGjK3IWnl5FqowZee9ol6qb_/exec",
        kategori: "INTEGRASI",
        deskripsi: "URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.",
        updated_at: "2026-12-09T13:36:15.621Z",
        updated_by: "SYSTEM"
      },
      {
        kunci: "GAS_LAST_SYNC_AT",
        nilai: "2026-12-09T15:29:56.214Z",
        kategori: "INTEGRASI",
        deskripsi: "Waktu sinkronisasi terakhir dengan Google Apps Script.",
        updated_at: "2026-12-09T15:29:56.214Z",
        updated_by: "AUTO_SYNC"
      }
    ],
    NOTIFIKASI: []
  }
};

// src/server/bundledData.ts
function getBundledWorkbookSnapshot() {
  if (!DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH_default || typeof DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH_default !== "object") {
    return null;
  }
  return structuredClone(DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH_default);
}
function getBundledGasConfigSnapshot() {
  if (!gas_connector_config_default || typeof gas_connector_config_default !== "object") {
    return null;
  }
  return { ...gas_connector_config_default };
}

// src/server/spreadsheetDb.ts
function resolveRepoDataDir() {
  let moduleDataDir = "";
  try {
    moduleDataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");
  } catch {
    moduleDataDir = "";
  }
  const candidates = [
    path.resolve(process.cwd(), "data"),
    path.resolve(process.cwd(), "..", "data"),
    "/var/task/data",
    ...moduleDataDir ? [moduleDataDir] : []
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}
var SERVERLESS_DATA_DIR = path.resolve(os.tmpdir(), "albashiroh-db");
function isDirectoryWritable(dir) {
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
function isServerlessRuntime() {
  if (Boolean(
    process.env.VERCEL || process.env.VERCEL_ENV || process.env.VERCEL_URL || process.env.AWS_LAMBDA_FUNCTION_NAME
  )) {
    return true;
  }
  return !isDirectoryWritable(resolveRepoDataDir());
}
function getDataDir() {
  return isServerlessRuntime() ? SERVERLESS_DATA_DIR : resolveRepoDataDir();
}
function getDbFilePath() {
  return path.resolve(getDataDir(), "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json");
}
function getXlsFilePath() {
  return path.resolve(getDataDir(), "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls");
}
function getGasConfigFilePath() {
  return path.resolve(getDataDir(), "gas-connector-config.json");
}
function getBackupDir() {
  return path.resolve(getDataDir(), "backups");
}
function seedServerlessDataDirIfNeeded() {
  const repoDataDir = resolveRepoDataDir();
  const dataDir = getDataDir();
  if (dataDir === repoDataDir) return;
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbDest = path.resolve(dataDir, "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json");
  if (!fs.existsSync(dbDest)) {
    let seededFromDisk = false;
    const dbSrc = path.resolve(repoDataDir, "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json");
    if (fs.existsSync(dbSrc)) {
      try {
        const raw = fs.readFileSync(dbSrc, "utf-8");
        const parsed = JSON.parse(raw);
        const bundled = getBundledWorkbookSnapshot();
        const diskLaptopCount = parsed?.sheets?.LAPTOP?.length ?? 0;
        const bundledLaptopCount = bundled?.sheets?.LAPTOP?.length ?? 0;
        if (diskLaptopCount > 0 || bundledLaptopCount === 0) {
          fs.writeFileSync(dbDest, raw, "utf-8");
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
          fs.writeFileSync(dbDest, JSON.stringify(bundled, null, 2), "utf-8");
        } catch {
        }
      }
    }
  }
  const gasDest = path.resolve(dataDir, "gas-connector-config.json");
  if (!fs.existsSync(gasDest)) {
    let gasSeeded = false;
    const gasSrc = path.resolve(repoDataDir, "gas-connector-config.json");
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
          fs.writeFileSync(gasDest, JSON.stringify(bundledGas, null, 2), "utf-8");
        } catch {
        }
      }
    }
  }
  const xlsDest = path.resolve(dataDir, "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls");
  if (!fs.existsSync(xlsDest)) {
    const xlsSrc = path.resolve(repoDataDir, "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls");
    if (fs.existsSync(xlsSrc)) {
      try {
        fs.copyFileSync(xlsSrc, xlsDest);
      } catch {
      }
    }
  }
}
var DEFAULT_GAS_WEBAPP_URL = process.env.GAS_WEBAPP_URL?.trim() || "https://script.google.com/macros/s/AKfycbzJ-yoYbgLmIu8vIhrvzHUD10sqR2f27ssarJ536xt0wGjK3IWnl5FqowZee9ol6qb_/exec";
var SESSION_TTL_MS = 8 * 60 * 60 * 1e3;
var fallbackProcessSessionKey = null;
var activeSessions = /* @__PURE__ */ new Map();
var revokedTokens = /* @__PURE__ */ new Set();
var changeListeners = /* @__PURE__ */ new Set();
var currentDbHash = "";
var currentDbUpdatedAt = "";
function computeContentHash(raw) {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);
}
function refreshHashFromDiskSync() {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) {
    return { hash: currentDbHash, updatedAt: currentDbUpdatedAt };
  }
  const raw = fs.readFileSync(dbFile, "utf-8");
  const hash = computeContentHash(raw);
  let updatedAt = currentDbUpdatedAt;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.meta?.last_updated_at) {
      updatedAt = parsed.meta.last_updated_at;
    }
  } catch {
  }
  currentDbHash = hash;
  currentDbUpdatedAt = updatedAt;
  return { hash, updatedAt };
}
function getDatabaseVersion() {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if ((!currentDbHash || isServerlessRuntime()) && fs.existsSync(dbFile)) {
    const { hash, updatedAt } = refreshHashFromDiskSync();
    return { version: hash, updatedAt };
  }
  return { version: currentDbHash, updatedAt: currentDbUpdatedAt };
}
function emitWorkbookChange(event) {
  for (const listener of changeListeners) {
    try {
      listener(event);
    } catch {
    }
  }
}
var lockQueue = Promise.resolve();
async function withLock(fn) {
  let release;
  const current = new Promise((resolve) => {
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
function generateId(prefix) {
  const now = /* @__PURE__ */ new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, "hex");
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}
function resolveSessionSecret() {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  const persisted = readPersistedGasFile();
  let seed = persisted?.syncToken?.trim() ?? "";
  if (!seed) {
    seedServerlessDataDirIfNeeded();
    const dbFile = getDbFilePath();
    if (fs.existsSync(dbFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(dbFile, "utf-8"));
        seed = parsed.sheets?.PENGATURAN?.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai?.trim() ?? "";
      } catch {
      }
    }
  }
  if (seed) {
    return crypto.createHmac("sha256", seed).update("albashiroh-session-key-v1").digest("hex");
  }
  if (!fallbackProcessSessionKey) {
    fallbackProcessSessionKey = crypto.randomBytes(32).toString("hex");
  }
  return fallbackProcessSessionKey;
}
function createSession(userId) {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = {
    uid: userId,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString("hex")
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", resolveSessionSecret()).update(payloadB64).digest("base64url");
  const token = `v1.${payloadB64}.${sig}`;
  activeSessions.set(token, { token, userId, expiresAt });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}
function verifySessionToken(token) {
  if (!token || revokedTokens.has(token)) return null;
  const entry = activeSessions.get(token);
  if (entry) {
    if (Date.now() > entry.expiresAt) {
      activeSessions.delete(token);
      return null;
    }
    return entry.userId;
  }
  if (!token.startsWith("v1.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = crypto.createHmac("sha256", resolveSessionSecret()).update(payloadB64).digest("base64url");
  const a = Buffer.from(sigB64, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    );
    if (!decoded.uid || typeof decoded.exp !== "number") return null;
    if (Date.now() > decoded.exp) return null;
    return decoded.uid;
  } catch {
    return null;
  }
}
function getSessionUser(token, wb) {
  if (!token) return null;
  const userId = verifySessionToken(token);
  if (!userId) return null;
  const user = wb.sheets.USERS.find((u) => u.user_id === userId && u.status_aktif);
  if (!user) return null;
  return toSafeUser(user, wb);
}
function revokeSession(token) {
  if (token) {
    activeSessions.delete(token);
    if (revokedTokens.size > 2e3) {
      revokedTokens.clear();
    }
    revokedTokens.add(token);
  }
}
function toSafeUser(user, wb) {
  const role = wb.sheets.ROLES.find((r) => r.role_id === user.role_id);
  const peminjam = wb.sheets.PEMINJAM.find((p) => p.user_id === user.user_id);
  return {
    user_id: user.user_id,
    username: user.username,
    nama_lengkap: user.nama_lengkap,
    email: user.email,
    role_id: user.role_id,
    role_code: role?.kode_role ?? "PEMINJAM",
    nama_role: role?.nama_role ?? "Peminjam",
    unit_akses: user.unit_akses,
    status_aktif: user.status_aktif,
    last_login: user.last_login,
    peminjam_id: peminjam?.peminjam_id
  };
}
function buildDefaultRoles() {
  return [
    {
      role_id: "ROL-ADMIN",
      kode_role: "SUPER_ADMIN",
      nama_role: "Super Admin",
      deskripsi: "Akses penuh seluruh unit SMP & SMA, manajemen pengguna, database, dan pengaturan.",
      permissions_json: JSON.stringify(["ALL"]),
      is_active: true
    },
    {
      role_id: "ROL-PETUGAS",
      kode_role: "PETUGAS",
      nama_role: "Petugas Inventaris",
      deskripsi: "Pengelolaan inventaris laptop, persetujuan pengajuan, serah terima, pengembalian, dan pemeliharaan.",
      permissions_json: JSON.stringify(["INVENTORY", "APPROVAL", "LOAN", "RETURN", "MAINTENANCE", "REPORTS"]),
      is_active: true
    },
    {
      role_id: "ROL-PEMINJAM",
      kode_role: "PEMINJAM",
      nama_role: "Peminjam (Guru / Staf / Siswa)",
      deskripsi: "Melihat katalog laptop, mengajukan peminjaman, dan memantau riwayat peminjaman pribadi.",
      permissions_json: JSON.stringify(["CATALOG", "REQUEST", "MY_LOANS"]),
      is_active: true
    }
  ];
}
function buildDefaultSettings(now) {
  return [
    {
      kunci: "NAMA_INSTITUSI",
      nilai: "SMA & SMP IT ALBASHIROH TUREN",
      kategori: "IDENTITAS",
      deskripsi: "Nama resmi institusi pada header aplikasi, laporan, dan kartu bukti peminjaman.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "ALAMAT_INSTITUSI",
      nilai: "Jl. Panglima Sudirman No. 45, Turen, Kab. Malang, Jawa Timur",
      kategori: "IDENTITAS",
      deskripsi: "Alamat resmi sekolah untuk kop laporan administrasi.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "MAX_LAPTOP_PER_PENGAJUAN",
      nilai: "10",
      kategori: "PEMINJAMAN",
      deskripsi: "Batas maksimal jumlah unit laptop dalam satu pengajuan peminjaman.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "MAX_DURASI_HARI",
      nilai: "7",
      kategori: "PEMINJAMAN",
      deskripsi: "Batas maksimal durasi peminjaman dalam hitungan hari.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "BATASI_PETUGAS_PER_UNIT",
      nilai: "true",
      kategori: "AKSES",
      deskripsi: "Jika true, Petugas dengan unit SMP/SMA hanya dapat memproses unit masing-masing.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "ZONA_WAKTU",
      nilai: "Asia/Jakarta",
      kategori: "SISTEM",
      deskripsi: "Zona waktu standar operasional aplikasi.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "GAS_WEBAPP_URL",
      nilai: DEFAULT_GAS_WEBAPP_URL,
      kategori: "INTEGRASI",
      deskripsi: "URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.",
      updated_at: now,
      updated_by: "SYSTEM"
    },
    {
      kunci: "GAS_AUTO_SYNC",
      nilai: "true",
      kategori: "INTEGRASI",
      deskripsi: "Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).",
      updated_at: now,
      updated_by: "SYSTEM"
    }
  ];
}
function buildDefaultCategories() {
  return [
    {
      kategori_id: "KAT-01",
      kode_kategori: "ULT",
      nama_kategori: "Ultrabook Produktivitas",
      deskripsi: "Laptop ringan untuk guru, presentasi, dan administrasi pembelajaran.",
      is_active: true
    },
    {
      kategori_id: "KAT-02",
      kode_kategori: "REG",
      nama_kategori: "Laptop Pembelajaran Reguler",
      deskripsi: "Laptop standar untuk praktikum informatika, ANBK, dan ujian berbasis komputer.",
      is_active: true
    },
    {
      kategori_id: "KAT-03",
      kode_kategori: "EDU",
      nama_kategori: "Classroom Chromebook / Edu",
      deskripsi: "Perangkat kelas ringkas dan tahan benturan untuk siswa SMP/SMA.",
      is_active: true
    },
    {
      kategori_id: "KAT-04",
      kode_kategori: "MM",
      nama_kategori: "Laptop Desain & Multimedia",
      deskripsi: "Laptop spesifikasi tinggi untuk editing, desain grafis, dan pemrograman.",
      is_active: true
    }
  ];
}
function buildDefaultLocations() {
  return [
    {
      lokasi_id: "LOK-SMP-01",
      kode_lokasi: "SMP-LAB1",
      nama_lokasi: "Lab Komputer SMP IT",
      unit_pendidikan: "SMP",
      gedung_ruang: "Gedung Ibnu Sina Lt. 2",
      penanggung_jawab: "Koordinator Lab SMP",
      is_active: true
    },
    {
      lokasi_id: "LOK-SMP-02",
      kode_lokasi: "SMP-GURU",
      nama_lokasi: "Ruang Sarpras SMP IT",
      unit_pendidikan: "SMP",
      gedung_ruang: "Gedung Utama Lt. 1",
      penanggung_jawab: "Waka Sarpras SMP",
      is_active: true
    },
    {
      lokasi_id: "LOK-SMA-01",
      kode_lokasi: "SMA-LAB1",
      nama_lokasi: "Lab Komputer SMA IT",
      unit_pendidikan: "SMA",
      gedung_ruang: "Gedung Al-Khawarizmi Lt. 2",
      penanggung_jawab: "Koordinator Lab SMA",
      is_active: true
    },
    {
      lokasi_id: "LOK-SMA-02",
      kode_lokasi: "SMA-MM",
      nama_lokasi: "Ruang Multimedia SMA IT",
      unit_pendidikan: "SMA",
      gedung_ruang: "Gedung Al-Khawarizmi Lt. 1",
      penanggung_jawab: "Staf ICT SMA",
      is_active: true
    }
  ];
}
function createEmptyWorkbookStruct(now) {
  const headers = {};
  for (const schema of WORKSHEET_SCHEMAS) {
    headers[schema.name] = [...schema.columns];
  }
  return {
    meta: {
      spreadsheet_name: "DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH",
      schema_version: "1.0.0",
      timezone: "Asia/Jakarta",
      initialized_at: now,
      last_updated_at: now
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
      NOTIFIKASI: []
    }
  };
}
function readWorkbook() {
  seedServerlessDataDirIfNeeded();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dbFile)) {
    return setupDatabaseSync();
  }
  const raw = fs.readFileSync(dbFile, "utf-8");
  const parsed = JSON.parse(raw);
  if (parsed.headers?.PENGAJUAN?.includes("nama_kegiatan") || parsed.headers?.PENGAJUAN?.includes("tanggal_mulai") || parsed.headers?.PEMINJAM?.includes("no_hp") || parsed.headers?.PEMINJAM?.includes("email")) {
    return setupDatabaseSync();
  }
  return parsed;
}
var gasPushTimer = null;
var gasPushInFlight = false;
var gasPullInFlight = false;
var lastLocalMutationAt = 0;
var lastGasPushCompletedAt = 0;
var lastSyncedGasDigest = "";
var needsServerlessGasFlush = false;
var lastServerlessPullAttemptAt = 0;
function recordSyncedGasDigest(wb) {
  lastSyncedGasDigest = computeGasSyncDigest(wb.sheets);
}
function describeNonJsonGasResponse(rawText, httpStatus) {
  const trimmed = rawText.trim().toLowerCase();
  if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
    if (trimmed.includes("accounts.google.com") || trimmed.includes("servicelogin") || trimmed.includes("sign in")) {
      return `Google Apps Script meminta login Google (HTTP ${httpStatus}). Di editor Apps Script, buka Terapkan -> Kelola deployment -> ubah "Yang memiliki akses" menjadi "Siapa saja", lalu gunakan URL berakhiran /exec.`;
    }
    return `Google Apps Script mengembalikan halaman HTML bukan JSON (HTTP ${httpStatus}). Pastikan Code.gs sudah disimpan, di-deploy sebagai Aplikasi web (Deployment baru) dengan akses "Siapa saja", dan URL berakhiran /exec.`;
  }
  return `Respon dari URL Web App bukan JSON yang valid (HTTP ${httpStatus}). Pastikan kode Code.gs sudah diterapkan sebagai Aplikasi Web.`;
}
async function testGasConnectionLive(actorUsername = "SYSTEM") {
  const cfg = await withLock(() => getOrCreateGasConfigSync(actorUsername));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error("URL Web App Google Apps Script belum diisi atau tidak valid.");
  }
  const t0 = Date.now();
  const pullUrl = new URL(urlCheck.normalized);
  pullUrl.searchParams.set("action", "pull");
  pullUrl.searchParams.set("token", cfg.syncToken);
  const gasRes = await fetch(pullUrl.toString(), {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(2e4)
  });
  const text = await gasRes.text();
  let gasJson = {};
  try {
    gasJson = JSON.parse(text);
  } catch {
    throw new Error(describeNonJsonGasResponse(text, gasRes.status));
  }
  if (!gasRes.ok || !gasJson.success || !gasJson.data?.sheets) {
    throw new Error(gasJson.message || "Google Apps Script menolak permintaan sinkronisasi.");
  }
  const sheets = gasJson.data.sheets;
  const laptopRows = Array.isArray(sheets.LAPTOP) ? sheets.LAPTOP : [];
  const activeLaptops = laptopRows.filter(
    (item) => item && typeof item === "object" && !item.is_deleted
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
    message: `Terhubung ke "${gasJson.data.spreadsheetName || "Google Spreadsheet"}" (${activeLaptops.length} laptop aktif, ${latencyMs} ms).`
  };
}
async function pushWorkbookToGasNow(options) {
  const cfg = await withLock(() => getOrCreateGasConfigSync(options?.actor?.username ?? "SYSTEM"));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error("Isi dan simpan URL Web App Google Apps Script terlebih dahulu.");
  }
  gasPushInFlight = true;
  try {
    const wb = readWorkbook();
    const payload = buildGasExportPayload(wb);
    const pushedDigest = computeGasSyncDigest(wb.sheets);
    const gasRes = await fetch(urlCheck.normalized, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: cfg.syncToken, ...payload }),
      redirect: "follow",
      signal: AbortSignal.timeout(3e4)
    });
    const text = await gasRes.text();
    let gasJson = {};
    try {
      gasJson = JSON.parse(text);
    } catch {
      throw new Error(describeNonJsonGasResponse(text, gasRes.status));
    }
    if (!gasRes.ok || !gasJson.success) {
      throw new Error(gasJson.message || "Gagal mengirim data ke Google Apps Script.");
    }
    lastSyncedGasDigest = pushedDigest;
    lastGasPushCompletedAt = Date.now();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await withLock(() => {
      const latest = readWorkbook();
      upsertSettingEntry(latest, {
        kunci: "GAS_LAST_SYNC_AT",
        nilai: now,
        kategori: "INTEGRASI",
        deskripsi: "Waktu sinkronisasi terakhir dengan Google Apps Script.",
        updatedBy: options?.actor?.username ?? "AUTO_SYNC",
        now
      });
      if (options?.logAction && options?.actor) {
        appendLog(
          latest,
          options.actor,
          "PUSH_GOOGLE_SHEETS",
          "DATABASE",
          "GAS_BRIDGE",
          "Mengirim 16 worksheet database ke Google Spreadsheet (Google Drive) melalui Google Apps Script."
        );
      }
      writeWorkbook(latest, { skipGasPush: true });
      writeSpreadsheetFileArtifact(latest);
      const curToken = latest.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? cfg.syncToken;
      const curUrl = latest.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? cfg.webAppUrl;
      const curAuto = latest.sheets.PENGATURAN.some((p) => p.kunci === "GAS_AUTO_SYNC") ? latest.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true" : cfg.autoSync;
      writePersistedGasFile({
        syncToken: curToken,
        webAppUrl: curUrl,
        autoSync: curAuto,
        lastSyncAt: now,
        updatedAt: now
      });
    });
    return {
      syncedAt: now,
      message: gasJson.message || "16 worksheet berhasil dikirim dan tersimpan di Google Spreadsheet (Google Drive)."
    };
  } finally {
    gasPushInFlight = false;
  }
}
async function pullWorkbookFromGasNow(options) {
  const cfg = await withLock(() => getOrCreateGasConfigSync(options?.actor?.username ?? "SYSTEM"));
  const urlCheck = validateGasWebAppUrl(cfg.webAppUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error("Isi dan simpan URL Web App Google Apps Script terlebih dahulu.");
  }
  gasPullInFlight = true;
  try {
    const pullUrl = new URL(urlCheck.normalized);
    pullUrl.searchParams.set("action", "pull");
    pullUrl.searchParams.set("token", cfg.syncToken);
    const gasRes = await fetch(pullUrl.toString(), {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(options?.timeoutMs ?? 25e3)
    });
    const text = await gasRes.text();
    let gasJson = {};
    try {
      gasJson = JSON.parse(text);
    } catch {
      throw new Error(describeNonJsonGasResponse(text, gasRes.status));
    }
    if (!gasRes.ok || !gasJson.success || !gasJson.data?.sheets) {
      throw new Error(gasJson.message || "Gagal menarik data dari Google Spreadsheet.");
    }
    const incomingSheets = gasJson.data.sheets;
    const incomingDigest = computeGasSyncDigest(incomingSheets);
    return await withLock(() => {
      const current = readWorkbook();
      const localDigest = computeGasSyncDigest(current.sheets);
      if (!options?.forceApply && (incomingDigest === localDigest || lastSyncedGasDigest && incomingDigest === lastSyncedGasDigest)) {
        return {
          changed: false,
          syncedAt: cfg.lastSyncAt || (/* @__PURE__ */ new Date()).toISOString(),
          totalRecords: 0,
          backupFilename: null
        };
      }
      const incomingHasNoCoreData = (!Array.isArray(incomingSheets.ROLES) || incomingSheets.ROLES.length === 0) && (!Array.isArray(incomingSheets.USERS) || incomingSheets.USERS.length === 0) && (!Array.isArray(incomingSheets.LAPTOP) || incomingSheets.LAPTOP.length === 0);
      const localHasCoreData = current.sheets.LAPTOP.length > 0 || current.sheets.USERS.length > 0;
      if (!options?.forceApply && incomingHasNoCoreData && localHasCoreData) {
        return {
          changed: false,
          syncedAt: cfg.lastSyncAt || (/* @__PURE__ */ new Date()).toISOString(),
          totalRecords: 0,
          backupFilename: null
        };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const merged = mergeGasImportedWorkbook({
        existing: current,
        incomingSheets,
        now
      });
      if (!merged.workbook) {
        throw new Error(merged.error ?? "Data Google Spreadsheet tidak lolos validasi.");
      }
      const dbFile = getDbFilePath();
      const backupFilename = incomingDigest !== localDigest && fs.existsSync(dbFile) ? saveSafetyBackupSnapshot(fs.readFileSync(dbFile, "utf-8"), "BACKUP_PULL_GAS") : null;
      upsertSettingEntry(merged.workbook, {
        kunci: "GAS_LAST_SYNC_AT",
        nilai: now,
        kategori: "INTEGRASI",
        deskripsi: "Waktu sinkronisasi terakhir dengan Google Apps Script.",
        updatedBy: options?.actor?.username ?? "AUTO_SYNC",
        now
      });
      if (options?.logAction || incomingDigest !== localDigest) {
        appendLog(
          merged.workbook,
          options?.actor ?? { user_id: "GAS-BRIDGE", username: "google-apps-script", role: "INTEGRASI" },
          "PULL_GOOGLE_SHEETS",
          "DATABASE",
          "GAS_BRIDGE",
          `Sinkronisasi otomatis 16 worksheet dari Google Spreadsheet (${merged.report?.total_records ?? 0} total baris).`
        );
      }
      lastSyncedGasDigest = incomingDigest;
      writeWorkbook(merged.workbook, { skipGasPush: true });
      writeSpreadsheetFileArtifact(merged.workbook);
      const curToken = merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? cfg.syncToken;
      const curUrl = merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? cfg.webAppUrl;
      const curAuto = merged.workbook.sheets.PENGATURAN.some((p) => p.kunci === "GAS_AUTO_SYNC") ? merged.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true" : cfg.autoSync;
      writePersistedGasFile({
        syncToken: curToken,
        webAppUrl: curUrl,
        autoSync: curAuto,
        lastSyncAt: now,
        updatedAt: now
      });
      return {
        changed: incomingDigest !== localDigest,
        syncedAt: now,
        totalRecords: merged.report?.total_records ?? 0,
        backupFilename
      };
    });
  } finally {
    gasPullInFlight = false;
  }
}
function hasPendingServerlessGasFlush() {
  return needsServerlessGasFlush;
}
async function flushServerlessGasPushIfNeeded(timeoutMs = 8e3) {
  if (!needsServerlessGasFlush) return;
  needsServerlessGasFlush = false;
  try {
    const wb = readWorkbook();
    const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true";
    const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? "";
    const token = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
    const check = validateGasWebAppUrl(rawUrl);
    if (!autoSync || !check.valid || !check.normalized || !token) return;
    await Promise.race([
      pushWorkbookToGasNow({ logAction: false }),
      new Promise((resolve) => setTimeout(resolve, timeoutMs))
    ]);
  } catch {
  }
}
var activeServerlessSyncPromise = null;
var serverlessGasHydrated = false;
function hasServerlessGasHydrated() {
  return serverlessGasHydrated;
}
async function syncFromGasIfServerlessIdle(minIntervalMs = 12e3, timeoutMs = 9200) {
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
      const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true";
      const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? "";
      const token = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
      const check = validateGasWebAppUrl(rawUrl);
      if (!autoSync || !check.valid || !check.normalized || !token) return;
      await pullWorkbookFromGasNow({ forceApply: false, timeoutMs });
      serverlessGasHydrated = true;
    } catch {
      lastServerlessPullAttemptAt = Date.now() - Math.max(0, minIntervalMs - 2e3);
    } finally {
      activeServerlessSyncPromise = null;
    }
  })();
  activeServerlessSyncPromise = task;
  await task;
}
function scheduleBackgroundGasPush() {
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
        const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true";
        const rawUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? "";
        const token = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
        const check = validateGasWebAppUrl(rawUrl);
        if (!autoSync || !check.valid || !check.normalized || !token) return;
        await pushWorkbookToGasNow({ logAction: false });
      } catch {
      }
    })();
  }, 1e3);
}
function writeWorkbook(wb, options) {
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  wb.meta.last_updated_at = (/* @__PURE__ */ new Date()).toISOString();
  const serialized = JSON.stringify(wb, null, 2);
  const nextHash = computeContentHash(serialized);
  currentDbHash = nextHash;
  currentDbUpdatedAt = wb.meta.last_updated_at;
  const tmpFile = `${dbFile}.tmp`;
  fs.writeFileSync(tmpFile, serialized, "utf-8");
  fs.renameSync(tmpFile, dbFile);
  emitWorkbookChange({
    version: nextHash,
    updatedAt: wb.meta.last_updated_at,
    source: "app_mutation"
  });
  if (!options?.skipGasPush) {
    lastLocalMutationAt = Date.now();
    scheduleBackgroundGasPush();
  }
}
function setupDatabaseSync() {
  seedServerlessDataDirIfNeeded();
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!fs.existsSync(dbFile)) {
    const fresh2 = createEmptyWorkbookStruct(now);
    hydrateGasSettingsIntoWorkbook(fresh2, "SYSTEM");
    if (!fresh2.sheets.PENGATURAN.some((p) => p.kunci === "GAS_SYNC_TOKEN" && p.nilai)) {
      upsertSettingEntry(fresh2, {
        kunci: "GAS_SYNC_TOKEN",
        nilai: crypto.randomBytes(24).toString("hex"),
        kategori: "INTEGRASI",
        deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
        updatedBy: "SYSTEM",
        now
      });
    }
    writeWorkbook(fresh2, { skipGasPush: true });
    writePersistedGasFile({
      syncToken: fresh2.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "",
      webAppUrl: fresh2.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? DEFAULT_GAS_WEBAPP_URL,
      autoSync: fresh2.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai !== "false",
      lastSyncAt: fresh2.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "",
      updatedAt: now
    });
    return fresh2;
  }
  const existing = JSON.parse(fs.readFileSync(dbFile, "utf-8"));
  const fresh = createEmptyWorkbookStruct(now);
  const merged = {
    meta: {
      ...fresh.meta,
      ...existing.meta ?? {},
      last_updated_at: now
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
      NOTIFIKASI: existing.sheets?.NOTIFIKASI ?? []
    }
  };
  const hasLegacyKegiatan = existing.headers?.PENGAJUAN?.includes("nama_kegiatan");
  const hasLegacyDates = existing.headers?.PENGAJUAN?.includes("tanggal_mulai");
  if (hasLegacyKegiatan || hasLegacyDates) {
    merged.sheets.PENGAJUAN = merged.sheets.PENGAJUAN.map((row) => {
      const legacy = { ...row };
      if (hasLegacyKegiatan) {
        const oldKeperluan = String(legacy.keperluan ?? "");
        const oldKegiatan = String(legacy.nama_kegiatan ?? "");
        delete legacy.nama_kegiatan;
        legacy.mata_pelajaran = oldKeperluan;
        legacy.keperluan = oldKegiatan;
      }
      if (hasLegacyDates) {
        const rawMulai = String(legacy.tanggal_mulai ?? "");
        const rawSelesai = String(legacy.tanggal_selesai ?? "");
        const dateOnly = rawMulai.slice(0, 10) || now.slice(0, 10);
        const startTimeMatch = rawMulai.match(/T(\d{2}:\d{2})/);
        const endTimeMatch = rawSelesai.match(/T(\d{2}:\d{2})/);
        delete legacy.tanggal_mulai;
        delete legacy.tanggal_selesai;
        legacy.tanggal_peminjaman = dateOnly;
        legacy.mulai_dari_jam = startTimeMatch ? startTimeMatch[1] : "07:00";
        legacy.sampai_jam = endTimeMatch ? endTimeMatch[1] : "15:00";
      }
      return legacy;
    });
  }
  const hasLegacyBorrowerContact = existing.headers?.PEMINJAM?.includes("no_hp") || existing.headers?.PEMINJAM?.includes("email");
  if (hasLegacyBorrowerContact) {
    merged.sheets.PEMINJAM = merged.sheets.PEMINJAM.map((row) => {
      const legacy = { ...row };
      delete legacy.no_hp;
      delete legacy.email;
      return legacy;
    });
  }
  hydrateGasSettingsIntoWorkbook(merged, "SYSTEM");
  for (const defSetting of fresh.sheets.PENGATURAN) {
    const existingSetting = merged.sheets.PENGATURAN.find((s) => s.kunci === defSetting.kunci);
    if (!existingSetting) {
      merged.sheets.PENGATURAN.push(defSetting);
    } else if (defSetting.kunci === "GAS_WEBAPP_URL" && !String(existingSetting.nilai ?? "").trim() && existingSetting.updated_by === "SYSTEM") {
      existingSetting.nilai = defSetting.nilai;
      existingSetting.updated_at = now;
    }
  }
  if (!merged.sheets.PENGATURAN.some((p) => p.kunci === "GAS_SYNC_TOKEN" && p.nilai)) {
    upsertSettingEntry(merged, {
      kunci: "GAS_SYNC_TOKEN",
      nilai: crypto.randomBytes(24).toString("hex"),
      kategori: "INTEGRASI",
      deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
      updatedBy: "SYSTEM",
      now
    });
  }
  writeWorkbook(merged, { skipGasPush: true });
  writePersistedGasFile({
    syncToken: merged.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "",
    webAppUrl: merged.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? DEFAULT_GAS_WEBAPP_URL,
    autoSync: merged.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai !== "false",
    lastSyncAt: merged.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "",
    updatedAt: now
  });
  return merged;
}
function validateDatabaseSync() {
  const wb = readWorkbook();
  return validateDatabaseIntegrity(wb);
}
function appendLog(wb, actor, aksi, modul, targetId, detail) {
  const entry = {
    log_id: generateId("LOG"),
    user_id: actor.user_id,
    username: actor.username,
    role: actor.role,
    aksi,
    modul,
    target_id: targetId,
    detail,
    waktu: (/* @__PURE__ */ new Date()).toISOString()
  };
  wb.sheets.LOG_AKTIVITAS.unshift(entry);
}
function appendStatusHistory(wb, params) {
  const record = {
    riwayat_id: generateId("RWY"),
    ...params,
    waktu_perubahan: (/* @__PURE__ */ new Date()).toISOString()
  };
  wb.sheets.RIWAYAT_STATUS.unshift(record);
}
function createNotificationRecord(wb, params) {
  wb.sheets.NOTIFIKASI.unshift({
    notifikasi_id: generateId("NTF"),
    user_id: params.user_id,
    judul: params.judul,
    pesan: params.pesan,
    tipe: params.tipe,
    referensi_id: params.referensi_id,
    sudah_dibaca: false,
    created_at: (/* @__PURE__ */ new Date()).toISOString()
  });
}
function createBackupSync(actorUsername) {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const wb = readWorkbook();
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const filename = `BACKUP_ALBASHIROH_${stamp}.json`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error("Path backup tidak valid.");
  }
  const content = JSON.stringify(wb, null, 2);
  fs.writeFileSync(targetPath, content, "utf-8");
  appendLog(
    wb,
    { user_id: "SYSTEM", username: actorUsername, role: "SUPER_ADMIN" },
    "BACKUP_DATABASE",
    "DATABASE",
    filename,
    `Membuat salinan backup database (${filename})`
  );
  writeWorkbook(wb);
  return {
    filename,
    path: `data/backups/${filename}`,
    created_at: (/* @__PURE__ */ new Date()).toISOString(),
    size_bytes: Buffer.byteLength(content, "utf-8")
  };
}
function listBackupsSync() {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) return [];
  const files = fs.readdirSync(backupDir).filter((f) => f.endsWith(".json"));
  return files.map((filename) => {
    const fullPath = path.resolve(backupDir, filename);
    const stat = fs.statSync(fullPath);
    return {
      filename,
      created_at: stat.mtime.toISOString(),
      size_bytes: stat.size
    };
  }).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
function writeSpreadsheetFileArtifact(wb) {
  const dataDir = getDataDir();
  const xlsFile = getXlsFilePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const sheets = WORKSHEET_SCHEMAS.map((schema) => {
    const rows = wb.sheets[schema.name].map(
      (row) => schema.name === "USERS" ? { ...row, password_hash: "[TERENKRIPSI]" } : row
    );
    return {
      name: schema.name,
      columns: schema.columns,
      rows
    };
  });
  const xml = buildSpreadsheetMLWorkbook(sheets);
  const tmpXls = `${xlsFile}.tmp`;
  fs.writeFileSync(tmpXls, xml, "utf-8");
  fs.renameSync(tmpXls, xlsFile);
  const filename = path.basename(xlsFile);
  return {
    filename,
    path: `data/${filename}`,
    size_bytes: Buffer.byteLength(xml, "utf-8")
  };
}
function autoCreateSpreadsheetDatabaseSync(params) {
  seedServerlessDataDirIfNeeded();
  const dataDir = getDataDir();
  const dbFile = getDbFilePath();
  const backupDir = getBackupDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  let existing = null;
  let backupFilename = null;
  if (fs.existsSync(dbFile)) {
    try {
      const raw = fs.readFileSync(dbFile, "utf-8");
      existing = JSON.parse(raw);
      if (params.mode === "fresh_reset") {
        if (!fs.existsSync(backupDir)) {
          fs.mkdirSync(backupDir, { recursive: true });
        }
        const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
        backupFilename = `BACKUP_AUTO_RESET_${stamp}.json`;
        const targetBackup = path.resolve(backupDir, backupFilename);
        if (targetBackup.startsWith(backupDir + path.sep)) {
          fs.writeFileSync(targetBackup, raw, "utf-8");
        }
      }
    } catch {
      existing = null;
    }
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const plan = buildAutoCreatedWorkbookPlan({
    mode: params.mode,
    existing,
    defaults: {
      roles: buildDefaultRoles(),
      categories: buildDefaultCategories(),
      locations: buildDefaultLocations(),
      settings: buildDefaultSettings(now)
    },
    now
  });
  if (params.includeSampleData) {
    const adminHash = plan.workbook.sheets.USERS.find((u) => u.role_id === "ROL-ADMIN" && u.password_hash.includes(":"))?.password_hash ?? hashPassword(crypto.randomBytes(16).toString("hex"));
    seedSampleSchoolData(plan.workbook, adminHash, now);
  }
  appendLog(
    plan.workbook,
    params.actor,
    "BUAT_DATABASE_OTOMATIS",
    "DATABASE",
    "WORKBOOK_16_SHEET",
    `Membuat database spreadsheet 16 worksheet otomatis (mode: ${params.mode}, data contoh: ${params.includeSampleData ? "ya" : "tidak"}).`
  );
  hydrateGasSettingsIntoWorkbook(plan.workbook, params.actor.username);
  writeWorkbook(plan.workbook);
  const xlsArtifact = writeSpreadsheetFileArtifact(plan.workbook);
  const curToken = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
  const curUrl = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? "";
  const curAuto = plan.workbook.sheets.PENGATURAN.some((p) => p.kunci === "GAS_AUTO_SYNC") ? plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true" : true;
  const curLast = plan.workbook.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "";
  if (curToken || curUrl) {
    writePersistedGasFile({
      syncToken: curToken,
      webAppUrl: curUrl,
      autoSync: curAuto,
      lastSyncAt: curLast,
      updatedAt: now
    });
  }
  const summary = {};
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
    xlsSizeBytes: xlsArtifact.size_bytes
  };
}
function upsertSettingEntry(wb, params) {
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
      updated_by: params.updatedBy
    });
  }
}
function readPersistedGasFile() {
  try {
    seedServerlessDataDirIfNeeded();
    const candidates = [getGasConfigFilePath(), path.resolve(resolveRepoDataDir(), "gas-connector-config.json")];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    }
    return getBundledGasConfigSnapshot();
  } catch {
    return getBundledGasConfigSnapshot();
  }
}
function writePersistedGasFile(cfg) {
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
          syncToken: cfg.syncToken ?? "",
          webAppUrl: cfg.webAppUrl ?? "",
          autoSync: cfg.autoSync ?? true,
          lastSyncAt: cfg.lastSyncAt ?? "",
          updatedAt: cfg.updatedAt ?? (/* @__PURE__ */ new Date()).toISOString()
        },
        null,
        2
      ),
      "utf-8"
    );
    fs.renameSync(tmp, gasConfigFile);
  } catch {
  }
}
function hydrateGasSettingsIntoWorkbook(wb, actorUsername = "SYSTEM") {
  const persisted = readPersistedGasFile();
  if (!persisted) return false;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let changed = false;
  const curToken = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
  if (!curToken && persisted.syncToken) {
    upsertSettingEntry(wb, {
      kunci: "GAS_SYNC_TOKEN",
      nilai: persisted.syncToken,
      kategori: "INTEGRASI",
      deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  const existingUrlRow = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL");
  const curUrl = existingUrlRow?.nilai ?? "";
  if ((!curUrl || existingUrlRow?.updated_by === "SYSTEM") && persisted.webAppUrl && persisted.webAppUrl !== curUrl) {
    upsertSettingEntry(wb, {
      kunci: "GAS_WEBAPP_URL",
      nilai: persisted.webAppUrl,
      kategori: "INTEGRASI",
      deskripsi: "URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  if (!wb.sheets.PENGATURAN.some((p) => p.kunci === "GAS_AUTO_SYNC") && persisted.autoSync !== void 0) {
    upsertSettingEntry(wb, {
      kunci: "GAS_AUTO_SYNC",
      nilai: persisted.autoSync ? "true" : "false",
      kategori: "INTEGRASI",
      deskripsi: "Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  const curLast = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "";
  if (!curLast && persisted.lastSyncAt) {
    upsertSettingEntry(wb, {
      kunci: "GAS_LAST_SYNC_AT",
      nilai: persisted.lastSyncAt,
      kategori: "INTEGRASI",
      deskripsi: "Waktu sinkronisasi terakhir dengan Google Apps Script.",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  return changed;
}
function getOrCreateGasConfigSync(actorUsername = "SYSTEM") {
  const wb = readWorkbook();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let changed = hydrateGasSettingsIntoWorkbook(wb, actorUsername);
  let token = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
  if (!token) {
    token = crypto.randomBytes(24).toString("hex");
    upsertSettingEntry(wb, {
      kunci: "GAS_SYNC_TOKEN",
      nilai: token,
      kategori: "INTEGRASI",
      deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  let webAppUrlSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL");
  if (!webAppUrlSetting || !webAppUrlSetting.nilai && webAppUrlSetting.updated_by === "SYSTEM") {
    upsertSettingEntry(wb, {
      kunci: "GAS_WEBAPP_URL",
      nilai: DEFAULT_GAS_WEBAPP_URL,
      kategori: "INTEGRASI",
      deskripsi: "URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.",
      updatedBy: "SYSTEM",
      now
    });
    webAppUrlSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL");
    changed = true;
  }
  const webAppUrl = webAppUrlSetting?.nilai ?? DEFAULT_GAS_WEBAPP_URL;
  const autoSyncSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC");
  if (!autoSyncSetting) {
    upsertSettingEntry(wb, {
      kunci: "GAS_AUTO_SYNC",
      nilai: "true",
      kategori: "INTEGRASI",
      deskripsi: "Aktifkan sinkronisasi otomatis dua arah ke Google Apps Script (Google Drive).",
      updatedBy: actorUsername,
      now
    });
    changed = true;
  }
  const autoSync = autoSyncSetting ? autoSyncSetting.nilai === "true" : true;
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "";
  if (changed) {
    writeWorkbook(wb, { skipGasPush: true });
  }
  writePersistedGasFile({
    syncToken: token,
    webAppUrl,
    autoSync,
    lastSyncAt,
    updatedAt: now
  });
  return {
    syncToken: token,
    webAppUrl,
    autoSync,
    lastSyncAt,
    spreadsheetName: wb.meta.spreadsheet_name
  };
}
function updateGasConfigSync(params) {
  const wb = readWorkbook();
  hydrateGasSettingsIntoWorkbook(wb, params.actor.username);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const providedToken = String(params.syncToken ?? "").trim();
  if (providedToken.length >= 16) {
    upsertSettingEntry(wb, {
      kunci: "GAS_SYNC_TOKEN",
      nilai: providedToken,
      kategori: "INTEGRASI",
      deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
      updatedBy: params.actor.username,
      now
    });
  } else if (!wb.sheets.PENGATURAN.some((p) => p.kunci === "GAS_SYNC_TOKEN" && p.nilai)) {
    upsertSettingEntry(wb, {
      kunci: "GAS_SYNC_TOKEN",
      nilai: crypto.randomBytes(24).toString("hex"),
      kategori: "INTEGRASI",
      deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
      updatedBy: params.actor.username,
      now
    });
  }
  upsertSettingEntry(wb, {
    kunci: "GAS_WEBAPP_URL",
    nilai: params.webAppUrl,
    kategori: "INTEGRASI",
    deskripsi: "URL Web App Google Apps Script untuk sinkronisasi Google Spreadsheet.",
    updatedBy: params.actor.username,
    now
  });
  upsertSettingEntry(wb, {
    kunci: "GAS_AUTO_SYNC",
    nilai: params.autoSync ? "true" : "false",
    kategori: "INTEGRASI",
    deskripsi: "Aktifkan pengiriman otomatis ke Google Apps Script saat data berubah.",
    updatedBy: params.actor.username,
    now
  });
  appendLog(
    wb,
    params.actor,
    "KONFIGURASI_APPS_SCRIPT",
    "DATABASE",
    "GAS_BRIDGE",
    `Memperbarui koneksi Google Apps Script (auto-sync: ${params.autoSync ? "aktif" : "nonaktif"}).`
  );
  writeWorkbook(wb, { skipGasPush: true });
  const token = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_SYNC_TOKEN")?.nilai ?? "";
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "";
  writePersistedGasFile({
    syncToken: token,
    webAppUrl: params.webAppUrl,
    autoSync: params.autoSync,
    lastSyncAt,
    updatedAt: now
  });
  return getOrCreateGasConfigSync(params.actor.username);
}
function regenerateGasTokenSync(actor) {
  const wb = readWorkbook();
  hydrateGasSettingsIntoWorkbook(wb, actor.username);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const nextToken = crypto.randomBytes(24).toString("hex");
  upsertSettingEntry(wb, {
    kunci: "GAS_SYNC_TOKEN",
    nilai: nextToken,
    kategori: "INTEGRASI",
    deskripsi: "Token rahasia sinkronisasi Google Apps Script ke database 16 sheet.",
    updatedBy: actor.username,
    now
  });
  appendLog(
    wb,
    actor,
    "REGENERATE_GAS_TOKEN",
    "DATABASE",
    "GAS_BRIDGE",
    "Membuat ulang token sinkronisasi Google Apps Script."
  );
  writeWorkbook(wb, { skipGasPush: true });
  const webAppUrl = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_WEBAPP_URL")?.nilai ?? "";
  const autoSync = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_AUTO_SYNC")?.nilai === "true";
  const lastSyncAt = wb.sheets.PENGATURAN.find((p) => p.kunci === "GAS_LAST_SYNC_AT")?.nilai ?? "";
  writePersistedGasFile({
    syncToken: nextToken,
    webAppUrl,
    autoSync,
    lastSyncAt,
    updatedAt: now
  });
  return getOrCreateGasConfigSync(actor.username);
}
function verifyGasTokenTimingSafe(providedToken, expectedToken) {
  if (!providedToken || !expectedToken) return false;
  const a = Buffer.from(providedToken.trim(), "utf8");
  const b = Buffer.from(expectedToken.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
function saveSafetyBackupSnapshot(rawContent, prefix = "BACKUP_GAS_SYNC") {
  const backupDir = getBackupDir();
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const filename = `${prefix}_${stamp}.json`;
  const targetPath = path.resolve(backupDir, filename);
  if (!targetPath.startsWith(backupDir + path.sep)) {
    throw new Error("Path backup tidak valid.");
  }
  fs.writeFileSync(targetPath, rawContent, "utf-8");
  return filename;
}
function isBootstrapNeeded(wb) {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return false;
  }
  const hasAdmin = wb.sheets.USERS.some((u) => u.role_id === "ROL-ADMIN" && u.password_hash.includes(":"));
  return !hasAdmin;
}
function seedSampleSchoolData(wb, sharedDemoPasswordHash, now) {
  const sampleUsers = [
    {
      user_id: "USR-PETUGAS-SMA",
      username: "petugas.sma",
      nama_lengkap: "Ustadz Farhan Hidayat (Petugas SMA)",
      email: "petugas.sma@albashiroh.sch.id",
      password_hash: sharedDemoPasswordHash,
      role_id: "ROL-PETUGAS",
      unit_akses: "SMA",
      status_aktif: true,
      failed_attempts: 0,
      locked_until: "",
      last_login: "",
      created_at: now,
      updated_at: now
    },
    {
      user_id: "USR-PETUGAS-SMP",
      username: "petugas.smp",
      nama_lengkap: "Ustadzah Nurul Aini (Petugas SMP)",
      email: "petugas.smp@albashiroh.sch.id",
      password_hash: sharedDemoPasswordHash,
      role_id: "ROL-PETUGAS",
      unit_akses: "SMP",
      status_aktif: true,
      failed_attempts: 0,
      locked_until: "",
      last_login: "",
      created_at: now,
      updated_at: now
    },
    {
      user_id: "USR-PEMINJAM-SMA",
      username: "guru.sma",
      nama_lengkap: "Ustadz Ahmad Fauzi, S.Kom",
      email: "guru.sma@albashiroh.sch.id",
      password_hash: sharedDemoPasswordHash,
      role_id: "ROL-PEMINJAM",
      unit_akses: "SMA",
      status_aktif: true,
      failed_attempts: 0,
      locked_until: "",
      last_login: "",
      created_at: now,
      updated_at: now
    },
    {
      user_id: "USR-PEMINJAM-SMP",
      username: "guru.smp",
      nama_lengkap: "Ustadzah Siti Aminah, S.Pd",
      email: "guru.smp@albashiroh.sch.id",
      password_hash: sharedDemoPasswordHash,
      role_id: "ROL-PEMINJAM",
      unit_akses: "SMP",
      status_aktif: true,
      failed_attempts: 0,
      locked_until: "",
      last_login: "",
      created_at: now,
      updated_at: now
    }
  ];
  for (const u of sampleUsers) {
    if (!wb.sheets.USERS.some((x) => x.user_id === u.user_id)) {
      wb.sheets.USERS.push(u);
    }
  }
  const sampleBorrowers = [
    {
      peminjam_id: "PMJ-SMA-01",
      user_id: "USR-PEMINJAM-SMA",
      nomor_induk: "G-SMA-014",
      nama_lengkap: "Ustadz Ahmad Fauzi, S.Kom",
      unit_pendidikan: "SMA",
      tipe_peminjam: "GURU",
      kelas_jabatan: "Guru Informatika SMA",
      status_aktif: true,
      created_at: now
    },
    {
      peminjam_id: "PMJ-SMP-01",
      user_id: "USR-PEMINJAM-SMP",
      nomor_induk: "G-SMP-009",
      nama_lengkap: "Ustadzah Siti Aminah, S.Pd",
      unit_pendidikan: "SMP",
      tipe_peminjam: "GURU",
      kelas_jabatan: "Wali Kelas 8A SMP",
      status_aktif: true,
      created_at: now
    },
    {
      peminjam_id: "PMJ-SMA-02",
      user_id: "",
      nomor_induk: "0081234502",
      nama_lengkap: "Muhammad Rayhan Pratama",
      unit_pendidikan: "SMA",
      tipe_peminjam: "SISWA",
      kelas_jabatan: "XI IPA 1",
      status_aktif: true,
      created_at: now
    },
    {
      peminjam_id: "PMJ-SMP-02",
      user_id: "",
      nomor_induk: "0091234501",
      nama_lengkap: "Fathimah Az-Zahra",
      unit_pendidikan: "SMP",
      tipe_peminjam: "SISWA",
      kelas_jabatan: "8B SMP IT",
      status_aktif: true,
      created_at: now
    },
    {
      peminjam_id: "PMJ-SMA-03",
      user_id: "",
      nomor_induk: "STF-SMA-01",
      nama_lengkap: "Bagus Setiawan, A.Md",
      unit_pendidikan: "SMA",
      tipe_peminjam: "STAF",
      kelas_jabatan: "Staf Tata Usaha SMA",
      status_aktif: true,
      created_at: now
    }
  ];
  for (const b of sampleBorrowers) {
    if (!wb.sheets.PEMINJAM.some((x) => x.peminjam_id === b.peminjam_id)) {
      wb.sheets.PEMINJAM.push(b);
    }
  }
  if (wb.sheets.LAPTOP.length === 0) {
    const sampleLaptops = [
      {
        laptop_id: "LPT-DEMO-01",
        kode_inventaris: "LPT-SMA-001",
        merek: "Lenovo",
        model: "ThinkPad L14 Gen 4",
        nomor_seri: "PF4A9101",
        prosesor: "Intel Core i5-1335U",
        ram: "16 GB DDR4",
        penyimpanan: "512 GB NVMe SSD",
        ukuran_layar: "14 inci FHD",
        sistem_operasi: "Windows 11 Pro",
        tahun_pembelian: 2025,
        kategori_id: "KAT-01",
        lokasi_id: "LOK-SMA-01",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: JSON.stringify(["Charger USB-C 65W", "Tas Laptop", "Mouse Wireless"]),
        catatan: "[Data Contoh] Siap untuk kegiatan KBM dan ANBK SMA.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-02",
        kode_inventaris: "LPT-SMA-002",
        merek: "ASUS",
        model: "VivoBook 14 A1404",
        nomor_seri: "R7N0CX0421",
        prosesor: "Intel Core i5-1235U",
        ram: "8 GB DDR4",
        penyimpanan: "512 GB SSD",
        ukuran_layar: "14 inci FHD",
        sistem_operasi: "Windows 11 Home",
        tahun_pembelian: 2024,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMA-01",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_asus_vivobook_1796651822147.jpg",
        aksesori_json: JSON.stringify(["Charger Original", "Tas Slempang"]),
        catatan: "[Data Contoh] Unit reguler ruang Lab Komputer SMA.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-03",
        kode_inventaris: "LPT-SMA-003",
        merek: "HP",
        model: "ProBook 440 G10",
        nomor_seri: "5CD34811XY",
        prosesor: "Intel Core i7-1355U",
        ram: "16 GB DDR4",
        penyimpanan: "1 TB SSD",
        ukuran_layar: "14 inci IPS",
        sistem_operasi: "Windows 11 Pro",
        tahun_pembelian: 2025,
        kategori_id: "KAT-04",
        lokasi_id: "LOK-SMA-02",
        unit_kepemilikan: "SMA",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_hp_probook_1796651820410.jpg",
        aksesori_json: JSON.stringify(["Charger Original", "Tas Ransel", "Mouse"]),
        catatan: "[Data Contoh] Khusus multimedia dan olimpiade informatika.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-04",
        kode_inventaris: "LPT-SMA-004",
        merek: "Lenovo",
        model: "ThinkPad L14 Gen 3",
        nomor_seri: "PF3B7740",
        prosesor: "AMD Ryzen 5 Pro",
        ram: "16 GB DDR4",
        penyimpanan: "512 GB SSD",
        ukuran_layar: "14 inci FHD",
        sistem_operasi: "Windows 11 Pro",
        tahun_pembelian: 2024,
        kategori_id: "KAT-01",
        lokasi_id: "LOK-SMA-01",
        unit_kepemilikan: "SMA",
        kondisi: "CUKUP",
        status: "PEMELIHARAAN",
        foto_url: "/src/assets/images/laptop_thinkpad_pro_1796651820689.jpg",
        aksesori_json: JSON.stringify(["Charger USB-C"]),
        catatan: "[Data Contoh] Sedang kalibrasi baterai dan pembersihan kipas.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-05",
        kode_inventaris: "LPT-SMP-001",
        merek: "Acer",
        model: "Chromebook Spin 511",
        nomor_seri: "NXH9GSN001",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2025,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_chromebook_edu_1796651821599.jpg",
        aksesori_json: JSON.stringify(["Charger USB-C", "Stylus Pen"]),
        catatan: "[Data Contoh] Perangkat praktik siswa SMP IT.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-06",
        kode_inventaris: "LPT-SMP-002",
        merek: "Acer",
        model: "Chromebook Spin 511",
        nomor_seri: "NXH9GSN002",
        prosesor: "Intel Celeron N4500",
        ram: "8 GB LPDDR4X",
        penyimpanan: "128 GB eMMC",
        ukuran_layar: "11.6 inci Touch",
        sistem_operasi: "ChromeOS Education",
        tahun_pembelian: 2025,
        kategori_id: "KAT-03",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_chromebook_edu_1796651821599.jpg",
        aksesori_json: JSON.stringify(["Charger USB-C"]),
        catatan: "[Data Contoh] Siap digunakan untuk ujian CBT SMP.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-07",
        kode_inventaris: "LPT-SMP-003",
        merek: "HP",
        model: "ProBook 445 G9",
        nomor_seri: "5CD2910099",
        prosesor: "AMD Ryzen 5 5625U",
        ram: "8 GB DDR4",
        penyimpanan: "256 GB SSD",
        ukuran_layar: "14 inci FHD",
        sistem_operasi: "Windows 11 Home",
        tahun_pembelian: 2024,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMP-02",
        unit_kepemilikan: "SMP",
        kondisi: "BAIK",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_hp_probook_1796651820410.jpg",
        aksesori_json: JSON.stringify(["Charger Original", "Tas Laptop"]),
        catatan: "[Data Contoh] Unit presentasi guru SMP IT.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      },
      {
        laptop_id: "LPT-DEMO-08",
        kode_inventaris: "LPT-SMP-004",
        merek: "ASUS",
        model: "VivoBook Go 14",
        nomor_seri: "R4N0CV8812",
        prosesor: "AMD Ryzen 3 7320U",
        ram: "8 GB LPDDR5",
        penyimpanan: "256 GB SSD",
        ukuran_layar: "14 inci FHD",
        sistem_operasi: "Windows 11 Home",
        tahun_pembelian: 2024,
        kategori_id: "KAT-02",
        lokasi_id: "LOK-SMP-01",
        unit_kepemilikan: "SMP",
        kondisi: "CUKUP",
        status: "TERSEDIA",
        foto_url: "/src/assets/images/laptop_asus_vivobook_1796651822147.jpg",
        aksesori_json: JSON.stringify(["Charger Original"]),
        catatan: "[Data Contoh] Kondisi fisik 90%, performa normal.",
        is_deleted: false,
        created_at: now,
        updated_at: now
      }
    ];
    wb.sheets.LAPTOP.push(...sampleLaptops);
    wb.sheets.PEMELIHARAAN.push({
      pemeliharaan_id: "MNT-DEMO-01",
      kode_pemeliharaan: "MNT-202612-001",
      laptop_id: "LPT-DEMO-04",
      jenis_kerusakan: "Baterai cepat habis & suhu tinggi",
      tanggal_mulai: "2026-12-05",
      teknisi: "Teknisi ICT Albashiroh",
      tindakan_perbaikan: "Pembersihan heatsink, ganti thermal paste, kalibrasi baterai",
      biaya_idr: 175e3,
      status_perbaikan: "PROSES",
      tanggal_selesai: "",
      catatan: "[Data Contoh] Estimasi selesai 2 hari kerja.",
      created_by: "SYSTEM",
      created_at: now,
      updated_at: now
    });
  }
}

// src/server/apiRoutes.ts
function sendOk(res, message, data, status = 200) {
  const payload = {
    success: true,
    message,
    data,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  };
  res.status(status).json(payload);
}
function sendErr(res, message, status = 400, data = null) {
  const payload = {
    success: false,
    message,
    data,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  };
  res.status(status).json(payload);
}
function isRouteErr(val) {
  return Boolean(
    val && typeof val === "object" && "error" in val && typeof val.error === "string" && "status" in val && typeof val.status === "number"
  );
}
function validateSafePhotoUrl(url) {
  const val = String(url ?? "").trim();
  if (!val) return "";
  if (val.startsWith("/src/assets/images/") && !val.includes("..")) {
    return val;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
    if (val.length > 28e5) {
      throw new Error("Ukuran foto terlalu besar (maksimal 2 MB).");
    }
    return val;
  }
  throw new Error("Format foto harus berupa unggahan gambar PNG/JPG/WEBP atau aset lokal yang valid.");
}
function extractBearerToken(req) {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return void 0;
  return authHeader.slice(7).trim();
}
function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const wb = readWorkbook();
  const user = getSessionUser(token, wb);
  if (!user) {
    sendErr(res, "Sesi tidak valid atau telah berakhir. Silakan masuk kembali.", 401);
    return;
  }
  req.currentUser = user;
  req.authToken = token;
  next();
}
function optionalAuthUser(req, wb) {
  const token = extractBearerToken(req);
  if (!token) return null;
  return getSessionUser(token, wb);
}
function getEffectiveUnitScope(user, wb) {
  if (user.role_code === "SUPER_ADMIN") return null;
  if (user.role_code === "PEMINJAM") {
    return user.unit_akses === "SMP" || user.unit_akses === "SMA" ? user.unit_akses : null;
  }
  const restrictSetting = wb.sheets.PENGATURAN.find((p) => p.kunci === "BATASI_PETUGAS_PER_UNIT");
  const restrict = restrictSetting ? restrictSetting.nilai !== "false" : true;
  if (restrict && (user.unit_akses === "SMP" || user.unit_akses === "SMA")) {
    return user.unit_akses;
  }
  return null;
}
function createApiRouter() {
  const router = createMiniRouter();
  router.get("/auth/status", (_req, res) => {
    const wb = readWorkbook();
    const inst = wb.sheets.PENGATURAN.find((p) => p.kunci === "NAMA_INSTITUSI")?.nilai ?? "SMA & SMP IT ALBASHIROH TUREN";
    sendOk(res, "Status sistem tersedia", {
      needsBootstrap: isBootstrapNeeded(wb),
      hasEnvPasscode: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
      schoolName: inst,
      worksheetCount: WORKSHEET_SCHEMAS.length
    });
  });
  router.get("/sync/version", async (_req, res) => {
    if (isServerlessRuntime()) {
      await syncFromGasIfServerlessIdle();
    }
    sendOk(res, "Versi sinkronisasi database spreadsheet", getDatabaseVersion());
  });
  router.post("/auth/bootstrap", async (req, res) => {
    try {
      const result = await withLock(() => {
        const wb = setupDatabaseSync();
        if (!isBootstrapNeeded(wb)) {
          return { error: "Sistem sudah diaktivasi. Silakan masuk menggunakan akun terdaftar.", status: 403 };
        }
        const namaLengkap = String(req.body?.nama_lengkap ?? "Administrator ICT Albashiroh").trim();
        const username = String(req.body?.username ?? "admin").trim().toLowerCase();
        const email = String(req.body?.email ?? "admin@albashiroh.sch.id").trim().toLowerCase();
        const password = String(req.body?.password ?? "");
        const includeSampleData = req.body?.include_sample_data !== false;
        if (!username || username.length < 3) {
          return { error: "Username minimal 3 karakter.", status: 400 };
        }
        if (!password || password.length < 6) {
          return { error: "Password minimal 6 karakter.", status: 400 };
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const passwordHash = hashPassword(password);
        const adminId = generateId("USR");
        wb.sheets.USERS.push({
          user_id: adminId,
          username,
          nama_lengkap: namaLengkap,
          email,
          password_hash: passwordHash,
          role_id: "ROL-ADMIN",
          unit_akses: "SEMUA",
          status_aktif: true,
          failed_attempts: 0,
          locked_until: "",
          last_login: now,
          created_at: now,
          updated_at: now
        });
        if (includeSampleData) {
          seedSampleSchoolData(wb, passwordHash, now);
        }
        appendLog(
          wb,
          { user_id: adminId, username, role: "SUPER_ADMIN" },
          "BOOTSTRAP_SYSTEM",
          "AUTH",
          adminId,
          `Aktivasi akun Super Admin awal (${username})${includeSampleData ? " beserta data contoh sekolah" : ""}.`
        );
        writeWorkbook(wb);
        const session = createSession(adminId);
        const safeUser = toSafeUser(wb.sheets.USERS.find((u) => u.user_id === adminId), wb);
        return { user: safeUser, token: session.token, expiresAt: session.expiresAt };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Aktivasi Super Admin berhasil.", result, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal melakukan aktivasi sistem.", 500);
    }
  });
  router.post("/auth/login", async (req, res) => {
    try {
      const identifier = String(req.body?.identifier ?? "").trim().toLowerCase();
      const password = String(req.body?.password ?? "");
      if (!identifier || !password) {
        sendErr(res, "Username/email dan password wajib diisi.", 400);
        return;
      }
      const result = await withLock(() => {
        const wb = readWorkbook();
        const envPasscode = process.env.ADMIN_PASSCODE?.trim();
        let user = wb.sheets.USERS.find(
          (u) => u.username.toLowerCase() === identifier || u.email.toLowerCase() === identifier
        );
        if (envPasscode && identifier === "admin" && password === envPasscode) {
          if (!user) {
            const now2 = (/* @__PURE__ */ new Date()).toISOString();
            user = {
              user_id: "USR-ENV-ADMIN",
              username: "admin",
              nama_lengkap: "Super Admin Sistem",
              email: "admin@albashiroh.sch.id",
              password_hash: hashPassword(envPasscode),
              role_id: "ROL-ADMIN",
              unit_akses: "SEMUA",
              status_aktif: true,
              failed_attempts: 0,
              locked_until: "",
              last_login: now2,
              created_at: now2,
              updated_at: now2
            };
            wb.sheets.USERS.push(user);
          }
          user.last_login = (/* @__PURE__ */ new Date()).toISOString();
          writeWorkbook(wb);
          const session2 = createSession(user.user_id);
          return { user: toSafeUser(user, wb), token: session2.token, expiresAt: session2.expiresAt };
        }
        if (!user) {
          return { error: "Username/email atau password salah.", status: 401 };
        }
        if (!user.status_aktif) {
          return { error: "Akun Anda dinonaktifkan. Hubungi Super Admin.", status: 403 };
        }
        if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
          return { error: "Terlalu banyak percobaan gagal. Coba lagi beberapa menit.", status: 429 };
        }
        const passwordOk = verifyPassword(password, user.password_hash);
        if (!passwordOk) {
          user.failed_attempts = (user.failed_attempts ?? 0) + 1;
          if (user.failed_attempts >= 5) {
            user.locked_until = new Date(Date.now() + 5 * 60 * 1e3).toISOString();
          }
          user.updated_at = (/* @__PURE__ */ new Date()).toISOString();
          writeWorkbook(wb);
          return { error: "Username/email atau password salah.", status: 401 };
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        user.failed_attempts = 0;
        user.locked_until = "";
        user.last_login = now;
        user.updated_at = now;
        const safeUser = toSafeUser(user, wb);
        appendLog(wb, { user_id: safeUser.user_id, username: safeUser.username, role: safeUser.role_code }, "LOGIN", "AUTH", safeUser.user_id, `Login berhasil (${safeUser.role_code}).`);
        writeWorkbook(wb);
        const session = createSession(user.user_id);
        return { user: safeUser, token: session.token, expiresAt: session.expiresAt };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Login berhasil.", result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal memproses login.", 500);
    }
  });
  router.post("/auth/logout", requireAuth, async (req, res) => {
    const user = req.currentUser;
    await withLock(() => {
      const wb = readWorkbook();
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "LOGOUT", "AUTH", user.user_id, "Pengguna keluar dari sistem.");
      writeWorkbook(wb);
    });
    revokeSession(req.authToken);
    sendOk(res, "Logout berhasil.", null);
  });
  router.get("/auth/me", requireAuth, (req, res) => {
    sendOk(res, "Data sesi aktif", { user: req.currentUser });
  });
  router.post("/auth/password", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const currentPassword = String(req.body?.current_password ?? "");
    const newPassword = String(req.body?.new_password ?? "");
    if (!currentPassword || newPassword.length < 6) {
      sendErr(res, "Password baru minimal 6 karakter dan password lama wajib diisi.", 400);
      return;
    }
    const result = await withLock(() => {
      const wb = readWorkbook();
      const target = wb.sheets.USERS.find((u) => u.user_id === user.user_id);
      if (!target || !verifyPassword(currentPassword, target.password_hash)) {
        return { error: "Password lama tidak sesuai.", status: 400 };
      }
      target.password_hash = hashPassword(newPassword);
      target.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "UBAH_PASSWORD", "AUTH", user.user_id, "Pengguna memperbarui password.");
      writeWorkbook(wb);
      return { ok: true };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Password berhasil diperbarui.", null);
  });
  router.get("/dashboard", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const activeLaptops = wb.sheets.LAPTOP.filter(
      (l) => !l.is_deleted && (!unitScope || l.unit_kepemilikan === unitScope)
    );
    const stats = {
      totalLaptop: activeLaptops.length,
      tersedia: activeLaptops.filter((l) => l.status === "TERSEDIA").length,
      dipesan: activeLaptops.filter((l) => l.status === "DIPESAN").length,
      dipinjam: activeLaptops.filter((l) => l.status === "DIPINJAM").length,
      pemeliharaan: activeLaptops.filter((l) => l.status === "PEMELIHARAAN").length,
      rusak: activeLaptops.filter((l) => l.status === "RUSAK").length,
      nonaktif: activeLaptops.filter((l) => l.status === "NONAKTIF").length
    };
    const visibleRequests = wb.sheets.PENGAJUAN.filter((r) => {
      if (user.role_code === "PEMINJAM") return r.peminjam_id === user.peminjam_id;
      return !unitScope || r.unit_pendidikan === unitScope;
    });
    const visibleLoans = wb.sheets.PEMINJAMAN.filter((l) => {
      if (user.role_code === "PEMINJAM") return l.peminjam_id === user.peminjam_id;
      return !unitScope || l.unit_pendidikan === unitScope;
    });
    const visibleReturns = wb.sheets.PENGEMBALIAN.filter((ret) => {
      const parentLoan = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      if (!parentLoan) return false;
      if (user.role_code === "PEMINJAM") return parentLoan.peminjam_id === user.peminjam_id;
      return !unitScope || parentLoan.unit_pendidikan === unitScope;
    });
    const allLaptops = wb.sheets.LAPTOP.filter((l) => !l.is_deleted);
    const unitComparison = {
      SMP: {
        total: allLaptops.filter((l) => l.unit_kepemilikan === "SMP").length,
        tersedia: allLaptops.filter((l) => l.unit_kepemilikan === "SMP" && l.status === "TERSEDIA").length,
        dipinjam: allLaptops.filter((l) => l.unit_kepemilikan === "SMP" && (l.status === "DIPINJAM" || l.status === "DIPESAN")).length,
        pemeliharaan: allLaptops.filter((l) => l.unit_kepemilikan === "SMP" && (l.status === "PEMELIHARAAN" || l.status === "RUSAK")).length
      },
      SMA: {
        total: allLaptops.filter((l) => l.unit_kepemilikan === "SMA").length,
        tersedia: allLaptops.filter((l) => l.unit_kepemilikan === "SMA" && l.status === "TERSEDIA").length,
        dipinjam: allLaptops.filter((l) => l.unit_kepemilikan === "SMA" && (l.status === "DIPINJAM" || l.status === "DIPESAN")).length,
        pemeliharaan: allLaptops.filter((l) => l.unit_kepemilikan === "SMA" && (l.status === "PEMELIHARAAN" || l.status === "RUSAK")).length
      }
    };
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const now = /* @__PURE__ */ new Date();
    const monthlySeries = Array.from({ length: 6 }, (_, idx) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - idx), 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const loansInMonth = visibleLoans.filter((l) => l.created_at.startsWith(ym));
      return {
        bulan: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
        jumlahPeminjaman: loansInMonth.length,
        unitSmp: loansInMonth.filter((l) => l.unit_pendidikan === "SMP").length,
        unitSma: loansInMonth.filter((l) => l.unit_pendidikan === "SMA").length
      };
    });
    const unreadNotifications = wb.sheets.NOTIFIKASI.filter(
      (n) => n.user_id === user.user_id && !n.sudah_dibaca
    ).length;
    const recentLogs = user.role_code === "PEMINJAM" ? wb.sheets.LOG_AKTIVITAS.filter((l) => l.user_id === user.user_id).slice(0, 8) : wb.sheets.LOG_AKTIVITAS.slice(0, 10);
    sendOk(res, "Data dashboard berhasil dimuat", {
      role: user.role_code,
      unitScope: unitScope ?? "SEMUA",
      stats,
      counts: {
        pengajuanMenunggu: visibleRequests.filter((r) => r.status_pengajuan === "MENUNGGU_PERSETUJUAN").length,
        pengajuanDisetujui: visibleRequests.filter((r) => r.status_pengajuan === "DISETUJUI").length,
        totalPengajuan: visibleRequests.length,
        peminjamanAktif: visibleLoans.filter((l) => l.status_transaksi === "AKTIF" || l.status_transaksi === "SEBAGIAN_DIKEMBALIKAN").length,
        perluSerahTerima: visibleLoans.filter((l) => !l.tanggal_serah_terima && l.status_transaksi === "AKTIF").length,
        totalPengembalian: visibleReturns.length,
        perluPemeriksaan: visibleReturns.filter((r) => r.status_pengembalian === "PERLU_PEMERIKSAAN").length,
        unreadNotifications
      },
      unitComparison,
      monthlySeries,
      recentLogs,
      activeLoans: visibleLoans.filter((l) => l.status_transaksi === "AKTIF" || l.status_transaksi === "SEBAGIAN_DIKEMBALIKAN").slice(0, 6).map((l) => ({
        ...l,
        nama_peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id)?.nama_lengkap ?? "-"
      })),
      pendingRequests: visibleRequests.filter((r) => r.status_pengajuan === "MENUNGGU_PERSETUJUAN").slice(0, 6).map((r) => ({
        ...r,
        nama_peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id)?.nama_lengkap ?? "-"
      }))
    });
  });
  router.get("/catalog", (req, res) => {
    const wb = readWorkbook();
    const { search = "", unit = "", merek = "", kondisi = "", status = "", sort = "kode" } = req.query;
    let items = wb.sheets.LAPTOP.filter((l) => !l.is_deleted && l.status !== "NONAKTIF");
    if (unit === "SMP" || unit === "SMA") {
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
        (l) => l.kode_inventaris.toLowerCase().includes(q) || l.merek.toLowerCase().includes(q) || l.model.toLowerCase().includes(q) || l.prosesor.toLowerCase().includes(q)
      );
    }
    items.sort((a, b) => {
      if (sort === "nama") {
        return `${a.merek} ${a.model}`.localeCompare(`${b.merek} ${b.model}`);
      }
      return a.kode_inventaris.localeCompare(b.kode_inventaris);
    });
    const enriched = items.map((l) => ({
      ...l,
      nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === l.kategori_id)?.nama_kategori ?? "-",
      nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? "-",
      aksesori: safeJsonParse(l.aksesori_json, []),
      bookable: isLaptopBookable(l)
    }));
    sendOk(res, "Katalog laptop dimuat", {
      items: enriched,
      brands: Array.from(new Set(wb.sheets.LAPTOP.filter((l) => !l.is_deleted).map((l) => l.merek))).sort()
    });
  });
  router.get("/laptops", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY")) {
      sendErr(res, "Anda tidak memiliki akses ke manajemen inventaris.", 403);
      return;
    }
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const items = wb.sheets.LAPTOP.filter((l) => !unitScope || l.unit_kepemilikan === unitScope).map((l) => ({
      ...l,
      nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === l.kategori_id)?.nama_kategori ?? "-",
      nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? "-",
      aksesori: safeJsonParse(l.aksesori_json, [])
    }));
    sendOk(res, "Data inventaris laptop", {
      items,
      categories: wb.sheets.KATEGORI,
      locations: wb.sheets.LOKASI
    });
  });
  router.get("/laptops/:id", (req, res) => {
    const wb = readWorkbook();
    const caller = optionalAuthUser(req, wb);
    const isStaff = caller?.role_code === "SUPER_ADMIN" || caller?.role_code === "PETUGAS";
    const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === req.params.id && !l.is_deleted);
    if (!laptop) {
      sendErr(res, "Laptop tidak ditemukan.", 404);
      return;
    }
    const loanHistory = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.laptop_id === laptop.laptop_id).map((d) => {
      const parent = wb.sheets.PEMINJAMAN.find((p) => p.peminjaman_id === d.peminjaman_id);
      const peminjam = wb.sheets.PEMINJAM.find((pm) => pm.peminjam_id === parent?.peminjam_id);
      return {
        ...d,
        nomor_transaksi: parent?.nomor_transaksi ?? "-",
        nama_peminjam: isStaff ? peminjam?.nama_lengkap ?? "-" : "Tercatat",
        tanggal_serah_terima: parent?.tanggal_serah_terima ?? "",
        tanggal_rencana_kembali: parent?.tanggal_rencana_kembali ?? "",
        status_transaksi: parent?.status_transaksi ?? ""
      };
    });
    const maintenanceHistory = isStaff ? wb.sheets.PEMELIHARAAN.filter((m) => m.laptop_id === laptop.laptop_id) : [];
    const statusHistory = wb.sheets.RIWAYAT_STATUS.filter((r) => r.laptop_id === laptop.laptop_id).map(
      (r) => isStaff ? r : { ...r, diubah_oleh: "Petugas" }
    );
    sendOk(res, "Detail laptop ditemukan", {
      laptop: {
        ...laptop,
        nama_kategori: wb.sheets.KATEGORI.find((k) => k.kategori_id === laptop.kategori_id)?.nama_kategori ?? "-",
        nama_lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === laptop.lokasi_id)?.nama_lokasi ?? "-",
        aksesori: safeJsonParse(laptop.aksesori_json, []),
        bookable: isLaptopBookable(laptop)
      },
      loanHistory,
      maintenanceHistory,
      statusHistory
    });
  });
  router.post("/laptops", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const unitKepemilikan = req.body?.unit_kepemilikan === "SMP" ? "SMP" : "SMA";
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY", unitKepemilikan)) {
      sendErr(res, "Anda tidak memiliki hak menambah inventaris untuk unit ini.", 403);
      return;
    }
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const kodeInventaris = String(req.body?.kode_inventaris ?? "").trim().toUpperCase();
        const merek = String(req.body?.merek ?? "").trim();
        const model = String(req.body?.model ?? "").trim();
        if (!kodeInventaris || !merek || !model) {
          return { error: "Kode inventaris, merek, dan model wajib diisi.", status: 400 };
        }
        if (wb.sheets.LAPTOP.some((l) => l.kode_inventaris.toUpperCase() === kodeInventaris)) {
          return { error: `Kode inventaris '${kodeInventaris}' sudah terdaftar.`, status: 409 };
        }
        const fotoUrl = validateSafePhotoUrl(req.body?.foto_url);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const newLaptop = {
          laptop_id: generateId("LPT"),
          kode_inventaris: kodeInventaris,
          merek,
          model,
          nomor_seri: String(req.body?.nomor_seri ?? "").trim(),
          prosesor: String(req.body?.prosesor ?? "").trim(),
          ram: String(req.body?.ram ?? "").trim(),
          penyimpanan: String(req.body?.penyimpanan ?? "").trim(),
          ukuran_layar: String(req.body?.ukuran_layar ?? "14 inci").trim(),
          sistem_operasi: String(req.body?.sistem_operasi ?? "Windows 11").trim(),
          tahun_pembelian: Number(req.body?.tahun_pembelian ?? (/* @__PURE__ */ new Date()).getFullYear()),
          kategori_id: String(req.body?.kategori_id ?? "KAT-02"),
          lokasi_id: String(req.body?.lokasi_id ?? (unitKepemilikan === "SMP" ? "LOK-SMP-01" : "LOK-SMA-01")),
          unit_kepemilikan: unitKepemilikan,
          kondisi: req.body?.kondisi ?? "BAIK",
          status: req.body?.status ?? "TERSEDIA",
          foto_url: fotoUrl || "/src/assets/images/laptop_hp_probook_1796651820410.jpg",
          aksesori_json: JSON.stringify(Array.isArray(req.body?.aksesori) ? req.body.aksesori : ["Charger Original"]),
          catatan: String(req.body?.catatan ?? "").trim(),
          is_deleted: false,
          created_at: now,
          updated_at: now
        };
        wb.sheets.LAPTOP.push(newLaptop);
        appendStatusHistory(wb, {
          laptop_id: newLaptop.laptop_id,
          status_lama: "-",
          status_baru: newLaptop.status,
          kondisi_lama: "-",
          kondisi_baru: newLaptop.kondisi,
          referensi_transaksi: "REGISTRASI_AWAL",
          keterangan: "Penambahan inventaris laptop baru",
          diubah_oleh: user.username
        });
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_LAPTOP", "INVENTARIS", newLaptop.laptop_id, `Menambahkan laptop ${newLaptop.kode_inventaris} (${merek} ${model}).`);
        writeWorkbook(wb);
        return { laptop: newLaptop };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Laptop berhasil ditambahkan ke inventaris.", result.laptop, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal menambah laptop.", 400);
    }
  });
  router.put("/laptops/:id", requireAuth, async (req, res) => {
    const user = req.currentUser;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idx = wb.sheets.LAPTOP.findIndex((l) => l.laptop_id === req.params.id);
        if (idx === -1) return { error: "Laptop tidak ditemukan.", status: 404 };
        const existing = wb.sheets.LAPTOP[idx];
        if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY", existing.unit_kepemilikan)) {
          return { error: "Anda tidak memiliki hak mengubah inventaris unit ini.", status: 403 };
        }
        const nextCode = String(req.body?.kode_inventaris ?? existing.kode_inventaris).trim().toUpperCase();
        if (wb.sheets.LAPTOP.some((l) => l.laptop_id !== existing.laptop_id && l.kode_inventaris.toUpperCase() === nextCode)) {
          return { error: `Kode inventaris '${nextCode}' sudah digunakan laptop lain.`, status: 409 };
        }
        const fotoUrl = req.body?.foto_url !== void 0 ? validateSafePhotoUrl(req.body.foto_url) : existing.foto_url;
        const nextStatus = req.body?.status ?? existing.status;
        const nextCondition = req.body?.kondisi ?? existing.kondisi;
        const updated = {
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
          unit_kepemilikan: req.body?.unit_kepemilikan ?? existing.unit_kepemilikan,
          kondisi: nextCondition,
          status: nextStatus,
          foto_url: fotoUrl || existing.foto_url,
          aksesori_json: Array.isArray(req.body?.aksesori) ? JSON.stringify(req.body.aksesori) : existing.aksesori_json,
          catatan: String(req.body?.catatan ?? existing.catatan).trim(),
          is_deleted: req.body?.is_deleted !== void 0 ? Boolean(req.body.is_deleted) : existing.is_deleted,
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        };
        wb.sheets.LAPTOP[idx] = updated;
        if (existing.status !== updated.status || existing.kondisi !== updated.kondisi) {
          appendStatusHistory(wb, {
            laptop_id: updated.laptop_id,
            status_lama: existing.status,
            status_baru: updated.status,
            kondisi_lama: existing.kondisi,
            kondisi_baru: updated.kondisi,
            referensi_transaksi: "EDIT_INVENTARIS",
            keterangan: String(req.body?.alasan_perubahan ?? "Pembaruan data inventaris oleh petugas"),
            diubah_oleh: user.username
          });
        }
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "EDIT_LAPTOP", "INVENTARIS", updated.laptop_id, `Memperbarui laptop ${updated.kode_inventaris}.`);
        writeWorkbook(wb);
        return { laptop: updated };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Data laptop berhasil diperbarui.", result.laptop);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal memperbarui laptop.", 400);
    }
  });
  router.delete("/laptops/:id", requireAuth, async (req, res) => {
    const user = req.currentUser;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idx = wb.sheets.LAPTOP.findIndex((l) => l.laptop_id === req.params.id);
        if (idx === -1) return { error: "Laptop tidak ditemukan.", status: 404 };
        const existing = wb.sheets.LAPTOP[idx];
        if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY", existing.unit_kepemilikan)) {
          return { error: "Anda tidak memiliki hak menghapus inventaris unit ini.", status: 403 };
        }
        const integrityCheck = canDeleteLaptop({
          laptop: existing,
          requests: wb.sheets.PENGAJUAN,
          loanDetails: wb.sheets.DETAIL_PEMINJAMAN,
          returnDetails: wb.sheets.DETAIL_PENGEMBALIAN,
          maintenances: wb.sheets.PEMELIHARAAN
        });
        if (!integrityCheck.allowed) {
          return { error: integrityCheck.reason ?? "Laptop tidak dapat dihapus.", status: 409 };
        }
        wb.sheets.LAPTOP.splice(idx, 1);
        wb.sheets.RIWAYAT_STATUS = wb.sheets.RIWAYAT_STATUS.filter(
          (r) => r.laptop_id !== existing.laptop_id
        );
        for (const reqRow of wb.sheets.PENGAJUAN) {
          const picked = safeJsonParse(reqRow.laptop_pilihan_ids_json, []);
          if (picked.includes(existing.laptop_id)) {
            reqRow.laptop_pilihan_ids_json = JSON.stringify(picked.filter((id) => id !== existing.laptop_id));
          }
        }
        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          "HAPUS_LAPTOP",
          "INVENTARIS",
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
      sendErr(res, err instanceof Error ? err.message : "Gagal menghapus laptop.", 400);
    }
  });
  router.get("/categories", requireAuth, (_req, res) => {
    const wb = readWorkbook();
    sendOk(res, "Daftar kategori", wb.sheets.KATEGORI);
  });
  router.post("/categories", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const nama = String(req.body?.nama_kategori ?? "").trim();
    const kode = String(req.body?.kode_kategori ?? "").trim().toUpperCase();
    if (!nama || !kode) {
      sendErr(res, "Kode dan nama kategori wajib diisi.", 400);
      return;
    }
    const created = await withLock(() => {
      const wb = readWorkbook();
      const rec = {
        kategori_id: generateId("KAT"),
        kode_kategori: kode,
        nama_kategori: nama,
        deskripsi: String(req.body?.deskripsi ?? "").trim(),
        is_active: true
      };
      wb.sheets.KATEGORI.push(rec);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_KATEGORI", "KATEGORI", rec.kategori_id, `Menambahkan kategori ${nama}.`);
      writeWorkbook(wb);
      return rec;
    });
    sendOk(res, "Kategori ditambahkan.", created, 201);
  });
  router.get("/locations", requireAuth, (_req, res) => {
    const wb = readWorkbook();
    sendOk(res, "Daftar lokasi", wb.sheets.LOKASI);
  });
  router.post("/locations", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_INVENTORY")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const nama = String(req.body?.nama_lokasi ?? "").trim();
    const kode = String(req.body?.kode_lokasi ?? "").trim().toUpperCase();
    const unit = req.body?.unit_pendidikan === "SMP" ? "SMP" : "SMA";
    if (!nama || !kode) {
      sendErr(res, "Kode dan nama lokasi wajib diisi.", 400);
      return;
    }
    const created = await withLock(() => {
      const wb = readWorkbook();
      const rec = {
        lokasi_id: generateId("LOK"),
        kode_lokasi: kode,
        nama_lokasi: nama,
        unit_pendidikan: unit,
        gedung_ruang: String(req.body?.gedung_ruang ?? "").trim(),
        penanggung_jawab: String(req.body?.penanggung_jawab ?? "").trim(),
        is_active: true
      };
      wb.sheets.LOKASI.push(rec);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_LOKASI", "LOKASI", rec.lokasi_id, `Menambahkan lokasi ${nama} (${unit}).`);
      writeWorkbook(wb);
      return rec;
    });
    sendOk(res, "Lokasi ditambahkan.", created, 201);
  });
  router.get("/borrowers", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    if (user.role_code === "PEMINJAM") {
      const own = wb.sheets.PEMINJAM.filter((p) => p.peminjam_id === user.peminjam_id);
      sendOk(res, "Profil peminjam", own);
      return;
    }
    const unitScope = getEffectiveUnitScope(user, wb);
    const list = wb.sheets.PEMINJAM.filter((p) => !unitScope || p.unit_pendidikan === unitScope);
    sendOk(res, "Daftar peminjam", list);
  });
  router.post("/borrowers", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const unit = req.body?.unit_pendidikan === "SMP" ? "SMP" : "SMA";
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_BORROWERS", unit)) {
      sendErr(res, "Akses ditolak untuk menambah peminjam unit ini.", 403);
      return;
    }
    const nama = String(req.body?.nama_lengkap ?? "").trim();
    const nomorInduk = String(req.body?.nomor_induk ?? "").trim();
    if (!nama || !nomorInduk) {
      sendErr(res, "Nama lengkap dan nomor induk (NIP/NIS) wajib diisi.", 400);
      return;
    }
    const result = await withLock(() => {
      const wb = readWorkbook();
      if (wb.sheets.PEMINJAM.some((p) => p.nomor_induk === nomorInduk)) {
        return { error: `Nomor induk '${nomorInduk}' sudah terdaftar.`, status: 409 };
      }
      const created = {
        peminjam_id: generateId("PMJ"),
        user_id: String(req.body?.user_id ?? ""),
        nomor_induk: nomorInduk,
        nama_lengkap: nama,
        unit_pendidikan: unit,
        tipe_peminjam: req.body?.tipe_peminjam ?? "GURU",
        kelas_jabatan: String(req.body?.kelas_jabatan ?? "").trim(),
        status_aktif: true,
        created_at: (/* @__PURE__ */ new Date()).toISOString()
      };
      wb.sheets.PEMINJAM.push(created);
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_PEMINJAM", "PEMINJAM", created.peminjam_id, `Menambahkan peminjam ${nama} (${unit}).`);
      writeWorkbook(wb);
      return { borrower: created };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Data peminjam berhasil ditambahkan.", result.borrower, 201);
  });
  router.put("/borrowers/:id", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAM.findIndex((p) => p.peminjam_id === req.params.id);
      if (idx === -1) return { error: "Peminjam tidak ditemukan.", status: 404 };
      const existing = wb.sheets.PEMINJAM[idx];
      const targetUnit = req.body?.unit_pendidikan === "SMP" || req.body?.unit_pendidikan === "SMA" ? req.body.unit_pendidikan : existing.unit_pendidikan;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_BORROWERS", existing.unit_pendidikan) || !checkPermission(user.role_code, user.unit_akses, "MANAGE_BORROWERS", targetUnit)) {
        return { error: "Akses ditolak.", status: 403 };
      }
      const nextNomorInduk = String(req.body?.nomor_induk ?? existing.nomor_induk).trim();
      const nextNama = String(req.body?.nama_lengkap ?? existing.nama_lengkap).trim();
      if (!nextNomorInduk || !nextNama) {
        return { error: "Nomor induk (NIP/NIS) dan nama lengkap wajib diisi.", status: 400 };
      }
      if (wb.sheets.PEMINJAM.some((p) => p.peminjam_id !== existing.peminjam_id && p.nomor_induk === nextNomorInduk)) {
        return { error: `Nomor induk '${nextNomorInduk}' sudah terdaftar pada peminjam lain.`, status: 409 };
      }
      wb.sheets.PEMINJAM[idx] = {
        ...existing,
        nomor_induk: nextNomorInduk,
        nama_lengkap: nextNama,
        unit_pendidikan: targetUnit,
        tipe_peminjam: req.body?.tipe_peminjam ?? existing.tipe_peminjam,
        kelas_jabatan: String(req.body?.kelas_jabatan ?? existing.kelas_jabatan).trim(),
        status_aktif: req.body?.status_aktif !== void 0 ? Boolean(req.body.status_aktif) : existing.status_aktif
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "EDIT_PEMINJAM", "PEMINJAM", existing.peminjam_id, `Memperbarui peminjam ${wb.sheets.PEMINJAM[idx].nama_lengkap}.`);
      writeWorkbook(wb);
      return { borrower: wb.sheets.PEMINJAM[idx] };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Data peminjam diperbarui.", result.borrower);
  });
  router.delete("/borrowers/:id", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAM.findIndex((p) => p.peminjam_id === req.params.id);
      if (idx === -1) return { error: "Peminjam tidak ditemukan.", status: 404 };
      const existing = wb.sheets.PEMINJAM[idx];
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_BORROWERS", existing.unit_pendidikan)) {
        return { error: "Akses ditolak untuk menghapus peminjam unit ini.", status: 403 };
      }
      const integrityCheck = canDeleteBorrower(
        existing.peminjam_id,
        wb.sheets.PENGAJUAN,
        wb.sheets.PEMINJAMAN
      );
      if (!integrityCheck.allowed) {
        return { error: integrityCheck.reason ?? "Peminjam tidak dapat dihapus.", status: 409 };
      }
      wb.sheets.PEMINJAM.splice(idx, 1);
      appendLog(
        wb,
        { user_id: user.user_id, username: user.username, role: user.role_code },
        "HAPUS_PEMINJAM",
        "PEMINJAM",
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
    sendOk(res, "Data peminjam berhasil dihapus.", result.deleted);
  });
  router.get("/users", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_USERS")) {
      sendErr(res, "Hanya Super Admin yang dapat mengelola akun pengguna.", 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(res, "Daftar pengguna sistem", {
      users: wb.sheets.USERS.map((u) => toSafeUser(u, wb)),
      roles: wb.sheets.ROLES
    });
  });
  router.post("/users", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_USERS")) {
      sendErr(res, "Hanya Super Admin yang dapat menambah akun pengguna.", 403);
      return;
    }
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const namaLengkap = String(req.body?.nama_lengkap ?? "").trim();
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const roleId = String(req.body?.role_id ?? "ROL-PEMINJAM");
    const unitAkses = req.body?.unit_akses ?? "SMA";
    if (!username || !namaLengkap || password.length < 6) {
      sendErr(res, "Username, nama lengkap, dan password minimal 6 karakter wajib diisi.", 400);
      return;
    }
    const result = await withLock(() => {
      const wb = readWorkbook();
      if (wb.sheets.USERS.some((u) => u.username.toLowerCase() === username || email && u.email.toLowerCase() === email)) {
        return { error: "Username atau email sudah digunakan.", status: 409 };
      }
      if (!wb.sheets.ROLES.some((r) => r.role_id === roleId)) {
        return { error: "Role tidak valid.", status: 400 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const userId = generateId("USR");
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
        locked_until: "",
        last_login: "",
        created_at: now,
        updated_at: now
      });
      if (roleId === "ROL-PEMINJAM") {
        wb.sheets.PEMINJAM.push({
          peminjam_id: generateId("PMJ"),
          user_id: userId,
          nomor_induk: String(req.body?.nomor_induk ?? generateId("NI")).trim(),
          nama_lengkap: namaLengkap,
          unit_pendidikan: unitAkses === "SMP" ? "SMP" : "SMA",
          tipe_peminjam: req.body?.tipe_peminjam ?? "GURU",
          kelas_jabatan: String(req.body?.kelas_jabatan ?? "Guru / Staf").trim(),
          status_aktif: true,
          created_at: now
        });
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_USER", "USERS", userId, `Menambahkan akun ${username} (${roleId}).`);
      writeWorkbook(wb);
      return { created: toSafeUser(wb.sheets.USERS.find((u) => u.user_id === userId), wb) };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Akun pengguna berhasil dibuat.", result.created, 201);
  });
  router.put("/users/:id", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_USERS")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.USERS.findIndex((u) => u.user_id === req.params.id);
      if (idx === -1) return { error: "Pengguna tidak ditemukan.", status: 404 };
      const existing = wb.sheets.USERS[idx];
      if (existing.user_id === user.user_id && req.body?.status_aktif === false) {
        return { error: "Anda tidak dapat menonaktifkan akun sendiri.", status: 400 };
      }
      wb.sheets.USERS[idx] = {
        ...existing,
        nama_lengkap: String(req.body?.nama_lengkap ?? existing.nama_lengkap).trim(),
        role_id: String(req.body?.role_id ?? existing.role_id),
        unit_akses: req.body?.unit_akses ?? existing.unit_akses,
        status_aktif: req.body?.status_aktif !== void 0 ? Boolean(req.body.status_aktif) : existing.status_aktif,
        password_hash: req.body?.new_password && String(req.body.new_password).length >= 6 ? hashPassword(String(req.body.new_password)) : existing.password_hash,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "EDIT_USER", "USERS", existing.user_id, `Memperbarui akun ${existing.username}.`);
      writeWorkbook(wb);
      return { updated: toSafeUser(wb.sheets.USERS[idx], wb) };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Data pengguna diperbarui.", result.updated);
  });
  router.get("/requests", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    let requests = wb.sheets.PENGAJUAN;
    if (user.role_code === "PEMINJAM") {
      requests = requests.filter((r) => r.peminjam_id === user.peminjam_id);
    } else if (unitScope) {
      requests = requests.filter((r) => r.unit_pendidikan === unitScope);
    }
    const enriched = requests.map((r) => {
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id);
      const preferredIds = safeJsonParse(r.laptop_pilihan_ids_json, []);
      const preferredLaptops = preferredIds.map((id) => wb.sheets.LAPTOP.find((l) => l.laptop_id === id)).filter(Boolean).map((l) => ({ laptop_id: l.laptop_id, kode_inventaris: l.kode_inventaris, merek: l.merek, model: l.model }));
      return {
        ...r,
        nama_peminjam: borrower?.nama_lengkap ?? "-",
        tipe_peminjam: borrower?.tipe_peminjam ?? "-",
        preferred_laptops: preferredLaptops
      };
    });
    sendOk(res, "Daftar pengajuan peminjaman", enriched);
  });
  router.post("/requests", requireAuth, async (req, res) => {
    const user = req.currentUser;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idempotencyKey = String(req.body?.idempotency_key ?? "").trim();
        if (idempotencyKey) {
          const dup = wb.sheets.PENGAJUAN.find((r) => r.idempotency_key === idempotencyKey);
          if (dup) {
            return { request: dup, deduplicated: true };
          }
        }
        let peminjamId = String(req.body?.peminjam_id ?? "").trim();
        if (user.role_code === "PEMINJAM") {
          if (!user.peminjam_id) {
            const newBorrower = {
              peminjam_id: generateId("PMJ"),
              user_id: user.user_id,
              nomor_induk: generateId("NI"),
              nama_lengkap: user.nama_lengkap,
              unit_pendidikan: user.unit_akses === "SMP" ? "SMP" : "SMA",
              tipe_peminjam: "GURU",
              kelas_jabatan: String(req.body?.kelas_jabatan ?? "Guru / Staf").trim(),
              status_aktif: true,
              created_at: (/* @__PURE__ */ new Date()).toISOString()
            };
            wb.sheets.PEMINJAM.push(newBorrower);
            peminjamId = newBorrower.peminjam_id;
          } else {
            peminjamId = user.peminjam_id;
          }
        }
        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === peminjamId);
        const maxPerRequest = Number(
          wb.sheets.PENGATURAN.find((p) => p.kunci === "MAX_LAPTOP_PER_PENGAJUAN")?.nilai ?? 10
        );
        const preferredIds = Array.isArray(req.body?.laptop_pilihan_ids) ? req.body.laptop_pilihan_ids.map(String) : [];
        const jumlahLaptop = Number(req.body?.jumlah_laptop ?? 1);
        const tanggalPeminjaman = String(req.body?.tanggal_peminjaman ?? "").trim();
        const mulaiDariJam = String(req.body?.mulai_dari_jam ?? "").trim();
        const sampaiJam = String(req.body?.sampai_jam ?? "").trim();
        const mataPelajaran = String(req.body?.mata_pelajaran ?? "").trim();
        const keperluan = String(req.body?.keperluan ?? "").trim();
        if (!mataPelajaran || !keperluan) {
          return { error: "Mata pelajaran dan keperluan wajib diisi.", status: 400 };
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
          requests: wb.sheets.PENGAJUAN
        });
        if (!validation.valid) {
          return { error: validation.error ?? "Pengajuan tidak valid.", status: 400 };
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const pengajuanId = generateId("PGJ");
        const seq = String(wb.sheets.PENGAJUAN.length + 1).padStart(4, "0");
        const created = {
          pengajuan_id: pengajuanId,
          nomor_pengajuan: `REQ-${now.slice(0, 7).replace("-", "")}-${seq}`,
          peminjam_id: borrower.peminjam_id,
          unit_pendidikan: req.body?.unit_pendidikan === "SMP" || req.body?.unit_pendidikan === "SMA" ? req.body.unit_pendidikan : borrower.unit_pendidikan,
          kelas_jabatan: String(req.body?.kelas_jabatan ?? borrower.kelas_jabatan).trim(),
          mata_pelajaran: mataPelajaran,
          keperluan,
          tanggal_peminjaman: tanggalPeminjaman,
          mulai_dari_jam: mulaiDariJam,
          sampai_jam: sampaiJam,
          jumlah_laptop: jumlahLaptop,
          laptop_pilihan_ids_json: JSON.stringify(preferredIds),
          keterangan: String(req.body?.keterangan ?? "").trim(),
          status_pengajuan: "MENUNGGU_PERSETUJUAN",
          diproses_oleh: "",
          waktu_proses: "",
          catatan_persetujuan: "",
          idempotency_key: idempotencyKey || generateId("IDEMP"),
          created_at: now,
          updated_at: now
        };
        wb.sheets.PENGAJUAN.unshift(created);
        if (borrower?.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: "Pengajuan Peminjaman Terkirim",
            pesan: `Pengajuan ${created.nomor_pengajuan} (${created.jumlah_laptop} unit) menunggu persetujuan petugas.`,
            tipe: "INFO",
            referensi_id: created.pengajuan_id
          });
        }
        for (const staff of wb.sheets.USERS) {
          if ((staff.role_id === "ROL-ADMIN" || staff.role_id === "ROL-PETUGAS") && (staff.unit_akses === "SEMUA" || staff.unit_akses === created.unit_pendidikan)) {
            createNotificationRecord(wb, {
              user_id: staff.user_id,
              judul: "Pengajuan Baru Masuk",
              pesan: `${borrower.nama_lengkap} (${created.unit_pendidikan}) mengajukan ${created.jumlah_laptop} laptop untuk ${created.keperluan} (${created.mata_pelajaran}).`,
              tipe: "INFO",
              referensi_id: created.pengajuan_id
            });
          }
        }
        appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "AJUKAN_PEMINJAMAN", "PENGAJUAN", created.pengajuan_id, `Pengajuan ${created.nomor_pengajuan} sejumlah ${created.jumlah_laptop} unit.`);
        writeWorkbook(wb);
        return { request: created, deduplicated: false };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan.", result.request, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal mengirim pengajuan.", 500);
    }
  });
  router.get("/public/borrowers/search", (req, res) => {
    const q = String(req.query.q ?? "").trim();
    const wb = readWorkbook();
    const items = searchPublicBorrowers(wb.sheets.PEMINJAM, q, 15);
    sendOk(res, "Hasil pencarian peminjam", {
      items,
      requiresMinChars: q.length > 0 && q.length < 3 && items.length === 0
    });
  });
  router.post("/public/requests", async (req, res) => {
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const idempotencyKey = String(req.body?.idempotency_key ?? "").trim();
        if (idempotencyKey) {
          const dup = wb.sheets.PENGAJUAN.find((r) => r.idempotency_key === idempotencyKey);
          if (dup) {
            const dupBorrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === dup.peminjam_id);
            return {
              summary: {
                pengajuan_id: dup.pengajuan_id,
                nomor_pengajuan: dup.nomor_pengajuan,
                nama_peminjam: dupBorrower?.nama_lengkap ?? "-",
                nomor_induk: dupBorrower?.nomor_induk ?? "-",
                unit_pendidikan: dup.unit_pendidikan,
                kelas_jabatan: dup.kelas_jabatan,
                mata_pelajaran: dup.mata_pelajaran,
                keperluan: dup.keperluan,
                tanggal_peminjaman: dup.tanggal_peminjaman,
                mulai_dari_jam: dup.mulai_dari_jam,
                sampai_jam: dup.sampai_jam,
                jumlah_laptop: dup.jumlah_laptop,
                status_pengajuan: dup.status_pengajuan
              }
            };
          }
        }
        const peminjamId = String(req.body?.peminjam_id ?? "").trim();
        const nomorIndukInput = String(req.body?.nomor_induk ?? "").trim();
        if (!peminjamId) {
          return { error: "Silakan cari dan pilih data peminjam berdasarkan NISN/NIP atau minimal 3 karakter nama.", status: 400 };
        }
        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === peminjamId);
        if (!borrower) {
          return { error: "Data peminjam tidak ditemukan. Pastikan NISN/NIP atau nama sudah terdaftar.", status: 404 };
        }
        if (nomorIndukInput && borrower.nomor_induk.toLowerCase() !== nomorIndukInput.toLowerCase()) {
          return { error: "NISN/NIP tidak cocok dengan data peminjam terpilih.", status: 400 };
        }
        const maxPerRequest = Number(
          wb.sheets.PENGATURAN.find((p) => p.kunci === "MAX_LAPTOP_PER_PENGAJUAN")?.nilai ?? 10
        );
        const preferredIds = Array.isArray(req.body?.laptop_pilihan_ids) ? req.body.laptop_pilihan_ids.map(String) : [];
        const jumlahLaptop = Number(req.body?.jumlah_laptop ?? 1);
        const tanggalPeminjaman = String(req.body?.tanggal_peminjaman ?? "").trim();
        const mulaiDariJam = String(req.body?.mulai_dari_jam ?? "").trim();
        const sampaiJam = String(req.body?.sampai_jam ?? "").trim();
        const mataPelajaran = String(req.body?.mata_pelajaran ?? "").trim();
        const keperluan = String(req.body?.keperluan ?? "").trim();
        if (!mataPelajaran || !keperluan) {
          return { error: "Mata pelajaran dan keperluan wajib diisi.", status: 400 };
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
          requests: wb.sheets.PENGAJUAN
        });
        if (!validation.valid) {
          return { error: validation.error ?? "Pengajuan tidak valid.", status: 400 };
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const pengajuanId = generateId("PGJ");
        const seq = String(wb.sheets.PENGAJUAN.length + 1).padStart(4, "0");
        const created = {
          pengajuan_id: pengajuanId,
          nomor_pengajuan: `REQ-${now.slice(0, 7).replace("-", "")}-${seq}`,
          peminjam_id: borrower.peminjam_id,
          unit_pendidikan: req.body?.unit_pendidikan === "SMP" || req.body?.unit_pendidikan === "SMA" ? req.body.unit_pendidikan : borrower.unit_pendidikan,
          kelas_jabatan: String(req.body?.kelas_jabatan ?? borrower.kelas_jabatan).trim() || borrower.kelas_jabatan,
          mata_pelajaran: mataPelajaran,
          keperluan,
          tanggal_peminjaman: tanggalPeminjaman,
          mulai_dari_jam: mulaiDariJam,
          sampai_jam: sampaiJam,
          jumlah_laptop: jumlahLaptop,
          laptop_pilihan_ids_json: JSON.stringify(preferredIds),
          keterangan: String(req.body?.keterangan ?? "").trim(),
          status_pengajuan: "MENUNGGU_PERSETUJUAN",
          diproses_oleh: "",
          waktu_proses: "",
          catatan_persetujuan: "",
          idempotency_key: idempotencyKey || generateId("IDEMP"),
          created_at: now,
          updated_at: now
        };
        wb.sheets.PENGAJUAN.unshift(created);
        if (borrower.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: "Pengajuan Peminjaman Terkirim",
            pesan: `Pengajuan ${created.nomor_pengajuan} (${created.jumlah_laptop} unit) menunggu persetujuan petugas.`,
            tipe: "INFO",
            referensi_id: created.pengajuan_id
          });
        }
        for (const staff of wb.sheets.USERS) {
          if ((staff.role_id === "ROL-ADMIN" || staff.role_id === "ROL-PETUGAS") && (staff.unit_akses === "SEMUA" || staff.unit_akses === created.unit_pendidikan)) {
            createNotificationRecord(wb, {
              user_id: staff.user_id,
              judul: "Pengajuan Publik Baru Masuk",
              pesan: `${borrower.nama_lengkap} (${created.unit_pendidikan}) mengajukan ${created.jumlah_laptop} laptop untuk ${created.keperluan} (${created.mata_pelajaran}).`,
              tipe: "INFO",
              referensi_id: created.pengajuan_id
            });
          }
        }
        appendLog(
          wb,
          { user_id: borrower.peminjam_id, username: `PUBLIK:${borrower.nomor_induk}`, role: "PUBLIK" },
          "AJUKAN_PEMINJAMAN_PUBLIK",
          "PENGAJUAN",
          created.pengajuan_id,
          `Pengajuan publik ${created.nomor_pengajuan} oleh ${borrower.nama_lengkap} sejumlah ${created.jumlah_laptop} unit.`
        );
        writeWorkbook(wb);
        const preferredLaptops = preferredIds.map((id) => wb.sheets.LAPTOP.find((l) => l.laptop_id === id)).filter(Boolean).map((l) => ({ kode_inventaris: l.kode_inventaris, merek: l.merek, model: l.model }));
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
            preferred_laptops: preferredLaptops
          }
        };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan petugas.", result.summary, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal mengirim pengajuan.", 500);
    }
  });
  router.get("/public/requests/status", (req, res) => {
    const nomor = String(req.query.nomor ?? "").trim().toUpperCase();
    const nomorInduk = String(req.query.nomor_induk ?? "").trim().toLowerCase();
    if (!nomor || !nomorInduk) {
      sendErr(res, "Masukkan nomor pengajuan dan NISN/NIP peminjam.", 400);
      return;
    }
    const wb = readWorkbook();
    const found = wb.sheets.PENGAJUAN.find((r) => r.nomor_pengajuan.toUpperCase() === nomor);
    if (!found) {
      sendErr(res, "Pengajuan tidak ditemukan atau NISN/NIP tidak sesuai.", 404);
      return;
    }
    const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === found.peminjam_id);
    if (!borrower || borrower.nomor_induk.toLowerCase() !== nomorInduk) {
      sendErr(res, "Pengajuan tidak ditemukan atau NISN/NIP tidak sesuai.", 404);
      return;
    }
    sendOk(res, "Status pengajuan ditemukan", {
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
      catatan_persetujuan: found.catatan_persetujuan
    });
  });
  router.post("/requests/:id/cancel", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
      if (idx === -1) return { error: "Pengajuan tidak ditemukan.", status: 404 };
      const existing = wb.sheets.PENGAJUAN[idx];
      if (!canCancelRequest(existing, user)) {
        return { error: "Anda tidak dapat membatalkan pengajuan ini atau status sudah diproses.", status: 403 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      wb.sheets.PENGAJUAN[idx] = {
        ...existing,
        status_pengajuan: "DIBATALKAN",
        diproses_oleh: user.user_id,
        waktu_proses: now,
        catatan_persetujuan: "Dibatalkan oleh pemohon/admin.",
        updated_at: now
      };
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "BATAL_PENGAJUAN", "PENGAJUAN", existing.pengajuan_id, `Pengajuan ${existing.nomor_pengajuan} dibatalkan.`);
      writeWorkbook(wb);
      return { request: wb.sheets.PENGAJUAN[idx] };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Pengajuan berhasil dibatalkan.", result.request);
  });
  router.post("/requests/:id/approve", requireAuth, async (req, res) => {
    const user = req.currentUser;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const reqIdx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
        if (reqIdx === -1) return { error: "Pengajuan tidak ditemukan.", status: 404 };
        const pengajuan = wb.sheets.PENGAJUAN[reqIdx];
        if (!checkPermission(user.role_code, user.unit_akses, "APPROVE_REQUESTS", pengajuan.unit_pendidikan)) {
          return { error: "Anda tidak memiliki hak menyetujui pengajuan untuk unit ini.", status: 403 };
        }
        if (pengajuan.status_pengajuan !== "MENUNGGU_PERSETUJUAN") {
          return { error: `Pengajuan sudah berstatus ${pengajuan.status_pengajuan} dan tidak boleh disetujui dua kali.`, status: 409 };
        }
        const idempotencyKey = String(req.body?.idempotency_key ?? "").trim();
        if (idempotencyKey && wb.sheets.PEMINJAMAN.some((l) => l.idempotency_key === idempotencyKey)) {
          return { error: "Transaksi persetujuan ini sudah diproses sebelumnya.", status: 409 };
        }
        const allocatedIds = Array.isArray(req.body?.laptop_ids) ? Array.from(new Set(req.body.laptop_ids.map(String))) : [];
        if (allocatedIds.length !== pengajuan.jumlah_laptop) {
          return {
            error: `Harap pilih tepat ${pengajuan.jumlah_laptop} unit laptop yang akan dialokasikan.`,
            status: 400
          };
        }
        const laptopsToAllocate = [];
        for (const laptopId of allocatedIds) {
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === laptopId);
          if (!laptop || !isLaptopBookable(laptop)) {
            return {
              error: `Laptop ${laptop?.kode_inventaris ?? laptopId} sudah tidak tersedia untuk dialokasikan.`,
              status: 409
            };
          }
          if (hasLaptopScheduleConflict(
            laptopId,
            `${pengajuan.tanggal_peminjaman}T${pengajuan.mulai_dari_jam}:00+07:00`,
            `${pengajuan.tanggal_peminjaman}T${pengajuan.sampai_jam}:00+07:00`,
            wb.sheets.PEMINJAMAN,
            wb.sheets.DETAIL_PEMINJAMAN,
            void 0,
            wb.sheets.PENGAJUAN
          )) {
            return {
              error: `Laptop ${laptop.kode_inventaris} memiliki benturan jadwal dengan transaksi aktif lain.`,
              status: 409
            };
          }
          laptopsToAllocate.push(laptop);
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const catatanPersetujuan = String(req.body?.catatan_persetujuan ?? "Disetujui dan unit telah dialokasikan.").trim();
        const namaGuruMapel = String(req.body?.nama_guru_mapel ?? "").trim();
        wb.sheets.PENGAJUAN[reqIdx] = {
          ...pengajuan,
          status_pengajuan: "DISETUJUI",
          diproses_oleh: user.user_id,
          waktu_proses: now,
          catatan_persetujuan: catatanPersetujuan,
          updated_at: now
        };
        const peminjamanId = generateId("PJM");
        const seq = String(wb.sheets.PEMINJAMAN.length + 1).padStart(4, "0");
        const nomorTransaksi = `TRX-${now.slice(0, 7).replace("-", "")}-${seq}`;
        const loanRecord = {
          peminjaman_id: peminjamanId,
          nomor_transaksi: nomorTransaksi,
          pengajuan_id: pengajuan.pengajuan_id,
          peminjam_id: pengajuan.peminjam_id,
          unit_pendidikan: pengajuan.unit_pendidikan,
          tanggal_serah_terima: "",
          // Filled at physical handover
          tanggal_rencana_kembali: `${pengajuan.tanggal_peminjaman}T${pengajuan.sampai_jam}:00+07:00`,
          petugas_serah_id: user.user_id,
          nama_guru_mapel: namaGuruMapel,
          kelengkapan_serah_json: JSON.stringify(["Charger", "Tas Laptop"]),
          catatan_serah: "",
          status_transaksi: "AKTIF",
          idempotency_key: idempotencyKey || generateId("IDEMP"),
          created_at: now,
          updated_at: now
        };
        wb.sheets.PEMINJAMAN.unshift(loanRecord);
        for (const laptop of laptopsToAllocate) {
          const detail = {
            detail_peminjaman_id: generateId("DPM"),
            peminjaman_id: peminjamanId,
            laptop_id: laptop.laptop_id,
            kode_inventaris: laptop.kode_inventaris,
            kondisi_saat_dipinjam: laptop.kondisi,
            kelengkapan_json: laptop.aksesori_json,
            status_item: "DIPESAN",
            created_at: now
          };
          wb.sheets.DETAIL_PEMINJAMAN.push(detail);
          const prevStatus = laptop.status;
          laptop.status = "DIPESAN";
          laptop.updated_at = now;
          appendStatusHistory(wb, {
            laptop_id: laptop.laptop_id,
            status_lama: prevStatus,
            status_baru: "DIPESAN",
            kondisi_lama: laptop.kondisi,
            kondisi_baru: laptop.kondisi,
            referensi_transaksi: nomorTransaksi,
            keterangan: `Dialokasikan untuk pengajuan ${pengajuan.nomor_pengajuan}`,
            diubah_oleh: user.username
          });
        }
        const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === pengajuan.peminjam_id);
        if (borrower?.user_id) {
          createNotificationRecord(wb, {
            user_id: borrower.user_id,
            judul: "Pengajuan Disetujui \u2014 Siap Diambil",
            pesan: `Pengajuan ${pengajuan.nomor_pengajuan} disetujui (${nomorTransaksi}). Silakan ambil ${laptopsToAllocate.length} laptop di ruang petugas.`,
            tipe: "SUKSES",
            referensi_id: peminjamanId
          });
        }
        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          "SETUJUI_PENGAJUAN",
          "PERSETUJUAN",
          pengajuan.pengajuan_id,
          `Menyetujui ${pengajuan.nomor_pengajuan} -> ${nomorTransaksi} (${laptopsToAllocate.map((l) => l.kode_inventaris).join(", ")}).`
        );
        writeWorkbook(wb);
        return { loan: loanRecord, allocated: laptopsToAllocate.map((l) => l.kode_inventaris) };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Pengajuan disetujui dan transaksi peminjaman berhasil dibuat.", result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal menyetujui pengajuan.", 500);
    }
  });
  router.post("/requests/:id/reject", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PENGAJUAN.findIndex((r) => r.pengajuan_id === req.params.id);
      if (idx === -1) return { error: "Pengajuan tidak ditemukan.", status: 404 };
      const pengajuan = wb.sheets.PENGAJUAN[idx];
      if (!checkPermission(user.role_code, user.unit_akses, "APPROVE_REQUESTS", pengajuan.unit_pendidikan)) {
        return { error: "Akses ditolak.", status: 403 };
      }
      if (pengajuan.status_pengajuan !== "MENUNGGU_PERSETUJUAN") {
        return { error: "Pengajuan sudah diproses sebelumnya.", status: 409 };
      }
      const catatan = String(req.body?.catatan_persetujuan ?? "").trim();
      if (!catatan) {
        return { error: "Catatan alasan penolakan wajib diisi.", status: 400 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      wb.sheets.PENGAJUAN[idx] = {
        ...pengajuan,
        status_pengajuan: "DITOLAK",
        diproses_oleh: user.user_id,
        waktu_proses: now,
        catatan_persetujuan: catatan,
        updated_at: now
      };
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === pengajuan.peminjam_id);
      if (borrower?.user_id) {
        createNotificationRecord(wb, {
          user_id: borrower.user_id,
          judul: "Pengajuan Ditolak",
          pesan: `Pengajuan ${pengajuan.nomor_pengajuan} ditolak: ${catatan}`,
          tipe: "DITOLAK",
          referensi_id: pengajuan.pengajuan_id
        });
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TOLAK_PENGAJUAN", "PERSETUJUAN", pengajuan.pengajuan_id, `Menolak ${pengajuan.nomor_pengajuan}: ${catatan}`);
      writeWorkbook(wb);
      return { request: wb.sheets.PENGAJUAN[idx] };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Pengajuan ditolak.", result.request);
  });
  router.get("/loans", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    let loans = wb.sheets.PEMINJAMAN;
    if (user.role_code === "PEMINJAM") {
      loans = loans.filter((l) => l.peminjam_id === user.peminjam_id);
    } else if (unitScope) {
      loans = loans.filter((l) => l.unit_pendidikan === unitScope);
    }
    const instName = wb.sheets.PENGATURAN.find((p) => p.kunci === "NAMA_INSTITUSI")?.nilai ?? "SMA & SMP IT ALBASHIROH TUREN";
    const enriched = loans.map((l) => {
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id);
      const reqRecord = wb.sheets.PENGAJUAN.find((r) => r.pengajuan_id === l.pengajuan_id);
      const staff = wb.sheets.USERS.find((u) => u.user_id === l.petugas_serah_id);
      const items = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === l.peminjaman_id).map((d) => {
        const laptop = wb.sheets.LAPTOP.find((lp) => lp.laptop_id === d.laptop_id);
        return {
          ...d,
          merek: laptop?.merek ?? "-",
          model: laptop?.model ?? "-",
          prosesor: laptop?.prosesor ?? "-",
          ram: laptop?.ram ?? "-",
          kelengkapan: safeJsonParse(d.kelengkapan_json, [])
        };
      });
      return {
        ...l,
        nama_institusi: instName,
        nama_peminjam: borrower?.nama_lengkap ?? "-",
        kelas_jabatan: reqRecord?.kelas_jabatan ?? borrower?.kelas_jabatan ?? "-",
        mata_pelajaran: reqRecord?.mata_pelajaran ?? "-",
        keperluan: reqRecord?.keperluan ?? "-",
        tanggal_peminjaman: reqRecord?.tanggal_peminjaman ?? (l.tanggal_rencana_kembali ? l.tanggal_rencana_kembali.slice(0, 10) : ""),
        mulai_dari_jam: reqRecord?.mulai_dari_jam ?? "-",
        sampai_jam: reqRecord?.sampai_jam ?? "-",
        nama_petugas: staff?.nama_lengkap ?? "-",
        kelengkapan_serah: safeJsonParse(l.kelengkapan_serah_json, []),
        items
      };
    });
    sendOk(res, "Daftar transaksi peminjaman", enriched);
  });
  router.post("/loans/:id/handover", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMINJAMAN.findIndex((l) => l.peminjaman_id === req.params.id);
      if (idx === -1) return { error: "Transaksi peminjaman tidak ditemukan.", status: 404 };
      const loan = wb.sheets.PEMINJAMAN[idx];
      if (!checkPermission(user.role_code, user.unit_akses, "HANDOVER_LOAN", loan.unit_pendidikan)) {
        return { error: "Akses ditolak untuk serah terima unit ini.", status: 403 };
      }
      if (loan.status_transaksi !== "AKTIF") {
        return { error: "Serah terima hanya dapat dilakukan pada transaksi berstatus AKTIF.", status: 409 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const tanggalSerah = String(req.body?.tanggal_serah_terima ?? now.slice(0, 10));
      const kelengkapan = Array.isArray(req.body?.kelengkapan_serah) ? req.body.kelengkapan_serah : ["Charger", "Tas Laptop"];
      const namaGuruMapel = String(req.body?.nama_guru_mapel ?? loan.nama_guru_mapel ?? "").trim();
      const catatanSerah = String(req.body?.catatan_serah ?? "").trim();
      wb.sheets.PEMINJAMAN[idx] = {
        ...loan,
        tanggal_serah_terima: tanggalSerah,
        petugas_serah_id: user.user_id,
        nama_guru_mapel: namaGuruMapel,
        kelengkapan_serah_json: JSON.stringify(kelengkapan),
        catatan_serah: catatanSerah,
        updated_at: now
      };
      const details = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === loan.peminjaman_id);
      for (const detail of details) {
        if (detail.status_item === "DIPESAN") {
          detail.status_item = "DIPINJAM";
          detail.kelengkapan_json = JSON.stringify(kelengkapan);
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === detail.laptop_id);
          if (laptop) {
            const oldStatus = laptop.status;
            laptop.status = "DIPINJAM";
            laptop.updated_at = now;
            appendStatusHistory(wb, {
              laptop_id: laptop.laptop_id,
              status_lama: oldStatus,
              status_baru: "DIPINJAM",
              kondisi_lama: laptop.kondisi,
              kondisi_baru: laptop.kondisi,
              referensi_transaksi: loan.nomor_transaksi,
              keterangan: "Serah terima fisik laptop kepada peminjam",
              diubah_oleh: user.username
            });
          }
        }
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "SERAH_TERIMA", "PEMINJAMAN", loan.peminjaman_id, `Serah terima transaksi ${loan.nomor_transaksi}.`);
      writeWorkbook(wb);
      return { loan: wb.sheets.PEMINJAMAN[idx] };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Serah terima laptop berhasil dicatat.", result.loan);
  });
  router.get("/returns", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const returns = wb.sheets.PENGEMBALIAN.filter((ret) => {
      const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      if (!parent) return false;
      if (user.role_code === "PEMINJAM") return parent.peminjam_id === user.peminjam_id;
      return !unitScope || parent.unit_pendidikan === unitScope;
    }).map((ret) => {
      const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
      const borrower = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === parent?.peminjam_id);
      const staff = wb.sheets.USERS.find((u) => u.user_id === ret.petugas_penerima_id);
      const details = wb.sheets.DETAIL_PENGEMBALIAN.filter((d) => d.pengembalian_id === ret.pengembalian_id).map((d) => {
        const laptop = wb.sheets.LAPTOP.find((lp) => lp.laptop_id === d.laptop_id);
        return {
          ...d,
          kode_inventaris: laptop?.kode_inventaris ?? "-",
          merek: laptop?.merek ?? "-",
          model: laptop?.model ?? "-"
        };
      });
      return {
        ...ret,
        nomor_transaksi: parent?.nomor_transaksi ?? "-",
        nama_peminjam: borrower?.nama_lengkap ?? "-",
        unit_pendidikan: parent?.unit_pendidikan ?? "-",
        nama_petugas: staff?.nama_lengkap ?? "-",
        details
      };
    });
    sendOk(res, "Daftar pengembalian", returns);
  });
  router.post("/returns/process", requireAuth, async (req, res) => {
    const user = req.currentUser;
    try {
      const result = await withLock(() => {
        const wb = readWorkbook();
        const peminjamanId = String(req.body?.peminjaman_id ?? "");
        const loanIdx = wb.sheets.PEMINJAMAN.findIndex((l) => l.peminjaman_id === peminjamanId);
        if (loanIdx === -1) return { error: "Transaksi peminjaman tidak ditemukan.", status: 404 };
        const loan = wb.sheets.PEMINJAMAN[loanIdx];
        if (!checkPermission(user.role_code, user.unit_akses, "PROCESS_RETURN", loan.unit_pendidikan)) {
          return { error: "Anda tidak memiliki hak memproses pengembalian untuk unit ini.", status: 403 };
        }
        if (loan.status_transaksi === "SELESAI" || loan.status_transaksi === "DIBATALKAN") {
          return { error: "Seluruh unit pada transaksi ini sudah dikembalikan.", status: 409 };
        }
        const idempotencyKey = String(req.body?.idempotency_key ?? "").trim();
        if (idempotencyKey && wb.sheets.PENGEMBALIAN.some((r) => r.idempotency_key === idempotencyKey)) {
          return { error: "Pengembalian dengan kunci transaksi ini sudah tercatat.", status: 409 };
        }
        const itemsInput = Array.isArray(req.body?.items) ? req.body.items : [];
        if (itemsInput.length === 0) {
          return { error: "Pilih minimal satu laptop yang dikembalikan.", status: 400 };
        }
        const validatedItems = [];
        for (const item of itemsInput) {
          const detailId = String(item.detail_peminjaman_id ?? "");
          const detailRecord = wb.sheets.DETAIL_PEMINJAMAN.find(
            (d) => d.detail_peminjaman_id === detailId && d.peminjaman_id === loan.peminjaman_id
          );
          if (!detailRecord) {
            return { error: `Item detail peminjaman (${detailId}) tidak ditemukan.`, status: 404 };
          }
          if (detailRecord.status_item === "DIKEMBALIKAN") {
            return {
              error: `Laptop ${detailRecord.kode_inventaris} sudah dikembalikan sebelumnya (dicegah pengembalian ganda).`,
              status: 409
            };
          }
          const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === detailRecord.laptop_id);
          if (!laptop) {
            return { error: `Data laptop ${detailRecord.kode_inventaris} tidak ditemukan.`, status: 404 };
          }
          const statusPemeriksaan = item.status_pemeriksaan ?? "LAYAK";
          const kondisiKembali = item.kondisi_saat_kembali ?? (statusPemeriksaan === "RUSAK" ? "RUSAK" : "BAIK");
          const adaKerusakan = statusPemeriksaan !== "LAYAK" || kondisiKembali === "RUSAK" || Boolean(item.ada_kerusakan);
          let tindakLanjutStatus = "TERSEDIA";
          if (statusPemeriksaan === "RUSAK" || kondisiKembali === "RUSAK") {
            tindakLanjutStatus = "RUSAK";
          } else if (statusPemeriksaan === "PERLU_PEMELIHARAAN") {
            tindakLanjutStatus = "PEMELIHARAAN";
          }
          const fotoKondisiUrl = item.foto_kondisi_url ? validateSafePhotoUrl(item.foto_kondisi_url) : "";
          validatedItems.push({
            detailRecord,
            laptop,
            kondisiKembali,
            kelengkapanKembali: Array.isArray(item.kelengkapan_kembali) ? item.kelengkapan_kembali : ["Charger"],
            statusPemeriksaan,
            adaKerusakan,
            catatanKerusakan: String(item.catatan_kerusakan ?? "").trim(),
            fotoKondisiUrl,
            tindakLanjutStatus
          });
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const pengembalianId = generateId("KMB");
        const seq = String(wb.sheets.PENGEMBALIAN.length + 1).padStart(4, "0");
        const nomorPengembalian = `RET-${now.slice(0, 7).replace("-", "")}-${seq}`;
        const hasAnyDamage = validatedItems.some((i) => i.adaKerusakan);
        const returnHeader = {
          pengembalian_id: pengembalianId,
          nomor_pengembalian: nomorPengembalian,
          peminjaman_id: loan.peminjaman_id,
          tanggal_pengembalian: String(req.body?.tanggal_pengembalian ?? now.slice(0, 10)),
          petugas_penerima_id: user.user_id,
          status_pengembalian: hasAnyDamage ? "PERLU_PEMERIKSAAN" : "SELESAI",
          catatan_umum: String(req.body?.catatan_umum ?? "").trim(),
          idempotency_key: idempotencyKey || generateId("IDEMP"),
          created_at: now
        };
        wb.sheets.PENGEMBALIAN.unshift(returnHeader);
        for (const vi of validatedItems) {
          const detailReturn = {
            detail_pengembalian_id: generateId("DKM"),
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
            created_at: now
          };
          wb.sheets.DETAIL_PENGEMBALIAN.push(detailReturn);
          vi.detailRecord.status_item = "DIKEMBALIKAN";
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
            keterangan: vi.adaKerusakan ? `Dikembalikan dengan catatan kerusakan: ${vi.catatanKerusakan || vi.statusPemeriksaan}` : "Pengembalian selesai dan dinyatakan layak",
            diubah_oleh: user.username
          });
          if (vi.tindakLanjutStatus === "PEMELIHARAAN" || vi.tindakLanjutStatus === "RUSAK") {
            const mntId = generateId("MNT");
            const mntSeq = String(wb.sheets.PEMELIHARAAN.length + 1).padStart(4, "0");
            wb.sheets.PEMELIHARAAN.unshift({
              pemeliharaan_id: mntId,
              kode_pemeliharaan: `MNT-${now.slice(0, 7).replace("-", "")}-${mntSeq}`,
              laptop_id: vi.laptop.laptop_id,
              jenis_kerusakan: vi.catatanKerusakan || "Temuan saat pemeriksaan pengembalian",
              tanggal_mulai: returnHeader.tanggal_pengembalian,
              teknisi: "Tim ICT Albashiroh",
              tindakan_perbaikan: "Menunggu diagnosa lanjutan",
              biaya_idr: 0,
              status_perbaikan: "MENUNGGU",
              tanggal_selesai: "",
              catatan: `Otomatis dibuat dari ${nomorPengembalian}`,
              created_by: user.username,
              created_at: now,
              updated_at: now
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
            judul: "Pengembalian Laptop Dicatat",
            pesan: `Pengembalian ${validatedItems.length} unit pada transaksi ${loan.nomor_transaksi} telah diproses (${nomorPengembalian}).`,
            tipe: hasAnyDamage ? "PERINGATAN" : "SUKSES",
            referensi_id: pengembalianId
          });
        }
        appendLog(
          wb,
          { user_id: user.user_id, username: user.username, role: user.role_code },
          "PROSES_PENGEMBALIAN",
          "PENGEMBALIAN",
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
      sendOk(res, "Pengembalian laptop berhasil dicatat dan diperiksa.", result, 201);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal memproses pengembalian.", 400);
    }
  });
  router.get("/maintenance", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_MAINTENANCE")) {
      sendErr(res, "Akses ditolak.", 403);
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
        kode_inventaris: laptop?.kode_inventaris ?? "-",
        merek: laptop?.merek ?? "-",
        model: laptop?.model ?? "-",
        unit_kepemilikan: laptop?.unit_kepemilikan ?? "-"
      };
    });
    sendOk(res, "Daftar pemeliharaan laptop", list);
  });
  router.post("/maintenance", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const laptopId = String(req.body?.laptop_id ?? "");
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === laptopId && !l.is_deleted);
      if (!laptop) return { error: "Laptop tidak ditemukan.", status: 404 };
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_MAINTENANCE", laptop.unit_kepemilikan)) {
        return { error: "Akses ditolak untuk unit ini.", status: 403 };
      }
      if (laptop.status === "DIPINJAM" || laptop.status === "DIPESAN") {
        return { error: "Laptop sedang dipinjam/dipesan dan tidak bisa masuk pemeliharaan sebelum dikembalikan.", status: 409 };
      }
      const jenisKerusakan = String(req.body?.jenis_kerusakan ?? "").trim();
      const teknisi = String(req.body?.teknisi ?? "").trim();
      if (!jenisKerusakan || !teknisi) {
        return { error: "Jenis kerusakan dan nama teknisi wajib diisi.", status: 400 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const mntId = generateId("MNT");
      const seq = String(wb.sheets.PEMELIHARAAN.length + 1).padStart(4, "0");
      const record = {
        pemeliharaan_id: mntId,
        kode_pemeliharaan: `MNT-${now.slice(0, 7).replace("-", "")}-${seq}`,
        laptop_id: laptop.laptop_id,
        jenis_kerusakan: jenisKerusakan,
        tanggal_mulai: String(req.body?.tanggal_mulai ?? now.slice(0, 10)),
        teknisi,
        tindakan_perbaikan: String(req.body?.tindakan_perbaikan ?? "").trim(),
        biaya_idr: Math.max(0, Number(req.body?.biaya_idr ?? 0)),
        status_perbaikan: "PROSES",
        tanggal_selesai: "",
        catatan: String(req.body?.catatan ?? "").trim(),
        created_by: user.username,
        created_at: now,
        updated_at: now
      };
      wb.sheets.PEMELIHARAAN.unshift(record);
      const oldStatus = laptop.status;
      laptop.status = "PEMELIHARAAN";
      laptop.updated_at = now;
      appendStatusHistory(wb, {
        laptop_id: laptop.laptop_id,
        status_lama: oldStatus,
        status_baru: "PEMELIHARAAN",
        kondisi_lama: laptop.kondisi,
        kondisi_baru: laptop.kondisi,
        referensi_transaksi: record.kode_pemeliharaan,
        keterangan: `Masuk pemeliharaan: ${jenisKerusakan}`,
        diubah_oleh: user.username
      });
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "TAMBAH_PEMELIHARAAN", "PEMELIHARAAN", mntId, `Memulai pemeliharaan ${laptop.kode_inventaris}: ${jenisKerusakan}`);
      writeWorkbook(wb);
      return { maintenance: record };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Tiket pemeliharaan berhasil dibuat.", result.maintenance, 201);
  });
  router.post("/maintenance/:id/complete", requireAuth, async (req, res) => {
    const user = req.currentUser;
    const result = await withLock(() => {
      const wb = readWorkbook();
      const idx = wb.sheets.PEMELIHARAAN.findIndex((m) => m.pemeliharaan_id === req.params.id);
      if (idx === -1) return { error: "Data pemeliharaan tidak ditemukan.", status: 404 };
      const mnt = wb.sheets.PEMELIHARAAN[idx];
      const laptop = wb.sheets.LAPTOP.find((l) => l.laptop_id === mnt.laptop_id);
      if (!laptop) return { error: "Laptop tidak ditemukan.", status: 404 };
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_MAINTENANCE", laptop.unit_kepemilikan)) {
        return { error: "Akses ditolak.", status: 403 };
      }
      if (mnt.status_perbaikan === "SELESAI") {
        return { error: "Pemeliharaan sudah diselesaikan.", status: 409 };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const hasilStatus = req.body?.hasil_status === "RUSAK" ? "RUSAK" : "TERSEDIA";
      const hasilKondisi = req.body?.hasil_kondisi ?? (hasilStatus === "RUSAK" ? "RUSAK" : "BAIK");
      wb.sheets.PEMELIHARAAN[idx] = {
        ...mnt,
        tindakan_perbaikan: String(req.body?.tindakan_perbaikan ?? mnt.tindakan_perbaikan).trim(),
        biaya_idr: Math.max(0, Number(req.body?.biaya_idr ?? mnt.biaya_idr)),
        status_perbaikan: "SELESAI",
        tanggal_selesai: String(req.body?.tanggal_selesai ?? now.slice(0, 10)),
        catatan: String(req.body?.catatan ?? mnt.catatan).trim(),
        updated_at: now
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
        diubah_oleh: user.username
      });
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "SELESAI_PEMELIHARAAN", "PEMELIHARAAN", mnt.pemeliharaan_id, `Menyelesaikan pemeliharaan ${laptop.kode_inventaris} -> ${hasilStatus}.`);
      writeWorkbook(wb);
      return { maintenance: wb.sheets.PEMELIHARAAN[idx] };
    });
    if (isRouteErr(result)) {
      sendErr(res, result.error, result.status);
      return;
    }
    sendOk(res, "Pemeliharaan laptop berhasil diselesaikan.", result.maintenance);
  });
  router.get("/reports", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "VIEW_REPORTS")) {
      sendErr(res, "Akses ditolak untuk melihat laporan administrasi.", 403);
      return;
    }
    const wb = readWorkbook();
    const unitScope = getEffectiveUnitScope(user, wb);
    const reportType = String(req.query.type ?? "SEMUA_INVENTARIS");
    const unitFilter = unitScope ?? (req.query.unit === "SMP" || req.query.unit === "SMA" ? req.query.unit : "");
    const statusFilter = String(req.query.status ?? "");
    const startDate = String(req.query.startDate ?? "");
    const endDate = String(req.query.endDate ?? "");
    const search = String(req.query.search ?? "").toLowerCase();
    const instName = wb.sheets.PENGATURAN.find((p) => p.kunci === "NAMA_INSTITUSI")?.nilai ?? "SMA & SMP IT ALBASHIROH TUREN";
    const instAddress = wb.sheets.PENGATURAN.find((p) => p.kunci === "ALAMAT_INSTITUSI")?.nilai ?? "";
    const inDateRange = (dateStr) => {
      if (!dateStr) return true;
      const d = dateStr.slice(0, 10);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    };
    let title = "Laporan Inventaris Laptop";
    let columns = [];
    let rows = [];
    const laptops = wb.sheets.LAPTOP.filter((l) => !l.is_deleted).filter((l) => !unitFilter || l.unit_kepemilikan === unitFilter);
    if (["SEMUA_INVENTARIS", "INVENTARIS_UNIT", "LAPTOP_TERSEDIA", "LAPTOP_DIPINJAM", "LAPTOP_RUSAK"].includes(reportType)) {
      let filtered = laptops;
      if (reportType === "LAPTOP_TERSEDIA") {
        title = "Laporan Laptop Tersedia";
        filtered = filtered.filter((l) => l.status === "TERSEDIA");
      } else if (reportType === "LAPTOP_DIPINJAM") {
        title = "Laporan Laptop Sedang Dipinjam / Dipesan";
        filtered = filtered.filter((l) => l.status === "DIPINJAM" || l.status === "DIPESAN");
      } else if (reportType === "LAPTOP_RUSAK") {
        title = "Laporan Laptop Rusak & Pemeliharaan";
        filtered = filtered.filter((l) => l.status === "RUSAK" || l.kondisi === "RUSAK" || l.status === "PEMELIHARAAN");
      } else if (reportType === "INVENTARIS_UNIT") {
        title = `Laporan Inventaris Laptop Unit ${unitFilter || "SMP & SMA"}`;
      } else {
        title = "Laporan Seluruh Inventaris Laptop";
      }
      if (statusFilter) filtered = filtered.filter((l) => l.status === statusFilter);
      if (search) {
        filtered = filtered.filter(
          (l) => l.kode_inventaris.toLowerCase().includes(search) || `${l.merek} ${l.model}`.toLowerCase().includes(search)
        );
      }
      columns = ["Kode Inventaris", "Unit", "Merek & Model", "Spesifikasi", "Lokasi", "Kondisi", "Status"];
      rows = filtered.map((l) => ({
        "Kode Inventaris": l.kode_inventaris,
        Unit: l.unit_kepemilikan,
        "Merek & Model": `${l.merek} ${l.model}`,
        Spesifikasi: `${l.prosesor} / ${l.ram} / ${l.penyimpanan}`,
        Lokasi: wb.sheets.LOKASI.find((loc) => loc.lokasi_id === l.lokasi_id)?.nama_lokasi ?? "-",
        Kondisi: l.kondisi,
        Status: l.status
      }));
    } else if (reportType === "PEMELIHARAAN") {
      title = "Laporan Pemeliharaan Laptop";
      const filtered = wb.sheets.PEMELIHARAAN.filter((m) => {
        const l = wb.sheets.LAPTOP.find((x) => x.laptop_id === m.laptop_id);
        if (unitFilter && l?.unit_kepemilikan !== unitFilter) return false;
        if (statusFilter && m.status_perbaikan !== statusFilter) return false;
        if (!inDateRange(m.tanggal_mulai)) return false;
        if (search && !(l?.kode_inventaris.toLowerCase().includes(search) || m.jenis_kerusakan.toLowerCase().includes(search))) return false;
        return true;
      });
      columns = ["Kode Tiket", "Kode Laptop", "Unit", "Jenis Kerusakan", "Teknisi", "Tanggal Mulai", "Biaya (IDR)", "Status"];
      rows = filtered.map((m) => {
        const l = wb.sheets.LAPTOP.find((x) => x.laptop_id === m.laptop_id);
        return {
          "Kode Tiket": m.kode_pemeliharaan,
          "Kode Laptop": l?.kode_inventaris ?? "-",
          Unit: l?.unit_kepemilikan ?? "-",
          "Jenis Kerusakan": m.jenis_kerusakan,
          Teknisi: m.teknisi,
          "Tanggal Mulai": m.tanggal_mulai,
          "Biaya (IDR)": m.biaya_idr,
          Status: m.status_perbaikan
        };
      });
    } else if (reportType === "PENGAJUAN") {
      title = "Laporan Pengajuan Peminjaman";
      const filtered = wb.sheets.PENGAJUAN.filter((r) => {
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id);
        if (unitFilter && r.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && r.status_pengajuan !== statusFilter) return false;
        if (!inDateRange(r.tanggal_peminjaman)) return false;
        if (search && !(r.nomor_pengajuan.toLowerCase().includes(search) || (b?.nama_lengkap ?? "").toLowerCase().includes(search))) return false;
        return true;
      });
      columns = ["No. Pengajuan", "Peminjam", "Unit", "Mata Pelajaran", "Keperluan", "Tanggal Peminjaman", "Mulai Dari Jam", "Sampai Jam", "Jumlah", "Status"];
      rows = filtered.map((r) => ({
        "No. Pengajuan": r.nomor_pengajuan,
        Peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === r.peminjam_id)?.nama_lengkap ?? "-",
        Unit: r.unit_pendidikan,
        "Mata Pelajaran": r.mata_pelajaran,
        Keperluan: r.keperluan,
        "Tanggal Peminjaman": r.tanggal_peminjaman,
        "Mulai Dari Jam": r.mulai_dari_jam,
        "Sampai Jam": r.sampai_jam,
        Jumlah: r.jumlah_laptop,
        Status: r.status_pengajuan
      }));
    } else if (["PEMINJAMAN", "KETERLAMBATAN", "RIWAYAT_PEMINJAM"].includes(reportType)) {
      const todayIso = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      title = reportType === "KETERLAMBATAN" ? "Laporan Keterlambatan Pengembalian" : reportType === "RIWAYAT_PEMINJAM" ? "Laporan Riwayat Peminjaman per Peminjam" : "Laporan Transaksi Peminjaman";
      const filtered = wb.sheets.PEMINJAMAN.filter((l) => {
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id);
        if (unitFilter && l.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && l.status_transaksi !== statusFilter) return false;
        if (!inDateRange(l.created_at)) return false;
        if (reportType === "KETERLAMBATAN") {
          const isOpen = l.status_transaksi === "AKTIF" || l.status_transaksi === "SEBAGIAN_DIKEMBALIKAN";
          if (!isOpen || l.tanggal_rencana_kembali.slice(0, 10) >= todayIso) return false;
        }
        if (search && !(l.nomor_transaksi.toLowerCase().includes(search) || (b?.nama_lengkap ?? "").toLowerCase().includes(search))) {
          return false;
        }
        return true;
      });
      columns = ["No. Transaksi", "Peminjam", "Unit", "Tgl Serah Terima", "Rencana Kembali", "Daftar Laptop", "Status"];
      rows = filtered.map((l) => {
        const details = wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === l.peminjaman_id);
        return {
          "No. Transaksi": l.nomor_transaksi,
          Peminjam: wb.sheets.PEMINJAM.find((p) => p.peminjam_id === l.peminjam_id)?.nama_lengkap ?? "-",
          Unit: l.unit_pendidikan,
          "Tgl Serah Terima": l.tanggal_serah_terima || "Belum diambil",
          "Rencana Kembali": l.tanggal_rencana_kembali,
          "Daftar Laptop": details.map((d) => d.kode_inventaris).join(", "),
          Status: l.status_transaksi
        };
      });
    } else if (reportType === "PENGEMBALIAN") {
      title = "Laporan Pengembalian Laptop";
      const filtered = wb.sheets.PENGEMBALIAN.filter((ret) => {
        const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
        if (unitFilter && parent?.unit_pendidikan !== unitFilter) return false;
        if (statusFilter && ret.status_pengembalian !== statusFilter) return false;
        if (!inDateRange(ret.tanggal_pengembalian)) return false;
        return true;
      });
      columns = ["No. Pengembalian", "No. Transaksi", "Peminjam", "Unit", "Tanggal Kembali", "Status Pemeriksaan", "Catatan"];
      rows = filtered.map((ret) => {
        const parent = wb.sheets.PEMINJAMAN.find((l) => l.peminjaman_id === ret.peminjaman_id);
        const b = wb.sheets.PEMINJAM.find((p) => p.peminjam_id === parent?.peminjam_id);
        return {
          "No. Pengembalian": ret.nomor_pengembalian,
          "No. Transaksi": parent?.nomor_transaksi ?? "-",
          Peminjam: b?.nama_lengkap ?? "-",
          Unit: parent?.unit_pendidikan ?? "-",
          "Tanggal Kembali": ret.tanggal_pengembalian,
          "Status Pemeriksaan": ret.status_pengembalian,
          Catatan: ret.catatan_umum || "-"
        };
      });
    } else if (reportType === "PENGGUNAAN_BULANAN") {
      title = "Laporan Penggunaan Laptop per Bulan";
      const byMonth = /* @__PURE__ */ new Map();
      for (const loan of wb.sheets.PEMINJAMAN) {
        if (unitFilter && loan.unit_pendidikan !== unitFilter) continue;
        const ym = loan.created_at.slice(0, 7);
        const cur = byMonth.get(ym) ?? { bulan: ym, totalTransaksi: 0, unitSmp: 0, unitSma: 0, totalLaptop: 0 };
        cur.totalTransaksi += 1;
        if (loan.unit_pendidikan === "SMP") cur.unitSmp += 1;
        else cur.unitSma += 1;
        cur.totalLaptop += wb.sheets.DETAIL_PEMINJAMAN.filter((d) => d.peminjaman_id === loan.peminjaman_id).length;
        byMonth.set(ym, cur);
      }
      columns = ["Periode (YYYY-MM)", "Total Transaksi", "Transaksi SMP", "Transaksi SMA", "Total Unit Dipinjam"];
      rows = Array.from(byMonth.values()).sort((a, b) => b.bulan.localeCompare(a.bulan)).map((r) => ({
        "Periode (YYYY-MM)": r.bulan,
        "Total Transaksi": r.totalTransaksi,
        "Transaksi SMP": r.unitSmp,
        "Transaksi SMA": r.unitSma,
        "Total Unit Dipinjam": r.totalLaptop
      }));
    }
    if (req.query.format === "xls") {
      const xml = buildSpreadsheetMLWorkbook([{ name: reportType.slice(0, 31), columns, rows }]);
      res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="LAPORAN_${reportType}_ALBASHIROH.xls"`);
      res.send(xml);
      return;
    }
    sendOk(res, "Laporan berhasil dibuat", {
      title,
      reportType,
      institusi: instName,
      alamat: instAddress,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      generatedBy: user.nama_lengkap,
      columns,
      rows
    });
  });
  router.get("/logs", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "VIEW_LOGS")) {
      sendErr(res, "Akses ditolak untuk melihat log aktivitas.", 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(res, "Log aktivitas dan riwayat status", {
      logs: wb.sheets.LOG_AKTIVITAS.slice(0, 200),
      statusHistory: wb.sheets.RIWAYAT_STATUS.slice(0, 200).map((r) => ({
        ...r,
        kode_inventaris: wb.sheets.LAPTOP.find((l) => l.laptop_id === r.laptop_id)?.kode_inventaris ?? r.laptop_id
      }))
    });
  });
  router.get("/notifications", requireAuth, (req, res) => {
    const user = req.currentUser;
    const wb = readWorkbook();
    const list = wb.sheets.NOTIFIKASI.filter((n) => n.user_id === user.user_id);
    sendOk(res, "Daftar notifikasi", list);
  });
  router.post("/notifications/:id/read", requireAuth, async (req, res) => {
    const user = req.currentUser;
    await withLock(() => {
      const wb = readWorkbook();
      if (req.params.id === "all") {
        for (const n of wb.sheets.NOTIFIKASI) {
          if (n.user_id === user.user_id) n.sudah_dibaca = true;
        }
      } else {
        const item = wb.sheets.NOTIFIKASI.find((n) => n.notifikasi_id === req.params.id && n.user_id === user.user_id);
        if (item) item.sudah_dibaca = true;
      }
      writeWorkbook(wb);
    });
    sendOk(res, "Notifikasi diperbarui.", null);
  });
  router.get("/settings", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_SETTINGS")) {
      sendErr(res, "Hanya Super Admin yang dapat mengakses pengaturan sistem.", 403);
      return;
    }
    const wb = readWorkbook();
    sendOk(
      res,
      "Pengaturan aplikasi",
      wb.sheets.PENGATURAN.filter((p) => !p.kunci.startsWith("GAS_"))
    );
  });
  router.put("/settings", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_SETTINGS")) {
      sendErr(res, "Hanya Super Admin yang dapat mengubah pengaturan sistem.", 403);
      return;
    }
    const updates = Array.isArray(req.body?.settings) ? req.body.settings : [];
    const saved = await withLock(() => {
      const wb = readWorkbook();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      for (const item of updates) {
        const key = String(item.kunci ?? "").trim();
        const val = String(item.nilai ?? "").trim();
        const found = wb.sheets.PENGATURAN.find((p) => p.kunci === key);
        if (found) {
          found.nilai = val;
          found.updated_at = now;
          found.updated_by = user.username;
        }
      }
      appendLog(wb, { user_id: user.user_id, username: user.username, role: user.role_code }, "UBAH_PENGATURAN", "PENGATURAN", "SYSTEM", "Memperbarui konfigurasi aplikasi.");
      writeWorkbook(wb);
      return wb.sheets.PENGATURAN;
    });
    sendOk(res, "Pengaturan berhasil disimpan.", saved);
  });
  router.get("/database/sheets", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Hanya Super Admin yang dapat mengakses Database Spreadsheet.", 403);
      return;
    }
    const wb = readWorkbook();
    const requestedSheet = String(req.query.sheet ?? "LAPTOP");
    const schema = WORKSHEET_SCHEMAS.find((s) => s.name === requestedSheet) ?? WORKSHEET_SCHEMAS[0];
    const rawRows = wb.sheets[schema.name] ?? [];
    const safeRows = schema.name === "USERS" ? rawRows.map((row) => ({ ...row, password_hash: "[TERENKRIPSI_SCRYPT]" })) : schema.name === "PENGATURAN" ? rawRows.map(
      (row) => row.kunci === "GAS_SYNC_TOKEN" ? { ...row, nilai: "[TOKEN_SINKRONISASI_APPS_SCRIPT]" } : row
    ) : rawRows;
    const overview = WORKSHEET_SCHEMAS.map((s) => ({
      name: s.name,
      primaryKey: s.primaryKey,
      columnCount: s.columns.length,
      rowCount: (wb.sheets[s.name] ?? []).length,
      description: s.description
    }));
    sendOk(res, "Data worksheet spreadsheet", {
      meta: wb.meta,
      overview,
      activeSheet: {
        ...schema,
        rows: safeRows
      },
      backups: listBackupsSync()
    });
  });
  router.post("/database/setup", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const wb = await withLock(() => {
      const updated = setupDatabaseSync();
      appendLog(updated, { user_id: user.user_id, username: user.username, role: user.role_code }, "SETUP_DATABASE", "DATABASE", "WORKBOOK", "Menjalankan setupDatabase() non-destruktif.");
      writeWorkbook(updated);
      return updated;
    });
    sendOk(res, "Inisialisasi & sinkronisasi struktur 16 worksheet selesai tanpa menghapus data.", {
      meta: wb.meta,
      worksheetCount: WORKSHEET_SCHEMAS.length
    });
  });
  router.post("/database/auto-create", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Hanya Super Admin yang dapat membuat database spreadsheet secara otomatis.", 403);
      return;
    }
    const mode = req.body?.mode === "fresh_reset" ? "fresh_reset" : "complete_missing";
    const includeSampleData = req.body?.include_sample_data !== false;
    const result = await withLock(
      () => autoCreateSpreadsheetDatabaseSync({
        mode,
        includeSampleData,
        actor: { user_id: user.user_id, username: user.username, role: user.role_code }
      })
    );
    sendOk(
      res,
      `Database spreadsheet 16 worksheet berhasil dibuat secara otomatis (${result.totalRecords} total baris).`,
      result,
      201
    );
  });
  router.get("/database/validate", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const report = validateDatabaseSync();
    sendOk(res, report.valid ? "Integritas database valid." : "Ditemukan ketidaksesuaian integritas database.", report);
  });
  router.post("/database/backup", requireAuth, async (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const backup = await withLock(() => createBackupSync(user.username));
    sendOk(res, `Backup ${backup.filename} berhasil dibuat.`, backup, 201);
  });
  router.get("/database/export-workbook", requireAuth, (req, res) => {
    const user = req.currentUser;
    if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
      sendErr(res, "Akses ditolak.", 403);
      return;
    }
    const wb = readWorkbook();
    const sheets = WORKSHEET_SCHEMAS.map((schema) => {
      const rows = wb.sheets[schema.name].map(
        (row) => schema.name === "USERS" ? { ...row, password_hash: "[TERENKRIPSI]" } : row
      );
      return {
        name: schema.name,
        columns: schema.columns,
        rows
      };
    });
    const xml = buildSpreadsheetMLWorkbook(sheets);
    res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.xls"');
    res.send(xml);
  });
  const resolveAppBaseUrl = (req) => {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl && /^https?:\/\//i.test(envUrl) && !envUrl.includes("MY_APP_URL")) {
      return envUrl.replace(/\/+$/, "");
    }
    const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol ?? "http").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] ?? req.get("host") ?? "localhost:3000").split(",")[0].trim();
    return `${proto}://${host}`;
  };
  const describeNonJsonGasResponse2 = (rawText, httpStatus) => {
    const trimmed = rawText.trim().toLowerCase();
    if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
      if (trimmed.includes("accounts.google.com") || trimmed.includes("servicelogin") || trimmed.includes("sign in")) {
        return `Google Apps Script meminta login Google (HTTP ${httpStatus}). Di editor Apps Script, buka Terapkan -> Kelola deployment -> ubah "Yang memiliki akses" menjadi "Siapa saja", lalu gunakan URL berakhiran /exec.`;
      }
      return `Google Apps Script mengembalikan halaman HTML bukan JSON (HTTP ${httpStatus}). Pastikan Code.gs sudah disimpan, di-deploy sebagai Aplikasi web (Deployment baru) dengan akses "Siapa saja", dan URL berakhiran /exec.`;
    }
    return `Respon dari URL Web App bukan JSON yang valid (HTTP ${httpStatus}). Pastikan kode Code.gs sudah diterapkan sebagai Aplikasi Web.`;
  };
  router.get("/database/gas-config", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Hanya Super Admin yang dapat mengelola Google Apps Script.", 403);
        return;
      }
      const cfg = await withLock(() => getOrCreateGasConfigSync(user.username));
      const appBaseUrl = resolveAppBaseUrl(req);
      const scriptCode = generateGoogleAppsScriptCode({
        appBaseUrl,
        syncToken: cfg.syncToken,
        spreadsheetName: cfg.spreadsheetName
      });
      sendOk(res, "Konfigurasi & script Google Apps Script berhasil dimuat.", {
        ...cfg,
        appBaseUrl,
        scriptCode
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal memuat konfigurasi Google Apps Script.", 500);
    }
  });
  router.put("/database/gas-config", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Akses ditolak.", 403);
        return;
      }
      const urlCheck = validateGasWebAppUrl(String(req.body?.web_app_url ?? ""));
      if (!urlCheck.valid) {
        sendErr(res, urlCheck.error ?? "URL Web App Google Apps Script tidak valid.", 400);
        return;
      }
      const normalizedUrl = urlCheck.normalized ?? "";
      const autoSync = req.body?.auto_sync !== void 0 ? Boolean(req.body.auto_sync) : Boolean(normalizedUrl);
      const syncToken = typeof req.body?.sync_token === "string" && req.body.sync_token.trim().length >= 16 ? req.body.sync_token.trim() : void 0;
      const restoreFromClient = Boolean(req.body?.restore_from_client);
      const actor = { user_id: user.user_id, username: user.username, role: user.role_code };
      let cfg = await withLock(
        () => updateGasConfigSync({
          webAppUrl: normalizedUrl,
          autoSync,
          syncToken,
          actor
        })
      );
      let initialPush = {
        attempted: false,
        success: false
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
                  error: pushErr instanceof Error ? pushErr.message : "Gagal menyinkronkan ulang ke Google Drive."
                };
              }
            } else {
              initialPush = {
                attempted: true,
                success: false,
                error: pullErr instanceof Error ? pullErr.message : "Gagal menarik data awal dari Google Drive."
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
              error: pushErr instanceof Error ? pushErr.message : "Gagal mengirim otomatis ke Google Drive."
            };
          }
        }
      }
      const appBaseUrl = resolveAppBaseUrl(req);
      const okMsg = initialPush.attempted ? initialPush.success ? restoreFromClient ? "Koneksi GAS dipulihkan dan data tersinkronisasi otomatis dengan Google Spreadsheet." : "Koneksi GAS disimpan dan 16 worksheet otomatis tersimpan ke Google Spreadsheet (Google Drive)." : "URL Web App GAS disimpan, namun sinkronisasi dengan Google Drive belum berhasil." : "Konfigurasi koneksi Google Apps Script disimpan.";
      sendOk(res, okMsg, {
        ...cfg,
        appBaseUrl,
        scriptCode: generateGoogleAppsScriptCode({
          appBaseUrl,
          syncToken: cfg.syncToken,
          spreadsheetName: cfg.spreadsheetName
        }),
        initialPush
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal menyimpan konfigurasi Google Apps Script.", 500);
    }
  });
  router.post("/database/gas-regenerate-token", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Akses ditolak.", 403);
        return;
      }
      const cfg = await withLock(
        () => regenerateGasTokenSync({
          user_id: user.user_id,
          username: user.username,
          role: user.role_code
        })
      );
      const appBaseUrl = resolveAppBaseUrl(req);
      sendOk(res, "Token sinkronisasi Google Apps Script berhasil diperbarui.", {
        ...cfg,
        appBaseUrl,
        scriptCode: generateGoogleAppsScriptCode({
          appBaseUrl,
          syncToken: cfg.syncToken,
          spreadsheetName: cfg.spreadsheetName
        })
      });
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal memperbarui token sinkronisasi.", 500);
    }
  });
  router.post("/database/gas-push", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Akses ditolak.", 403);
        return;
      }
      const result = await pushWorkbookToGasNow({
        actor: { user_id: user.user_id, username: user.username, role: user.role_code },
        logAction: true
      });
      sendOk(res, result.message, { syncedAt: result.syncedAt });
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : "Gagal mengirim data ke Google Apps Script.",
        502
      );
    }
  });
  router.post("/database/gas-pull", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Akses ditolak.", 403);
        return;
      }
      const result = await pullWorkbookFromGasNow({
        forceApply: true,
        actor: { user_id: user.user_id, username: user.username, role: user.role_code },
        logAction: true
      });
      sendOk(res, `Data Google Spreadsheet berhasil ditarik (${result.totalRecords} total baris).`, result);
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : "Gagal menarik data dari Google Spreadsheet.",
        502
      );
    }
  });
  router.post("/database/gas-test", requireAuth, async (req, res) => {
    try {
      const user = req.currentUser;
      if (!checkPermission(user.role_code, user.unit_akses, "MANAGE_DATABASE")) {
        sendErr(res, "Akses ditolak.", 403);
        return;
      }
      const diag = await testGasConnectionLive(user.username);
      sendOk(res, diag.message, diag);
    } catch (err) {
      sendErr(
        res,
        err instanceof Error ? err.message : "Gagal menguji koneksi ke Google Apps Script.",
        502
      );
    }
  });
  router.get("/database/gas-export", async (req, res) => {
    try {
      const providedToken = String(req.headers["x-gas-token"] ?? extractBearerToken(req) ?? "");
      const cfg = await withLock(() => getOrCreateGasConfigSync());
      if (!verifyGasTokenTimingSafe(providedToken, cfg.syncToken)) {
        sendErr(res, "Token sinkronisasi Google Apps Script tidak valid.", 401);
        return;
      }
      const wb = readWorkbook();
      sendOk(res, "Data 16 worksheet siap disinkronkan ke Google Sheets.", buildGasExportPayload(wb));
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal mengekspor data worksheet.", 500);
    }
  });
  router.post("/database/gas-import", async (req, res) => {
    try {
      const providedToken = String(req.headers["x-gas-token"] ?? extractBearerToken(req) ?? "");
      const cfg = await withLock(() => getOrCreateGasConfigSync());
      if (!verifyGasTokenTimingSafe(providedToken, cfg.syncToken)) {
        sendErr(res, "Token sinkronisasi Google Apps Script tidak valid.", 401);
        return;
      }
      const incomingSheets = req.body?.sheets;
      const result = await withLock(() => {
        const current = readWorkbook();
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const merged = mergeGasImportedWorkbook({
          existing: current,
          incomingSheets: incomingSheets ?? {},
          now
        });
        if (!merged.workbook) {
          return { error: merged.error ?? "Data Google Spreadsheet tidak valid.", status: 400 };
        }
        const dbPath = getDbFilePath();
        const backupFilename = fs2.existsSync(dbPath) ? saveSafetyBackupSnapshot(fs2.readFileSync(dbPath, "utf-8"), "BACKUP_PUSH_GAS") : null;
        upsertSettingEntry(merged.workbook, {
          kunci: "GAS_LAST_SYNC_AT",
          nilai: now,
          kategori: "INTEGRASI",
          deskripsi: "Waktu sinkronisasi terakhir dengan Google Apps Script.",
          updatedBy: "GOOGLE_APPS_SCRIPT",
          now
        });
        appendLog(
          merged.workbook,
          { user_id: "GAS-BRIDGE", username: "google-apps-script", role: "INTEGRASI" },
          "IMPORT_DARI_APPS_SCRIPT",
          "DATABASE",
          "GAS_BRIDGE",
          `Menerima pembaruan 16 worksheet dari Google Spreadsheet (${merged.report?.total_records ?? 0} total baris).`
        );
        recordSyncedGasDigest(merged.workbook);
        writeWorkbook(merged.workbook, { skipGasPush: true });
        return {
          syncedAt: now,
          totalRecords: merged.report?.total_records ?? 0,
          backupFilename
        };
      });
      if (isRouteErr(result)) {
        sendErr(res, result.error, result.status);
        return;
      }
      sendOk(res, "Data dari Google Spreadsheet berhasil disimpan ke database aplikasi.", result);
    } catch (err) {
      sendErr(res, err instanceof Error ? err.message : "Gagal menyimpan data dari Google Spreadsheet.", 500);
    }
  });
  router.use((_req, res) => {
    sendErr(res, "Endpoint API tidak ditemukan.", 404);
  });
  router.use((err, _req, res, _next) => {
    const message = err instanceof Error ? err.message : "Terjadi kesalahan internal server API.";
    sendErr(res, message, 500);
  });
  return router;
}

// src/server/app.ts
function normalizeVercelApiUrl(rawUrl) {
  const input = rawUrl || "/api";
  const parsed = new URL(input, "http://localhost");
  const rewritePath = parsed.searchParams.get("__path");
  if (rewritePath !== null) {
    parsed.searchParams.delete("__path");
    const cleanSubPath = rewritePath.replace(/^\/+/, "");
    const targetPath = cleanSubPath ? `/api/${cleanSubPath}` : "/api";
    const remainingQuery = parsed.searchParams.toString();
    return remainingQuery ? `${targetPath}?${remainingQuery}` : targetPath;
  }
  return `${parsed.pathname}${parsed.search}`;
}
function createApiRequestHandler() {
  const router = createApiRouter();
  return async (req, res) => {
    await router.handle(req, res, "/api");
  };
}

// src/server/vercelHandler.ts
var cachedHandler = null;
var dbInitialized = false;
function getHandler() {
  if (!dbInitialized) {
    setupDatabaseSync();
    dbInitialized = true;
  }
  if (!cachedHandler) {
    cachedHandler = createApiRequestHandler();
  }
  return cachedHandler;
}
async function handler(req, res) {
  try {
    const normalizedUrl = normalizeVercelApiUrl(req.url);
    req.url = normalizedUrl;
    req.originalUrl = normalizedUrl;
    const apiHandler = getHandler();
    const isGasBridgeEndpoint = normalizedUrl.startsWith("/api/database/gas-export") || normalizedUrl.startsWith("/api/database/gas-import") || normalizedUrl.startsWith("/api/sync/version");
    if (isServerlessRuntime() && !hasServerlessGasHydrated() && !isGasBridgeEndpoint) {
      await syncFromGasIfServerlessIdle(3e3, 9200);
    }
    if (req.method && req.method !== "GET" && req.method !== "HEAD") {
      let flushHandled = false;
      const origEnd = res.end.bind(res);
      res.end = ((...args) => {
        if (!flushHandled && hasPendingServerlessGasFlush()) {
          flushHandled = true;
          void flushServerlessGasPushIfNeeded(5e3).catch(() => void 0).finally(() => {
            origEnd(...args);
          });
          return res;
        }
        return origEnd(...args);
      });
    }
    await apiHandler(req, res);
  } catch (err) {
    if (!res.headersSent && !res.writableEnded) {
      const message = err instanceof Error ? err.message : "Terjadi kesalahan server serverless.";
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          success: false,
          message,
          data: null,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        })
      );
    }
  }
}
export {
  handler as default
};
