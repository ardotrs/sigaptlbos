import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  History,
  Landmark,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  KABUPATEN_SULTRA,
  apiFetch,
  canManageDatabase,
  canSubmitTindakLanjut,
  formatDateId,
  formatRupiah,
  getSafeExternalUrl,
  isAdmin,
} from '../lib/api';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useRealtimeRefresh } from '../lib/realtime';
import type { AuthUser, LhpRecord } from '../types';
import { EvidenceStatusBadge, JudgementBadge, TgrStatusBadge } from './StatusIndicator';
import { RupiahInput } from './RupiahInput';
import { useToast } from './ToastProvider';

const JENIS_PENGAWASAN_OPTIONS = [
  'Audit',
  'Reviu',
  'Evaluasi',
  'Pemantauan',
  'Evaluasi & Monitoring',
  'Pengawasan Lainnya',
] as const;

interface LhpModuleProps {
  user: AuthUser;
  selectedLhpId: number | null;
  onSelectLhpId: (id: number | null) => void;
}

export function LhpModule({ user, selectedLhpId, onSelectLhpId }: LhpModuleProps) {
  const [rows, setRows] = useState<LhpRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [filterTahun, setFilterTahun] = useState('');
  const [filterKab, setFilterKab] = useState('');
  const [kabDropdownOpen, setKabDropdownOpen] = useState(false);
  const [kabSearch, setKabSearch] = useState('');
  const kabDropdownRef = useRef<HTMLDivElement | null>(null);
  const [filterArchived, setFilterArchived] = useState<'0' | '1'>('0');
  const [sortBy, setSortBy] = useState('tanggal_lhp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [showForm, setShowForm] = useState(false);
  const [editingLhp, setEditingLhp] = useState<LhpRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<LhpRecord | null>(null);
  const [detailData, setDetailData] = useState<{ lhp: LhpRecord; temuan: any[]; tgr_standalone?: any[] } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [expandedTemuanId, setExpandedTemuanId] = useState<number | null>(null);
  const listSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  // Modals inside LHP Detail View
  const [riwayatModal, setRiwayatModal] = useState<{ temuan: any; rekomendasi: any } | null>(null);
  const [riwayatActiveTab, setRiwayatActiveTab] = useState<'alur' | 'telaah' | 'tgr'>('alur');
  const [expandedTlIds, setExpandedTlIds] = useState<number[]>([]);
  const [usulanModal, setUsulanModal] = useState<{ lhp: LhpRecord; temuan: any; rekomendasi: any } | null>(null);
  const [usulanForm, setUsulanForm] = useState({
    tanggal_tindak_lanjut: new Date().toISOString().slice(0, 10),
    uraian_tindakan: '',
    pihak_menyampaikan: '',
    nama_dokumen: '',
    jenis_dokumen: 'PDF / Google Drive',
    link_evidence: '',
    include_tgr_setoran: false,
    nomor_bukti_setor: '',
    jumlah_setor: 0,
  });
  const [usulanSaving, setUsulanSaving] = useState(false);
  const [usulanError, setUsulanError] = useState('');

  const [formState, setFormState] = useState({
    nomor_lhp: '',
    tanggal_lhp: new Date().toISOString().slice(0, 10),
    tahun_pengawasan: new Date().getFullYear(),
    judul_lhp: '',
    jenis_pengawasan: 'Audit',
    bidang_pelaksana: 'Irban Wilayah I',
    ketua_tim: '',
    anggota_tim: '',
    objek_pengawasan: '',
    sekolah_id: '',
    jenjang_pendidikan: 'SMA',
    kabupaten_kota: 'Kota Kendari',
    link_dokumen_lhp: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const debouncedSearch = useDebouncedValue(search, 250);
  const debouncedTahun = useDebouncedValue(filterTahun, 250);
  const canEdit = canManageDatabase(user.role);
  const canSubmitTl = canSubmitTindakLanjut(user.role);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (usulanModal && !usulanSaving) setUsulanModal(null);
      else if (confirmDelete) setConfirmDelete(null);
      else if (showForm && !saving) setShowForm(false);
      else if (riwayatModal) setRiwayatModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [usulanModal, usulanSaving, confirmDelete, showForm, saving, riwayatModal]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (kabDropdownRef.current && !kabDropdownRef.current.contains(e.target as Node)) {
        setKabDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const reloadLhpDetail = useCallback(async (lhpId: number, opts?: { silent?: boolean }) => {
    const seq = ++detailSeqRef.current;
    if (!opts?.silent) {
      setLoadingDetail(true);
    }
    try {
      const res = await apiFetch<{ lhp: LhpRecord; temuan: any[]; tgr_standalone?: any[] }>(`/lhp/${lhpId}`);
      if (seq !== detailSeqRef.current) return;
      setDetailData(res);
      setRiwayatModal((prev) => {
        if (!prev) return null;
        for (const t of res.temuan) {
          const foundRek = Array.isArray(t.rekomendasi)
            ? t.rekomendasi.find((r: any) => r.id === prev.rekomendasi.id)
            : null;
          if (foundRek) {
            return { temuan: t, rekomendasi: foundRek };
          }
        }
        return prev;
      });
    } catch (err: any) {
      if (seq !== detailSeqRef.current) return;
      setError(err?.message || 'Gagal memuat detail LHP.');
    } finally {
      if (seq === detailSeqRef.current && !opts?.silent) {
        setLoadingDetail(false);
      }
    }
  }, []);

  const loadList = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++listSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const qs = new URLSearchParams({
        search: debouncedSearch,
        tahun: debouncedTahun.trim(),
        kabupaten_kota: filterKab,
        archived: filterArchived,
        sort: sortBy,
        dir: sortDir,
      });
      const lhpRes = await apiFetch<{ data: LhpRecord[] }>(`/lhp?${qs.toString()}`);
      if (seq !== listSeqRef.current) return;
      setRows(lhpRes.data);
    } catch (err: any) {
      if (seq !== listSeqRef.current) return;
      setError(err?.message || 'Gagal memuat database LHP.');
    } finally {
      if (seq === listSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, debouncedTahun, filterKab, filterArchived, sortBy, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, debouncedTahun, filterKab, filterArchived, sortBy, sortDir]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    setExpandedTemuanId(null);
    setRiwayatModal(null);
    setExpandedTlIds([]);
    setUsulanModal(null);
    if (selectedLhpId) {
      reloadLhpDetail(selectedLhpId);
    } else {
      setDetailData(null);
    }
  }, [selectedLhpId, reloadLhpDetail]);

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
      if (showForm || confirmDelete || usulanModal) return;
      loadList({ silent: true });
      if (selectedLhpId) {
        reloadLhpDetail(selectedLhpId, { silent: true });
      }
    }
  );

  function isRekomendasiSesuai(status?: string): boolean {
    const s = String(status || '').trim().toLowerCase();
    return s === 'sesuai dengan rekomendasi' || s === 'sesuai';
  }

  function isTgrRelated(rek: any): boolean {
    if (rek?.tgr) return true;
    const klas = String(rek?.klasifikasi_tindak_lanjut || '').toLowerCase();
    return klas.includes('tgr') || klas.includes('kerugian') || klas.includes('ganti rugi');
  }

  function openRiwayatModal(temuan: any, rekomendasi: any) {
    const tlList = Array.isArray(rekomendasi?.tindak_lanjut) ? rekomendasi.tindak_lanjut : [];
    setRiwayatActiveTab('alur');
    setExpandedTlIds(tlList.length > 0 ? [tlList[0].id] : []);
    setRiwayatModal({ temuan, rekomendasi });
  }

  function toggleTlExpand(tlId: number) {
    setExpandedTlIds((prev) =>
      prev.includes(tlId) ? prev.filter((id) => id !== tlId) : [...prev, tlId]
    );
  }

  function openUsulanModal(lhp: LhpRecord, temuan: any, rekomendasi: any) {
    if (isRekomendasiSesuai(rekomendasi?.status_judgement)) return;
    const tgrMode = isTgrRelated(rekomendasi);
    setUsulanError('');
    setUsulanForm({
      tanggal_tindak_lanjut: new Date().toISOString().slice(0, 10),
      uraian_tindakan: '',
      pihak_menyampaikan: rekomendasi?.pihak_bertanggung_jawab || lhp.objek_pengawasan || '',
      nama_dokumen: tgrMode ? 'Bukti Setor Kasda (STS) & Surat Pengantar' : '',
      jenis_dokumen: tgrMode ? 'Bukti Setor / STS' : 'PDF / Google Drive',
      link_evidence: '',
      include_tgr_setoran: tgrMode && Boolean(rekomendasi?.tgr),
      nomor_bukti_setor: '',
      jumlah_setor: 0,
    });
    setUsulanModal({ lhp, temuan, rekomendasi });
  }

  async function handleSubmitUsulan(e: React.FormEvent) {
    e.preventDefault();
    if (!usulanModal) return;
    setUsulanSaving(true);
    setUsulanError('');
    try {
      const { lhp, temuan, rekomendasi } = usulanModal;
      const shouldIncludeTgr = usulanForm.include_tgr_setoran && Number(usulanForm.jumlah_setor) > 0;
      if (shouldIncludeTgr && !usulanForm.nomor_bukti_setor.trim()) {
        throw new Error('Nomor bukti setor (STS) wajib diisi jika menyertakan setoran TGR.');
      }

      const latestTl = Array.isArray(rekomendasi.tindak_lanjut) ? rekomendasi.tindak_lanjut[0] : null;
      await apiFetch('/tindak-lanjut', {
        method: 'POST',
        body: JSON.stringify({
          rekomendasi_id: rekomendasi.id,
          nama_sekolah: lhp.objek_pengawasan,
          tanggal_tindak_lanjut: usulanForm.tanggal_tindak_lanjut,
          uraian_tindakan: usulanForm.uraian_tindakan,
          pihak_menyampaikan: usulanForm.pihak_menyampaikan,
          link_evidence: usulanForm.link_evidence,
          nama_dokumen: usulanForm.nama_dokumen,
          jenis_dokumen: usulanForm.jenis_dokumen,
          tanggal_dokumen: usulanForm.tanggal_tindak_lanjut,
          riwayat_sebelumnya_id: latestTl?.id ?? null,
          keterangan: shouldIncludeTgr
            ? `Disertai usulan setoran TGR Rp${Number(usulanForm.jumlah_setor).toLocaleString('id-ID')} (${usulanForm.nomor_bukti_setor})`
            : '',
        }),
      });

      if (shouldIncludeTgr) {
        let targetTgrId = rekomendasi.tgr?.id;
        if (!targetTgrId) {
          const baseKerugian = Number(temuan.nilai_temuan) > 0 ? Number(temuan.nilai_temuan) : Number(usulanForm.jumlah_setor);
          const createdTgr = await apiFetch<{ id: number }>('/tgr', {
            method: 'POST',
            body: JSON.stringify({
              rekomendasi_id: rekomendasi.id,
              nilai_kerugian: baseKerugian,
              nilai_harus_dikembalikan: baseKerugian,
              catatan_verifikasi: 'Dibuat dari input usulan tindak lanjut TGR.',
            }),
          });
          targetTgrId = createdTgr.id;
        }
        await apiFetch(`/tgr/${targetTgrId}/setoran`, {
          method: 'POST',
          body: JSON.stringify({
            tanggal_penyetoran: usulanForm.tanggal_tindak_lanjut,
            nomor_bukti_setor: usulanForm.nomor_bukti_setor,
            jumlah_setor: Number(usulanForm.jumlah_setor),
            link_bukti_setor: usulanForm.link_evidence,
            catatan: usulanForm.uraian_tindakan,
          }),
        });
      }

      setUsulanModal(null);
      showToast({
        tone: 'success',
        title: 'Usulan Tindak Lanjut Disimpan',
        message: `Dokumen untuk ${rekomendasi.nomor_rekomendasi} berhasil dicatat dan menunggu telaah.`,
      });
      await Promise.all([reloadLhpDetail(lhp.id), loadList()]);
    } catch (err: any) {
      setUsulanError(err?.message || 'Gagal menyimpan usulan tindak lanjut.');
    } finally {
      setUsulanSaving(false);
    }
  }

  function openAddModal() {
    setEditingLhp(null);
    setFormError('');
    setFormState({
      nomor_lhp: '',
      tanggal_lhp: new Date().toISOString().slice(0, 10),
      tahun_pengawasan: new Date().getFullYear(),
      judul_lhp: '',
      jenis_pengawasan: 'Audit',
      bidang_pelaksana: 'Irban Wilayah I',
      ketua_tim: '',
      anggota_tim: '',
      objek_pengawasan: '',
      sekolah_id: '',
      jenjang_pendidikan: 'SMA',
      kabupaten_kota: 'Kota Kendari',
      link_dokumen_lhp: '',
    });
    setShowForm(true);
  }

  function openEditModal(item: LhpRecord) {
    setEditingLhp(item);
    setFormError('');
    setFormState({
      nomor_lhp: item.nomor_lhp,
      tanggal_lhp: item.tanggal_lhp,
      tahun_pengawasan: item.tahun_pengawasan,
      judul_lhp: item.judul_lhp,
      jenis_pengawasan: item.jenis_pengawasan,
      bidang_pelaksana: item.bidang_pelaksana,
      ketua_tim: item.ketua_tim,
      anggota_tim: item.anggota_tim,
      objek_pengawasan: item.objek_pengawasan,
      sekolah_id: item.sekolah_id ? String(item.sekolah_id) : '',
      jenjang_pendidikan: item.jenjang_pendidikan,
      kabupaten_kota: item.kabupaten_kota,
      link_dokumen_lhp: item.link_dokumen_lhp,
    });
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const payload = {
        ...formState,
        sekolah_id: formState.sekolah_id ? Number(formState.sekolah_id) : null,
      };
      if (editingLhp) {
        await apiFetch(`/lhp/${editingLhp.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/lhp', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setShowForm(false);
      showToast({
        tone: 'success',
        title: editingLhp ? 'LHP Diperbarui' : 'LHP Ditambahkan',
        message: `Nomor LHP ${formState.nomor_lhp} berhasil disimpan.`,
      });
      await loadList();
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan data LHP.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!confirmDelete) return;
    try {
      const deletedNomor = confirmDelete.nomor_lhp;
      await apiFetch(`/lhp/${confirmDelete.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      showToast({
        tone: 'success',
        title: 'LHP Dihapus',
        message: `Data LHP ${deletedNomor} telah dihapus.`,
      });
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Gagal menghapus LHP.');
    }
  }

  // Detail LHP View
  if (selectedLhpId) {
    if (loadingDetail && !detailData) {
      return <div className="p-8 text-sm text-slate-600">Memuat rincian LHP...</div>;
    }
    if (!detailData) {
      return (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => onSelectLhpId(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-800 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Database LHP</span>
          </button>
          <p className="text-sm text-red-700">{error || 'Detail LHP tidak tersedia.'}</p>
        </div>
      );
    }

    const { lhp, temuan, tgr_standalone = [] } = detailData;
    const safeLhpDoc = getSafeExternalUrl(lhp.link_dokumen_lhp);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectLhpId(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0B1F3A] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Database LHP</span>
          </button>
          {safeLhpDoc && (
            <a
              href={safeLhpDoc}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Buka Dokumen LHP</span>
            </a>
          )}
        </div>

        {/* Organized LHP Identity Panel */}
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-2">
            <span className="font-mono font-semibold text-[#0B1F3A]">{lhp.nomor_lhp}</span>
            <span aria-hidden="true">·</span>
            <span>Tahun {lhp.tahun_pengawasan}</span>
            <span aria-hidden="true">·</span>
            <span>{formatDateId(lhp.tanggal_lhp)}</span>
            <span aria-hidden="true">·</span>
            <span>{lhp.bidang_pelaksana}</span>
          </div>
          <h1 className="text-lg font-bold text-slate-900 mb-4">{lhp.judul_lhp}</h1>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100 text-xs">
            <div>
              <p className="text-slate-500">Objek Pengawasan</p>
              <p className="font-semibold text-slate-900 mt-0.5">
                {lhp.objek_pengawasan} ({lhp.jenjang_pendidikan})
              </p>
              <p className="text-slate-600 mt-0.5">{lhp.kabupaten_kota}</p>
            </div>
            <div>
              <p className="text-slate-500">Jenis Pengawasan</p>
              <p className="font-semibold text-slate-900 mt-0.5">{lhp.jenis_pengawasan}</p>
            </div>
            <div>
              <p className="text-slate-500">Tim Pemeriksa</p>
              <p className="font-semibold text-slate-900 mt-0.5">Ketua: {lhp.ketua_tim}</p>
              {lhp.anggota_tim && <p className="text-slate-600 mt-0.5">Anggota: {lhp.anggota_tim}</p>}
            </div>
          </div>
        </div>

        {/* Clickable Temuan List -> Expands Rekomendasi, Status TL, Riwayat TL Icon & Input Usulan Icon */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <h2 className="text-sm font-bold text-slate-900">
              Daftar Temuan pada LHP Ini ({temuan.length} Temuan)
            </h2>
            <p className="text-xs text-slate-500">
              Klik temuan untuk melihat daftar rekomendasi dan status tindak lanjutnya
            </p>
          </div>

          {temuan.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 text-center text-xs text-slate-500">
              Belum ada temuan yang dicatat pada LHP ini.
            </div>
          ) : (
            <div className="space-y-3">
              {temuan.map((t) => {
                const isExpanded = expandedTemuanId === t.id;
                const rekCount = Array.isArray(t.rekomendasi) ? t.rekomendasi.length : 0;
                return (
                  <div
                    key={t.id}
                    className={`bg-white border rounded-lg overflow-hidden transition-colors ${
                      isExpanded ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A]/15' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTemuanId((prev) => (prev === t.id ? null : t.id))}
                      aria-expanded={isExpanded}
                      className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                        isExpanded ? 'bg-slate-50 border-b border-slate-200' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="mt-0.5 text-slate-500 shrink-0">
                            {isExpanded ? <ChevronDown className="w-4 h-4 text-[#0B1F3A]" /> : <ChevronRight className="w-4 h-4" />}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#0B1F3A]">Temuan {t.nomor_temuan}</span>
                              {t.kategori_temuan?.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{t.kategori_temuan.join(', ')}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-blue-700">{rekCount} Rekomendasi</span>
                            </div>
                            <p className="text-sm font-semibold text-slate-900 mt-1.5">{t.uraian_temuan}</p>
                          </div>
                        </div>
                        <span
                          className={`font-mono tabular-nums text-xs font-bold whitespace-nowrap shrink-0 ${
                            Number(t.nilai_temuan) > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatRupiah(t.nilai_temuan)}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="divide-y divide-slate-200">
                        {rekCount === 0 ? (
                          <div className="p-5 text-xs text-slate-500">
                            Belum ada rekomendasi yang tercatat untuk temuan ini.
                          </div>
                        ) : (
                          t.rekomendasi.map((r: any) => {
                            const tlCount = Array.isArray(r.tindak_lanjut) ? r.tindak_lanjut.length : 0;
                            const latestTl = tlCount > 0 ? r.tindak_lanjut[0] : null;
                            const tgrMode = isTgrRelated(r);
                            return (
                              <div key={r.id} className="p-5 space-y-3 hover:bg-slate-50/40 transition-colors">
                                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                                  <div className="space-y-1.5 min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                      <span className="font-mono font-semibold text-[#0B1F3A]">
                                        Rekomendasi {r.nomor_rekomendasi}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>{r.klasifikasi_tindak_lanjut}</span>
                                      <span aria-hidden="true">·</span>
                                      <span>Target: {formatDateId(r.target_penyelesaian)}</span>
                                      {tgrMode && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px]">
                                          <Landmark className="w-3 h-3" />
                                          TGR BOSP
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-sm text-slate-900 leading-relaxed">{r.uraian_rekomendasi}</p>
                                    <p className="text-xs text-slate-600">
                                      Penanggung Jawab: <span className="font-medium text-slate-800">{r.pihak_bertanggung_jawab}</span>
                                    </p>

                                    <div className="flex flex-wrap items-center gap-2 pt-1.5">
                                      <JudgementBadge status={r.status_judgement} />
                                      {latestTl ? (
                                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                                          <EvidenceStatusBadge status={latestTl.status_validasi_dokumen} />
                                          <span className="text-[11px] font-mono text-slate-500">
                                            (v{latestTl.versi_dokumen} · {tlCount} riwayat)
                                          </span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600">
                                          Belum Ada Bukti TL
                                        </span>
                                      )}
                                      {tgrMode && r.tgr && (
                                        <span className="inline-flex items-center gap-1.5 text-[11px]">
                                          <TgrStatusBadge status={r.tgr.status_pengembalian} />
                                          <span className="font-mono tabular-nums text-slate-600">
                                            Sisa {formatRupiah(r.tgr.sisa_kerugian)}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Action Icons: Riwayat TL & Input Usulan TL */}
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openRiwayatModal(t, r)}
                                      title="Lihat Riwayat TL, Temuan, Rekomendasi & Hasil Telaah"
                                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                                    >
                                      <History className="w-3.5 h-3.5" />
                                      <span>Riwayat TL ({tlCount})</span>
                                    </button>
                                    {canSubmitTl && !isRekomendasiSesuai(r.status_judgement) && (
                                      <button
                                        type="button"
                                        onClick={() => openUsulanModal(lhp, t, r)}
                                        title="Input Usulan Tindak Lanjut"
                                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                                          tgrMode
                                            ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs'
                                            : 'bg-[#0B1F3A] hover:bg-[#13325c] text-white'
                                        }`}
                                      >
                                        <FilePlus2 className="w-3.5 h-3.5" />
                                        <span>Input Usulan TL</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* TGR BOSP Terkait (Registrasi Langsung berdasarkan Nomor LHP) */}
        {Array.isArray(tgr_standalone) && tgr_standalone.length > 0 && (
          <div className="bg-white border border-amber-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-amber-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  TGR BOSP Terkait — Registrasi Langsung ({tgr_standalone.length})
                </h2>
              </div>
              <span className="text-xs font-medium text-amber-800">
                Terhubung otomatis melalui Nomor LHP {lhp.nomor_lhp}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Uraian Temuan TGR</th>
                    <th className="px-4 py-2.5 text-right">Wajib Kembali</th>
                    <th className="px-4 py-2.5 text-right">Terverifikasi</th>
                    <th className="px-4 py-2.5 text-right">Sisa TGR</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tgr_standalone.map((tg: any) => (
                    <tr key={tg.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 text-slate-800 max-w-md">{tg.uraian_temuan}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatRupiah(tg.nilai_harus_dikembalikan)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {formatRupiah(tg.total_setoran_terverifikasi)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-800">
                        {formatRupiah(tg.sisa_kerugian)}
                      </td>
                      <td className="px-4 py-2.5">
                        <TgrStatusBadge status={tg.status_pengembalian} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Modal Riwayat TL Interaktif (Temuan, Rekomendasi, Tindak Lanjut & Hasil Telaah) */}
        {riwayatModal && (() => {
          const { temuan: rTemuan, rekomendasi: rRek } = riwayatModal;
          const tlList: any[] = Array.isArray(rRek.tindak_lanjut) ? rRek.tindak_lanjut : [];
          const allTelaah = tlList.flatMap((tl) =>
            (Array.isArray(tl.telaah) ? tl.telaah : []).map((tv: any) => ({
              ...tv,
              tl_versi: tl.versi_dokumen,
              tl_tanggal: tl.tanggal_tindak_lanjut,
              tl_status: tl.status_validasi_dokumen,
            }))
          );
          const tgrMode = isTgrRelated(rRek);
          const tgr = rRek.tgr;
          const allExpanded = tlList.length > 0 && tlList.every((tl) => expandedTlIds.includes(tl.id));

          const statusJudgement = String(rRek.status_judgement || '');
          const isSesuai = isRekomendasiSesuai(statusJudgement);
          const isNeedsFix =
            statusJudgement === 'Belum sesuai dan masih dalam proses tindak lanjut' ||
            statusJudgement === 'Tidak dapat ditindaklanjuti';

          const tgrWajib = Number(tgr?.nilai_harus_dikembalikan ?? rTemuan.nilai_temuan ?? 0);
          const tgrVerif = Number(tgr?.total_setoran_terverifikasi ?? 0);
          const tgrSisa = Number(tgr?.sisa_kerugian ?? tgrWajib);
          const tgrPct = tgrWajib > 0 ? Math.min(100, Math.round((tgrVerif / tgrWajib) * 100)) : 0;

          return (
            <div
              className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
              onClick={() => setRiwayatModal(null)}
            >
              <div
                className="bg-white rounded-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Interactive Navy Header */}
                <div className="px-6 py-4 bg-gradient-to-r from-[#0B1F3A] via-[#122E54] to-[#173B6B] text-white shrink-0">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-white/15 text-white font-mono font-bold text-xs">
                          <History className="w-3.5 h-3.5 text-amber-300" />
                          {rRek.nomor_rekomendasi}
                        </span>
                        <span className="text-xs text-blue-100/90 font-medium">
                          {rRek.klasifikasi_tindak_lanjut}
                        </span>
                        {tgrMode && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/40 text-amber-200 font-semibold text-[11px]">
                            <Landmark className="w-3 h-3" />
                            TGR BOSP
                          </span>
                        )}
                      </div>
                      <h3 className="text-base sm:text-lg font-bold tracking-tight text-white">
                        Riwayat Tindak Lanjut &amp; Hasil Telaah
                      </h3>
                      <p className="text-xs text-blue-100/80 truncate">
                        {lhp.nomor_lhp} · {lhp.objek_pengawasan} ({lhp.kabupaten_kota})
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="hidden sm:block">
                        <JudgementBadge status={rRek.status_judgement} />
                      </div>
                      <button
                        type="button"
                        onClick={() => setRiwayatModal(null)}
                        aria-label="Tutup modal riwayat"
                        className="p-1.5 rounded-lg text-blue-100 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {/* Interactive 4-Step Resolution Stepper */}
                  <div className="mt-4 pt-3.5 border-t border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('alur')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-left transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                      <div className="min-w-0">
                        <span className="block text-blue-200 text-[10px] uppercase tracking-wider">1. Temuan</span>
                        <span className="font-mono font-semibold text-white truncate block">{rTemuan.nomor_temuan}</span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('alur')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-left transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                      <div className="min-w-0">
                        <span className="block text-blue-200 text-[10px] uppercase tracking-wider">2. Rekomendasi</span>
                        <span className="font-semibold text-white truncate block">{rRek.nomor_rekomendasi}</span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('alur')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-left transition-colors cursor-pointer"
                    >
                      {tlList.length > 0 ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-300 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <span className="block text-blue-200 text-[10px] uppercase tracking-wider">3. Tindak Lanjut</span>
                        <span className="font-semibold text-white truncate block">
                          {tlList.length > 0 ? `${tlList.length} Versi Dikirim` : 'Menunggu TL'}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('telaah')}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-left transition-colors cursor-pointer"
                    >
                      {isSesuai ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                      ) : isNeedsFix ? (
                        <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-blue-200 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <span className="block text-blue-200 text-[10px] uppercase tracking-wider">4. Hasil Telaah</span>
                        <span className="font-semibold text-white truncate block">
                          {allTelaah.length > 0 ? `${allTelaah.length} Telaah` : 'Belum Ditelaah'}
                        </span>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Interactive Tab Bar */}
                <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('alur')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        riwayatActiveTab === 'alur'
                          ? 'bg-[#0B1F3A] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Alur &amp; Timeline TL ({tlList.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRiwayatActiveTab('telaah')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        riwayatActiveTab === 'telaah'
                          ? 'bg-[#0B1F3A] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Fokus Hasil Telaah ({allTelaah.length})</span>
                    </button>
                    {tgrMode && (
                      <button
                        type="button"
                        onClick={() => setRiwayatActiveTab('tgr')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          riwayatActiveTab === 'tgr'
                            ? 'bg-amber-600 text-white shadow-xs'
                            : 'text-amber-900 bg-amber-100/70 hover:bg-amber-100'
                        }`}
                      >
                        <Landmark className="w-3.5 h-3.5" />
                        <span>Pemulihan TGR BOSP</span>
                      </button>
                    )}
                  </div>

                  {riwayatActiveTab === 'alur' && tlList.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTlIds(allExpanded ? [] : tlList.map((tl) => tl.id))
                      }
                      className="text-[11px] font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                    >
                      {allExpanded ? 'Ringkas Semua Versi' : 'Buka Semua Versi'}
                    </button>
                  )}
                </div>

                {/* Scrollable Body */}
                <div className="p-6 space-y-5 overflow-y-auto flex-1 text-xs bg-slate-50/40">
                  {riwayatActiveTab === 'alur' && (
                    <>
                      {/* Side-by-side Interactive Context: Temuan & Rekomendasi */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        <div className="p-4 rounded-xl bg-white border border-slate-200 border-l-4 border-l-slate-700 shadow-2xs space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Temuan {rTemuan.nomor_temuan}
                            </span>
                            <span className="font-mono tabular-nums font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                              {formatRupiah(rTemuan.nilai_temuan)}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-slate-900 leading-relaxed">
                            {rTemuan.uraian_temuan}
                          </p>
                          {rTemuan.kategori_temuan?.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {rTemuan.kategori_temuan.map((kat: string, idx: number) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium"
                                >
                                  {kat}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="p-4 rounded-xl bg-white border border-slate-200 border-l-4 border-l-blue-700 shadow-2xs space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-blue-800">
                              Rekomendasi {rRek.nomor_rekomendasi}
                            </span>
                            <JudgementBadge status={rRek.status_judgement} />
                          </div>
                          <p className="text-sm text-slate-900 leading-relaxed">{rRek.uraian_rekomendasi}</p>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-600 border-t border-slate-100">
                            <span className="inline-flex items-center gap-1">
                              <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                              PJ: <strong className="text-slate-800">{rRek.pihak_bertanggung_jawab}</strong>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" />
                              Target: <strong className="text-slate-800">{formatDateId(rRek.target_penyelesaian)}</strong>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Interactive Vertical Timeline */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                            Timeline Tindak Lanjut &amp; Hasil Telaah ({tlList.length})
                          </h4>
                          <span className="text-[11px] text-slate-500">
                            Klik kartu versi untuk melihat/menutup rincian &amp; hasil telaah
                          </span>
                        </div>

                        {tlList.length === 0 ? (
                          <div className="p-8 text-center bg-white border border-dashed border-slate-300 rounded-xl space-y-3">
                            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
                            <div className="space-y-1">
                              <p className="text-sm font-semibold text-slate-700">
                                Belum Ada Penyampaian Tindak Lanjut
                              </p>
                              <p className="text-xs text-slate-500">
                                Usulan tindak lanjut dan bukti dukung yang diajukan akan muncul secara kronologis di sini.
                              </p>
                            </div>
                            {canSubmitTl && !isSesuai && (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetTemuan = rTemuan;
                                  const targetRek = rRek;
                                  setRiwayatModal(null);
                                  openUsulanModal(lhp, targetTemuan, targetRek);
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#13325c] cursor-pointer"
                              >
                                <FilePlus2 className="w-3.5 h-3.5" />
                                <span>Input Usulan TL Pertama</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="relative pl-6 space-y-3 before:content-[''] before:absolute before:left-[11px] before:top-4 before:bottom-4 before:w-0.5 before:bg-slate-200">
                            {tlList.map((tl: any, index: number) => {
                              const isExpanded = expandedTlIds.includes(tl.id);
                              const safeEv = getSafeExternalUrl(tl.link_evidence);
                              const tlTelaah: any[] = Array.isArray(tl.telaah) ? tl.telaah : [];
                              const validStatus = String(tl.status_validasi_dokumen || '');
                              const isValid = validStatus === 'Tervalidasi';
                              const isRejected = validStatus === 'Perlu Perbaikan' || validStatus === 'Ditolak';

                              return (
                                <div key={tl.id} className="relative">
                                  {/* Timeline Node Dot */}
                                  <span
                                    className={`absolute -left-6 top-4 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-slate-50 ${
                                      isValid
                                        ? 'bg-emerald-600 text-white'
                                        : isRejected
                                        ? 'bg-red-600 text-white'
                                        : 'bg-amber-500 text-white'
                                    }`}
                                  >
                                    {isValid ? (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    ) : isRejected ? (
                                      <AlertCircle className="w-3.5 h-3.5" />
                                    ) : (
                                      <Clock className="w-3.5 h-3.5" />
                                    )}
                                  </span>

                                  <div
                                    className={`bg-white border rounded-xl overflow-hidden transition-all ${
                                      isExpanded
                                        ? 'border-[#0B1F3A]/40 shadow-sm ring-1 ring-[#0B1F3A]/10'
                                        : 'border-slate-200 hover:border-slate-300'
                                    }`}
                                  >
                                    {/* Clickable Accordion Header */}
                                    <button
                                      type="button"
                                      onClick={() => toggleTlExpand(tl.id)}
                                      aria-expanded={isExpanded}
                                      className="w-full text-left px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer"
                                    >
                                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                                        <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-[#0B1F3A] text-white">
                                          v{tl.versi_dokumen}
                                        </span>
                                        {index === 0 && (
                                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-semibold text-[10px]">
                                            Terbaru
                                          </span>
                                        )}
                                        <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
                                        <span className="text-slate-600 font-medium">
                                          {formatDateId(tl.tanggal_tindak_lanjut)}
                                        </span>
                                        <span aria-hidden="true" className="text-slate-300">·</span>
                                        <span className="text-slate-700 truncate max-w-[200px]">
                                          {tl.pihak_menyampaikan}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2.5 shrink-0">
                                        <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                          {tlTelaah.length} Hasil Telaah
                                        </span>
                                        {isExpanded ? (
                                          <ChevronDown className="w-4 h-4 text-[#0B1F3A]" />
                                        ) : (
                                          <ChevronRight className="w-4 h-4 text-slate-400" />
                                        )}
                                      </div>
                                    </button>

                                    {/* Expanded Detail Body */}
                                    {isExpanded && (
                                      <div className="px-4 pb-4 pt-3 border-t border-slate-100 space-y-3.5 bg-white">
                                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1">
                                          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 block">
                                            Uraian Tindak Lanjut
                                          </span>
                                          <p className="text-slate-800 leading-relaxed text-xs sm:text-sm">
                                            {tl.uraian_tindakan}
                                          </p>
                                        </div>

                                        {safeEv && (
                                          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-blue-50/50 border border-blue-200/70">
                                            <div className="flex items-center gap-2 min-w-0">
                                              <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                                              <div className="min-w-0">
                                                <p className="font-semibold text-slate-900 truncate">
                                                  {tl.nama_dokumen || 'Dokumen Bukti Dukung TL'}
                                                </p>
                                                <p className="text-[11px] text-slate-500">
                                                  {tl.jenis_dokumen || 'Tautan Eksternal'}
                                                </p>
                                              </div>
                                            </div>
                                            <a
                                              href={safeEv}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-blue-800 hover:bg-blue-50 font-semibold text-xs shrink-0"
                                            >
                                              <ExternalLink className="w-3.5 h-3.5" />
                                              <span>Buka Bukti</span>
                                            </a>
                                          </div>
                                        )}

                                        <div className="space-y-2">
                                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                                            <FileCheck2 className="w-3.5 h-3.5 text-[#0B1F3A]" />
                                            <span>Hasil Telaah Tim Pemeriksa ({tlTelaah.length})</span>
                                          </p>
                                          {tlTelaah.length === 0 ? (
                                            <div className="p-3 rounded-lg bg-amber-50/60 border border-amber-200/70 text-amber-900 flex items-center gap-2">
                                              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                                              <span>Menunggu proses telaah dan verifikasi dari Tim Pemeriksa.</span>
                                            </div>
                                          ) : (
                                            <div className="space-y-2">
                                              {tlTelaah.map((tv: any) => (
                                                <div
                                                  key={tv.id}
                                                  className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                                                >
                                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <span className="font-bold text-slate-900">
                                                      {tv.nama_tim_pemeriksa}
                                                    </span>
                                                    <span className="font-mono text-[11px] text-slate-500">
                                                      {formatDateId(tv.tanggal_verifikasi)}
                                                    </span>
                                                  </div>
                                                  <p className="text-slate-800 leading-relaxed">
                                                    {tv.uraian_hasil_telaah}
                                                  </p>
                                                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                                    <span
                                                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                                        tv.kesesuaian_substansi === 'Sesuai'
                                                          ? 'bg-emerald-100 text-emerald-800'
                                                          : 'bg-amber-100 text-amber-900'
                                                      }`}
                                                    >
                                                      Substansi: {tv.kesesuaian_substansi}
                                                    </span>
                                                    <span
                                                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                                        tv.kecukupan_bukti === 'Cukup' || tv.kecukupan_bukti === 'Memadai'
                                                          ? 'bg-emerald-100 text-emerald-800'
                                                          : 'bg-amber-100 text-amber-900'
                                                      }`}
                                                    >
                                                      Bukti: {tv.kecukupan_bukti}
                                                    </span>
                                                  </div>
                                                  {(tv.kekurangan_dokumen || tv.catatan_verifikasi) && (
                                                    <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200/80 space-y-0.5">
                                                      {tv.kekurangan_dokumen && (
                                                        <p>
                                                          <strong className="text-red-700">Kekurangan:</strong>{' '}
                                                          {tv.kekurangan_dokumen}
                                                        </p>
                                                      )}
                                                      {tv.catatan_verifikasi && (
                                                        <p>
                                                          <strong className="text-slate-700">Catatan:</strong>{' '}
                                                          {tv.catatan_verifikasi}
                                                        </p>
                                                      )}
                                                    </div>
                                                  )}
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {riwayatActiveTab === 'telaah' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-[11px] text-slate-500 block">Status Judgement Saat Ini</span>
                          <div className="mt-1.5">
                            <JudgementBadge status={rRek.status_judgement} />
                          </div>
                        </div>
                        <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-[11px] text-slate-500 block">Total Catatan Telaah</span>
                          <span className="font-mono text-lg font-bold text-[#0B1F3A] mt-0.5 block">
                            {allTelaah.length}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-[11px] text-slate-500 block">Versi TL Diajukan</span>
                          <span className="font-mono text-lg font-bold text-[#0B1F3A] mt-0.5 block">
                            {tlList.length}
                          </span>
                        </div>
                      </div>

                      {allTelaah.length === 0 ? (
                        <div className="p-8 text-center bg-white border border-dashed border-slate-300 rounded-xl space-y-2">
                          <FileCheck2 className="w-8 h-8 text-slate-300 mx-auto" />
                          <p className="text-sm font-semibold text-slate-700">Belum Ada Hasil Telaah</p>
                          <p className="text-xs text-slate-500">
                            Hasil telaah Tim Pemeriksa akan ditampilkan terstruktur di tab ini setelah dokumen tindak lanjut diverifikasi.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {allTelaah.map((tv: any) => (
                            <div
                              key={tv.id}
                              className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-[#0B1F3A] text-white text-[11px]">
                                    TL v{tv.tl_versi}
                                  </span>
                                  <span className="font-bold text-slate-900">{tv.nama_tim_pemeriksa}</span>
                                </div>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {formatDateId(tv.tanggal_verifikasi)}
                                </span>
                              </div>
                              <p className="text-slate-800 leading-relaxed text-xs sm:text-sm">
                                {tv.uraian_hasil_telaah}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <span
                                  className={`px-2.5 py-0.5 rounded text-[11px] font-semibold ${
                                    tv.kesesuaian_substansi === 'Sesuai'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  Kesesuaian Substansi: {tv.kesesuaian_substansi}
                                </span>
                                <span
                                  className={`px-2.5 py-0.5 rounded text-[11px] font-semibold ${
                                    tv.kecukupan_bukti === 'Cukup' || tv.kecukupan_bukti === 'Memadai'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  Kecukupan Bukti: {tv.kecukupan_bukti}
                                </span>
                              </div>
                              {(tv.kekurangan_dokumen || tv.catatan_verifikasi) && (
                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-1">
                                  {tv.kekurangan_dokumen && (
                                    <p>
                                      <strong className="text-red-700">Kekurangan Dokumen:</strong>{' '}
                                      {tv.kekurangan_dokumen}
                                    </p>
                                  )}
                                  {tv.catatan_verifikasi && (
                                    <p>
                                      <strong className="text-slate-800">Catatan Verifikasi:</strong>{' '}
                                      {tv.catatan_verifikasi}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {riwayatActiveTab === 'tgr' && tgrMode && (
                    <div className="p-5 rounded-xl bg-gradient-to-br from-amber-50 via-white to-amber-50/70 border border-amber-300 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center">
                            <Landmark className="w-4 h-4" />
                          </div>
                          <div>
                            <h4 className="font-bold text-amber-950 text-sm">Pemulihan TGR BOSP</h4>
                            <p className="text-[11px] text-amber-800">
                              Rekapitulasi pengembalian kerugian daerah untuk rekomendasi {rRek.nomor_rekomendasi}
                            </p>
                          </div>
                        </div>
                        {tgr && <TgrStatusBadge status={tgr.status_pengembalian} />}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
                        <div className="p-3 rounded-lg bg-white border border-amber-200">
                          <span className="text-[11px] font-sans text-slate-500 block">Wajib Dikembalikan</span>
                          <strong className="text-sm text-slate-900">{formatRupiah(tgrWajib)}</strong>
                        </div>
                        <div className="p-3 rounded-lg bg-white border border-emerald-200">
                          <span className="text-[11px] font-sans text-slate-500 block">Terverifikasi Sah</span>
                          <strong className="text-sm text-emerald-700">{formatRupiah(tgrVerif)}</strong>
                        </div>
                        <div className="p-3 rounded-lg bg-white border border-red-200">
                          <span className="text-[11px] font-sans text-slate-500 block">Sisa Kerugian</span>
                          <strong className="text-sm text-red-700">{formatRupiah(tgrSisa)}</strong>
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] font-semibold text-amber-900 mb-1.5">
                          <span>Progres Pemulihan TGR</span>
                          <span className="font-mono">{tgrPct}%</span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-amber-200/70 overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 rounded-full transition-all"
                            style={{ width: `${tgrPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Sticky Interactive Footer */}
                <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <span className="text-[11px] text-slate-500">
                    {tlList.length > 0
                      ? `Terakhir diperbarui: ${formatDateId(tlList[0].tanggal_tindak_lanjut)}`
                      : 'Belum ada riwayat tindak lanjut tercatat'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRiwayatModal(null)}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Tutup
                    </button>
                    {canSubmitTl && !isSesuai && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetTemuan = rTemuan;
                          const targetRek = rRek;
                          setRiwayatModal(null);
                          openUsulanModal(lhp, targetTemuan, targetRek);
                        }}
                        className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg text-white cursor-pointer ${
                          tgrMode ? 'bg-amber-600 hover:bg-amber-700' : 'bg-[#0B1F3A] hover:bg-[#13325c]'
                        }`}
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>Input Usulan TL</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Modal Input Usulan Tindak Lanjut (with Enhanced TGR BOSP Design) */}
        {usulanModal && (() => {
          const tgrMode = isTgrRelated(usulanModal.rekomendasi);
          const tgr = usulanModal.rekomendasi.tgr;
          const totalWajib = tgr?.nilai_harus_dikembalikan ?? usulanModal.temuan.nilai_temuan ?? 0;
          const sudahVerif = tgr?.total_setoran_terverifikasi ?? 0;
          const sisaSaatIni = tgr?.sisa_kerugian ?? totalWajib;
          const pctRecovery = totalWajib > 0 ? Math.min(100, Math.round((sudahVerif / totalWajib) * 100)) : 0;

          return (
            <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
                <div
                  className={`px-6 py-4 border-b flex items-center justify-between sticky top-0 z-10 ${
                    tgrMode
                      ? 'bg-gradient-to-r from-[#0B1F3A] to-[#163A66] text-white border-white/10'
                      : 'bg-white text-slate-900 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {tgrMode ? (
                      <Landmark className="w-5 h-5 text-amber-300 shrink-0" />
                    ) : (
                      <ClipboardList className="w-5 h-5 text-[#0B1F3A] shrink-0" />
                    )}
                    <div>
                      <h3 className="text-base font-bold">
                        {tgrMode ? 'Input Usulan Tindak Lanjut TGR BOSP' : 'Input Usulan Tindak Lanjut'}
                      </h3>
                      <p className={`text-[11px] ${tgrMode ? 'text-blue-200' : 'text-slate-500'}`}>
                        {usulanModal.lhp.nomor_lhp} · {usulanModal.rekomendasi.nomor_rekomendasi}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUsulanModal(null)}
                    className={`${tgrMode ? 'text-blue-200 hover:text-white' : 'text-slate-400 hover:text-slate-700'} cursor-pointer`}
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmitUsulan} className="p-6 space-y-4 text-xs">
                  {usulanError && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">{usulanError}</div>
                  )}

                  {/* Identitas LHP + Temuan + Rekomendasi Ringkas */}
                  <div className="grid grid-cols-1 gap-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 block">
                          Identitas LHP
                        </span>
                        <span className="font-mono font-semibold text-[#0B1F3A]">
                          {usulanModal.lhp.nomor_lhp}
                        </span>{' '}
                        · <span className="font-medium text-slate-800">{usulanModal.lhp.objek_pengawasan}</span>{' '}
                        <span className="text-slate-500">({usulanModal.lhp.kabupaten_kota})</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        TA {usulanModal.lhp.tahun_pengawasan}
                      </span>
                    </div>

                    <div className="border-b border-slate-200 pb-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 block">
                        Temuan ({usulanModal.temuan.nomor_temuan})
                      </span>
                      <p className="text-slate-800 font-medium mt-0.5">{usulanModal.temuan.uraian_temuan}</p>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Rekomendasi ({usulanModal.rekomendasi.nomor_rekomendasi})
                        </span>
                        <JudgementBadge status={usulanModal.rekomendasi.status_judgement} />
                      </div>
                      <p className="text-slate-900 mt-0.5">{usulanModal.rekomendasi.uraian_rekomendasi}</p>
                    </div>
                  </div>

                  {/* Tampilan Menarik Khusus Usulan Tuntutan Ganti Rugi (TGR) */}
                  {tgrMode && (
                    <div className="rounded-xl border border-amber-300 bg-gradient-to-br from-amber-50 via-white to-amber-50/70 p-4 space-y-3 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
                            <Wallet className="w-4 h-4" />
                          </div>
                          <div>
                            <p className="font-bold text-amber-950 text-xs">
                              Pemulihan Kerugian Daerah / TGR BOSP
                            </p>
                            <p className="text-[11px] text-amber-800">
                              Setoran pengembalian akan diverifikasi Tim Pemeriksa sebelum mengurangi sisa TGR
                            </p>
                          </div>
                        </div>
                        {tgr && <TgrStatusBadge status={tgr.status_pengembalian} />}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="p-2.5 rounded-lg bg-white border border-amber-200/80">
                          <span className="text-[11px] text-slate-500 block">Nilai Kewajiban TGR</span>
                          <span className="font-mono tabular-nums font-bold text-slate-900 text-sm">
                            {formatRupiah(totalWajib)}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white border border-emerald-200/80">
                          <span className="text-[11px] text-slate-500 block">Telah Terverifikasi</span>
                          <span className="font-mono tabular-nums font-bold text-emerald-700 text-sm">
                            {formatRupiah(sudahVerif)}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white border border-red-200/80">
                          <span className="text-[11px] text-slate-500 block">Sisa Belum Pulih</span>
                          <span className="font-mono tabular-nums font-bold text-red-700 text-sm">
                            {formatRupiah(sisaSaatIni)}
                          </span>
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-amber-900 font-medium mb-1">
                          <span>Progres Pemulihan Terverifikasi</span>
                          <span className="font-mono tabular-nums">{pctRecovery}%</span>
                        </div>
                        <div className="w-full h-2 bg-amber-200/60 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 transition-all"
                            style={{ width: `${pctRecovery}%` }}
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 pt-1 text-amber-950 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={usulanForm.include_tgr_setoran}
                          onChange={(e) =>
                            setUsulanForm((s) => ({ ...s, include_tgr_setoran: e.target.checked }))
                          }
                        />
                        <span>Sertakan rincian bukti setor / STS pengembalian TGR BOSP</span>
                      </label>

                      {usulanForm.include_tgr_setoran && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block font-medium text-amber-950 mb-1">
                              Nomor Bukti Setor (STS / Kasda) *
                            </label>
                            <input
                              type="text"
                              required
                              value={usulanForm.nomor_bukti_setor}
                              onChange={(e) =>
                                setUsulanForm((s) => ({ ...s, nomor_bukti_setor: e.target.value }))
                              }
                              placeholder="STS-2026-..."
                              className="w-full px-3 py-2 border border-amber-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-amber-950 mb-1">
                              Nominal Disetor (Rp) *
                            </label>
                            <RupiahInput
                              required
                              min={1}
                              value={usulanForm.jumlah_setor}
                              onChange={(val) =>
                                setUsulanForm((s) => ({ ...s, jumlah_setor: val }))
                              }
                              placeholder="Contoh: 5.000.000"
                              className="border-amber-300"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Form Usulan Tindak Lanjut */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Tanggal Pengusulan *</label>
                      <input
                        type="date"
                        required
                        value={usulanForm.tanggal_tindak_lanjut}
                        onChange={(e) =>
                          setUsulanForm((s) => ({ ...s, tanggal_tindak_lanjut: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Pihak yang Mengusulkan *</label>
                      <input
                        type="text"
                        required
                        value={usulanForm.pihak_menyampaikan}
                        onChange={(e) =>
                          setUsulanForm((s) => ({ ...s, pihak_menyampaikan: e.target.value }))
                        }
                        placeholder="Kepala Sekolah / Bendahara BOSP"
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Deskripsi Usulan Tindak Lanjut *
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={usulanForm.uraian_tindakan}
                      onChange={(e) => setUsulanForm((s) => ({ ...s, uraian_tindakan: e.target.value }))}
                      placeholder={
                        tgrMode
                          ? 'Jelaskan penyetoran pengembalian kerugian daerah/TGR BOSP ke Kasda...'
                          : 'Jelaskan langkah perbaikan dan tindak lanjut yang diusulkan...'
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Nama Dokumen Bukti Dukung *</label>
                      <input
                        type="text"
                        required
                        value={usulanForm.nama_dokumen}
                        onChange={(e) => setUsulanForm((s) => ({ ...s, nama_dokumen: e.target.value }))}
                        placeholder="Contoh: Surat Tindak Lanjut & SPJ / STS"
                        className="w-full px-3 py-2 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Jenis Dokumen</label>
                      <select
                        value={usulanForm.jenis_dokumen}
                        onChange={(e) => setUsulanForm((s) => ({ ...s, jenis_dokumen: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="PDF / Google Drive">PDF / Google Drive</option>
                        <option value="Bukti Setor / STS">Bukti Setor / STS</option>
                        <option value="SK / Surat Resmi">SK / Surat Resmi</option>
                        <option value="SPJ & BKU">SPJ & BKU</option>
                        <option value="Dokumentasi Fisik">Dokumentasi Fisik</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Link Bukti Dukung (Google Drive / Tautan Resmi) *
                    </label>
                    <input
                      type="url"
                      required
                      value={usulanForm.link_evidence}
                      onChange={(e) => setUsulanForm((s) => ({ ...s, link_evidence: e.target.value }))}
                      placeholder="https://drive.google.com/file/d/..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setUsulanModal(null)}
                      className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={usulanSaving}
                      className={`px-4 py-2 font-semibold rounded-md text-white disabled:opacity-60 cursor-pointer ${
                        tgrMode ? 'bg-amber-600 hover:bg-amber-700' : 'bg-[#0B1F3A] hover:bg-[#13325c]'
                      }`}
                    >
                      {usulanSaving ? 'Mengirim Usulan...' : 'Simpan Usulan Tindak Lanjut'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
      </div>
    );
  }

  // Main Table View
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const pagedRows = rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Database Laporan Hasil Pengawasan (LHP)</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Pengelolaan identitas LHP Dana BOSP pada SMA, SMK, dan SLB Provinsi Sulawesi Tenggara.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah LHP Baru</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor LHP, sekolah, judul, atau ketua tim..."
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

        <select
          value={filterArchived}
          onChange={(e) => setFilterArchived(e.target.value as '0' | '1')}
          className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
        >
          <option value="0">LHP Aktif</option>
          <option value="1">Arsip LHP</option>
        </select>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>
      )}

      {/* Table with Frozen Navy Header + Subtle Borders */}
      <div className="bg-white border border-slate-200/90 rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[65vh]">
          <table className="w-full text-left border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="text-white">
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  <button
                    type="button"
                    onClick={() => {
                      setSortBy('nomor_lhp');
                      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                    }}
                    className="hover:text-blue-200 cursor-pointer"
                  >
                    Laporan Hasil Pengawasan
                  </button>
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Ketua Tim Pemeriksa
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Objek Pengawasan
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Status Tindak Lanjut
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Memuat data LHP...
                  </td>
                </tr>
              ) : pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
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
                          onClick={() => onSelectLhpId(item.id)}
                          className="font-mono tabular-nums font-semibold text-blue-800 hover:underline text-left cursor-pointer"
                        >
                          {item.nomor_lhp}
                        </button>
                        <p className="font-medium text-slate-900 line-clamp-2 mt-0.5">{item.judul_lhp}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-800 font-medium whitespace-nowrap border-b border-r border-slate-200/70">
                        {item.ketua_tim || '-'}
                      </td>
                      <td className="py-3 px-4 border-b border-r border-slate-200/70">
                        <p className="font-medium text-slate-900">
                          {item.objek_pengawasan}{' '}
                          <span className="text-slate-500 font-normal">({item.jenjang_pendidikan})</span>
                        </p>
                        <p className="text-[11px] text-slate-500">{item.kabupaten_kota}</p>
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
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onSelectLhpId(item.id)}
                            title="Lihat Detail LHP"
                            className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Ubah LHP"
                              className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {isAdmin(user) && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(item)}
                              title="Hapus LHP"
                              className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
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
              Menampilkan {pagedRows.length} dari {rows.length} LHP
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

      {/* Add / Edit LHP Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingLhp ? 'Perbarui Data LHP' : 'Tambah Laporan Hasil Pengawasan (LHP)'}
              </h3>
              <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formError}</div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Nomor LHP *</label>
                  <input
                    type="text"
                    required
                    value={formState.nomor_lhp}
                    onChange={(e) => setFormState((s) => ({ ...s, nomor_lhp: e.target.value }))}
                    placeholder="700.1.2.1/001/INSP-SULTRA/2026"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tanggal LHP *</label>
                  <input
                    type="date"
                    required
                    value={formState.tanggal_lhp}
                    onChange={(e) => setFormState((s) => ({ ...s, tanggal_lhp: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tahun Pengawasan *</label>
                  <input
                    type="number"
                    required
                    value={formState.tahun_pengawasan}
                    onChange={(e) => setFormState((s) => ({ ...s, tahun_pengawasan: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Jenis Pengawasan</label>
                  <select
                    value={formState.jenis_pengawasan}
                    onChange={(e) => setFormState((s) => ({ ...s, jenis_pengawasan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {!JENIS_PENGAWASAN_OPTIONS.includes(formState.jenis_pengawasan as any) && formState.jenis_pengawasan && (
                      <option value={formState.jenis_pengawasan}>{formState.jenis_pengawasan}</option>
                    )}
                    {JENIS_PENGAWASAN_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Bidang Pelaksana</label>
                  <select
                    value={formState.bidang_pelaksana}
                    onChange={(e) => setFormState((s) => ({ ...s, bidang_pelaksana: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Irban Wilayah I">Irban Wilayah I</option>
                    <option value="Irban Wilayah II">Irban Wilayah II</option>
                    <option value="Irban Wilayah III">Irban Wilayah III</option>
                    <option value="Irban IV">Irban IV</option>
                    <option value="Irban Investigasi">Irban Investigasi</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Judul LHP *</label>
                <input
                  type="text"
                  required
                  value={formState.judul_lhp}
                  onChange={(e) => setFormState((s) => ({ ...s, judul_lhp: e.target.value }))}
                  placeholder="Laporan Hasil Audit Pengelolaan Dana BOSP..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Objek Pengawasan (Nama Sekolah) *</label>
                <input
                  type="text"
                  required
                  value={formState.objek_pengawasan}
                  onChange={(e) => setFormState((s) => ({ ...s, objek_pengawasan: e.target.value }))}
                  placeholder="Contoh: SMAN 1 Kendari"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Jenjang Pendidikan</label>
                  <select
                    value={formState.jenjang_pendidikan}
                    onChange={(e) => setFormState((s) => ({ ...s, jenjang_pendidikan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="SMA">SMA</option>
                    <option value="SMK">SMK</option>
                    <option value="SLB">SLB</option>
                    <option value="SMA/SMK/SLB">SMA/SMK/SLB</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kabupaten / Kota *</label>
                  <select
                    value={formState.kabupaten_kota}
                    onChange={(e) => setFormState((s) => ({ ...s, kabupaten_kota: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {KABUPATEN_SULTRA.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Ketua Tim Pemeriksa</label>
                  <input
                    type="text"
                    value={formState.ketua_tim}
                    onChange={(e) => setFormState((s) => ({ ...s, ketua_tim: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Anggota Tim Pemeriksa</label>
                  <input
                    type="text"
                    value={formState.anggota_tim}
                    onChange={(e) => setFormState((s) => ({ ...s, anggota_tim: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Link Dokumen LHP (Google Drive / Repositori Resmi)
                </label>
                <input
                  type="url"
                  value={formState.link_dokumen_lhp}
                  onChange={(e) => setFormState((s) => ({ ...s, link_dokumen_lhp: e.target.value }))}
                  placeholder="https://drive.google.com/file/d/..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Data LHP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Konfirmasi Penghapusan LHP</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Apakah Anda yakin ingin menghapus permanen LHP{' '}
              <span className="font-mono font-semibold text-slate-900">{confirmDelete.nomor_lhp}</span>? Seluruh
              temuan, rekomendasi, dan riwayat tindak lanjut terkait akan terhapus. Pertimbangkan menggunakan fitur{' '}
              <strong>Arsipkan LHP</strong> agar riwayat pemeriksaan tetap terjaga.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-md text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirmed}
                className="px-4 py-2 text-xs bg-red-700 text-white font-semibold rounded-md hover:bg-red-800 cursor-pointer"
              >
                Ya, Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
