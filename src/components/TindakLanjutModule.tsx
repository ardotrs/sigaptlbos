import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  Edit3,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  History,
  Search,
  X,
} from 'lucide-react';
import {
  apiFetch,
  canSubmitTindakLanjut,
  formatDateId,
  formatRupiah,
  getSafeExternalUrl,
} from '../lib/api';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useRealtimeRefresh } from '../lib/realtime';
import type { AuthUser, ReferensiSekolah, RekomendasiRecord, TindakLanjutRecord } from '../types';
import { EvidenceStatusBadge, JudgementBadge } from './StatusIndicator';
import { useToast } from './ToastProvider';

interface TindakLanjutModuleProps {
  user: AuthUser;
}

const HASIL_TELAAH_FILTER_OPTIONS = [
  { value: 'BELUM_TL', label: 'Belum Ada TL' },
  { value: 'Menunggu Telaah', label: 'Menunggu Telaah' },
  { value: 'Tervalidasi', label: 'Tervalidasi' },
  { value: 'Perlu Perbaikan', label: 'Perlu Perbaikan' },
  { value: 'Ditolak', label: 'Ditolak' },
] as const;

const JUDGEMENT_FILTER_OPTIONS = [
  { value: 'Sesuai dengan rekomendasi', label: 'Sesuai dengan rekomendasi' },
  { value: 'Belum sesuai dan masih dalam proses tindak lanjut', label: 'Belum sesuai & dalam proses' },
  { value: 'Belum ditindaklanjuti', label: 'Belum ditindaklanjuti' },
  { value: 'Tidak dapat ditindaklanjuti', label: 'Tidak dapat ditindaklanjuti' },
] as const;

export function TindakLanjutModule({ user }: TindakLanjutModuleProps) {
  const [rekList, setRekList] = useState<RekomendasiRecord[]>([]);
  const [sekolahRefList, setSekolahRefList] = useState<ReferensiSekolah[]>([]);
  const [search, setSearch] = useState('');
  const [filterTelaah, setFilterTelaah] = useState('');
  const [filterJudgement, setFilterJudgement] = useState('');
  const [telaahDropdownOpen, setTelaahDropdownOpen] = useState(false);
  const [judgementDropdownOpen, setJudgementDropdownOpen] = useState(false);
  const telaahDropdownRef = useRef<HTMLDivElement | null>(null);
  const judgementDropdownRef = useRef<HTMLDivElement | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modal Form (Add / Edit Tindak Lanjut & Evidence directly from row Aksi)
  const [activeRek, setActiveRek] = useState<RekomendasiRecord | null>(null);
  const [editingTl, setEditingTl] = useState<TindakLanjutRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [sekolahDropdownOpen, setSekolahDropdownOpen] = useState(false);
  const sekolahPickerRef = useRef<HTMLDivElement>(null);

  // Detail View Modal (Icon Mata / Lihat)
  const [detailData, setDetailData] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [formState, setFormState] = useState({
    rekomendasi_id: '',
    nama_sekolah: '',
    tanggal_tindak_lanjut: new Date().toISOString().slice(0, 10),
    uraian_tindakan: '',
    pihak_menyampaikan: '',
    link_evidence: '',
    nama_dokumen: '',
    jenis_dokumen: 'PDF / Google Drive',
    tanggal_dokumen: new Date().toISOString().slice(0, 10),
    keterangan_dokumen: '',
    riwayat_sebelumnya_id: '',
    keterangan: '',
  });

  const debouncedSearch = useDebouncedValue(search, 250);
  const canSubmit = canSubmitTindakLanjut(user.role);
  const requestSeqRef = useRef(0);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (activeRek && !saving) {
        setActiveRek(null);
        setEditingTl(null);
      } else if (detailData && !loadingDetail) {
        setDetailData(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeRek, saving, detailData, loadingDetail]);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const qs = new URLSearchParams({
        search: debouncedSearch,
        status_judgement: filterJudgement,
      });
      const [rekRes, refRes] = await Promise.all([
        apiFetch<{ data: RekomendasiRecord[] }>(`/rekomendasi?${qs.toString()}`),
        apiFetch<{ sekolah: ReferensiSekolah[] }>('/referensi'),
      ]);
      if (seq !== requestSeqRef.current) return;
      setRekList(rekRes.data);
      setSekolahRefList(refRes.sekolah ?? []);
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat daftar rekomendasi dan tindak lanjut.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, filterJudgement]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, filterJudgement, filterTelaah]);

  useEffect(() => {
    loadData();
  }, [loadData]);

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
      if (activeRek) return;
      loadData({ silent: true });
      if (detailData?.rekomendasi?.id) {
        const rekId = detailData.rekomendasi.id;
        apiFetch(`/rekomendasi/${rekId}`)
          .then((res) => {
            setDetailData((prev: any) => (prev?.rekomendasi?.id === rekId ? res : prev));
          })
          .catch(() => {});
      }
    }
  );

  useEffect(() => {
    function handleOutsideFilterClick(e: MouseEvent) {
      const target = e.target as Node;
      if (telaahDropdownRef.current && !telaahDropdownRef.current.contains(target)) {
        setTelaahDropdownOpen(false);
      }
      if (judgementDropdownRef.current && !judgementDropdownRef.current.contains(target)) {
        setJudgementDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideFilterClick);
    return () => document.removeEventListener('mousedown', handleOutsideFilterClick);
  }, []);

  useEffect(() => {
    if (!activeRek) return;
    function handleOutsideClick(e: MouseEvent) {
      if (sekolahPickerRef.current && !sekolahPickerRef.current.contains(e.target as Node)) {
        setSekolahDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [activeRek]);

  const filteredRows = useMemo(() => {
    return rekList.filter((item) => {
      if (filterTelaah === 'BELUM_TL') {
        return !item.latest_tl;
      }
      if (filterTelaah) {
        return item.latest_tl?.status_validasi_dokumen === filterTelaah;
      }
      return true;
    });
  }, [rekList, filterTelaah]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pagedRows = filteredRows.slice((page - 1) * pageSize, page * pageSize);

  const sekolahSuggestions = useMemo(() => {
    const map = new Map<string, { nama: string; sub?: string }>();
    const addEntry = (nama?: string, sub?: string) => {
      const clean = (nama ?? '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { nama: clean, sub });
      }
    };

    if (activeRek?.objek_pengawasan) {
      addEntry(activeRek.objek_pengawasan, `Objek LHP ${activeRek.nomor_lhp}`);
    }
    for (const r of rekList) {
      addEntry(r.objek_pengawasan, r.kabupaten_kota);
      if (r.latest_tl?.nama_sekolah) addEntry(r.latest_tl.nama_sekolah);
    }
    for (const s of sekolahRefList) {
      addEntry(s.nama_sekolah, `${s.jenjang} · ${s.kabupaten_kota}`);
    }

    const q = formState.nama_sekolah.trim().toLowerCase();
    const list = Array.from(map.values());
    if (!q) return list.slice(0, 12);
    return list
      .filter((item) => item.nama.toLowerCase().includes(q) || (item.sub && item.sub.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [activeRek, rekList, sekolahRefList, formState.nama_sekolah]);

  function openAddModal(rek: RekomendasiRecord) {
    setActiveRek(rek);
    setEditingTl(null);
    setFormErr('');
    setSekolahDropdownOpen(false);
    setFormState({
      rekomendasi_id: String(rek.id),
      nama_sekolah: rek.latest_tl?.nama_sekolah || rek.objek_pengawasan || '',
      tanggal_tindak_lanjut: new Date().toISOString().slice(0, 10),
      uraian_tindakan: '',
      pihak_menyampaikan: rek.latest_tl?.pihak_menyampaikan || '',
      link_evidence: '',
      nama_dokumen: '',
      jenis_dokumen: 'PDF / Google Drive',
      tanggal_dokumen: new Date().toISOString().slice(0, 10),
      keterangan_dokumen: '',
      riwayat_sebelumnya_id: rek.latest_tl ? String(rek.latest_tl.id) : '',
      keterangan: '',
    });
  }

  function openEditModal(rek: RekomendasiRecord, tl: TindakLanjutRecord) {
    setActiveRek(rek);
    setEditingTl(tl);
    setFormErr('');
    setSekolahDropdownOpen(false);
    setFormState({
      rekomendasi_id: String(rek.id),
      nama_sekolah: tl.nama_sekolah || rek.objek_pengawasan || '',
      tanggal_tindak_lanjut: tl.tanggal_tindak_lanjut,
      uraian_tindakan: tl.uraian_tindakan,
      pihak_menyampaikan: tl.pihak_menyampaikan,
      link_evidence: tl.link_evidence,
      nama_dokumen: tl.nama_dokumen,
      jenis_dokumen: tl.jenis_dokumen || 'PDF / Google Drive',
      tanggal_dokumen: tl.tanggal_dokumen || tl.tanggal_tindak_lanjut,
      keterangan_dokumen: tl.keterangan_dokumen || '',
      riwayat_sebelumnya_id: tl.riwayat_sebelumnya_id ? String(tl.riwayat_sebelumnya_id) : '',
      keterangan: tl.keterangan || '',
    });
  }

  async function openDetailModal(rekId: number) {
    setLoadingDetail(true);
    try {
      const res = await apiFetch(`/rekomendasi/${rekId}`);
      setDetailData(res);
    } catch (err: any) {
      setError(err?.message || 'Gagal membuka detail tindak lanjut & hasil telaah.');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRek) return;
    setSaving(true);
    setFormErr('');
    try {
      if (editingTl) {
        await apiFetch(`/tindak-lanjut/${editingTl.id}`, {
          method: 'PUT',
          body: JSON.stringify(formState),
        });
      } else {
        await apiFetch('/tindak-lanjut', {
          method: 'POST',
          body: JSON.stringify({
            ...formState,
            rekomendasi_id: Number(formState.rekomendasi_id),
            riwayat_sebelumnya_id: formState.riwayat_sebelumnya_id
              ? Number(formState.riwayat_sebelumnya_id)
              : null,
          }),
        });
      }
      const wasEdit = Boolean(editingTl);
      const rekNum = activeRek.nomor_rekomendasi;
      setActiveRek(null);
      setEditingTl(null);
      showToast({
        tone: 'success',
        title: wasEdit ? 'Tindak Lanjut Diperbarui' : 'Tindak Lanjut & Evidence Dicatat',
        message: `Data untuk rekomendasi ${rekNum} berhasil disimpan.`,
      });
      await loadData();
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menyimpan data tindak lanjut.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Monitoring Tindak Lanjut Sekolah</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Klik nomor atau narasi rekomendasi untuk membuka uraian lengkap, serta gunakan tombol pada kolom Aksi untuk melihat riwayat, mengubah, atau mencatat tindak lanjut &amp; evidence.
        </p>
      </div>

      {/* Policy Notice */}
      <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-slate-700">
        Ketentuan Verifikasi: Setiap penyampaian evidence tindak lanjut otomatis berstatus{' '}
        <strong className="text-slate-900">Menunggu Telaah</strong>. Status judgement tidak berubah menjadi{' '}
        <em>Sesuai dengan rekomendasi</em> sebelum Tim Pemeriksa melakukan telaah dokumen dan menetapkan judgement.
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor rekomendasi, nomor LHP, sekolah, atau narasi rekomendasi..."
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

        {/* Scrollable Hasil Telaah Dropdown */}
        <div className="relative" ref={telaahDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setTelaahDropdownOpen((o) => !o);
              setJudgementDropdownOpen(false);
            }}
            aria-haspopup="listbox"
            aria-expanded={telaahDropdownOpen}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white flex items-center justify-between gap-2 text-left hover:border-slate-400 focus:outline-none focus:border-[#0B1F3A] cursor-pointer"
          >
            <span className={`truncate ${filterTelaah ? 'text-slate-900 font-medium' : 'text-slate-600'}`}>
              {HASIL_TELAAH_FILTER_OPTIONS.find((opt) => opt.value === filterTelaah)?.label || 'Semua Hasil Telaah'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                telaahDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {telaahDropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-30 overflow-hidden">
              <div className="max-h-56 overflow-y-auto overscroll-contain py-1" role="listbox">
                <button
                  type="button"
                  onClick={() => {
                    setFilterTelaah('');
                    setPage(1);
                    setTelaahDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between hover:bg-slate-100 cursor-pointer ${
                    !filterTelaah ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                  }`}
                >
                  <span>Semua Hasil Telaah</span>
                  {!filterTelaah && <Check className="w-3.5 h-3.5 text-[#0B1F3A]" />}
                </button>
                {HASIL_TELAAH_FILTER_OPTIONS.map((opt) => {
                  const selected = filterTelaah === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setFilterTelaah(opt.value);
                        setPage(1);
                        setTelaahDropdownOpen(false);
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

        {/* Scrollable Judgement Pemeriksa Dropdown */}
        <div className="relative" ref={judgementDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setJudgementDropdownOpen((o) => !o);
              setTelaahDropdownOpen(false);
            }}
            aria-haspopup="listbox"
            aria-expanded={judgementDropdownOpen}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white flex items-center justify-between gap-2 text-left hover:border-slate-400 focus:outline-none focus:border-[#0B1F3A] cursor-pointer"
          >
            <span className={`truncate ${filterJudgement ? 'text-slate-900 font-medium' : 'text-slate-600'}`}>
              {JUDGEMENT_FILTER_OPTIONS.find((opt) => opt.value === filterJudgement)?.label ||
                'Semua Judgement Pemeriksa'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                judgementDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {judgementDropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-30 overflow-hidden">
              <div className="max-h-56 overflow-y-auto overscroll-contain py-1" role="listbox">
                <button
                  type="button"
                  onClick={() => {
                    setFilterJudgement('');
                    setJudgementDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between hover:bg-slate-100 cursor-pointer ${
                    !filterJudgement ? 'bg-blue-50/80 text-[#0B1F3A] font-semibold' : 'text-slate-700'
                  }`}
                >
                  <span>Semua Judgement Pemeriksa</span>
                  {!filterJudgement && <Check className="w-3.5 h-3.5 text-[#0B1F3A]" />}
                </button>
                {JUDGEMENT_FILTER_OPTIONS.map((opt) => {
                  const selected = filterJudgement === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setFilterJudgement(opt.value);
                        setJudgementDropdownOpen(false);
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

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Table with Frozen Navy Header + Subtle Borders */}
      <div className="bg-white border border-slate-200/90 rounded-lg overflow-hidden">
        <div className="overflow-auto max-h-[65vh]">
          <table className="w-full text-left border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="text-white">
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  No, Tanggal dan Nama LHP
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Temuan
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Rekomendasi/Saran
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Tindak Lanjut Entitas yang diperiksa
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Evidence
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Hasil Telaah
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                  Judgement Pemeriksa
                </th>
                <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    Memuat daftar rekomendasi dan tindak lanjut...
                  </td>
                </tr>
              ) : pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    Belum ada daftar rekomendasi yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                pagedRows.map((item) => {
                  const tl = item.latest_tl ?? null;
                  const safeUrl = tl ? getSafeExternalUrl(tl.link_evidence) : null;
                  const isSesuai = item.status_judgement === 'Sesuai dengan rekomendasi';

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                      {/* 1. No, Tanggal dan Nama LHP */}
                      <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                        <div className="font-mono tabular-nums font-bold text-[#0B1F3A]">
                          {item.nomor_lhp}
                        </div>
                        {item.tanggal_lhp && (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            Tgl: {formatDateId(item.tanggal_lhp)}
                          </div>
                        )}
                        <p className="font-medium text-slate-900 line-clamp-2 mt-1 leading-snug">
                          {item.judul_lhp || '-'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {item.objek_pengawasan} · {item.kabupaten_kota}
                        </p>
                      </td>

                      {/* 2. Temuan */}
                      <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                        <div className="font-mono font-bold text-[#0B1F3A]">
                          {item.nomor_temuan || '-'}
                        </div>
                        <div
                          className={`font-mono tabular-nums text-[11px] font-bold mt-0.5 ${
                            Number(item.nilai_temuan ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatRupiah(item.nilai_temuan ?? 0)}
                        </div>
                        <p className="mt-1 text-slate-800 leading-relaxed">
                          {item.uraian_temuan || '-'}
                        </p>
                      </td>

                      {/* 3. Rekomendasi/Saran */}
                      <td className="py-3 px-4 max-w-xs min-w-[220px] border-b border-r border-slate-200/70">
                        <div className="font-mono font-bold text-[#0B1F3A]">
                          {item.nomor_rekomendasi}
                        </div>
                        <p className="mt-1 text-slate-800 leading-relaxed">
                          {item.uraian_rekomendasi}
                        </p>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {item.klasifikasi_tindak_lanjut} · Target: {formatDateId(item.target_penyelesaian)}
                        </div>
                      </td>

                      {/* 4. Tindak Lanjut Entitas yang diperiksa */}
                      <td className="py-3 px-4 max-w-xs min-w-[200px] border-b border-r border-slate-200/70">
                        {tl ? (
                          <div className="space-y-1">
                            <div className="font-semibold text-slate-900">{tl.nama_sekolah}</div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span className="font-mono font-semibold text-slate-700">
                                Versi v{tl.versi_dokumen}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{tl.pihak_menyampaikan}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatDateId(tl.tanggal_tindak_lanjut)}</span>
                            </div>
                            <p className="text-slate-800 leading-relaxed">{tl.uraian_tindakan}</p>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="font-medium text-slate-800">{item.objek_pengawasan}</div>
                            <div className="text-[11px] text-slate-500">
                              PJ: {item.pihak_bertanggung_jawab}
                            </div>
                            <p className="text-slate-400 italic pt-0.5">Belum ada penyampaian tindak lanjut</p>
                          </div>
                        )}
                      </td>

                      {/* 5. Evidence */}
                      <td className="py-3 px-4 min-w-[165px] border-b border-r border-slate-200/70">
                        {tl ? (
                          <>
                            <div className="font-medium text-slate-900">{tl.nama_dokumen}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {tl.jenis_dokumen} · {formatDateId(tl.tanggal_dokumen)}
                            </div>
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 mt-1 text-blue-800 hover:underline font-semibold"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Buka Dokumen</span>
                              </a>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400 italic">Belum ada dokumen</span>
                        )}
                      </td>

                      {/* 6. Hasil Telaah */}
                      <td className="py-3 px-4 whitespace-nowrap border-b border-r border-slate-200/70">
                        {tl ? (
                          <div className="space-y-1">
                            <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
                            {(tl.jumlah_telaah ?? 0) > 0 && (
                              <p className="text-[11px] text-slate-500">{tl.jumlah_telaah} hasil telaah pemeriksa</p>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600">
                            Belum Ada Telaah
                          </span>
                        )}
                      </td>

                      {/* 7. Judgement Pemeriksa */}
                      <td className="py-3 px-4 whitespace-nowrap border-b border-r border-slate-200/70">
                        <JudgementBadge status={item.status_judgement} />
                      </td>

                      {/* 8. Aksi: Icon Pelihat & Catat TL Evidence */}
                      <td className="py-3 px-4 text-right whitespace-nowrap border-b border-slate-200/70">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetailModal(item.id)}
                            title="Lihat Detail Rekomendasi, Riwayat TL & Hasil Telaah"
                            className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {canSubmit && !isSesuai && (
                            <button
                              type="button"
                              onClick={() => openAddModal(item)}
                              title={
                                tl
                                  ? 'Catat Tindak Lanjut & Evidence Versi Lanjutan'
                                  : 'Catat Tindak Lanjut & Evidence'
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325c] rounded-md cursor-pointer"
                            >
                              <FilePlus2 className="w-3.5 h-3.5" />
                              <span>{tl ? 'Catat Versi Baru' : 'Catat TL & Evidence'}</span>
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
              Menampilkan {pagedRows.length} dari {filteredRows.length} Rekomendasi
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

      {/* Add / Edit Tindak Lanjut & Evidence Modal (Bound cleanly to selected Rekomendasi) */}
      {activeRek && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-20">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingTl
                    ? `Edit Tindak Lanjut & Evidence (v${editingTl.versi_dokumen})`
                    : activeRek.latest_tl
                    ? `Catat Tindak Lanjut & Evidence (Versi v${activeRek.latest_tl.versi_dokumen + 1})`
                    : 'Catat Tindak Lanjut & Evidence'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Lengkapi uraian tindakan, sekolah pelapor, dan tautan dokumen bukti pendukung.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveRek(null);
                  setEditingTl(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              {/* Bound Recommendation Context Card */}
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0B1F3A] text-white font-mono font-semibold text-[11px]">
                      <FileText className="w-3 h-3" />
                      {activeRek.nomor_rekomendasi}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600">{activeRek.nomor_lhp}</span>
                    <span className="font-semibold text-slate-800">· {activeRek.objek_pengawasan}</span>
                  </div>
                  <JudgementBadge status={activeRek.status_judgement} />
                </div>
                <p className="text-slate-800 leading-relaxed">{activeRek.uraian_rekomendasi}</p>
              </div>

              {/* Flexible Nama Sekolah / Instansi + Tanggal */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div ref={sekolahPickerRef} className="sm:col-span-2 relative">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-semibold text-slate-700">Nama Sekolah / Instansi *</label>
                    {activeRek.objek_pengawasan &&
                      formState.nama_sekolah.trim() !== activeRek.objek_pengawasan.trim() && (
                        <button
                          type="button"
                          onClick={() =>
                            setFormState((s) => ({ ...s, nama_sekolah: activeRek.objek_pengawasan || '' }))
                          }
                          className="text-[11px] text-blue-700 hover:underline font-medium cursor-pointer"
                        >
                          Sesuaikan dengan LHP
                        </button>
                      )}
                  </div>
                  <div className="flex items-center border border-slate-300 rounded-md bg-white focus-within:border-[#0B1F3A] focus-within:ring-1 focus-within:ring-[#0B1F3A]/20 overflow-hidden">
                    <span className="pl-2.5 text-slate-400 shrink-0">
                      <Building2 className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="text"
                      required
                      value={formState.nama_sekolah}
                      onFocus={() => setSekolahDropdownOpen(true)}
                      onChange={(e) => {
                        setFormState((s) => ({ ...s, nama_sekolah: e.target.value }));
                        setSekolahDropdownOpen(true);
                      }}
                      placeholder="Ketik langsung atau pilih nama sekolah / instansi..."
                      className="w-full px-2.5 py-2 text-xs text-slate-900 bg-transparent focus:outline-none"
                    />
                    {formState.nama_sekolah && (
                      <button
                        type="button"
                        onClick={() => {
                          setFormState((s) => ({ ...s, nama_sekolah: '' }));
                          setSekolahDropdownOpen(true);
                        }}
                        title="Hapus / ganti nama sekolah"
                        className="px-2 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {sekolahDropdownOpen && sekolahSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100 z-30">
                      <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Pilih saran sekolah / instansi atau lanjutkan mengetik bebas
                      </div>
                      {sekolahSuggestions.map((item) => (
                        <button
                          key={item.nama}
                          type="button"
                          onClick={() => {
                            setFormState((s) => ({ ...s, nama_sekolah: item.nama }));
                            setSekolahDropdownOpen(false);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-blue-50/60 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="font-medium text-slate-900">{item.nama}</span>
                          {item.sub && <span className="text-[11px] text-slate-500 shrink-0">{item.sub}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Tindak Lanjut *</label>
                  <input
                    type="date"
                    required
                    value={formState.tanggal_tindak_lanjut}
                    onChange={(e) => setFormState((s) => ({ ...s, tanggal_tindak_lanjut: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pihak yang Menyampaikan *</label>
                <div className="space-y-1.5">
                  <input
                    type="text"
                    required
                    value={formState.pihak_menyampaikan}
                    onChange={(e) => setFormState((s) => ({ ...s, pihak_menyampaikan: e.target.value }))}
                    placeholder="Contoh: Kepala Sekolah / Bendahara BOSP"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-400">Isian cepat:</span>
                    {['Kepala Sekolah', 'Bendahara BOSP', 'Kepala Sekolah & Bendahara', 'Tim Pengelola BOSP'].map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setFormState((s) => ({ ...s, pihak_menyampaikan: preset }))}
                          className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                            formState.pihak_menyampaikan === preset
                              ? 'border-[#0B1F3A] bg-blue-50 text-[#0B1F3A] font-semibold'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {preset}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Uraian Tindakan Perbaikan yang Dilakukan *
                </label>
                <textarea
                  required
                  rows={3}
                  value={formState.uraian_tindakan}
                  onChange={(e) => setFormState((s) => ({ ...s, uraian_tindakan: e.target.value }))}
                  placeholder="Jelaskan langkah tindak lanjut atau penyetoran yang telah dilaksanakan..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                <p className="font-semibold text-slate-900">Informasi Dokumen Evidence (Hyperlink)</p>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Tautan Dokumen Evidence (Google Drive / Penyimpanan Resmi) *
                  </label>
                  <input
                    type="url"
                    required
                    value={formState.link_evidence}
                    onChange={(e) => setFormState((s) => ({ ...s, link_evidence: e.target.value }))}
                    placeholder="https://drive.google.com/file/d/..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Nama Dokumen *</label>
                    <input
                      type="text"
                      required
                      value={formState.nama_dokumen}
                      onChange={(e) => setFormState((s) => ({ ...s, nama_dokumen: e.target.value }))}
                      placeholder="STS Bank Sultra / BA Rekonsiliasi"
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Jenis Dokumen</label>
                    <select
                      value={formState.jenis_dokumen}
                      onChange={(e) => setFormState((s) => ({ ...s, jenis_dokumen: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    >
                      <option value="PDF / Google Drive">PDF / Google Drive</option>
                      <option value="PDF Bukti Setor">PDF Bukti Setor</option>
                      <option value="PDF Berita Acara">PDF Berita Acara</option>
                      <option value="PDF Surat Keputusan">PDF Surat Keputusan</option>
                      <option value="Spreadsheet / Laporan">Spreadsheet / Laporan</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Tanggal Dokumen</label>
                    <input
                      type="date"
                      value={formState.tanggal_dokumen}
                      onChange={(e) => setFormState((s) => ({ ...s, tanggal_dokumen: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Keterangan Dokumen</label>
                  <input
                    type="text"
                    value={formState.keterangan_dokumen}
                    onChange={(e) => setFormState((s) => ({ ...s, keterangan_dokumen: e.target.value }))}
                    placeholder="Contoh: Legalisir Kepala Sekolah, lampiran 3 halaman"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setActiveRek(null);
                    setEditingTl(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md hover:bg-[#13325c] cursor-pointer"
                >
                  {saving
                    ? 'Menyimpan...'
                    : editingTl
                    ? 'Simpan Perubahan'
                    : 'Kirim untuk Telaah Tim Pemeriksa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail / Lihat Modal (Icon Mata) */}
      {(detailData || loadingDetail) && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !loadingDetail && setDetailData(null)}
        >
          <div
            className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {loadingDetail && !detailData ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Memuat riwayat tindak lanjut &amp; hasil telaah...
              </div>
            ) : detailData ? (
              <>
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Detail Tindak Lanjut · {detailData.rekomendasi.nomor_rekomendasi}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {detailData.rekomendasi.nomor_lhp} · {detailData.rekomendasi.objek_pengawasan}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailData(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-6 space-y-5 text-xs">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700">Judgement Pemeriksa</span>
                      <JudgementBadge status={detailData.rekomendasi.status_judgement} />
                    </div>
                    <p className="text-sm font-medium text-slate-900 leading-relaxed">
                      {detailData.rekomendasi.uraian_rekomendasi}
                    </p>
                    <p className="text-slate-600">
                      Temuan ({detailData.rekomendasi.nomor_temuan}): {detailData.rekomendasi.uraian_temuan}
                    </p>
                    <p className="text-slate-600">
                      Penanggung Jawab:{' '}
                      <strong className="text-slate-800">{detailData.rekomendasi.pihak_bertanggung_jawab}</strong>
                    </p>
                  </div>

                  <div>
                    <h4 className="font-bold text-slate-900 mb-2.5 flex items-center gap-1.5">
                      <History className="w-4 h-4 text-[#0B1F3A]" />
                      <span>Riwayat Tindak Lanjut, Dokumen Evidence &amp; Hasil Telaah ({detailData.tindak_lanjut.length})</span>
                    </h4>
                    <div className="space-y-3">
                      {detailData.tindak_lanjut.length === 0 ? (
                        <div className="p-4 border border-dashed border-slate-300 rounded-lg text-center text-slate-500">
                          Belum ada penyampaian tindak lanjut dan evidence untuk rekomendasi ini.
                        </div>
                      ) : (
                        detailData.tindak_lanjut.map((tl: any) => {
                          const safeEv = getSafeExternalUrl(tl.link_evidence);
                          const telaahList: any[] = Array.isArray(tl.telaah) ? tl.telaah : [];
                          return (
                            <div key={tl.id} className="p-4 border border-slate-200 rounded-lg space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-bold text-[#0B1F3A]">
                                    Versi v{tl.versi_dokumen}
                                  </span>
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-700 font-medium">{tl.nama_sekolah}</span>
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-500">{formatDateId(tl.tanggal_tindak_lanjut)}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
                                  {canSubmit &&
                                    detailData.rekomendasi.status_judgement !== 'Sesuai dengan rekomendasi' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const targetRek = detailData.rekomendasi;
                                          setDetailData(null);
                                          openEditModal(targetRek, tl);
                                        }}
                                        title={`Ubah Tindak Lanjut Versi v${tl.versi_dokumen}`}
                                        className="p-1 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                </div>
                              </div>

                              <p className="text-slate-800 leading-relaxed">{tl.uraian_tindakan}</p>
                              <p className="text-slate-500">Disampaikan oleh: {tl.pihak_menyampaikan}</p>

                              {safeEv && (
                                <a
                                  href={safeEv}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 text-blue-800 hover:underline font-semibold"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>
                                    Buka Evidence: {tl.nama_dokumen} ({tl.jenis_dokumen})
                                  </span>
                                </a>
                              )}

                              {telaahList.length > 0 && (
                                <div className="mt-2 pt-2.5 border-t border-slate-100 space-y-1.5">
                                  <p className="font-semibold text-slate-700">Hasil Telaah Pemeriksa:</p>
                                  {telaahList.map((tv: any) => (
                                    <div
                                      key={tv.id}
                                      className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] space-y-1"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-800">{tv.nama_tim_pemeriksa}</span>
                                        <span className="font-mono text-slate-500">
                                          {formatDateId(tv.tanggal_verifikasi)}
                                        </span>
                                      </div>
                                      <p className="text-slate-700">{tv.uraian_hasil_telaah}</p>
                                      <p className="text-slate-600">
                                        Substansi: <strong>{tv.kesesuaian_substansi}</strong> · Bukti:{' '}
                                        <strong>{tv.kecukupan_bukti}</strong>
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
