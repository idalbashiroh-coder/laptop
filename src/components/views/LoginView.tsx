import { ArrowLeft, Eye, EyeOff, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import React, { useState } from 'react';
import { apiRequest, setAuthToken } from '../../client/api.ts';
import type { SafeUser } from '../../shared/types.ts';

interface AuthResponseData {
  user: SafeUser;
  token: string;
  expiresAt: string;
}

export function LoginView({
  needsBootstrap,
  schoolName,
  onAuthenticated,
  onBackToPublic,
}: {
  needsBootstrap: boolean;
  schoolName: string;
  onAuthenticated: (user: SafeUser) => void;
  onBackToPublic?: () => void;
}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // First-run bootstrap state
  const [adminName, setAdminName] = useState('Administrator ICT Albashiroh');
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminEmail, setAdminEmail] = useState('admin@albashiroh.sch.id');
  const [adminPassword, setAdminPassword] = useState('');
  const [includeSampleData, setIncludeSampleData] = useState(true);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<AuthResponseData>('/api/auth/login', {
        method: 'POST',
        body: { identifier, password },
      });
      setAuthToken(res.data.token);
      onAuthenticated(res.data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (adminPassword.length < 6) {
      setError('Password administrator minimal 6 karakter.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<AuthResponseData>('/api/auth/bootstrap', {
        method: 'POST',
        body: {
          nama_lengkap: adminName,
          username: adminUsername,
          email: adminEmail,
          password: adminPassword,
          include_sample_data: includeSampleData,
        },
      });
      setAuthToken(res.data.token);
      onAuthenticated(res.data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aktivasi sistem gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Institutional Showcase */}
        <div className="lg:col-span-6 relative bg-[#17365D] text-white flex flex-col justify-between min-h-[260px]">
          <img
            src="/src/assets/images/hero_school_lab_1796651822387.jpg"
            alt="Ruang ICT dan Stasiun Pengisian Laptop SMA & SMP IT Albashiroh Turen"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0F2440]/95 via-[#17365D]/75 to-[#17365D]/60" />

          <div className="relative p-8 flex items-center gap-3">
            <img
              src="/src/assets/images/school_emblem_albashiroh_1796651821678.jpg"
              alt="Logo SMA & SMP IT Albashiroh Turen"
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-lg bg-white p-1 object-contain shrink-0"
            />
            <div>
              <p className="text-xs font-medium text-amber-300 tracking-wide">Sistem Administrasi Perangkat</p>
              <h2 className="text-base font-bold text-white leading-snug">{schoolName}</h2>
            </div>
          </div>

          <div className="relative p-8">
            <h1 className="text-2xl md:text-3xl font-bold text-white leading-tight [text-wrap:balance]">
              Katalog & Manajemen Peminjaman Laptop Sekolah
            </h1>
            <p className="text-sm text-slate-200 mt-3 leading-relaxed">
              Pengelolaan inventaris unit SMP dan SMA berbasis struktur database 16 worksheet terpadu, kontrol hak akses tiga peran, serah terima cetak kartu 7 × 10 cm, dan audit riwayat lengkap.
            </p>
            <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-3 gap-4 text-xs text-slate-200">
              <div>
                <div className="font-semibold text-white">2 Unit</div>
                <div className="mt-0.5 text-slate-300">SMP & SMA IT</div>
              </div>
              <div>
                <div className="font-semibold text-white">16 Worksheet</div>
                <div className="mt-0.5 text-slate-300">Database Terstruktur</div>
              </div>
              <div>
                <div className="font-semibold text-white">3 Peran</div>
                <div className="mt-0.5 text-slate-300">Admin, Petugas, Peminjam</div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-6 p-8 md:p-10 flex flex-col justify-center">
          {onBackToPublic && (
            <button
              type="button"
              onClick={onBackToPublic}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#17365D] mb-5 self-start"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Katalog Publik
            </button>
          )}
          {needsBootstrap ? (
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#17365D] bg-slate-100 px-3 py-1.5 rounded-md mb-4">
                <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                Aktivasi Pertama Sistem
              </div>
              <h2 className="text-2xl font-bold text-slate-900">Buat Akun Super Admin</h2>
              <p className="text-sm text-slate-600 mt-1">
                Sistem belum memiliki kata sandi administrator. Tetapkan akun Super Admin pertama untuk mulai mengelola katalog dan peminjaman laptop.
              </p>

              {error && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="boot-name" className="block text-sm font-medium text-slate-700 mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    id="boot-name"
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="boot-username" className="block text-sm font-medium text-slate-700 mb-1">
                      Username
                    </label>
                    <input
                      id="boot-username"
                      type="text"
                      required
                      value={adminUsername}
                      onChange={(e) => setAdminUsername(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label htmlFor="boot-email" className="block text-sm font-medium text-slate-700 mb-1">
                      Email Sekolah
                    </label>
                    <input
                      id="boot-email"
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="boot-password" className="block text-sm font-medium text-slate-700 mb-1">
                    Kata Sandi Administrator (min. 6 karakter)
                  </label>
                  <div className="relative">
                    <input
                      id="boot-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Masukkan kata sandi baru"
                      className="w-full px-3.5 py-2 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSampleData}
                    onChange={(e) => setIncludeSampleData(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-[#17365D]"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    Sertakan data contoh sekolah (8 laptop SMP & SMA, akun contoh <span className="font-mono">petugas.sma</span>, <span className="font-mono">petugas.smp</span>, <span className="font-mono">guru.sma</span>, <span className="font-mono">guru.smp</span> dengan kata sandi yang sama untuk pengujian).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#17365D] hover:bg-[#102642] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <UserCheck className="w-4 h-4" />
                  {loading ? 'Mengaktifkan Sistem...' : 'Aktifkan Sistem & Masuk'}
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#17365D] bg-slate-100 px-3 py-1.5 rounded-md mb-4">
                <Lock className="w-4 h-4 text-[#2563EB]" />
                Portal Masuk Terotentikasi
              </div>
              <h2 className="text-2xl font-bold text-slate-900">Masuk ke Sistem</h2>
              <p className="text-sm text-slate-600 mt-1">
                Gunakan username atau email sekolah Anda untuk mengakses katalog dan transaksi peminjaman laptop.
              </p>

              {error && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="login-identifier" className="block text-sm font-medium text-slate-700 mb-1">
                    Username atau Email
                  </label>
                  <input
                    id="login-identifier"
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="contoh: admin atau guru.sma"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1">
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Masukkan kata sandi"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#17365D] hover:bg-[#102642] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
                >
                  {loading ? 'Memverifikasi...' : 'Masuk'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
