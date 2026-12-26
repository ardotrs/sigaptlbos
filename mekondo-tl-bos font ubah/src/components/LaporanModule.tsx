import { useCallback, useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { KABUPATEN_SULTRA, apiFetch, formatRupiah } from '../lib/api';
import { useRealtimeRefresh } from '../lib/realtime';
import { SultraLogo } from './SultraLogo';

const REPORT_TYPES = [
  { key: 'per-lhp', label: '1. Rekapitulasi Tindak Lanjut per LHP' },
  { key: 'per-sekolah', label: '2. Rekapitulasi Tindak Lanjut per Sekolah' },
  { key: 'per-kabupaten', label: '3. Rekapitulasi per Kabupaten / Kota' },
  { key: 'per-jenis-temuan', label: '4. Rekapitulasi Berdasarkan Jenis Temuan' },
  { key: 'per-judgement', label: '5. Rekapitulasi Status Judgement' },
  { key: 'tgr-bosp', label: '6. Rekapitulasi TGR BOSP' },
  { key: 'belum-ditindaklanjuti', label: '7. Daftar Rekomendasi Belum Ditindaklanjuti' },
  { key: 'dalam-proses', label: '8. Daftar Rekomendasi Masih Dalam Proses' },
  { key: 'telah-sesuai', label: '9. Daftar Rekomendasi Telah Sesuai' },
  { key: 'tidak-dapat-ditindaklanjuti', label: '10. Daftar Rekomendasi Tidak Dapat Ditindaklanjuti' },
];

const HEADER_LABELS: Record<string, string> = {
  nomor_lhp: 'Nomor LHP',
  tahun_pengawasan: 'Tahun',
  objek_pengawasan: 'Sekolah / Objek',
  jenjang_pendidikan: 'Jenjang',
  kabupaten_kota: 'Kabupaten / Kota',
  jenis_temuan: 'Jenis Temuan',
  status_judgement: 'Status Judgement',
  nomor_rekomendasi: 'No. Rekomendasi',
  uraian_rekomendasi: 'Uraian Rekomendasi',
  pihak_bertanggung_jawab: 'Penanggung Jawab',
  target_penyelesaian: 'Target',
  jumlah_temuan: 'Jml Temuan',
  jumlah_rekomendasi: 'Jml Rek.',
  sesuai: 'Sesuai',
  dalam_proses: 'Dalam Proses',
  belum_tl: 'Belum TL',
  tidak_dapat_tl: 'Tidak Dapat TL',
  persentase_sesuai: '% Selesai',
  persentase: 'Persentase (%)',
  nilai_temuan: 'Nilai Temuan',
  nilai_tgr: 'Kewajiban TGR',
  nilai_kerugian: 'Nilai Kerugian',
  nilai_harus_dikembalikan: 'Wajib Kembali',
  setoran_terverifikasi: 'Terverifikasi',
  total_setoran_terverifikasi: 'Setoran Sah',
  sisa_tgr: 'Sisa TGR',
  sisa_kerugian: 'Sisa Kerugian',
  status_pengembalian: 'Status TGR',
};

const CURRENCY_KEYS = new Set([
  'nilai_temuan',
  'nilai_tgr',
  'nilai_kerugian',
  'nilai_harus_dikembalikan',
  'setoran_terverifikasi',
  'total_setoran_terverifikasi',
  'sisa_tgr',
  'sisa_kerugian',
]);

export function LaporanModule() {
  const [reportType, setReportType] = useState('per-lhp');
  const [tahun, setTahun] = useState('');
  const [kabupaten, setKabupaten] = useState('');
  const [jenjang, setJenjang] = useState('');
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [pengaturan, setPengaturan] = useState<Record<string, string>>({});
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const [error, setError] = useState('');

  const requestSeqRef = useRef(0);

  const loadReport = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++requestSeqRef.current;
    if (!opts?.silent) {
      setLoading(true);
    }
    setError('');
    try {
      const qs = new URLSearchParams();
      if (tahun) qs.set('tahun', tahun);
      if (kabupaten) qs.set('kabupaten_kota', kabupaten);
      if (jenjang) qs.set('jenjang', jenjang);
      const [repRes, refRes] = await Promise.all([
        apiFetch<{ title: string; rows: any[] }>(`/reports/${reportType}?${qs.toString()}`),
        apiFetch<{ pengaturan: Record<string, string>; available_years?: number[] }>('/referensi'),
      ]);
      if (seq !== requestSeqRef.current) return;
      setTitle(repRes.title);
      setRows(repRes.rows);
      setPengaturan(refRes.pengaturan || {});
      if (Array.isArray(refRes.available_years)) {
        setAvailableYears(refRes.available_years);
      }
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.message || 'Gagal menyusun laporan.');
    } finally {
      if (seq === requestSeqRef.current && !opts?.silent) {
        setLoading(false);
      }
    }
  }, [reportType, tahun, kabupaten, jenjang]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadReport({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadReport]);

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
      'pengaturan',
    ],
    () => {
      loadReport({ silent: true });
    }
  );

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  function formatCell(key: string, val: unknown): string {
    if (val === null || val === undefined) return '-';
    if (CURRENCY_KEYS.has(key)) return formatRupiah(Number(val));
    if (key === 'persentase_sesuai' || key === 'persentase') return `${val}%`;
    return String(val);
  }

  async function handleExportExcel() {
    if (rows.length === 0 || exporting) return;
    setExporting('excel');
    try {
      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Laporan');

      sheet.addRow([
        pengaturan.format_kop_laporan || 'PEMERINTAH PROVINSI SULAWESI TENGGARA — INSPEKTORAT DAERAH',
      ]);
      sheet.addRow([title]);
      sheet.addRow([]);

      const headers = ['No', ...columns.map((col) => HEADER_LABELS[col] || col)];
      const headerRow = sheet.addRow(headers);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF0B1F3A' },
      };

      rows.forEach((row, idx) => {
        sheet.addRow([idx + 1, ...columns.map((col) => row[col] ?? '')]);
      });

      sheet.columns.forEach((column) => {
        column.width = 20;
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SIGAP-TL-BOS_${reportType}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || 'Gagal mengekspor laporan ke Excel.');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportPdf() {
    if (rows.length === 0 || exporting) return;
    setExporting('pdf');
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(
      pengaturan.format_kop_laporan || 'PEMERINTAH PROVINSI SULAWESI TENGGARA — INSPEKTORAT DAERAH',
      pageWidth / 2,
      14,
      { align: 'center' }
    );
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      pengaturan.alamat_instansi || 'Jl. Haluoleo Kompleks Bumi Praja Anduonohu, Kota Kendari',
      pageWidth / 2,
      19,
      { align: 'center' }
    );
    doc.setLineWidth(0.5);
    doc.line(14, 22, pageWidth - 14, 22);

    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(title, 14, 30);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Tanggal Cetak: ${new Date().toLocaleDateString('id-ID')} | Filter: ${tahun || 'Semua Tahun'}, ${
        kabupaten || 'Semua Kab/Kota'
      }, ${jenjang || 'Semua Jenjang'}`,
      14,
      35
    );

    const head = [columns.map((c) => HEADER_LABELS[c] || c)];
    const body = rows.map((r) => columns.map((c) => formatCell(c, r[c])));

    autoTable(doc, {
      startY: 40,
      head,
      body,
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [11, 31, 58], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const finalY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 12 : 160;
    if (finalY < doc.internal.pageSize.getHeight() - 35) {
      const signX = pageWidth - 78;
      doc.setFontSize(8.5);
      doc.text(`Kendari, ${new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })}`, signX, finalY);
      doc.text('Inspektur Daerah Provinsi Sulawesi Tenggara,', signX, finalY + 5);
      doc.setFont('helvetica', 'bold');
      doc.text(pengaturan.nama_inspektur || 'Inspektur Daerah', signX, finalY + 23);
      doc.setFont('helvetica', 'normal');
      doc.text(`NIP. ${pengaturan.nip_inspektur || '-'}`, signX, finalY + 28);
    }

      doc.save(`SIGAP-TL-BOS_${reportType}_${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (err: any) {
      setError(err?.message || 'Gagal mengekspor laporan ke PDF.');
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Rekapitulasi dan Laporan</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Penyusunan laporan formal Inspektorat Daerah dengan ekspor Excel, PDF, dan fasilitas pencetakan.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={rows.length === 0 || exporting !== null}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exporting === 'excel' ? 'Menyusun Excel...' : 'Ekspor Excel'}</span>
          </button>
          <button
            type="button"
            disabled={rows.length === 0 || exporting !== null}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg hover:bg-[#13325c] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            <span>{exporting === 'pdf' ? 'Menyusun PDF...' : 'Ekspor PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak</span>
          </button>
        </div>
      </div>

      {/* Report Selector & Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3 no-print">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Jenis Laporan Otomatis</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white font-medium"
          >
            {REPORT_TYPES.map((rt) => (
              <option key={rt.key} value={rt.key}>
                {rt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Tahun Pengawasan</label>
          <select
            value={tahun}
            onChange={(e) => setTahun(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">Semua Tahun</option>
            {(availableYears.length > 0
              ? availableYears
              : [new Date().getFullYear(), new Date().getFullYear() - 1, new Date().getFullYear() - 2]
            ).map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Kabupaten / Kota</label>
          <select
            value={kabupaten}
            onChange={(e) => setKabupaten(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">Semua Kab/Kota</option>
            {KABUPATEN_SULTRA.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Jenjang Pendidikan</label>
          <select
            value={jenjang}
            onChange={(e) => setJenjang(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="">Semua Jenjang</option>
            <option value="SMA">SMA</option>
            <option value="SMK">SMK</option>
            <option value="SLB">SLB</option>
          </select>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {/* Formal Printable Sheet */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
        <div className="flex items-center justify-center gap-4 pb-4 border-b-2 border-slate-900">
          <SultraLogo className="w-12 h-12" fallbackIconClassName="w-8 h-8 text-[#0B1F3A]" />
          <div className="text-center">
            <p className="text-sm font-bold text-slate-900 tracking-wide">
              {pengaturan.format_kop_laporan || 'PEMERINTAH PROVINSI SULAWESI TENGGARA — INSPEKTORAT DAERAH'}
            </p>
            <p className="text-xs text-slate-600 mt-0.5">
              {pengaturan.alamat_instansi || 'Jl. Haluoleo Kompleks Bumi Praja Anduonohu, Kota Kendari, Sulawesi Tenggara'}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dicetak melalui SIGAP TL-BOS · Total baris data: {rows.length}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-[#0B1F3A] text-white">
                <th className="py-2.5 px-3 font-semibold border border-slate-300 w-10 text-center">No</th>
                {columns.map((col) => (
                  <th key={col} className="py-2.5 px-3 font-semibold border border-slate-300 whitespace-nowrap">
                    {HEADER_LABELS[col] || col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={Math.max(2, columns.length + 1)} className="py-8 text-center text-slate-500">
                    Menyusun rekapitulasi laporan...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(2, columns.length + 1)} className="py-8 text-center text-slate-500">
                    Tidak ada data laporan untuk kriteria filter ini.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr key={idx} className="even:bg-slate-50">
                    <td className="py-2 px-3 border border-slate-300 text-center font-mono tabular-nums">
                      {idx + 1}
                    </td>
                    {columns.map((col) => {
                      const isNumeric =
                        CURRENCY_KEYS.has(col) ||
                        typeof row[col] === 'number' ||
                        col.startsWith('persentase');
                      return (
                        <td
                          key={col}
                          className={`py-2 px-3 border border-slate-300 ${
                            isNumeric ? 'font-mono tabular-nums text-right whitespace-nowrap' : ''
                          }`}
                        >
                          {formatCell(col, row[col])}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end pt-6 text-xs">
          <div className="w-72 text-left space-y-1">
            <p>
              Kendari, {new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
            <p className="font-semibold text-slate-900">Inspektur Daerah Provinsi Sulawesi Tenggara,</p>
            <div className="h-14" />
            <p className="font-bold text-slate-900 underline">
              {pengaturan.nama_inspektur || 'Dr. La Ode Muhammad Arsyad, M.Si., CGCAE'}
            </p>
            <p className="font-mono text-slate-700">NIP. {pengaturan.nip_inspektur || '19710412 199803 1 008'}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
