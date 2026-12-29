import { useCallback, useEffect, useRef, useState } from 'react';
import { FilterX, RefreshCw, Search, X } from 'lucide-react';
import { apiFetch, formatRupiah } from '../lib/api';
import { checkRevisionNow, useRealtimeRefresh, useRealtimeStatus } from '../lib/realtime';
import type { DashboardData, JudgementStatus, NavMenuKey } from '../types';

interface DashboardViewProps {
  onOpenLhpDetail: (lhpId: number) => void;
  onNavigateMenu?: (menu: NavMenuKey) => void;
}

const INITIAL_FILTERS = {
  tahun: '',
  nomor_lhp: '',
  kabupaten_kota: '',
  sekolah: '',
  jenjang: '',
  jenis_temuan: '',
  klasifikasi_tl: '',
  status_judgement: '',
  status_tgr: '',
};

const STATUS_COLORS: Record<JudgementStatus, { hex: string; label: string }> = {
  'Sesuai dengan rekomendasi': { hex: '#16A34A', label: 'Sesuai Rekomendasi' },
  'Belum sesuai dan masih dalam proses tindak lanjut': { hex: '#D97706', label: 'Dalam Proses' },
  'Belum ditindaklanjuti': { hex: '#DC2626', label: 'Belum Ditindaklanjuti' },
  'Tidak dapat ditindaklanjuti': { hex: '#64748B', label: 'Tidak Dapat Ditindaklanjuti' },
};

export function DashboardView({ onOpenLhpDetail, onNavigateMenu }: DashboardViewProps) {
  const realtimeStatus = useRealtimeStatus();
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [debouncedTextFilters, setDebouncedTextFilters] = useState({
    tahun: '',
    nomor_lhp: '',
    kabupaten_kota: '',
    sekolah: '',
  });
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Pagination states
  const [kabPage, setKabPage] = useState(1);
  const [kabPageSize, setKabPageSize] = useState(5);
  const [tahunPage, setTahunPage] = useState(1);
  const [tahunPageSize, setTahunPageSize] = useState(5);
  const [lhpPage, setLhpPage] = useState(1);
  const [lhpPageSize, setLhpPageSize] = useState(10);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTextFilters({
        tahun: filters.tahun,
        nomor_lhp: filters.nomor_lhp,
        kabupaten_kota: filters.kabupaten_kota,
        sekolah: filters.sekolah,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filters.tahun, filters.nomor_lhp, filters.kabupaten_kota, filters.sekolah]);

  const requestSeqRef = useRef(0);

  const loadDashboard = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const queryFilters = {
        ...debouncedTextFilters,
        jenjang: filters.jenjang,
        jenis_temuan: filters.jenis_temuan,
        klasifikasi_tl: filters.klasifikasi_tl,
        status_judgement: filters.status_judgement,
        status_tgr: filters.status_tgr,
      };
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(queryFilters)) {
        if (v && v.trim()) qs.set(k, v.trim());
      }
      const res = await apiFetch<DashboardData>(`/dashboard?${qs.toString()}`);
      if (seq !== requestSeqRef.current) return;
      setData(res);
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal memuat dashboard.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [
    debouncedTextFilters,
    filters.jenjang,
    filters.jenis_temuan,
    filters.klasifikasi_tl,
    filters.status_judgement,
    filters.status_tgr,
  ]);

  useEffect(() => {
    setKabPage(1);
    setTahunPage(1);
    setLhpPage(1);
  }, [
    debouncedTextFilters,
    filters.jenjang,
    filters.jenis_temuan,
    filters.klasifikasi_tl,
    filters.status_judgement,
    filters.status_tgr,
  ]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadDashboard({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadDashboard]);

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
      loadDashboard({ silent: true });
    }
  );

  const hasActiveFilter = Object.values(filters).some(Boolean);

  // Donut SVG math
  const donutRadius = 58;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const totalRecs = data?.kpis.jumlah_rekomendasi ?? 0;

  let cumulativeOffset = 0;
  const donutSegments = (data?.byStatus ?? []).map((item) => {
    const fraction = totalRecs > 0 ? item.count / totalRecs : 0;
    const strokeDasharray = `${fraction * donutCircumference} ${donutCircumference}`;
    const strokeDashoffset = -cumulativeOffset * donutCircumference;
    cumulativeOffset += fraction;
    return {
      ...item,
      strokeDasharray,
      strokeDashoffset,
      color: STATUS_COLORS[item.status].hex,
      shortLabel: STATUS_COLORS[item.status].label,
    };
  });

  const allKab = data?.byKabupaten ?? [];
  const maxKabTotal = Math.max(1, ...allKab.map((k) => k.total_rekomendasi));
  const kabTotalPages = Math.max(1, Math.ceil(allKab.length / kabPageSize));
  const safeKabPage = Math.min(kabPage, kabTotalPages);
  const pagedKab = allKab.slice((safeKabPage - 1) * kabPageSize, safeKabPage * kabPageSize);

  const allTahun = data?.byTahun ?? [];
  const tahunTotalPages = Math.max(1, Math.ceil(allTahun.length / tahunPageSize));
  const safeTahunPage = Math.min(tahunPage, tahunTotalPages);
  const pagedTahun = allTahun.slice((safeTahunPage - 1) * tahunPageSize, safeTahunPage * tahunPageSize);

  const allLhpSummary = data?.recentSummary ?? [];
  const lhpTotalPages = Math.max(1, Math.ceil(allLhpSummary.length / lhpPageSize));
  const safeLhpPage = Math.min(lhpPage, lhpTotalPages);
  const pagedLhpSummary = allLhpSummary.slice((safeLhpPage - 1) * lhpPageSize, safeLhpPage * lhpPageSize);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Dashboard Monitoring Tindak Lanjut Pengawasan
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Ikhtisar progres penyelesaian rekomendasi Dana BOSP dan pemulihan TGR pada SMA, SMK, dan SLB se-Sulawesi Tenggara.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => setFilters(INITIAL_FILTERS)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>Reset Filter</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void checkRevisionNow(true);
              void loadDashboard();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || realtimeStatus.syncing ? 'animate-spin' : ''}`} />
            <span>Perbarui Data</span>
          </button>
        </div>
      </div>

      {/* 9-Dimension Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Tahun LHP</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                inputMode="numeric"
                value={filters.tahun}
                onChange={(e) => setFilters((f) => ({ ...f, tahun: e.target.value }))}
                placeholder="Ketik tahun (cth: 2024)..."
                className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
              />
              {filters.tahun && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, tahun: '' }))}
                  aria-label="Hapus tahun"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nomor LHP</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={filters.nomor_lhp}
                onChange={(e) => setFilters((f) => ({ ...f, nomor_lhp: e.target.value }))}
                placeholder="Ketik nomor LHP..."
                className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
              />
              {filters.nomor_lhp && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, nomor_lhp: '' }))}
                  aria-label="Hapus nomor LHP"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Kab/Kota</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={filters.kabupaten_kota}
                onChange={(e) => setFilters((f) => ({ ...f, kabupaten_kota: e.target.value }))}
                placeholder="Ketik kab/kota..."
                className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
              />
              {filters.kabupaten_kota && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, kabupaten_kota: '' }))}
                  aria-label="Hapus kab/kota"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nama Sekolah</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={filters.sekolah}
                onChange={(e) => setFilters((f) => ({ ...f, sekolah: e.target.value }))}
                placeholder="Ketik nama sekolah..."
                className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
              />
              {filters.sekolah && (
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, sekolah: '' }))}
                  aria-label="Hapus nama sekolah"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Jenjang Pendidikan</label>
            <select
              value={filters.jenjang}
              onChange={(e) => setFilters((f) => ({ ...f, jenjang: e.target.value }))}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="">Semua Jenjang</option>
              <option value="SMA">SMA</option>
              <option value="SMK">SMK</option>
              <option value="SLB">SLB</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Jenis Temuan</label>
            <select
              value={filters.jenis_temuan}
              onChange={(e) => setFilters((f) => ({ ...f, jenis_temuan: e.target.value }))}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="">Semua Jenis Temuan</option>
              {data?.filterOptions.jenis_temuan.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Kategori Tindak Lanjut</label>
            <select
              value={filters.klasifikasi_tl}
              onChange={(e) => setFilters((f) => ({ ...f, klasifikasi_tl: e.target.value }))}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="">Semua Kategori TL</option>
              {data?.filterOptions.klasifikasi_tl.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Status Judgement</label>
            <select
              value={filters.status_judgement}
              onChange={(e) => setFilters((f) => ({ ...f, status_judgement: e.target.value }))}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="">Semua Status</option>
              <option value="Sesuai dengan rekomendasi">Sesuai dengan rekomendasi</option>
              <option value="Belum sesuai dan masih dalam proses tindak lanjut">Belum sesuai / dalam proses</option>
              <option value="Belum ditindaklanjuti">Belum ditindaklanjuti</option>
              <option value="Tidak dapat ditindaklanjuti">Tidak dapat ditindaklanjuti</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Status TGR BOSP</label>
            <select
              value={filters.status_tgr}
              onChange={(e) => setFilters((f) => ({ ...f, status_tgr: e.target.value }))}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="">Semua Status TGR</option>
              <option value="Lunas">Lunas</option>
              <option value="Sebagian">Sebagian</option>
              <option value="Belum Dibayar">Belum Dibayar</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}

      {/* 12 KPI Grid */}
      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KpiCard
              label="Jumlah LHP"
              value={data.kpis.jumlah_lhp}
              sub="Buka Database LHP"
              onClick={onNavigateMenu ? () => onNavigateMenu('lhp') : undefined}
            />
            <KpiCard
              label="Sekolah / Objek"
              value={data.kpis.jumlah_sekolah}
              sub="Satuan pendidikan terperiksa"
            />
            <KpiCard
              label="Jumlah Temuan"
              value={data.kpis.jumlah_temuan}
              sub="Lihat Temuan & Rekomendasi"
              onClick={onNavigateMenu ? () => onNavigateMenu('temuan_rekomendasi') : undefined}
            />
            <KpiCard
              label="Jumlah Rekomendasi"
              value={data.kpis.jumlah_rekomendasi}
              sub="Lihat Monitoring Tindak Lanjut"
              onClick={onNavigateMenu ? () => onNavigateMenu('tindak_lanjut') : undefined}
            />

            <KpiCard
              label="Rekomendasi Sesuai"
              value={data.kpis.rekomendasi_sesuai}
              sub={`${data.kpis.persentase_penyelesaian}% · Klik untuk filter`}
              tone="emerald"
              active={filters.status_judgement === 'Sesuai dengan rekomendasi'}
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  status_judgement:
                    f.status_judgement === 'Sesuai dengan rekomendasi' ? '' : 'Sesuai dengan rekomendasi',
                }))
              }
            />
            <KpiCard
              label="Belum Sesuai / Proses"
              value={data.kpis.rekomendasi_dalam_proses}
              sub="Dalam proses · Klik untuk filter"
              tone="amber"
              active={filters.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut'}
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  status_judgement:
                    f.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut'
                      ? ''
                      : 'Belum sesuai dan masih dalam proses tindak lanjut',
                }))
              }
            />
            <KpiCard
              label="Belum Ditindaklanjuti"
              value={data.kpis.rekomendasi_belum_tl}
              sub="Atensi segera · Klik untuk filter"
              tone="red"
              active={filters.status_judgement === 'Belum ditindaklanjuti'}
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  status_judgement:
                    f.status_judgement === 'Belum ditindaklanjuti' ? '' : 'Belum ditindaklanjuti',
                }))
              }
            />
            <KpiCard
              label="Tidak Dapat Ditindaklanjuti"
              value={data.kpis.rekomendasi_tidak_dapat_tl}
              sub="Klik untuk filter"
              tone="slate"
              active={filters.status_judgement === 'Tidak dapat ditindaklanjuti'}
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  status_judgement:
                    f.status_judgement === 'Tidak dapat ditindaklanjuti' ? '' : 'Tidak dapat ditindaklanjuti',
                }))
              }
            />
          </div>

          {/* 4 Financial & Completion KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => onNavigateMenu?.('tgr_bosp')}
              className="bg-white border border-slate-200 hover:border-blue-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs font-medium text-slate-500">Total Nilai TGR BOSP</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {formatRupiah(data.kpis.total_nilai_tgr)}
              </p>
              <p className="text-xs text-blue-700 mt-1 font-medium">Buka Monitoring TGR BOSP →</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateMenu?.('tgr_bosp')}
              className="bg-white border border-slate-200 hover:border-emerald-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs font-medium text-slate-500">Pengembalian Terverifikasi</p>
              <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
                {formatRupiah(data.kpis.total_pengembalian_terverifikasi)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Hanya setoran berstatus terverifikasi</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateMenu?.('tgr_bosp')}
              className="bg-white border border-slate-200 hover:border-red-300 rounded-lg p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs font-medium text-slate-500">Sisa TGR Belum Dipulihkan</p>
              <p className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
                {formatRupiah(data.kpis.sisa_tgr)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Selisih kewajiban dikurangi setoran sah</p>
            </button>
            <div className="bg-[#0B1F3A] text-white rounded-lg p-4">
              <p className="text-xs font-medium text-blue-200">Persentase Penyelesaian TL</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1.5">
                {data.kpis.persentase_penyelesaian}%
              </p>
              <div className="w-full h-2 bg-white/15 rounded-full overflow-hidden mt-2.5">
                <div
                  className="h-full bg-emerald-400 transition-all"
                  style={{ width: `${Math.min(100, data.kpis.persentase_penyelesaian)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Donut Chart */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900">Komposisi Status Judgement</h2>
              <p className="text-xs text-slate-500 mt-0.5 mb-5">
                Distribusi penilaian akhir Tim Pemeriksa atas seluruh rekomendasi
              </p>

              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="relative w-40 h-40 shrink-0 flex items-center justify-center">
                  <svg viewBox="0 0 150 150" className="w-full h-full -rotate-90">
                    <circle
                      cx="75"
                      cy="75"
                      r={donutRadius}
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="18"
                    />
                    {donutSegments.map((seg) =>
                      seg.count > 0 ? (
                        <circle
                          key={seg.status}
                          cx="75"
                          cy="75"
                          r={donutRadius}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth="18"
                          strokeDasharray={seg.strokeDasharray}
                          strokeDashoffset={seg.strokeDashoffset}
                        />
                      ) : null
                    )}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {totalRecs}
                    </span>
                    <span className="text-[11px] text-slate-500">Rekomendasi</span>
                  </div>
                </div>

                <div className="flex-1 w-full space-y-1.5">
                  {donutSegments.map((seg) => {
                    const isSelected = filters.status_judgement === seg.status;
                    return (
                      <button
                        key={seg.status}
                        type="button"
                        onClick={() =>
                          setFilters((f) => ({
                            ...f,
                            status_judgement: f.status_judgement === seg.status ? '' : seg.status,
                          }))
                        }
                        className={`w-full flex items-center justify-between text-xs gap-2 px-2 py-1.5 rounded-md transition-colors cursor-pointer text-left ${
                          isSelected
                            ? 'bg-blue-50 ring-1 ring-blue-300 font-semibold'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span className="text-slate-700 truncate">{seg.shortLabel}</span>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                          {seg.count} ({seg.percentage}%)
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Kabupaten Bar Chart (Show 5 entries) */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Sebaran Tindak Lanjut per Kabupaten / Kota
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 mb-5">
                  Perbandingan rekomendasi sesuai, dalam proses, dan belum ditindaklanjuti
                </p>

                {allKab.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Tidak ada data untuk kombinasi filter yang dipilih.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {pagedKab.map((kab) => {
                      const wSesuai = (kab.sesuai / maxKabTotal) * 100;
                      const wProses = (kab.dalam_proses / maxKabTotal) * 100;
                      const wBelum = (kab.belum_tl / maxKabTotal) * 100;
                      const wTidak = (kab.tidak_dapat_tl / maxKabTotal) * 100;
                      const isKabSelected = filters.kabupaten_kota === kab.kabupaten_kota;
                      return (
                        <button
                          key={kab.kabupaten_kota}
                          type="button"
                          onClick={() =>
                            setFilters((f) => ({
                              ...f,
                              kabupaten_kota:
                                f.kabupaten_kota === kab.kabupaten_kota ? '' : kab.kabupaten_kota,
                            }))
                          }
                          title="Klik untuk memfilter dashboard menurut kabupaten/kota ini"
                          className={`w-full text-left space-y-1 p-1.5 -mx-1.5 rounded-md transition-colors cursor-pointer ${
                            isKabSelected ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800">{kab.kabupaten_kota}</span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {kab.sesuai}/{kab.total_rekomendasi} selesai
                            </span>
                          </div>
                          <div className="w-full h-3 bg-slate-100 rounded overflow-hidden flex">
                            {wSesuai > 0 && (
                              <div
                                style={{ width: `${wSesuai}%` }}
                                className="bg-emerald-600 h-full"
                                title={`Sesuai: ${kab.sesuai}`}
                              />
                            )}
                            {wProses > 0 && (
                              <div
                                style={{ width: `${wProses}%` }}
                                className="bg-amber-500 h-full"
                                title={`Dalam Proses: ${kab.dalam_proses}`}
                              />
                            )}
                            {wBelum > 0 && (
                              <div
                                style={{ width: `${wBelum}%` }}
                                className="bg-red-600 h-full"
                                title={`Belum TL: ${kab.belum_tl}`}
                              />
                            )}
                            {wTidak > 0 && (
                              <div
                                style={{ width: `${wTidak}%` }}
                                className="bg-slate-400 h-full"
                                title={`Tidak Dapat TL: ${kab.tidak_dapat_tl}`}
                              />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {allKab.length > 0 && (
                <div className="pt-3 mt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5">
                      <span>Show</span>
                      <select
                        value={kabPageSize}
                        onChange={(e) => {
                          setKabPageSize(Number(e.target.value));
                          setKabPage(1);
                        }}
                        className="px-2 py-0.5 border border-slate-300 rounded bg-white text-slate-800 font-mono"
                      >
                        <option value={5}>5</option>
                        <option value={10}>10</option>
                        <option value={25}>25</option>
                      </select>
                      <span>entries</span>
                    </label>
                    <span className="text-slate-500">
                      ({pagedKab.length}/{allKab.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeKabPage <= 1}
                      onClick={() => setKabPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                    >
                      Sebelumnya
                    </button>
                    <span className="font-mono tabular-nums">
                      {safeKabPage}/{kabTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeKabPage >= kabTotalPages}
                      onClick={() => setKabPage((p) => Math.min(kabTotalPages, p + 1))}
                      className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Trend & Kategori Temuan */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Tren Penyelesaian per Tahun Pengawasan</h2>
                <p className="text-xs text-slate-500 mt-0.5 mb-4">
                  Perbandingan jumlah rekomendasi dan tingkat penyelesaian lintas tahun anggaran
                </p>
                <div className="space-y-3">
                  {pagedTahun.map((t) => (
                    <div key={t.tahun} className="flex items-center gap-4 py-2 border-b border-slate-100 last:border-0">
                      <span className="font-mono tabular-nums text-sm font-bold text-[#0B1F3A] w-14 shrink-0">
                        {t.tahun}
                      </span>
                      <div className="flex-1">
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600">
                            {t.total_lhp} LHP · {t.total_rekomendasi} Rekomendasi
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {t.persentase_sesuai}% Sesuai
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 rounded overflow-hidden">
                          <div
                            className="h-full bg-[#0B1F3A]"
                            style={{ width: `${t.persentase_sesuai}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                  {allTahun.length === 0 && (
                    <p className="text-xs text-slate-500 py-4">Tidak ada data tren tahunan.</p>
                  )}
                </div>
              </div>

              {allTahun.length > 0 && (
                <div className="pt-3 mt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5">
                      <span>Show</span>
                      <select
                        value={tahunPageSize}
                        onChange={(e) => {
                          setTahunPageSize(Number(e.target.value));
                          setTahunPage(1);
                        }}
                        className="px-2 py-0.5 border border-slate-300 rounded bg-white text-slate-800 font-mono"
                      >
                        <option value={5}>5</option>
                        <option value={10}>10</option>
                        <option value={25}>25</option>
                      </select>
                      <span>entries</span>
                    </label>
                    <span className="text-slate-500">
                      ({pagedTahun.length}/{allTahun.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeTahunPage <= 1}
                      onClick={() => setTahunPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                    >
                      Sebelumnya
                    </button>
                    <span className="font-mono tabular-nums">
                      {safeTahunPage}/{tahunTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeTahunPage >= tahunTotalPages}
                      onClick={() => setTahunPage((p) => Math.min(tahunTotalPages, p + 1))}
                      className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900">Klasifikasi Temuan Pengawasan</h2>
              <p className="text-xs text-slate-500 mt-0.5 mb-4">
                Frekuensi karakteristik temuan dan total nilai nominal temuan
              </p>
              <div className="space-y-2.5">
                {data.byKategoriTemuan.map((k) => (
                  <div
                    key={k.kategori}
                    className="flex items-center justify-between py-2 border-b border-slate-100 last:border-0 text-xs"
                  >
                    <div>
                      <p className="font-medium text-slate-800">{k.kategori}</p>
                      <p className="text-slate-500">{k.count} temuan tercatat</p>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {formatRupiah(k.total_nilai)}
                    </span>
                  </div>
                ))}
                {data.byKategoriTemuan.length === 0 && (
                  <p className="text-xs text-slate-500 py-4">Tidak ada data klasifikasi temuan.</p>
                )}
              </div>
            </div>
          </div>

          {/* Summary Table (Navy Header + Show 10 entries) */}
          <div className="bg-white border border-slate-200/90 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Ringkasan Progres Tindak Lanjut per LHP
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Klik nomor LHP untuk menelusuri detail temuan, bukti dukung, dan judgement
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0B1F3A] text-white">
                    <th className="py-3 px-4 font-semibold border-b border-r border-white/15">Nomor LHP</th>
                    <th className="py-3 px-4 font-semibold border-b border-r border-white/15">Sekolah / Objek</th>
                    <th className="py-3 px-4 font-semibold border-b border-r border-white/15">Kabupaten / Kota</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Tahun</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Temuan</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Rekomendasi</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Sesuai</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Proses</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-r border-white/15">Belum TL</th>
                    <th className="py-3 px-4 font-semibold text-right border-b border-white/15">Sisa TGR</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:last-child>td]:border-b-0">
                  {pagedLhpSummary.map((row) => (
                    <tr key={row.lhp_id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums border-b border-r border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => onOpenLhpDetail(row.lhp_id)}
                          className="text-blue-800 hover:underline font-medium text-left cursor-pointer"
                        >
                          {row.nomor_lhp}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 border-b border-r border-slate-200/70">
                        {row.objek_pengawasan}{' '}
                        <span className="text-slate-400 font-normal">({row.jenjang_pendidikan})</span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 border-b border-r border-slate-200/70">
                        {row.kabupaten_kota}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 border-b border-r border-slate-200/70">
                        {row.tahun_pengawasan}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 border-b border-r border-slate-200/70">
                        {row.total_temuan}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-900 font-semibold border-b border-r border-slate-200/70">
                        {row.total_rekomendasi}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-emerald-700 font-semibold border-b border-r border-slate-200/70">
                        {row.sesuai}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-amber-700 border-b border-r border-slate-200/70">
                        {row.dalam_proses}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-red-700 border-b border-r border-slate-200/70">
                        {row.belum_tl}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-900 border-b border-slate-200/70">
                        {formatRupiah(row.sisa_tgr)}
                      </td>
                    </tr>
                  ))}
                  {allLhpSummary.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-500">
                        Tidak ada ringkasan LHP yang sesuai dengan filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Ringkasan LHP (Default 10 entries) */}
            <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span>Show</span>
                  <select
                    value={lhpPageSize}
                    onChange={(e) => {
                      setLhpPageSize(Number(e.target.value));
                      setLhpPage(1);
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
                  Menampilkan {pagedLhpSummary.length} dari {allLhpSummary.length} LHP
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeLhpPage <= 1}
                  onClick={() => setLhpPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                >
                  Sebelumnya
                </button>
                <span className="font-mono tabular-nums">
                  Hal {safeLhpPage}/{lhpTotalPages}
                </span>
                <button
                  type="button"
                  disabled={safeLhpPage >= lhpTotalPages}
                  onClick={() => setLhpPage((p) => Math.min(lhpTotalPages, p + 1))}
                  className="px-2.5 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone = 'default',
  active = false,
  onClick,
}: {
  label: string;
  value: number;
  sub: string;
  tone?: 'default' | 'emerald' | 'amber' | 'red' | 'slate';
  active?: boolean;
  onClick?: () => void;
}) {
  const colorClass =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
      ? 'text-amber-700'
      : tone === 'red'
      ? 'text-red-700'
      : tone === 'slate'
      ? 'text-slate-700'
      : 'text-slate-900';

  const baseClass = `bg-white border rounded-lg p-4 text-left transition-all ${
    active ? 'border-blue-500 ring-2 ring-blue-200' : 'border-slate-200'
  } ${onClick ? 'hover:border-slate-300 hover:shadow-xs cursor-pointer' : ''}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${colorClass}`}>{value}</p>
        <p className="text-xs text-slate-500 mt-1">{sub}</p>
      </button>
    );
  }

  return (
    <div className={baseClass}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${colorClass}`}>{value}</p>
      <p className="text-xs text-slate-500 mt-1">{sub}</p>
    </div>
  );
}
