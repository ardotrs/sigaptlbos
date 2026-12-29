export type UserRole =
  | 'Administrator'
  | 'Pengelola Evaluasi dan Pelaporan'
  | 'Tim Pemeriksa/Verifikator'
  | 'Pimpinan/Reviewer'
  | 'Pengguna Pembaca';

export type JudgementStatus =
  | 'Sesuai dengan rekomendasi'
  | 'Belum sesuai dan masih dalam proses tindak lanjut'
  | 'Belum ditindaklanjuti'
  | 'Tidak dapat ditindaklanjuti';

export type TgrStatus = 'Lunas' | 'Sebagian' | 'Belum Dibayar';

export type NavMenuKey =
  | 'dashboard'
  | 'lhp'
  | 'temuan_rekomendasi'
  | 'tindak_lanjut'
  | 'telaah_verifikasi'
  | 'tgr_bosp'
  | 'laporan'
  | 'pengguna'
  | 'pengaturan';

export interface AuthUser {
  id: number;
  username: string;
  nama_lengkap: string;
  nip: string;
  jabatan: string;
  email: string;
  role: UserRole;
  is_active: number;
}

export interface AuthStatusResponse {
  needsBootstrap: boolean;
  hasEnvPasscode: boolean;
  appName: string;
  instansi: string;
  storageMode?: 'turso' | 'local' | 'ephemeral-tmp';
  storagePersistent?: boolean;
  storageLabel?: string;
  hasSessionSecret?: boolean;
}

export interface ReferensiSekolah {
  id: number;
  npsn: string;
  nama_sekolah: string;
  jenjang: 'SMA' | 'SMK' | 'SLB';
  kabupaten_kota: string;
  kepala_sekolah: string;
  alamat: string;
}

export interface ReferensiKlasifikasi {
  id: number;
  kode: string;
  nama: string;
  deskripsi: string;
  is_active: number;
}

export interface LhpRecord {
  id: number;
  nomor_lhp: string;
  tanggal_lhp: string;
  tahun_pengawasan: number;
  judul_lhp: string;
  jenis_pengawasan: string;
  bidang_pelaksana: string;
  ketua_tim: string;
  anggota_tim: string;
  objek_pengawasan: string;
  sekolah_id: number | null;
  jenjang_pendidikan: string;
  kabupaten_kota: string;
  link_dokumen_lhp: string;
  is_archived: number;
  jumlah_temuan?: number;
  jumlah_rekomendasi?: number;
  penanggung_jawab_summary?: string | null;
  rekomendasi_sesuai?: number;
  rekomendasi_belum_selesai?: number;
  rekomendasi_belum_tl?: number;
  rekomendasi_tidak_dapat_tl?: number;
  created_at: string;
  updated_at: string;
}

export interface TemuanRecord {
  id: number;
  lhp_id: number;
  nomor_lhp?: string;
  tahun_pengawasan?: number;
  objek_pengawasan?: string;
  kabupaten_kota?: string;
  jenjang_pendidikan?: string;
  nomor_temuan: string;
  uraian_temuan: string;
  kategori_temuan: string[];
  sebab: string;
  akibat: string;
  nilai_temuan: number;
  keterangan_tambahan: string;
  is_archived: number;
  jumlah_rekomendasi?: number;
  created_at: string;
  updated_at: string;
}

export interface RekomendasiRecord {
  id: number;
  temuan_id: number;
  lhp_id?: number;
  nomor_lhp?: string;
  judul_lhp?: string;
  tanggal_lhp?: string;
  tahun_pengawasan?: number;
  objek_pengawasan?: string;
  jenjang_pendidikan?: string;
  kabupaten_kota?: string;
  nomor_temuan?: string;
  uraian_temuan?: string;
  kategori_temuan?: string[];
  nilai_temuan?: number;
  nomor_rekomendasi: string;
  uraian_rekomendasi: string;
  pihak_bertanggung_jawab: string;
  target_penyelesaian: string;
  klasifikasi_tindak_lanjut: string;
  status_judgement: JudgementStatus;
  jumlah_tindak_lanjut?: number;
  latest_tl_tanggal?: string | null;
  latest_tl_status?: string | null;
  latest_tl?: TindakLanjutRecord | null;
  has_tgr?: boolean;
  tgr_nilai_harus_dikembalikan?: number;
  tgr_total_terverifikasi?: number;
  tgr_sisa?: number;
  tgr_status?: TgrStatus | null;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

export interface TindakLanjutRecord {
  id: number;
  rekomendasi_id: number;
  nomor_rekomendasi?: string;
  uraian_rekomendasi?: string;
  klasifikasi_tindak_lanjut?: string;
  target_penyelesaian?: string;
  pihak_bertanggung_jawab?: string;
  nomor_temuan?: string;
  uraian_temuan?: string;
  nilai_temuan?: number;
  nomor_lhp?: string;
  judul_lhp?: string;
  tanggal_lhp?: string;
  objek_pengawasan?: string;
  tahun_pengawasan?: number;
  kabupaten_kota?: string;
  jenjang_pendidikan?: string;
  status_judgement?: JudgementStatus;
  nama_sekolah: string;
  tanggal_tindak_lanjut: string;
  uraian_tindakan: string;
  pihak_menyampaikan: string;
  link_evidence: string;
  nama_dokumen: string;
  jenis_dokumen: string;
  tanggal_dokumen: string;
  keterangan_dokumen: string;
  status_validasi_dokumen: 'Menunggu Telaah' | 'Tervalidasi' | 'Perlu Perbaikan' | 'Ditolak';
  versi_dokumen: number;
  riwayat_sebelumnya_id: number | null;
  keterangan: string;
  jumlah_telaah?: number;
  created_at: string;
}

export interface TelaahVerifikasiRecord {
  id: number;
  tindak_lanjut_id: number;
  rekomendasi_id?: number;
  nomor_rekomendasi?: string;
  nomor_lhp?: string;
  nama_sekolah?: string;
  nama_tim_pemeriksa: string;
  tanggal_verifikasi: string;
  uraian_hasil_telaah: string;
  kesesuaian_substansi: 'Sesuai' | 'Sebagian Sesuai' | 'Tidak Sesuai';
  kecukupan_bukti: 'Cukup' | 'Kurang' | 'Tidak Memadai';
  kekurangan_dokumen: string;
  catatan_verifikasi: string;
  link_evidence_terverifikasi: string;
  created_at: string;
}

export interface JudgementRecord {
  id: number;
  rekomendasi_id: number;
  tindak_lanjut_id: number | null;
  nomor_rekomendasi?: string;
  uraian_rekomendasi?: string;
  nomor_lhp?: string;
  objek_pengawasan?: string;
  kabupaten_kota?: string;
  tahun_pengawasan?: number;
  status_sebelumnya: string;
  status_judgement: JudgementStatus;
  dasar_pertimbangan: string;
  catatan_tim_pemeriksa: string;
  tanggal_penetapan: string;
  nama_pemeriksa: string;
  perlu_persetujuan_pimpinan: number;
  status_persetujuan: 'Tidak Diperlukan' | 'Menunggu Persetujuan' | 'Disetujui' | 'Ditolak';
  disetujui_oleh: string | null;
  tanggal_persetujuan: string | null;
  catatan_pimpinan: string | null;
  created_at: string;
}

export interface TgrSetoranRecord {
  id: number;
  tgr_id: number;
  tanggal_penyetoran: string;
  nomor_bukti_setor: string;
  jumlah_setor: number;
  link_bukti_setor: string;
  status_verifikasi: 'Menunggu Verifikasi' | 'Terverifikasi' | 'Ditolak';
  diverifikasi_oleh: string | null;
  tanggal_verifikasi: string | null;
  catatan: string;
  created_at: string;
}

export interface TgrBospRecord {
  id: number;
  rekomendasi_id: number | null;
  nama_sekolah?: string;
  tahun?: number | null;
  nomor_rekomendasi: string;
  uraian_rekomendasi: string;
  pihak_bertanggung_jawab: string;
  target_penyelesaian: string;
  klasifikasi_tindak_lanjut: string;
  status_judgement: JudgementStatus | string;
  nomor_temuan: string;
  uraian_temuan: string;
  sebab: string;
  akibat: string;
  nilai_temuan: number;
  nomor_lhp: string;
  judul_lhp: string;
  tanggal_lhp: string;
  tahun_pengawasan: number;
  jenis_pengawasan: string;
  bidang_pelaksana: string;
  ketua_tim: string;
  objek_pengawasan: string;
  jenjang_pendidikan: string;
  kabupaten_kota: string;
  link_dokumen_lhp: string;
  link_evidence?: string;
  nilai_kerugian: number;
  nilai_harus_dikembalikan: number;
  total_setoran_terverifikasi: number;
  total_setoran_menunggu: number;
  sisa_kerugian: number;
  status_pengembalian: TgrStatus;
  catatan_verifikasi: string;
  setoran: TgrSetoranRecord[];
  updated_at: string;
}

export interface DashboardData {
  kpis: {
    jumlah_lhp: number;
    jumlah_sekolah: number;
    jumlah_temuan: number;
    jumlah_rekomendasi: number;
    rekomendasi_sesuai: number;
    rekomendasi_dalam_proses: number;
    rekomendasi_belum_tl: number;
    rekomendasi_tidak_dapat_tl: number;
    total_nilai_tgr: number;
    total_pengembalian_terverifikasi: number;
    sisa_tgr: number;
    persentase_penyelesaian: number;
  };
  byStatus: Array<{ status: JudgementStatus; count: number; percentage: number }>;
  byKabupaten: Array<{
    kabupaten_kota: string;
    total_rekomendasi: number;
    sesuai: number;
    dalam_proses: number;
    belum_tl: number;
    tidak_dapat_tl: number;
    nilai_tgr: number;
    sisa_tgr: number;
  }>;
  byKategoriTemuan: Array<{ kategori: string; count: number; total_nilai: number }>;
  byTahun: Array<{
    tahun: number;
    total_lhp: number;
    total_rekomendasi: number;
    sesuai: number;
    persentase_sesuai: number;
  }>;
  recentSummary: Array<{
    lhp_id: number;
    nomor_lhp: string;
    tahun_pengawasan: number;
    objek_pengawasan: string;
    kabupaten_kota: string;
    jenjang_pendidikan: string;
    total_temuan: number;
    total_rekomendasi: number;
    sesuai: number;
    dalam_proses: number;
    belum_tl: number;
    sisa_tgr: number;
  }>;
  filterOptions: {
    tahun: number[];
    kabupaten_kota: string[];
    sekolah: string[];
    lhp: Array<{ id: number; nomor_lhp: string; objek_pengawasan: string }>;
    jenis_temuan: string[];
    klasifikasi_tl: string[];
  };
}

export interface AuditTrailRecord {
  id: number;
  user_id: number | null;
  username: string;
  nama_lengkap: string;
  role: string;
  aksi: string;
  entitas: string;
  entitas_id: string;
  ringkasan: string;
  detail_json: string;
  created_at: string;
}
