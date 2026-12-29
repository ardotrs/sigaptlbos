import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Database, Download, Eye, EyeOff, KeyRound, Plus, RefreshCw, Save, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { KABUPATEN_SULTRA, apiFetch, canManageDatabase, isAdmin, setAuthToken } from '../lib/api';
import { useRealtimeRefresh } from '../lib/realtime';
import type { AuthUser, ReferensiKlasifikasi, ReferensiSekolah } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './ToastProvider';

interface PengaturanModuleProps {
  user: AuthUser;
}

export function PengaturanModule({ user }: PengaturanModuleProps) {
  const [activeTab, setActiveTab] = useState<'sekolah' | 'klasifikasi' | 'identitas' | 'sandi' | 'backup'>('sekolah');
  const [sekolah, setSekolah] = useState<ReferensiSekolah[]>([]);
  const [klasifikasi, setKlasifikasi] = useState<ReferensiKlasifikasi[]>([]);
  const [pengaturan, setPengaturan] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const [newSekolah, setNewSekolah] = useState({
    npsn: '',
    nama_sekolah: '',
    jenjang: 'SMA' as 'SMA' | 'SMK' | 'SLB',
    kabupaten_kota: 'Kota Kendari',
    kepala_sekolah: '',
    alamat: '',
  });

  const [newKlas, setNewKlas] = useState({
    kode: '',
    nama: '',
    deskripsi: '',
  });

  const [passcodeForm, setPasscodeForm] = useState({
    current_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPasscodes, setShowPasscodes] = useState(false);
  const [savingPasscode, setSavingPasscode] = useState(false);
  const [passcodeHasEnv, setPasscodeHasEnv] = useState(false);
  const { showToast } = useToast();
  const [confirmDeleteSekolah, setConfirmDeleteSekolah] = useState<ReferensiSekolah | null>(null);
  const [deletingSekolah, setDeletingSekolah] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<{
    status: string;
    integrity_check: string;
    foreign_key_violations: number;
    journal_mode: string;
    storage_mode?: string;
    storage_persistent?: boolean;
    duplicate_lhp: number;
    duplicate_setoran: number;
    unlinked_lhp_sekolah: number;
    standalone_tgr_count: number;
    data_revision: number;
    counts: Record<string, number>;
    checked_at: string;
  } | null>(null);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);

  const canEditRef = canManageDatabase(user.role);
  const adminAccess = isAdmin(user);

  const requestSeqRef = useRef(0);
  const integritySeqRef = useRef(0);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const res = await apiFetch<{
        sekolah: ReferensiSekolah[];
        klasifikasi: ReferensiKlasifikasi[];
        pengaturan: Record<string, string>;
      }>('/referensi');
      if (seq !== requestSeqRef.current) return;
      setSekolah(res.sekolah);
      setKlasifikasi(res.klasifikasi);
      setPengaturan(res.pengaturan);
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat referensi sistem.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, []);

  const loadIntegrity = useCallback(async (opts?: { silent?: boolean }) => {
    if (!adminAccess) return;
    const seq = ++integritySeqRef.current;
    if (!opts?.silent) {
      setCheckingIntegrity(true);
    }
    try {
      const report = await apiFetch<NonNullable<typeof integrityReport>>('/system/integrity');
      if (seq !== integritySeqRef.current) return;
      setIntegrityReport(report);
    } catch (err: any) {
      if (seq !== integritySeqRef.current) return;
      setError(err?.message || 'Gagal memeriksa integritas basis data.');
    } finally {
      if (seq === integritySeqRef.current && !opts?.silent) {
        setCheckingIntegrity(false);
      }
    }
  }, [adminAccess]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (activeTab === 'backup' && adminAccess && !integrityReport) {
      loadIntegrity();
    }
  }, [activeTab, adminAccess, integrityReport, loadIntegrity]);

  useRealtimeRefresh(['*'], (ev) => {
    if (activeTab === 'sekolah' || activeTab === 'klasifikasi') {
      loadData({ silent: true });
    } else if (activeTab === 'identitas' && (ev?.entity === 'pengaturan' || ev?.entity === 'system' || ev?.entity === '*')) {
      loadData({ silent: true });
    } else if (activeTab === 'backup' && adminAccess) {
      loadIntegrity({ silent: true });
    }
  });

  async function addSekolah(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiFetch('/referensi/sekolah', {
        method: 'POST',
        body: JSON.stringify(newSekolah),
      });
      setNewSekolah({
        npsn: '',
        nama_sekolah: '',
        jenjang: 'SMA',
        kabupaten_kota: 'Kota Kendari',
        kepala_sekolah: '',
        alamat: '',
      });
      setMsg('Referensi sekolah berhasil ditambahkan.');
      showToast({ tone: 'success', title: 'Sekolah Ditambahkan', message: 'Referensi sekolah baru berhasil disimpan.' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Gagal menambahkan sekolah.');
    }
  }

  async function handleConfirmDeleteSekolah() {
    if (!confirmDeleteSekolah || deletingSekolah) return;
    setDeletingSekolah(true);
    setError('');
    try {
      await apiFetch(`/referensi/sekolah/${confirmDeleteSekolah.id}`, { method: 'DELETE' });
      showToast({
        tone: 'success',
        title: 'Sekolah Dihapus',
        message: `${confirmDeleteSekolah.nama_sekolah} telah dihapus dari referensi.`,
      });
      setConfirmDeleteSekolah(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Gagal menghapus sekolah.');
      setConfirmDeleteSekolah(null);
    } finally {
      setDeletingSekolah(false);
    }
  }

  async function addKlasifikasi(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiFetch('/referensi/klasifikasi', {
        method: 'POST',
        body: JSON.stringify(newKlas),
      });
      setNewKlas({ kode: '', nama: '', deskripsi: '' });
      setMsg('Klasifikasi temuan baru berhasil ditambahkan.');
      showToast({ tone: 'success', title: 'Klasifikasi Ditambahkan' });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Gagal menambahkan klasifikasi temuan.');
    }
  }

  async function savePengaturan(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiFetch('/pengaturan', {
        method: 'PUT',
        body: JSON.stringify(pengaturan),
      });
      window.dispatchEvent(new CustomEvent('sigap:settings-updated'));
      setMsg('Pengaturan identitas instansi dan kop laporan berhasil disimpan.');
      showToast({ tone: 'success', title: 'Pengaturan Disimpan', message: 'Identitas instansi dan kop laporan diperbarui.' });
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan pengaturan.');
    }
  }

  async function handleChangePasscode(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    if (passcodeForm.new_password.length < 6) {
      setError('Kata sandi baru minimal 6 karakter.');
      return;
    }
    if (passcodeForm.new_password !== passcodeForm.confirm_password) {
      setError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setSavingPasscode(true);
    try {
      const res = await apiFetch<{ ok: boolean; token: string; hasEnvPasscode?: boolean }>(
        '/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            current_password: passcodeForm.current_password,
            new_password: passcodeForm.new_password,
          }),
        }
      );
      if (res?.token) {
        setAuthToken(res.token);
      }
      setPasscodeHasEnv(Boolean(res?.hasEnvPasscode));
      setPasscodeForm({ current_password: '', new_password: '', confirm_password: '' });
      setMsg(
        res?.hasEnvPasscode
          ? 'Kata sandi berhasil diperbarui. Server juga mendeteksi ADMIN_PASSCODE di environment server.'
          : 'Kata sandi akun berhasil diperbarui dan sesi Anda tetap aktif.'
      );
    } catch (err: any) {
      setError(err?.message || 'Gagal mengubah kata sandi akun.');
    } finally {
      setSavingPasscode(false);
    }
  }

  async function handleDownloadBackup() {
    setMsg('');
    setError('');
    try {
      const snapshot = await apiFetch('/system/backup');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SIGAP-TL-BOS_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg('Berkas backup JSON berhasil diunduh.');
    } catch (err: any) {
      setError(err?.message || 'Gagal mengunduh backup.');
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMsg('');
    setError('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiFetch('/system/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      window.dispatchEvent(new CustomEvent('sigap:settings-updated'));
      setMsg('Pemulihan basis data dari berkas backup berhasil diselesaikan.');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Gagal memulihkan database dari berkas JSON.');
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Pengaturan Sistem dan Referensi</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Master data satuan pendidikan SMA/SMK/SLB Sultra, klasifikasi temuan, identitas instansi, dan backup database.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('sekolah')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            activeTab === 'sekolah' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Referensi Sekolah ({sekolah.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('klasifikasi')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            activeTab === 'klasifikasi' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Klasifikasi Temuan ({klasifikasi.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sandi')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            activeTab === 'sandi' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Kata Sandi Akun
        </button>
        {adminAccess && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('identitas')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeTab === 'identitas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Identitas &amp; Kop Laporan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backup')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeTab === 'backup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Backup &amp; Pemulihan
            </button>
          </>
        )}
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* TAB 1: SEKOLAH */}
      {activeTab === 'sekolah' && (
        <div className="space-y-5">
          {canEditRef && (
            <form onSubmit={addSekolah} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
              <h2 className="font-bold text-slate-900">Tambah Satuan Pendidikan Referensi</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <input
                  type="text"
                  required
                  placeholder="NPSN"
                  value={newSekolah.npsn}
                  onChange={(e) => setNewSekolah((s) => ({ ...s, npsn: e.target.value }))}
                  className="px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Nama Sekolah"
                  value={newSekolah.nama_sekolah}
                  onChange={(e) => setNewSekolah((s) => ({ ...s, nama_sekolah: e.target.value }))}
                  className="lg:col-span-2 px-3 py-2 border border-slate-300 rounded-md"
                />
                <select
                  value={newSekolah.jenjang}
                  onChange={(e) => setNewSekolah((s) => ({ ...s, jenjang: e.target.value as any }))}
                  className="px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="SMA">SMA</option>
                  <option value="SMK">SMK</option>
                  <option value="SLB">SLB</option>
                </select>
                <select
                  value={newSekolah.kabupaten_kota}
                  onChange={(e) => setNewSekolah((s) => ({ ...s, kabupaten_kota: e.target.value }))}
                  className="px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {KABUPATEN_SULTRA.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4 font-semibold">NPSN</th>
                    <th className="py-2.5 px-4 font-semibold">Nama Sekolah</th>
                    <th className="py-2.5 px-4 font-semibold">Jenjang</th>
                    <th className="py-2.5 px-4 font-semibold">Kabupaten / Kota</th>
                    <th className="py-2.5 px-4 font-semibold">Kepala Sekolah</th>
                    {adminAccess && <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Memuat...
                      </td>
                    </tr>
                  ) : (
                    sekolah.map((sk) => (
                      <tr key={sk.id} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">{sk.npsn}</td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{sk.nama_sekolah}</td>
                        <td className="py-2.5 px-4">{sk.jenjang}</td>
                        <td className="py-2.5 px-4 text-slate-700">{sk.kabupaten_kota}</td>
                        <td className="py-2.5 px-4 text-slate-600">{sk.kepala_sekolah || '-'}</td>
                        {adminAccess && (
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSekolah(sk)}
                              title={`Hapus ${sk.nama_sekolah}`}
                              aria-label={`Hapus ${sk.nama_sekolah}`}
                              className="p-1 text-slate-500 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: KLASIFIKASI */}
      {activeTab === 'klasifikasi' && (
        <div className="space-y-5">
          {canEditRef && (
            <form onSubmit={addKlasifikasi} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
              <h2 className="font-bold text-slate-900">Kembangkan Klasifikasi Temuan Baru</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Kode (mis. PJK)"
                  value={newKlas.kode}
                  onChange={(e) => setNewKlas((s) => ({ ...s, kode: e.target.value }))}
                  className="px-3 py-2 border border-slate-300 rounded-md font-mono uppercase"
                />
                <input
                  type="text"
                  required
                  placeholder="Nama Klasifikasi Temuan"
                  value={newKlas.nama}
                  onChange={(e) => setNewKlas((s) => ({ ...s, nama: e.target.value }))}
                  className="px-3 py-2 border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  placeholder="Deskripsi singkat"
                  value={newKlas.deskripsi}
                  onChange={(e) => setNewKlas((s) => ({ ...s, deskripsi: e.target.value }))}
                  className="px-3 py-2 border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Klasifikasi</span>
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
            {klasifikasi.map((k) => (
              <div key={k.id} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <span className="font-mono font-bold text-[#0B1F3A] mr-2">[{k.kode}]</span>
                  <span className="font-semibold text-slate-900">{k.nama}</span>
                  <p className="text-slate-600 mt-0.5">{k.deskripsi}</p>
                </div>
                <span className="text-emerald-700 font-semibold shrink-0">Aktif</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: IDENTITAS INSTANSI */}
      {activeTab === 'identitas' && adminAccess && (
        <form onSubmit={savePengaturan} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs max-w-2xl">
          <h2 className="text-sm font-bold text-slate-900">Identitas Instansi & Pejabat Penandatangan Laporan</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nama Aplikasi</label>
              <input
                type="text"
                value={pengaturan.nama_aplikasi || ''}
                onChange={(e) => setPengaturan((p) => ({ ...p, nama_aplikasi: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Tahun Anggaran Aktif</label>
              <input
                type="text"
                value={pengaturan.tahun_anggaran_aktif || ''}
                onChange={(e) => setPengaturan((p) => ({ ...p, tahun_anggaran_aktif: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Nama Instansi</label>
            <input
              type="text"
              value={pengaturan.nama_instansi || ''}
              onChange={(e) => setPengaturan((p) => ({ ...p, nama_instansi: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Format Kop Laporan</label>
            <input
              type="text"
              value={pengaturan.format_kop_laporan || ''}
              onChange={(e) => setPengaturan((p) => ({ ...p, format_kop_laporan: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Alamat Instansi</label>
            <input
              type="text"
              value={pengaturan.alamat_instansi || ''}
              onChange={(e) => setPengaturan((p) => ({ ...p, alamat_instansi: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nama Inspektur Daerah</label>
              <input
                type="text"
                value={pengaturan.nama_inspektur || ''}
                onChange={(e) => setPengaturan((p) => ({ ...p, nama_inspektur: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">NIP Inspektur Daerah</label>
              <input
                type="text"
                value={pengaturan.nip_inspektur || ''}
                onChange={(e) => setPengaturan((p) => ({ ...p, nip_inspektur: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Simpan Pengaturan</span>
          </button>
        </form>
      )}

      {/* TAB 4: KATA SANDI AKUN */}
      {activeTab === 'sandi' && (
        <form onSubmit={handleChangePasscode} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs max-w-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
              <KeyRound className="w-4 h-4 text-[#0B1F3A]" />
              <span>Ubah Kata Sandi Akun</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPasscodes((prev) => !prev)}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
            >
              {showPasscodes ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPasscodes ? 'Sembunyikan' : 'Tampilkan'}</span>
            </button>
          </div>
          <p className="text-slate-600 leading-relaxed">
            Perbarui kata sandi untuk akun <strong className="font-mono text-slate-900">{user.username}</strong> ({user.nama_lengkap}). Sesi Anda tetap aktif setelah kata sandi diubah.
          </p>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Kata Sandi Saat Ini</label>
            <input
              type={showPasscodes ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={passcodeForm.current_password}
              onChange={(e) => setPasscodeForm((p) => ({ ...p, current_password: e.target.value }))}
              placeholder="Masukkan kata sandi saat ini"
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Kata Sandi Baru (Minimal 6 karakter)</label>
            <input
              type={showPasscodes ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="new-password"
              value={passcodeForm.new_password}
              onChange={(e) => setPasscodeForm((p) => ({ ...p, new_password: e.target.value }))}
              placeholder="Masukkan kata sandi baru"
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Ulangi Kata Sandi Baru</label>
            <input
              type={showPasscodes ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="new-password"
              value={passcodeForm.confirm_password}
              onChange={(e) => setPasscodeForm((p) => ({ ...p, confirm_password: e.target.value }))}
              placeholder="Ulangi kata sandi baru"
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-[#0B1F3A]"
            />
          </div>
          {passcodeHasEnv && (
            <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2.5 leading-relaxed">
              Server mendeteksi <code className="font-mono font-semibold">ADMIN_PASSCODE</code> pada konfigurasi lingkungan. Kosongkan atau perbarui nilainya di server bila tidak ingin kode darurat lama tetap berlaku.
            </p>
          )}
          <button
            type="submit"
            disabled={savingPasscode}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] hover:bg-[#13325c] text-white font-semibold rounded-md disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{savingPasscode ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}</span>
          </button>
        </form>
      )}

      {/* TAB 5: BACKUP & RESTORE */}
      {activeTab === 'backup' && adminAccess && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <Database className="w-4 h-4 text-[#0B1F3A]" />
                <span>Cadangkan Basis Data (Backup JSON)</span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                Mengunduh salinan lengkap seluruh data LHP, Temuan, Rekomendasi, Tindak Lanjut, Telaah, Judgement, TGR BOSP, dan Referensi dalam format JSON terstruktur.
              </p>
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Unduh Backup Database</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <Upload className="w-4 h-4 text-amber-700" />
                <span>Pulihkan Basis Data (Restore JSON)</span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                Memulihkan data operasional pengawasan dari berkas cadangan JSON SIGAP TL-BOS yang sah dengan verifikasi relasi otomatis. Kredensial pengguna dan Audit Trail tetap dipertahankan.
              </p>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 rounded-md font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Pilih Berkas Backup JSON</span>
                <input type="file" accept="application/json" onChange={handleRestoreFile} className="hidden" />
              </label>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>Pemeriksaan Integritas & Relasi Basis Data</span>
              </div>
              <button
                type="button"
                onClick={() => loadIntegrity()}
                disabled={checkingIntegrity}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 rounded-md font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingIntegrity ? 'animate-spin' : ''}`} />
                <span>{checkingIntegrity ? 'Memeriksa...' : 'Periksa Ulang'}</span>
              </button>
            </div>

            {integrityReport ? (
              <div className="space-y-4">
                {integrityReport.storage_mode === 'ephemeral-tmp' && (
                  <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                    <div className="text-xs leading-relaxed">
                      <strong>Peringatan Deployment Vercel:</strong> Basis data masih memakai penyimpanan sementara (<code className="font-mono">/tmp</code>). Atur <code className="font-mono font-semibold">TURSO_DATABASE_URL</code>, <code className="font-mono font-semibold">TURSO_AUTH_TOKEN</code>, dan <code className="font-mono font-semibold">SESSION_SECRET</code> di Environment Variables Vercel agar data permanen dan sinkron real-time.
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Integritas SQLite</div>
                    <div className={`font-bold mt-0.5 ${integrityReport.integrity_check === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>
                      {integrityReport.integrity_check === 'ok' ? 'Normal (OK)' : integrityReport.integrity_check}
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Pelanggaran Relasi</div>
                    <div className={`font-bold mt-0.5 ${integrityReport.foreign_key_violations === 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {integrityReport.foreign_key_violations}
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Duplikasi Terdeteksi</div>
                    <div className={`font-bold mt-0.5 ${integrityReport.duplicate_lhp + integrityReport.duplicate_setoran === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {integrityReport.duplicate_lhp + integrityReport.duplicate_setoran}
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Mode & Revisi Sinkron</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {integrityReport.journal_mode.toUpperCase()} · #{integrityReport.data_revision}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-[11px]">
                  {[
                    ['LHP', integrityReport.counts.lhp],
                    ['Temuan', integrityReport.counts.temuan],
                    ['Rekomendasi', integrityReport.counts.rekomendasi],
                    ['Tindak Lanjut', integrityReport.counts.tindak_lanjut],
                    ['Telaah', integrityReport.counts.telaah_verifikasi],
                    ['TGR BOSP', integrityReport.counts.tgr_bosp],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="flex items-center justify-between px-3 py-2 rounded border border-slate-200 bg-white">
                      <span className="text-slate-600">{label}</span>
                      <span className="font-bold text-slate-900">{val ?? 0}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-slate-500">Memuat ringkasan integritas basis data...</p>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteSekolah)}
        title="Hapus Referensi Sekolah"
        message={`Apakah Anda yakin ingin menghapus "${confirmDeleteSekolah?.nama_sekolah ?? ''}" (NPSN ${confirmDeleteSekolah?.npsn ?? ''}) dari master referensi sekolah?`}
        confirmLabel="Ya, Hapus Sekolah"
        busy={deletingSekolah}
        onConfirm={handleConfirmDeleteSekolah}
        onCancel={() => setConfirmDeleteSekolah(null)}
      />
    </div>
  );
}
