import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  KABUPATEN_SULTRA,
  apiFetch,
  canSubmitTindakLanjut,
  canVerifyAndJudge,
  formatDateId,
  formatRupiah,
  getSafeExternalUrl,
} from '../lib/api';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useRealtimeRefresh } from '../lib/realtime';
import type { AuthUser, ReferensiSekolah, TgrBospRecord, TgrStatus } from '../types';
import { EvidenceStatusBadge, TgrStatusBadge } from './StatusIndicator';
import { RupiahInput } from './RupiahInput';
import { useToast } from './ToastProvider';

interface TgrBospModuleProps {
  user: AuthUser;
}

export function TgrBospModule({ user }: TgrBospModuleProps) {
  const [rows, setRows] = useState<TgrBospRecord[]>([]);
  const [sekolahList, setSekolahList] = useState<ReferensiSekolah[]>([]);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterKab, setFilterKab] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedTgr, setSelectedTgr] = useState<TgrBospRecord | null>(null);
  const [showTgrModal, setShowTgrModal] = useState(false);
  const [editingTgr, setEditingTgr] = useState<TgrBospRecord | null>(null);
  const [tgrForm, setTgrForm] = useState({
    nama_sekolah: '',
    uraian_temuan: '',
    tahun: String(new Date().getFullYear()),
    nilai_harus_dikembalikan: 0,
    nomor_lhp: '',
    tanggal_lhp: new Date().toISOString().slice(0, 10),
    link_evidence: '',
    kabupaten_kota: '',
  });

  const [setoranForm, setSetoranForm] = useState<{
    status_tgr: TgrStatus;
    tanggal_penyetoran: string;
    nomor_bukti_setor: string;
    jumlah_setor: number;
    link_bukti_setor: string;
    catatan: string;
  }>({
    status_tgr: 'Sebagian',
    tanggal_penyetoran: new Date().toISOString().slice(0, 10),
    nomor_bukti_setor: '',
    jumlah_setor: 0,
    link_bukti_setor: '',
    catatan: '',
  });
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [deleteConfirmTgr, setDeleteConfirmTgr] = useState<TgrBospRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [setoranModalVisible, setSetoranModalVisible] = useState(false);
  const [setoranSaveState, setSetoranSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [toastNotice, setToastNotice] = useState<{ title: string; detail: string; status: TgrStatus } | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const timersRef = useRef<number[]>([]);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearScheduledTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearScheduledTimers();
  }, [clearScheduledTimers]);

  const debouncedSearch = useDebouncedValue(search, 250);
  const canRecord = canSubmitTindakLanjut(user.role);
  const canVerify = canVerifyAndJudge(user.role);
  const requestSeqRef = useRef(0);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteConfirmTgr && !deleting) setDeleteConfirmTgr(null);
      else if (showTgrModal && !saving) setShowTgrModal(false);
      else if (selectedTgr && setoranSaveState === 'idle') closeSetoranModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteConfirmTgr, deleting, showTgrModal, saving, selectedTgr, setoranSaveState]);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const qs = new URLSearchParams({
        search: debouncedSearch,
        status: filterStatus,
        kabupaten_kota: filterKab,
      });
      const [tgrRes, refRes] = await Promise.all([
        apiFetch<{ data: TgrBospRecord[] }>(`/tgr?${qs.toString()}`),
        apiFetch<{ sekolah: ReferensiSekolah[] }>('/referensi'),
      ]);
      if (seq !== requestSeqRef.current) return;
      setRows(tgrRes.data);
      setSekolahList(refRes.sekolah ?? []);
      setSelectedTgr((prev) => {
        if (!prev) return null;
        const found = tgrRes.data.find((x) => x.id === prev.id);
        return found ?? prev;
      });
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat data monitoring TGR BOSP.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, filterStatus, filterKab]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !showTgrModal && !deleteConfirmTgr) {
        loadData({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadData, showTgrModal, deleteConfirmTgr]);

  useRealtimeRefresh(
    ['lhp', 'temuan', 'rekomendasi', 'temuan_rekomendasi', 'tgr_bosp', 'tgr_setoran', 'referensi'],
    () => {
      if (!showTgrModal && !deleteConfirmTgr) {
        loadData({ silent: true });
      }
    }
  );

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, filterStatus, filterKab]);

  function openCreateTgrModal() {
    setFormErr('');
    setEditingTgr(null);
    setTgrForm({
      nama_sekolah: '',
      uraian_temuan: '',
      tahun: String(new Date().getFullYear()),
      nilai_harus_dikembalikan: 0,
      nomor_lhp: '',
      tanggal_lhp: new Date().toISOString().slice(0, 10),
      link_evidence: '',
      kabupaten_kota: '',
    });
    setShowTgrModal(true);
  }

  function openEditTgrModal(item: TgrBospRecord) {
    setFormErr('');
    setEditingTgr(item);
    setTgrForm({
      nama_sekolah: item.nama_sekolah || item.objek_pengawasan || '',
      uraian_temuan: item.uraian_temuan || '',
      tahun: String(item.tahun_pengawasan || item.tahun || new Date().getFullYear()),
      nilai_harus_dikembalikan: item.nilai_harus_dikembalikan || 0,
      nomor_lhp: item.nomor_lhp || '',
      tanggal_lhp: item.tanggal_lhp || new Date().toISOString().slice(0, 10),
      link_evidence: item.link_evidence || '',
      kabupaten_kota: item.kabupaten_kota || '',
    });
    setShowTgrModal(true);
  }

  async function handleSaveTgr(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormErr('');
    try {
      const matchedSchool = sekolahList.find(
        (s) => s.nama_sekolah.trim().toLowerCase() === tgrForm.nama_sekolah.trim().toLowerCase()
      );
      const payload = {
        nama_sekolah: tgrForm.nama_sekolah.trim(),
        uraian_temuan: tgrForm.uraian_temuan.trim(),
        tahun: Number(tgrForm.tahun),
        nilai_harus_dikembalikan: tgrForm.nilai_harus_dikembalikan,
        nomor_lhp: tgrForm.nomor_lhp.trim(),
        tanggal_lhp: tgrForm.tanggal_lhp,
        link_evidence: tgrForm.link_evidence.trim(),
        kabupaten_kota: matchedSchool?.kabupaten_kota || tgrForm.kabupaten_kota || '',
      };

      if (editingTgr) {
        await apiFetch(`/tgr/${editingTgr.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/tgr', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      const wasEdit = Boolean(editingTgr);
      setShowTgrModal(false);
      setEditingTgr(null);
      showToast({
        tone: 'success',
        title: wasEdit ? 'Data TGR BOSP Diperbarui' : 'Data TGR BOSP Ditambahkan',
        message: `${payload.nama_sekolah} · LHP ${payload.nomor_lhp}`,
      });
      await loadData();
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menyimpan data TGR.');
    } finally {
      setSaving(false);
    }
  }

  function openSetoranModal(item: TgrBospRecord) {
    clearScheduledTimers();
    setFormErr('');
    setSetoranSaveState('idle');
    setSelectedTgr(item);
    setSetoranModalVisible(false);
    setSetoranForm({
      status_tgr: item.status_pengembalian === 'Lunas' ? 'Lunas' : 'Sebagian',
      tanggal_penyetoran: new Date().toISOString().slice(0, 10),
      nomor_bukti_setor: '',
      jumlah_setor: 0,
      link_bukti_setor: '',
      catatan: '',
    });
    window.requestAnimationFrame(() => {
      setSetoranModalVisible(true);
    });
  }

  function closeSetoranModal() {
    setSetoranModalVisible(false);
    scheduleTimer(() => {
      setSelectedTgr(null);
      setSetoranSaveState('idle');
      setFormErr('');
    }, 280);
  }

  function showSuccessToast(title: string, detail: string, status: TgrStatus) {
    setToastNotice({ title, detail, status });
    setToastVisible(false);
    window.requestAnimationFrame(() => {
      setToastVisible(true);
    });
    scheduleTimer(() => {
      setToastVisible(false);
      scheduleTimer(() => setToastNotice(null), 300);
    }, 3800);
  }

  function handleSetoranStatusChange(nextStatus: TgrStatus) {
    if (!selectedTgr) return;
    setFormErr('');
    setSetoranForm((prev) => {
      if (nextStatus === 'Lunas') {
        return {
          ...prev,
          status_tgr: 'Lunas',
          jumlah_setor: selectedTgr.sisa_kerugian > 0 ? selectedTgr.sisa_kerugian : 0,
        };
      }
      if (nextStatus === 'Belum Dibayar') {
        return {
          ...prev,
          status_tgr: 'Belum Dibayar',
          jumlah_setor: 0,
        };
      }
      // Sebagian/Cicil
      const shouldResetFull = prev.status_tgr === 'Lunas' && prev.jumlah_setor === selectedTgr.sisa_kerugian;
      return {
        ...prev,
        status_tgr: 'Sebagian',
        jumlah_setor: shouldResetFull ? 0 : prev.jumlah_setor,
      };
    });
  }

  async function handleAddSetoran(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTgr || setoranSaveState !== 'idle') return;
    const targetSchool = selectedTgr.nama_sekolah || selectedTgr.objek_pengawasan || 'Sekolah';
    const submittedStatus = setoranForm.status_tgr;
    const submittedAmount =
      submittedStatus === 'Belum Dibayar' ? 0 : Math.max(0, Number(setoranForm.jumlah_setor) || 0);
    const predictedSisa =
      submittedStatus === 'Lunas'
        ? 0
        : submittedStatus === 'Belum Dibayar'
        ? selectedTgr.sisa_kerugian
        : Math.max(0, selectedTgr.sisa_kerugian - submittedAmount);
    const effectiveStatus: TgrStatus =
      submittedStatus === 'Lunas'
        ? 'Lunas'
        : submittedStatus === 'Belum Dibayar'
        ? 'Belum Dibayar'
        : predictedSisa === 0 && selectedTgr.nilai_harus_dikembalikan > 0
        ? 'Lunas'
        : 'Sebagian';

    setSaving(true);
    setSetoranSaveState('saving');
    setFormErr('');
    try {
      await apiFetch(`/tgr/${selectedTgr.id}/setoran`, {
        method: 'POST',
        body: JSON.stringify(setoranForm),
      });
      await loadData();
      setSetoranSaveState('saved');
      setSetoranForm({
        status_tgr: effectiveStatus,
        tanggal_penyetoran: new Date().toISOString().slice(0, 10),
        nomor_bukti_setor: '',
        jumlah_setor: 0,
        link_bukti_setor: '',
        catatan: '',
      });
      scheduleTimer(() => {
        closeSetoranModal();
        const detailText =
          submittedStatus === 'Belum Dibayar'
            ? `${targetSchool} · Status Belum Dibayar · Sisa ${formatRupiah(predictedSisa)}`
            : `${targetSchool} · Setoran ${formatRupiah(submittedAmount)} · Sisa ${formatRupiah(predictedSisa)}`;
        showSuccessToast('Setoran TGR Berhasil Dicatat', detailText, effectiveStatus);
      }, 650);
    } catch (err: any) {
      setSetoranSaveState('idle');
      setFormErr(err?.message || 'Gagal mencatat setoran.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifySetoran(setoranId: number, status: 'Terverifikasi' | 'Ditolak') {
    setSaving(true);
    try {
      await apiFetch(`/tgr/setoran/${setoranId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ status_verifikasi: status }),
      });
      showToast({
        tone: 'success',
        title: 'Verifikasi Setoran Disimpan',
        message: `Status bukti setor diperbarui menjadi ${status}.`,
      });
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Gagal memverifikasi bukti setor.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTgr() {
    if (!deleteConfirmTgr || deleting) return;
    const target = deleteConfirmTgr;
    const schoolLabel = target.nama_sekolah || target.objek_pengawasan || `#${target.id}`;
    setDeleting(true);
    setError('');
    try {
      await apiFetch(`/tgr/${target.id}`, {
        method: 'DELETE',
      });
      setDeleteConfirmTgr(null);
      if (selectedTgr?.id === target.id) {
        setSelectedTgr(null);
      }
      await loadData();
      showSuccessToast(
        'Data TGR BOSP Dihapus',
        `${schoolLabel}${target.nomor_lhp ? ` · LHP ${target.nomor_lhp}` : ''}`,
        target.status_pengembalian
      );
    } catch (err: any) {
      setError(err?.message || 'Gagal menghapus data TGR BOSP.');
      setDeleteConfirmTgr(null);
    } finally {
      setDeleting(false);
    }
  }

  const totalKewajiban = rows.reduce((s, r) => s + r.nilai_harus_dikembalikan, 0);
  const totalTerverifikasi = rows.reduce((s, r) => s + r.total_setoran_terverifikasi, 0);
  const totalMenunggu = rows.reduce((s, r) => s + r.total_setoran_menunggu, 0);
  const totalSisa = rows.reduce((s, r) => s + r.sisa_kerugian, 0);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-5">
      {/* Modern Floating Toast Notification */}
      {toastNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-5 right-5 z-[60] max-w-sm w-full sm:w-auto bg-white/95 backdrop-blur-md border border-emerald-200 shadow-xl shadow-slate-900/10 rounded-xl p-3.5 pr-9 flex items-start gap-3 transition-all duration-300 ease-out ${
            toastVisible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 -translate-y-2 scale-95'
          }`}
        >
          <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900">{toastNotice.title}</p>
            <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{toastNotice.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setToastVisible(false);
              scheduleTimer(() => setToastNotice(null), 250);
            }}
            aria-label="Tutup notifikasi"
            className="absolute top-2.5 right-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Monitoring TGR BOSP</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Pemantauan nilai kerugian daerah, pencatatan bukti setor, dan verifikasi pengembalian TGR Dana BOSP.
          </p>
        </div>
        {canRecord && (
          <button
            type="button"
            onClick={openCreateTgrModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Registrasi TGR BOSP</span>
          </button>
        )}
      </div>

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Total Kewajiban TGR</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(totalKewajiban)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Setoran Terverifikasi (Sah)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatRupiah(totalTerverifikasi)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Setoran Menunggu Verifikasi</p>
          <p className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {formatRupiah(totalMenunggu)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Belum mengurangi sisa kerugian</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Sisa Kerugian Belum Dipulihkan</p>
          <p className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {formatRupiah(totalSisa)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama sekolah, uraian temuan, tahun, atau nomor LHP..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <select
            value={filterKab}
            onChange={(e) => setFilterKab(e.target.value)}
            aria-label="Filter Kabupaten/Kota"
            className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">Semua Kabupaten / Kota</option>
            {KABUPATEN_SULTRA.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter Status Pengembalian"
            className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">Semua Status Pengembalian</option>
            <option value="Lunas">Lunas</option>
            <option value="Sebagian">Sebagian/Cicil</option>
            <option value="Belum Dibayar">Belum Dibayar</option>
          </select>

          {(search || filterKab || filterStatus) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilterKab('');
                setFilterStatus('');
              }}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Reset Pencarian
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Ledger Table */}
      <div className="bg-white border border-slate-200/90 rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[65vh]">
          <table className="w-full text-left border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="text-white">
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Nama Sekolah
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Uraian Temuan
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-center border-b border-r border-white/15">
                  Tahun
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Nomor &amp; Tanggal LHP
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Link Evidence
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-r border-white/15">
                  Nilai yang Harus Dikembalikan (Rp)
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-r border-white/15">
                  Setoran Terverifikasi
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-r border-white/15">
                  Sisa Kerugian
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Status
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                  Aksi &amp; Info
                </th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    Memuat data TGR BOSP...
                  </td>
                </tr>
              ) : pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    Tidak ada data TGR BOSP yang sesuai.
                  </td>
                </tr>
              ) : (
                pagedRows.map((item) => {
                  const mainEvidenceUrl = getSafeExternalUrl(item.link_evidence);
                  const setoranEvidenceLinks = item.setoran
                    .map((s) => ({
                      id: s.id,
                      label: s.nomor_bukti_setor || 'Bukti Setor',
                      url: getSafeExternalUrl(s.link_bukti_setor),
                    }))
                    .filter((x): x is { id: number; label: string; url: string } => Boolean(x.url));

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 min-w-[170px] border-b border-r border-slate-200/70">
                        <div className="font-semibold text-slate-900">
                          {item.nama_sekolah || item.objek_pengawasan || '-'}
                        </div>
                        {item.kabupaten_kota && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{item.kabupaten_kota}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-xs min-w-[230px] border-b border-r border-slate-200/70">
                        {item.nomor_temuan && (
                          <div className="font-mono font-bold text-[#0B1F3A] text-[11px] mb-0.5">
                            {item.nomor_temuan}
                          </div>
                        )}
                        <p className="text-slate-800 leading-relaxed">{item.uraian_temuan || '-'}</p>
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap border-b border-r border-slate-200/70">
                        {item.tahun_pengawasan || item.tahun || '-'}
                      </td>
                      <td className="py-3 px-4 min-w-[180px] border-b border-r border-slate-200/70">
                        <div className="font-mono tabular-nums font-semibold text-[#0B1F3A]">
                          {item.nomor_lhp || '-'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {item.tanggal_lhp ? `Tgl: ${formatDateId(item.tanggal_lhp)}` : '-'}
                        </div>
                      </td>
                      <td className="py-3 px-4 min-w-[155px] border-b border-r border-slate-200/70">
                        {!mainEvidenceUrl && setoranEvidenceLinks.length === 0 ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {mainEvidenceUrl && (
                              <a
                                href={mainEvidenceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-blue-800 hover:underline font-medium"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span>Dokumen Evidence</span>
                              </a>
                            )}
                            {setoranEvidenceLinks.map((ev) => (
                              <a
                                key={ev.id}
                                href={ev.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-blue-800 hover:underline font-medium"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[140px]">{ev.label}</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap border-b border-r border-slate-200/70">
                        {formatRupiah(item.nilai_harus_dikembalikan)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap border-b border-r border-slate-200/70">
                        <div className="font-semibold text-emerald-700">
                          {formatRupiah(item.total_setoran_terverifikasi)}
                        </div>
                        {item.total_setoran_menunggu > 0 && (
                          <div className="text-[11px] text-amber-700">
                            +{formatRupiah(item.total_setoran_menunggu)} menunggu
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-red-700 whitespace-nowrap border-b border-r border-slate-200/70">
                        {formatRupiah(item.sisa_kerugian)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap border-b border-r border-slate-200/70">
                        <TgrStatusBadge status={item.status_pengembalian} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap border-b border-slate-200/70">
                        <div className="inline-flex items-center gap-1.5">
                          {canRecord && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditTgrModal(item)}
                                title="Edit Data TGR BOSP"
                                aria-label={`Edit data TGR ${item.nama_sekolah || item.objek_pengawasan}`}
                                className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer transition-colors"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteConfirmTgr(item)}
                                title="Hapus Data TGR BOSP"
                                aria-label={`Hapus data TGR ${item.nama_sekolah || item.objek_pengawasan}`}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => openSetoranModal(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            <span>Setoran ({item.setoran.length})</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span>Show</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Jumlah entri TGR per halaman"
                className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-900 font-medium focus:outline-none focus:border-[#0B1F3A]"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
              <span>entries</span>
            </div>
            <span>
              Menampilkan {pagedRows.length} dari {rows.length} Data TGR
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 border border-slate-300 rounded bg-white disabled:opacity-40 cursor-pointer"
            >
              Sebelumnya
            </button>
            <span className="font-mono">
              Hal {safePage}/{totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 border border-slate-300 rounded bg-white disabled:opacity-40 cursor-pointer"
            >
              Berikutnya
            </button>
          </div>
        </div>
      </div>

      {/* Modal Setoran & Verifikasi TGR */}
      {selectedTgr &&
        (() => {
          const inputJumlah =
            setoranForm.status_tgr === 'Belum Dibayar' ? 0 : Math.max(0, Number(setoranForm.jumlah_setor) || 0);
          const previewTerbayar =
            setoranForm.status_tgr === 'Belum Dibayar'
              ? selectedTgr.total_setoran_terverifikasi
              : selectedTgr.total_setoran_terverifikasi + inputJumlah;
          const previewSisa =
            setoranForm.status_tgr === 'Lunas'
              ? 0
              : setoranForm.status_tgr === 'Belum Dibayar'
              ? selectedTgr.sisa_kerugian
              : Math.max(0, selectedTgr.sisa_kerugian - inputJumlah);
          const previewStatus: TgrStatus =
            setoranForm.status_tgr === 'Lunas'
              ? 'Lunas'
              : setoranForm.status_tgr === 'Belum Dibayar'
              ? 'Belum Dibayar'
              : previewSisa === 0 && selectedTgr.nilai_harus_dikembalikan > 0
              ? 'Lunas'
              : previewTerbayar > 0
              ? 'Sebagian'
              : 'Belum Dibayar';
          const isUnpaidMode = setoranForm.status_tgr === 'Belum Dibayar';
          const needBuktiInput =
            setoranForm.status_tgr === 'Sebagian' ||
            (setoranForm.status_tgr === 'Lunas' && selectedTgr.sisa_kerugian > 0);

          return (
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget && setoranSaveState === 'idle') {
                  closeSetoranModal();
                }
              }}
              className={`fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[2px] transition-opacity duration-300 ease-out ${
                setoranModalVisible ? 'bg-slate-900/50 opacity-100' : 'bg-slate-900/0 opacity-0'
              }`}
            >
              <div
                className={`bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto transition-all duration-300 ease-out ${
                  setoranModalVisible
                    ? 'opacity-100 scale-100 translate-y-0'
                    : 'opacity-0 scale-95 translate-y-3'
                }`}
              >
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Transaksi Penyetoran TGR BOSP — {selectedTgr.nama_sekolah || selectedTgr.objek_pengawasan}
                    </h3>
                    <p className="text-xs text-slate-500 font-mono">
                      {selectedTgr.nomor_lhp || '-'}
                      {selectedTgr.tanggal_lhp ? ` (${formatDateId(selectedTgr.tanggal_lhp)})` : ''}
                      {selectedTgr.nomor_rekomendasi ? ` · Rekomendasi ${selectedTgr.nomor_rekomendasi}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={setoranSaveState !== 'idle'}
                    onClick={closeSetoranModal}
                    className="text-slate-400 hover:text-slate-700 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-6 space-y-5 text-xs">
                  {/* Real-time Financial Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-md">
                    <div>
                      <p className="text-slate-500">Kewajiban Pengembalian</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatRupiah(selectedTgr.nilai_harus_dikembalikan)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Total Setoran</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                        {formatRupiah(previewTerbayar)}
                      </p>
                      {inputJumlah > 0 && (
                        <p className="text-[11px] font-mono text-emerald-600 mt-0.5">
                          +{formatRupiah(inputJumlah)} setor baru
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-slate-500">Sisa Saldo Kerugian</p>
                      <p
                        className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                          previewSisa === 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {formatRupiah(previewSisa)}
                      </p>
                      {setoranForm.status_tgr === 'Lunas' && (
                        <p className="text-[11px] text-emerald-700 mt-0.5">Otomatis lunas (Rp0)</p>
                      )}
                      {setoranForm.status_tgr === 'Sebagian' && inputJumlah > 0 && (
                        <p className="text-[11px] font-mono text-amber-700 mt-0.5">
                          Berkurang {formatRupiah(Math.min(selectedTgr.sisa_kerugian, inputJumlah))}
                        </p>
                      )}
                      {setoranForm.status_tgr === 'Belum Dibayar' && (
                        <p className="text-[11px] text-slate-500 mt-0.5">Sisa saldo tetap</p>
                      )}
                    </div>
                    <div>
                      <p className="text-slate-500">Status TGR</p>
                      <div className="mt-1">
                        <TgrStatusBadge status={previewStatus} />
                      </div>
                    </div>
                  </div>

                  {/* Structured Deposit History */}
                  <div className="space-y-2">
                    <h4 className="font-semibold text-slate-900">
                      Riwayat Bukti Setor ({selectedTgr.setoran.length})
                    </h4>
                    <div className="border border-slate-200 rounded-md overflow-x-auto">
                      {selectedTgr.setoran.length === 0 ? (
                        <p className="p-4 text-slate-500 text-center">Belum ada transaksi penyetoran TGR yang dicatat.</p>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Tanggal Setor</th>
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nomor Bukti Setoran</th>
                              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Jumlah Setoran</th>
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Link Bukti Setor</th>
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status &amp; Verifikasi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {selectedTgr.setoran.map((s) => {
                              const safeBukti = getSafeExternalUrl(s.link_bukti_setor);
                              return (
                                <tr key={s.id} className="hover:bg-slate-50/60 align-top">
                                  <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                                    {formatDateId(s.tanggal_penyetoran)}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-mono font-bold text-slate-900">{s.nomor_bukti_setor}</div>
                                    {s.catatan && <p className="text-[11px] text-slate-500 mt-0.5">{s.catatan}</p>}
                                    {s.diverifikasi_oleh && (
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        Oleh {s.diverifikasi_oleh} ({formatDateId(s.tanggal_verifikasi)})
                                      </p>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                    {formatRupiah(s.jumlah_setor)}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {safeBukti ? (
                                      <a
                                        href={safeBukti}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-blue-800 hover:underline font-medium"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        <span>Bukti Setor</span>
                                      </a>
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <EvidenceStatusBadge status={s.status_verifikasi} />
                                      {canVerify && s.status_verifikasi === 'Menunggu Verifikasi' && (
                                        <>
                                          <button
                                            type="button"
                                            disabled={saving}
                                            onClick={() => handleVerifySetoran(s.id, 'Terverifikasi')}
                                            className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-700 text-white font-semibold rounded hover:bg-emerald-800 cursor-pointer"
                                          >
                                            <Check className="w-3 h-3" />
                                            <span>Sah</span>
                                          </button>
                                          <button
                                            type="button"
                                            disabled={saving}
                                            onClick={() => handleVerifySetoran(s.id, 'Ditolak')}
                                            className="inline-flex items-center gap-1 px-2 py-1 bg-red-700 text-white font-semibold rounded hover:bg-red-800 cursor-pointer"
                                          >
                                            <ShieldAlert className="w-3 h-3" />
                                            <span>Tolak</span>
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {/* Add Setoran Form */}
                  {canRecord && (
                    <form
                      onSubmit={handleAddSetoran}
                      className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3"
                    >
                      <p className="font-semibold text-slate-900">Catat Transaksi Penyetoran Baru</p>
                      {formErr && (
                        <div className="p-2.5 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Status TGR *</label>
                          <select
                            value={setoranForm.status_tgr}
                            onChange={(e) => handleSetoranStatusChange(e.target.value as TgrStatus)}
                            aria-label="Status TGR"
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-medium text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
                          >
                            <option value="Lunas">Lunas</option>
                            <option value="Sebagian">Sebagian/Cicil</option>
                            <option value="Belum Dibayar">Belum Dibayar</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">
                            Tanggal Setor {needBuktiInput ? '*' : ''}
                          </label>
                          <input
                            type="date"
                            required={needBuktiInput}
                            disabled={isUnpaidMode}
                            value={setoranForm.tanggal_penyetoran}
                            onChange={(e) => setSetoranForm((s) => ({ ...s, tanggal_penyetoran: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">
                            Nomor Bukti Setor (STS) {needBuktiInput ? '*' : ''}
                          </label>
                          <input
                            type="text"
                            required={needBuktiInput}
                            disabled={isUnpaidMode}
                            value={setoranForm.nomor_bukti_setor}
                            onChange={(e) => setSetoranForm((s) => ({ ...s, nomor_bukti_setor: e.target.value }))}
                            placeholder="STS-2026-..."
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-mono disabled:bg-slate-100 disabled:text-slate-400"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">
                            Jumlah Setoran (Rp) {needBuktiInput ? '*' : ''}
                          </label>
                          <RupiahInput
                            required={needBuktiInput}
                            min={needBuktiInput ? 1 : 0}
                            disabled={isUnpaidMode}
                            value={setoranForm.jumlah_setor}
                            onChange={(val) => setSetoranForm((s) => ({ ...s, jumlah_setor: val }))}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">
                            Link Bukti Setor (Google Drive / URL) {needBuktiInput ? '*' : ''}
                          </label>
                          <input
                            type="url"
                            required={needBuktiInput}
                            disabled={isUnpaidMode}
                            value={setoranForm.link_bukti_setor}
                            onChange={(e) => setSetoranForm((s) => ({ ...s, link_bukti_setor: e.target.value }))}
                            placeholder="https://drive.google.com/..."
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Catatan</label>
                          <input
                            type="text"
                            value={setoranForm.catatan}
                            onChange={(e) => setSetoranForm((s) => ({ ...s, catatan: e.target.value }))}
                            placeholder="Keterangan tambahan penyetoran..."
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                          />
                        </div>
                      </div>
                      {setoranSaveState === 'saved' && (
                        <div className="flex items-center gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 transition-all duration-300 animate-pulse">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="font-medium">
                            Setoran berhasil disimpan &amp; saldo diperbarui. Menutup formulir...
                          </span>
                        </div>
                      )}
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={saving || setoranSaveState !== 'idle'}
                          className={`inline-flex items-center gap-2 px-5 py-2.5 text-white font-semibold rounded-lg shadow-sm transition-all duration-300 cursor-pointer disabled:cursor-default ${
                            setoranSaveState === 'saved'
                              ? 'bg-emerald-600 scale-[1.02] shadow-emerald-600/25'
                              : 'bg-[#0B1F3A] hover:bg-[#13325c] active:scale-[0.98]'
                          }`}
                        >
                          {setoranSaveState === 'saving' ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Menyimpan...</span>
                            </>
                          ) : setoranSaveState === 'saved' ? (
                            <>
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Tersimpan!</span>
                            </>
                          ) : (
                            <>
                              <Wallet className="w-4 h-4" />
                              <span>Catat Setoran</span>
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* Modal Registrasi / Edit TGR BOSP (Menyesuaikan Kolom Tabel) */}
      {showTgrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingTgr ? 'Edit Data TGR BOSP' : 'Registrasi TGR BOSP'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowTgrModal(false);
                  setEditingTgr(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveTgr} className="space-y-4">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Sekolah *</label>
                <input
                  type="text"
                  required
                  value={tgrForm.nama_sekolah}
                  onChange={(e) => {
                    const val = e.target.value;
                    const match = sekolahList.find(
                      (s) => s.nama_sekolah.trim().toLowerCase() === val.trim().toLowerCase()
                    );
                    setTgrForm((s) => ({
                      ...s,
                      nama_sekolah: val,
                      kabupaten_kota: match ? match.kabupaten_kota : s.kabupaten_kota,
                    }));
                  }}
                  placeholder="Contoh: SMAN 2 Raha"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#0B1F3A]"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Uraian Temuan *</label>
                <textarea
                  required
                  rows={3}
                  value={tgrForm.uraian_temuan}
                  onChange={(e) => setTgrForm((s) => ({ ...s, uraian_temuan: e.target.value }))}
                  placeholder="Tuliskan uraian temuan TGR Dana BOSP..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tahun *</label>
                  <input
                    type="number"
                    required
                    min={2000}
                    max={2100}
                    value={tgrForm.tahun}
                    onChange={(e) => setTgrForm((s) => ({ ...s, tahun: e.target.value }))}
                    placeholder="2025"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono bg-white focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nomor LHP *</label>
                  <input
                    type="text"
                    required
                    value={tgrForm.nomor_lhp}
                    onChange={(e) => setTgrForm((s) => ({ ...s, nomor_lhp: e.target.value }))}
                    placeholder="700.1.2.1/..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono bg-white focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tanggal LHP *</label>
                  <input
                    type="date"
                    required
                    value={tgrForm.tanggal_lhp}
                    onChange={(e) => setTgrForm((s) => ({ ...s, tanggal_lhp: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Nilai yang Harus Dikembalikan (Rp) *
                  </label>
                  <RupiahInput
                    required
                    min={1}
                    value={tgrForm.nilai_harus_dikembalikan}
                    onChange={(val) => setTgrForm((s) => ({ ...s, nilai_harus_dikembalikan: val }))}
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Link Evidence (Opsional)
                  </label>
                  <input
                    type="url"
                    value={tgrForm.link_evidence}
                    onChange={(e) => setTgrForm((s) => ({ ...s, link_evidence: e.target.value }))}
                    placeholder="Kosongkan jika belum ada (https://drive.google.com/...)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowTgrModal(false);
                    setEditingTgr(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-md cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : editingTgr ? 'Simpan Perubahan' : 'Simpan Data TGR'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Data TGR BOSP */}
      {deleteConfirmTgr && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) {
              setDeleteConfirmTgr(null);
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
                <h3 className="text-base font-bold text-slate-900">Hapus Data TGR BOSP?</h3>
                <p className="text-slate-600 mt-1 leading-relaxed">
                  Anda akan menghapus data TGR untuk{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteConfirmTgr.nama_sekolah || deleteConfirmTgr.objek_pengawasan || '-'}
                  </span>
                  {deleteConfirmTgr.nomor_lhp ? ` (LHP ${deleteConfirmTgr.nomor_lhp})` : ''}.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Kewajiban Pengembalian</span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(deleteConfirmTgr.nilai_harus_dikembalikan)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Sisa Kerugian</span>
                <span className="font-mono font-semibold text-red-700">
                  {formatRupiah(deleteConfirmTgr.sisa_kerugian)}
                </span>
              </div>
            </div>

            {deleteConfirmTgr.setoran.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                Terdapat <strong>{deleteConfirmTgr.setoran.length}</strong> riwayat bukti setor pada data ini yang akan
                ikut terhapus permanen.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirmTgr(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-medium hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteTgr}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-700 text-white font-semibold rounded-lg hover:bg-red-800 disabled:opacity-60 cursor-pointer transition-colors"
              >
                {deleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ya, Hapus Data</span>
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
