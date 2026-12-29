import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  FilePlus2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  KABUPATEN_SULTRA,
  apiFetch,
  canManageDatabase,
  formatDateId,
  formatRupiah,
  getSafeExternalUrl,
} from '../lib/api';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useRealtimeRefresh } from '../lib/realtime';
import type {
  AuthUser,
  LhpRecord,
  ReferensiKlasifikasi,
  RekomendasiRecord,
  TemuanRecord,
} from '../types';
import { EvidenceStatusBadge, JudgementBadge, TgrStatusBadge } from './StatusIndicator';
import { RupiahInput } from './RupiahInput';
import { useToast } from './ToastProvider';

interface TemuanRekomendasiModuleProps {
  user: AuthUser;
}

const STATUS_JUDGEMENT_FILTER_OPTIONS = [
  { value: 'Sesuai dengan rekomendasi', label: 'Sesuai dengan rekomendasi' },
  { value: 'Belum sesuai dan masih dalam proses tindak lanjut', label: 'Dalam proses tindak lanjut' },
  { value: 'Belum ditindaklanjuti', label: 'Belum ditindaklanjuti' },
  { value: 'Tidak dapat ditindaklanjuti', label: 'Tidak dapat ditindaklanjuti' },
] as const;

export function TemuanRekomendasiModule({ user }: TemuanRekomendasiModuleProps) {
  const [lhpList, setLhpList] = useState<LhpRecord[]>([]);
  const [allTemuanList, setAllTemuanList] = useState<TemuanRecord[]>([]);
  const [klasifikasiList, setKlasifikasiList] = useState<ReferensiKlasifikasi[]>([]);

  const [search, setSearch] = useState('');
  const [filterTahun, setFilterTahun] = useState('');
  const [filterKab, setFilterKab] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [kabDropdownOpen, setKabDropdownOpen] = useState(false);
  const [kabSearch, setKabSearch] = useState('');
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const kabDropdownRef = useRef<HTMLDivElement | null>(null);
  const statusDropdownRef = useRef<HTMLDivElement | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Selected LHP Detail State (when clicking Nomor LHP / Eye)
  const [selectedLhpId, setSelectedLhpId] = useState<number | null>(null);
  const [selectedLhpData, setSelectedLhpData] = useState<{ lhp: LhpRecord; temuan: any[] } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [expandedTemuanId, setExpandedTemuanId] = useState<number | null>(null);

  // Edit Modals (for existing Temuan / Rekomendasi)
  const [showTemuanForm, setShowTemuanForm] = useState(false);
  const [editingTemuan, setEditingTemuan] = useState<TemuanRecord | null>(null);
  const [temuanForm, setTemuanForm] = useState({
    lhp_id: '',
    nomor_temuan: '',
    uraian_temuan: '',
    kategori_temuan: [] as string[],
    nilai_temuan: 0,
    keterangan_tambahan: '',
  });

  const [showRekForm, setShowRekForm] = useState(false);
  const [editingRek, setEditingRek] = useState<RekomendasiRecord | null>(null);
  const [rekForm, setRekForm] = useState({
    temuan_id: '',
    nomor_rekomendasi: '',
    uraian_rekomendasi: '',
    pihak_bertanggung_jawab: '',
    target_penyelesaian: new Date().toISOString().slice(0, 10),
    klasifikasi_tindak_lanjut: 'Administratif',
  });

  // Unified Add Modal: Temuan + Rekomendasi in 1 Form (per LHP)
  const createEmptyRekEntry = () => ({
    nomor_rekomendasi: '',
    uraian_rekomendasi: '',
    pihak_bertanggung_jawab: '',
    target_penyelesaian: new Date().toISOString().slice(0, 10),
    klasifikasi_tindak_lanjut: 'Administratif',
    create_tgr: false,
    nilai_kerugian: 0,
    nilai_harus_dikembalikan: 0,
  });

  const [combinedLhp, setCombinedLhp] = useState<LhpRecord | null>(null);
  const [combinedMode, setCombinedMode] = useState<'new_temuan' | 'existing_temuan'>('new_temuan');
  const [combinedExistingTemuanId, setCombinedExistingTemuanId] = useState('');
  const [combinedTemuan, setCombinedTemuan] = useState({
    nomor_temuan: '',
    uraian_temuan: '',
    kategori_temuan: ['Temuan administrasi'] as string[],
    nilai_temuan: 0,
    keterangan_tambahan: '',
  });
  const [combinedReks, setCombinedReks] = useState<Array<ReturnType<typeof createEmptyRekEntry>>>([
    createEmptyRekEntry(),
  ]);

  const [traceData, setTraceData] = useState<any | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ type: 'temuan' | 'rekomendasi'; id: number; label: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  const debouncedSearch = useDebouncedValue(search, 250);
  const debouncedTahun = useDebouncedValue(filterTahun, 250);
  const canEdit = canManageDatabase(user.role);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDelete) setConfirmDelete(null);
      else if (traceData) setTraceData(null);
      else if (showRekForm && !saving) setShowRekForm(false);
      else if (showTemuanForm && !saving) setShowTemuanForm(false);
      else if (combinedLhp && !saving) setCombinedLhp(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDelete, traceData, showRekForm, showTemuanForm, combinedLhp, saving]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (kabDropdownRef.current && !kabDropdownRef.current.contains(target)) {
        setKabDropdownOpen(false);
      }
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(target)) {
        setStatusDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++listSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const qsLhp = new URLSearchParams({
        archived: '0',
        search: debouncedSearch,
        tahun: debouncedTahun.trim(),
        kabupaten_kota: filterKab,
        status_judgement: filterStatus,
        sort: 'nomor_lhp',
        dir: sortDir,
      });
      const [lhpRes, temRes, refRes] = await Promise.all([
        apiFetch<{ data: LhpRecord[] }>(`/lhp?${qsLhp.toString()}`),
        apiFetch<{ data: TemuanRecord[] }>('/temuan'),
        apiFetch<{ klasifikasi: ReferensiKlasifikasi[] }>('/referensi'),
      ]);
      if (seq !== listSeqRef.current) return;
      setLhpList(lhpRes.data);
      setAllTemuanList(temRes.data);
      setKlasifikasiList(refRes.klasifikasi);
    } catch (err: any) {
      if (seq !== listSeqRef.current) return;
      setError(err?.message || 'Gagal memuat data LHP, temuan, dan rekomendasi.');
    } finally {
      if (seq === listSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, debouncedTahun, filterKab, filterStatus, sortDir]);

  const reloadSelectedLhp = useCallback(async (lhpId: number, opts?: { silent?: boolean }) => {
    const seq = ++detailSeqRef.current;
    if (!opts?.silent) {
      setLoadingDetail(true);
    }
    try {
      const res = await apiFetch<{ lhp: LhpRecord; temuan: any[] }>(`/lhp/${lhpId}`);
      if (seq !== detailSeqRef.current) return;
      setSelectedLhpData(res);
    } catch (err: any) {
      if (seq !== detailSeqRef.current) return;
      setError(err?.message || 'Gagal memuat detail temuan & rekomendasi LHP.');
    } finally {
      if (seq === detailSeqRef.current && !opts?.silent) {
        setLoadingDetail(false);
      }
    }
  }, []);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, debouncedTahun, filterKab, filterStatus, sortDir]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setExpandedTemuanId(null);
    if (selectedLhpId) {
      reloadSelectedLhp(selectedLhpId);
    } else {
      setSelectedLhpData(null);
    }
  }, [selectedLhpId, reloadSelectedLhp]);

  useRealtimeRefresh(
    [
      'lhp',
      'temuan',
      'rekomendasi',
      'temuan_rekomendasi',
      'tindak_lanjut',
      'telaah_verifikasi',
      'judgement',
      'tgr_bosp',
      'tgr_setoran',
      'referensi',
    ],
    () => {
      if (showTemuanForm || showRekForm || combinedLhp || confirmDelete) return;
      loadData({ silent: true });
      if (selectedLhpId) {
        reloadSelectedLhp(selectedLhpId, { silent: true });
      }
      if (traceData?.rekomendasi?.id) {
        const rekId = traceData.rekomendasi.id;
        apiFetch(`/rekomendasi/${rekId}`)
          .then((res) => {
            setTraceData((prev: any) => (prev?.rekomendasi?.id === rekId ? res : prev));
          })
          .catch(() => {});
      }
    }
  );

  function openCombinedForm(lhp: LhpRecord, presetExistingTemuanId?: number) {
    setFormErr('');
    const existingForLhp = allTemuanList.filter((t) => t.lhp_id === lhp.id);
    setCombinedLhp(lhp);
    if (presetExistingTemuanId) {
      setCombinedMode('existing_temuan');
      setCombinedExistingTemuanId(String(presetExistingTemuanId));
    } else {
      setCombinedMode('new_temuan');
      setCombinedExistingTemuanId(existingForLhp[0] ? String(existingForLhp[0].id) : '');
    }
    setCombinedTemuan({
      nomor_temuan: '',
      uraian_temuan: '',
      kategori_temuan: ['Temuan administrasi'],
      nilai_temuan: 0,
      keterangan_tambahan: '',
    });
    setCombinedReks([createEmptyRekEntry()]);
  }

  function toggleCombinedKategori(nama: string) {
    setCombinedTemuan((prev) => {
      const exists = prev.kategori_temuan.includes(nama);
      return {
        ...prev,
        kategori_temuan: exists
          ? prev.kategori_temuan.filter((k) => k !== nama)
          : [...prev.kategori_temuan, nama],
      };
    });
  }

  function updateCombinedRek(index: number, patch: Partial<ReturnType<typeof createEmptyRekEntry>>) {
    setCombinedReks((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  function addCombinedRekRow() {
    setCombinedReks((prev) => [...prev, createEmptyRekEntry()]);
  }

  function removeCombinedRekRow(index: number) {
    setCombinedReks((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  }

  async function saveCombinedForm(e: React.FormEvent) {
    e.preventDefault();
    if (!combinedLhp) return;
    setSaving(true);
    setFormErr('');
    try {
      const saved = await apiFetch<{ temuan_id?: number }>('/temuan-rekomendasi', {
        method: 'POST',
        body: JSON.stringify({
          lhp_id: combinedLhp.id,
          mode: combinedMode,
          existing_temuan_id: combinedMode === 'existing_temuan' ? Number(combinedExistingTemuanId) : undefined,
          temuan: combinedMode === 'new_temuan' ? combinedTemuan : undefined,
          rekomendasi_list: combinedReks,
        }),
      });
      setCombinedLhp(null);
      showToast({
        tone: 'success',
        title: 'Temuan & Rekomendasi Disimpan',
        message: `${combinedReks.length} rekomendasi berhasil dicatat ke LHP ${combinedLhp.nomor_lhp}.`,
      });
      await loadData();
      if (selectedLhpId) {
        await reloadSelectedLhp(selectedLhpId);
        if (combinedMode === 'existing_temuan' && saved?.temuan_id) {
          setExpandedTemuanId(saved.temuan_id);
        }
      }
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menyimpan data temuan & rekomendasi.');
    } finally {
      setSaving(false);
    }
  }

  function openEditTemuan(t: any) {
    setEditingTemuan(t);
    setFormErr('');
    setTemuanForm({
      lhp_id: String(t.lhp_id),
      nomor_temuan: t.nomor_temuan,
      uraian_temuan: t.uraian_temuan,
      kategori_temuan: Array.isArray(t.kategori_temuan) ? t.kategori_temuan : [],
      nilai_temuan: t.nilai_temuan || 0,
      keterangan_tambahan: t.keterangan_tambahan || '',
    });
    setShowTemuanForm(true);
  }

  function toggleKategori(nama: string) {
    setTemuanForm((prev) => {
      const exists = prev.kategori_temuan.includes(nama);
      return {
        ...prev,
        kategori_temuan: exists
          ? prev.kategori_temuan.filter((k) => k !== nama)
          : [...prev.kategori_temuan, nama],
      };
    });
  }

  async function saveTemuan(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTemuan) return;
    setSaving(true);
    setFormErr('');
    try {
      const payload = { ...temuanForm, lhp_id: Number(temuanForm.lhp_id) };
      await apiFetch(`/temuan/${editingTemuan.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      setShowTemuanForm(false);
      showToast({
        tone: 'success',
        title: 'Temuan Diperbarui',
        message: `Data temuan ${temuanForm.nomor_temuan} berhasil diperbarui.`,
      });
      await loadData();
      if (selectedLhpId) {
        await reloadSelectedLhp(selectedLhpId);
      }
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal memperbarui temuan.');
    } finally {
      setSaving(false);
    }
  }

  function openEditRek(r: any, fallbackTemuanId?: number) {
    setEditingRek(r);
    setFormErr('');
    setRekForm({
      temuan_id: String(r.temuan_id ?? fallbackTemuanId ?? ''),
      nomor_rekomendasi: r.nomor_rekomendasi,
      uraian_rekomendasi: r.uraian_rekomendasi,
      pihak_bertanggung_jawab: r.pihak_bertanggung_jawab,
      target_penyelesaian: r.target_penyelesaian,
      klasifikasi_tindak_lanjut: r.klasifikasi_tindak_lanjut,
    });
    setShowRekForm(true);
  }

  async function saveRek(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRek) return;
    setSaving(true);
    setFormErr('');
    try {
      const payload = { ...rekForm, temuan_id: Number(rekForm.temuan_id) };
      await apiFetch(`/rekomendasi/${editingRek.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      setShowRekForm(false);
      showToast({
        tone: 'success',
        title: 'Rekomendasi Diperbarui',
        message: `Data rekomendasi ${rekForm.nomor_rekomendasi} berhasil diperbarui.`,
      });
      await loadData();
      if (selectedLhpId) {
        await reloadSelectedLhp(selectedLhpId);
      }
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal memperbarui rekomendasi.');
    } finally {
      setSaving(false);
    }
  }

  async function openTrace(rekId: number) {
    try {
      const res = await apiFetch(`/rekomendasi/${rekId}`);
      setTraceData(res);
    } catch (err: any) {
      setError(err?.message || 'Gagal membuka penelusuran rekomendasi.');
    }
  }

  async function handleDeleteConfirmed() {
    if (!confirmDelete) return;
    try {
      const label = confirmDelete.label;
      await apiFetch(`/${confirmDelete.type}/${confirmDelete.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      showToast({
        tone: 'success',
        title: 'Data Dihapus',
        message: `${label} berhasil dihapus.`,
      });
      await loadData();
      if (selectedLhpId) {
        await reloadSelectedLhp(selectedLhpId);
      }
    } catch (err: any) {
      setError(err?.message || 'Gagal menghapus data.');
    }
  }

  const temuanOptionsForRekForm = selectedLhpData ? selectedLhpData.temuan : allTemuanList;
  const existingTemuansForCombinedLhp = combinedLhp
    ? allTemuanList.filter((t) => t.lhp_id === combinedLhp.id)
    : [];

  // Shared Modals (available both on Main LHP list & Inside Selected LHP Detail View)
  const renderModals = () => (
    <>
      {/* Unified Add Modal: Temuan + Rekomendasi in 1 Form */}
      {combinedLhp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-bold text-slate-900">Input Temuan &amp; Rekomendasi</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  <span className="font-mono font-semibold text-[#0B1F3A]">{combinedLhp.nomor_lhp}</span> ·{' '}
                  {combinedLhp.objek_pengawasan} ({combinedLhp.kabupaten_kota})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCombinedLhp(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={saveCombinedForm} className="p-6 space-y-5 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              {/* LHP Context Banner */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  Laporan Hasil Pengawasan Induk
                </p>
                <p className="font-semibold text-slate-900 mt-0.5">{combinedLhp.judul_lhp}</p>
              </div>

              {/* Section 1: Data Temuan */}
              <div className="border border-slate-200 rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">1. Data Temuan Pemeriksaan</h4>
                  {existingTemuansForCombinedLhp.length > 0 && (
                    <div className="inline-flex rounded-md border border-slate-300 overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setCombinedMode('new_temuan')}
                        className={`px-3 py-1.5 font-semibold cursor-pointer ${
                          combinedMode === 'new_temuan'
                            ? 'bg-[#0B1F3A] text-white'
                            : 'bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Temuan Baru
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCombinedMode('existing_temuan');
                          if (!combinedExistingTemuanId && existingTemuansForCombinedLhp[0]) {
                            setCombinedExistingTemuanId(String(existingTemuansForCombinedLhp[0].id));
                          }
                        }}
                        className={`px-3 py-1.5 font-semibold border-l border-slate-300 cursor-pointer ${
                          combinedMode === 'existing_temuan'
                            ? 'bg-[#0B1F3A] text-white'
                            : 'bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Pilih Temuan Sudah Ada ({existingTemuansForCombinedLhp.length})
                      </button>
                    </div>
                  )}
                </div>

                {combinedMode === 'existing_temuan' ? (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Temuan Terkait pada LHP Ini *</label>
                    <select
                      required
                      value={combinedExistingTemuanId}
                      onChange={(e) => setCombinedExistingTemuanId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    >
                      <option value="">-- Pilih Temuan --</option>
                      {existingTemuansForCombinedLhp.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.nomor_temuan} — {t.uraian_temuan.slice(0, 80)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Nomor Temuan *</label>
                        <input
                          type="text"
                          required
                          value={combinedTemuan.nomor_temuan}
                          onChange={(e) => setCombinedTemuan((s) => ({ ...s, nomor_temuan: e.target.value }))}
                          placeholder="01/LHP-001/2026"
                          className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Nilai Temuan (Rp)</label>
                        <RupiahInput
                          value={combinedTemuan.nilai_temuan}
                          onChange={(val) => setCombinedTemuan((s) => ({ ...s, nilai_temuan: val }))}
                          placeholder="Contoh: 15.000.000"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Uraian Kondisi / Temuan *</label>
                      <textarea
                        required
                        rows={3}
                        value={combinedTemuan.uraian_temuan}
                        onChange={(e) => setCombinedTemuan((s) => ({ ...s, uraian_temuan: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1.5">
                        Klasifikasi Temuan (dapat memilih lebih dari satu) *
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {klasifikasiList.map((k) => {
                          const checked = combinedTemuan.kategori_temuan.includes(k.nama);
                          return (
                            <label
                              key={k.id}
                              className={`flex items-center gap-2 p-2.5 border rounded-md cursor-pointer ${
                                checked
                                  ? 'border-[#0B1F3A] bg-blue-50/50 text-slate-900'
                                  : 'border-slate-200 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCombinedKategori(k.nama)}
                                className="rounded border-slate-300"
                              />
                              <span className="font-medium">{k.nama}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Keterangan Tambahan</label>
                      <input
                        type="text"
                        value={combinedTemuan.keterangan_tambahan}
                        onChange={(e) => setCombinedTemuan((s) => ({ ...s, keterangan_tambahan: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Section 2: Data Rekomendasi / Saran */}
              <div className="border border-slate-200 rounded-lg p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">
                    2. Data Rekomendasi / Saran ({combinedReks.length})
                  </h4>
                  <button
                    type="button"
                    onClick={addCombinedRekRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#0B1F3A] bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Baris Rekomendasi</span>
                  </button>
                </div>

                <div className="space-y-4">
                  {combinedReks.map((rekItem, idx) => (
                    <div key={idx} className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-700">Rekomendasi #{idx + 1}</span>
                        {combinedReks.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeCombinedRekRow(idx)}
                            className="inline-flex items-center gap-1 text-[11px] text-red-700 hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus Baris</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Nomor Rekomendasi *</label>
                          <input
                            type="text"
                            required
                            value={rekItem.nomor_rekomendasi}
                            onChange={(e) => updateCombinedRek(idx, { nomor_rekomendasi: e.target.value })}
                            placeholder="R.001.01"
                            className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Penanggung Jawab *</label>
                          <input
                            type="text"
                            required
                            value={rekItem.pihak_bertanggung_jawab}
                            onChange={(e) => updateCombinedRek(idx, { pihak_bertanggung_jawab: e.target.value })}
                            placeholder="Kepala Sekolah & Bendahara"
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Target Penyelesaian *</label>
                          <input
                            type="date"
                            required
                            value={rekItem.target_penyelesaian}
                            onChange={(e) => updateCombinedRek(idx, { target_penyelesaian: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Uraian Rekomendasi / Saran *</label>
                        <textarea
                          required
                          rows={2}
                          value={rekItem.uraian_rekomendasi}
                          onChange={(e) => updateCombinedRek(idx, { uraian_rekomendasi: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Klasifikasi Tindak Lanjut</label>
                          <select
                            value={rekItem.klasifikasi_tindak_lanjut}
                            onChange={(e) => {
                              const nextKlas = e.target.value;
                              if (nextKlas === 'Keuangan / TGR') {
                                const defaultVal =
                                  rekItem.nilai_kerugian === 0 && combinedMode === 'new_temuan'
                                    ? combinedTemuan.nilai_temuan
                                    : rekItem.nilai_kerugian;
                                updateCombinedRek(idx, {
                                  klasifikasi_tindak_lanjut: nextKlas,
                                  create_tgr: true,
                                  nilai_kerugian: defaultVal,
                                  nilai_harus_dikembalikan:
                                    rekItem.nilai_harus_dikembalikan === 0 ? defaultVal : rekItem.nilai_harus_dikembalikan,
                                });
                              } else {
                                updateCombinedRek(idx, { klasifikasi_tindak_lanjut: nextKlas });
                              }
                            }}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                          >
                            <option value="Administratif">Administratif</option>
                            <option value="Keuangan / TGR">Keuangan / TGR</option>
                            <option value="Perbaikan Tata Kelola">Perbaikan Tata Kelola</option>
                            <option value="Sanksi Disiplin">Sanksi Disiplin</option>
                          </select>
                        </div>

                        <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer py-2">
                          <input
                            type="checkbox"
                            checked={rekItem.create_tgr}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              const defaultVal =
                                checked && rekItem.nilai_kerugian === 0 && combinedMode === 'new_temuan'
                                  ? combinedTemuan.nilai_temuan
                                  : rekItem.nilai_kerugian;
                              updateCombinedRek(idx, {
                                create_tgr: checked,
                                nilai_kerugian: defaultVal,
                                nilai_harus_dikembalikan:
                                  rekItem.nilai_harus_dikembalikan === 0 ? defaultVal : rekItem.nilai_harus_dikembalikan,
                              });
                            }}
                          />
                          <span>Daftarkan ke Modul Monitoring TGR BOSP</span>
                        </label>
                      </div>

                      {rekItem.create_tgr && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-white border border-slate-200 rounded-md">
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Nilai Kerugian Daerah (Rp)</label>
                            <RupiahInput
                              value={rekItem.nilai_kerugian}
                              onChange={(val) =>
                                updateCombinedRek(idx, {
                                  nilai_kerugian: val,
                                  nilai_harus_dikembalikan: val,
                                })
                              }
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">
                              Nilai Harus Dikembalikan (Rp)
                            </label>
                            <RupiahInput
                              value={rekItem.nilai_harus_dikembalikan}
                              onChange={(val) => updateCombinedRek(idx, { nilai_harus_dikembalikan: val })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCombinedLhp(null)}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Temuan & Rekomendasi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Temuan Modal */}
      {showTemuanForm && editingTemuan && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Ubah Data Temuan</h3>
              <button
                type="button"
                onClick={() => setShowTemuanForm(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={saveTemuan} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">LHP Induk *</label>
                  <select
                    required
                    disabled={Boolean(editingTemuan) || Boolean(selectedLhpId)}
                    value={temuanForm.lhp_id}
                    onChange={(e) => setTemuanForm((s) => ({ ...s, lhp_id: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                  >
                    <option value="">-- Pilih LHP --</option>
                    {lhpList.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.nomor_lhp} ({l.objek_pengawasan})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nomor Temuan *</label>
                  <input
                    type="text"
                    required
                    value={temuanForm.nomor_temuan}
                    onChange={(e) => setTemuanForm((s) => ({ ...s, nomor_temuan: e.target.value }))}
                    placeholder="01/LHP-001/2026"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Uraian Kondisi / Temuan *</label>
                <textarea
                  required
                  rows={3}
                  value={temuanForm.uraian_temuan}
                  onChange={(e) => setTemuanForm((s) => ({ ...s, uraian_temuan: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1.5">
                  Klasifikasi Temuan (dapat memilih lebih dari satu) *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {klasifikasiList.map((k) => {
                    const checked = temuanForm.kategori_temuan.includes(k.nama);
                    return (
                      <label
                        key={k.id}
                        className={`flex items-center gap-2 p-2.5 border rounded-md cursor-pointer ${
                          checked ? 'border-[#0B1F3A] bg-blue-50/50 text-slate-900' : 'border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleKategori(k.nama)}
                          className="rounded border-slate-300"
                        />
                        <span className="font-medium">{k.nama}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nilai Temuan (Rp)</label>
                  <RupiahInput
                    value={temuanForm.nilai_temuan}
                    onChange={(val) => setTemuanForm((s) => ({ ...s, nilai_temuan: val }))}
                    placeholder="Contoh: 15.000.000"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Keterangan Tambahan</label>
                  <input
                    type="text"
                    value={temuanForm.keterangan_tambahan}
                    onChange={(e) => setTemuanForm((s) => ({ ...s, keterangan_tambahan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowTemuanForm(false)}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Temuan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Rekomendasi Modal */}
      {showRekForm && editingRek && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Ubah Rekomendasi</h3>
              <button
                type="button"
                onClick={() => setShowRekForm(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={saveRek} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Temuan Terkait *</label>
                  <select
                    required
                    disabled={Boolean(editingRek)}
                    value={rekForm.temuan_id}
                    onChange={(e) => setRekForm((s) => ({ ...s, temuan_id: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                  >
                    <option value="">-- Pilih Temuan --</option>
                    {temuanOptionsForRekForm.map((t: any) => (
                      <option key={t.id} value={String(t.id)}>
                        {t.nomor_temuan} — {t.uraian_temuan ? String(t.uraian_temuan).slice(0, 65) : t.objek_pengawasan}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nomor Rekomendasi *</label>
                  <input
                    type="text"
                    required
                    value={rekForm.nomor_rekomendasi}
                    onChange={(e) => setRekForm((s) => ({ ...s, nomor_rekomendasi: e.target.value }))}
                    placeholder="R.001.01"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Uraian Rekomendasi / Saran *</label>
                <textarea
                  required
                  rows={3}
                  value={rekForm.uraian_rekomendasi}
                  onChange={(e) => setRekForm((s) => ({ ...s, uraian_rekomendasi: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Penanggung Jawab *</label>
                  <input
                    type="text"
                    required
                    value={rekForm.pihak_bertanggung_jawab}
                    onChange={(e) => setRekForm((s) => ({ ...s, pihak_bertanggung_jawab: e.target.value }))}
                    placeholder="Kepala Sekolah & Bendahara"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Target Penyelesaian *</label>
                  <input
                    type="date"
                    required
                    value={rekForm.target_penyelesaian}
                    onChange={(e) => setRekForm((s) => ({ ...s, target_penyelesaian: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Klasifikasi Tindak Lanjut</label>
                  <select
                    value={rekForm.klasifikasi_tindak_lanjut}
                    onChange={(e) => setRekForm((s) => ({ ...s, klasifikasi_tindak_lanjut: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Administratif">Administratif</option>
                    <option value="Keuangan / TGR">Keuangan / TGR</option>
                    <option value="Perbaikan Tata Kelola">Perbaikan Tata Kelola</option>
                    <option value="Sanksi Disiplin">Sanksi Disiplin</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowRekForm(false)}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Rekomendasi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Traceability Detail Modal */}
      {traceData && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Penelusuran Rekomendasi {traceData.rekomendasi.nomor_rekomendasi}
                </h3>
                <p className="text-xs text-slate-500">
                  {traceData.rekomendasi.nomor_lhp} · {traceData.rekomendasi.objek_pengawasan}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTraceData(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-5 text-xs">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Status Judgement Pemeriksa</span>
                  <JudgementBadge status={traceData.rekomendasi.status_judgement} />
                </div>
                <p className="text-sm font-medium text-slate-900">{traceData.rekomendasi.uraian_rekomendasi}</p>
                <p className="text-slate-600">
                  Temuan ({traceData.rekomendasi.nomor_temuan}): {traceData.rekomendasi.uraian_temuan}
                </p>
                <p className="text-slate-600">
                  Penanggung Jawab: <strong className="text-slate-800">{traceData.rekomendasi.pihak_bertanggung_jawab}</strong>
                </p>
              </div>

              {traceData.tgr && (
                <div className="p-4 border border-slate-200 rounded-md flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-slate-900">Monitoring TGR BOSP</p>
                    <p className="font-mono tabular-nums text-slate-600 mt-1">
                      Kewajiban: {formatRupiah(traceData.tgr.nilai_harus_dikembalikan)} · Terverifikasi:{' '}
                      {formatRupiah(traceData.tgr.total_setoran_terverifikasi)} · Sisa:{' '}
                      {formatRupiah(traceData.tgr.sisa_kerugian)}
                    </p>
                  </div>
                  <TgrStatusBadge status={traceData.tgr.status_pengembalian} />
                </div>
              )}

              <div>
                <h4 className="font-semibold text-slate-900 mb-2">
                  Riwayat Tindak Lanjut &amp; Dokumen Evidence ({traceData.tindak_lanjut.length})
                </h4>
                <div className="space-y-2">
                  {traceData.tindak_lanjut.map((tl: any) => {
                    const safeEv = getSafeExternalUrl(tl.link_evidence);
                    return (
                      <div key={tl.id} className="p-3 border border-slate-200 rounded-md space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-slate-800">
                            v{tl.versi_dokumen} · {formatDateId(tl.tanggal_tindak_lanjut)}
                          </span>
                          <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
                        </div>
                        <p className="text-slate-800">{tl.uraian_tindakan}</p>
                        {safeEv && (
                          <a
                            href={safeEv}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-800 hover:underline font-medium"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Buka Evidence: {tl.nama_dokumen}</span>
                          </a>
                        )}
                      </div>
                    );
                  })}
                  {traceData.tindak_lanjut.length === 0 && (
                    <p className="text-slate-500">Belum ada penyampaian tindak lanjut dari sekolah.</p>
                  )}
                </div>
              </div>

              <div>
                <h4 className="font-semibold text-slate-900 mb-2">
                  Riwayat Penetapan Judgement Pemeriksa ({traceData.judgement_history.length})
                </h4>
                <div className="space-y-2">
                  {traceData.judgement_history.map((j: any) => (
                    <div key={j.id} className="p-3 border border-slate-200 rounded-md space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{j.status_judgement}</span>
                        <span className="font-mono text-slate-500">{formatDateId(j.tanggal_penetapan)}</span>
                      </div>
                      <p className="text-slate-700">Dasar: {j.dasar_pertimbangan}</p>
                      <p className="text-slate-500">
                        Pemeriksa: {j.nama_pemeriksa} · Persetujuan Pimpinan: {j.status_persetujuan}
                      </p>
                    </div>
                  ))}
                  {traceData.judgement_history.length === 0 && (
                    <p className="text-slate-500">Belum ada penetapan judgement Tim Pemeriksa.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Konfirmasi Penghapusan</h3>
            <p className="text-xs text-slate-600">
              Apakah Anda yakin ingin menghapus {confirmDelete.type}{' '}
              <span className="font-mono font-semibold text-slate-900">{confirmDelete.label}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirmed}
                className="px-4 py-2 text-xs bg-red-700 text-white font-semibold rounded-md cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // Selected LHP Detail View: Form Inputan Temuan & Rekomendasi + Penanggung Jawab + Status Judgement Pemeriksa + Aksi
  if (selectedLhpId) {
    if (loadingDetail && !selectedLhpData) {
      return <div className="text-sm text-slate-500 p-8">Memuat daftar temuan dan rekomendasi LHP...</div>;
    }

    if (selectedLhpData) {
      const { lhp, temuan } = selectedLhpData;
      const totalRekomendasi = temuan.reduce(
        (acc, t) => acc + (Array.isArray(t.rekomendasi) ? t.rekomendasi.length : 0),
        0
      );

      return (
        <div className="space-y-5">
          {/* Top Navigation & Form Inputan Choices */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedLhpId(null)}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-slate-900 cursor-pointer w-fit"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Kembali ke Daftar LHP</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => openCombinedForm(lhp)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer w-fit"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Input Temuan &amp; Rekomendasi</span>
              </button>
            )}
          </div>

          {/* LHP Identity Banner */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono font-bold text-[#0B1F3A]">{lhp.nomor_lhp}</span>
                <span aria-hidden="true">·</span>
                <span>{lhp.objek_pengawasan} ({lhp.jenjang_pendidikan})</span>
                <span aria-hidden="true">·</span>
                <span>{lhp.kabupaten_kota}</span>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                  {temuan.length} Temuan
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                  {totalRekomendasi} Rekomendasi
                </span>
              </div>
            </div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900">{lhp.judul_lhp}</h1>
            <p className="text-xs text-slate-500 mt-1">
              Ketua Tim Pemeriksa: <span className="font-medium text-slate-700">{lhp.ketua_tim || '-'}</span>
            </p>
          </div>

          {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

          {/* Clickable Temuan List -> Expands Rekomendasi on click */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <h2 className="text-sm font-bold text-slate-900">
                Daftar Temuan pada LHP Ini ({temuan.length} Temuan)
              </h2>
              <p className="text-xs text-slate-500">
                Klik temuan untuk menampilkan daftar rekomendasi dan status judgement pemeriksa
              </p>
            </div>

            {temuan.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-lg p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-700">Belum ada temuan pada LHP ini.</p>
                <p className="text-xs text-slate-500">
                  Silakan klik tombol Input Temuan &amp; Rekomendasi untuk mulai mencatat temuan dan rekomendasi pada LHP ini.
                </p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openCombinedForm(lhp)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Input Temuan &amp; Rekomendasi</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {temuan.map((t) => {
                  const reks: any[] = Array.isArray(t.rekomendasi) ? t.rekomendasi : [];
                  const isExpanded = expandedTemuanId === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`bg-white border rounded-lg overflow-hidden transition-colors ${
                        isExpanded
                          ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A]/15'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {/* Clickable Temuan Row */}
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedTemuanId((prev) => (prev === t.id ? null : t.id))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setExpandedTemuanId((prev) => (prev === t.id ? null : t.id));
                          }
                        }}
                        className={`px-5 py-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 cursor-pointer transition-colors ${
                          isExpanded ? 'bg-slate-50 border-b border-slate-200' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="mt-0.5 text-slate-500 shrink-0">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-[#0B1F3A]" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-[#0B1F3A]">Temuan {t.nomor_temuan}</span>
                              {t.kategori_temuan?.length > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="text-slate-600">{t.kategori_temuan.join(', ')}</span>
                                </>
                              )}
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="font-semibold text-blue-700">{reks.length} Rekomendasi</span>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span
                                className={`font-mono tabular-nums font-bold ${
                                  Number(t.nilai_temuan) > 0 ? 'text-rose-700' : 'text-emerald-700'
                                }`}
                              >
                                {formatRupiah(t.nilai_temuan)}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-slate-900">{t.uraian_temuan}</p>
                          </div>
                        </div>

                        {canEdit && (
                          <div
                            className="flex flex-wrap items-center gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => openCombinedForm(lhp, t.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0B1F3A] bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
                              title="Tambah Rekomendasi pada Temuan ini"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Tambah Rekomendasi</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditTemuan(t)}
                              title="Ubah Temuan"
                              className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete({ type: 'temuan', id: t.id, label: t.nomor_temuan })}
                              title="Hapus Temuan"
                              className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Rekomendasi Table inside Temuan (shown only when Temuan is clicked) */}
                      {isExpanded && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-white border-b border-slate-200 text-slate-500">
                                <th className="py-2.5 px-4 font-semibold">Rekomendasi</th>
                                <th className="py-2.5 px-4 font-semibold">Penanggung Jawab</th>
                                <th className="py-2.5 px-4 font-semibold">Status Judgement Pemeriksa</th>
                                <th className="py-2.5 px-4 font-semibold text-right">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {reks.length === 0 ? (
                                <tr>
                                  <td colSpan={4} className="py-5 px-4 text-center text-slate-500">
                                    Belum ada rekomendasi untuk temuan ini.
                                  </td>
                                </tr>
                              ) : (
                                reks.map((r) => (
                                  <tr key={r.id} className="hover:bg-slate-50/70">
                                    <td className="py-3 px-4 max-w-lg">
                                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mb-0.5">
                                        <span className="font-mono font-bold text-[#0B1F3A]">
                                          {r.nomor_rekomendasi}
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span>{r.klasifikasi_tindak_lanjut}</span>
                                        <span aria-hidden="true">·</span>
                                        <span>Target: {formatDateId(r.target_penyelesaian)}</span>
                                      </div>
                                      <p className="text-slate-900 leading-relaxed">{r.uraian_rekomendasi}</p>
                                    </td>
                                    <td className="py-3 px-4 font-medium text-slate-800 whitespace-nowrap">
                                      {r.pihak_bertanggung_jawab}
                                    </td>
                                    <td className="py-3 px-4">
                                      <JudgementBadge status={r.status_judgement} />
                                      {r.tgr && (
                                        <div
                                          className={`text-[11px] font-mono tabular-nums font-semibold mt-1 ${
                                            Number(r.tgr.sisa_kerugian) > 0 ? 'text-rose-700' : 'text-emerald-700'
                                          }`}
                                        >
                                          Sisa TGR: {formatRupiah(r.tgr.sisa_kerugian)}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => openTrace(r.id)}
                                          title="Lihat Penelusuran & Riwayat Judgement"
                                          className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                                        >
                                          <Eye className="w-4 h-4" />
                                        </button>
                                        {canEdit && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => openEditRek(r, t.id)}
                                              title="Ubah Rekomendasi"
                                              className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                                            >
                                              <Edit3 className="w-4 h-4" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setConfirmDelete({
                                                  type: 'rekomendasi',
                                                  id: r.id,
                                                  label: r.nomor_rekomendasi,
                                                })
                                              }
                                              title="Hapus Rekomendasi"
                                              className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {renderModals()}
        </div>
      );
    }
  }

  // Main LHP-Indexed Table View (Mirroring Database LHP)
  const totalPages = Math.max(1, Math.ceil(lhpList.length / pageSize));
  const pagedRows = lhpList.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Database Temuan dan Rekomendasi</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Klik nomor LHP untuk melihat detail, atau gunakan menu Input Temuan &amp; Rekomendasi pada kolom Aksi masing-masing LHP.
        </p>
      </div>

      {/* Filters (Matching Database LHP with Penanggung Jawab inside search) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor LHP, nama LHP, atau sekolah..."
            className="w-full pl-9 pr-8 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Manual searchable Tahun input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={filterTahun}
            onChange={(e) => setFilterTahun(e.target.value)}
            placeholder="Ketik tahun (cth: 2024)..."
            aria-label="Filter Tahun Pengawasan"
            className="w-full pl-8 pr-7 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#0B1F3A]"
          />
          {filterTahun && (
            <button
              type="button"
              onClick={() => setFilterTahun('')}
              aria-label="Hapus filter tahun"
              className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Scrollable Kabupaten / Kota Dropdown */}
        <div className="relative" ref={kabDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setKabDropdownOpen((o) => !o);
              setStatusDropdownOpen(false);
              setKabSearch('');
            }}
            aria-haspopup="listbox"
            aria-expanded={kabDropdownOpen}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white flex items-center justify-between gap-2 text-left hover:border-slate-400 focus:outline-none focus:border-[#0B1F3A] cursor-pointer"
          >
            <span className={`truncate ${filterKab ? 'text-slate-900 font-medium' : 'text-slate-600'}`}>
              {filterKab || 'Semua Kabupaten / Kota'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                kabDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {kabDropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-30 overflow-hidden">
              <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2 pointer-events-none" />
                  <input
                    type="text"
                    value={kabSearch}
                    onChange={(e) => setKabSearch(e.target.value)}
                    placeholder="Cari atau scroll kab/kota..."
                    autoFocus
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto overscroll-contain py-1" role="listbox">
                <button
                  type="button"
                  onClick={() => {
                    setFilterKab('');
                    setKabDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between hover:bg-slate-100 cursor-pointer ${
                    !filterKab ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                  }`}
                >
                  <span>Semua Kabupaten / Kota</span>
                  {!filterKab && <Check className="w-3.5 h-3.5 text-[#0B1F3A]" />}
                </button>
                {KABUPATEN_SULTRA.filter((k) =>
                  k.toLowerCase().includes(kabSearch.trim().toLowerCase())
                ).map((k) => {
                  const selected = filterKab === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setFilterKab(k);
                        setKabDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between hover:bg-slate-100 cursor-pointer ${
                        selected ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                      }`}
                    >
                      <span>{k}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-[#0B1F3A]" />}
                    </button>
                  );
                })}
                {KABUPATEN_SULTRA.filter((k) =>
                  k.toLowerCase().includes(kabSearch.trim().toLowerCase())
                ).length === 0 && (
                  <div className="px-3 py-3 text-xs text-slate-400 text-center">Kabupaten / Kota tidak ditemukan</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Status Judgement Dropdown */}
        <div className="relative" ref={statusDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setStatusDropdownOpen((o) => !o);
              setKabDropdownOpen(false);
            }}
            aria-haspopup="listbox"
            aria-expanded={statusDropdownOpen}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white flex items-center justify-between gap-2 text-left hover:border-slate-400 focus:outline-none focus:border-[#0B1F3A] cursor-pointer"
          >
            <span className={`truncate ${filterStatus ? 'text-slate-900 font-medium' : 'text-slate-600'}`}>
              {STATUS_JUDGEMENT_FILTER_OPTIONS.find((s) => s.value === filterStatus)?.label ||
                'Semua Status Judgement'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                statusDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {statusDropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-30 overflow-hidden">
              <div className="max-h-56 overflow-y-auto overscroll-contain py-1" role="listbox">
                <button
                  type="button"
                  onClick={() => {
                    setFilterStatus('');
                    setStatusDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between hover:bg-slate-100 cursor-pointer ${
                    !filterStatus ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                  }`}
                >
                  <span>Semua Status Judgement</span>
                  {!filterStatus && <Check className="w-3.5 h-3.5 text-[#0B1F3A]" />}
                </button>
                {STATUS_JUDGEMENT_FILTER_OPTIONS.map((opt) => {
                  const selected = filterStatus === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setFilterStatus(opt.value);
                        setStatusDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 hover:bg-slate-100 cursor-pointer ${
                        selected ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-[#0B1F3A] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {error && <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Table with Frozen Navy Header + Subtle Borders */}
      <div className="bg-white border border-slate-200/90 rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[65vh]">
          <table className="w-full text-left border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="text-white">
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  <button
                    type="button"
                    onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    className="hover:text-blue-200 cursor-pointer"
                  >
                    Nomor dan Nama LHP
                  </button>
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Status Judgement Pemeriksa
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {loading ? (
                <tr>
                  <td colSpan={3} className="py-8 text-center text-slate-500">
                    Memuat data LHP...
                  </td>
                </tr>
              ) : pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-8 text-center text-slate-500">
                    Belum ada data LHP yang sesuai dengan kriteria pencarian.
                  </td>
                </tr>
              ) : (
                pagedRows.map((item) => {
                  const jmlSesuai = item.rekomendasi_sesuai ?? 0;
                  const jmlBelumSelesai = item.rekomendasi_belum_selesai ?? 0;
                  const jmlBelumTl = item.rekomendasi_belum_tl ?? 0;
                  const jmlTidakDapatTl = item.rekomendasi_tidak_dapat_tl ?? 0;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 max-w-md border-b border-r border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => setSelectedLhpId(item.id)}
                          className="font-mono tabular-nums font-semibold text-blue-800 hover:underline text-left cursor-pointer"
                        >
                          {item.nomor_lhp}
                        </button>
                        <p className="font-medium text-slate-900 line-clamp-2 mt-0.5">{item.judul_lhp}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {item.objek_pengawasan} ({item.jenjang_pendidikan}) · {item.kabupaten_kota}
                        </p>
                      </td>
                      <td className="py-3 px-4 min-w-[320px] border-b border-r border-slate-200/70">
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-green-100 border border-green-300 text-green-800">
                            <span className="font-semibold">Sesuai</span>
                            <span className="font-mono tabular-nums font-bold text-green-900">{jmlSesuai}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-yellow-100 border border-yellow-300 text-yellow-800">
                            <span className="font-semibold">Belum Selesai</span>
                            <span className="font-mono tabular-nums font-bold text-yellow-900">{jmlBelumSelesai}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-red-100 border border-red-300 text-red-800">
                            <span className="font-semibold">Belum Ditindaklanjuti</span>
                            <span className="font-mono tabular-nums font-bold text-red-900">{jmlBelumTl}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-blue-100 border border-blue-300 text-blue-800">
                            <span className="font-semibold">Tidak Dapat Ditindaklanjuti</span>
                            <span className="font-mono tabular-nums font-bold text-blue-900">{jmlTidakDapatTl}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap border-b border-slate-200/70">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedLhpId(item.id)}
                            title="Lihat Detail Temuan & Rekomendasi LHP"
                            className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openCombinedForm(item)}
                              title="Input Temuan & Rekomendasi pada LHP ini"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325c] rounded-md cursor-pointer"
                            >
                              <FilePlus2 className="w-3.5 h-3.5" />
                              <span>Input Temuan &amp; Rekomendasi</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5">
              <span>Show</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="px-2 py-1 border border-slate-300 rounded bg-white text-slate-800 font-mono"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
              <span>entries</span>
            </label>
            <span>
              Menampilkan {pagedRows.length} dari {lhpList.length} LHP
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
            >
              Sebelumnya
            </button>
            <span className="font-mono tabular-nums">
              Hal {page}/{totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
            >
              Berikutnya
            </button>
          </div>
        </div>
      </div>

      {renderModals()}
    </div>
  );
}
