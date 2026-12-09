export type RoleCode = 'SUPER_ADMIN' | 'PETUGAS' | 'PEMINJAM';
export type UnitPendidikan = 'SMP' | 'SMA';
export type UnitAkses = 'SEMUA' | 'SMP' | 'SMA';

export type LaptopStatus =
  | 'TERSEDIA'
  | 'DIPESAN'
  | 'DIPINJAM'
  | 'PEMELIHARAAN'
  | 'RUSAK'
  | 'NONAKTIF';

export type LaptopCondition = 'BAIK' | 'CUKUP' | 'RUSAK';

export type RequestStatus =
  | 'MENUNGGU_PERSETUJUAN'
  | 'DISETUJUI'
  | 'DITOLAK'
  | 'DIBATALKAN';

export type LoanStatus =
  | 'AKTIF'
  | 'SEBAGIAN_DIKEMBALIKAN'
  | 'SELESAI'
  | 'DIBATALKAN';

export type LoanItemStatus = 'DIPESAN' | 'DIPINJAM' | 'DIKEMBALIKAN';

export type ReturnStatus = 'DIPROSES' | 'SELESAI' | 'PERLU_PEMERIKSAAN';

export type MaintenanceStatus = 'MENUNGGU' | 'PROSES' | 'SELESAI';

export type WorksheetName =
  | 'USERS'
  | 'ROLES'
  | 'PEMINJAM'
  | 'LAPTOP'
  | 'KATEGORI'
  | 'LOKASI'
  | 'PENGAJUAN'
  | 'PEMINJAMAN'
  | 'DETAIL_PEMINJAMAN'
  | 'PENGEMBALIAN'
  | 'DETAIL_PENGEMBALIAN'
  | 'PEMELIHARAAN'
  | 'RIWAYAT_STATUS'
  | 'LOG_AKTIVITAS'
  | 'PENGATURAN'
  | 'NOTIFIKASI';

export interface WorksheetSchema {
  name: WorksheetName;
  primaryKey: string;
  columns: string[];
  description: string;
}

export const WORKSHEET_SCHEMAS: WorksheetSchema[] = [
  {
    name: 'USERS',
    primaryKey: 'user_id',
    columns: [
      'user_id',
      'username',
      'nama_lengkap',
      'email',
      'password_hash',
      'role_id',
      'unit_akses',
      'status_aktif',
      'failed_attempts',
      'locked_until',
      'last_login',
      'created_at',
      'updated_at',
    ],
    description: 'Akun pengguna sistem (Super Admin, Petugas, Peminjam)',
  },
  {
    name: 'ROLES',
    primaryKey: 'role_id',
    columns: ['role_id', 'kode_role', 'nama_role', 'deskripsi', 'permissions_json', 'is_active'],
    description: 'Master hak akses (RBAC) aplikasi',
  },
  {
    name: 'PEMINJAM',
    primaryKey: 'peminjam_id',
    columns: [
      'peminjam_id',
      'user_id',
      'nomor_induk',
      'nama_lengkap',
      'unit_pendidikan',
      'tipe_peminjam',
      'kelas_jabatan',
      'status_aktif',
      'created_at',
    ],
    description: 'Profil guru, staf, dan siswa peminjam unit SMP & SMA',
  },
  {
    name: 'LAPTOP',
    primaryKey: 'laptop_id',
    columns: [
      'laptop_id',
      'kode_inventaris',
      'merek',
      'model',
      'nomor_seri',
      'prosesor',
      'ram',
      'penyimpanan',
      'ukuran_layar',
      'sistem_operasi',
      'tahun_pembelian',
      'kategori_id',
      'lokasi_id',
      'unit_kepemilikan',
      'kondisi',
      'status',
      'foto_url',
      'aksesori_json',
      'catatan',
      'is_deleted',
      'created_at',
      'updated_at',
    ],
    description: 'Data induk inventaris laptop sekolah',
  },
  {
    name: 'KATEGORI',
    primaryKey: 'kategori_id',
    columns: ['kategori_id', 'kode_kategori', 'nama_kategori', 'deskripsi', 'is_active'],
    description: 'Kategori perangkat laptop',
  },
  {
    name: 'LOKASI',
    primaryKey: 'lokasi_id',
    columns: [
      'lokasi_id',
      'kode_lokasi',
      'nama_lokasi',
      'unit_pendidikan',
      'gedung_ruang',
      'penanggung_jawab',
      'is_active',
    ],
    description: 'Lokasi penyimpanan dan ruang kelas/lab SMP & SMA',
  },
  {
    name: 'PENGAJUAN',
    primaryKey: 'pengajuan_id',
    columns: [
      'pengajuan_id',
      'nomor_pengajuan',
      'peminjam_id',
      'unit_pendidikan',
      'kelas_jabatan',
      'mata_pelajaran',
      'keperluan',
      'tanggal_peminjaman',
      'mulai_dari_jam',
      'sampai_jam',
      'jumlah_laptop',
      'laptop_pilihan_ids_json',
      'keterangan',
      'status_pengajuan',
      'diproses_oleh',
      'waktu_proses',
      'catatan_persetujuan',
      'idempotency_key',
      'created_at',
      'updated_at',
    ],
    description: 'Permohonan pengajuan peminjaman laptop',
  },
  {
    name: 'PEMINJAMAN',
    primaryKey: 'peminjaman_id',
    columns: [
      'peminjaman_id',
      'nomor_transaksi',
      'pengajuan_id',
      'peminjam_id',
      'unit_pendidikan',
      'tanggal_serah_terima',
      'tanggal_rencana_kembali',
      'petugas_serah_id',
      'nama_guru_mapel',
      'kelengkapan_serah_json',
      'catatan_serah',
      'status_transaksi',
      'idempotency_key',
      'created_at',
      'updated_at',
    ],
    description: 'Header transaksi peminjaman & serah terima',
  },
  {
    name: 'DETAIL_PEMINJAMAN',
    primaryKey: 'detail_peminjaman_id',
    columns: [
      'detail_peminjaman_id',
      'peminjaman_id',
      'laptop_id',
      'kode_inventaris',
      'kondisi_saat_dipinjam',
      'kelengkapan_json',
      'status_item',
      'created_at',
    ],
    description: 'Detail unit laptop yang dialokasikan per transaksi peminjaman',
  },
  {
    name: 'PENGEMBALIAN',
    primaryKey: 'pengembalian_id',
    columns: [
      'pengembalian_id',
      'nomor_pengembalian',
      'peminjaman_id',
      'tanggal_pengembalian',
      'petugas_penerima_id',
      'status_pengembalian',
      'catatan_umum',
      'idempotency_key',
      'created_at',
    ],
    description: 'Header transaksi pengembalian perangkat',
  },
  {
    name: 'DETAIL_PENGEMBALIAN',
    primaryKey: 'detail_pengembalian_id',
    columns: [
      'detail_pengembalian_id',
      'pengembalian_id',
      'detail_peminjaman_id',
      'laptop_id',
      'kondisi_saat_kembali',
      'kelengkapan_kembali_json',
      'status_pemeriksaan',
      'ada_kerusakan',
      'catatan_kerusakan',
      'foto_kondisi_url',
      'tindak_lanjut_status',
      'created_at',
    ],
    description: 'Hasil pemeriksaan per laptop saat dikembalikan',
  },
  {
    name: 'PEMELIHARAAN',
    primaryKey: 'pemeliharaan_id',
    columns: [
      'pemeliharaan_id',
      'kode_pemeliharaan',
      'laptop_id',
      'jenis_kerusakan',
      'tanggal_mulai',
      'teknisi',
      'tindakan_perbaikan',
      'biaya_idr',
      'status_perbaikan',
      'tanggal_selesai',
      'catatan',
      'created_by',
      'created_at',
      'updated_at',
    ],
    description: 'Pencatatan perbaikan dan pemeliharaan laptop',
  },
  {
    name: 'RIWAYAT_STATUS',
    primaryKey: 'riwayat_id',
    columns: [
      'riwayat_id',
      'laptop_id',
      'status_lama',
      'status_baru',
      'kondisi_lama',
      'kondisi_baru',
      'referensi_transaksi',
      'keterangan',
      'diubah_oleh',
      'waktu_perubahan',
    ],
    description: 'Jejak perubahan status dan kondisi setiap laptop',
  },
  {
    name: 'LOG_AKTIVITAS',
    primaryKey: 'log_id',
    columns: ['log_id', 'user_id', 'username', 'role', 'aksi', 'modul', 'target_id', 'detail', 'waktu'],
    description: 'Audit trail seluruh aktivitas penting sistem',
  },
  {
    name: 'PENGATURAN',
    primaryKey: 'kunci',
    columns: ['kunci', 'nilai', 'kategori', 'deskripsi', 'updated_at', 'updated_by'],
    description: 'Konfigurasi operasional aplikasi sekolah',
  },
  {
    name: 'NOTIFIKASI',
    primaryKey: 'notifikasi_id',
    columns: [
      'notifikasi_id',
      'user_id',
      'judul',
      'pesan',
      'tipe',
      'referensi_id',
      'sudah_dibaca',
      'created_at',
    ],
    description: 'Notifikasi dalam aplikasi untuk peminjam dan petugas',
  },
];

export interface UserRecord {
  user_id: string;
  username: string;
  nama_lengkap: string;
  email: string;
  password_hash: string;
  role_id: string;
  unit_akses: UnitAkses;
  status_aktif: boolean;
  failed_attempts: number;
  locked_until: string;
  last_login: string;
  created_at: string;
  updated_at: string;
}

export interface SafeUser {
  user_id: string;
  username: string;
  nama_lengkap: string;
  email: string;
  role_id: string;
  role_code: RoleCode;
  nama_role: string;
  unit_akses: UnitAkses;
  status_aktif: boolean;
  last_login: string;
  peminjam_id?: string;
}

export interface RoleRecord {
  role_id: string;
  kode_role: RoleCode;
  nama_role: string;
  deskripsi: string;
  permissions_json: string;
  is_active: boolean;
}

export interface PeminjamRecord {
  peminjam_id: string;
  user_id: string;
  nomor_induk: string;
  nama_lengkap: string;
  unit_pendidikan: UnitPendidikan;
  tipe_peminjam: 'GURU' | 'STAF' | 'SISWA';
  kelas_jabatan: string;
  status_aktif: boolean;
  created_at: string;
}

export interface LaptopRecord {
  laptop_id: string;
  kode_inventaris: string;
  merek: string;
  model: string;
  nomor_seri: string;
  prosesor: string;
  ram: string;
  penyimpanan: string;
  ukuran_layar: string;
  sistem_operasi: string;
  tahun_pembelian: number;
  kategori_id: string;
  lokasi_id: string;
  unit_kepemilikan: UnitPendidikan;
  kondisi: LaptopCondition;
  status: LaptopStatus;
  foto_url: string;
  aksesori_json: string;
  catatan: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface KategoriRecord {
  kategori_id: string;
  kode_kategori: string;
  nama_kategori: string;
  deskripsi: string;
  is_active: boolean;
}

export interface LokasiRecord {
  lokasi_id: string;
  kode_lokasi: string;
  nama_lokasi: string;
  unit_pendidikan: UnitPendidikan;
  gedung_ruang: string;
  penanggung_jawab: string;
  is_active: boolean;
}

export interface PengajuanRecord {
  pengajuan_id: string;
  nomor_pengajuan: string;
  peminjam_id: string;
  unit_pendidikan: UnitPendidikan;
  kelas_jabatan: string;
  mata_pelajaran: string;
  keperluan: string;
  tanggal_peminjaman: string;
  mulai_dari_jam: string;
  sampai_jam: string;
  jumlah_laptop: number;
  laptop_pilihan_ids_json: string;
  keterangan: string;
  status_pengajuan: RequestStatus;
  diproses_oleh: string;
  waktu_proses: string;
  catatan_persetujuan: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface PeminjamanRecord {
  peminjaman_id: string;
  nomor_transaksi: string;
  pengajuan_id: string;
  peminjam_id: string;
  unit_pendidikan: UnitPendidikan;
  tanggal_serah_terima: string;
  tanggal_rencana_kembali: string;
  petugas_serah_id: string;
  nama_guru_mapel: string;
  kelengkapan_serah_json: string;
  catatan_serah: string;
  status_transaksi: LoanStatus;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface DetailPeminjamanRecord {
  detail_peminjaman_id: string;
  peminjaman_id: string;
  laptop_id: string;
  kode_inventaris: string;
  kondisi_saat_dipinjam: LaptopCondition;
  kelengkapan_json: string;
  status_item: LoanItemStatus;
  created_at: string;
}

export interface PengembalianRecord {
  pengembalian_id: string;
  nomor_pengembalian: string;
  peminjaman_id: string;
  tanggal_pengembalian: string;
  petugas_penerima_id: string;
  status_pengembalian: ReturnStatus;
  catatan_umum: string;
  idempotency_key: string;
  created_at: string;
}

export interface DetailPengembalianRecord {
  detail_pengembalian_id: string;
  pengembalian_id: string;
  detail_peminjaman_id: string;
  laptop_id: string;
  kondisi_saat_kembali: LaptopCondition;
  kelengkapan_kembali_json: string;
  status_pemeriksaan: 'LAYAK' | 'PERLU_PEMELIHARAAN' | 'RUSAK';
  ada_kerusakan: boolean;
  catatan_kerusakan: string;
  foto_kondisi_url: string;
  tindak_lanjut_status: LaptopStatus;
  created_at: string;
}

export interface PemeliharaanRecord {
  pemeliharaan_id: string;
  kode_pemeliharaan: string;
  laptop_id: string;
  jenis_kerusakan: string;
  tanggal_mulai: string;
  teknisi: string;
  tindakan_perbaikan: string;
  biaya_idr: number;
  status_perbaikan: MaintenanceStatus;
  tanggal_selesai: string;
  catatan: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RiwayatStatusRecord {
  riwayat_id: string;
  laptop_id: string;
  status_lama: string;
  status_baru: string;
  kondisi_lama: string;
  kondisi_baru: string;
  referensi_transaksi: string;
  keterangan: string;
  diubah_oleh: string;
  waktu_perubahan: string;
}

export interface LogAktivitasRecord {
  log_id: string;
  user_id: string;
  username: string;
  role: string;
  aksi: string;
  modul: string;
  target_id: string;
  detail: string;
  waktu: string;
}

export interface PengaturanRecord {
  kunci: string;
  nilai: string;
  kategori: string;
  deskripsi: string;
  updated_at: string;
  updated_by: string;
}

export interface NotifikasiRecord {
  notifikasi_id: string;
  user_id: string;
  judul: string;
  pesan: string;
  tipe: 'INFO' | 'SUKSES' | 'PERINGATAN' | 'DITOLAK';
  referensi_id: string;
  sudah_dibaca: boolean;
  created_at: string;
}

export interface SpreadsheetWorkbook {
  meta: {
    spreadsheet_name: string;
    schema_version: string;
    timezone: string;
    initialized_at: string;
    last_updated_at: string;
  };
  headers: Record<WorksheetName, string[]>;
  sheets: {
    USERS: UserRecord[];
    ROLES: RoleRecord[];
    PEMINJAM: PeminjamRecord[];
    LAPTOP: LaptopRecord[];
    KATEGORI: KategoriRecord[];
    LOKASI: LokasiRecord[];
    PENGAJUAN: PengajuanRecord[];
    PEMINJAMAN: PeminjamanRecord[];
    DETAIL_PEMINJAMAN: DetailPeminjamanRecord[];
    PENGEMBALIAN: PengembalianRecord[];
    DETAIL_PENGEMBALIAN: DetailPengembalianRecord[];
    PEMELIHARAAN: PemeliharaanRecord[];
    RIWAYAT_STATUS: RiwayatStatusRecord[];
    LOG_AKTIVITAS: LogAktivitasRecord[];
    PENGATURAN: PengaturanRecord[];
    NOTIFIKASI: NotifikasiRecord[];
  };
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data: T;
  timestamp: string;
}

export interface DatabaseValidationReport {
  valid: boolean;
  checked_at: string;
  worksheet_count: number;
  total_records: number;
  issues: Array<{
    severity: 'ERROR' | 'WARNING';
    worksheet: string;
    message: string;
  }>;
  summary: Record<WorksheetName, number>;
}

export interface PublicBorrowerOption {
  peminjam_id: string;
  nomor_induk: string;
  nama_lengkap: string;
  unit_pendidikan: UnitPendidikan;
  tipe_peminjam: 'GURU' | 'STAF' | 'SISWA';
  kelas_jabatan: string;
}

