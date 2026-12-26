import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const cwdDbPath = path.resolve(process.cwd(), 'data', 'mekondo.db');
const moduleDbPath = path.resolve(__dirname, '..', 'data', 'mekondo.db');
const defaultDbPath = fs.existsSync(cwdDbPath) ? cwdDbPath : moduleDbPath;
const configuredDbPath = process.env.DB_PATH?.trim() || '';

function resolveDbPath(): string {
  if (!isServerless) {
    return configuredDbPath ? path.resolve(configuredDbPath) : defaultDbPath;
  }

  // Serverless filesystems (e.g. Vercel /var/task) are read-only; only /tmp is writable.
  const tmpDbPath =
    configuredDbPath && path.isAbsolute(configuredDbPath) && configuredDbPath.startsWith('/tmp/')
      ? configuredDbPath
      : path.join('/tmp', configuredDbPath ? path.basename(configuredDbPath) : 'mekondo.db');

  if (!fs.existsSync(tmpDbPath)) {
    const candidateSource =
      configuredDbPath &&
      !configuredDbPath.startsWith('/tmp/') &&
      fs.existsSync(path.resolve(configuredDbPath))
        ? path.resolve(configuredDbPath)
        : defaultDbPath;
    if (fs.existsSync(candidateSource)) {
      try {
        const parent = path.dirname(tmpDbPath);
        if (!fs.existsSync(parent)) {
          fs.mkdirSync(parent, { recursive: true });
        }
        fs.copyFileSync(candidateSource, tmpDbPath);
      } catch (err) {
        console.error('Failed to copy SQLite DB to /tmp:', err);
      }
    }
  }
  return tmpDbPath;
}

const dbPath = resolveDbPath();
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 8000');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -64000');
db.pragma('mmap_size = 268435456');
db.pragma('wal_autocheckpoint = 1000');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      nama_lengkap TEXT NOT NULL,
      nip TEXT NOT NULL DEFAULT '',
      jabatan TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN (
        'Administrator',
        'Pengelola Evaluasi dan Pelaporan',
        'Tim Pemeriksa/Verifikator',
        'Pimpinan/Reviewer',
        'Pengguna Pembaca'
      )),
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS server_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_trail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT NOT NULL,
      nama_lengkap TEXT NOT NULL,
      role TEXT NOT NULL,
      aksi TEXT NOT NULL,
      entitas TEXT NOT NULL,
      entitas_id TEXT NOT NULL,
      ringkasan TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS referensi_sekolah (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      npsn TEXT NOT NULL UNIQUE,
      nama_sekolah TEXT NOT NULL,
      jenjang TEXT NOT NULL CHECK (jenjang IN ('SMA', 'SMK', 'SLB')),
      kabupaten_kota TEXT NOT NULL,
      kepala_sekolah TEXT NOT NULL DEFAULT '',
      alamat TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS referensi_klasifikasi_temuan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kode TEXT NOT NULL UNIQUE,
      nama TEXT NOT NULL UNIQUE,
      deskripsi TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pengaturan_sistem (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lhp (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nomor_lhp TEXT NOT NULL UNIQUE,
      tanggal_lhp TEXT NOT NULL,
      tahun_pengawasan INTEGER NOT NULL,
      judul_lhp TEXT NOT NULL,
      jenis_pengawasan TEXT NOT NULL,
      bidang_pelaksana TEXT NOT NULL,
      ketua_tim TEXT NOT NULL,
      anggota_tim TEXT NOT NULL DEFAULT '',
      objek_pengawasan TEXT NOT NULL,
      sekolah_id INTEGER,
      jenjang_pendidikan TEXT NOT NULL DEFAULT 'SMA',
      kabupaten_kota TEXT NOT NULL,
      link_dokumen_lhp TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sekolah_id) REFERENCES referensi_sekolah(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS temuan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lhp_id INTEGER NOT NULL,
      nomor_temuan TEXT NOT NULL,
      uraian_temuan TEXT NOT NULL,
      kategori_temuan TEXT NOT NULL DEFAULT '[]',
      sebab TEXT NOT NULL DEFAULT '',
      akibat TEXT NOT NULL DEFAULT '',
      nilai_temuan REAL NOT NULL DEFAULT 0,
      keterangan_tambahan TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(lhp_id, nomor_temuan),
      FOREIGN KEY (lhp_id) REFERENCES lhp(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rekomendasi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      temuan_id INTEGER NOT NULL,
      nomor_rekomendasi TEXT NOT NULL,
      uraian_rekomendasi TEXT NOT NULL,
      pihak_bertanggung_jawab TEXT NOT NULL,
      target_penyelesaian TEXT NOT NULL,
      klasifikasi_tindak_lanjut TEXT NOT NULL,
      status_judgement TEXT NOT NULL DEFAULT 'Belum ditindaklanjuti' CHECK (status_judgement IN (
        'Sesuai dengan rekomendasi',
        'Belum sesuai dan masih dalam proses tindak lanjut',
        'Belum ditindaklanjuti',
        'Tidak dapat ditindaklanjuti'
      )),
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(temuan_id, nomor_rekomendasi),
      FOREIGN KEY (temuan_id) REFERENCES temuan(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tindak_lanjut (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rekomendasi_id INTEGER NOT NULL,
      nama_sekolah TEXT NOT NULL,
      tanggal_tindak_lanjut TEXT NOT NULL,
      uraian_tindakan TEXT NOT NULL,
      pihak_menyampaikan TEXT NOT NULL,
      link_evidence TEXT NOT NULL,
      nama_dokumen TEXT NOT NULL,
      jenis_dokumen TEXT NOT NULL DEFAULT 'PDF / Google Drive',
      tanggal_dokumen TEXT NOT NULL,
      keterangan_dokumen TEXT NOT NULL DEFAULT '',
      status_validasi_dokumen TEXT NOT NULL DEFAULT 'Menunggu Telaah' CHECK (status_validasi_dokumen IN (
        'Menunggu Telaah',
        'Tervalidasi',
        'Perlu Perbaikan',
        'Ditolak'
      )),
      versi_dokumen INTEGER NOT NULL DEFAULT 1,
      riwayat_sebelumnya_id INTEGER,
      keterangan TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (rekomendasi_id) REFERENCES rekomendasi(id) ON DELETE CASCADE,
      FOREIGN KEY (riwayat_sebelumnya_id) REFERENCES tindak_lanjut(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS telaah_verifikasi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tindak_lanjut_id INTEGER NOT NULL,
      nama_tim_pemeriksa TEXT NOT NULL,
      tanggal_verifikasi TEXT NOT NULL,
      uraian_hasil_telaah TEXT NOT NULL,
      kesesuaian_substansi TEXT NOT NULL CHECK (kesesuaian_substansi IN ('Sesuai', 'Sebagian Sesuai', 'Tidak Sesuai')),
      kecukupan_bukti TEXT NOT NULL CHECK (kecukupan_bukti IN ('Cukup', 'Kurang', 'Tidak Memadai')),
      kekurangan_dokumen TEXT NOT NULL DEFAULT '',
      catatan_verifikasi TEXT NOT NULL DEFAULT '',
      link_evidence_terverifikasi TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (tindak_lanjut_id) REFERENCES tindak_lanjut(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS judgement (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rekomendasi_id INTEGER NOT NULL,
      tindak_lanjut_id INTEGER,
      status_sebelumnya TEXT NOT NULL,
      status_judgement TEXT NOT NULL CHECK (status_judgement IN (
        'Sesuai dengan rekomendasi',
        'Belum sesuai dan masih dalam proses tindak lanjut',
        'Belum ditindaklanjuti',
        'Tidak dapat ditindaklanjuti'
      )),
      dasar_pertimbangan TEXT NOT NULL,
      catatan_tim_pemeriksa TEXT NOT NULL,
      tanggal_penetapan TEXT NOT NULL,
      nama_pemeriksa TEXT NOT NULL,
      perlu_persetujuan_pimpinan INTEGER NOT NULL DEFAULT 0,
      status_persetujuan TEXT NOT NULL DEFAULT 'Tidak Diperlukan' CHECK (status_persetujuan IN (
        'Tidak Diperlukan',
        'Menunggu Persetujuan',
        'Disetujui',
        'Ditolak'
      )),
      disetujui_oleh TEXT,
      tanggal_persetujuan TEXT,
      catatan_pimpinan TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (rekomendasi_id) REFERENCES rekomendasi(id) ON DELETE CASCADE,
      FOREIGN KEY (tindak_lanjut_id) REFERENCES tindak_lanjut(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS tgr_bosp (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rekomendasi_id INTEGER UNIQUE,
      nama_sekolah TEXT NOT NULL DEFAULT '',
      uraian_temuan TEXT NOT NULL DEFAULT '',
      tahun INTEGER,
      nomor_lhp TEXT NOT NULL DEFAULT '',
      tanggal_lhp TEXT NOT NULL DEFAULT '',
      kabupaten_kota TEXT NOT NULL DEFAULT '',
      link_evidence TEXT NOT NULL DEFAULT '',
      nilai_kerugian REAL NOT NULL DEFAULT 0,
      nilai_harus_dikembalikan REAL NOT NULL DEFAULT 0,
      status_tgr_override TEXT NOT NULL DEFAULT '',
      catatan_verifikasi TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (rekomendasi_id) REFERENCES rekomendasi(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tgr_setoran (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tgr_id INTEGER NOT NULL,
      tanggal_penyetoran TEXT NOT NULL,
      nomor_bukti_setor TEXT NOT NULL,
      jumlah_setor REAL NOT NULL,
      link_bukti_setor TEXT NOT NULL DEFAULT '',
      status_verifikasi TEXT NOT NULL DEFAULT 'Menunggu Verifikasi' CHECK (status_verifikasi IN (
        'Menunggu Verifikasi',
        'Terverifikasi',
        'Ditolak'
      )),
      diverifikasi_oleh TEXT,
      tanggal_verifikasi TEXT,
      catatan TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (tgr_id) REFERENCES tgr_bosp(id) ON DELETE CASCADE
    );
  `);

  migrateTgrBospTable();

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_trail_created ON audit_trail(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_trail_entitas ON audit_trail(entitas, created_at);
    CREATE INDEX IF NOT EXISTS idx_lhp_archived_tahun ON lhp(is_archived, tahun_pengawasan);
    CREATE INDEX IF NOT EXISTS idx_lhp_archived_kab ON lhp(is_archived, kabupaten_kota);
    CREATE INDEX IF NOT EXISTS idx_lhp_sekolah ON lhp(sekolah_id);
    CREATE INDEX IF NOT EXISTS idx_lhp_kab_tahun ON lhp(kabupaten_kota, tahun_pengawasan, is_archived);
    CREATE INDEX IF NOT EXISTS idx_temuan_lhp ON temuan(lhp_id, is_archived);
    CREATE INDEX IF NOT EXISTS idx_rekomendasi_temuan_status ON rekomendasi(temuan_id, status_judgement, is_archived);
    CREATE INDEX IF NOT EXISTS idx_tindak_lanjut_rek ON tindak_lanjut(rekomendasi_id, status_validasi_dokumen);
    CREATE INDEX IF NOT EXISTS idx_tindak_lanjut_riwayat ON tindak_lanjut(riwayat_sebelumnya_id);
    CREATE INDEX IF NOT EXISTS idx_telaah_tl ON telaah_verifikasi(tindak_lanjut_id);
    CREATE INDEX IF NOT EXISTS idx_judgement_rek ON judgement(rekomendasi_id);
    CREATE INDEX IF NOT EXISTS idx_judgement_status_persetujuan ON judgement(status_persetujuan);
    CREATE INDEX IF NOT EXISTS idx_tgr_bosp_rek ON tgr_bosp(rekomendasi_id);
    CREATE INDEX IF NOT EXISTS idx_tgr_bosp_nomor_lhp_ci ON tgr_bosp(LOWER(TRIM(nomor_lhp)));
    CREATE INDEX IF NOT EXISTS idx_tgr_tahun_kab ON tgr_bosp(tahun, kabupaten_kota);
    CREATE INDEX IF NOT EXISTS idx_tgr_setoran_tgr ON tgr_setoran(tgr_id, status_verifikasi);
  `);

  // Case-insensitive unique indexes prevent duplicate business keys even under concurrent writes.
  const uniqueIndexStatements = [
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_lhp_nomor_ci ON lhp(LOWER(TRIM(nomor_lhp)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_temuan_lhp_nomor_ci ON temuan(lhp_id, LOWER(TRIM(nomor_temuan)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_rek_temuan_nomor_ci ON rekomendasi(temuan_id, LOWER(TRIM(nomor_rekomendasi)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_ci ON users(LOWER(TRIM(username)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sekolah_npsn_ci ON referensi_sekolah(LOWER(TRIM(npsn)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_klasifikasi_kode_ci ON referensi_klasifikasi_temuan(LOWER(TRIM(kode)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_klasifikasi_nama_ci ON referensi_klasifikasi_temuan(LOWER(TRIM(nama)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_tgr_setoran_bukti_ci ON tgr_setoran(tgr_id, LOWER(TRIM(nomor_bukti_setor)))',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_tindak_lanjut_rek_versi ON tindak_lanjut(rekomendasi_id, versi_dokumen)',
  ];
  for (const stmt of uniqueIndexStatements) {
    try {
      db.exec(stmt);
    } catch (err) {
      console.warn('Skipped unique index due to existing conflicting rows:', stmt, err);
    }
  }

  // Ensure data_revision exists for realtime sync tracking
  db.prepare(
    `INSERT OR IGNORE INTO server_meta (key, value) VALUES ('data_revision', '1')`
  ).run();

  const nowIso = new Date().toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?').run(nowIso);
  db.prepare("UPDATE lhp SET bidang_pelaksana = 'Irban Investigasi' WHERE bidang_pelaksana = 'Irban Khusus'").run();
  db.prepare(
    "UPDATE pengaturan_sistem SET value = 'SIGAP TL-BOS' WHERE key = 'nama_aplikasi' AND value IN ('MEKONDO TL-BOS', 'MEKONDO TL - BOS', 'SIGAP-BOS')"
  ).run();

  seedInitialData();

  try {
    db.pragma('optimize');
  } catch {
    // Non-fatal
  }

  // Backfill relational sekolah_id link on LHP rows matching referensi_sekolah
  db.prepare(`
    UPDATE lhp
    SET sekolah_id = (
      SELECT s.id
      FROM referensi_sekolah s
      WHERE LOWER(TRIM(s.nama_sekolah)) = LOWER(TRIM(lhp.objek_pengawasan))
      LIMIT 1
    )
    WHERE sekolah_id IS NULL
      AND EXISTS (
        SELECT 1
        FROM referensi_sekolah s
        WHERE LOWER(TRIM(s.nama_sekolah)) = LOWER(TRIM(lhp.objek_pengawasan))
      )
  `).run();
}

export function findSekolahIdByName(namaSekolah: string): number | null {
  const clean = String(namaSekolah || '').trim();
  if (!clean) return null;
  const row = db
    .prepare('SELECT id FROM referensi_sekolah WHERE LOWER(TRIM(nama_sekolah)) = LOWER(?) LIMIT 1')
    .get(clean) as { id: number } | undefined;
  return row ? row.id : null;
}

export function getDatabaseIntegrityReport() {
  const integrity = String(db.pragma('integrity_check', { simple: true }) ?? 'unknown');
  const fkViolations = (db.pragma('foreign_key_check') as Array<unknown>).length;
  const journalMode = String(db.pragma('journal_mode', { simple: true }) ?? 'unknown');

  const trackedTables = [
    'lhp',
    'temuan',
    'rekomendasi',
    'tindak_lanjut',
    'telaah_verifikasi',
    'judgement',
    'tgr_bosp',
    'tgr_setoran',
    'referensi_sekolah',
    'referensi_klasifikasi_temuan',
    'users',
    'audit_trail',
  ];
  const counts: Record<string, number> = {};
  for (const tbl of trackedTables) {
    counts[tbl] = (db.prepare(`SELECT COUNT(*) AS cnt FROM "${tbl}"`).get() as { cnt: number }).cnt;
  }

  const dupSetoran = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT tgr_id, LOWER(TRIM(nomor_bukti_setor)) AS nb, COUNT(*) AS c
           FROM tgr_setoran GROUP BY tgr_id, nb HAVING c > 1
         )`
      )
      .get() as { cnt: number }
  ).cnt;

  const dupLhp = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT LOWER(TRIM(nomor_lhp)) AS nl, COUNT(*) AS c
           FROM lhp GROUP BY nl HAVING c > 1
         )`
      )
      .get() as { cnt: number }
  ).cnt;

  const orphanTgr = (
    db.prepare('SELECT COUNT(*) AS cnt FROM tgr_bosp WHERE rekomendasi_id IS NULL').get() as { cnt: number }
  ).cnt;

  const unlinkedLhp = (
    db.prepare('SELECT COUNT(*) AS cnt FROM lhp WHERE sekolah_id IS NULL').get() as { cnt: number }
  ).cnt;

  const revisionRow = db
    .prepare("SELECT value FROM server_meta WHERE key = 'data_revision'")
    .get() as { value: string } | undefined;

  return {
    status: integrity === 'ok' && fkViolations === 0 && dupSetoran === 0 && dupLhp === 0 ? 'healthy' : 'warning',
    integrity_check: integrity,
    foreign_key_violations: fkViolations,
    journal_mode: journalMode,
    duplicate_lhp: dupLhp,
    duplicate_setoran: dupSetoran,
    unlinked_lhp_sekolah: unlinkedLhp,
    standalone_tgr_count: orphanTgr,
    data_revision: Number.parseInt(revisionRow?.value || '1', 10) || 1,
    counts,
    checked_at: new Date().toISOString(),
  };
}

function migrateTgrBospTable() {
  const cols = db.prepare('PRAGMA table_info(tgr_bosp)').all() as Array<{
    name: string;
    notnull: number;
  }>;
  const hasNamaSekolah = cols.some((c) => c.name === 'nama_sekolah');
  const rekCol = cols.find((c) => c.name === 'rekomendasi_id');
  const rekStillNotNull = rekCol ? rekCol.notnull === 1 : false;

  if (!hasNamaSekolah || rekStillNotNull) {
    db.pragma('foreign_keys = OFF');
    try {
      const migrate = db.transaction(() => {
        db.exec(`
          CREATE TABLE tgr_bosp_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rekomendasi_id INTEGER UNIQUE,
            nama_sekolah TEXT NOT NULL DEFAULT '',
            uraian_temuan TEXT NOT NULL DEFAULT '',
            tahun INTEGER,
            nomor_lhp TEXT NOT NULL DEFAULT '',
            tanggal_lhp TEXT NOT NULL DEFAULT '',
            kabupaten_kota TEXT NOT NULL DEFAULT '',
            link_evidence TEXT NOT NULL DEFAULT '',
            nilai_kerugian REAL NOT NULL DEFAULT 0,
            nilai_harus_dikembalikan REAL NOT NULL DEFAULT 0,
            status_tgr_override TEXT NOT NULL DEFAULT '',
            catatan_verifikasi TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (rekomendasi_id) REFERENCES rekomendasi(id) ON DELETE CASCADE
          );
        `);

        db.exec(`
          INSERT INTO tgr_bosp_new (
            id, rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan,
            catatan_verifikasi, created_at, updated_at
          )
          SELECT
            id, rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan,
            catatan_verifikasi, created_at, updated_at
          FROM tgr_bosp;
        `);

        db.exec('DROP TABLE tgr_bosp;');
        db.exec('ALTER TABLE tgr_bosp_new RENAME TO tgr_bosp;');
      });
      migrate();
    } finally {
      db.pragma('foreign_keys = ON');
    }
    return;
  }

  const hasLinkEvidence = cols.some((c) => c.name === 'link_evidence');
  if (!hasLinkEvidence) {
    db.exec("ALTER TABLE tgr_bosp ADD COLUMN link_evidence TEXT NOT NULL DEFAULT '';");
  }
  const hasStatusOverride = cols.some((c) => c.name === 'status_tgr_override');
  if (!hasStatusOverride) {
    db.exec("ALTER TABLE tgr_bosp ADD COLUMN status_tgr_override TEXT NOT NULL DEFAULT '';");
  }
}

function seedInitialData() {
  const settingsCount = (db.prepare('SELECT COUNT(*) as cnt FROM pengaturan_sistem').get() as { cnt: number }).cnt;
  if (settingsCount === 0) {
    const insertSetting = db.prepare('INSERT INTO pengaturan_sistem (key, value) VALUES (?, ?)');
    const defaults: Array<[string, string]> = [
      ['nama_aplikasi', 'SIGAP TL-BOS'],
      ['nama_instansi', 'Inspektorat Daerah Provinsi Sulawesi Tenggara'],
      ['alamat_instansi', 'Jl. Haluoleo Kompleks Bumi Praja Anduonohu, Kota Kendari, Sulawesi Tenggara'],
      ['nama_inspektur', 'Dr. La Ode Muhammad Arsyad, M.Si., CGCAE'],
      ['nip_inspektur', '19710412 199803 1 008'],
      ['tahun_anggaran_aktif', '2026'],
      ['format_kop_laporan', 'PEMERINTAH PROVINSI SULAWESI TENGGARA — INSPEKTORAT DAERAH'],
    ];
    for (const [k, v] of defaults) {
      insertSetting.run(k, v);
    }
  }

  const klasifikasiCount = (db.prepare('SELECT COUNT(*) as cnt FROM referensi_klasifikasi_temuan').get() as { cnt: number }).cnt;
  if (klasifikasiCount === 0) {
    const insertKlas = db.prepare(
      'INSERT INTO referensi_klasifikasi_temuan (kode, nama, deskripsi, is_active) VALUES (?, ?, ?, 1)'
    );
    const items = [
      ['ADM', 'Temuan administrasi', 'Ketidaklengkapan SPJ, pencatatan BKU/RKAS, dan tertib dokumentasi Dana BOSP.'],
      ['KTP', 'Temuan ketidakpatuhan', 'Pelanggaran ketentuan Juknis BOSP, pengadaan, atau peraturan perundang-undangan.'],
      ['TGR', 'Temuan kerugian daerah/TGR', 'Belanja tidak sah, fiktif, atau pengeluaran yang mengakibatkan kerugian daerah/sekolah.'],
      ['KLP', 'Kelebihan pembayaran', 'Pembayaran honorarium, perjalanan dinas, atau harga satuan melebihi standar/ketentuan.'],
      ['KKV', 'Kekurangan volume', 'Realisasi fisik pekerjaan pemeliharaan/pengadaan barang tidak sesuai volume kontrak/RAB.'],
      ['LNN', 'Temuan lainnya', 'Permasalahan tata kelola aset, pajak belum disetor, atau pengendalian intern lainnya.'],
    ];
    for (const item of items) {
      insertKlas.run(...item);
    }
  }

  const sekolahCount = (db.prepare('SELECT COUNT(*) as cnt FROM referensi_sekolah').get() as { cnt: number }).cnt;
  if (sekolahCount === 0) {
    const insertSekolah = db.prepare(
      'INSERT INTO referensi_sekolah (npsn, nama_sekolah, jenjang, kabupaten_kota, kepala_sekolah, alamat) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const schools = [
      ['40402611', 'SMAN 1 Kendari', 'SMA', 'Kota Kendari', 'Ruslan, S.Pd., M.Pd.', 'Jl. Mayjen Sutoyo No. 102, Kota Kendari'],
      ['40402624', 'SMKN 1 Kendari', 'SMK', 'Kota Kendari', 'Drs. Ali Koua, M.Pd.', 'Jl. Jend. Ahmad Yani No. 17, Kota Kendari'],
      ['40402751', 'SMAN 1 Baubau', 'SMA', 'Kota Baubau', 'Sartati, S.Pd., M.Pd.', 'Jl. Kartini No. 1, Kota Baubau'],
      ['40400232', 'SMAN 1 Unaaha', 'SMA', 'Kab. Konawe', 'H. Jasman, S.Pd., M.M.', 'Jl. Poros Kendari-Unaaha, Kab. Konawe'],
      ['40401540', 'SMKN 1 Kolaka', 'SMK', 'Kab. Kolaka', 'Mustafa, S.Pd., M.Pd.', 'Jl. Pemuda No. 45, Kab. Kolaka'],
      ['40400761', 'SMAN 1 Raha', 'SMA', 'Kab. Muna', 'La Ode Sabaruddin, S.Pd., M.Pd.', 'Jl. Pendidikan No. 8, Raha, Kab. Muna'],
      ['40401912', 'SLBN 1 Kendari', 'SLB', 'Kota Kendari', 'Hj. Hartini, S.Pd., M.Pd.', 'Jl. Sao-Sao No. 21, Kota Kendari'],
      ['40403318', 'SMAN 1 Andoolo', 'SMA', 'Kab. Konawe Selatan', 'Supriadi, S.Pd., M.Si.', 'Jl. Poros Andoolo, Kab. Konawe Selatan'],
      ['40402405', 'SMKN 1 Wangi-Wangi', 'SMK', 'Kab. Wakatobi', 'La Ode Muhamad Yusuf, S.Pd.', 'Jl. Merdeka, Wangi-Wangi, Kab. Wakatobi'],
      ['40404018', 'SMAN 1 Rumbia', 'SMA', 'Kab. Bombana', 'Hasruddin, S.Pd., M.Pd.', 'Jl. Jend. Sudirman, Rumbia, Kab. Bombana'],
      ['40401122', 'SMAN 1 Pasarwajo', 'SMA', 'Kab. Buton', 'La Ami, S.Pd., M.Pd.', 'Jl. Sultan Hasanuddin, Pasarwajo, Kab. Buton'],
      ['40402190', 'SLBN 1 Kolaka', 'SLB', 'Kab. Kolaka', 'Nurhayati, S.Pd.', 'Jl. Pendidikan, Kab. Kolaka'],
    ];
    for (const s of schools) {
      insertSekolah.run(...s);
    }
  }

  const demoSeedFlag = db
    .prepare("SELECT value FROM server_meta WHERE key = 'disable_demo_lhp_seed'")
    .get() as { value: string } | undefined;
  const lhpCount = (db.prepare('SELECT COUNT(*) as cnt FROM lhp').get() as { cnt: number }).cnt;
  if (!demoSeedFlag && lhpCount === 0) {
    const getSekolahId = (nama: string) =>
      (db.prepare('SELECT id FROM referensi_sekolah WHERE nama_sekolah = ?').get(nama) as { id: number } | undefined)?.id ?? null;

    const insertLhp = db.prepare(`
      INSERT INTO lhp (
        nomor_lhp, tanggal_lhp, tahun_pengawasan, judul_lhp, jenis_pengawasan,
        bidang_pelaksana, ketua_tim, anggota_tim, objek_pengawasan, sekolah_id,
        jenjang_pendidikan, kabupaten_kota, link_dokumen_lhp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const lhp1 = insertLhp.run(
      '700.1.2.1/014/INSP-SULTRA/2025',
      '2025-03-18',
      2025,
      'Laporan Hasil Audit Ketaatan Pengelolaan Dana BOSP TA 2024 pada SMAN 1 Kendari',
      'Audit Ketaatan',
      'Irban Wilayah I',
      'Drs. Muh. Ilham Jaya, Ak., CA.',
      'Andi Rahmawati, S.E.; Wa Ode Marlina, S.Ak.',
      'SMAN 1 Kendari',
      getSekolahId('SMAN 1 Kendari'),
      'SMA',
      'Kota Kendari',
      'https://drive.google.com/file/d/1exampleLHP014Kendari2025/view'
    ).lastInsertRowid as number;

    const lhp2 = insertLhp.run(
      '700.1.2.1/027/INSP-SULTRA/2025',
      '2025-05-12',
      2025,
      'Laporan Hasil Audit Tujuan Tertentu Penggunaan Dana BOSP pada SMKN 1 Kolaka',
      'Audit Tujuan Tertentu',
      'Irban Wilayah II',
      'Hendra Kusuma, S.E., M.Ak.',
      'La Ode Rizal, S.E.; Siti Fatimah, S.Sos.',
      'SMKN 1 Kolaka',
      getSekolahId('SMKN 1 Kolaka'),
      'SMK',
      'Kab. Kolaka',
      'https://drive.google.com/file/d/1exampleLHP027Kolaka2025/view'
    ).lastInsertRowid as number;

    const lhp3 = insertLhp.run(
      '700.1.2.1/041/INSP-SULTRA/2025',
      '2025-07-04',
      2025,
      'Laporan Hasil Pemeriksaan Regular Pengelolaan Dana BOSP pada SMAN 1 Baubau',
      'Audit Ketaatan',
      'Irban Wilayah III',
      'Wa Ode Nurliana, S.E., M.Si.',
      'Arman Jaya, S.Ak.; Nurul Hidayah, S.E.',
      'SMAN 1 Baubau',
      getSekolahId('SMAN 1 Baubau'),
      'SMA',
      'Kota Baubau',
      'https://drive.google.com/file/d/1exampleLHP041Baubau2025/view'
    ).lastInsertRowid as number;

    const lhp4 = insertLhp.run(
      '700.1.2.1/055/INSP-SULTRA/2025',
      '2025-09-22',
      2025,
      'Laporan Hasil Reviu dan Evaluasi Belanja Modal BOSP pada SMAN 1 Raha',
      'Reviu Dana BOSP',
      'Irban Wilayah III',
      'La Ode Amiruddin, S.E., QIA',
      'Firdaus, S.E.; Yuni Kartika, S.Ak.',
      'SMAN 1 Raha',
      getSekolahId('SMAN 1 Raha'),
      'SMA',
      'Kab. Muna',
      'https://drive.google.com/file/d/1exampleLHP055Muna2025/view'
    ).lastInsertRowid as number;

    const lhp5 = insertLhp.run(
      '700.1.2.1/008/INSP-SULTRA/2026',
      '2026-02-19',
      2026,
      'Laporan Hasil Audit Ketaatan Dana BOSP TA 2025 pada SLBN 1 Kendari',
      'Audit Ketaatan',
      'Irban Wilayah I',
      'Drs. Muh. Ilham Jaya, Ak., CA.',
      'Andi Rahmawati, S.E.; Ahmad Fauzi, S.Ak.',
      'SLBN 1 Kendari',
      getSekolahId('SLBN 1 Kendari'),
      'SLB',
      'Kota Kendari',
      'https://drive.google.com/file/d/1exampleLHP008SLB2026/view'
    ).lastInsertRowid as number;

    const lhp6 = insertLhp.run(
      '700.1.2.1/019/INSP-SULTRA/2026',
      '2026-04-10',
      2026,
      'Laporan Hasil Audit Tujuan Tertentu Dana BOSP pada SMKN 1 Wangi-Wangi',
      'Audit Tujuan Tertentu',
      'Irban Investigasi',
      'Hendra Kusuma, S.E., M.Ak.',
      'La Ode Rizal, S.E.; Dewi Sartika, S.E.',
      'SMKN 1 Wangi-Wangi',
      getSekolahId('SMKN 1 Wangi-Wangi'),
      'SMK',
      'Kab. Wakatobi',
      'https://drive.google.com/file/d/1exampleLHP019Wakatobi2026/view'
    ).lastInsertRowid as number;

    const insertTemuan = db.prepare(`
      INSERT INTO temuan (lhp_id, nomor_temuan, uraian_temuan, kategori_temuan, sebab, akibat, nilai_temuan, keterangan_tambahan)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const t1 = insertTemuan.run(
      lhp1,
      '01/LHP-014/2025',
      'Kelebihan pembayaran belanja jasa narasumber dan pengadaan ATK tanpa bukti dukung daftar hadir serta nota rincian sah.',
      JSON.stringify(['Temuan kerugian daerah/TGR', 'Kelebihan pembayaran']),
      'Bendahara BOSP tidak melakukan verifikasi tarif standar biaya daerah sebelum pencairan.',
      'Terjadi kelebihan pengeluaran Dana BOSP sebesar Rp18.500.000 yang berpotensi merugikan keuangan sekolah.',
      18500000,
      'Periode triwulan II dan III TA 2024'
    ).lastInsertRowid as number;

    const t2 = insertTemuan.run(
      lhp1,
      '02/LHP-014/2025',
      'Pencatatan Buku Kas Umum (BKU) dan pelaporan pajak PPh/PPN belanja modal belum direkonsiliasi dengan ARKAS.',
      JSON.stringify(['Temuan administrasi']),
      'Operator ARKAS belum melakukan sinkronisasi berkala setiap akhir bulan.',
      'Selisih saldo pelaporan antara BKU manual dan aplikasi ARKAS sebesar Rp4.200.000 (administratif).',
      0,
      'Memerlukan perbaikan administrasi pembukuan'
    ).lastInsertRowid as number;

    const t3 = insertTemuan.run(
      lhp2,
      '01/LHP-027/2025',
      'Kekurangan volume pekerjaan pemeliharaan ruang praktik kejuruan TKJ dan pengadaan perangkat jaringan fiktif sebagian.',
      JSON.stringify(['Temuan kerugian daerah/TGR', 'Kekurangan volume']),
      'Kepala Sekolah dan Tim Pengadaan tidak melakukan pemeriksaan fisik (BAST) sesuai spesifikasi kontrak.',
      'Kerugian keuangan negara/daerah dari Dana BOSP sebesar Rp42.750.000.',
      42750000,
      'Hasil uji petik fisik bersama tim teknis Dinas Pendidikan'
    ).lastInsertRowid as number;

    const t4 = insertTemuan.run(
      lhp2,
      '02/LHP-027/2025',
      'Belanja pemeliharaan peralatan praktik tidak melalui mekanisme SIPLah sesuai Juknis BOSP.',
      JSON.stringify(['Temuan ketidakpatuhan', 'Temuan administrasi']),
      'Kurangnya pemahaman panitia pengadaan sekolah terhadap ketentuan belanja di atas Rp10 juta.',
      'Pengadaan tidak terdokumentasi pada sistem pengadaan elektronik resmi.',
      14000000,
      'Nilai transaksi pembelanjaan langsung'
    ).lastInsertRowid as number;

    const t5 = insertTemuan.run(
      lhp3,
      '01/LHP-041/2025',
      'Pembayaran honorarium guru tidak tetap tidak didukung SK Kepala Dinas Provinsi dan daftar hadir mengajar.',
      JSON.stringify(['Temuan ketidakpatuhan', 'Temuan kerugian daerah/TGR']),
      'Sekolah membayarkan honorarium dari Dana BOSP tanpa verifikasi kelengkapan SK penugasan.',
      'Pengeluaran belanja pegawai tidak memenuhi syarat sebesar Rp26.400.000.',
      26400000,
      'Mencakup 4 tenaga honorarium selama 6 bulan'
    ).lastInsertRowid as number;

    const t6 = insertTemuan.run(
      lhp4,
      '01/LHP-055/2025',
      'Pengadaan buku perpustakaan dan perangkat laboratorium tidak sesuai spesifikasi RAB dan terdapat kemahalan harga.',
      JSON.stringify(['Temuan kerugian daerah/TGR', 'Kelebihan pembayaran']),
      'Tidak dilakukan survei harga pembanding terhadap penyedia barang.',
      'Kelebihan bayar yang harus disetorkan kembali ke rekening kas daerah/BOSP sebesar Rp31.200.000.',
      31200000,
      'Perhitungan selisih harga pasar dan kuitansi'
    ).lastInsertRowid as number;

    const t7 = insertTemuan.run(
      lhp5,
      '01/LHP-008/2026',
      'Aset peralatan pembelajaran khusus tuna rungu yang dibeli dari Dana BOSP belum tercatat dalam Kartu Inventaris Barang (KIB).',
      JSON.stringify(['Temuan administrasi', 'Temuan lainnya']),
      'Pengurus barang sekolah belum menginput BAST pengadaan tahun anggaran 2025 ke aplikasi BMD.',
      'Pengendalian dan penelusuran keberadaan aset sekolah menjadi lemah.',
      0,
      'Seluruh fisik barang ditemukan lengkap di sekolah'
    ).lastInsertRowid as number;

    const t8 = insertTemuan.run(
      lhp6,
      '01/LHP-019/2026',
      'Belanja perjalanan dinas luar daerah dan sewa transportasi tidak disertai boarding pass serta bukti penginapan riil.',
      JSON.stringify(['Temuan kerugian daerah/TGR', 'Temuan ketidakpatuhan']),
      'Pertanggungjawaban perjalanan dinas dibuat secara lump sum tanpa bukti at cost.',
      'Kerugian daerah atas belanja perjalanan dinas fiktif/tidak didukung bukti sebesar Rp19.800.000.',
      19800000,
      'Perlu verifikasi penyetoran ke kas daerah'
    ).lastInsertRowid as number;

    const insertRek = db.prepare(`
      INSERT INTO rekomendasi (temuan_id, nomor_rekomendasi, uraian_rekomendasi, pihak_bertanggung_jawab, target_penyelesaian, klasifikasi_tindak_lanjut, status_judgement)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const r1 = insertRek.run(
      t1, 'R.014.01',
      'Kepala SMAN 1 Kendari agar menarik dan menyetorkan kembali kelebihan pembayaran sebesar Rp18.500.000 ke Rekening Kas Umum Daerah / Rekening BOSP sesuai ketentuan.',
      'Kepala SMAN 1 Kendari & Bendahara BOSP',
      '2025-05-18',
      'Keuangan / TGR',
      'Sesuai dengan rekomendasi'
    ).lastInsertRowid as number;

    const r2 = insertRek.run(
      t2, 'R.014.02',
      'Bendahara dan Operator ARKAS SMAN 1 Kendari agar melakukan rekonsiliasi BKU, bukti setor pajak, dan buku pembantu bank pada aplikasi ARKAS.',
      'Bendahara & Operator ARKAS SMAN 1 Kendari',
      '2025-04-30',
      'Administratif',
      'Sesuai dengan rekomendasi'
    ).lastInsertRowid as number;

    const r3 = insertRek.run(
      t3, 'R.027.01',
      'Kepala SMKN 1 Kolaka bersama penyedia agar menyetorkan pengembalian kerugian daerah atas kekurangan volume sebesar Rp42.750.000 ke Kas Daerah.',
      'Kepala SMKN 1 Kolaka & Penyedia Jasa',
      '2025-07-12',
      'Keuangan / TGR',
      'Belum sesuai dan masih dalam proses tindak lanjut'
    ).lastInsertRowid as number;

    const r4 = insertRek.run(
      t4, 'R.027.02',
      'Kepala SMKN 1 Kolaka agar menyusun SOP pengadaan barang/jasa sekolah berbasis SIPLah dan memberikan surat teguran tertulis kepada Pejabat Pengadaan.',
      'Kepala SMKN 1 Kolaka',
      '2025-06-30',
      'Perbaikan Tata Kelola',
      'Sesuai dengan rekomendasi'
    ).lastInsertRowid as number;

    const r5 = insertRek.run(
      t5, 'R.041.01',
      'Kepala SMAN 1 Baubau agar menyetorkan kelebihan belanja honorarium tidak sesuai ketentuan sebesar Rp26.400.000 ke Rekening Kas Daerah.',
      'Kepala SMAN 1 Baubau',
      '2025-09-04',
      'Keuangan / TGR',
      'Belum sesuai dan masih dalam proses tindak lanjut'
    ).lastInsertRowid as number;

    const r6 = insertRek.run(
      t5, 'R.041.02',
      'Kepala SMAN 1 Baubau agar mengajukan verifikasi SK Guru Tidak Tetap ke Dinas Pendidikan dan Kebudayaan Provinsi Sulawesi Tenggara sebelum penganggaran.',
      'Kepala SMAN 1 Baubau',
      '2025-08-30',
      'Administratif',
      'Sesuai dengan rekomendasi'
    ).lastInsertRowid as number;

    const r7 = insertRek.run(
      t6, 'R.055.01',
      'Kepala SMAN 1 Raha agar memulihkan kerugian daerah atas kemahalan harga pengadaan buku dan alat lab sebesar Rp31.200.000.',
      'Kepala SMAN 1 Raha & Bendahara BOSP',
      '2025-11-22',
      'Keuangan / TGR',
      'Belum ditindaklanjuti'
    ).lastInsertRowid as number;

    const r8 = insertRek.run(
      t6, 'R.055.02',
      'Kepala SMAN 1 Raha agar mengganti 12 eksemplar buku rusak yang tidak memenuhi spesifikasi dengan penyedia terkait, apabila penyedia sudah bubar agar ditetapkan tindak lanjut lanjutan.',
      'Kepala SMAN 1 Raha',
      '2025-11-22',
      'Perbaikan Tata Kelola',
      'Tidak dapat ditindaklanjuti'
    ).lastInsertRowid as number;

    const r9 = insertRek.run(
      t7, 'R.008.01',
      'Kepala SLBN 1 Kendari dan Pengurus Barang agar mencatat seluruh aset peralatan pembelajaran ke dalam KIB dan melaporkan rekonsiliasi aset ke Bidang Aset Dinas Pendidikan.',
      'Kepala SLBN 1 Kendari & Pengurus Barang',
      '2026-04-19',
      'Administratif',
      'Belum sesuai dan masih dalam proses tindak lanjut'
    ).lastInsertRowid as number;

    const r10 = insertRek.run(
      t8, 'R.019.01',
      'Kepala SMKN 1 Wangi-Wangi agar menyetorkan kembali kelebihan/ketidakabsahan belanja perjalanan dinas sebesar Rp19.800.000 ke Kas Daerah.',
      'Kepala SMKN 1 Wangi-Wangi & Pelaksana Perjadin',
      '2026-06-10',
      'Keuangan / TGR',
      'Belum ditindaklanjuti'
    ).lastInsertRowid as number;

    // Seed Tindak Lanjut + Versioning
    const insertTL = db.prepare(`
      INSERT INTO tindak_lanjut (
        rekomendasi_id, nama_sekolah, tanggal_tindak_lanjut, uraian_tindakan,
        pihak_menyampaikan, link_evidence, nama_dokumen, jenis_dokumen,
        tanggal_dokumen, keterangan_dokumen, status_validasi_dokumen,
        versi_dokumen, riwayat_sebelumnya_id, keterangan
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const tl1 = insertTL.run(
      r1, 'SMAN 1 Kendari', '2025-04-28',
      'Telah dilakukan penyetoran penuh pengembalian kelebihan pembayaran narasumber dan ATK sebesar Rp18.500.000 ke Bank Sultra.',
      'Ruslan, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSTS_SMAN1Kdi_2025/view',
      'STS Bank Sultra & Rekening Koran Pengembalian BOSP SMAN 1 Kendari',
      'PDF Bukti Setor & Rekening Koran',
      '2025-04-27',
      'Legalisir Bendahara Sekolah',
      'Tervalidasi',
      1, null,
      'Penyetoran lunas dalam 1 tahap'
    ).lastInsertRowid as number;

    const tl2 = insertTL.run(
      r2, 'SMAN 1 Kendari', '2025-04-25',
      'Telah dilakukan rekonsiliasi BKU, bukti setor pajak PPh 21/23/PPN, serta pencocokan saldo akhir ARKAS TA 2024.',
      'Siti Rahma, S.E. (Bendahara BOSP)',
      'https://drive.google.com/file/d/1evidenceRekonARKAS_SMAN1Kdi/view',
      'Berita Acara Rekonsiliasi BKU - ARKAS & NTPN Pajak TA 2024',
      'PDF Berita Acara',
      '2025-04-24',
      'Ditandatangani Kepala Sekolah dan Bendahara',
      'Tervalidasi',
      1, null,
      'Rekonsiliasi selesai'
    ).lastInsertRowid as number;

    const tl3a = insertTL.run(
      r3, 'SMKN 1 Kolaka', '2025-06-15',
      'Penyetoran tahap I atas TGR kekurangan volume sebesar Rp15.000.000 melalui Bank Sultra Cabang Kolaka.',
      'Mustafa, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSTS1_SMKN1Kolaka/view',
      'STS Tahap I SMKN 1 Kolaka Rp15.000.000',
      'PDF Bukti Setor',
      '2025-06-14',
      'Masih tersisa Rp27.750.000 yang sedang dicicil penyedia',
      'Tervalidasi',
      1, null,
      'Angsuran Tahap 1'
    ).lastInsertRowid as number;

    const tl3b = insertTL.run(
      r3, 'SMKN 1 Kolaka', '2025-08-20',
      'Penyetoran tahap II sebesar Rp12.750.000 oleh penyedia jasa konstruksi.',
      'Mustafa, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSTS2_SMKN1Kolaka/view',
      'STS Tahap II SMKN 1 Kolaka Rp12.750.000',
      'PDF Bukti Setor',
      '2025-08-19',
      'Menunggu pencocokan rekening koran Kasda',
      'Menunggu Telaah',
      2, tl3a,
      'Angsuran Tahap 2 (lanjutan riwayat sebelumnya)'
    ).lastInsertRowid as number;

    const tl4 = insertTL.run(
      r4, 'SMKN 1 Kolaka', '2025-06-20',
      'Penerbitan SK SOP Pengadaan Barang/Jasa Berbasis SIPLah dan Surat Teguran Tertulis Nomor 800/114/SMKN1/2025.',
      'Mustafa, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSOP_SMKN1Kolaka/view',
      'SK SOP Pengadaan SIPLah & Surat Teguran Tertulis',
      'PDF Surat Keputusan',
      '2025-06-18',
      'Dokumen lengkap bertanda tangan basah',
      'Tervalidasi',
      1, null,
      'Lengkap'
    ).lastInsertRowid as number;

    const tl5 = insertTL.run(
      r5, 'SMAN 1 Baubau', '2025-08-25',
      'Penyetoran tahap awal pengembalian honorarium sebesar Rp10.000.000.',
      'Sartati, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSTS_SMAN1Baubau/view',
      'Bukti Setor Tahap I SMAN 1 Baubau',
      'PDF Bukti Setor',
      '2025-08-24',
      'Sisa Rp16.400.000 dalam proses penagihan ke penerima',
      'Tervalidasi',
      1, null,
      'Cicilan tahap 1'
    ).lastInsertRowid as number;

    const tl6 = insertTL.run(
      r6, 'SMAN 1 Baubau', '2025-08-14',
      'Telah mengajukan usulan SK GTT dan menerima SK Penetapan dari Dinas Pendidikan dan Kebudayaan Prov. Sultra.',
      'Sartati, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceSKGTT_Baubau/view',
      'SK Penetapan GTT Dinas Dikbud Prov. Sultra Tahun 2025',
      'PDF Surat Keputusan',
      '2025-08-10',
      'Sesuai substansi rekomendasi',
      'Tervalidasi',
      1, null,
      'Selesai'
    ).lastInsertRowid as number;

    const tl9 = insertTL.run(
      r9, 'SLBN 1 Kendari', '2026-03-30',
      'Telah menginput sebagian daftar peralatan ke dalam draft KIB B, namun belum disahkan oleh Bidang Aset Dinas Pendidikan.',
      'Hj. Hartini, S.Pd., M.Pd. (Kepala Sekolah)',
      'https://drive.google.com/file/d/1evidenceDraftKIB_SLBN1Kdi/view',
      'Draft KIB B Peralatan Pembelajaran SLBN 1 Kendari',
      'Spreadsheet / PDF Draft',
      '2026-03-29',
      'Belum terdapat tanda tangan pengesahan pengurus barang dinas',
      'Perlu Perbaikan',
      1, null,
      'Perlu pengesahan resmi Bidang Aset'
    ).lastInsertRowid as number;

    // Seed Telaah & Verifikasi
    const insertTelaah = db.prepare(`
      INSERT INTO telaah_verifikasi (
        tindak_lanjut_id, nama_tim_pemeriksa, tanggal_verifikasi, uraian_hasil_telaah,
        kesesuaian_substansi, kecukupan_bukti, kekurangan_dokumen, catatan_verifikasi, link_evidence_terverifikasi
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertTelaah.run(
      tl1, 'Drs. Muh. Ilham Jaya, Ak., CA.', '2025-05-02',
      'Bukti setor STS Bank Sultra senilai Rp18.500.000 telah dicocokkan dengan rekening koran kas daerah dan dinyatakan sah serta lunas.',
      'Sesuai', 'Cukup', 'Tidak ada',
      'Direkomendasikan untuk ditetapkan status Sesuai dengan rekomendasi.',
      'https://drive.google.com/file/d/1evidenceSTS_SMAN1Kdi_2025/view'
    );

    insertTelaah.run(
      tl2, 'Andi Rahmawati, S.E.', '2025-05-02',
      'Berita acara rekonsiliasi BKU-ARKAS dan seluruh NTPN penyetoran pajak telah lengkap dan akurat.',
      'Sesuai', 'Cukup', 'Tidak ada',
      'Memenuhi seluruh substansi rekomendasi.',
      'https://drive.google.com/file/d/1evidenceRekonARKAS_SMAN1Kdi/view'
    );

    insertTelaah.run(
      tl3a, 'Hendra Kusuma, S.E., M.Ak.', '2025-06-22',
      'Setoran tahap I senilai Rp15.000.000 telah terverifikasi masuk ke Kas Daerah, namun masih terdapat sisa TGR Rp27.750.000.',
      'Sebagian Sesuai', 'Kurang', 'Bukti setor pelunasan sisa TGR sebesar Rp27.750.000',
      'Status tetap Dalam Proses sampai seluruh sisa kerugian daerah disetorkan.',
      'https://drive.google.com/file/d/1evidenceSTS1_SMKN1Kolaka/view'
    );

    insertTelaah.run(
      tl4, 'Hendra Kusuma, S.E., M.Ak.', '2025-06-25',
      'SK SOP Pengadaan SIPLah dan surat teguran tertulis telah diterbitkan dan disosialisasikan kepada tim sekolah.',
      'Sesuai', 'Cukup', 'Tidak ada',
      'Rekomendasi administratif telah terpenuhi.',
      'https://drive.google.com/file/d/1evidenceSOP_SMKN1Kolaka/view'
    );

    insertTelaah.run(
      tl5, 'Wa Ode Nurliana, S.E., M.Si.', '2025-09-01',
      'Setoran Rp10.000.000 terkonfirmasi, sisa pengembalian sebesar Rp16.400.000 masih harus ditagih.',
      'Sebagian Sesuai', 'Kurang', 'Bukti setor tahap pelunasan Rp16.400.000',
      'Monitoring penagihan berlanjut.',
      'https://drive.google.com/file/d/1evidenceSTS_SMAN1Baubau/view'
    );

    insertTelaah.run(
      tl9, 'Andi Rahmawati, S.E.', '2026-04-04',
      'Draft KIB B belum memuat nomor registrasi aset resmi dan belum disahkan oleh Pengurus Barang Dinas Pendidikan Provinsi.',
      'Sebagian Sesuai', 'Kurang', 'KIB B Final bertanda tangan Pengurus Barang & Kepala Dinas',
      'Dikembalikan ke sekolah untuk dilengkapi pengesahan aset.',
      'https://drive.google.com/file/d/1evidenceDraftKIB_SLBN1Kdi/view'
    );

    // Seed Judgement History
    const insertJudgement = db.prepare(`
      INSERT INTO judgement (
        rekomendasi_id, tindak_lanjut_id, status_sebelumnya, status_judgement,
        dasar_pertimbangan, catatan_tim_pemeriksa, tanggal_penetapan, nama_pemeriksa,
        perlu_persetujuan_pimpinan, status_persetujuan, disetujui_oleh, tanggal_persetujuan, catatan_pimpinan
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertJudgement.run(
      r1, tl1, 'Belum ditindaklanjuti', 'Sesuai dengan rekomendasi',
      'STS Bank Sultra Rp18.500.000 tervalidasi lunas pada rekening kas daerah.',
      'Seluruh kewajiban pengembalian telah selesai.',
      '2025-05-03', 'Drs. Muh. Ilham Jaya, Ak., CA.',
      1, 'Disetujui', 'Dr. La Ode Muhammad Arsyad, M.Si., CGCAE', '2025-05-05',
      'Disetujui sebagai penyelesaian TGR lunas.'
    );

    insertJudgement.run(
      r2, tl2, 'Belum ditindaklanjuti', 'Sesuai dengan rekomendasi',
      'Rekonsiliasi BKU-ARKAS dan bukti setor pajak lengkap.',
      'Tertib administrasi telah terpenuhi.',
      '2025-05-03', 'Andi Rahmawati, S.E.',
      0, 'Tidak Diperlukan', null, null, null
    );

    insertJudgement.run(
      r3, tl3a, 'Belum ditindaklanjuti', 'Belum sesuai dan masih dalam proses tindak lanjut',
      'Baru diterima setoran tahap I sebesar Rp15.000.000 dari total kewajiban Rp42.750.000.',
      'Menunggu verifikasi bukti setor tahap II dan pelunasan sisa TGR.',
      '2025-06-23', 'Hendra Kusuma, S.E., M.Ak.',
      0, 'Tidak Diperlukan', null, null, null
    );

    insertJudgement.run(
      r4, tl4, 'Belum ditindaklanjuti', 'Sesuai dengan rekomendasi',
      'SOP Pengadaan SIPLah dan sanksi teguran tertulis telah dilaksanakan.',
      'Memenuhi substansi perbaikan tata kelola.',
      '2025-06-26', 'Hendra Kusuma, S.E., M.Ak.',
      0, 'Tidak Diperlukan', null, null, null
    );

    insertJudgement.run(
      r5, tl5, 'Belum ditindaklanjuti', 'Belum sesuai dan masih dalam proses tindak lanjut',
      'Setoran awal Rp10.000.000 dari total Rp26.400.000 telah diterima.',
      'Sisa kewajiban Rp16.400.000 tetap dipantau.',
      '2025-09-02', 'Wa Ode Nurliana, S.E., M.Si.',
      0, 'Tidak Diperlukan', null, null, null
    );

    insertJudgement.run(
      r6, tl6, 'Belum ditindaklanjuti', 'Sesuai dengan rekomendasi',
      'SK GTT resmi telah diterbitkan oleh Dinas Dikbud Provinsi Sultra.',
      'Selesai sesuai rekomendasi.',
      '2025-08-18', 'Wa Ode Nurliana, S.E., M.Si.',
      0, 'Tidak Diperlukan', null, null, null
    );

    insertJudgement.run(
      r8, null, 'Belum ditindaklanjuti', 'Tidak dapat ditindaklanjuti',
      'Penyedia buku CV Pustaka Nusantara telah dinyatakan pailit/tutup permanen berdasarkan surat keterangan instansi berwenang dan barang rusak tidak dapat ditukar.',
      'Diusulkan status Tidak Dapat Ditindaklanjuti dengan persetujuan pimpinan.',
      '2025-12-10', 'La Ode Amiruddin, S.E., QIA',
      1, 'Menunggu Persetujuan', null, null, null
    );

    insertJudgement.run(
      r9, tl9, 'Belum ditindaklanjuti', 'Belum sesuai dan masih dalam proses tindak lanjut',
      'Draft KIB B telah disusun namun belum mendapat pengesahan Bidang Aset Dinas.',
      'Sekolah diminta melengkapi pengesahan dalam 14 hari kerja.',
      '2026-04-05', 'Andi Rahmawati, S.E.',
      0, 'Tidak Diperlukan', null, null, null
    );

    // Seed TGR BOSP & Setoran
    const insertTgr = db.prepare(`
      INSERT INTO tgr_bosp (rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan, catatan_verifikasi)
      VALUES (?, ?, ?, ?)
    `);
    const insertSetoran = db.prepare(`
      INSERT INTO tgr_setoran (tgr_id, tanggal_penyetoran, nomor_bukti_setor, jumlah_setor, link_bukti_setor, status_verifikasi, diverifikasi_oleh, tanggal_verifikasi, catatan)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const tgr1 = insertTgr.run(r1, 18500000, 18500000, 'Telah dilunasi penuh dan terverifikasi pada Kasda.').lastInsertRowid as number;
    insertSetoran.run(tgr1, '2025-04-27', 'STS-2025-04-00112', 18500000, 'https://drive.google.com/file/d/1evidenceSTS_SMAN1Kdi_2025/view', 'Terverifikasi', 'Drs. Muh. Ilham Jaya, Ak., CA.', '2025-05-02', 'Cocok dengan rekening koran');

    const tgr2 = insertTgr.run(r3, 42750000, 42750000, 'Pembayaran bertahap oleh pihak sekolah dan penyedia.').lastInsertRowid as number;
    insertSetoran.run(tgr2, '2025-06-14', 'STS-2025-06-00419', 15000000, 'https://drive.google.com/file/d/1evidenceSTS1_SMKN1Kolaka/view', 'Terverifikasi', 'Hendra Kusuma, S.E., M.Ak.', '2025-06-22', 'Setoran tahap I sah');
    insertSetoran.run(tgr2, '2025-08-19', 'STS-2025-08-00892', 12750000, 'https://drive.google.com/file/d/1evidenceSTS2_SMKN1Kolaka/view', 'Menunggu Verifikasi', null, null, 'Menunggu verifikasi Tim Pemeriksa terhadap rekening koran');

    const tgr3 = insertTgr.run(r5, 26400000, 26400000, 'Setoran tahap I telah masuk, sisa Rp16.400.000 dalam penagihan.').lastInsertRowid as number;
    insertSetoran.run(tgr3, '2025-08-24', 'STS-2025-08-00914', 10000000, 'https://drive.google.com/file/d/1evidenceSTS_SMAN1Baubau/view', 'Terverifikasi', 'Wa Ode Nurliana, S.E., M.Si.', '2025-09-01', 'Setoran tahap I terverifikasi');

    insertTgr.run(r7, 31200000, 31200000, 'Belum ada penyetoran TGR yang masuk.');
    insertTgr.run(r10, 19800000, 19800000, 'Baru ditetapkan pada LHP April 2026; menunggu tindak lanjut penyetoran.');

    db.prepare(`
      INSERT INTO audit_trail (user_id, username, nama_lengkap, role, aksi, entitas, entitas_id, ringkasan, detail_json)
      VALUES (NULL, 'sistem', 'Inisialisasi Basis Data', 'Administrator', 'INIT', 'sistem', '0', 'Inisialisasi basis data relasional SIGAP TL-BOS Provinsi Sulawesi Tenggara', '{}')
    `).run();
  }
}
