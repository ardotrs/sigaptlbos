import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Edit3, Eye, EyeOff, History, Loader2, Plus, Shield, Trash2, X } from 'lucide-react';
import { apiFetch, formatDateId, isAdmin } from '../lib/api';
import { useRealtimeRefresh } from '../lib/realtime';
import type { AuditTrailRecord, AuthUser, UserRole } from '../types';
import { useToast } from './ToastProvider';

interface PenggunaAuditModuleProps {
  user: AuthUser;
}

const ROLES: UserRole[] = [
  'Administrator',
  'Pengelola Evaluasi dan Pelaporan',
  'Tim Pemeriksa/Verifikator',
  'Pimpinan/Reviewer',
  'Pengguna Pembaca',
];

export function PenggunaAuditModule({ user }: PenggunaAuditModuleProps) {
  const adminAccess = isAdmin(user);
  const [activeTab, setActiveTab] = useState<'users' | 'audit'>(adminAccess ? 'users' : 'audit');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [audits, setAudits] = useState<AuditTrailRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showUserForm, setShowUserForm] = useState(false);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [userForm, setUserForm] = useState({
    username: '',
    nama_lengkap: '',
    nip: '',
    jabatan: '',
    email: '',
    role: 'Pengelola Evaluasi dan Pelaporan' as UserRole,
    password: '',
    is_active: true,
  });
  const canClearAudit = user.role === 'Administrator' || user.role === 'Pengelola Evaluasi dan Pelaporan';
  const [saving, setSaving] = useState(false);
  const [showUserPassword, setShowUserPassword] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
  const [clearingAudit, setClearingAudit] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmClearAudit && !clearingAudit) setConfirmClearAudit(false);
      else if (showUserForm && !saving) setShowUserForm(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmClearAudit, clearingAudit, showUserForm, saving]);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const promises: Promise<any>[] = [apiFetch<{ data: AuditTrailRecord[] }>('/audit-trail?limit=150')];
      if (adminAccess) {
        promises.unshift(apiFetch<{ data: AuthUser[] }>('/users'));
      }
      const results = await Promise.all(promises);
      if (seq !== requestSeqRef.current) return;
      if (adminAccess) {
        setUsers(results[0].data);
        setAudits(results[1].data);
      } else {
        setAudits(results[0].data);
      }
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat data pengguna dan audit trail.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [adminAccess]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(['*'], () => {
    if (!showUserForm && !confirmClearAudit) {
      loadData({ silent: true });
    }
  });

  function openAddUser() {
    setEditingUser(null);
    setFormErr('');
    setShowUserPassword(false);
    setUserForm({
      username: '',
      nama_lengkap: '',
      nip: '',
      jabatan: '',
      email: '',
      role: 'Tim Pemeriksa/Verifikator',
      password: '',
      is_active: true,
    });
    setShowUserForm(true);
  }

  function openEditUser(u: AuthUser) {
    setEditingUser(u);
    setFormErr('');
    setShowUserPassword(false);
    setUserForm({
      username: u.username,
      nama_lengkap: u.nama_lengkap,
      nip: u.nip,
      jabatan: u.jabatan,
      email: u.email,
      role: u.role,
      password: '',
      is_active: Boolean(u.is_active),
    });
    setShowUserForm(true);
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormErr('');
    try {
      if (editingUser) {
        await apiFetch(`/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify(userForm),
        });
      } else {
        await apiFetch('/users', {
          method: 'POST',
          body: JSON.stringify(userForm),
        });
      }
      const wasEdit = Boolean(editingUser);
      setShowUserForm(false);
      showToast({
        tone: 'success',
        title: wasEdit ? 'Akun Pengguna Diperbarui' : 'Akun Pengguna Ditambahkan',
        message: `${userForm.nama_lengkap} (${userForm.role}) berhasil disimpan.`,
      });
      await loadData();
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menyimpan data pengguna.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearAuditTrail() {
    if (clearingAudit) return;
    setClearingAudit(true);
    setError('');
    try {
      const res = await apiFetch<{ ok: boolean; deleted: number }>('/audit-trail', {
        method: 'DELETE',
      });
      setConfirmClearAudit(false);
      await loadData();
      setToastMsg(`Seluruh riwayat aktivitas (${res.deleted ?? 0} catatan) berhasil dihapus.`);
      window.setTimeout(() => setToastMsg(null), 3600);
    } catch (err: any) {
      setError(err?.message || 'Gagal menghapus audit trail aktivitas.');
      setConfirmClearAudit(false);
    } finally {
      setClearingAudit(false);
    }
  }

  return (
    <div className="space-y-5">
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-5 right-5 z-[60] max-w-sm bg-white/95 backdrop-blur-md border border-emerald-200 shadow-xl shadow-slate-900/10 rounded-xl p-3.5 pr-9 flex items-start gap-3"
        >
          <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-bold text-slate-900">Audit Trail Dibersihkan</p>
            <p className="text-[11px] text-slate-600 mt-0.5">{toastMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            aria-label="Tutup notifikasi"
            className="absolute top-2.5 right-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Manajemen Pengguna & Audit Trail</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Pengelolaan hak akses berbasis peran (RBAC) dan pencatatan jejak aktivitas sistem yang tidak dapat diubah.
          </p>
        </div>
        {adminAccess && activeTab === 'users' && (
          <button
            type="button"
            onClick={openAddUser}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Akun Pengguna</span>
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {adminAccess && (
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'users' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Daftar Pengguna ({users.length})</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Audit Trail Aktivitas ({audits.length})</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {activeTab === 'users' && adminAccess ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 font-semibold">Nama Lengkap & NIP</th>
                  <th className="py-3 px-4 font-semibold">Username / Email</th>
                  <th className="py-3 px-4 font-semibold">Peran (RBAC)</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Memuat pengguna...
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.nama_lengkap}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {u.nip || '-'} · {u.jabatan || '-'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-medium text-slate-900">{u.username}</div>
                        <div className="text-[11px] text-slate-500">{u.email || '-'}</div>
                      </td>
                      <td className="py-3 px-4 font-medium text-[#0B1F3A]">{u.role}</td>
                      <td className="py-3 px-4">
                        <span className={u.is_active ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                          {u.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Kelola</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-slate-600">
              Catatan audit trail mencatat seluruh pembuatan, perubahan, penghapusan, verifikasi bukti, serta penetapan
              judgement pada sistem.
            </p>
            {canClearAudit && (
              <button
                type="button"
                disabled={audits.length === 0 || loading}
                onClick={() => setConfirmClearAudit(true)}
                title="Hapus semua trail aktivitas"
                aria-label="Hapus semua trail aktivitas"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 hover:border-red-300 disabled:opacity-45 disabled:hover:bg-white cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Semua Trail</span>
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Waktu</th>
                  <th className="py-2.5 px-4 font-semibold">Pengguna & Peran</th>
                  <th className="py-2.5 px-4 font-semibold">Aksi / Entitas</th>
                  <th className="py-2.5 px-4 font-semibold">Ringkasan Aktivitas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      Memuat catatan audit trail...
                    </td>
                  </tr>
                ) : audits.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      Belum ada catatan audit trail aktivitas.
                    </td>
                  </tr>
                ) : (
                  audits.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateId(a.created_at)} {a.created_at.slice(11, 19)}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{a.nama_lengkap}</div>
                        <div className="text-[11px] text-slate-500">
                          {a.username} · {a.role}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        <span className="font-semibold text-[#0B1F3A]">{a.aksi}</span>
                        <div className="text-[11px] text-slate-500">
                          {a.entitas} #{a.entitas_id}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-800">{a.ringkasan}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Add/Edit User */}
      {showUserForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingUser ? `Kelola Akun (${editingUser.username})` : 'Tambah Akun Pengguna Baru'}
              </h3>
              <button type="button" onClick={() => setShowUserForm(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingUser)}
                    value={userForm.username}
                    onChange={(e) => setUserForm((s) => ({ ...s, username: e.target.value }))}
                    placeholder="contoh: budi.santoso"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Peran Hak Akses *</label>
                  <select
                    value={userForm.role}
                    onChange={(e) => setUserForm((s) => ({ ...s, role: e.target.value as UserRole }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Lengkap & Gelar *</label>
                <input
                  type="text"
                  required
                  value={userForm.nama_lengkap}
                  onChange={(e) => setUserForm((s) => ({ ...s, nama_lengkap: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">NIP</label>
                  <input
                    type="text"
                    value={userForm.nip}
                    onChange={(e) => setUserForm((s) => ({ ...s, nip: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Jabatan</label>
                  <input
                    type="text"
                    value={userForm.jabatan}
                    onChange={(e) => setUserForm((s) => ({ ...s, jabatan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Kedinasan</label>
                <input
                  type="email"
                  value={userForm.email}
                  onChange={(e) => setUserForm((s) => ({ ...s, email: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {editingUser ? 'Kata Sandi Baru (Kosongkan jika tidak diubah)' : 'Kata Sandi (Minimal 6 karakter) *'}
                </label>
                <div className="relative">
                  <input
                    type={showUserPassword ? 'text' : 'password'}
                    required={!editingUser}
                    minLength={editingUser ? undefined : 6}
                    value={userForm.password}
                    onChange={(e) => setUserForm((s) => ({ ...s, password: e.target.value }))}
                    placeholder={editingUser ? 'Minimal 6 karakter jika ingin diganti' : 'Minimal 6 karakter'}
                    className="w-full pl-3 pr-10 py-2 border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUserPassword((prev) => !prev)}
                    aria-label={showUserPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {editingUser && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userForm.is_active}
                    onChange={(e) => setUserForm((s) => ({ ...s, is_active: e.target.checked }))}
                  />
                  <span className="font-medium text-slate-800">Akun Aktif</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowUserForm(false)} className="px-4 py-2 border border-slate-300 rounded-md cursor-pointer">
                  Batal
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer">
                  {saving ? 'Menyimpan...' : 'Simpan Pengguna'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Konfirmasi Hapus Semua Audit Trail */}
      {confirmClearAudit && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !clearingAudit) {
              setConfirmClearAudit(false);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold text-slate-900">Hapus Semua Trail Aktivitas?</h3>
                <p className="text-slate-600 mt-1 leading-relaxed">
                  Seluruh catatan pada daftar <strong>Audit Trail Aktivitas</strong> ({audits.length} entri yang
                  ditampilkan dan riwayat sebelumnya) akan dihapus secara permanen untuk membersihkan log yang sudah
                  menumpuk.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={clearingAudit}
                onClick={() => setConfirmClearAudit(false)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-medium hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={clearingAudit}
                onClick={handleClearAuditTrail}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-700 text-white font-semibold rounded-lg hover:bg-red-800 disabled:opacity-60 cursor-pointer transition-colors"
              >
                {clearingAudit ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ya, Hapus Semua</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
