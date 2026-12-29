import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ClipboardCheck, ExternalLink, Eye, Gavel, History, Search, X } from 'lucide-react';
import {
  KABUPATEN_SULTRA,
  apiFetch,
  canVerifyAndJudge,
  formatDateId,
  formatRupiah,
  getSafeExternalUrl,
} from '../lib/api';
import { useRealtimeRefresh } from '../lib/realtime';
import type {
  AuthUser,
  JudgementStatus,
  RekomendasiRecord,
  TindakLanjutRecord,
} from '../types';
import { EvidenceStatusBadge, JudgementBadge } from './StatusIndicator';
import { useToast } from './ToastProvider';

interface TelaahVerifikasiModuleProps {
  user: AuthUser;
}

export function TelaahVerifikasiModule({ user }: TelaahVerifikasiModuleProps) {
  const [activeTab, setActiveTab] = useState<'telaah' | 'judgement'>('telaah');
  const [tindakLanjutList, setTindakLanjutList] = useState<TindakLanjutRecord[]>([]);
  const [rekList, setRekList] = useState<RekomendasiRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters & Pagination (default 10 entries)
  const [search, setSearch] = useState('');
  const [filterKab, setFilterKab] = useState('');
  const [filterTahun, setFilterTahun] = useState('');
  const [kabDropdownOpen, setKabDropdownOpen] = useState(false);
  const [kabSearch, setKabSearch] = useState('');
  const kabDropdownRef = useRef<HTMLDivElement | null>(null);
  const [telaahPage, setTelaahPage] = useState(1);
  const [telaahPageSize, setTelaahPageSize] = useState(10);
  const [judgementPage, setJudgementPage] = useState(1);
  const [judgementPageSize, setJudgementPageSize] = useState(10);

  // Modal Telaah
  const [selectedTl, setSelectedTl] = useState<TindakLanjutRecord | null>(null);
  const [telaahForm, setTelaahForm] = useState({
    nama_tim_pemeriksa: user.nama_lengkap,
    tanggal_verifikasi: new Date().toISOString().slice(0, 10),
    uraian_hasil_telaah: '',
    kesesuaian_substansi: 'Sesuai' as 'Sesuai' | 'Sebagian Sesuai' | 'Tidak Sesuai',
    kecukupan_bukti: 'Cukup' as 'Cukup' | 'Kurang' | 'Tidak Memadai',
    kekurangan_dokumen: '',
    catatan_verifikasi: '',
    link_evidence_terverifikasi: '',
    status_validasi_dokumen: 'Tervalidasi' as 'Tervalidasi' | 'Perlu Perbaikan' | 'Ditolak',
  });

  // Modal Judgement
  const [selectedRek, setSelectedRek] = useState<RekomendasiRecord | null>(null);
  const [judgementForm, setJudgementForm] = useState({
    status_judgement: 'Sesuai dengan rekomendasi' as JudgementStatus,
    dasar_pertimbangan: '',
    catatan_tim_pemeriksa: '',
    tanggal_penetapan: new Date().toISOString().slice(0, 10),
    nama_pemeriksa: user.nama_lengkap,
    perlu_persetujuan_pimpinan: false,
  });

  // Modal Detail / Lihat (Icon Pelihat)
  const [detailData, setDetailData] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');

  const isVerifier = canVerifyAndJudge(user.role);
  const requestSeqRef = useRef(0);
  const { showToast } = useToast();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedTl && !saving) setSelectedTl(null);
      else if (selectedRek && !saving) setSelectedRek(null);
      else if (detailData && !loadingDetail) setDetailData(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTl, selectedRek, detailData, saving, loadingDetail]);

  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const [tlRes, rekRes] = await Promise.all([
        apiFetch<{ data: TindakLanjutRecord[] }>('/tindak-lanjut'),
        apiFetch<{ data: RekomendasiRecord[] }>('/rekomendasi'),
      ]);
      if (seq !== requestSeqRef.current) return;
      setTindakLanjutList(tlRes.data);
      setRekList(rekRes.data);
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat modul telaah dan verifikasi.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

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
    ],
    () => {
      if (selectedTl || selectedRek) return;
      loadAll({ silent: true });
      if (detailData?.rekomendasi?.id) {
        const rekId = detailData.rekomendasi.id;
        apiFetch<any>(`/rekomendasi/${rekId}`)
          .then((detail) => {
            setDetailData((prev: any) => (prev?.rekomendasi?.id === rekId ? detail : prev));
          })
          .catch(() => {});
      }
    }
  );

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (kabDropdownRef.current && !kabDropdownRef.current.contains(e.target as Node)) {
        setKabDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setTelaahPage(1);
    setJudgementPage(1);
  }, [search, filterKab, filterTahun]);

  const filteredTindakLanjut = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qTahun = filterTahun.trim();
    return tindakLanjutList.filter((tl) => {
      if (filterKab && tl.kabupaten_kota !== filterKab) return false;
      if (qTahun && !String(tl.tahun_pengawasan ?? '').includes(qTahun)) return false;
      if (q) {
        const hit =
          tl.nama_sekolah.toLowerCase().includes(q) ||
          (tl.objek_pengawasan ?? '').toLowerCase().includes(q) ||
          (tl.nomor_lhp ?? '').toLowerCase().includes(q) ||
          (tl.judul_lhp ?? '').toLowerCase().includes(q) ||
          (tl.nomor_temuan ?? '').toLowerCase().includes(q) ||
          (tl.uraian_temuan ?? '').toLowerCase().includes(q) ||
          (tl.nomor_rekomendasi ?? '').toLowerCase().includes(q) ||
          (tl.uraian_rekomendasi ?? '').toLowerCase().includes(q) ||
          tl.nama_dokumen.toLowerCase().includes(q) ||
          tl.uraian_tindakan.toLowerCase().includes(q) ||
          (tl.kabupaten_kota ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [tindakLanjutList, search, filterKab, filterTahun]);

  const filteredRek = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qTahun = filterTahun.trim();
    return rekList.filter((r) => {
      if (filterKab && r.kabupaten_kota !== filterKab) return false;
      if (qTahun && !String(r.tahun_pengawasan ?? '').includes(qTahun)) return false;
      if (q) {
        const hit =
          (r.objek_pengawasan ?? '').toLowerCase().includes(q) ||
          (r.nomor_lhp ?? '').toLowerCase().includes(q) ||
          (r.judul_lhp ?? '').toLowerCase().includes(q) ||
          (r.nomor_temuan ?? '').toLowerCase().includes(q) ||
          (r.uraian_temuan ?? '').toLowerCase().includes(q) ||
          r.nomor_rekomendasi.toLowerCase().includes(q) ||
          r.uraian_rekomendasi.toLowerCase().includes(q) ||
          (r.kabupaten_kota ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [rekList, search, filterKab, filterTahun]);

  const telaahTotalPages = Math.max(1, Math.ceil(filteredTindakLanjut.length / telaahPageSize));
  const safeTelaahPage = Math.min(telaahPage, telaahTotalPages);
  const pagedTindakLanjut = filteredTindakLanjut.slice(
    (safeTelaahPage - 1) * telaahPageSize,
    safeTelaahPage * telaahPageSize
  );

  const judgementTotalPages = Math.max(1, Math.ceil(filteredRek.length / judgementPageSize));
  const safeJudgementPage = Math.min(judgementPage, judgementTotalPages);
  const pagedRek = filteredRek.slice(
    (safeJudgementPage - 1) * judgementPageSize,
    safeJudgementPage * judgementPageSize
  );

  async function openDetailModal(rekomendasiId: number) {
    setLoadingDetail(true);
    try {
      const detail = await apiFetch<any>(`/rekomendasi/${rekomendasiId}`);
      setDetailData(detail);
    } catch (err: any) {
      setError(err?.message || 'Gagal memuat rincian rekomendasi dan tindak lanjut.');
    } finally {
      setLoadingDetail(false);
    }
  }

  function openTelaahModal(tl: TindakLanjutRecord) {
    setSelectedTl(tl);
    setFormErr('');
    setTelaahForm({
      nama_tim_pemeriksa: user.nama_lengkap,
      tanggal_verifikasi: new Date().toISOString().slice(0, 10),
      uraian_hasil_telaah: '',
      kesesuaian_substansi: 'Sesuai',
      kecukupan_bukti: 'Cukup',
      kekurangan_dokumen: '',
      catatan_verifikasi: '',
      link_evidence_terverifikasi: tl.link_evidence,
      status_validasi_dokumen: 'Tervalidasi',
    });
  }

  async function submitTelaah(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTl) return;
    setSaving(true);
    setFormErr('');
    try {
      await apiFetch('/telaah', {
        method: 'POST',
        body: JSON.stringify({
          tindak_lanjut_id: selectedTl.id,
          ...telaahForm,
        }),
      });
      const sekolahName = selectedTl.nama_sekolah;
      setSelectedTl(null);
      showToast({
        tone: 'success',
        title: 'Hasil Telaah Disimpan',
        message: `Validasi bukti ${sekolahName} berstatus ${telaahForm.status_validasi_dokumen}.`,
      });
      await loadAll();
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menyimpan hasil telaah.');
    } finally {
      setSaving(false);
    }
  }

  function openJudgementModal(rek: RekomendasiRecord) {
    setSelectedRek(rek);
    setFormErr('');
    setJudgementForm({
      status_judgement: rek.status_judgement,
      dasar_pertimbangan: '',
      catatan_tim_pemeriksa: '',
      tanggal_penetapan: new Date().toISOString().slice(0, 10),
      nama_pemeriksa: user.nama_lengkap,
      perlu_persetujuan_pimpinan: false,
    });
  }

  async function submitJudgement(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRek) return;
    setSaving(true);
    setFormErr('');
    try {
      await apiFetch('/judgement', {
        method: 'POST',
        body: JSON.stringify({
          rekomendasi_id: selectedRek.id,
          ...judgementForm,
        }),
      });
      const rekNum = selectedRek.nomor_rekomendasi;
      setSelectedRek(null);
      showToast({
        tone: 'success',
        title: 'Judgement Ditetapkan',
        message: `Rekomendasi ${rekNum} ditetapkan: ${judgementForm.status_judgement}.`,
      });
      await loadAll();
    } catch (err: any) {
      setFormErr(err?.message || 'Gagal menetapkan judgement.');
    } finally {
      setSaving(false);
    }
  }

  const hasFilter = Boolean(search || filterKab || filterTahun);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Telaah dan Verifikasi</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Pemeriksaan dokumen evidence dan penetapan judgement rekomendasi hasil pengawasan.
        </p>
      </div>

      {/* Tabs + Compact Filter Bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('telaah')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'telaah' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Telaah Bukti ({filteredTindakLanjut.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('judgement')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'judgement' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Penetapan Judgement ({filteredRek.length})
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama sekolah, nomor LHP, nomor rekomendasi, atau dokumen..."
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

          {/* Scrollable Kabupaten / Kota Dropdown */}
          <div className="relative sm:w-56" ref={kabDropdownRef}>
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
                {filterKab || 'Semua Kab. / Kota'}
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
                    <span>Semua Kab. / Kota</span>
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

          {/* Manual searchable Tahun input */}
          <div className="relative sm:w-44">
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

          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilterKab('');
                setFilterTahun('');
              }}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* TAB 1: TELAAH BUKTI */}
      {activeTab === 'telaah' && (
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
                    Dokumen Evidence
                  </th>
                  <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                    Status
                  </th>
                  <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Memuat antrean telaah...
                    </td>
                  </tr>
                ) : pagedTindakLanjut.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Tidak ada evidence yang sesuai dengan filter pencarian.
                    </td>
                  </tr>
                ) : (
                  pagedTindakLanjut.map((tl) => {
                    const safeUrl = getSafeExternalUrl(tl.link_evidence);
                    return (
                      <tr key={tl.id} className="hover:bg-slate-50/70 align-top">
                        {/* 1. No, Tanggal dan Nama LHP */}
                        <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                          <div className="font-mono tabular-nums font-bold text-[#0B1F3A]">
                            {tl.nomor_lhp || '-'}
                          </div>
                          {tl.tanggal_lhp && (
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              Tgl: {formatDateId(tl.tanggal_lhp)}
                            </div>
                          )}
                          <p className="font-medium text-slate-900 line-clamp-2 mt-1 leading-snug">
                            {tl.judul_lhp || '-'}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {tl.objek_pengawasan || tl.nama_sekolah} · {tl.kabupaten_kota || '-'}
                          </p>
                        </td>

                        {/* 2. Temuan */}
                        <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                          <div className="font-mono font-bold text-[#0B1F3A]">
                            {tl.nomor_temuan || '-'}
                          </div>
                          <div
                            className={`font-mono tabular-nums text-[11px] font-bold mt-0.5 ${
                              Number(tl.nilai_temuan ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatRupiah(tl.nilai_temuan ?? 0)}
                          </div>
                          <p className="mt-1 text-slate-800 leading-relaxed">
                            {tl.uraian_temuan || '-'}
                          </p>
                        </td>

                        {/* 3. Rekomendasi/Saran */}
                        <td className="py-3 px-4 max-w-xs min-w-[220px] border-b border-r border-slate-200/70">
                          <div className="font-mono font-bold text-[#0B1F3A]">
                            {tl.nomor_rekomendasi || '-'}
                          </div>
                          <p className="mt-1 text-slate-800 leading-relaxed">
                            {tl.uraian_rekomendasi || '-'}
                          </p>
                          {(tl.klasifikasi_tindak_lanjut || tl.target_penyelesaian) && (
                            <div className="text-[11px] text-slate-500 mt-1">
                              {tl.klasifikasi_tindak_lanjut || '-'} · Target:{' '}
                              {tl.target_penyelesaian ? formatDateId(tl.target_penyelesaian) : '-'}
                            </div>
                          )}
                        </td>

                        {/* 4. Tindak Lanjut Entitas yang diperiksa */}
                        <td className="py-3 px-4 max-w-xs min-w-[200px] border-b border-r border-slate-200/70">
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
                        </td>

                        {/* 5. Dokumen Evidence */}
                        <td className="py-3 px-4 min-w-[170px] border-b border-r border-slate-200/70">
                          <div className="font-medium text-slate-900">{tl.nama_dokumen}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {tl.jenis_dokumen} · {formatDateId(tl.tanggal_dokumen)}
                          </div>
                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-800 hover:underline font-semibold mt-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Buka Dokumen</span>
                            </a>
                          )}
                        </td>

                        {/* 6. Status */}
                        <td className="py-3 px-4 whitespace-nowrap border-b border-r border-slate-200/70">
                          <div className="space-y-1">
                            <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
                            {(tl.jumlah_telaah ?? 0) > 0 && (
                              <p className="text-[11px] text-slate-500">{tl.jumlah_telaah} hasil telaah pemeriksa</p>
                            )}
                          </div>
                        </td>

                        {/* 7. Aksi */}
                        <td className="py-3 px-4 text-right whitespace-nowrap border-b border-slate-200/70">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetailModal(tl.rekomendasi_id)}
                              title="Lihat Detail LHP, Temuan, Rekomendasi, Evidence & Hasil Telaah"
                              className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            {isVerifier ? (
                              <button
                                type="button"
                                onClick={() => openTelaahModal(tl)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13325c] cursor-pointer"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                <span>Telaah Bukti TL</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Hanya Tim Pemeriksa</span>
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

          {/* Pagination Telaah Bukti (Default 10 entries) */}
          <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5">
                <span>Show</span>
                <select
                  value={telaahPageSize}
                  onChange={(e) => {
                    setTelaahPageSize(Number(e.target.value));
                    setTelaahPage(1);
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
                Menampilkan {pagedTindakLanjut.length} dari {filteredTindakLanjut.length} Evidence
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeTelaahPage <= 1}
                onClick={() => setTelaahPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Sebelumnya
              </button>
              <span className="font-mono tabular-nums">
                Hal {safeTelaahPage}/{telaahTotalPages}
              </span>
              <button
                type="button"
                disabled={safeTelaahPage >= telaahTotalPages}
                onClick={() => setTelaahPage((p) => Math.min(telaahTotalPages, p + 1))}
                className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PENETAPAN JUDGEMENT */}
      {activeTab === 'judgement' && (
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
                    Hasil Telaah TL
                  </th>
                  <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold border-b border-r border-white/15">
                    Judgement Aktif
                  </th>
                  <th className="sticky top-0 z-10 bg-[#0B1F3A] py-3 px-4 font-semibold text-right border-b border-white/15">
                    Penetapan
                  </th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child>td]:border-b-0">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Memuat daftar rekomendasi...
                    </td>
                  </tr>
                ) : pagedRek.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Tidak ada rekomendasi yang sesuai dengan filter pencarian.
                    </td>
                  </tr>
                ) : (
                  pagedRek.map((r) => {
                    const tl = r.latest_tl ?? null;
                    const safeUrl = tl ? getSafeExternalUrl(tl.link_evidence) : null;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70 align-top">
                        {/* 1. No, Tanggal dan Nama LHP */}
                        <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                          <div className="font-mono tabular-nums font-bold text-[#0B1F3A]">
                            {r.nomor_lhp || '-'}
                          </div>
                          {r.tanggal_lhp && (
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              Tgl: {formatDateId(r.tanggal_lhp)}
                            </div>
                          )}
                          <p className="font-medium text-slate-900 line-clamp-2 mt-1 leading-snug">
                            {r.judul_lhp || '-'}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {r.objek_pengawasan || '-'} · {r.kabupaten_kota || '-'}
                          </p>
                        </td>

                        {/* 2. Temuan */}
                        <td className="py-3 px-4 max-w-xs min-w-[205px] border-b border-r border-slate-200/70">
                          <div className="font-mono font-bold text-[#0B1F3A]">
                            {r.nomor_temuan || '-'}
                          </div>
                          <div
                            className={`font-mono tabular-nums text-[11px] font-bold mt-0.5 ${
                              Number(r.nilai_temuan ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatRupiah(r.nilai_temuan ?? 0)}
                          </div>
                          <p className="mt-1 text-slate-800 leading-relaxed">
                            {r.uraian_temuan || '-'}
                          </p>
                        </td>

                        {/* 3. Rekomendasi/Saran */}
                        <td className="py-3 px-4 max-w-xs min-w-[220px] border-b border-r border-slate-200/70">
                          <div className="font-mono font-bold text-[#0B1F3A]">
                            {r.nomor_rekomendasi}
                          </div>
                          <p className="mt-1 text-slate-800 leading-relaxed">
                            {r.uraian_rekomendasi}
                          </p>
                          <div className="text-[11px] text-slate-500 mt-1">
                            {r.klasifikasi_tindak_lanjut} · Target: {formatDateId(r.target_penyelesaian)}
                          </div>
                        </td>

                        {/* 4. Hasil Telaah TL */}
                        <td className="py-3 px-4 min-w-[175px] border-b border-r border-slate-200/70">
                          {r.latest_tl_status ? (
                            <div className="space-y-1">
                              <EvidenceStatusBadge status={r.latest_tl_status} />
                              <div className="text-[11px] font-mono text-slate-600">
                                {r.jumlah_tindak_lanjut ?? 0} dokumen TL
                                {tl && (tl.jumlah_telaah ?? 0) > 0 ? ` · ${tl.jumlah_telaah} hasil telaah` : ''}
                              </div>
                              {safeUrl && tl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-blue-800 hover:underline font-semibold"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>{tl.nama_dokumen || 'Buka Evidence'}</span>
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600">
                                Belum Ada TL / Telaah
                              </span>
                              <div className="text-[11px] font-mono text-slate-500">0 dokumen TL</div>
                            </div>
                          )}
                        </td>

                        {/* 5. Judgement Aktif */}
                        <td className="py-3 px-4 whitespace-nowrap border-b border-r border-slate-200/70">
                          <JudgementBadge status={r.status_judgement} />
                        </td>

                        {/* 6. Penetapan */}
                        <td className="py-3 px-4 text-right whitespace-nowrap border-b border-slate-200/70">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetailModal(r.id)}
                              title="Lihat Detail LHP, Temuan, Rekomendasi, Evidence & Hasil Telaah"
                              className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            {isVerifier ? (
                              <button
                                type="button"
                                onClick={() => openJudgementModal(r)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13325c] cursor-pointer"
                              >
                                <Gavel className="w-3.5 h-3.5" />
                                <span>Tetapkan Judgement</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Hanya Tim Pemeriksa</span>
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

          {/* Pagination Penetapan Judgement (Default 10 entries) */}
          <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5">
                <span>Show</span>
                <select
                  value={judgementPageSize}
                  onChange={(e) => {
                    setJudgementPageSize(Number(e.target.value));
                    setJudgementPage(1);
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
                Menampilkan {pagedRek.length} dari {filteredRek.length} Rekomendasi
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeJudgementPage <= 1}
                onClick={() => setJudgementPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Sebelumnya
              </button>
              <span className="font-mono tabular-nums">
                Hal {safeJudgementPage}/{judgementTotalPages}
              </span>
              <button
                type="button"
                disabled={safeJudgementPage >= judgementTotalPages}
                onClick={() => setJudgementPage((p) => Math.min(judgementTotalPages, p + 1))}
                className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Telaah Bukti */}
      {selectedTl && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Telaah & Verifikasi Bukti ({selectedTl.nomor_rekomendasi})
              </h3>
              <button type="button" onClick={() => setSelectedTl(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitTelaah} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                <p className="font-semibold text-slate-900">
                  {selectedTl.nama_sekolah} · {selectedTl.nama_dokumen} (v{selectedTl.versi_dokumen})
                </p>
                <p className="text-slate-700">{selectedTl.uraian_tindakan}</p>
                {getSafeExternalUrl(selectedTl.link_evidence) && (
                  <a
                    href={getSafeExternalUrl(selectedTl.link_evidence)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-800 hover:underline font-semibold pt-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka Dokumen Evidence Sebelum Verifikasi</span>
                  </a>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nama Pemeriksa / Verifikator *</label>
                  <input
                    type="text"
                    required
                    value={telaahForm.nama_tim_pemeriksa}
                    onChange={(e) => setTelaahForm((s) => ({ ...s, nama_tim_pemeriksa: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tanggal Verifikasi *</label>
                  <input
                    type="date"
                    required
                    value={telaahForm.tanggal_verifikasi}
                    onChange={(e) => setTelaahForm((s) => ({ ...s, tanggal_verifikasi: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Uraian Hasil Telaah *</label>
                <textarea
                  required
                  rows={3}
                  value={telaahForm.uraian_hasil_telaah}
                  onChange={(e) => setTelaahForm((s) => ({ ...s, uraian_hasil_telaah: e.target.value }))}
                  placeholder="Jelaskan hasil pengujian substansi bukti dukung..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kesesuaian Substansi</label>
                  <select
                    value={telaahForm.kesesuaian_substansi}
                    onChange={(e) => setTelaahForm((s) => ({ ...s, kesesuaian_substansi: e.target.value as any }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Sesuai">Sesuai</option>
                    <option value="Sebagian Sesuai">Sebagian Sesuai</option>
                    <option value="Tidak Sesuai">Tidak Sesuai</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kecukupan Bukti</label>
                  <select
                    value={telaahForm.kecukupan_bukti}
                    onChange={(e) => setTelaahForm((s) => ({ ...s, kecukupan_bukti: e.target.value as any }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Cukup">Cukup</option>
                    <option value="Kurang">Kurang</option>
                    <option value="Tidak Memadai">Tidak Memadai</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status Validasi Dokumen</label>
                  <select
                    value={telaahForm.status_validasi_dokumen}
                    onChange={(e) => setTelaahForm((s) => ({ ...s, status_validasi_dokumen: e.target.value as any }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Tervalidasi">Tervalidasi</option>
                    <option value="Perlu Perbaikan">Perlu Perbaikan</option>
                    <option value="Ditolak">Ditolak</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Kekurangan Dokumen (Jika Ada)</label>
                <input
                  type="text"
                  value={telaahForm.kekurangan_dokumen}
                  onChange={(e) => setTelaahForm((s) => ({ ...s, kekurangan_dokumen: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Catatan Verifikasi</label>
                <input
                  type="text"
                  value={telaahForm.catatan_verifikasi}
                  onChange={(e) => setTelaahForm((s) => ({ ...s, catatan_verifikasi: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setSelectedTl(null)} className="px-4 py-2 border border-slate-300 rounded-md cursor-pointer">
                  Batal
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer">
                  {saving ? 'Menyimpan...' : 'Simpan Hasil Telaah'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Penetapan Judgement */}
      {selectedRek && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Penetapan Judgement ({selectedRek.nomor_rekomendasi})
              </h3>
              <button type="button" onClick={() => setSelectedRek(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitJudgement} className="p-6 space-y-4 text-xs">
              {formErr && <div className="p-3 rounded bg-red-50 border border-red-200 text-red-800">{formErr}</div>}

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                <p className="font-semibold text-slate-900">{selectedRek.objek_pengawasan}</p>
                <p className="text-slate-700 mt-1">{selectedRek.uraian_rekomendasi}</p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Pilihan Status Judgement *</label>
                <select
                  required
                  value={judgementForm.status_judgement}
                  onChange={(e) => setJudgementForm((s) => ({ ...s, status_judgement: e.target.value as JudgementStatus }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-medium"
                >
                  <option value="Sesuai dengan rekomendasi">1. Sesuai dengan rekomendasi</option>
                  <option value="Belum sesuai dan masih dalam proses tindak lanjut">
                    2. Belum sesuai dan masih dalam proses tindak lanjut
                  </option>
                  <option value="Belum ditindaklanjuti">3. Belum ditindaklanjuti</option>
                  <option value="Tidak dapat ditindaklanjuti">4. Tidak dapat ditindaklanjuti</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Dasar Pertimbangan Penetapan *</label>
                <textarea
                  required
                  rows={3}
                  value={judgementForm.dasar_pertimbangan}
                  onChange={(e) => setJudgementForm((s) => ({ ...s, dasar_pertimbangan: e.target.value }))}
                  placeholder="Tuliskan dasar fakta, hasil pemeriksaan bukti, dan alasan penetapan status..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Catatan Tim Pemeriksa</label>
                <input
                  type="text"
                  value={judgementForm.catatan_tim_pemeriksa}
                  onChange={(e) => setJudgementForm((s) => ({ ...s, catatan_tim_pemeriksa: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nama Pemeriksa / Verifikator</label>
                  <input
                    type="text"
                    required
                    value={judgementForm.nama_pemeriksa}
                    onChange={(e) => setJudgementForm((s) => ({ ...s, nama_pemeriksa: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tanggal Penetapan</label>
                  <input
                    type="date"
                    required
                    value={judgementForm.tanggal_penetapan}
                    onChange={(e) => setJudgementForm((s) => ({ ...s, tanggal_penetapan: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-800 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={
                    judgementForm.perlu_persetujuan_pimpinan ||
                    judgementForm.status_judgement === 'Tidak dapat ditindaklanjuti'
                  }
                  onChange={(e) =>
                    setJudgementForm((s) => ({ ...s, perlu_persetujuan_pimpinan: e.target.checked }))
                  }
                />
                <span>Ajukan untuk Persetujuan Pejabat Berwenang / Pimpinan (otomatis wajib untuk status Tidak Dapat Ditindaklanjuti)</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setSelectedRek(null)} className="px-4 py-2 border border-slate-300 rounded-md cursor-pointer">
                  Batal
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-md cursor-pointer">
                  {saving ? 'Menyimpan...' : 'Tetapkan Judgement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detail / Lihat (Icon Pelihat) */}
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
                Memuat rincian LHP, temuan, rekomendasi, &amp; hasil telaah...
              </div>
            ) : detailData ? (
              <>
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Rincian Telaah &amp; Tindak Lanjut · {detailData.rekomendasi.nomor_rekomendasi}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {detailData.rekomendasi.nomor_lhp}
                      {detailData.rekomendasi.tanggal_lhp ? ` (${formatDateId(detailData.rekomendasi.tanggal_lhp)})` : ''} ·{' '}
                      {detailData.rekomendasi.objek_pengawasan}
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
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700">Judgement Pemeriksa</span>
                      <JudgementBadge status={detailData.rekomendasi.status_judgement} />
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Nama LHP</p>
                      <p className="font-medium text-slate-900 mt-0.5">{detailData.rekomendasi.judul_lhp || '-'}</p>
                    </div>
                    <div className="pt-2 border-t border-slate-200/80">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Temuan ({detailData.rekomendasi.nomor_temuan})
                        </p>
                        <span
                          className={`font-mono tabular-nums font-bold ${
                            Number(detailData.rekomendasi.nilai_temuan ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatRupiah(detailData.rekomendasi.nilai_temuan ?? 0)}
                        </span>
                      </div>
                      <p className="text-slate-700 mt-0.5 leading-relaxed">{detailData.rekomendasi.uraian_temuan}</p>
                    </div>
                    <div className="pt-2 border-t border-slate-200/80">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Rekomendasi / Saran
                      </p>
                      <p className="text-sm font-medium text-slate-900 mt-0.5 leading-relaxed">
                        {detailData.rekomendasi.uraian_rekomendasi}
                      </p>
                      <p className="text-slate-600 mt-1">
                        Penanggung Jawab:{' '}
                        <strong className="text-slate-800">{detailData.rekomendasi.pihak_bertanggung_jawab}</strong> · Target:{' '}
                        <strong className="text-slate-800">
                          {formatDateId(detailData.rekomendasi.target_penyelesaian)}
                        </strong>
                      </p>
                    </div>
                  </div>

                  <div>
                    <h4 className="font-bold text-slate-900 mb-2.5 flex items-center gap-1.5">
                      <History className="w-4 h-4 text-[#0B1F3A]" />
                      <span>
                        Riwayat Tindak Lanjut, Dokumen Evidence &amp; Hasil Telaah ({detailData.tindak_lanjut.length})
                      </span>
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
                                  <span className="font-mono font-bold text-[#0B1F3A]">Versi v{tl.versi_dokumen}</span>
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-700 font-medium">{tl.nama_sekolah}</span>
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-500">{formatDateId(tl.tanggal_tindak_lanjut)}</span>
                                </div>
                                <EvidenceStatusBadge status={tl.status_validasi_dokumen} />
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
                                      {tv.kekurangan_dokumen && (
                                        <p className="text-rose-700">Kekurangan: {tv.kekurangan_dokumen}</p>
                                      )}
                                      {tv.catatan_verifikasi && (
                                        <p className="text-slate-600">Catatan: {tv.catatan_verifikasi}</p>
                                      )}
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
