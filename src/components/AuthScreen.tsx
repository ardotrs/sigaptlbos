import React, { useEffect, useState } from 'react';
import { AlertTriangle, Building2, Eye, EyeOff, Lightbulb, LightbulbOff, Lock, RefreshCw, User, UserCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthStatusResponse, AuthUser } from '../types';
import { SultraLogo } from './SultraLogo';

interface AuthScreenProps {
  status: AuthStatusResponse;
  apiError?: string;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onRetryStatus?: () => Promise<unknown>;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ status, apiError, theme = 'light', onToggleTheme, onRetryStatus, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'bootstrap'>(status.needsBootstrap ? 'bootstrap' : 'login');
  const [username, setUsername] = useState('');
  const [namaLengkap, setNamaLengkap] = useState('Administrator Inspektorat');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setMode(status.needsBootstrap ? 'bootstrap' : 'login');
    if (status.needsBootstrap && !username) {
      setUsername('admin');
    }
  }, [status.needsBootstrap]);

  async function handleRetry() {
    if (!onRetryStatus) return;
    setRetrying(true);
    setError('');
    try {
      await onRetryStatus();
    } finally {
      setRetrying(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError('Username wajib diisi.');
      return;
    }
    if (!password) {
      setError('Kata sandi wajib diisi.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: cleanUsername, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'Username atau kata sandi tidak sesuai.');
    } finally {
      setLoading(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cleanUsername = username.trim().toLowerCase() || 'admin';
    const cleanNama = namaLengkap.trim() || 'Administrator Inspektorat';
    if (cleanUsername.length < 3) {
      setError('Username minimal 3 karakter.');
      return;
    }
    if (password.length < 6) {
      setError('Kata sandi minimal 6 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          username: cleanUsername,
          nama_lengkap: cleanNama,
          password,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'Gagal menyiapkan akun Administrator awal.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Institutional Visual Column */}
      <div className="lg:w-7/12 relative bg-[#0B1F3A] text-white flex flex-col justify-between overflow-hidden min-h-[260px] lg:min-h-screen">
        {!imgFailed ? (
          <img
            src="https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEjgC6oaXkan1cTBuaFqYhwLG3M8A8EaVhw_CBKmcLmHuaD0HcLQpm_KuVLBF-npn33Ul6wCtWFBDd1sN3bl4W_JW1JkkpRp8iBF-uvLJJsRssVdGqZXLRhEn9XddbF0b5fesLr_b8fRxTJeoYFouVhxS14aoUHDL4jD5RmF-oIfn9cSq9ZlzoSEn_jErQWw/s1600/Tak%20berjudul209_20260121090659.png"
            alt="Gedung Inspektorat Daerah Provinsi Sulawesi Tenggara"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1F3A] via-[#0B1F3A]/80 to-[#0B1F3A]/60" />

        <div className="relative z-10 p-8 lg:p-12 flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center p-1.5 shrink-0">
            <SultraLogo className="w-full h-full" fallbackIconClassName="w-6 h-6 text-amber-300" />
          </div>
          <div>
            <p className="text-xs font-medium text-blue-200 tracking-wide">
              PEMERINTAH PROVINSI SULAWESI TENGGARA
            </p>
            <h1 className="text-lg font-bold tracking-tight text-white">
              {status.instansi}
            </h1>
          </div>
        </div>

        <div className="relative z-10 p-8 lg:p-12 max-w-2xl">
          <p className="text-sm font-medium text-amber-300 mb-3">
            Bidang Evaluasi dan Pelaporan
          </p>
          <h2 className="text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight mb-4 [text-wrap:balance]">
            SIGAP TL-BOS
          </h2>
          <p className="text-base text-slate-200 leading-relaxed mb-8">
            Sistem Informasi Gerak Cepat Tindak Lanjut Hasil Pengawasan Dana BOSP serta Pemulihan Tuntutan Ganti Rugi (TGR) pada SMA, SMK, dan SLB se-Provinsi Sulawesi Tenggara.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-white/15 text-sm">
            <div>
              <p className="font-semibold text-white">Keterlacakan Penuh</p>
              <p className="text-slate-300 text-xs mt-1">
                Penelusuran LHP, temuan, rekomendasi, bukti dukung, hingga judgement pemeriksa.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">Akurasi TGR BOSP</p>
              <p className="text-slate-300 text-xs mt-1">
                Perhitungan otomatis sisa kerugian daerah hanya dari setoran yang telah terverifikasi.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">Kendali Akses &amp; Audit</p>
              <p className="text-slate-300 text-xs mt-1">
                Pembagian peran berjenjang dengan pencatatan audit trail tidak termanipulasi.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="lg:w-5/12 relative flex items-center justify-center p-6 sm:p-12 bg-white transition-colors duration-200">
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            aria-pressed={theme === 'dark'}
            title={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
            className={`absolute top-5 right-5 inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all duration-200 cursor-pointer ${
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
        )}
        <div className="w-full max-w-md">
          <div className="mb-8">
            <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
              <Building2 className="w-4 h-4 text-[#0B1F3A]" />
              <span>Portal Pengawasan Internal</span>
              <span aria-hidden="true">·</span>
              <span>Sulawesi Tenggara</span>
            </div>
            <h3 className="text-2xl font-bold text-slate-900">
              {mode === 'bootstrap' ? 'Buat Akun Administrator Awal' : 'Masuk ke SIGAP TL-BOS'}
            </h3>
            <p className="text-sm text-slate-600 mt-1.5">
              {mode === 'bootstrap'
                ? 'Siapkan akun Administrator pertama untuk mulai mengelola sistem.'
                : 'Masukkan username dan kata sandi akun Anda.'}
            </p>
          </div>

          {status.storageMode === 'ephemeral-tmp' && (
            <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-red-800">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Database Cloud Belum Terhubung di Vercel</span>
              </div>
              <p className="leading-relaxed">
                Saat ini server berjalan di penyimpanan sementara (<code className="font-mono">/tmp</code>) sehingga data &amp; sesi dapat tereset antar instance. Tambahkan <code className="font-mono font-semibold">TURSO_DATABASE_URL</code>, <code className="font-mono font-semibold">TURSO_AUTH_TOKEN</code>, dan <code className="font-mono font-semibold">SESSION_SECRET</code> pada Environment Variables Vercel lalu redeploy.
              </p>
            </div>
          )}

          {apiError && (
            <div className="mb-5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900 space-y-2.5">
              <p className="font-medium leading-snug">{apiError}</p>
              {onRetryStatus && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                  <span>{retrying ? 'Menghubungkan ulang...' : 'Coba sambungkan ulang ke server'}</span>
                </button>
              )}
            </div>
          )}

          {error && (
            <div role="alert" className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              {error}
            </div>
          )}

          {mode === 'bootstrap' ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div>
                <label htmlFor="bootstrap-username" className="block text-sm font-medium text-slate-700 mb-1">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="bootstrap-username"
                    type="text"
                    required
                    minLength={3}
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="bootstrap-nama" className="block text-sm font-medium text-slate-700 mb-1">
                  Nama Lengkap
                </label>
                <input
                  id="bootstrap-nama"
                  type="text"
                  required
                  value={namaLengkap}
                  onChange={(e) => setNamaLengkap(e.target.value)}
                  placeholder="Administrator Inspektorat"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                />
              </div>

              <div>
                <label htmlFor="bootstrap-password" className="block text-sm font-medium text-slate-700 mb-1">
                  Kata Sandi (Minimal 6 karakter)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="bootstrap-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="bootstrap-confirm" className="block text-sm font-medium text-slate-700 mb-1">
                  Ulangi Kata Sandi
                </label>
                <input
                  id="bootstrap-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0B1F3A] hover:bg-[#13325c] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                <span>{loading ? 'Menyimpan...' : 'Buat Akun & Masuk'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-sm font-medium text-slate-700 mb-1">
                  Username atau Email
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="Masukkan username atau email"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1">
                  Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="Masukkan kata sandi"
                    className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {capsLockOn && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Perhatian: tombol Caps Lock sedang aktif.
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0B1F3A] hover:bg-[#13325c] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>{loading ? 'Memverifikasi...' : 'Masuk'}</span>
              </button>

              {status.needsBootstrap && (
                <button
                  type="button"
                  onClick={() => setMode('bootstrap')}
                  className="w-full text-xs text-blue-800 hover:underline pt-2 cursor-pointer"
                >
                  Buat akun Administrator pertama
                </button>
              )}
            </form>
          )}

          <p className="mt-8 pt-6 border-t border-slate-200 text-xs text-slate-500 leading-relaxed">
            Sesi login tetap aktif di perangkat ini hingga Anda menekan tombol <strong>Keluar Sistem</strong>. Kata sandi akun dapat diubah kapan saja melalui menu <strong>Pengaturan &amp; Referensi</strong>.
          </p>
        </div>
      </div>
    </div>
  );
}
