import { Suspense, lazy, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  ClipboardCheck,
  FileBarChart2,
  FileSearch,
  FolderKanban,
  Landmark,
  LayoutDashboard,
  Lightbulb,
  LightbulbOff,
  LogOut,
  Menu,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SultraLogo } from './components/SultraLogo';
import { ApiError, apiFetch, getAuthToken, setAuthToken } from './lib/api';
import { startRealtimeSync, stopRealtimeSync } from './lib/realtime';
import type { AuthStatusResponse, AuthUser, NavMenuKey } from './types';

const loadDashboardView = () =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }));
const loadLhpModule = () =>
  import('./components/LhpModule').then((m) => ({ default: m.LhpModule }));
const loadTemuanRekomendasiModule = () =>
  import('./components/TemuanRekomendasiModule').then((m) => ({ default: m.TemuanRekomendasiModule }));
const loadTindakLanjutModule = () =>
  import('./components/TindakLanjutModule').then((m) => ({ default: m.TindakLanjutModule }));
const loadTelaahVerifikasiModule = () =>
  import('./components/TelaahVerifikasiModule').then((m) => ({ default: m.TelaahVerifikasiModule }));
const loadTgrBospModule = () =>
  import('./components/TgrBospModule').then((m) => ({ default: m.TgrBospModule }));
const loadLaporanModule = () =>
  import('./components/LaporanModule').then((m) => ({ default: m.LaporanModule }));
const loadPenggunaAuditModule = () =>
  import('./components/PenggunaAuditModule').then((m) => ({ default: m.PenggunaAuditModule }));
const loadPengaturanModule = () =>
  import('./components/PengaturanModule').then((m) => ({ default: m.PengaturanModule }));

const MODULE_PREFETCHERS: Partial<Record<NavMenuKey, () => Promise<unknown>>> = {
  dashboard: loadDashboardView,
  lhp: loadLhpModule,
  temuan_rekomendasi: loadTemuanRekomendasiModule,
  tindak_lanjut: loadTindakLanjutModule,
  telaah_verifikasi: loadTelaahVerifikasiModule,
  tgr_bosp: loadTgrBospModule,
  laporan: loadLaporanModule,
  pengguna: loadPenggunaAuditModule,
  pengaturan: loadPengaturanModule,
};

const prefetchedModules = new Set<NavMenuKey>();
function prefetchModule(key: NavMenuKey) {
  if (prefetchedModules.has(key)) return;
  const loader = MODULE_PREFETCHERS[key];
  if (!loader) return;
  prefetchedModules.add(key);
  loader().catch(() => {
    prefetchedModules.delete(key);
  });
}

const DashboardView = lazy(loadDashboardView);
const LhpModule = lazy(loadLhpModule);
const TemuanRekomendasiModule = lazy(loadTemuanRekomendasiModule);
const TindakLanjutModule = lazy(loadTindakLanjutModule);
const TelaahVerifikasiModule = lazy(loadTelaahVerifikasiModule);
const TgrBospModule = lazy(loadTgrBospModule);
const LaporanModule = lazy(loadLaporanModule);
const PenggunaAuditModule = lazy(loadPenggunaAuditModule);
const PengaturanModule = lazy(loadPengaturanModule);

interface NavItem {
  key: NavMenuKey;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: AuthUser['role'][];
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard Utama', icon: LayoutDashboard },
  { key: 'lhp', label: 'Database LHP', icon: FolderKanban },
  { key: 'temuan_rekomendasi', label: 'Temuan & Rekomendasi', icon: FileSearch },
  { key: 'tindak_lanjut', label: 'Monitoring Tindak Lanjut', icon: BarChart3 },
  { key: 'telaah_verifikasi', label: 'Telaah & Verifikasi', icon: ClipboardCheck },
  { key: 'tgr_bosp', label: 'Monitoring TGR BOSP', icon: Landmark },
  { key: 'laporan', label: 'Rekapitulasi & Laporan', icon: FileBarChart2 },
  {
    key: 'pengguna',
    label: 'Pengguna & Audit Trail',
    icon: Users,
    roles: ['Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Pimpinan/Reviewer'],
  },
  { key: 'pengaturan', label: 'Pengaturan & Referensi', icon: Settings },
];

function ModuleLoadingFallback() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Memuat modul">
      <div className="h-7 w-64 bg-slate-200 rounded-md" />
      <div className="h-4 w-96 max-w-full bg-slate-200/70 rounded" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
        <div className="h-24 bg-white border border-slate-200 rounded-lg" />
        <div className="h-24 bg-white border border-slate-200 rounded-lg" />
        <div className="h-24 bg-white border border-slate-200 rounded-lg" />
        <div className="h-24 bg-white border border-slate-200 rounded-lg" />
      </div>
      <div className="h-64 bg-white border border-slate-200 rounded-lg" />
    </div>
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const DEFAULT_AUTH_STATUS: AuthStatusResponse = {
  needsBootstrap: false,
  hasEnvPasscode: false,
  appName: 'SIGAP TL-BOS',
  instansi: 'Inspektorat Daerah Provinsi Sulawesi Tenggara',
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(() =>
    getAuthToken() ? null : DEFAULT_AUTH_STATUS
  );
  const [apiError, setApiError] = useState<string>('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeMenu, setActiveMenu] = useState<NavMenuKey>('dashboard');
  const [selectedLhpId, setSelectedLhpId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('sigap_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('sigap_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('sigap_theme', theme);
    } catch {
      // Ignore storage restriction
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem('sigap_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // Ignore storage restriction
    }
  }, [sidebarCollapsed]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  async function refreshAuthStatus() {
    try {
      const statusRes = await apiFetch<AuthStatusResponse>('/auth/status');
      setApiError('');
      setAuthStatus(statusRes);
      if (!user) {
        try {
          const meRes = await apiFetch<{ user: AuthUser; token?: string }>('/auth/me');
          if (meRes?.user) {
            if (meRes.token) setAuthToken(meRes.token);
            setUser(meRes.user);
          }
        } catch (err: any) {
          if (err instanceof ApiError && err.status === 401 && !err.isTransient) {
            setAuthToken(null);
            setApiError('');
          } else {
            setApiError(
              err?.message ||
                'Koneksi ke server belum stabil. Silakan coba beberapa saat lagi.'
            );
          }
        }
      }
      return statusRes;
    } catch (err: any) {
      const msg =
        err?.message ||
        'Gagal terhubung ke server backend. Pastikan server Node.js aktif dan rute /api tersedia.';
      setApiError(msg);
      setAuthStatus((prev) => prev ?? DEFAULT_AUTH_STATUS);
      return null;
    }
  }

  useEffect(() => {
    let active = true;
    async function bootstrapSession() {
      const existingToken = getAuthToken();
      if (existingToken) {
        try {
          const [statusRes, meRes] = await Promise.all([
            apiFetch<AuthStatusResponse>('/auth/status').catch(() => null),
            apiFetch<{ user: AuthUser; token?: string }>('/auth/me'),
          ]);
          if (!active) return;
          setApiError('');
          if (statusRes) setAuthStatus(statusRes);
          else setAuthStatus((prev) => prev ?? DEFAULT_AUTH_STATUS);
          if (meRes?.user) {
            if (meRes.token) setAuthToken(meRes.token);
            setUser(meRes.user);
          }
        } catch (err: any) {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401 && !err.isTransient) {
            // Silently clear stale token so login screen appears clean and ready to use
            setAuthToken(null);
            setApiError('');
          } else {
            setApiError(
              err?.message ||
                'Koneksi ke server terganggu sementara. Silakan coba sambungkan ulang.'
            );
          }
          setAuthStatus((prev) => prev ?? DEFAULT_AUTH_STATUS);
        }
        return;
      }

      // No stored bearer token: check persistent HttpOnly cookie quietly while keeping login screen ready
      try {
        const [statusRes, meRes] = await Promise.all([
          apiFetch<AuthStatusResponse>('/auth/status').catch(() => null),
          apiFetch<{ user: AuthUser; token?: string }>('/auth/me').catch(() => null),
        ]);
        if (!active) return;
        if (statusRes) {
          setApiError('');
          setAuthStatus(statusRes);
        } else {
          setAuthStatus((prev) => prev ?? DEFAULT_AUTH_STATUS);
        }
        if (meRes?.user) {
          if (meRes.token) setAuthToken(meRes.token);
          setApiError('');
          setUser(meRes.user);
        }
      } catch {
        if (active) {
          setAuthStatus((prev) => prev ?? DEFAULT_AUTH_STATUS);
        }
      }
    }
    bootstrapSession();
    const handleUnauthorized = () => {
      setUser(null);
      setActiveMenu('dashboard');
      setSelectedLhpId(null);
      setApiError('Sesi berakhir. Silakan masuk kembali.');
    };
    const handleSettingsUpdated = () => {
      apiFetch<AuthStatusResponse>('/auth/status')
        .then((res) => {
          if (active && res) setAuthStatus(res);
        })
        .catch(() => {});
    };
    window.addEventListener('sigap:unauthorized', handleUnauthorized);
    window.addEventListener('sigap:settings-updated', handleSettingsUpdated);
    return () => {
      active = false;
      window.removeEventListener('sigap:unauthorized', handleUnauthorized);
      window.removeEventListener('sigap:settings-updated', handleSettingsUpdated);
    };
  }, []);

  useEffect(() => {
    if (authStatus?.appName) {
      document.title = `${authStatus.appName} — ${authStatus.instansi || 'Inspektorat Daerah Provinsi Sulawesi Tenggara'}`;
    }
  }, [authStatus?.appName, authStatus?.instansi]);

  useEffect(() => {
    if (user) {
      startRealtimeSync();
      // Gently warm primary lazy module chunks during idle time for instant menu switching
      const warmTimer = window.setTimeout(() => {
        (['lhp', 'temuan_rekomendasi', 'tindak_lanjut', 'tgr_bosp', 'laporan'] as NavMenuKey[]).forEach(
          prefetchModule
        );
      }, 1500);
      return () => {
        window.clearTimeout(warmTimer);
        stopRealtimeSync();
      };
    } else {
      stopRealtimeSync();
    }
    return () => {
      stopRealtimeSync();
    };
  }, [user]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSettingsChange = (raw: Event) => {
      const ev = (raw as CustomEvent<{ entity?: string }>).detail;
      if (ev?.entity === 'pengaturan' || ev?.entity === 'system') {
        apiFetch<AuthStatusResponse>('/auth/status')
          .then((res) => {
            if (res) setAuthStatus(res);
          })
          .catch(() => {});
      }
    };
    window.addEventListener('sigap:data-changed', onSettingsChange);
    return () => window.removeEventListener('sigap:data-changed', onSettingsChange);
  }, []);

  async function handleLogout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    }
    setAuthToken(null);
    setUser(null);
    setApiError('');
    setActiveMenu('dashboard');
    setSelectedLhpId(null);
    await refreshAuthStatus();
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <div className="w-10 h-10 rounded-xl bg-[#0B1F3A] flex items-center justify-center p-1.5 shadow-sm animate-pulse">
          <SultraLogo className="w-full h-full" fallbackIconClassName="w-5 h-5 text-amber-300" />
        </div>
        <span className="font-medium text-slate-700">Memuat sesi SIGAP TL-BOS...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        status={authStatus}
        apiError={apiError}
        theme={theme}
        onToggleTheme={toggleTheme}
        onRetryStatus={refreshAuthStatus}
        onAuthenticated={(u) => {
          setApiError('');
          setUser(u);
        }}
      />
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(user.role));
  const currentNav = visibleNavItems.find((n) => n.key === activeMenu) || visibleNavItems[0];

  function navigateTo(key: NavMenuKey) {
    setActiveMenu(key);
    if (key !== 'lhp') {
      setSelectedLhpId(null);
    }
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleOpenLhpFromDashboard(lhpId: number) {
    setSelectedLhpId(lhpId);
    setActiveMenu('lhp');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const userInitials = getInitials(user.nama_lengkap);

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar Toggle Button (Arrow Left/Right) */}
      <button
        type="button"
        onClick={() => setSidebarCollapsed((prev) => !prev)}
        aria-label={sidebarCollapsed ? 'Tampilkan sidebar menu' : 'Sembunyikan sidebar menu'}
        aria-expanded={!sidebarCollapsed}
        title={sidebarCollapsed ? 'Tampilkan sidebar menu' : 'Sembunyikan sidebar menu'}
        className={`no-print hidden lg:flex fixed top-[17px] z-40 w-7 h-7 rounded-full items-center justify-center border shadow-md transition-[left,background-color,color,border-color,box-shadow] duration-300 ease-in-out cursor-pointer ${
          sidebarCollapsed
            ? 'left-3 bg-[#0B1F3A] text-white border-white/25 hover:bg-[#163661] dark:bg-blue-600 dark:hover:bg-blue-500'
            : 'left-[242px] bg-white text-[#0B1F3A] border-slate-300 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600 dark:hover:bg-slate-700'
        }`}
      >
        <ArrowLeft
          className={`w-3.5 h-3.5 transition-transform duration-300 ease-in-out ${
            sidebarCollapsed ? 'rotate-180' : 'rotate-0'
          }`}
        />
      </button>

      {/* Desktop Sidebar */}
      <aside
        aria-hidden={sidebarCollapsed}
        className={`hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 left-0 z-30 bg-[#0B1F3A] text-white border-r border-slate-800 shadow-sm transition-transform duration-300 ease-in-out ${
          sidebarCollapsed ? '-translate-x-full pointer-events-none' : 'translate-x-0'
        }`}
      >
        <div className="px-5 pr-8 py-5 border-b border-white/10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center p-1 shrink-0">
            <SultraLogo className="w-full h-full" fallbackIconClassName="w-5 h-5 text-amber-300" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-sm font-bold tracking-tight text-white truncate">
              {authStatus.appName || 'SIGAP TL-BOS'}
            </p>
            <p className="text-[11px] text-blue-200 truncate">
              {authStatus.instansi || 'Inspektorat Prov. Sultra'}
            </p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navigasi utama">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeMenu === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onMouseEnter={() => prefetchModule(item.key)}
                onFocus={() => prefetchModule(item.key)}
                onClick={() => navigateTo(item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-white text-[#0B1F3A] font-semibold shadow-xs'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 text-xs space-y-3 bg-black/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-white/15 border border-white/20 flex items-center justify-center text-[11px] font-bold text-amber-300 shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-white truncate">{user.nama_lengkap}</p>
              <p className="text-[11px] text-blue-200 truncate">{user.role}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Sistem</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px]" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-full bg-[#0B1F3A] text-white flex flex-col z-10 shadow-xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-md bg-white/10 border border-white/15 flex items-center justify-center p-1 shrink-0">
                  <SultraLogo className="w-full h-full" fallbackIconClassName="w-4 h-4 text-amber-300" />
                </div>
                <span className="font-display text-sm font-bold truncate">SIGAP TL-BOS</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="text-slate-300 hover:text-white p-1 rounded cursor-pointer"
                aria-label="Tutup menu navigasi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Navigasi seluler">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeMenu === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigateTo(item.key)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium text-left cursor-pointer ${
                      active ? 'bg-white text-[#0B1F3A] font-semibold' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10 space-y-2.5">
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-white truncate">{user.nama_lengkap}</p>
                <p className="text-[11px] text-blue-200 truncate">{user.role}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Keluar Sistem</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-300 ease-in-out ${
          sidebarCollapsed ? 'lg:pl-0' : 'lg:pl-64'
        }`}
      >
        <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 h-14 flex items-center justify-between gap-4 sticky top-0 z-20 transition-colors duration-200">
          <div
            className={`flex items-center gap-3 min-w-0 transition-[padding] duration-300 ease-in-out ${
              sidebarCollapsed ? 'lg:pl-8' : 'lg:pl-0'
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="hidden sm:inline whitespace-nowrap">Bidang Evaluasi dan Pelaporan</span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 text-xs">
            <span className="hidden md:inline text-slate-600">
              {user.nama_lengkap} · <strong className="text-[#0B1F3A]">{user.role}</strong>
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              aria-pressed={theme === 'dark'}
              title={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-full border transition-all duration-200 cursor-pointer shrink-0 ${
                theme === 'dark'
                  ? 'bg-slate-800 border-slate-600 text-amber-300 hover:bg-slate-700'
                  : 'bg-amber-50 border-amber-200 text-amber-600 hover:bg-amber-100 shadow-xs'
              }`}
            >
              {theme === 'dark' ? (
                <LightbulbOff className="w-4 h-4" />
              ) : (
                <Lightbulb className="w-4 h-4 fill-amber-300/60" />
              )}
            </button>
          </div>
        </header>

        <main
          className={`flex-1 p-4 sm:p-6 lg:p-8 w-full mx-auto transition-[max-width] duration-300 ease-in-out ${
            sidebarCollapsed ? 'max-w-full' : 'max-w-[1440px]'
          }`}
        >
          <ErrorBoundary resetKey={activeMenu}>
            <Suspense fallback={<ModuleLoadingFallback />}>
              {activeMenu === 'dashboard' && <DashboardView onOpenLhpDetail={handleOpenLhpFromDashboard} />}
              {activeMenu === 'lhp' && (
                <LhpModule user={user} selectedLhpId={selectedLhpId} onSelectLhpId={setSelectedLhpId} />
              )}
              {activeMenu === 'temuan_rekomendasi' && <TemuanRekomendasiModule user={user} />}
              {activeMenu === 'tindak_lanjut' && <TindakLanjutModule user={user} />}
              {activeMenu === 'telaah_verifikasi' && <TelaahVerifikasiModule user={user} />}
              {activeMenu === 'tgr_bosp' && <TgrBospModule user={user} />}
              {activeMenu === 'laporan' && <LaporanModule />}
              {activeMenu === 'pengguna' && <PenggunaAuditModule user={user} />}
              {activeMenu === 'pengaturan' && <PengaturanModule user={user} />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
