import {
  Bell,
  BookOpen,
  ClipboardCheck,
  Database,
  FileBarChart,
  FileText,
  History,
  KeyRound,
  Laptop,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  Settings,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './client/api.ts';
import { readClientGasConnectionCache, writeClientGasConnectionCache } from './client/gasStorage.ts';
import { useRealtimeSync } from './client/useRealtimeSync.ts';
import { LoadingState, Modal, ToastBanner } from './components/ui/CommonUI.tsx';
import {
  BorrowerManagementView,
  DatabaseAdminView,
  HistoryView,
  NotificationsView,
  ReportsView,
  SettingsView,
  UserManagementView,
} from './components/views/AdminAndReportsViews.tsx';
import { ApprovalView, BorrowingView } from './components/views/BorrowingAndApprovalViews.tsx';
import { CatalogView } from './components/views/CatalogView.tsx';
import { DashboardView } from './components/views/DashboardView.tsx';
import { InventoryView, MaintenanceView } from './components/views/InventoryAndMaintenanceViews.tsx';
import { LoanManagementView, ReturnView } from './components/views/LoansAndReturnsViews.tsx';
import { LoginView } from './components/views/LoginView.tsx';
import type { LaptopRecord, NotifikasiRecord, SafeUser } from './shared/types.ts';

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<'SUPER_ADMIN' | 'PETUGAS' | 'PEMINJAM'>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'PETUGAS', 'PEMINJAM'] },
  { id: 'catalog', label: 'Katalog Laptop', icon: BookOpen, roles: ['SUPER_ADMIN', 'PETUGAS', 'PEMINJAM'] },
  { id: 'borrowing', label: 'Pengajuan Pinjam', icon: FileText, roles: ['SUPER_ADMIN', 'PETUGAS', 'PEMINJAM'] },
  { id: 'approval', label: 'Persetujuan', icon: ClipboardCheck, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'loans', label: 'Peminjaman & Kartu', icon: PackageCheck, roles: ['SUPER_ADMIN', 'PETUGAS', 'PEMINJAM'] },
  { id: 'returns', label: 'Pengembalian', icon: Laptop, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'inventory', label: 'Inventaris & Lokasi', icon: Laptop, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'maintenance', label: 'Pemeliharaan', icon: Wrench, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'reports', label: 'Laporan & Ekspor', icon: FileBarChart, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'borrowers', label: 'Data Peminjam', icon: Users, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'history', label: 'Riwayat & Log', icon: History, roles: ['SUPER_ADMIN', 'PETUGAS'] },
  { id: 'database', label: 'Database 16 Sheet', icon: Database, roles: ['SUPER_ADMIN'] },
  { id: 'users', label: 'Manajemen Pengguna', icon: Users, roles: ['SUPER_ADMIN'] },
  { id: 'settings', label: 'Pengaturan', icon: Settings, roles: ['SUPER_ADMIN'] },
];

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [schoolName, setSchoolName] = useState('SMA & SMP IT ALBASHIROH TUREN');
  const [user, setUser] = useState<SafeUser | null>(null);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [publicTab, setPublicTab] = useState<'catalog' | 'borrowing'>('catalog');
  const [showLoginView, setShowLoginView] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [preselectedLaptop, setPreselectedLaptop] = useState<LaptopRecord | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Change password modal
  const [showPassModal, setShowPassModal] = useState(false);
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const notify = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const refreshAuthStatus = async () => {
    try {
      const res = await apiRequest<{ needsBootstrap: boolean; schoolName: string }>('/api/auth/status');
      setNeedsBootstrap(res.data.needsBootstrap);
      setSchoolName(res.data.schoolName);
    } catch {
      // Fallback to public catalog defaults if status endpoint fails temporarily
    } finally {
      setBootLoading(false);
    }
  };

  const refreshUnreadCount = async () => {
    try {
      const res = await apiRequest<NotifikasiRecord[]>('/api/notifications');
      setUnreadCount(res.data.filter((n) => !n.sudah_dibaca).length);
    } catch {
      // Ignore notification count errors silently
    }
  };

  useEffect(() => {
    refreshAuthStatus();
  }, []);

  useEffect(() => {
    if (user) {
      refreshUnreadCount();
    }
  }, [user]);

  useEffect(() => {
    if (!user || user.role_code !== 'SUPER_ADMIN') return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiRequest<{ webAppUrl: string; autoSync: boolean }>('/api/database/gas-config');
        if (cancelled) return;
        const serverUrl = (res.data.webAppUrl ?? '').trim();
        if (serverUrl) {
          writeClientGasConnectionCache({
            webAppUrl: serverUrl,
            autoSync: res.data.autoSync,
          });
          return;
        }
        const cached = readClientGasConnectionCache();
        if (!cached?.webAppUrl) return;
        const restoreRes = await apiRequest<{
          webAppUrl: string;
          autoSync: boolean;
          initialPush?: { attempted: boolean; success: boolean; error?: string };
        }>('/api/database/gas-config', {
          method: 'PUT',
          body: {
            web_app_url: cached.webAppUrl,
            auto_sync: cached.autoSync,
            restore_from_client: true,
          },
        });
        if (cancelled) return;
        if (restoreRes.data.webAppUrl) {
          writeClientGasConnectionCache({
            webAppUrl: restoreRes.data.webAppUrl,
            autoSync: restoreRes.data.autoSync,
          });
          if (restoreRes.data.initialPush?.success) {
            notify('success', 'Tautan Google Apps Script dipulihkan dan data tersinkronisasi otomatis.');
          }
        }
      } catch {
        // Non-fatal background check
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.user_id, user?.role_code]);

  useRealtimeSync(() => {
    void refreshAuthStatus();
    if (user) {
      void refreshUnreadCount();
    }
  });

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setUser(null);
    setShowLoginView(false);
    setPublicTab('catalog');
    setActiveTab('dashboard');
    refreshAuthStatus();
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/password', {
        method: 'POST',
        body: { current_password: curPassword, new_password: newPassword },
      });
      notify('success', 'Kata sandi berhasil diperbarui.');
      setShowPassModal(false);
      setCurPassword('');
      setNewPassword('');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.');
    }
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA]">
        <LoadingState message="Menghubungkan ke sistem Katalog Laptop Albashiroh..." />
      </div>
    );
  }

  if (!user && showLoginView) {
    return (
      <LoginView
        needsBootstrap={needsBootstrap}
        schoolName={schoolName}
        onBackToPublic={() => setShowLoginView(false)}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setNeedsBootstrap(false);
          setShowLoginView(false);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] text-[#1E293B] flex flex-col">
        <header className="sticky top-0 z-30 bg-[#17365D] text-white border-b border-white/10">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/src/assets/images/school_emblem_albashiroh_1796651821678.jpg"
                alt="Logo Albashiroh"
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-md bg-white p-0.5 object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-amber-300 truncate">Katalog Peminjaman Laptop Publik</div>
                <div className="text-sm font-bold text-white truncate">{schoolName}</div>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <nav aria-label="Navigasi publik" className="flex items-center gap-1 bg-white/10 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPublicTab('catalog')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    publicTab === 'catalog' ? 'bg-white text-[#17365D]' : 'text-slate-200 hover:text-white'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Katalog Laptop
                </button>
                <button
                  type="button"
                  onClick={() => setPublicTab('borrowing')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    publicTab === 'borrowing' ? 'bg-white text-[#17365D]' : 'text-slate-200 hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Formulir Pengajuan
                </button>
              </nav>

              <button
                type="button"
                onClick={() => setShowLoginView(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-[#0F2440] rounded-lg whitespace-nowrap transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {needsBootstrap ? 'Aktivasi Admin' : 'Masuk Petugas / Admin'}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
          {needsBootstrap && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs sm:text-sm text-amber-900">
                <span className="font-semibold">Sistem belum diaktivasi:</span> Administrator ICT dapat mengatur sandi awal dan mengisi data contoh sekolah terlebih dahulu.
              </div>
              <button
                type="button"
                onClick={() => setShowLoginView(true)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#17365D] text-white rounded-md hover:bg-[#102642] self-start whitespace-nowrap"
              >
                Aktivasi Sistem Sekarang
              </button>
            </div>
          )}

          {publicTab === 'catalog' ? (
            <CatalogView
              onRequestBorrowLaptop={(laptop) => {
                setPreselectedLaptop(laptop);
                setPublicTab('borrowing');
              }}
            />
          ) : (
            <BorrowingView
              user={null}
              preselectedLaptop={preselectedLaptop}
              onClearPreselected={() => setPreselectedLaptop(null)}
              onNotify={notify}
              onBackToCatalog={() => setPublicTab('catalog')}
            />
          )}
        </main>

        <ToastBanner toast={toast} onClose={() => setToast(null)} />
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role_code));
  const currentNavLabel =
    activeTab === 'notifications'
      ? 'Notifikasi'
      : visibleNav.find((n) => n.id === activeTab)?.label ?? 'Dashboard';

  const navigateTo = (tab: string) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#1E293B] flex print:bg-white print:block">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#17365D] text-white no-print">
        <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
          <img
            src="/src/assets/images/school_emblem_albashiroh_1796651821678.jpg"
            alt="Logo Albashiroh"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-md bg-white p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-amber-300 truncate">Katalog Laptop</div>
            <div className="text-sm font-bold text-white truncate">Albashiroh Turen</div>
          </div>
        </div>

        <nav aria-label="Navigasi utama" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors text-left whitespace-nowrap ${
                  active ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2">
          <div className="text-xs text-slate-300 truncate">{user.nama_lengkap}</div>
          <div className="text-[11px] text-amber-300 font-medium">
            {user.nama_role} · {user.unit_akses}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowPassModal(true)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 rounded text-white"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Sandi
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-red-500/20 hover:bg-red-500/30 rounded text-red-100"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[#17365D] text-white flex flex-col h-full z-10">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <span className="font-bold text-sm">Albashiroh Turen</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu navigasi"
                className="p-1.5 rounded text-slate-200 hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg text-left ${
                      active ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2 text-xs font-semibold bg-red-500/20 text-red-100 rounded-lg"
              >
                Keluar ({user.username})
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 print:pl-0">
        {/* Clean Topbar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span className="hidden sm:inline">{schoolName} / </span>
              <span className="font-semibold text-[#17365D]">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              aria-label={`Notifikasi (${unreadCount} belum dibaca)`}
              className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#17365D]"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-[#DC2626] text-white rounded-full tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto print:p-0 print:max-w-none">
          {activeTab === 'dashboard' && <DashboardView user={user} onNavigate={navigateTo} />}
          {activeTab === 'catalog' && (
            <CatalogView
              onRequestBorrowLaptop={(laptop) => {
                setPreselectedLaptop(laptop);
                navigateTo('borrowing');
              }}
            />
          )}
          {activeTab === 'borrowing' && (
            <BorrowingView
              user={user}
              preselectedLaptop={preselectedLaptop}
              onClearPreselected={() => setPreselectedLaptop(null)}
              onNotify={notify}
            />
          )}
          {activeTab === 'approval' && (
            <ApprovalView onNotify={notify} onApprovedNavigateLoans={() => navigateTo('loans')} />
          )}
          {activeTab === 'loans' && <LoanManagementView user={user} onNotify={notify} />}
          {activeTab === 'returns' && <ReturnView onNotify={notify} />}
          {activeTab === 'inventory' && <InventoryView onNotify={notify} />}
          {activeTab === 'maintenance' && <MaintenanceView onNotify={notify} />}
          {activeTab === 'reports' && <ReportsView onNotify={notify} />}
          {activeTab === 'borrowers' && <BorrowerManagementView onNotify={notify} />}
          {activeTab === 'history' && <HistoryView onNotify={notify} />}
          {activeTab === 'database' && <DatabaseAdminView onNotify={notify} />}
          {activeTab === 'users' && <UserManagementView onNotify={notify} />}
          {activeTab === 'settings' && <SettingsView onNotify={notify} />}
          {activeTab === 'notifications' && (
            <NotificationsView onNotify={notify} onCountUpdated={refreshUnreadCount} />
          )}
        </main>
      </div>

      {/* Password Update Modal */}
      <Modal open={showPassModal} title="Ubah Kata Sandi" onClose={() => setShowPassModal(false)} maxWidth="max-w-md">
        <form onSubmit={handlePasswordChange} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Kata Sandi Saat Ini</label>
            <input
              type="password"
              required
              value={curPassword}
              onChange={(e) => setCurPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Kata Sandi Baru (min. 6 karakter)</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowPassModal(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-[#17365D] rounded-lg">
              Perbarui Sandi
            </button>
          </div>
        </form>
      </Modal>

      <ToastBanner toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
