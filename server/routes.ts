import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  type AuthenticatedRequest,
  clearSessionCookie,
  createSession,
  deleteSession,
  hashPassword,
  logAudit,
  requireAuth,
  requireRole,
  sanitizeHttpUrl,
  setSessionCookie,
  verifyPassword,
} from './auth.ts';
import { db, findSekolahIdByName, getDatabaseIntegrityReport, getStorageStatus } from './db.ts';
import { emitDataChange, getCurrentRevision, getSyncSnapshot, registerSseStream } from './realtime.ts';
import type { JudgementStatus, TgrStatus, UserRole } from '../src/types.ts';

const VALID_KESESUAIAN = ['Sesuai', 'Sebagian Sesuai', 'Tidak Sesuai'] as const;
const VALID_KECUKUPAN = ['Cukup', 'Kurang', 'Tidak Memadai'] as const;
const VALID_STATUS_VALIDASI = ['Menunggu Telaah', 'Tervalidasi', 'Perlu Perbaikan', 'Ditolak'] as const;

const asyncHandler =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void> | void) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

async function notifyChange(
  res: Response,
  entity: string,
  action: string,
  id: string | number = 0,
  actor?: string
) {
  const ev = await emitDataChange(entity, action, id, actor);
  res.setHeader('X-Sigap-Revision', String(ev.revision));
  return ev;
}

function parsePositiveId(raw: unknown): number | null {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function sendConstraintOrError(res: Response, err: any, fallback: string) {
  const code = String(err?.code || '');
  if (code.includes('UNIQUE') || code.includes('PRIMARYKEY')) {
    res.status(409).json({ error: 'Duplikasi data dicegah: nilai kunci yang sama sudah terdaftar di basis data.' });
    return;
  }
  if (code.includes('FOREIGNKEY') || code.includes('CHECK')) {
    res.status(400).json({ error: 'Integritas relasi basis data tidak terpenuhi. Pastikan data induk masih valid.' });
    return;
  }
  res.status(400).json({ error: err?.message || fallback });
}

const VALID_ROLES: UserRole[] = [
  'Administrator',
  'Pengelola Evaluasi dan Pelaporan',
  'Tim Pemeriksa/Verifikator',
  'Pimpinan/Reviewer',
  'Pengguna Pembaca',
];

const VALID_JUDGEMENTS: JudgementStatus[] = [
  'Sesuai dengan rekomendasi',
  'Belum sesuai dan masih dalam proses tindak lanjut',
  'Belum ditindaklanjuti',
  'Tidak dapat ditindaklanjuti',
];

function summarizeSetoranRows(
  harusKembali: number,
  setoranRows: Array<{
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
  }>,
  statusOverride = ''
) {
  let totalTerverifikasi = 0;
  let totalMenunggu = 0;
  for (const s of setoranRows) {
    if (s.status_verifikasi === 'Terverifikasi') {
      totalTerverifikasi += Number(s.jumlah_setor) || 0;
    } else if (s.status_verifikasi === 'Menunggu Verifikasi') {
      totalMenunggu += Number(s.jumlah_setor) || 0;
    }
  }

  let sisa = Math.max(0, harusKembali - totalTerverifikasi);
  let statusPengembalian: TgrStatus = 'Belum Dibayar';
  if (statusOverride === 'Lunas' || (harusKembali > 0 && totalTerverifikasi >= harusKembali)) {
    statusPengembalian = 'Lunas';
    sisa = 0;
  } else if (totalTerverifikasi > 0) {
    statusPengembalian = 'Sebagian';
  } else {
    statusPengembalian = 'Belum Dibayar';
  }

  return {
    total_setoran_terverifikasi: totalTerverifikasi,
    total_setoran_menunggu: totalMenunggu,
    sisa_kerugian: sisa,
    status_pengembalian: statusPengembalian,
    setoran: setoranRows,
  };
}

async function loadSetoranByTgrMap() {
  const allSetoran = await db.all<any>(
    'SELECT * FROM tgr_setoran ORDER BY tanggal_penyetoran DESC, id DESC'
  );
  const setoranByTgr = new Map<number, any[]>();
  for (const s of allSetoran) {
    const list = setoranByTgr.get(s.tgr_id);
    if (list) list.push(s);
    else setoranByTgr.set(s.tgr_id, [s]);
  }
  return setoranByTgr;
}

async function computeTgrSummary(
  tgrRow: {
    id: number;
    nilai_harus_dikembalikan: number;
    status_tgr_override?: string;
  },
  preloadedSetoran?: any[]
) {
  const setoranRows =
    preloadedSetoran ??
    (await db.all<any>(
      'SELECT * FROM tgr_setoran WHERE tgr_id = ? ORDER BY tanggal_penyetoran DESC, id DESC',
      tgrRow.id
    ));

  return summarizeSetoranRows(
    Number(tgrRow.nilai_harus_dikembalikan) || 0,
    setoranRows,
    String(tgrRow.status_tgr_override ?? '')
  );
}

function parseKategori(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function createApiRouter() {
  const router = express.Router();

  router.get(
    '/health',
    asyncHandler(async (_req: Request, res: Response) => {
      try {
        await db.get('SELECT 1 as ok');
        const storage = getStorageStatus();
        res.json({
          status: 'ok',
          database: 'connected',
          storageMode: storage.mode,
          storagePersistent: storage.persistent,
          storageLabel: storage.label,
          revision: await getCurrentRevision(),
          timestamp: new Date().toISOString(),
        });
      } catch {
        res.status(503).json({ status: 'error', database: 'unavailable' });
      }
    })
  );

  // Real-time event stream (SSE on Node.js, instant revision handshake on serverless)
  router.get(
    '/events',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      await registerSseStream(req, res);
    })
  );

  router.get(
    '/sync/version',
    requireAuth,
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      res.json(await getSyncSnapshot());
    })
  );

  router.get(
    '/sync/badges',
    requireAuth,
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const [tlRow, judgRow, tgrRow] = await Promise.all([
        db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tindak_lanjut tl
           JOIN rekomendasi r ON tl.rekomendasi_id = r.id
           JOIN temuan t ON r.temuan_id = t.id
           JOIN lhp l ON t.lhp_id = l.id
           WHERE l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0
             AND tl.status_validasi_dokumen = 'Menunggu Telaah'`
        ),
        db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM judgement j
           JOIN rekomendasi r ON j.rekomendasi_id = r.id
           JOIN temuan t ON r.temuan_id = t.id
           JOIN lhp l ON t.lhp_id = l.id
           WHERE l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0
             AND j.status_persetujuan = 'Menunggu Persetujuan'`
        ),
        db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tgr_setoran s
           JOIN tgr_bosp tg ON s.tgr_id = tg.id
           LEFT JOIN rekomendasi r ON tg.rekomendasi_id = r.id
           LEFT JOIN temuan t ON r.temuan_id = t.id
           LEFT JOIN lhp l ON t.lhp_id = l.id
           WHERE s.status_verifikasi = 'Menunggu Verifikasi'
             AND (l.id IS NULL OR (l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0))`
        ),
      ]);
      res.json({
        pending_telaah: Number(tlRow?.cnt ?? 0),
        pending_judgement_approval: Number(judgRow?.cnt ?? 0),
        pending_tgr_setoran: Number(tgrRow?.cnt ?? 0),
      });
    })
  );

  // ---------------------------------------------------------------------------
  // AUTHENTICATION & BOOTSTRAP
  // ---------------------------------------------------------------------------
  router.get(
    '/auth/status',
    asyncHandler(async (_req: Request, res: Response) => {
      const adminRow = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM users WHERE role = 'Administrator' AND is_active = 1"
      );
      const adminCount = Number(adminRow?.cnt ?? 0);
      const hasEnvPasscode = Boolean(
        process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0
      );
      const appName =
        (
          await db.get<{ value: string }>(
            "SELECT value FROM pengaturan_sistem WHERE key = 'nama_aplikasi'"
          )
        )?.value ?? 'SIGAP TL-BOS';
      const instansi =
        (
          await db.get<{ value: string }>(
            "SELECT value FROM pengaturan_sistem WHERE key = 'nama_instansi'"
          )
        )?.value ?? 'Inspektorat Daerah Provinsi Sulawesi Tenggara';
      const storage = getStorageStatus();

      res.json({
        needsBootstrap: adminCount === 0 && !hasEnvPasscode,
        hasEnvPasscode,
        appName,
        instansi,
        storageMode: storage.mode,
        storagePersistent: storage.persistent,
        storageLabel: storage.label,
        hasSessionSecret: Boolean(process.env.SESSION_SECRET?.trim()),
      });
    })
  );

  router.post(
    '/auth/bootstrap',
    asyncHandler(async (req: Request, res: Response) => {
      const { username, nama_lengkap, nip, email, password, env_passcode } = req.body ?? {};
      const adminRow = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM users WHERE role = 'Administrator' AND is_active = 1"
      );
      const adminCount = Number(adminRow?.cnt ?? 0);
      const configuredPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';

      if (configuredPasscode) {
        if (
          typeof env_passcode !== 'string' ||
          env_passcode.length !== configuredPasscode.length ||
          !crypto.timingSafeEqual(Buffer.from(env_passcode), Buffer.from(configuredPasscode))
        ) {
          res.status(403).json({ error: 'Passcode Administrator lingkungan tidak sesuai.' });
          return;
        }
      } else if (adminCount > 0) {
        res.status(403).json({ error: 'Akun Administrator awal sudah diaktivasi.' });
        return;
      }

      if (typeof password !== 'string' || password.length < 6) {
        res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
        return;
      }

      const cleanUsername =
        typeof username === 'string' && username.trim().length > 0
          ? username.trim().toLowerCase()
          : 'admin';
      if (!/^[a-z0-9._@-]{3,40}$/.test(cleanUsername)) {
        res.status(400).json({
          error:
            'Username minimal 3 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.',
        });
        return;
      }
      const cleanNama =
        typeof nama_lengkap === 'string' && nama_lengkap.trim().length >= 2
          ? nama_lengkap.trim()
          : 'Administrator Inspektorat';
      const existing = await db.get(
        'SELECT id FROM users WHERE LOWER(TRIM(username)) = ?',
        cleanUsername
      );
      if (existing) {
        res.status(409).json({ error: 'Akun Administrator sudah terdaftar.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const result = await db.run(
        `INSERT INTO users (username, nama_lengkap, nip, jabatan, email, role, password_hash, is_active)
         VALUES (?, ?, ?, 'Administrator Sistem', ?, 'Administrator', ?, 1)`,
        cleanUsername,
        cleanNama,
        typeof nip === 'string' ? nip.trim() : '',
        typeof email === 'string' ? email.trim() : '',
        passwordHash
      );

      const userId = result.lastInsertRowid;
      const user = await db.get<any>(
        'SELECT id, username, nama_lengkap, nip, jabatan, email, role, is_active FROM users WHERE id = ?',
        userId
      );

      const token = await createSession(userId, user);
      setSessionCookie(req, res, token);
      await logAudit(
        user,
        'BOOTSTRAP_ADMIN',
        'users',
        userId,
        `Aktivasi akun Administrator awal: ${user.username}`
      );
      res.status(201).json({ token, user });
    })
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req: Request, res: Response) => {
      const { username, password } = req.body ?? {};
      const identifier = typeof username === 'string' ? username.trim().toLowerCase() : '';
      if (!identifier) {
        res.status(400).json({ error: 'Username wajib diisi.' });
        return;
      }
      if (typeof password !== 'string' || !password) {
        res.status(400).json({ error: 'Kata sandi wajib diisi.' });
        return;
      }

      const configuredPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';

      const userRow = await db.get<any>(
        "SELECT * FROM users WHERE LOWER(TRIM(username)) = ? OR (email <> '' AND LOWER(TRIM(email)) = ?)",
        identifier,
        identifier
      );

      if (!userRow) {
        if (
          configuredPasscode &&
          identifier === 'admin' &&
          password.length === configuredPasscode.length &&
          crypto.timingSafeEqual(Buffer.from(password), Buffer.from(configuredPasscode))
        ) {
          const hash = hashPassword(password);
          const inserted = await db.run(
            `INSERT INTO users (username, nama_lengkap, nip, jabatan, email, role, password_hash, is_active)
             VALUES ('admin', 'Administrator Inspektorat', '-', 'Administrator Sistem', '', 'Administrator', ?, 1)`,
            hash
          );
          const adminUser = await db.get<any>(
            'SELECT id, username, nama_lengkap, nip, jabatan, email, role, is_active FROM users WHERE id = ?',
            inserted.lastInsertRowid
          );
          const token = await createSession(adminUser.id, adminUser);
          setSessionCookie(req, res, token);
          await logAudit(
            adminUser,
            'LOGIN',
            'sessions',
            adminUser.id,
            'Aktivasi dan masuk sebagai Administrator'
          );
          res.json({ token, user: adminUser });
          return;
        }

        res.status(401).json({ error: 'Username atau kata sandi tidak sesuai.' });
        return;
      }

      if (!userRow.is_active) {
        res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan oleh Administrator.' });
        return;
      }

      const envAdminMatch =
        userRow.role === 'Administrator' &&
        configuredPasscode.length > 0 &&
        password.length === configuredPasscode.length &&
        crypto.timingSafeEqual(Buffer.from(password), Buffer.from(configuredPasscode));

      if (!envAdminMatch && !verifyPassword(password, userRow.password_hash)) {
        res.status(401).json({ error: 'Username atau kata sandi tidak sesuai.' });
        return;
      }

      await db.run('DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString());
      const safeUser = {
        id: userRow.id,
        username: userRow.username,
        nama_lengkap: userRow.nama_lengkap,
        nip: userRow.nip,
        jabatan: userRow.jabatan,
        email: userRow.email,
        role: userRow.role,
        is_active: userRow.is_active,
      };
      const token = await createSession(userRow.id, safeUser);
      setSessionCookie(req, res, token);
      await logAudit(safeUser, 'LOGIN', 'sessions', userRow.id, `Pengguna masuk ke sistem (${safeUser.role})`);
      res.json({ token, user: safeUser });
    })
  );

  router.all('/auth/login', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Metode permintaan login tidak valid. Gunakan POST.' });
  });

  const handleChangeOwnPassword = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { current_password, new_password } = req.body ?? {};
    if (typeof current_password !== 'string' || !current_password) {
      res.status(400).json({ error: 'Kata sandi saat ini wajib diisi.' });
      return;
    }
    if (typeof new_password !== 'string' || new_password.length < 6) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }

    const userRow = await db.get<any>('SELECT * FROM users WHERE id = ?', req.user!.id);
    if (!userRow || !userRow.is_active) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan atau tidak aktif.' });
      return;
    }

    const configuredPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';
    const envMatch =
      userRow.role === 'Administrator' &&
      configuredPasscode.length > 0 &&
      current_password.length === configuredPasscode.length &&
      crypto.timingSafeEqual(Buffer.from(current_password), Buffer.from(configuredPasscode));

    if (!envMatch && !verifyPassword(current_password, userRow.password_hash)) {
      res.status(401).json({ error: 'Kata sandi saat ini tidak sesuai.' });
      return;
    }

    const nextHash = hashPassword(new_password);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', nextHash, userRow.id);

    const safeUser = {
      id: userRow.id,
      username: userRow.username,
      nama_lengkap: userRow.nama_lengkap,
      nip: userRow.nip,
      jabatan: userRow.jabatan,
      email: userRow.email,
      role: userRow.role,
      is_active: userRow.is_active,
    };
    const freshToken = await createSession(userRow.id, safeUser);
    setSessionCookie(req, res, freshToken);
    await logAudit(safeUser, 'CHANGE_PASSWORD', 'users', userRow.id, `Mengubah kata sandi akun ${userRow.username}`);
    res.json({
      ok: true,
      token: freshToken,
      user: safeUser,
      hasEnvPasscode: userRow.role === 'Administrator' && configuredPasscode.length > 0,
    });
  });

  router.post('/auth/change-password', requireAuth, handleChangeOwnPassword);
  router.post('/auth/change-passcode', requireAuth, handleChangeOwnPassword);

  router.post(
    '/auth/logout',
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const authHeader = req.headers.authorization;
      const rawToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cookieHeader = String(req.headers.cookie || '');
      const cookieMatch = cookieHeader.match(/(?:^|;\s*)sigap_session=([^;]+)/);
      const cookieToken = cookieMatch ? decodeURIComponent(cookieMatch[1]) : '';
      if (rawToken) await deleteSession(rawToken);
      if (cookieToken && cookieToken !== rawToken) await deleteSession(cookieToken);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.rawToken) {
      setSessionCookie(req, res, req.rawToken);
    }
    res.json({ user: req.user, token: req.rawToken });
  });

  // ---------------------------------------------------------------------------
  // DASHBOARD INTERAKTIF (Dynamic filters across all relational tables)
  // ---------------------------------------------------------------------------
  router.get(
    '/dashboard',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const {
        tahun,
        lhp_id,
        nomor_lhp,
        kabupaten_kota,
        sekolah,
        jenjang,
        jenis_temuan,
        klasifikasi_tl,
        status_judgement,
        status_tgr,
        include_archived,
      } = req.query;

      const showArchived = include_archived === '1';
      const qTahun = String(tahun ?? '').trim().toLowerCase();
      const qNomorLhp = String(nomor_lhp ?? '').trim().toLowerCase();
      const qKab = String(kabupaten_kota ?? '').trim().toLowerCase();
      const qSekolah = String(sekolah ?? '').trim().toLowerCase();

      const [rawRows, allTgrRows, setoranByTgr, allLhp, activeKlas] = await Promise.all([
        db.all<any>(
          `SELECT
            r.id as rek_id,
            r.nomor_rekomendasi,
            r.klasifikasi_tindak_lanjut,
            r.status_judgement,
            r.is_archived as rek_archived,
            t.id as temuan_id,
            t.nomor_temuan,
            t.kategori_temuan,
            t.nilai_temuan,
            t.is_archived as temuan_archived,
            l.id as lhp_id,
            l.nomor_lhp,
            l.tahun_pengawasan,
            l.objek_pengawasan,
            l.kabupaten_kota,
            l.jenjang_pendidikan,
            l.is_archived as lhp_archived
          FROM rekomendasi r
          JOIN temuan t ON r.temuan_id = t.id
          JOIN lhp l ON t.lhp_id = l.id`
        ),
        db.all<any>('SELECT * FROM tgr_bosp'),
        loadSetoranByTgrMap(),
        db.all<any>('SELECT * FROM lhp'),
        db.all<{ nama: string }>('SELECT nama FROM referensi_klasifikasi_temuan WHERE is_active = 1 ORDER BY id'),
      ]);

      const tgrMap = new Map<
        number,
        Awaited<ReturnType<typeof computeTgrSummary>> & { nilai_kerugian: number; nilai_harus_dikembalikan: number }
      >();
      const standaloneTgrRows: Array<any> = [];
      for (const tg of allTgrRows) {
        const summary = await computeTgrSummary(tg, setoranByTgr.get(tg.id) ?? []);
        const item = {
          ...tg,
          ...summary,
          nilai_kerugian: Number(tg.nilai_kerugian) || 0,
          nilai_harus_dikembalikan: Number(tg.nilai_harus_dikembalikan) || 0,
        };
        if (tg.rekomendasi_id) {
          tgrMap.set(tg.rekomendasi_id, item);
        } else {
          standaloneTgrRows.push(item);
        }
      }

    const enriched = rawRows
      .filter((row) => {
        if (!showArchived && (row.lhp_archived || row.temuan_archived || row.rek_archived)) return false;
        if (qTahun && !String(row.tahun_pengawasan ?? '').toLowerCase().includes(qTahun)) return false;
        if (lhp_id && String(row.lhp_id) !== String(lhp_id)) return false;
        if (qNomorLhp && !String(row.nomor_lhp ?? '').toLowerCase().includes(qNomorLhp)) return false;
        if (qKab && !String(row.kabupaten_kota ?? '').toLowerCase().includes(qKab)) return false;
        if (qSekolah && !String(row.objek_pengawasan ?? '').toLowerCase().includes(qSekolah)) return false;
        if (jenjang && row.jenjang_pendidikan !== jenjang) return false;
        if (klasifikasi_tl && row.klasifikasi_tindak_lanjut !== klasifikasi_tl) return false;
        if (status_judgement && row.status_judgement !== status_judgement) return false;

        const kats = parseKategori(row.kategori_temuan);
        if (jenis_temuan && !kats.includes(String(jenis_temuan))) return false;

        const tgrInfo = tgrMap.get(row.rek_id);
        if (status_tgr) {
          if (!tgrInfo || tgrInfo.status_pengembalian !== status_tgr) return false;
        }
        return true;
      })
      .map((row) => ({
        ...row,
        kategoriList: parseKategori(row.kategori_temuan),
        tgr: tgrMap.get(row.rek_id) ?? null,
      }));

    // Also filter LHPs matching non-recommendation-specific filters if LHP has 0 recommendations yet
    const lhpByNomor = new Map<string, any>();
    for (const l of allLhp) {
      const key = String(l.nomor_lhp ?? '').trim().toLowerCase();
      if (key) lhpByNomor.set(key, l);
    }

    const matchingLhpsDirect = allLhp.filter((l) => {
      if (!showArchived && l.is_archived) return false;
      if (qTahun && !String(l.tahun_pengawasan ?? '').toLowerCase().includes(qTahun)) return false;
      if (lhp_id && String(l.id) !== String(lhp_id)) return false;
      if (qNomorLhp && !String(l.nomor_lhp ?? '').toLowerCase().includes(qNomorLhp)) return false;
      if (qKab && !String(l.kabupaten_kota ?? '').toLowerCase().includes(qKab)) return false;
      if (qSekolah && !String(l.objek_pengawasan ?? '').toLowerCase().includes(qSekolah)) return false;
      if (jenjang && l.jenjang_pendidikan !== jenjang) return false;
      return true;
    });

    const hasRecLevelFilter = Boolean(jenis_temuan || klasifikasi_tl || status_judgement || status_tgr);

    const lhpSet = new Set<number>(
      hasRecLevelFilter ? enriched.map((r) => r.lhp_id) : matchingLhpsDirect.map((l) => l.id)
    );
    const schoolSet = new Set<string>(
      hasRecLevelFilter ? enriched.map((r) => r.objek_pengawasan) : matchingLhpsDirect.map((l) => l.objek_pengawasan)
    );
    const temuanSet = new Set<number>(enriched.map((r) => r.temuan_id));

    let sesuai = 0;
    let dalamProses = 0;
    let belumTl = 0;
    let tidakDapatTl = 0;
    let totalTgr = 0;
    let totalTerverifikasi = 0;
    let sisaTgr = 0;

    const kabAgg = new Map<
      string,
      {
        kabupaten_kota: string;
        total_rekomendasi: number;
        sesuai: number;
        dalam_proses: number;
        belum_tl: number;
        tidak_dapat_tl: number;
        nilai_tgr: number;
        sisa_tgr: number;
      }
    >();

    const katAgg = new Map<string, { kategori: string; temuanIds: Set<number>; total_nilai: number }>();
    const tahunAgg = new Map<
      number,
      { tahun: number; lhpIds: Set<number>; total_rekomendasi: number; sesuai: number }
    >();
    const lhpSummaryMap = new Map<
      number,
      {
        lhp_id: number;
        nomor_lhp: string;
        tahun_pengawasan: number;
        objek_pengawasan: string;
        kabupaten_kota: string;
        jenjang_pendidikan: string;
        temuanIds: Set<number>;
        total_rekomendasi: number;
        sesuai: number;
        dalam_proses: number;
        belum_tl: number;
        sisa_tgr: number;
      }
    >();

    for (const r of enriched) {
      if (r.status_judgement === 'Sesuai dengan rekomendasi') sesuai++;
      else if (r.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut') dalamProses++;
      else if (r.status_judgement === 'Belum ditindaklanjuti') belumTl++;
      else if (r.status_judgement === 'Tidak dapat ditindaklanjuti') tidakDapatTl++;

      if (r.tgr) {
        totalTgr += r.tgr.nilai_harus_dikembalikan;
        totalTerverifikasi += r.tgr.total_setoran_terverifikasi;
        sisaTgr += r.tgr.sisa_kerugian;
      }

      if (!kabAgg.has(r.kabupaten_kota)) {
        kabAgg.set(r.kabupaten_kota, {
          kabupaten_kota: r.kabupaten_kota,
          total_rekomendasi: 0,
          sesuai: 0,
          dalam_proses: 0,
          belum_tl: 0,
          tidak_dapat_tl: 0,
          nilai_tgr: 0,
          sisa_tgr: 0,
        });
      }
      const kEntry = kabAgg.get(r.kabupaten_kota)!;
      kEntry.total_rekomendasi++;
      if (r.status_judgement === 'Sesuai dengan rekomendasi') kEntry.sesuai++;
      else if (r.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut') kEntry.dalam_proses++;
      else if (r.status_judgement === 'Belum ditindaklanjuti') kEntry.belum_tl++;
      else kEntry.tidak_dapat_tl++;
      if (r.tgr) {
        kEntry.nilai_tgr += r.tgr.nilai_harus_dikembalikan;
        kEntry.sisa_tgr += r.tgr.sisa_kerugian;
      }

      for (const kat of r.kategoriList as string[]) {
        if (!katAgg.has(kat)) {
          katAgg.set(kat, { kategori: kat, temuanIds: new Set<number>(), total_nilai: 0 });
        }
        const entry = katAgg.get(kat)!;
        if (!entry.temuanIds.has(r.temuan_id)) {
          entry.temuanIds.add(r.temuan_id);
          entry.total_nilai += Number(r.nilai_temuan) || 0;
        }
      }

      if (!tahunAgg.has(r.tahun_pengawasan)) {
        tahunAgg.set(r.tahun_pengawasan, {
          tahun: r.tahun_pengawasan,
          lhpIds: new Set<number>(),
          total_rekomendasi: 0,
          sesuai: 0,
        });
      }
      const tEntry = tahunAgg.get(r.tahun_pengawasan)!;
      tEntry.lhpIds.add(r.lhp_id);
      tEntry.total_rekomendasi++;
      if (r.status_judgement === 'Sesuai dengan rekomendasi') tEntry.sesuai++;

      if (!lhpSummaryMap.has(r.lhp_id)) {
        lhpSummaryMap.set(r.lhp_id, {
          lhp_id: r.lhp_id,
          nomor_lhp: r.nomor_lhp,
          tahun_pengawasan: r.tahun_pengawasan,
          objek_pengawasan: r.objek_pengawasan,
          kabupaten_kota: r.kabupaten_kota,
          jenjang_pendidikan: r.jenjang_pendidikan,
          temuanIds: new Set<number>(),
          total_rekomendasi: 0,
          sesuai: 0,
          dalam_proses: 0,
          belum_tl: 0,
          sisa_tgr: 0,
        });
      }
      const lEntry = lhpSummaryMap.get(r.lhp_id)!;
      lEntry.temuanIds.add(r.temuan_id);
      lEntry.total_rekomendasi++;
      if (r.status_judgement === 'Sesuai dengan rekomendasi') lEntry.sesuai++;
      else if (r.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut') lEntry.dalam_proses++;
      else if (r.status_judgement === 'Belum ditindaklanjuti') lEntry.belum_tl++;
      if (r.tgr) lEntry.sisa_tgr += r.tgr.sisa_kerugian;
    }

    if (!hasRecLevelFilter) {
      for (const l of matchingLhpsDirect) {
        if (!lhpSummaryMap.has(l.id)) {
          lhpSummaryMap.set(l.id, {
            lhp_id: l.id,
            nomor_lhp: l.nomor_lhp,
            tahun_pengawasan: l.tahun_pengawasan,
            objek_pengawasan: l.objek_pengawasan,
            kabupaten_kota: l.kabupaten_kota,
            jenjang_pendidikan: l.jenjang_pendidikan,
            temuanIds: new Set<number>(),
            total_rekomendasi: 0,
            sesuai: 0,
            dalam_proses: 0,
            belum_tl: 0,
            sisa_tgr: 0,
          });
        }
        if (!tahunAgg.has(l.tahun_pengawasan)) {
          tahunAgg.set(l.tahun_pengawasan, {
            tahun: l.tahun_pengawasan,
            lhpIds: new Set<number>(),
            total_rekomendasi: 0,
            sesuai: 0,
          });
        }
        tahunAgg.get(l.tahun_pengawasan)!.lhpIds.add(l.id);
      }
    }

    const activeStandaloneTgrRows = standaloneTgrRows.filter((stg) => {
      const matchedLhp = lhpByNomor.get(String(stg.nomor_lhp ?? '').trim().toLowerCase());
      return showArchived || !matchedLhp || !matchedLhp.is_archived;
    });

    const hasNonTgrRecFilter = Boolean(jenis_temuan || klasifikasi_tl || status_judgement);
    if (!hasNonTgrRecFilter) {
      for (const stg of activeStandaloneTgrRows) {
        const matchedLhp = lhpByNomor.get(String(stg.nomor_lhp ?? '').trim().toLowerCase()) ?? null;
        const effectiveTahun = Number(stg.tahun || matchedLhp?.tahun_pengawasan || 0);
        const effectiveNomorLhp = String(matchedLhp?.nomor_lhp || stg.nomor_lhp || '').trim();
        const effectiveKab = String(stg.kabupaten_kota || matchedLhp?.kabupaten_kota || '').trim();
        const effectiveSekolah = String(stg.nama_sekolah || matchedLhp?.objek_pengawasan || '').trim();
        const effectiveJenjang = String(matchedLhp?.jenjang_pendidikan || '').trim();

        if (lhp_id && (!matchedLhp || String(matchedLhp.id) !== String(lhp_id))) continue;
        if (jenjang && effectiveJenjang !== String(jenjang)) continue;
        if (qTahun && !String(effectiveTahun || '').toLowerCase().includes(qTahun)) continue;
        if (qNomorLhp && !effectiveNomorLhp.toLowerCase().includes(qNomorLhp)) continue;
        if (qKab && !effectiveKab.toLowerCase().includes(qKab)) continue;
        if (qSekolah && !effectiveSekolah.toLowerCase().includes(qSekolah)) continue;
        if (status_tgr && stg.status_pengembalian !== status_tgr) continue;

        totalTgr += stg.nilai_harus_dikembalikan;
        totalTerverifikasi += stg.total_setoran_terverifikasi;
        sisaTgr += stg.sisa_kerugian;

        if (effectiveKab) {
          if (!kabAgg.has(effectiveKab)) {
            kabAgg.set(effectiveKab, {
              kabupaten_kota: effectiveKab,
              total_rekomendasi: 0,
              sesuai: 0,
              dalam_proses: 0,
              belum_tl: 0,
              tidak_dapat_tl: 0,
              nilai_tgr: 0,
              sisa_tgr: 0,
            });
          }
          const kEntry = kabAgg.get(effectiveKab)!;
          kEntry.nilai_tgr += stg.nilai_harus_dikembalikan;
          kEntry.sisa_tgr += stg.sisa_kerugian;
        }

        if (matchedLhp) {
          lhpSet.add(matchedLhp.id);
          if (matchedLhp.objek_pengawasan) schoolSet.add(matchedLhp.objek_pengawasan);
          if (!lhpSummaryMap.has(matchedLhp.id)) {
            lhpSummaryMap.set(matchedLhp.id, {
              lhp_id: matchedLhp.id,
              nomor_lhp: matchedLhp.nomor_lhp,
              tahun_pengawasan: matchedLhp.tahun_pengawasan,
              objek_pengawasan: matchedLhp.objek_pengawasan,
              kabupaten_kota: matchedLhp.kabupaten_kota,
              jenjang_pendidikan: matchedLhp.jenjang_pendidikan,
              temuanIds: new Set<number>(),
              total_rekomendasi: 0,
              sesuai: 0,
              dalam_proses: 0,
              belum_tl: 0,
              sisa_tgr: 0,
            });
          }
          lhpSummaryMap.get(matchedLhp.id)!.sisa_tgr += stg.sisa_kerugian;
          if (matchedLhp.tahun_pengawasan) {
            if (!tahunAgg.has(matchedLhp.tahun_pengawasan)) {
              tahunAgg.set(matchedLhp.tahun_pengawasan, {
                tahun: matchedLhp.tahun_pengawasan,
                lhpIds: new Set<number>(),
                total_rekomendasi: 0,
                sesuai: 0,
              });
            }
            tahunAgg.get(matchedLhp.tahun_pengawasan)!.lhpIds.add(matchedLhp.id);
          }
        } else {
          if (effectiveSekolah) schoolSet.add(effectiveSekolah);
          if (effectiveTahun > 0 && !tahunAgg.has(effectiveTahun)) {
            tahunAgg.set(effectiveTahun, {
              tahun: effectiveTahun,
              lhpIds: new Set<number>(),
              total_rekomendasi: 0,
              sesuai: 0,
            });
          }
        }
      }
    }

    const totalRek = enriched.length;
    const persentasePenyelesaian = totalRek > 0 ? Math.round((sesuai / totalRek) * 1000) / 10 : 0;

    // Filter options from unfiltered active database
    const activeLhp = allLhp.filter((l) => !l.is_archived);
    const filterStandaloneTgr = standaloneTgrRows.filter((stg) => {
      const matchedLhp = lhpByNomor.get(String(stg.nomor_lhp ?? '').trim().toLowerCase());
      return !matchedLhp || !matchedLhp.is_archived;
    });

    res.json({
      kpis: {
        jumlah_lhp: lhpSet.size,
        jumlah_sekolah: schoolSet.size,
        jumlah_temuan: temuanSet.size,
        jumlah_rekomendasi: totalRek,
        rekomendasi_sesuai: sesuai,
        rekomendasi_dalam_proses: dalamProses,
        rekomendasi_belum_tl: belumTl,
        rekomendasi_tidak_dapat_tl: tidakDapatTl,
        total_nilai_tgr: totalTgr,
        total_pengembalian_terverifikasi: totalTerverifikasi,
        sisa_tgr: sisaTgr,
        persentase_penyelesaian: persentasePenyelesaian,
      },
      byStatus: VALID_JUDGEMENTS.map((status) => {
        const count =
          status === 'Sesuai dengan rekomendasi'
            ? sesuai
            : status === 'Belum sesuai dan masih dalam proses tindak lanjut'
            ? dalamProses
            : status === 'Belum ditindaklanjuti'
            ? belumTl
            : tidakDapatTl;
        return {
          status,
          count,
          percentage: totalRek > 0 ? Math.round((count / totalRek) * 1000) / 10 : 0,
        };
      }),
      byKabupaten: Array.from(kabAgg.values()).sort((a, b) => b.total_rekomendasi - a.total_rekomendasi),
      byKategoriTemuan: Array.from(katAgg.values()).map((k) => ({
        kategori: k.kategori,
        count: k.temuanIds.size,
        total_nilai: k.total_nilai,
      })),
      byTahun: Array.from(tahunAgg.values())
        .sort((a, b) => a.tahun - b.tahun)
        .map((t) => ({
          tahun: t.tahun,
          total_lhp: t.lhpIds.size,
          total_rekomendasi: t.total_rekomendasi,
          sesuai: t.sesuai,
          persentase_sesuai:
            t.total_rekomendasi > 0 ? Math.round((t.sesuai / t.total_rekomendasi) * 1000) / 10 : 0,
        })),
      recentSummary: Array.from(lhpSummaryMap.values()).map((l) => ({
        lhp_id: l.lhp_id,
        nomor_lhp: l.nomor_lhp,
        tahun_pengawasan: l.tahun_pengawasan,
        objek_pengawasan: l.objek_pengawasan,
        kabupaten_kota: l.kabupaten_kota,
        jenjang_pendidikan: l.jenjang_pendidikan,
        total_temuan: l.temuanIds.size,
        total_rekomendasi: l.total_rekomendasi,
        sesuai: l.sesuai,
        dalam_proses: l.dalam_proses,
        belum_tl: l.belum_tl,
        sisa_tgr: l.sisa_tgr,
      })),
      filterOptions: {
        tahun: Array.from(
          new Set([
            ...activeLhp.map((l) => Number(l.tahun_pengawasan)),
            ...filterStandaloneTgr.map((s) => Number(s.tahun)).filter((y) => y > 0),
          ])
        ).sort((a, b) => b - a),
        kabupaten_kota: Array.from(
          new Set([
            ...activeLhp.map((l) => String(l.kabupaten_kota).trim()).filter(Boolean),
            ...filterStandaloneTgr.map((s) => String(s.kabupaten_kota || '').trim()).filter(Boolean),
          ])
        ).sort(),
        sekolah: Array.from(
          new Set([
            ...activeLhp.map((l) => String(l.objek_pengawasan).trim()).filter(Boolean),
            ...filterStandaloneTgr.map((s) => String(s.nama_sekolah || '').trim()).filter(Boolean),
          ])
        ).sort(),
        lhp: activeLhp.map((l) => ({
          id: l.id,
          nomor_lhp: l.nomor_lhp,
          objek_pengawasan: l.objek_pengawasan,
        })),
        jenis_temuan: activeKlas.map((k) => k.nama),
        klasifikasi_tl: ['Administratif', 'Keuangan / TGR', 'Perbaikan Tata Kelola', 'Sanksi Disiplin'],
      },
    });
  })
  );

  // ---------------------------------------------------------------------------
  // LHP CRUD + DETAIL + ARCHIVE
  // ---------------------------------------------------------------------------
  router.get(
    '/lhp',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const {
        search = '',
        tahun = '',
        kabupaten_kota = '',
        jenjang = '',
        status_judgement = '',
        archived = '0',
        sort = 'tanggal_lhp',
        dir = 'desc',
      } = req.query;

      const allowedSort: Record<string, string> = {
        nomor_lhp: 'l.nomor_lhp',
        tanggal_lhp: 'l.tanggal_lhp',
        tahun_pengawasan: 'l.tahun_pengawasan',
        objek_pengawasan: 'l.objek_pengawasan',
        kabupaten_kota: 'l.kabupaten_kota',
      };
      const sortCol = allowedSort[String(sort)] || 'l.tanggal_lhp';
      const sortDir = String(dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

      const where: string[] = [];
      const params: any[] = [];

      if (archived !== 'all') {
        where.push('l.is_archived = ?');
        params.push(archived === '1' ? 1 : 0);
      }
      if (tahun && String(tahun).trim()) {
        where.push('CAST(l.tahun_pengawasan AS TEXT) LIKE ?');
        params.push(`%${String(tahun).trim()}%`);
      }
      if (kabupaten_kota) {
        where.push('l.kabupaten_kota = ?');
        params.push(String(kabupaten_kota));
      }
      if (jenjang) {
        where.push('l.jenjang_pendidikan = ?');
        params.push(String(jenjang));
      }
      if (status_judgement) {
        where.push(
          'EXISTS (SELECT 1 FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND r.status_judgement = ?)'
        );
        params.push(String(status_judgement));
      }
      if (search && String(search).trim()) {
        const q = `%${String(search).trim().toLowerCase()}%`;
        where.push(
          `(LOWER(l.nomor_lhp) LIKE ? OR LOWER(l.judul_lhp) LIKE ? OR LOWER(l.objek_pengawasan) LIKE ? OR LOWER(l.ketua_tim) LIKE ? OR EXISTS (SELECT 1 FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND (LOWER(r.pihak_bertanggung_jawab) LIKE ? OR LOWER(r.nomor_rekomendasi) LIKE ? OR LOWER(t.nomor_temuan) LIKE ? OR LOWER(t.uraian_temuan) LIKE ? OR LOWER(r.uraian_rekomendasi) LIKE ?)))`
        );
        params.push(q, q, q, q, q, q, q, q, q);
      }

      const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = await db.all<any>(
        `SELECT l.*,
          (SELECT COUNT(*) FROM temuan t WHERE t.lhp_id = l.id AND t.is_archived = 0) as jumlah_temuan,
          (SELECT COUNT(*) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0) as jumlah_rekomendasi,
          (SELECT GROUP_CONCAT(DISTINCT r.pihak_bertanggung_jawab) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND TRIM(r.pihak_bertanggung_jawab) != '' AND TRIM(r.pihak_bertanggung_jawab) != '-') as penanggung_jawab_summary,
          (SELECT COUNT(*) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND r.status_judgement = 'Sesuai dengan rekomendasi') as rekomendasi_sesuai,
          (SELECT COUNT(*) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND r.status_judgement = 'Belum sesuai dan masih dalam proses tindak lanjut') as rekomendasi_belum_selesai,
          (SELECT COUNT(*) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND r.status_judgement = 'Belum ditindaklanjuti') as rekomendasi_belum_tl,
          (SELECT COUNT(*) FROM rekomendasi r JOIN temuan t ON r.temuan_id = t.id WHERE t.lhp_id = l.id AND t.is_archived = 0 AND r.is_archived = 0 AND r.status_judgement = 'Tidak dapat ditindaklanjuti') as rekomendasi_tidak_dapat_tl
        FROM lhp l
        ${whereClause}
        ORDER BY ${sortCol} ${sortDir}, l.id DESC`,
        ...params
      );

      res.json({ data: rows });
    })
  );

  router.get(
    '/lhp/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID LHP tidak valid.' });
        return;
      }
      const lhp = await db.get<any>('SELECT * FROM lhp WHERE id = ?', id);
      if (!lhp) {
        res.status(404).json({ error: 'Data LHP tidak ditemukan.' });
        return;
      }
      const temuanRows = await db.all<any>('SELECT * FROM temuan WHERE lhp_id = ? ORDER BY id ASC', id);
      const temuanIds = temuanRows.map((t) => t.id);

      const rekByTemuan = new Map<number, any[]>();
      const tlByRek = new Map<number, any[]>();
      const telaahByTl = new Map<number, any[]>();
      const judgementByRek = new Map<number, any[]>();
      const tgrByRek = new Map<number, any>();

      if (temuanIds.length > 0) {
        const temPlaceholders = temuanIds.map(() => '?').join(',');
        const rekRows = await db.all<any>(
          `SELECT * FROM rekomendasi WHERE temuan_id IN (${temPlaceholders}) ORDER BY id ASC`,
          ...temuanIds
        );

        const rekIds = rekRows.map((r) => r.id);
        if (rekIds.length > 0) {
          const rekPlaceholders = rekIds.map(() => '?').join(',');
          const tlRows = await db.all<any>(
            `SELECT * FROM tindak_lanjut WHERE rekomendasi_id IN (${rekPlaceholders}) ORDER BY versi_dokumen DESC, id DESC`,
            ...rekIds
          );

          const tlIds = tlRows.map((tl) => tl.id);
          if (tlIds.length > 0) {
            const tlPlaceholders = tlIds.map(() => '?').join(',');
            const telaahRows = await db.all<any>(
              `SELECT * FROM telaah_verifikasi WHERE tindak_lanjut_id IN (${tlPlaceholders}) ORDER BY id DESC`,
              ...tlIds
            );
            for (const tv of telaahRows) {
              const list = telaahByTl.get(tv.tindak_lanjut_id);
              if (list) list.push(tv);
              else telaahByTl.set(tv.tindak_lanjut_id, [tv]);
            }
          }

          for (const tl of tlRows) {
            const item = { ...tl, telaah: telaahByTl.get(tl.id) ?? [] };
            const list = tlByRek.get(tl.rekomendasi_id);
            if (list) list.push(item);
            else tlByRek.set(tl.rekomendasi_id, [item]);
          }

          const [judgementRows, tgrRows, setoranByTgr] = await Promise.all([
            db.all<any>(
              `SELECT * FROM judgement WHERE rekomendasi_id IN (${rekPlaceholders}) ORDER BY id DESC`,
              ...rekIds
            ),
            db.all<any>(`SELECT * FROM tgr_bosp WHERE rekomendasi_id IN (${rekPlaceholders})`, ...rekIds),
            loadSetoranByTgrMap(),
          ]);

          for (const j of judgementRows) {
            const list = judgementByRek.get(j.rekomendasi_id);
            if (list) list.push(j);
            else judgementByRek.set(j.rekomendasi_id, [j]);
          }

          for (const tg of tgrRows) {
            tgrByRek.set(tg.rekomendasi_id, {
              ...tg,
              ...(await computeTgrSummary(tg, setoranByTgr.get(tg.id) ?? [])),
            });
          }
        }

        for (const r of rekRows) {
          const enrichedRek = {
            ...r,
            tindak_lanjut: tlByRek.get(r.id) ?? [],
            judgement_history: judgementByRek.get(r.id) ?? [],
            tgr: tgrByRek.get(r.id) ?? null,
          };
          const list = rekByTemuan.get(r.temuan_id);
          if (list) list.push(enrichedRek);
          else rekByTemuan.set(r.temuan_id, [enrichedRek]);
        }
      }

      const temuanWithRek = temuanRows.map((t) => ({
        ...t,
        kategori_temuan: parseKategori(t.kategori_temuan),
        rekomendasi: rekByTemuan.get(t.id) ?? [],
      }));

      const standaloneTgrRaw = await db.all<any>(
        `SELECT * FROM tgr_bosp
         WHERE rekomendasi_id IS NULL
           AND LOWER(TRIM(nomor_lhp)) = LOWER(TRIM(?))
         ORDER BY id DESC`,
        lhp.nomor_lhp
      );
      const setoranForStandalone =
        standaloneTgrRaw.length > 0 ? await loadSetoranByTgrMap() : new Map<number, any[]>();
      const tgrStandalone = [];
      for (const tg of standaloneTgrRaw) {
        tgrStandalone.push({
          ...tg,
          nomor_rekomendasi: '',
          uraian_rekomendasi: '',
          pihak_bertanggung_jawab: '',
          target_penyelesaian: '',
          klasifikasi_tindak_lanjut: '',
          status_judgement: '',
          nomor_temuan: '',
          sebab: '',
          akibat: '',
          nilai_temuan: Number(tg.nilai_kerugian) || 0,
          judul_lhp: lhp.judul_lhp || '',
          tahun_pengawasan: tg.tahun || lhp.tahun_pengawasan,
          jenis_pengawasan: lhp.jenis_pengawasan || '',
          bidang_pelaksana: lhp.bidang_pelaksana || '',
          ketua_tim: lhp.ketua_tim || '',
          objek_pengawasan: tg.nama_sekolah || lhp.objek_pengawasan || '',
          jenjang_pendidikan: lhp.jenjang_pendidikan || '',
          kabupaten_kota: tg.kabupaten_kota || lhp.kabupaten_kota || '',
          link_dokumen_lhp: lhp.link_dokumen_lhp || '',
          ...(await computeTgrSummary(tg, setoranForStandalone.get(tg.id) ?? [])),
        });
      }

      res.json({ lhp, temuan: temuanWithRek, tgr_standalone: tgrStandalone });
    })
  );

  router.post(
    '/lhp',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const b = req.body ?? {};
        const nomorLhp = String(b.nomor_lhp ?? '').trim();
        const tanggalLhp = String(b.tanggal_lhp ?? '').trim();
        const tahunPengawasan = Number(b.tahun_pengawasan);
        const judulLhp = String(b.judul_lhp ?? '').trim();
        const jenisPengawasan = String(b.jenis_pengawasan ?? '').trim();
        const bidangPelaksana = String(b.bidang_pelaksana ?? '').trim();
        const ketuaTim = String(b.ketua_tim ?? '').trim();
        const anggotaTim = String(b.anggota_tim ?? '').trim();
        const objekPengawasan = String(b.objek_pengawasan ?? '').trim();
        const jenjangPendidikan = String(b.jenjang_pendidikan ?? 'SMA').trim();
        const kabupatenKota = String(b.kabupaten_kota ?? '').trim();
        const linkDokumenLhp = sanitizeHttpUrl(b.link_dokumen_lhp ?? '');
        let sekolahId: number | null = null;
        if (b.sekolah_id) {
          const parsedSekolahId = parsePositiveId(b.sekolah_id);
          if (
            !parsedSekolahId ||
            !(await db.get('SELECT id FROM referensi_sekolah WHERE id = ?', parsedSekolahId))
          ) {
            res.status(400).json({ error: 'Referensi sekolah yang dipilih tidak ditemukan.' });
            return;
          }
          sekolahId = parsedSekolahId;
        } else {
          sekolahId = await findSekolahIdByName(objekPengawasan);
        }

        if (
          !nomorLhp ||
          !tanggalLhp ||
          !Number.isFinite(tahunPengawasan) ||
          tahunPengawasan < 2000 ||
          tahunPengawasan > 2100 ||
          !judulLhp ||
          !objekPengawasan ||
          !kabupatenKota
        ) {
          res.status(400).json({
            error:
              'Nomor LHP, tanggal, tahun valid (2000–2100), judul, objek pengawasan, dan kabupaten/kota wajib diisi.',
          });
          return;
        }

        const dup = await db.get('SELECT id FROM lhp WHERE LOWER(TRIM(nomor_lhp)) = LOWER(?)', nomorLhp);
        if (dup) {
          res.status(409).json({ error: `Duplikasi dicegah: Nomor LHP "${nomorLhp}" sudah terdaftar.` });
          return;
        }

        const info = await db.run(
          `INSERT INTO lhp (
            nomor_lhp, tanggal_lhp, tahun_pengawasan, judul_lhp, jenis_pengawasan,
            bidang_pelaksana, ketua_tim, anggota_tim, objek_pengawasan, sekolah_id,
            jenjang_pendidikan, kabupaten_kota, link_dokumen_lhp, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          nomorLhp,
          tanggalLhp,
          tahunPengawasan,
          judulLhp,
          jenisPengawasan || 'Audit Ketaatan',
          bidangPelaksana || 'Irban Wilayah I',
          ketuaTim || '-',
          anggotaTim,
          objekPengawasan,
          sekolahId,
          jenjangPendidikan,
          kabupatenKota,
          linkDokumenLhp,
          req.user!.id
        );

        const created = await db.get('SELECT * FROM lhp WHERE id = ?', info.lastInsertRowid);
        await logAudit(
          req.user!,
          'CREATE',
          'lhp',
          info.lastInsertRowid,
          `Menambahkan LHP ${nomorLhp} (${objekPengawasan})`
        );
        await notifyChange(res, 'lhp', 'create', info.lastInsertRowid, req.user!.nama_lengkap);
        res.status(201).json({ data: created });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menyimpan data LHP.');
      }
    })
  );

  router.put(
    '/lhp/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const id = Number(req.params.id);
        const existing = await db.get<any>('SELECT * FROM lhp WHERE id = ?', id);
        if (!existing) {
          res.status(404).json({ error: 'LHP tidak ditemukan.' });
          return;
        }

        const b = req.body ?? {};
        const nomorLhp = String(b.nomor_lhp ?? existing.nomor_lhp).trim();
        const dup = await db.get(
          'SELECT id FROM lhp WHERE LOWER(nomor_lhp) = LOWER(?) AND id != ?',
          nomorLhp,
          id
        );
        if (dup) {
          res.status(409).json({ error: `Duplikasi dicegah: Nomor LHP "${nomorLhp}" sudah digunakan.` });
          return;
        }

        const linkDokumenLhp = sanitizeHttpUrl(b.link_dokumen_lhp ?? existing.link_dokumen_lhp);

        const nextTahun = Number(b.tahun_pengawasan ?? existing.tahun_pengawasan);
        if (!Number.isFinite(nextTahun) || nextTahun < 2000 || nextTahun > 2100) {
          res.status(400).json({ error: 'Tahun pengawasan harus antara 2000 dan 2100.' });
          return;
        }

        const nextObjek = String(b.objek_pengawasan ?? existing.objek_pengawasan).trim();
        let nextSekolahId: number | null = existing.sekolah_id ?? null;
        if (b.sekolah_id !== undefined) {
          if (b.sekolah_id) {
            const parsedSekolahId = parsePositiveId(b.sekolah_id);
            if (
              !parsedSekolahId ||
              !(await db.get('SELECT id FROM referensi_sekolah WHERE id = ?', parsedSekolahId))
            ) {
              res.status(400).json({ error: 'Referensi sekolah yang dipilih tidak ditemukan.' });
              return;
            }
            nextSekolahId = parsedSekolahId;
          } else {
            nextSekolahId = await findSekolahIdByName(nextObjek);
          }
        } else if (!nextSekolahId) {
          nextSekolahId = await findSekolahIdByName(nextObjek);
        }

        let cascadedTgrCount = 0;
        await db.transaction(async (tx) => {
          await tx.run(
            `UPDATE lhp SET
              nomor_lhp = ?, tanggal_lhp = ?, tahun_pengawasan = ?, judul_lhp = ?,
              jenis_pengawasan = ?, bidang_pelaksana = ?, ketua_tim = ?, anggota_tim = ?,
              objek_pengawasan = ?, sekolah_id = ?, jenjang_pendidikan = ?, kabupaten_kota = ?,
              link_dokumen_lhp = ?, updated_at = datetime('now')
            WHERE id = ?`,
            nomorLhp,
            String(b.tanggal_lhp ?? existing.tanggal_lhp).trim(),
            nextTahun,
            String(b.judul_lhp ?? existing.judul_lhp).trim(),
            String(b.jenis_pengawasan ?? existing.jenis_pengawasan).trim(),
            String(b.bidang_pelaksana ?? existing.bidang_pelaksana).trim(),
            String(b.ketua_tim ?? existing.ketua_tim).trim(),
            String(b.anggota_tim ?? existing.anggota_tim).trim(),
            nextObjek,
            nextSekolahId,
            String(b.jenjang_pendidikan ?? existing.jenjang_pendidikan).trim(),
            String(b.kabupaten_kota ?? existing.kabupaten_kota).trim(),
            linkDokumenLhp,
            id
          );

          if (String(existing.nomor_lhp || '').trim() !== nomorLhp) {
            const cascade = await tx.run(
              `UPDATE tgr_bosp
               SET nomor_lhp = ?, updated_at = datetime('now')
               WHERE rekomendasi_id IS NULL
                 AND LOWER(TRIM(nomor_lhp)) = LOWER(TRIM(?))`,
              nomorLhp,
              existing.nomor_lhp
            );
            cascadedTgrCount = cascade.changes;
          }
        });

        const updated = await db.get('SELECT * FROM lhp WHERE id = ?', id);
        await logAudit(
          req.user!,
          'UPDATE',
          'lhp',
          id,
          `Memperbarui LHP ${nomorLhp}${
            cascadedTgrCount > 0 ? ` (menyelaraskan ${cascadedTgrCount} TGR langsung)` : ''
          }`
        );
        if (cascadedTgrCount > 0) {
          await emitDataChange('tgr_bosp', 'update', id, req.user!.nama_lengkap);
        }
        await notifyChange(res, 'lhp', 'update', id, req.user!.nama_lengkap);
        res.json({ data: updated });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal memperbarui LHP.');
      }
    })
  );

  router.patch(
    '/lhp/:id/archive',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM lhp WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'LHP tidak ditemukan.' });
        return;
      }
      const nextArchive = req.body?.is_archived ? 1 : 0;
      await db.run("UPDATE lhp SET is_archived = ?, updated_at = datetime('now') WHERE id = ?", nextArchive, id);
      await logAudit(
        req.user!,
        nextArchive ? 'ARCHIVE' : 'UNARCHIVE',
        'lhp',
        id,
        `${nextArchive ? 'Mengarsipkan' : 'Mengaktifkan kembali'} LHP ${existing.nomor_lhp}`
      );
      await notifyChange(res, 'lhp', nextArchive ? 'archive' : 'unarchive', id, req.user!.nama_lengkap);
      res.json({ ok: true, is_archived: nextArchive });
    })
  );

  router.delete(
    '/lhp/:id',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID LHP tidak valid.' });
        return;
      }
      const existing = await db.get<any>('SELECT * FROM lhp WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'LHP tidak ditemukan.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM lhp WHERE id = ?', id);
        await tx.run("INSERT OR REPLACE INTO server_meta (key, value) VALUES ('disable_demo_lhp_seed', '1')");
      });
      await logAudit(req.user!, 'DELETE', 'lhp', id, `Menghapus LHP ${existing.nomor_lhp}`);
      await notifyChange(res, 'lhp', 'delete', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  // ---------------------------------------------------------------------------
  // TEMUAN & REKOMENDASI
  // ---------------------------------------------------------------------------
  router.get(
    '/temuan',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { lhp_id = '', search = '', kategori = '' } = req.query;
      const where: string[] = ['l.is_archived = 0', 't.is_archived = 0'];
      const params: any[] = [];
      if (lhp_id) {
        where.push('t.lhp_id = ?');
        params.push(Number(lhp_id));
      }
      if (search && String(search).trim()) {
        const q = `%${String(search).trim().toLowerCase()}%`;
        where.push(
          '(LOWER(t.nomor_temuan) LIKE ? OR LOWER(t.uraian_temuan) LIKE ? OR LOWER(l.nomor_lhp) LIKE ? OR LOWER(l.objek_pengawasan) LIKE ? OR EXISTS (SELECT 1 FROM rekomendasi r WHERE r.temuan_id = t.id AND r.is_archived = 0 AND LOWER(r.pihak_bertanggung_jawab) LIKE ?))'
        );
        params.push(q, q, q, q, q);
      }

      const rows = await db.all<any>(
        `SELECT t.*, l.nomor_lhp, l.tahun_pengawasan, l.objek_pengawasan, l.kabupaten_kota, l.jenjang_pendidikan,
          (SELECT COUNT(*) FROM rekomendasi r WHERE r.temuan_id = t.id AND r.is_archived = 0) as jumlah_rekomendasi
        FROM temuan t
        JOIN lhp l ON t.lhp_id = l.id
        WHERE ${where.join(' AND ')}
        ORDER BY l.tahun_pengawasan DESC, t.id DESC`,
        ...params
      );

      const parsed = rows
        .map((r) => ({ ...r, kategori_temuan: parseKategori(r.kategori_temuan) }))
        .filter((r) => (!kategori ? true : r.kategori_temuan.includes(String(kategori))));

      res.json({ data: parsed });
    })
  );

  router.post(
    '/temuan',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const lhpId = Number(b.lhp_id);
      const nomorTemuan = String(b.nomor_temuan ?? '').trim();
      const uraianTemuan = String(b.uraian_temuan ?? '').trim();
      const kategoriList = Array.isArray(b.kategori_temuan) ? b.kategori_temuan.map(String) : [];

      if (!lhpId || !nomorTemuan || !uraianTemuan || kategoriList.length === 0) {
        res.status(400).json({ error: 'LHP, nomor temuan, uraian temuan, dan minimal 1 kategori wajib diisi.' });
        return;
      }

      const lhpExists = await db.get('SELECT id FROM lhp WHERE id = ?', lhpId);
      if (!lhpExists) {
        res.status(404).json({ error: 'Data LHP induk tidak ditemukan.' });
        return;
      }

      const nilaiTemuan = Number(b.nilai_temuan ?? 0);
      if (!Number.isFinite(nilaiTemuan) || nilaiTemuan < 0) {
        res.status(400).json({ error: 'Nilai temuan harus berupa angka valid (>= 0).' });
        return;
      }

      const dup = await db.get(
        'SELECT id FROM temuan WHERE lhp_id = ? AND LOWER(TRIM(nomor_temuan)) = LOWER(?)',
        lhpId,
        nomorTemuan
      );
      if (dup) {
        res.status(409).json({ error: `Duplikasi dicegah: Nomor temuan "${nomorTemuan}" sudah ada pada LHP ini.` });
        return;
      }

      try {
        const info = await db.run(
          `INSERT INTO temuan (lhp_id, nomor_temuan, uraian_temuan, kategori_temuan, sebab, akibat, nilai_temuan, keterangan_tambahan)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          lhpId,
          nomorTemuan,
          uraianTemuan,
          JSON.stringify(kategoriList),
          String(b.sebab ?? '').trim(),
          String(b.akibat ?? '').trim(),
          nilaiTemuan,
          String(b.keterangan_tambahan ?? '').trim()
        );

        await logAudit(req.user!, 'CREATE', 'temuan', info.lastInsertRowid, `Menambahkan Temuan ${nomorTemuan}`);
        await notifyChange(res, 'temuan', 'create', info.lastInsertRowid, req.user!.nama_lengkap);
        res.status(201).json({ id: info.lastInsertRowid });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menyimpan data temuan.');
      }
    })
  );

  router.put(
    '/temuan/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM temuan WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Temuan tidak ditemukan.' });
        return;
      }

      const b = req.body ?? {};
      const nomorTemuan = String(b.nomor_temuan ?? existing.nomor_temuan).trim();
      const uraianTemuan = String(b.uraian_temuan ?? existing.uraian_temuan).trim();
      if (!nomorTemuan || !uraianTemuan) {
        res.status(400).json({ error: 'Nomor temuan dan uraian temuan wajib diisi.' });
        return;
      }

      const dup = await db.get(
        'SELECT id FROM temuan WHERE lhp_id = ? AND LOWER(TRIM(nomor_temuan)) = LOWER(?) AND id != ?',
        existing.lhp_id,
        nomorTemuan,
        id
      );
      if (dup) {
        res.status(409).json({ error: `Nomor temuan "${nomorTemuan}" sudah ada pada LHP ini.` });
        return;
      }

      const kategoriList = Array.isArray(b.kategori_temuan)
        ? b.kategori_temuan.map(String)
        : parseKategori(existing.kategori_temuan);
      if (kategoriList.length === 0) {
        res.status(400).json({ error: 'Minimal 1 kategori temuan wajib dipilih.' });
        return;
      }

      const nilaiTemuan = Number(b.nilai_temuan ?? existing.nilai_temuan);
      if (!Number.isFinite(nilaiTemuan) || nilaiTemuan < 0) {
        res.status(400).json({ error: 'Nilai temuan harus berupa angka valid (>= 0).' });
        return;
      }

      try {
        await db.run(
          `UPDATE temuan SET
            nomor_temuan = ?, uraian_temuan = ?, kategori_temuan = ?, sebab = ?,
            akibat = ?, nilai_temuan = ?, keterangan_tambahan = ?, updated_at = datetime('now')
           WHERE id = ?`,
          nomorTemuan,
          uraianTemuan,
          JSON.stringify(kategoriList),
          String(b.sebab ?? existing.sebab).trim(),
          String(b.akibat ?? existing.akibat).trim(),
          nilaiTemuan,
          String(b.keterangan_tambahan ?? existing.keterangan_tambahan).trim(),
          id
        );

        await logAudit(req.user!, 'UPDATE', 'temuan', id, `Memperbarui Temuan ${nomorTemuan}`);
        await notifyChange(res, 'temuan', 'update', id, req.user!.nama_lengkap);
        res.json({ ok: true });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal memperbarui data temuan.');
      }
    })
  );

  router.delete(
    '/temuan/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM temuan WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Temuan tidak ditemukan.' });
        return;
      }
      await db.run('DELETE FROM temuan WHERE id = ?', id);
      await logAudit(req.user!, 'DELETE', 'temuan', id, `Menghapus Temuan ${existing.nomor_temuan}`);
      await notifyChange(res, 'temuan', 'delete', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.get(
    '/rekomendasi',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { search = '', status_judgement = '', lhp_id = '', kabupaten_kota = '', tahun = '' } = req.query;
      const where: string[] = ['l.is_archived = 0', 't.is_archived = 0', 'r.is_archived = 0'];
      const params: any[] = [];

      if (status_judgement) {
        where.push('r.status_judgement = ?');
        params.push(String(status_judgement));
      }
      if (lhp_id) {
        where.push('l.id = ?');
        params.push(Number(lhp_id));
      }
      if (kabupaten_kota) {
        where.push('l.kabupaten_kota = ?');
        params.push(String(kabupaten_kota));
      }
      if (tahun) {
        where.push('l.tahun_pengawasan = ?');
        params.push(Number(tahun));
      }
      if (search && String(search).trim()) {
        const q = `%${String(search).trim().toLowerCase()}%`;
        where.push(
          '(LOWER(r.nomor_rekomendasi) LIKE ? OR LOWER(r.uraian_rekomendasi) LIKE ? OR LOWER(r.pihak_bertanggung_jawab) LIKE ? OR LOWER(l.nomor_lhp) LIKE ? OR LOWER(l.objek_pengawasan) LIKE ? OR LOWER(t.nomor_temuan) LIKE ?)'
        );
        params.push(q, q, q, q, q, q);
      }

      const [rows, tgrRows, setoranByTgr, tlRows] = await Promise.all([
        db.all<any>(
          `SELECT r.*,
            t.lhp_id, t.nomor_temuan, t.uraian_temuan, t.kategori_temuan, t.nilai_temuan,
            l.nomor_lhp, l.judul_lhp, l.tanggal_lhp, l.tahun_pengawasan, l.objek_pengawasan, l.jenjang_pendidikan, l.kabupaten_kota,
            (SELECT COUNT(*) FROM tindak_lanjut tl WHERE tl.rekomendasi_id = r.id) as jumlah_tindak_lanjut,
            (SELECT tl.tanggal_tindak_lanjut FROM tindak_lanjut tl WHERE tl.rekomendasi_id = r.id ORDER BY tl.versi_dokumen DESC, tl.id DESC LIMIT 1) as latest_tl_tanggal,
            (SELECT tl.status_validasi_dokumen FROM tindak_lanjut tl WHERE tl.rekomendasi_id = r.id ORDER BY tl.versi_dokumen DESC, tl.id DESC LIMIT 1) as latest_tl_status
          FROM rekomendasi r
          JOIN temuan t ON r.temuan_id = t.id
          JOIN lhp l ON t.lhp_id = l.id
          WHERE ${where.join(' AND ')}
          ORDER BY l.tahun_pengawasan DESC, r.id DESC`,
          ...params
        ),
        db.all<any>('SELECT * FROM tgr_bosp'),
        loadSetoranByTgrMap(),
        db.all<any>(
          `SELECT tl.*,
            (SELECT COUNT(*) FROM telaah_verifikasi tv WHERE tv.tindak_lanjut_id = tl.id) as jumlah_telaah
           FROM tindak_lanjut tl
           ORDER BY tl.versi_dokumen DESC, tl.id DESC`
        ),
      ]);

      const tgrByRek = new Map<number, any>();
      for (const tg of tgrRows) {
        if (tg.rekomendasi_id) {
          tgrByRek.set(tg.rekomendasi_id, {
            ...tg,
            ...(await computeTgrSummary(tg, setoranByTgr.get(tg.id) ?? [])),
          });
        }
      }

      const latestTlByRek = new Map<number, any>();
      for (const tl of tlRows) {
        if (!latestTlByRek.has(tl.rekomendasi_id)) {
          latestTlByRek.set(tl.rekomendasi_id, tl);
        }
      }

      const enriched = rows.map((r) => {
        const tgr = tgrByRek.get(r.id);
        const latestTl = latestTlByRek.get(r.id) ?? null;
        return {
          ...r,
          kategori_temuan: parseKategori(r.kategori_temuan),
          latest_tl: latestTl,
          has_tgr: Boolean(tgr),
          tgr_nilai_harus_dikembalikan: tgr ? tgr.nilai_harus_dikembalikan : 0,
          tgr_total_terverifikasi: tgr ? tgr.total_setoran_terverifikasi : 0,
          tgr_sisa: tgr ? tgr.sisa_kerugian : 0,
          tgr_status: tgr ? tgr.status_pengembalian : null,
        };
      });

      res.json({ data: enriched });
    })
  );

  router.get(
    '/rekomendasi/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID Rekomendasi tidak valid.' });
        return;
      }
      const rek = await db.get<any>(
        `SELECT r.*, t.lhp_id, t.nomor_temuan, t.uraian_temuan, t.kategori_temuan, t.sebab, t.akibat, t.nilai_temuan,
          l.nomor_lhp, l.judul_lhp, l.tanggal_lhp, l.tahun_pengawasan, l.objek_pengawasan, l.jenjang_pendidikan, l.kabupaten_kota, l.link_dokumen_lhp
        FROM rekomendasi r
        JOIN temuan t ON r.temuan_id = t.id
        JOIN lhp l ON t.lhp_id = l.id
        WHERE r.id = ?`,
        id
      );

      if (!rek) {
        res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
        return;
      }

      const [tindakLanjut, judgementHistory, tgrRow] = await Promise.all([
        db.all<any>(
          'SELECT * FROM tindak_lanjut WHERE rekomendasi_id = ? ORDER BY versi_dokumen DESC, id DESC',
          id
        ),
        db.all<any>('SELECT * FROM judgement WHERE rekomendasi_id = ? ORDER BY id DESC', id),
        db.get<any>('SELECT * FROM tgr_bosp WHERE rekomendasi_id = ?', id),
      ]);

      const tlIds = tindakLanjut.map((tl) => tl.id);
      const telaahByTl = new Map<number, any[]>();
      if (tlIds.length > 0) {
        const ph = tlIds.map(() => '?').join(',');
        const allTelaah = await db.all<any>(
          `SELECT * FROM telaah_verifikasi WHERE tindak_lanjut_id IN (${ph}) ORDER BY id DESC`,
          ...tlIds
        );
        for (const tv of allTelaah) {
          const list = telaahByTl.get(tv.tindak_lanjut_id);
          if (list) list.push(tv);
          else telaahByTl.set(tv.tindak_lanjut_id, [tv]);
        }
      }

      const tlWithTelaah = tindakLanjut.map((tl) => ({
        ...tl,
        telaah: telaahByTl.get(tl.id) ?? [],
      }));

      res.json({
        rekomendasi: { ...rek, kategori_temuan: parseKategori(rek.kategori_temuan) },
        tindak_lanjut: tlWithTelaah,
        judgement_history: judgementHistory,
        tgr: tgrRow ? { ...tgrRow, ...(await computeTgrSummary(tgrRow)) } : null,
      });
    })
  );

  router.post(
    '/rekomendasi',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const temuanId = Number(b.temuan_id);
      const nomorRekomendasi = String(b.nomor_rekomendasi ?? '').trim();
      const uraianRekomendasi = String(b.uraian_rekomendasi ?? '').trim();
      const pihakBertanggungJawab = String(b.pihak_bertanggung_jawab ?? '').trim();
      const targetPenyelesaian = String(b.target_penyelesaian ?? '').trim();
      const klasifikasiTindakLanjut = String(b.klasifikasi_tindak_lanjut ?? 'Administratif').trim();

      if (!temuanId || !nomorRekomendasi || !uraianRekomendasi || !pihakBertanggungJawab || !targetPenyelesaian) {
        res.status(400).json({
          error:
            'Temuan, nomor rekomendasi, uraian, pihak bertanggung jawab, dan target penyelesaian wajib diisi.',
        });
        return;
      }

      const temuanExists = await db.get('SELECT id FROM temuan WHERE id = ?', temuanId);
      if (!temuanExists) {
        res.status(404).json({ error: 'Data temuan induk tidak ditemukan.' });
        return;
      }

      const dup = await db.get(
        'SELECT id FROM rekomendasi WHERE temuan_id = ? AND LOWER(TRIM(nomor_rekomendasi)) = LOWER(?)',
        temuanId,
        nomorRekomendasi
      );
      if (dup) {
        res.status(409).json({
          error: `Duplikasi dicegah: Nomor rekomendasi "${nomorRekomendasi}" sudah terdaftar pada temuan ini.`,
        });
        return;
      }

      try {
        const { rekId, createdTgr } = await db.transaction(async (tx) => {
          const info = await tx.run(
            `INSERT INTO rekomendasi (temuan_id, nomor_rekomendasi, uraian_rekomendasi, pihak_bertanggung_jawab, target_penyelesaian, klasifikasi_tindak_lanjut, status_judgement)
             VALUES (?, ?, ?, ?, ?, ?, 'Belum ditindaklanjuti')`,
            temuanId,
            nomorRekomendasi,
            uraianRekomendasi,
            pihakBertanggungJawab,
            targetPenyelesaian,
            klasifikasiTindakLanjut
          );

          const nextRekId = info.lastInsertRowid;
          const nilaiKerugian = Number(b.nilai_kerugian ?? 0);
          const nilaiHarus = Number(b.nilai_harus_dikembalikan ?? nilaiKerugian);
          let didCreateTgr = false;
          if (b.create_tgr && Number.isFinite(nilaiKerugian) && nilaiKerugian > 0) {
            await tx.run(
              `INSERT INTO tgr_bosp (rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan, catatan_verifikasi)
               VALUES (?, ?, ?, ?)`,
              nextRekId,
              nilaiKerugian,
              Number.isFinite(nilaiHarus) && nilaiHarus > 0 ? nilaiHarus : nilaiKerugian,
              'Dibuat otomatis saat pencatatan rekomendasi TGR BOSP.'
            );
            didCreateTgr = true;
          }
          return { rekId: nextRekId, createdTgr: didCreateTgr };
        });

        await logAudit(req.user!, 'CREATE', 'rekomendasi', rekId, `Menambahkan Rekomendasi ${nomorRekomendasi}`);
        if (createdTgr) {
          await emitDataChange('tgr_bosp', 'create', rekId, req.user!.nama_lengkap);
        }
        await notifyChange(res, 'rekomendasi', 'create', rekId, req.user!.nama_lengkap);
        res.status(201).json({ id: rekId });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menyimpan rekomendasi.');
      }
    })
  );

  router.post(
    '/temuan-rekomendasi',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const lhpId = Number(b.lhp_id);
      const mode = b.mode === 'existing_temuan' ? 'existing_temuan' : 'new_temuan';
      const rekInputs = Array.isArray(b.rekomendasi_list) ? b.rekomendasi_list : [];

      if (!lhpId) {
        res.status(400).json({ error: 'LHP induk wajib dipilih.' });
        return;
      }

      const lhpRow = await db.get<any>('SELECT id, nomor_lhp FROM lhp WHERE id = ? AND is_archived = 0', lhpId);
      if (!lhpRow) {
        res.status(404).json({ error: 'Data LHP tidak ditemukan.' });
        return;
      }

      if (rekInputs.length === 0) {
        res.status(400).json({ error: 'Minimal satu data rekomendasi wajib diisi.' });
        return;
      }

      let existingTemuanId: number | null = null;
      let newTemuanData: {
        nomor_temuan: string;
        uraian_temuan: string;
        kategori_temuan: string[];
        nilai_temuan: number;
        keterangan_tambahan: string;
      } | null = null;

      if (mode === 'existing_temuan') {
        existingTemuanId = Number(b.existing_temuan_id);
        const foundTemuan = await db.get<any>(
          'SELECT id FROM temuan WHERE id = ? AND lhp_id = ? AND is_archived = 0',
          existingTemuanId,
          lhpId
        );
        if (!foundTemuan) {
          res.status(400).json({ error: 'Temuan terpilih tidak ditemukan pada LHP ini.' });
          return;
        }
      } else {
        const t = b.temuan ?? {};
        const nomorTemuan = String(t.nomor_temuan ?? '').trim();
        const uraianTemuan = String(t.uraian_temuan ?? '').trim();
        const kategoriList = Array.isArray(t.kategori_temuan) ? t.kategori_temuan.map(String) : [];

        if (!nomorTemuan || !uraianTemuan || kategoriList.length === 0) {
          res.status(400).json({
            error: 'Nomor temuan, uraian temuan, dan minimal 1 klasifikasi temuan wajib diisi.',
          });
          return;
        }

        const dupTemuan = await db.get(
          'SELECT id FROM temuan WHERE lhp_id = ? AND LOWER(nomor_temuan) = LOWER(?)',
          lhpId,
          nomorTemuan
        );
        if (dupTemuan) {
          res.status(409).json({
            error: `Duplikasi dicegah: Nomor temuan "${nomorTemuan}" sudah ada pada LHP ini.`,
          });
          return;
        }

        newTemuanData = {
          nomor_temuan: nomorTemuan,
          uraian_temuan: uraianTemuan,
          kategori_temuan: kategoriList,
          nilai_temuan: Number(t.nilai_temuan ?? 0) || 0,
          keterangan_tambahan: String(t.keterangan_tambahan ?? '').trim(),
        };
      }

      const normalizedReks: Array<{
        nomor_rekomendasi: string;
        uraian_rekomendasi: string;
        pihak_bertanggung_jawab: string;
        target_penyelesaian: string;
        klasifikasi_tindak_lanjut: string;
        create_tgr: boolean;
        nilai_kerugian: number;
        nilai_harus_dikembalikan: number;
      }> = [];
      const seenNomor = new Set<string>();

      for (let i = 0; i < rekInputs.length; i++) {
        const r = rekInputs[i] ?? {};
        const nomorRek = String(r.nomor_rekomendasi ?? '').trim();
        const uraianRek = String(r.uraian_rekomendasi ?? '').trim();
        const pj = String(r.pihak_bertanggung_jawab ?? '').trim();
        const target = String(r.target_penyelesaian ?? '').trim();
        const klasifikasi = String(r.klasifikasi_tindak_lanjut ?? 'Administratif').trim();

        if (!nomorRek || !uraianRek || !pj || !target) {
          res.status(400).json({
            error: `Baris rekomendasi #${i + 1}: nomor, uraian, penanggung jawab, dan target penyelesaian wajib diisi.`,
          });
          return;
        }

        const key = nomorRek.toLowerCase();
        if (seenNomor.has(key)) {
          res.status(400).json({ error: `Nomor rekomendasi "${nomorRek}" duplikat dalam form yang sama.` });
          return;
        }
        seenNomor.add(key);

        if (existingTemuanId) {
          const dupRek = await db.get(
            'SELECT id FROM rekomendasi WHERE temuan_id = ? AND LOWER(nomor_rekomendasi) = LOWER(?)',
            existingTemuanId,
            nomorRek
          );
          if (dupRek) {
            res.status(409).json({
              error: `Duplikasi dicegah: Nomor rekomendasi "${nomorRek}" sudah terdaftar pada temuan ini.`,
            });
            return;
          }
        }

        normalizedReks.push({
          nomor_rekomendasi: nomorRek,
          uraian_rekomendasi: uraianRek,
          pihak_bertanggung_jawab: pj,
          target_penyelesaian: target,
          klasifikasi_tindak_lanjut: klasifikasi,
          create_tgr: Boolean(r.create_tgr),
          nilai_kerugian: Number(r.nilai_kerugian ?? 0) || 0,
          nilai_harus_dikembalikan: Number(r.nilai_harus_dikembalikan ?? r.nilai_kerugian ?? 0) || 0,
        });
      }

      try {
        const result = await db.transaction(async (tx) => {
          let temuanId = existingTemuanId;
          if (!temuanId && newTemuanData) {
            const temInfo = await tx.run(
              `INSERT INTO temuan (lhp_id, nomor_temuan, uraian_temuan, kategori_temuan, sebab, akibat, nilai_temuan, keterangan_tambahan)
               VALUES (?, ?, ?, ?, '', '', ?, ?)`,
              lhpId,
              newTemuanData.nomor_temuan,
              newTemuanData.uraian_temuan,
              JSON.stringify(newTemuanData.kategori_temuan),
              newTemuanData.nilai_temuan,
              newTemuanData.keterangan_tambahan
            );
            temuanId = temInfo.lastInsertRowid;
          }

          const insertedRekIds: number[] = [];
          const insertRekSql = `INSERT INTO rekomendasi (temuan_id, nomor_rekomendasi, uraian_rekomendasi, pihak_bertanggung_jawab, target_penyelesaian, klasifikasi_tindak_lanjut, status_judgement)
           VALUES (?, ?, ?, ?, ?, ?, 'Belum ditindaklanjuti')`;
          const insertTgrSql = `INSERT INTO tgr_bosp (rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan, catatan_verifikasi)
           VALUES (?, ?, ?, ?)`;

          let createdTgrCount = 0;
          for (const r of normalizedReks) {
            const rekInfo = await tx.run(
              insertRekSql,
              temuanId,
              r.nomor_rekomendasi,
              r.uraian_rekomendasi,
              r.pihak_bertanggung_jawab,
              r.target_penyelesaian,
              r.klasifikasi_tindak_lanjut
            );
            const rekId = rekInfo.lastInsertRowid;
            insertedRekIds.push(rekId);

            if (r.create_tgr && r.nilai_kerugian > 0) {
              await tx.run(
                insertTgrSql,
                rekId,
                r.nilai_kerugian,
                r.nilai_harus_dikembalikan > 0 ? r.nilai_harus_dikembalikan : r.nilai_kerugian,
                'Dibuat otomatis saat pencatatan terpadu temuan & rekomendasi TGR BOSP.'
              );
              createdTgrCount++;
            }
          }

          return { temuanId: temuanId as number, insertedRekIds, createdTgrCount };
        });

        await logAudit(
          req.user!,
          'CREATE',
          'temuan_rekomendasi',
          result.temuanId,
          `Input terpadu LHP ${lhpRow.nomor_lhp}: ${
            mode === 'new_temuan' ? 'Temuan baru + ' : 'Tambahan '
          } ${result.insertedRekIds.length} Rekomendasi`
        );
        if (result.createdTgrCount > 0) {
          await emitDataChange('tgr_bosp', 'create', result.temuanId, req.user!.nama_lengkap);
        }
        await notifyChange(res, 'temuan_rekomendasi', 'create', result.temuanId, req.user!.nama_lengkap);
        res.status(201).json({ temuan_id: result.temuanId, rekomendasi_ids: result.insertedRekIds });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menyimpan data terpadu temuan dan rekomendasi.');
      }
    })
  );

  router.put(
    '/rekomendasi/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM rekomendasi WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
        return;
      }
      const b = req.body ?? {};
      const nomorRekomendasi = String(b.nomor_rekomendasi ?? existing.nomor_rekomendasi).trim();
      const dup = await db.get(
        'SELECT id FROM rekomendasi WHERE temuan_id = ? AND LOWER(nomor_rekomendasi) = LOWER(?) AND id != ?',
        existing.temuan_id,
        nomorRekomendasi,
        id
      );
      if (dup) {
        res.status(409).json({
          error: `Nomor rekomendasi "${nomorRekomendasi}" sudah ada pada temuan ini.`,
        });
        return;
      }

      await db.run(
        `UPDATE rekomendasi SET
          nomor_rekomendasi = ?, uraian_rekomendasi = ?, pihak_bertanggung_jawab = ?,
          target_penyelesaian = ?, klasifikasi_tindak_lanjut = ?, updated_at = datetime('now')
         WHERE id = ?`,
        nomorRekomendasi,
        String(b.uraian_rekomendasi ?? existing.uraian_rekomendasi).trim(),
        String(b.pihak_bertanggung_jawab ?? existing.pihak_bertanggung_jawab).trim(),
        String(b.target_penyelesaian ?? existing.target_penyelesaian).trim(),
        String(b.klasifikasi_tindak_lanjut ?? existing.klasifikasi_tindak_lanjut).trim(),
        id
      );

      await logAudit(req.user!, 'UPDATE', 'rekomendasi', id, `Memperbarui Rekomendasi ${nomorRekomendasi}`);
      await notifyChange(res, 'rekomendasi', 'update', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.delete(
    '/rekomendasi/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM rekomendasi WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
        return;
      }
      await db.run('DELETE FROM rekomendasi WHERE id = ?', id);
      await logAudit(req.user!, 'DELETE', 'rekomendasi', id, `Menghapus Rekomendasi ${existing.nomor_rekomendasi}`);
      await notifyChange(res, 'rekomendasi', 'delete', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  // ---------------------------------------------------------------------------
  // TINDAK LANJUT SEKOLAH & LINK EVIDENCE
  // ---------------------------------------------------------------------------
  router.get(
    '/tindak-lanjut',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { rekomendasi_id = '', status_validasi = '', search = '' } = req.query;
      const where: string[] = ['l.is_archived = 0', 't.is_archived = 0', 'r.is_archived = 0'];
      const params: any[] = [];

      if (rekomendasi_id) {
        where.push('tl.rekomendasi_id = ?');
        params.push(Number(rekomendasi_id));
      }
      if (status_validasi) {
        where.push('tl.status_validasi_dokumen = ?');
        params.push(String(status_validasi));
      }
      if (search && String(search).trim()) {
        const q = `%${String(search).trim().toLowerCase()}%`;
        where.push(
          '(LOWER(tl.nama_sekolah) LIKE ? OR LOWER(tl.nama_dokumen) LIKE ? OR LOWER(r.nomor_rekomendasi) LIKE ? OR LOWER(r.uraian_rekomendasi) LIKE ? OR LOWER(l.nomor_lhp) LIKE ? OR LOWER(l.judul_lhp) LIKE ? OR LOWER(t.nomor_temuan) LIKE ? OR LOWER(t.uraian_temuan) LIKE ?)'
        );
        params.push(q, q, q, q, q, q, q, q);
      }

      const rows = await db.all<any>(
        `SELECT tl.*,
          r.nomor_rekomendasi, r.uraian_rekomendasi, r.klasifikasi_tindak_lanjut, r.target_penyelesaian, r.pihak_bertanggung_jawab, r.status_judgement,
          t.nomor_temuan, t.uraian_temuan, t.nilai_temuan,
          l.nomor_lhp, l.judul_lhp, l.tanggal_lhp, l.objek_pengawasan, l.tahun_pengawasan, l.kabupaten_kota, l.jenjang_pendidikan,
          (SELECT COUNT(*) FROM telaah_verifikasi tv WHERE tv.tindak_lanjut_id = tl.id) as jumlah_telaah
        FROM tindak_lanjut tl
        JOIN rekomendasi r ON tl.rekomendasi_id = r.id
        JOIN temuan t ON r.temuan_id = t.id
        JOIN lhp l ON t.lhp_id = l.id
        WHERE ${where.join(' AND ')}
        ORDER BY tl.tanggal_tindak_lanjut DESC, tl.id DESC`,
        ...params
      );

      res.json({ data: rows });
    })
  );

  router.post(
    '/tindak-lanjut',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const b = req.body ?? {};
        const rekomendasiId = Number(b.rekomendasi_id);
        const rekRow = await db.get<{ id: number; status_judgement: string; objek_pengawasan: string }>(
          `SELECT r.id, r.status_judgement, l.objek_pengawasan
           FROM rekomendasi r
           JOIN temuan t ON r.temuan_id = t.id
           JOIN lhp l ON t.lhp_id = l.id
           WHERE r.id = ?`,
          rekomendasiId
        );

        if (!rekRow) {
          res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
          return;
        }

        if (String(rekRow.status_judgement || '').trim().toLowerCase() === 'sesuai dengan rekomendasi') {
          res.status(400).json({
            error:
              'Rekomendasi sudah berstatus Sesuai dengan rekomendasi sehingga tidak dapat menerima usulan tindak lanjut baru.',
          });
          return;
        }

        const linkEvidence = sanitizeHttpUrl(b.link_evidence);
        if (!linkEvidence) {
          res.status(400).json({ error: 'Link dokumen evidence wajib diisi dengan URL yang valid.' });
          return;
        }

        const uraianTindakan = String(b.uraian_tindakan ?? '').trim();
        const pihakMenyampaikan = String(b.pihak_menyampaikan ?? '').trim();
        const namaDokumen = String(b.nama_dokumen ?? '').trim();
        const tanggalTl = String(b.tanggal_tindak_lanjut ?? '').trim();

        if (!uraianTindakan || !pihakMenyampaikan || !namaDokumen || !tanggalTl) {
          res.status(400).json({
            error: 'Tanggal, uraian tindakan, pihak penyampai, dan nama dokumen wajib diisi.',
          });
          return;
        }

        const { id: createdId, nextVersi } = await db.transaction(async (tx) => {
          const prevRow = await tx.get<{ id: number; versi_dokumen: number }>(
            'SELECT id, versi_dokumen FROM tindak_lanjut WHERE rekomendasi_id = ? ORDER BY versi_dokumen DESC, id DESC LIMIT 1',
            rekomendasiId
          );

          const nextV = prevRow ? prevRow.versi_dokumen + 1 : 1;
          const riwayatId = b.riwayat_sebelumnya_id ? Number(b.riwayat_sebelumnya_id) : prevRow?.id ?? null;

          // IMPORTANT RULE: Uploading evidence NEVER automatically marks judgement as 'Sesuai dengan rekomendasi'
          const info = await tx.run(
            `INSERT INTO tindak_lanjut (
              rekomendasi_id, nama_sekolah, tanggal_tindak_lanjut, uraian_tindakan,
              pihak_menyampaikan, link_evidence, nama_dokumen, jenis_dokumen,
              tanggal_dokumen, keterangan_dokumen, status_validasi_dokumen,
              versi_dokumen, riwayat_sebelumnya_id, keterangan, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Menunggu Telaah', ?, ?, ?, ?)`,
            rekomendasiId,
            String(b.nama_sekolah || rekRow.objek_pengawasan).trim(),
            tanggalTl,
            uraianTindakan,
            pihakMenyampaikan,
            linkEvidence,
            namaDokumen,
            String(b.jenis_dokumen ?? 'PDF / Google Drive').trim(),
            String(b.tanggal_dokumen || tanggalTl).trim(),
            String(b.keterangan_dokumen ?? '').trim(),
            nextV,
            riwayatId,
            String(b.keterangan ?? '').trim(),
            req.user!.id
          );
          return { id: info.lastInsertRowid, nextVersi: nextV };
        });

        await logAudit(
          req.user!,
          'CREATE',
          'tindak_lanjut',
          createdId,
          `Mencatat tindak lanjut versi v${nextVersi} untuk rekomendasi #${rekomendasiId} (Menunggu Telaah Tim Pemeriksa)`
        );
        await notifyChange(res, 'tindak_lanjut', 'create', createdId, req.user!.nama_lengkap);

        res.status(201).json({ id: createdId, versi_dokumen: nextVersi });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal mencatat tindak lanjut.');
      }
    })
  );

  router.put(
    '/tindak-lanjut/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const id = Number(req.params.id);
        const existing = await db.get<any>(
          `SELECT tl.*, r.status_judgement
           FROM tindak_lanjut tl
           JOIN rekomendasi r ON tl.rekomendasi_id = r.id
           WHERE tl.id = ?`,
          id
        );

        if (!existing) {
          res.status(404).json({ error: 'Data tindak lanjut tidak ditemukan.' });
          return;
        }

        if (String(existing.status_judgement || '').trim().toLowerCase() === 'sesuai dengan rekomendasi') {
          res.status(400).json({
            error:
              'Rekomendasi sudah berstatus Sesuai dengan rekomendasi sehingga data tindak lanjut tidak dapat diubah.',
          });
          return;
        }

        const b = req.body ?? {};
        const linkEvidence = sanitizeHttpUrl(b.link_evidence ?? existing.link_evidence);
        if (!linkEvidence) {
          res.status(400).json({ error: 'Link dokumen evidence wajib diisi dengan URL yang valid.' });
          return;
        }

        const uraianTindakan = String(b.uraian_tindakan ?? existing.uraian_tindakan).trim();
        const pihakMenyampaikan = String(b.pihak_menyampaikan ?? existing.pihak_menyampaikan).trim();
        const namaDokumen = String(b.nama_dokumen ?? existing.nama_dokumen).trim();
        const tanggalTl = String(b.tanggal_tindak_lanjut ?? existing.tanggal_tindak_lanjut).trim();
        const namaSekolah = String(b.nama_sekolah ?? existing.nama_sekolah).trim();

        if (!namaSekolah || !uraianTindakan || !pihakMenyampaikan || !namaDokumen || !tanggalTl) {
          res.status(400).json({
            error: 'Nama sekolah, tanggal, uraian tindakan, pihak penyampai, dan nama dokumen wajib diisi.',
          });
          return;
        }

        await db.run(
          `UPDATE tindak_lanjut SET
            nama_sekolah = ?, tanggal_tindak_lanjut = ?, uraian_tindakan = ?,
            pihak_menyampaikan = ?, link_evidence = ?, nama_dokumen = ?, jenis_dokumen = ?,
            tanggal_dokumen = ?, keterangan_dokumen = ?, keterangan = ?
           WHERE id = ?`,
          namaSekolah,
          tanggalTl,
          uraianTindakan,
          pihakMenyampaikan,
          linkEvidence,
          namaDokumen,
          String(b.jenis_dokumen ?? existing.jenis_dokumen).trim(),
          String(b.tanggal_dokumen ?? existing.tanggal_dokumen).trim(),
          String(b.keterangan_dokumen ?? existing.keterangan_dokumen ?? '').trim(),
          String(b.keterangan ?? existing.keterangan ?? '').trim(),
          id
        );

        await logAudit(
          req.user!,
          'UPDATE',
          'tindak_lanjut',
          id,
          `Memperbarui tindak lanjut versi v${existing.versi_dokumen} untuk rekomendasi #${existing.rekomendasi_id}`
        );
        await notifyChange(res, 'tindak_lanjut', 'update', id, req.user!.nama_lengkap);

        res.json({ ok: true });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal memperbarui data tindak lanjut.');
      }
    })
  );

  // ---------------------------------------------------------------------------
  // TELAAH, VERIFIKASI & JUDGEMENT TIM PEMERIKSA
  // ---------------------------------------------------------------------------
  router.get(
    '/telaah',
    requireAuth,
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const rows = await db.all<any>(
        `SELECT tv.*,
          tl.rekomendasi_id, tl.nama_sekolah, tl.nama_dokumen, tl.link_evidence, tl.status_validasi_dokumen, tl.versi_dokumen,
          r.nomor_rekomendasi, r.status_judgement,
          l.nomor_lhp
        FROM telaah_verifikasi tv
        JOIN tindak_lanjut tl ON tv.tindak_lanjut_id = tl.id
        JOIN rekomendasi r ON tl.rekomendasi_id = r.id
        JOIN temuan t ON r.temuan_id = t.id
        JOIN lhp l ON t.lhp_id = l.id
        WHERE l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0
        ORDER BY tv.tanggal_verifikasi DESC, tv.id DESC`
      );
      res.json({ data: rows });
    })
  );

  router.post(
    '/telaah',
    requireAuth,
    requireRole('Administrator', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const b = req.body ?? {};
        const tindakLanjutId = Number(b.tindak_lanjut_id);
        const tl = await db.get<any>('SELECT * FROM tindak_lanjut WHERE id = ?', tindakLanjutId);
        if (!tl) {
          res.status(404).json({ error: 'Data tindak lanjut tidak ditemukan.' });
          return;
        }

        const uraianHasilTelaah = String(b.uraian_hasil_telaah ?? '').trim();
        const kesesuaian = String(b.kesesuaian_substansi ?? 'Sebagian Sesuai');
        const kecukupan = String(b.kecukupan_bukti ?? 'Kurang');
        const statusValidasi = String(b.status_validasi_dokumen ?? 'Tervalidasi');
        const linkTerverifikasi = sanitizeHttpUrl(b.link_evidence_terverifikasi || tl.link_evidence);

        if (!VALID_KESESUAIAN.includes(kesesuaian as any)) {
          res.status(400).json({ error: 'Pilihan kesesuaian substansi tidak valid.' });
          return;
        }
        if (!VALID_KECUKUPAN.includes(kecukupan as any)) {
          res.status(400).json({ error: 'Pilihan kecukupan bukti tidak valid.' });
          return;
        }
        if (!VALID_STATUS_VALIDASI.includes(statusValidasi as any)) {
          res.status(400).json({ error: 'Pilihan status validasi dokumen tidak valid.' });
          return;
        }
        if (!uraianHasilTelaah) {
          res.status(400).json({ error: 'Uraian hasil telaah wajib diisi.' });
          return;
        }

        const telaahId = await db.transaction(async (tx) => {
          const info = await tx.run(
            `INSERT INTO telaah_verifikasi (
              tindak_lanjut_id, nama_tim_pemeriksa, tanggal_verifikasi, uraian_hasil_telaah,
              kesesuaian_substansi, kecukupan_bukti, kekurangan_dokumen, catatan_verifikasi,
              link_evidence_terverifikasi, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            tindakLanjutId,
            String(b.nama_tim_pemeriksa || req.user!.nama_lengkap).trim(),
            String(b.tanggal_verifikasi || new Date().toISOString().slice(0, 10)).trim(),
            uraianHasilTelaah,
            kesesuaian,
            kecukupan,
            String(b.kekurangan_dokumen ?? '').trim(),
            String(b.catatan_verifikasi ?? '').trim(),
            linkTerverifikasi,
            req.user!.id
          );

          await tx.run(
            'UPDATE tindak_lanjut SET status_validasi_dokumen = ? WHERE id = ?',
            statusValidasi,
            tindakLanjutId
          );

          return info.lastInsertRowid;
        });

        await logAudit(
          req.user!,
          'VERIFY_EVIDENCE',
          'telaah_verifikasi',
          telaahId,
          `Telaah bukti tindak lanjut #${tindakLanjutId}: ${statusValidasi} (${kesesuaian})`
        );
        await notifyChange(res, 'telaah_verifikasi', 'create', telaahId, req.user!.nama_lengkap);
        res.status(201).json({ id: telaahId });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menyimpan hasil telaah.');
      }
    })
  );

  router.get(
    '/judgement',
    requireAuth,
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const rows = await db.all<any>(
        `SELECT j.*, r.nomor_rekomendasi, r.uraian_rekomendasi,
                l.nomor_lhp, l.objek_pengawasan, l.kabupaten_kota, l.tahun_pengawasan
         FROM judgement j
         JOIN rekomendasi r ON j.rekomendasi_id = r.id
         JOIN temuan t ON r.temuan_id = t.id
         JOIN lhp l ON t.lhp_id = l.id
         WHERE l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0
         ORDER BY j.tanggal_penetapan DESC, j.id DESC`
      );
      res.json({ data: rows });
    })
  );

  router.post(
    '/judgement',
    requireAuth,
    requireRole('Administrator', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const rekomendasiId = Number(b.rekomendasi_id);
      const statusJudgement = String(b.status_judgement ?? '') as JudgementStatus;
      const dasarPertimbangan = String(b.dasar_pertimbangan ?? '').trim();
      const catatanPemeriksa = String(b.catatan_tim_pemeriksa ?? '').trim();

      if (!VALID_JUDGEMENTS.includes(statusJudgement)) {
        res.status(400).json({ error: 'Pilihan status judgement tidak valid.' });
        return;
      }
      if (!dasarPertimbangan) {
        res.status(400).json({ error: 'Dasar pertimbangan penetapan judgement wajib diisi.' });
        return;
      }

      const rek = await db.get<any>('SELECT * FROM rekomendasi WHERE id = ?', rekomendasiId);
      if (!rek) {
        res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
        return;
      }

      let tindakLanjutId: number | null = null;
      if (b.tindak_lanjut_id) {
        const parsedTlId = parsePositiveId(b.tindak_lanjut_id);
        const tlRow = parsedTlId
          ? await db.get<{ id: number; rekomendasi_id: number }>(
              'SELECT id, rekomendasi_id FROM tindak_lanjut WHERE id = ?',
              parsedTlId
            )
          : undefined;
        if (!tlRow || tlRow.rekomendasi_id !== rekomendasiId) {
          res.status(400).json({ error: 'Dokumen tindak lanjut tidak sesuai dengan rekomendasi yang dipilih.' });
          return;
        }
        tindakLanjutId = tlRow.id;
      }

      const perluPersetujuan =
        b.perlu_persetujuan_pimpinan || statusJudgement === 'Tidak dapat ditindaklanjuti' ? 1 : 0;
      const statusPersetujuan = perluPersetujuan ? 'Menunggu Persetujuan' : 'Tidak Diperlukan';

      const judgementId = await db.transaction(async (tx) => {
        const info = await tx.run(
          `INSERT INTO judgement (
            rekomendasi_id, tindak_lanjut_id, status_sebelumnya, status_judgement,
            dasar_pertimbangan, catatan_tim_pemeriksa, tanggal_penetapan, nama_pemeriksa,
            perlu_persetujuan_pimpinan, status_persetujuan, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          rekomendasiId,
          tindakLanjutId,
          rek.status_judgement,
          statusJudgement,
          dasarPertimbangan,
          catatanPemeriksa,
          String(b.tanggal_penetapan || new Date().toISOString().slice(0, 10)).trim(),
          String(b.nama_pemeriksa || req.user!.nama_lengkap).trim(),
          perluPersetujuan,
          statusPersetujuan,
          req.user!.id
        );

        await tx.run(
          "UPDATE rekomendasi SET status_judgement = ?, updated_at = datetime('now') WHERE id = ?",
          statusJudgement,
          rekomendasiId
        );

        return info.lastInsertRowid;
      });

      await logAudit(
        req.user!,
        'SET_JUDGEMENT',
        'judgement',
        judgementId,
        `Penetapan Judgement Rekomendasi ${rek.nomor_rekomendasi}: ${rek.status_judgement} -> ${statusJudgement}`
      );
      await notifyChange(res, 'judgement', 'create', judgementId, req.user!.nama_lengkap);
      res.status(201).json({ id: judgementId });
    })
  );

  router.patch(
    '/judgement/:id/approve',
    requireAuth,
    requireRole('Administrator', 'Pimpinan/Reviewer'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const j = await db.get<any>('SELECT * FROM judgement WHERE id = ?', id);
      if (!j) {
        res.status(404).json({ error: 'Data judgement tidak ditemukan.' });
        return;
      }
      if (!j.perlu_persetujuan_pimpinan || j.status_persetujuan !== 'Menunggu Persetujuan') {
        res.status(409).json({ error: 'Judgement ini tidak dalam status menunggu persetujuan pimpinan.' });
        return;
      }

      const keputusan = req.body?.keputusan === 'Ditolak' ? 'Ditolak' : 'Disetujui';
      const catatanPimpinan = String(req.body?.catatan_pimpinan ?? '').trim();

      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE judgement SET
            status_persetujuan = ?, disetujui_oleh = ?, tanggal_persetujuan = ?, catatan_pimpinan = ?
           WHERE id = ?`,
          keputusan,
          req.user!.nama_lengkap,
          new Date().toISOString().slice(0, 10),
          catatanPimpinan,
          id
        );

        if (keputusan === 'Ditolak') {
          await tx.run(
            "UPDATE rekomendasi SET status_judgement = ?, updated_at = datetime('now') WHERE id = ?",
            j.status_sebelumnya,
            j.rekomendasi_id
          );
        }
      });

      await logAudit(
        req.user!,
        'APPROVE_JUDGEMENT',
        'judgement',
        id,
        `Persetujuan Pimpinan atas Judgement #${id}: ${keputusan}`
      );
      await notifyChange(res, 'judgement', 'approve', id, req.user!.nama_lengkap);
      res.json({ ok: true, status_persetujuan: keputusan });
    })
  );

  // ---------------------------------------------------------------------------
  // MONITORING TGR BOSP
  // ---------------------------------------------------------------------------
  router.get(
    '/tgr',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { status = '', search = '', kabupaten_kota = '' } = req.query;
      const [rows, setoranByTgr] = await Promise.all([
        db.all<any>(
          `SELECT tg.*,
            COALESCE(r.nomor_rekomendasi, '') as nomor_rekomendasi,
            COALESCE(r.uraian_rekomendasi, '') as uraian_rekomendasi,
            COALESCE(r.pihak_bertanggung_jawab, '') as pihak_bertanggung_jawab,
            COALESCE(r.target_penyelesaian, '') as target_penyelesaian,
            COALESCE(r.klasifikasi_tindak_lanjut, '') as klasifikasi_tindak_lanjut,
            COALESCE(r.status_judgement, '') as status_judgement,
            COALESCE(t.nomor_temuan, '') as nomor_temuan,
            COALESCE(NULLIF(TRIM(tg.uraian_temuan), ''), t.uraian_temuan, '') as uraian_temuan,
            COALESCE(t.sebab, '') as sebab,
            COALESCE(t.akibat, '') as akibat,
            COALESCE(t.nilai_temuan, tg.nilai_kerugian, 0) as nilai_temuan,
            COALESCE(NULLIF(TRIM(tg.nomor_lhp), ''), l.nomor_lhp, l_match.nomor_lhp, '') as nomor_lhp,
            COALESCE(l.judul_lhp, l_match.judul_lhp, '') as judul_lhp,
            COALESCE(NULLIF(TRIM(tg.tanggal_lhp), ''), l.tanggal_lhp, l_match.tanggal_lhp, '') as tanggal_lhp,
            COALESCE(NULLIF(tg.tahun, 0), l.tahun_pengawasan, l_match.tahun_pengawasan, 0) as tahun_pengawasan,
            COALESCE(l.jenis_pengawasan, l_match.jenis_pengawasan, '') as jenis_pengawasan,
            COALESCE(l.bidang_pelaksana, l_match.bidang_pelaksana, '') as bidang_pelaksana,
            COALESCE(l.ketua_tim, l_match.ketua_tim, '') as ketua_tim,
            COALESCE(NULLIF(TRIM(tg.nama_sekolah), ''), l.objek_pengawasan, l_match.objek_pengawasan, '') as nama_sekolah,
            COALESCE(NULLIF(TRIM(tg.nama_sekolah), ''), l.objek_pengawasan, l_match.objek_pengawasan, '') as objek_pengawasan,
            COALESCE(l.jenjang_pendidikan, l_match.jenjang_pendidikan, '') as jenjang_pendidikan,
            COALESCE(NULLIF(TRIM(tg.kabupaten_kota), ''), l.kabupaten_kota, l_match.kabupaten_kota, '') as kabupaten_kota,
            COALESCE(l.link_dokumen_lhp, l_match.link_dokumen_lhp, '') as link_dokumen_lhp
          FROM tgr_bosp tg
          LEFT JOIN rekomendasi r ON tg.rekomendasi_id = r.id
          LEFT JOIN temuan t ON r.temuan_id = t.id
          LEFT JOIN lhp l ON t.lhp_id = l.id
          LEFT JOIN lhp l_match ON tg.rekomendasi_id IS NULL AND LOWER(TRIM(tg.nomor_lhp)) = LOWER(TRIM(l_match.nomor_lhp))
          WHERE (l.id IS NULL OR (l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0))
            AND (l_match.id IS NULL OR l_match.is_archived = 0)
          ORDER BY COALESCE(NULLIF(tg.tahun, 0), l.tahun_pengawasan, l_match.tahun_pengawasan, 0) DESC, tg.id DESC`
        ),
        loadSetoranByTgrMap(),
      ]);

      const enriched = rows
        .map((row) => ({
          ...row,
          ...summarizeSetoranRows(
            Number(row.nilai_harus_dikembalikan) || 0,
            setoranByTgr.get(row.id) ?? [],
            String(row.status_tgr_override ?? '')
          ),
        }))
        .filter((item) => {
          if (status && item.status_pengembalian !== status) return false;
          if (kabupaten_kota && item.kabupaten_kota !== kabupaten_kota) return false;
          if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            const hit =
              String(item.nomor_lhp || '').toLowerCase().includes(q) ||
              String(item.objek_pengawasan || '').toLowerCase().includes(q) ||
              String(item.nama_sekolah || '').toLowerCase().includes(q) ||
              String(item.uraian_temuan || '').toLowerCase().includes(q) ||
              String(item.tahun_pengawasan || '').toLowerCase().includes(q) ||
              String(item.nomor_rekomendasi || '').toLowerCase().includes(q) ||
              String(item.pihak_bertanggung_jawab || '').toLowerCase().includes(q) ||
              String(item.uraian_rekomendasi || '').toLowerCase().includes(q);
            if (!hit) return false;
          }
          return true;
        });

      res.json({ data: enriched });
    })
  );

  router.post(
    '/tgr',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const rekomendasiId = b.rekomendasi_id ? Number(b.rekomendasi_id) : null;
      const nilaiHarusDikembalikan = Number(b.nilai_harus_dikembalikan ?? b.nilai_kerugian ?? 0);
      const nilaiKerugian = Number(b.nilai_kerugian ?? nilaiHarusDikembalikan);

      if (rekomendasiId) {
        if (
          !Number.isFinite(nilaiKerugian) ||
          !Number.isFinite(nilaiHarusDikembalikan) ||
          nilaiKerugian <= 0 ||
          nilaiHarusDikembalikan <= 0
        ) {
          res.status(400).json({ error: 'Nilai pengembalian yang valid wajib diisi.' });
          return;
        }
        const rekExists = await db.get('SELECT id FROM rekomendasi WHERE id = ?', rekomendasiId);
        if (!rekExists) {
          res.status(404).json({ error: 'Rekomendasi induk tidak ditemukan.' });
          return;
        }
        const dup = await db.get('SELECT id FROM tgr_bosp WHERE rekomendasi_id = ?', rekomendasiId);
        if (dup) {
          res.status(409).json({ error: 'Data TGR BOSP untuk rekomendasi ini sudah terdaftar.' });
          return;
        }
        const info = await db.run(
          `INSERT INTO tgr_bosp (rekomendasi_id, nilai_kerugian, nilai_harus_dikembalikan, catatan_verifikasi)
           VALUES (?, ?, ?, ?)`,
          rekomendasiId,
          nilaiKerugian,
          nilaiHarusDikembalikan,
          String(b.catatan_verifikasi ?? '').trim()
        );

        await logAudit(
          req.user!,
          'CREATE',
          'tgr_bosp',
          info.lastInsertRowid,
          `Mencatat TGR BOSP untuk rekomendasi #${rekomendasiId}`
        );
        await notifyChange(res, 'tgr_bosp', 'create', info.lastInsertRowid, req.user!.nama_lengkap);
        res.status(201).json({ id: info.lastInsertRowid });
        return;
      }

      let namaSekolah = String(b.nama_sekolah ?? '').trim();
      const uraianTemuan = String(b.uraian_temuan ?? '').trim();
      const nomorLhp = String(b.nomor_lhp ?? '').trim();
      let tanggalLhp = String(b.tanggal_lhp ?? '').trim();
      let tahun = Number(b.tahun ?? 0);
      let kabupatenKota = String(b.kabupaten_kota ?? '').trim();

      const matchedLhp = nomorLhp
        ? await db.get<{
            nomor_lhp: string;
            tanggal_lhp: string;
            tahun_pengawasan: number;
            objek_pengawasan: string;
            kabupaten_kota: string;
          }>(
            'SELECT nomor_lhp, tanggal_lhp, tahun_pengawasan, objek_pengawasan, kabupaten_kota FROM lhp WHERE LOWER(TRIM(nomor_lhp)) = LOWER(TRIM(?)) LIMIT 1',
            nomorLhp
          )
        : undefined;

      if (matchedLhp) {
        if (!namaSekolah) namaSekolah = String(matchedLhp.objek_pengawasan || '').trim();
        if (!tanggalLhp) tanggalLhp = String(matchedLhp.tanggal_lhp || '').trim();
        if (!Number.isFinite(tahun) || tahun <= 0) tahun = Number(matchedLhp.tahun_pengawasan || 0);
        if (!kabupatenKota) kabupatenKota = String(matchedLhp.kabupaten_kota || '').trim();
      }

      if (
        !namaSekolah ||
        !uraianTemuan ||
        !Number.isFinite(tahun) ||
        tahun < 2000 ||
        tahun > 2100 ||
        !nomorLhp ||
        !tanggalLhp
      ) {
        res.status(400).json({
          error: 'Nama sekolah, uraian temuan, tahun valid (2000–2100), nomor LHP, dan tanggal LHP wajib diisi.',
        });
        return;
      }
      if (!Number.isFinite(nilaiHarusDikembalikan) || nilaiHarusDikembalikan <= 0) {
        res.status(400).json({
          error: 'Nilai yang harus dikembalikan wajib lebih dari 0.',
        });
        return;
      }
      const safeNilaiKerugian =
        Number.isFinite(nilaiKerugian) && nilaiKerugian > 0 ? nilaiKerugian : nilaiHarusDikembalikan;

      if (!kabupatenKota) {
        const refSchool = await db.get<{ kabupaten_kota: string }>(
          'SELECT kabupaten_kota FROM referensi_sekolah WHERE LOWER(nama_sekolah) = LOWER(?)',
          namaSekolah
        );
        if (refSchool?.kabupaten_kota) {
          kabupatenKota = refSchool.kabupaten_kota;
        }
      }

      let linkEvidence = '';
      try {
        linkEvidence = sanitizeHttpUrl(b.link_evidence ?? '');
      } catch (err: any) {
        res.status(400).json({ error: err?.message || 'Format Link Evidence tidak valid.' });
        return;
      }

      const dupStandalone = await db.get(
        `SELECT id FROM tgr_bosp
         WHERE rekomendasi_id IS NULL
           AND LOWER(TRIM(nomor_lhp)) = LOWER(?)
           AND LOWER(TRIM(nama_sekolah)) = LOWER(?)
           AND LOWER(TRIM(uraian_temuan)) = LOWER(?)`,
        nomorLhp,
        namaSekolah,
        uraianTemuan
      );
      if (dupStandalone) {
        res.status(409).json({
          error: `Duplikasi dicegah: Data TGR BOSP untuk ${namaSekolah} pada LHP "${nomorLhp}" dengan uraian yang sama sudah terdaftar.`,
        });
        return;
      }

      const info = await db.run(
        `INSERT INTO tgr_bosp (
          rekomendasi_id, nama_sekolah, uraian_temuan, tahun, nomor_lhp, tanggal_lhp,
          kabupaten_kota, link_evidence, nilai_kerugian, nilai_harus_dikembalikan, catatan_verifikasi
        ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        namaSekolah,
        uraianTemuan,
        tahun,
        nomorLhp,
        tanggalLhp,
        kabupatenKota,
        linkEvidence,
        safeNilaiKerugian,
        nilaiHarusDikembalikan,
        String(b.catatan_verifikasi ?? '').trim()
      );

      await logAudit(
        req.user!,
        'CREATE',
        'tgr_bosp',
        info.lastInsertRowid,
        `Registrasi TGR BOSP ${namaSekolah} (LHP ${nomorLhp})`
      );
      await notifyChange(res, 'tgr_bosp', 'create', info.lastInsertRowid, req.user!.nama_lengkap);
      res.status(201).json({ id: info.lastInsertRowid });
    })
  );

  router.put(
    '/tgr/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = await db.get<any>('SELECT * FROM tgr_bosp WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Data TGR BOSP tidak ditemukan.' });
        return;
      }

      const b = req.body ?? {};
      let namaSekolah = String(b.nama_sekolah ?? '').trim();
      const uraianTemuan = String(b.uraian_temuan ?? '').trim();
      let tahun = Number(b.tahun ?? 0);
      const nomorLhp = String(b.nomor_lhp ?? '').trim();
      let tanggalLhp = String(b.tanggal_lhp ?? '').trim();
      const nilaiHarusDikembalikan = Number(b.nilai_harus_dikembalikan ?? 0);
      let kabupatenKota = String(b.kabupaten_kota ?? existing.kabupaten_kota ?? '').trim();

      const matchedLhp = nomorLhp
        ? await db.get<{
            tanggal_lhp: string;
            tahun_pengawasan: number;
            objek_pengawasan: string;
            kabupaten_kota: string;
          }>(
            'SELECT tanggal_lhp, tahun_pengawasan, objek_pengawasan, kabupaten_kota FROM lhp WHERE LOWER(TRIM(nomor_lhp)) = LOWER(TRIM(?)) LIMIT 1',
            nomorLhp
          )
        : undefined;

      if (matchedLhp) {
        if (!namaSekolah) namaSekolah = String(matchedLhp.objek_pengawasan || '').trim();
        if (!tanggalLhp) tanggalLhp = String(matchedLhp.tanggal_lhp || '').trim();
        if (!Number.isFinite(tahun) || tahun <= 0) tahun = Number(matchedLhp.tahun_pengawasan || 0);
        if (!kabupatenKota) kabupatenKota = String(matchedLhp.kabupaten_kota || '').trim();
      }

      if (
        !namaSekolah ||
        !uraianTemuan ||
        !Number.isFinite(tahun) ||
        tahun < 2000 ||
        tahun > 2100 ||
        !nomorLhp ||
        !tanggalLhp
      ) {
        res.status(400).json({
          error: 'Nama sekolah, uraian temuan, tahun valid (2000–2100), nomor LHP, dan tanggal LHP wajib diisi.',
        });
        return;
      }
      if (!Number.isFinite(nilaiHarusDikembalikan) || nilaiHarusDikembalikan <= 0) {
        res.status(400).json({
          error: 'Nilai yang harus dikembalikan wajib lebih dari 0.',
        });
        return;
      }

      if (!kabupatenKota) {
        const refSchool = await db.get<{ kabupaten_kota: string }>(
          'SELECT kabupaten_kota FROM referensi_sekolah WHERE LOWER(nama_sekolah) = LOWER(?)',
          namaSekolah
        );
        if (refSchool?.kabupaten_kota) {
          kabupatenKota = refSchool.kabupaten_kota;
        }
      }

      const rawKerugian =
        b.nilai_kerugian !== undefined ? Number(b.nilai_kerugian) : nilaiHarusDikembalikan;
      const nextNilaiKerugian =
        Number.isFinite(rawKerugian) && rawKerugian > 0 ? rawKerugian : nilaiHarusDikembalikan;
      let linkEvidence = String(existing.link_evidence ?? '');
      if (b.link_evidence !== undefined) {
        try {
          linkEvidence = sanitizeHttpUrl(b.link_evidence);
        } catch (err: any) {
          res.status(400).json({ error: err?.message || 'Format Link Evidence tidak valid.' });
          return;
        }
      }

      await db.run(
        `UPDATE tgr_bosp SET
          nama_sekolah = ?, uraian_temuan = ?, tahun = ?, nomor_lhp = ?, tanggal_lhp = ?,
          kabupaten_kota = ?, link_evidence = ?, nilai_kerugian = ?, nilai_harus_dikembalikan = ?, updated_at = datetime('now')
         WHERE id = ?`,
        namaSekolah,
        uraianTemuan,
        tahun,
        nomorLhp,
        tanggalLhp,
        kabupatenKota,
        linkEvidence,
        nextNilaiKerugian,
        nilaiHarusDikembalikan,
        id
      );

      await logAudit(
        req.user!,
        'UPDATE',
        'tgr_bosp',
        id,
        `Memperbarui TGR BOSP ${namaSekolah} (LHP ${nomorLhp})`
      );
      await notifyChange(res, 'tgr_bosp', 'update', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.delete(
    '/tgr/:id',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID TGR BOSP tidak valid.' });
        return;
      }
      const existing = await db.get<any>('SELECT * FROM tgr_bosp WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Data TGR BOSP tidak ditemukan.' });
        return;
      }

      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM tgr_setoran WHERE tgr_id = ?', id);
        await tx.run('DELETE FROM tgr_bosp WHERE id = ?', id);
      });

      await logAudit(
        req.user!,
        'DELETE',
        'tgr_bosp',
        id,
        `Menghapus TGR BOSP ${existing.nama_sekolah || `#${id}`} (LHP ${existing.nomor_lhp || '-'})`
      );
      await notifyChange(res, 'tgr_bosp', 'delete', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.post(
    '/tgr/:id/setoran',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tgrId = Number(req.params.id);
        const tgr = await db.get<any>('SELECT * FROM tgr_bosp WHERE id = ?', tgrId);
        if (!tgr) {
          res.status(404).json({ error: 'Data TGR BOSP tidak ditemukan.' });
          return;
        }

        const b = req.body ?? {};
        const statusTgrRaw = String(b.status_tgr ?? 'Sebagian').trim();
        const statusTgr: TgrStatus =
          statusTgrRaw === 'Lunas' || statusTgrRaw === 'Belum Dibayar' ? statusTgrRaw : 'Sebagian';
        const tanggalPenyetoran = String(b.tanggal_penyetoran ?? '').trim();
        const nomorBukti = String(b.nomor_bukti_setor ?? '').trim();
        const jumlahSetor = Number(b.jumlah_setor ?? 0);
        const linkBukti = sanitizeHttpUrl(b.link_bukti_setor ?? '');
        const catatan = String(b.catatan ?? '').trim();

        if (statusTgr === 'Belum Dibayar') {
          await db.run(
            "UPDATE tgr_bosp SET status_tgr_override = '', updated_at = datetime('now') WHERE id = ?",
            tgrId
          );
          await logAudit(
            req.user!,
            'UPDATE_STATUS_TGR',
            'tgr_bosp',
            tgrId,
            `Menetapkan status TGR #${tgrId}: Belum Dibayar (sisa saldo tetap)`
          );
          await notifyChange(res, 'tgr_bosp', 'update', tgrId, req.user!.nama_lengkap);
          res.status(200).json({ ok: true, status_tgr: 'Belum Dibayar' });
          return;
        }

        const currentSummary = await computeTgrSummary(tgr);

        if (statusTgr === 'Sebagian') {
          if (!tanggalPenyetoran || !nomorBukti || !Number.isFinite(jumlahSetor) || jumlahSetor <= 0 || !linkBukti) {
            res.status(400).json({
              error: 'Tanggal setor, nomor bukti setor, jumlah setoran (> 0), dan link bukti setor wajib diisi.',
            });
            return;
          }
        } else {
          if (
            currentSummary.sisa_kerugian > 0 &&
            (!tanggalPenyetoran || !nomorBukti || !Number.isFinite(jumlahSetor) || jumlahSetor <= 0 || !linkBukti)
          ) {
            res.status(400).json({
              error: 'Tanggal setor, nomor bukti setor, jumlah pelunasan (> 0), dan link bukti setor wajib diisi.',
            });
            return;
          }
        }

        const safeJumlahSetor = Number.isFinite(jumlahSetor) && jumlahSetor > 0 ? jumlahSetor : 0;
        if (safeJumlahSetor > 0 && nomorBukti) {
          const dupBukti = await db.get(
            'SELECT id FROM tgr_setoran WHERE tgr_id = ? AND LOWER(TRIM(nomor_bukti_setor)) = LOWER(?)',
            tgrId,
            nomorBukti
          );
          if (dupBukti) {
            res.status(409).json({
              error: `Duplikasi dicegah: Nomor bukti setor "${nomorBukti}" sudah tercatat pada data TGR ini.`,
            });
            return;
          }
        }

        const nextOverride = statusTgr === 'Lunas' ? 'Lunas' : '';
        const insertId = await db.transaction(async (tx) => {
          let createdSetoranId: number | null = null;
          if (safeJumlahSetor > 0) {
            const today = new Date().toISOString().slice(0, 10);
            const info = await tx.run(
              `INSERT INTO tgr_setoran (tgr_id, tanggal_penyetoran, nomor_bukti_setor, jumlah_setor, link_bukti_setor, status_verifikasi, diverifikasi_oleh, tanggal_verifikasi, catatan, created_by)
               VALUES (?, ?, ?, ?, ?, 'Terverifikasi', ?, ?, ?, ?)`,
              tgrId,
              tanggalPenyetoran,
              nomorBukti,
              safeJumlahSetor,
              linkBukti,
              req.user!.nama_lengkap,
              today,
              catatan,
              req.user!.id
            );
            createdSetoranId = info.lastInsertRowid;
          }

          await tx.run(
            "UPDATE tgr_bosp SET status_tgr_override = ?, updated_at = datetime('now') WHERE id = ?",
            nextOverride,
            tgrId
          );
          return createdSetoranId;
        });

        await logAudit(
          req.user!,
          'CREATE_SETORAN_TGR',
          'tgr_setoran',
          Number(insertId ?? tgrId),
          `Mencatat setoran TGR ${nomorBukti || `#${tgrId}`} (${statusTgr}) sebesar Rp${safeJumlahSetor.toLocaleString('id-ID')}`
        );
        await notifyChange(res, 'tgr_setoran', 'create', Number(insertId ?? tgrId), req.user!.nama_lengkap);
        res.status(201).json({ id: insertId, ok: true });
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal mencatat setoran TGR.');
      }
    })
  );

  router.patch(
    '/tgr/setoran/:setoranId/verify',
    requireAuth,
    requireRole('Administrator', 'Tim Pemeriksa/Verifikator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const setoranId = Number(req.params.setoranId);
      const row = await db.get<any>('SELECT * FROM tgr_setoran WHERE id = ?', setoranId);
      if (!row) {
        res.status(404).json({ error: 'Data transaksi setoran TGR tidak ditemukan.' });
        return;
      }

      const statusVerifikasi = req.body?.status_verifikasi === 'Ditolak' ? 'Ditolak' : 'Terverifikasi';
      const catatan = String(req.body?.catatan ?? row.catatan).trim();

      await db.run(
        `UPDATE tgr_setoran SET
          status_verifikasi = ?, diverifikasi_oleh = ?, tanggal_verifikasi = ?, catatan = ?
         WHERE id = ?`,
        statusVerifikasi,
        req.user!.nama_lengkap,
        new Date().toISOString().slice(0, 10),
        catatan,
        setoranId
      );

      await logAudit(
        req.user!,
        'VERIFY_SETORAN_TGR',
        'tgr_setoran',
        setoranId,
        `Verifikasi setoran TGR ${row.nomor_bukti_setor}: ${statusVerifikasi}`
      );
      await notifyChange(res, 'tgr_setoran', 'verify', setoranId, req.user!.nama_lengkap);
      res.json({ ok: true, status_verifikasi: statusVerifikasi });
    })
  );

  // ---------------------------------------------------------------------------
  // REKAPITULASI DAN LAPORAN (10 Report Types)
  // ---------------------------------------------------------------------------
  router.get(
    '/reports/:type',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const type = String(req.params.type);
      const { tahun = '', kabupaten_kota = '', jenjang = '' } = req.query;

      const [allRows, allLhpRows, tgrRows, setoranByTgr] = await Promise.all([
        db.all<any>(
          `SELECT r.*, t.lhp_id, t.nomor_temuan, t.uraian_temuan, t.kategori_temuan, t.nilai_temuan,
            l.nomor_lhp, l.tanggal_lhp, l.tahun_pengawasan, l.judul_lhp, l.objek_pengawasan, l.jenjang_pendidikan, l.kabupaten_kota
          FROM rekomendasi r
          JOIN temuan t ON r.temuan_id = t.id
          JOIN lhp l ON t.lhp_id = l.id
          WHERE l.is_archived = 0 AND t.is_archived = 0 AND r.is_archived = 0`
        ),
        db.all<any>('SELECT * FROM lhp'),
        db.all<any>('SELECT * FROM tgr_bosp'),
        loadSetoranByTgrMap(),
      ]);

      const filtered = allRows.filter((row) => {
        if (tahun && String(row.tahun_pengawasan) !== String(tahun)) return false;
        if (kabupaten_kota && row.kabupaten_kota !== kabupaten_kota) return false;
        if (jenjang && row.jenjang_pendidikan !== jenjang) return false;
        return true;
      });

      const lhpByNomor = new Map<string, any>();
      for (const l of allLhpRows) {
        const key = String(l.nomor_lhp ?? '').trim().toLowerCase();
        if (key) lhpByNomor.set(key, l);
      }

      const tgrMap = new Map<number, any>();
      const filteredStandaloneTgrs: any[] = [];
      for (const tg of tgrRows) {
        const summarized = { ...tg, ...(await computeTgrSummary(tg, setoranByTgr.get(tg.id) ?? [])) };
        if (tg.rekomendasi_id) {
          tgrMap.set(tg.rekomendasi_id, summarized);
        } else {
          const matchedLhp = lhpByNomor.get(String(tg.nomor_lhp ?? '').trim().toLowerCase()) ?? null;
          if (matchedLhp?.is_archived) continue;
          const effectiveTahun = Number(tg.tahun || matchedLhp?.tahun_pengawasan || 0);
          const effectiveKab = String(tg.kabupaten_kota || matchedLhp?.kabupaten_kota || '').trim();
          const effectiveSekolah = String(tg.nama_sekolah || matchedLhp?.objek_pengawasan || '').trim();
          const effectiveJenjang = String(matchedLhp?.jenjang_pendidikan || '').trim();
          const effectiveNomorLhp = String(matchedLhp?.nomor_lhp || tg.nomor_lhp || '').trim();

          if (tahun && String(effectiveTahun) !== String(tahun)) continue;
          if (kabupaten_kota && effectiveKab !== kabupaten_kota) continue;
          if (jenjang && effectiveJenjang !== jenjang) continue;

          filteredStandaloneTgrs.push({
            ...summarized,
            matchedLhpId: matchedLhp?.id ?? null,
            effectiveTahun,
            effectiveKab: effectiveKab || '-',
            effectiveSekolah: effectiveSekolah || '-',
            effectiveJenjang: effectiveJenjang || '-',
            effectiveNomorLhp: effectiveNomorLhp || '-',
          });
        }
      }

    const groupStats = (
      keyFn: (r: any) => string,
      extraFn: (r: any) => Record<string, any> = () => ({}),
      standaloneKeyFn?: (tg: any) => string,
      standaloneExtraFn?: (tg: any) => Record<string, any>
    ) => {
      const map = new Map<string, any>();
      for (const r of filtered) {
        const key = keyFn(r);
        if (!map.has(key)) {
          map.set(key, {
            ...extraFn(r),
            temuanSet: new Set<number>(),
            jumlah_rekomendasi: 0,
            sesuai: 0,
            dalam_proses: 0,
            belum_tl: 0,
            tidak_dapat_tl: 0,
            nilai_tgr: 0,
            setoran_terverifikasi: 0,
            sisa_tgr: 0,
          });
        }
        const entry = map.get(key);
        entry.temuanSet.add(r.temuan_id);
        entry.jumlah_rekomendasi++;
        if (r.status_judgement === 'Sesuai dengan rekomendasi') entry.sesuai++;
        else if (r.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut') entry.dalam_proses++;
        else if (r.status_judgement === 'Belum ditindaklanjuti') entry.belum_tl++;
        else entry.tidak_dapat_tl++;

        const tg = tgrMap.get(r.id);
        if (tg) {
          entry.nilai_tgr += tg.nilai_harus_dikembalikan;
          entry.setoran_terverifikasi += tg.total_setoran_terverifikasi;
          entry.sisa_tgr += tg.sisa_kerugian;
        }
      }
      if (standaloneKeyFn && standaloneExtraFn) {
        for (const tg of filteredStandaloneTgrs) {
          const key = standaloneKeyFn(tg);
          if (!map.has(key)) {
            map.set(key, {
              ...standaloneExtraFn(tg),
              temuanSet: new Set<number>(),
              jumlah_rekomendasi: 0,
              sesuai: 0,
              dalam_proses: 0,
              belum_tl: 0,
              tidak_dapat_tl: 0,
              nilai_tgr: 0,
              setoran_terverifikasi: 0,
              sisa_tgr: 0,
            });
          }
          const entry = map.get(key);
          entry.nilai_tgr += tg.nilai_harus_dikembalikan;
          entry.setoran_terverifikasi += tg.total_setoran_terverifikasi;
          entry.sisa_tgr += tg.sisa_kerugian;
        }
      }
      return Array.from(map.values()).map(({ temuanSet, ...rest }) => ({
        ...rest,
        jumlah_temuan: temuanSet.size,
        persentase_sesuai:
          rest.jumlah_rekomendasi > 0 ? Math.round((rest.sesuai / rest.jumlah_rekomendasi) * 1000) / 10 : 0,
      }));
    };

    if (type === 'per-lhp') {
      res.json({
        title: 'Rekapitulasi Tindak Lanjut per Laporan Hasil Pengawasan (LHP)',
        rows: groupStats(
          (r) => String(r.lhp_id),
          (r) => ({
            nomor_lhp: r.nomor_lhp,
            tahun_pengawasan: r.tahun_pengawasan,
            objek_pengawasan: r.objek_pengawasan,
            kabupaten_kota: r.kabupaten_kota,
          }),
          (tg) => (tg.matchedLhpId ? String(tg.matchedLhpId) : `tgr:${tg.effectiveNomorLhp.toLowerCase()}`),
          (tg) => ({
            nomor_lhp: tg.effectiveNomorLhp,
            tahun_pengawasan: tg.effectiveTahun,
            objek_pengawasan: tg.effectiveSekolah,
            kabupaten_kota: tg.effectiveKab,
          })
        ),
      });
      return;
    }

    if (type === 'per-sekolah') {
      res.json({
        title: 'Rekapitulasi Tindak Lanjut per Sekolah / Objek Pengawasan',
        rows: groupStats(
          (r) => r.objek_pengawasan,
          (r) => ({
            objek_pengawasan: r.objek_pengawasan,
            jenjang_pendidikan: r.jenjang_pendidikan,
            kabupaten_kota: r.kabupaten_kota,
          }),
          (tg) => tg.effectiveSekolah,
          (tg) => ({
            objek_pengawasan: tg.effectiveSekolah,
            jenjang_pendidikan: tg.effectiveJenjang,
            kabupaten_kota: tg.effectiveKab,
          })
        ),
      });
      return;
    }

    if (type === 'per-kabupaten') {
      res.json({
        title: 'Rekapitulasi Tindak Lanjut per Kabupaten / Kota Provinsi Sulawesi Tenggara',
        rows: groupStats(
          (r) => r.kabupaten_kota,
          (r) => ({ kabupaten_kota: r.kabupaten_kota }),
          (tg) => tg.effectiveKab,
          (tg) => ({ kabupaten_kota: tg.effectiveKab })
        ),
      });
      return;
    }

    if (type === 'per-jenis-temuan') {
      const katMap = new Map<string, any>();
      for (const r of filtered) {
        const kats = parseKategori(r.kategori_temuan);
        for (const kat of kats) {
          if (!katMap.has(kat)) {
            katMap.set(kat, {
              jenis_temuan: kat,
              temuanSet: new Set<number>(),
              jumlah_rekomendasi: 0,
              sesuai: 0,
              dalam_proses: 0,
              belum_tl: 0,
              tidak_dapat_tl: 0,
              nilai_temuan: 0,
            });
          }
          const e = katMap.get(kat);
          if (!e.temuanSet.has(r.temuan_id)) {
            e.temuanSet.add(r.temuan_id);
            e.nilai_temuan += Number(r.nilai_temuan) || 0;
          }
          e.jumlah_rekomendasi++;
          if (r.status_judgement === 'Sesuai dengan rekomendasi') e.sesuai++;
          else if (r.status_judgement === 'Belum sesuai dan masih dalam proses tindak lanjut') e.dalam_proses++;
          else if (r.status_judgement === 'Belum ditindaklanjuti') e.belum_tl++;
          else e.tidak_dapat_tl++;
        }
      }
      res.json({
        title: 'Rekapitulasi Tindak Lanjut Berdasarkan Jenis Temuan',
        rows: Array.from(katMap.values()).map(({ temuanSet, ...rest }) => ({
          ...rest,
          jumlah_temuan: temuanSet.size,
        })),
      });
      return;
    }

    if (type === 'per-judgement') {
      res.json({
        title: 'Rekapitulasi Status Judgement Rekomendasi',
        rows: VALID_JUDGEMENTS.map((st) => {
          const matching = filtered.filter((r) => r.status_judgement === st);
          return {
            status_judgement: st,
            jumlah_rekomendasi: matching.length,
            persentase:
              filtered.length > 0 ? Math.round((matching.length / filtered.length) * 1000) / 10 : 0,
          };
        }),
      });
      return;
    }

    if (type === 'tgr-bosp') {
      const linkedList = filtered
        .filter((r) => tgrMap.has(r.id))
        .map((r) => {
          const tg = tgrMap.get(r.id);
          return {
            nomor_lhp: r.nomor_lhp,
            tahun_pengawasan: r.tahun_pengawasan,
            objek_pengawasan: r.objek_pengawasan,
            kabupaten_kota: r.kabupaten_kota,
            nomor_rekomendasi: r.nomor_rekomendasi,
            nilai_kerugian: tg.nilai_kerugian,
            nilai_harus_dikembalikan: tg.nilai_harus_dikembalikan,
            total_setoran_terverifikasi: tg.total_setoran_terverifikasi,
            sisa_kerugian: tg.sisa_kerugian,
            status_pengembalian: tg.status_pengembalian,
          };
        });
      const manualList = filteredStandaloneTgrs.map((tg) => ({
        nomor_lhp: tg.effectiveNomorLhp,
        tahun_pengawasan: tg.effectiveTahun,
        objek_pengawasan: tg.effectiveSekolah,
        kabupaten_kota: tg.effectiveKab,
        nomor_rekomendasi: '-',
        nilai_kerugian: tg.nilai_kerugian,
        nilai_harus_dikembalikan: tg.nilai_harus_dikembalikan,
        total_setoran_terverifikasi: tg.total_setoran_terverifikasi,
        sisa_kerugian: tg.sisa_kerugian,
        status_pengembalian: tg.status_pengembalian,
      }));
      res.json({
        title: 'Rekapitulasi Tuntutan Ganti Rugi (TGR) Dana BOSP',
        rows: [...linkedList, ...manualList],
      });
      return;
    }

    const statusFilterMap: Record<string, { status: JudgementStatus; title: string }> = {
      'belum-ditindaklanjuti': {
        status: 'Belum ditindaklanjuti',
        title: 'Daftar Rekomendasi yang Belum Ditindaklanjuti',
      },
      'dalam-proses': {
        status: 'Belum sesuai dan masih dalam proses tindak lanjut',
        title: 'Daftar Rekomendasi yang Masih dalam Proses Tindak Lanjut',
      },
      'telah-sesuai': {
        status: 'Sesuai dengan rekomendasi',
        title: 'Daftar Rekomendasi yang Telah Sesuai',
      },
      'tidak-dapat-ditindaklanjuti': {
        status: 'Tidak dapat ditindaklanjuti',
        title: 'Daftar Rekomendasi yang Tidak Dapat Ditindaklanjuti',
      },
    };

    const selectedStatus = statusFilterMap[type];
    if (selectedStatus) {
      res.json({
        title: selectedStatus.title,
        rows: filtered
          .filter((r) => r.status_judgement === selectedStatus.status)
          .map((r) => ({
            nomor_lhp: r.nomor_lhp,
            tahun_pengawasan: r.tahun_pengawasan,
            objek_pengawasan: r.objek_pengawasan,
            kabupaten_kota: r.kabupaten_kota,
            nomor_rekomendasi: r.nomor_rekomendasi,
            uraian_rekomendasi: r.uraian_rekomendasi,
            pihak_bertanggung_jawab: r.pihak_bertanggung_jawab,
            target_penyelesaian: r.target_penyelesaian,
            status_judgement: r.status_judgement,
          })),
      });
      return;
    }

    res.status(400).json({ error: 'Jenis laporan tidak dikenali.' });
  })
  );

  // ---------------------------------------------------------------------------
  // MANAJEMEN PENGGUNA & AUDIT TRAIL
  // ---------------------------------------------------------------------------
  router.get(
    '/users',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const rows = await db.all(
        'SELECT id, username, nama_lengkap, nip, jabatan, email, role, is_active, created_at FROM users ORDER BY id ASC'
      );
      res.json({ data: rows });
    })
  );

  router.post(
    '/users',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const username = String(b.username ?? '').trim().toLowerCase();
      const namaLengkap = String(b.nama_lengkap ?? '').trim();
      const role = String(b.role ?? '') as UserRole;
      const password = String(b.password ?? '');

      if (!/^[a-z0-9._@-]{3,40}$/.test(username)) {
        res.status(400).json({
          error:
            'Username minimal 3 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.',
        });
        return;
      }
      if (!namaLengkap || !VALID_ROLES.includes(role) || password.length < 6) {
        res.status(400).json({ error: 'Nama lengkap, peran valid, dan kata sandi (minimal 6 karakter) wajib diisi.' });
        return;
      }

      const dup = await db.get('SELECT id FROM users WHERE LOWER(TRIM(username)) = ?', username);
      if (dup) {
        res.status(409).json({ error: 'Username sudah terdaftar.' });
        return;
      }

      let info;
      try {
        info = await db.run(
          `INSERT INTO users (username, nama_lengkap, nip, jabatan, email, role, password_hash, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
          username,
          namaLengkap,
          String(b.nip ?? '').trim(),
          String(b.jabatan ?? '').trim(),
          String(b.email ?? '').trim(),
          role,
          hashPassword(password)
        );
      } catch (err: any) {
        sendConstraintOrError(res, err, 'Gagal menambahkan akun pengguna.');
        return;
      }

      await logAudit(req.user!, 'CREATE_USER', 'users', info.lastInsertRowid, `Menambahkan pengguna ${username} (${role})`);
      await notifyChange(res, 'users', 'create', info.lastInsertRowid, req.user!.nama_lengkap);
      res.status(201).json({ id: info.lastInsertRowid });
    })
  );

  router.put(
    '/users/:id',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      const existing = await db.get<any>('SELECT * FROM users WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
        return;
      }

      const b = req.body ?? {};
      const role = b.role ? (String(b.role) as UserRole) : existing.role;
      if (!VALID_ROLES.includes(role)) {
        res.status(400).json({ error: 'Peran pengguna tidak valid.' });
        return;
      }

      const isActive = b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active;
      if (id === req.user!.id && isActive === 0) {
        res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
        return;
      }
      if (id === req.user!.id && role !== 'Administrator') {
        res.status(400).json({ error: 'Anda tidak dapat menurunkan hak akses Administrator akun Anda sendiri.' });
        return;
      }

      const nextNamaLengkap = String(b.nama_lengkap ?? existing.nama_lengkap).trim();
      if (!nextNamaLengkap) {
        res.status(400).json({ error: 'Nama lengkap pengguna wajib diisi.' });
        return;
      }

      let nextHash = existing.password_hash;
      if (typeof b.password === 'string' && b.password.length > 0) {
        if (b.password.length < 6) {
          res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
          return;
        }
        nextHash = hashPassword(b.password);
      }

      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE users SET nama_lengkap = ?, nip = ?, jabatan = ?, email = ?, role = ?, is_active = ?, password_hash = ? WHERE id = ?`,
          nextNamaLengkap,
          String(b.nip ?? existing.nip).trim(),
          String(b.jabatan ?? existing.jabatan).trim(),
          String(b.email ?? existing.email).trim(),
          role,
          isActive,
          nextHash,
          id
        );
        if (isActive === 0) {
          await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
        }
      });

      await logAudit(req.user!, 'UPDATE_USER', 'users', id, `Memperbarui pengguna ${existing.username} (${role})`);
      await notifyChange(res, 'users', 'update', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.get(
    '/audit-trail',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan', 'Pimpinan/Reviewer'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 100)));
      const rows = await db.all('SELECT * FROM audit_trail ORDER BY id DESC LIMIT ?', limit);
      res.json({ data: rows });
    })
  );

  router.delete(
    '/audit-trail',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const info = await db.run('DELETE FROM audit_trail');
      await notifyChange(res, 'audit_trail', 'clear', 0, req.user!.nama_lengkap);
      res.json({ ok: true, deleted: info.changes });
    })
  );

  // ---------------------------------------------------------------------------
  // REFERENSI, PENGATURAN SISTEM, BACKUP & RESTORE
  // ---------------------------------------------------------------------------
  router.get(
    '/referensi',
    requireAuth,
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const [sekolah, klasifikasi, pengaturanRows, lhpYears, tgrYears] = await Promise.all([
        db.all('SELECT * FROM referensi_sekolah ORDER BY kabupaten_kota, nama_sekolah'),
        db.all('SELECT * FROM referensi_klasifikasi_temuan ORDER BY id ASC'),
        db.all<{ key: string; value: string; updated_at: string }>(
          'SELECT key, value, updated_at FROM pengaturan_sistem'
        ),
        db.all<{ tahun: number }>(
          'SELECT DISTINCT tahun_pengawasan as tahun FROM lhp WHERE is_archived = 0 AND tahun_pengawasan IS NOT NULL'
        ),
        db.all<{ tahun: number }>(
          'SELECT DISTINCT tahun FROM tgr_bosp WHERE tahun IS NOT NULL AND tahun > 0'
        ),
      ]);

      const pengaturan: Record<string, string> = {};
      for (const p of pengaturanRows) {
        pengaturan[p.key] = p.value;
      }
      const activeYear = Number(pengaturan.tahun_anggaran_aktif);
      const available_years = Array.from(
        new Set([
          ...lhpYears.map((r) => Number(r.tahun)).filter((y) => y > 0),
          ...tgrYears.map((r) => Number(r.tahun)).filter((y) => y > 0),
          ...(activeYear > 2000 ? [activeYear] : []),
        ])
      ).sort((a, b) => b - a);
      res.json({ sekolah, klasifikasi, pengaturan, available_years });
    })
  );

  router.post(
    '/referensi/sekolah',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const npsn = String(b.npsn ?? '').trim();
      const nama = String(b.nama_sekolah ?? '').trim();
      const jenjang = String(b.jenjang ?? 'SMA').trim();
      const kab = String(b.kabupaten_kota ?? '').trim();
      if (!npsn || !nama || !kab) {
        res.status(400).json({ error: 'NPSN, nama sekolah, dan kabupaten/kota wajib diisi.' });
        return;
      }
      if (!['SMA', 'SMK', 'SLB'].includes(jenjang)) {
        res.status(400).json({ error: 'Jenjang sekolah harus SMA, SMK, atau SLB.' });
        return;
      }
      const dup = await db.get('SELECT id FROM referensi_sekolah WHERE npsn = ?', npsn);
      if (dup) {
        res.status(409).json({ error: `NPSN ${npsn} sudah terdaftar.` });
        return;
      }
      const info = await db.run(
        'INSERT INTO referensi_sekolah (npsn, nama_sekolah, jenjang, kabupaten_kota, kepala_sekolah, alamat) VALUES (?, ?, ?, ?, ?, ?)',
        npsn,
        nama,
        jenjang,
        kab,
        String(b.kepala_sekolah ?? '').trim(),
        String(b.alamat ?? '').trim()
      );
      await logAudit(
        req.user!,
        'CREATE',
        'referensi_sekolah',
        info.lastInsertRowid,
        `Menambahkan referensi sekolah ${nama}`
      );
      await notifyChange(res, 'referensi', 'create_sekolah', info.lastInsertRowid, req.user!.nama_lengkap);
      res.status(201).json({ id: info.lastInsertRowid });
    })
  );

  router.delete(
    '/referensi/sekolah/:id',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'ID referensi sekolah tidak valid.' });
        return;
      }
      const existing = await db.get<{ id: number; nama_sekolah: string }>(
        'SELECT id, nama_sekolah FROM referensi_sekolah WHERE id = ?',
        id
      );
      if (!existing) {
        res.status(404).json({ error: 'Referensi sekolah tidak ditemukan.' });
        return;
      }
      try {
        await db.run('DELETE FROM referensi_sekolah WHERE id = ?', id);
      } catch (err: any) {
        res.status(409).json({
          error: err?.message || 'Referensi sekolah sedang digunakan dan tidak dapat dihapus.',
        });
        return;
      }
      await logAudit(
        req.user!,
        'DELETE',
        'referensi_sekolah',
        id,
        `Menghapus referensi sekolah ${existing.nama_sekolah}`
      );
      await notifyChange(res, 'referensi', 'delete_sekolah', id, req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.post(
    '/referensi/klasifikasi',
    requireAuth,
    requireRole('Administrator', 'Pengelola Evaluasi dan Pelaporan'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const kode = String(b.kode ?? '').trim().toUpperCase();
      const nama = String(b.nama ?? '').trim();
      if (!kode || !nama) {
        res.status(400).json({ error: 'Kode dan nama klasifikasi temuan wajib diisi.' });
        return;
      }
      const dup = await db.get(
        'SELECT id FROM referensi_klasifikasi_temuan WHERE LOWER(TRIM(kode)) = LOWER(?) OR LOWER(TRIM(nama)) = LOWER(?)',
        kode,
        nama
      );
      if (dup) {
        res.status(409).json({ error: 'Kode atau nama klasifikasi sudah terdaftar.' });
        return;
      }
      const info = await db.run(
        'INSERT INTO referensi_klasifikasi_temuan (kode, nama, deskripsi, is_active) VALUES (?, ?, ?, 1)',
        kode,
        nama,
        String(b.deskripsi ?? '').trim()
      );
      await logAudit(
        req.user!,
        'CREATE',
        'referensi_klasifikasi_temuan',
        info.lastInsertRowid,
        `Menambahkan klasifikasi temuan ${nama}`
      );
      await notifyChange(res, 'referensi', 'create_klasifikasi', info.lastInsertRowid, req.user!.nama_lengkap);
      res.status(201).json({ id: info.lastInsertRowid });
    })
  );

  router.put(
    '/pengaturan',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      if (b.tahun_anggaran_aktif !== undefined && String(b.tahun_anggaran_aktif).trim() !== '') {
        const yr = Number(b.tahun_anggaran_aktif);
        if (!Number.isInteger(yr) || yr < 2000 || yr > 2100) {
          res.status(400).json({ error: 'Tahun anggaran aktif harus berupa angka antara 2000 dan 2100.' });
          return;
        }
      }
      const upsertSql = `INSERT INTO pengaturan_sistem (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`;
      const allowedKeys = [
        'nama_aplikasi',
        'nama_instansi',
        'alamat_instansi',
        'nama_inspektur',
        'nip_inspektur',
        'tahun_anggaran_aktif',
        'format_kop_laporan',
      ];
      await db.transaction(async (tx) => {
        for (const k of allowedKeys) {
          if (b[k] !== undefined) {
            await tx.run(upsertSql, k, String(b[k]).trim());
          }
        }
      });
      await logAudit(
        req.user!,
        'UPDATE',
        'pengaturan_sistem',
        'global',
        'Memperbarui pengaturan sistem dan identitas instansi'
      );
      await notifyChange(res, 'pengaturan', 'update', 'global', req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  router.get(
    '/system/integrity',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await getDatabaseIntegrityReport());
      } catch (err: any) {
        res.status(500).json({ error: err?.message || 'Gagal memeriksa integritas basis data.' });
      }
    })
  );

  router.get(
    '/system/backup',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const [
        pengaturan_sistem,
        referensi_sekolah,
        referensi_klasifikasi_temuan,
        lhp,
        temuan,
        rekomendasi,
        tindak_lanjut,
        telaah_verifikasi,
        judgement,
        tgr_bosp,
        tgr_setoran,
      ] = await Promise.all([
        db.all('SELECT * FROM pengaturan_sistem'),
        db.all('SELECT * FROM referensi_sekolah'),
        db.all('SELECT * FROM referensi_klasifikasi_temuan'),
        db.all('SELECT * FROM lhp'),
        db.all('SELECT * FROM temuan'),
        db.all('SELECT * FROM rekomendasi'),
        db.all('SELECT * FROM tindak_lanjut'),
        db.all('SELECT * FROM telaah_verifikasi'),
        db.all('SELECT * FROM judgement'),
        db.all('SELECT * FROM tgr_bosp'),
        db.all('SELECT * FROM tgr_setoran'),
      ]);

      const snapshot = {
        exported_at: new Date().toISOString(),
        version: 'mekondo-tl-bos-1.0',
        data: {
          pengaturan_sistem,
          referensi_sekolah,
          referensi_klasifikasi_temuan,
          lhp,
          temuan,
          rekomendasi,
          tindak_lanjut,
          telaah_verifikasi,
          judgement,
          tgr_bosp,
          tgr_setoran,
        },
      };
      await logAudit(req.user!, 'BACKUP', 'sistem', 'snapshot', 'Mengunduh backup database JSON');
      res.json(snapshot);
    })
  );

  router.post(
    '/system/restore',
    requireAuth,
    requireRole('Administrator'),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const payload = req.body;
      if (!payload || payload.version !== 'mekondo-tl-bos-1.0' || !payload.data || !Array.isArray(payload.data.lhp)) {
        res.status(400).json({ error: 'Format berkas backup tidak valid.' });
        return;
      }

      const d = payload.data;
      try {
        await db.transaction(async (tx) => {
          await tx.run('DELETE FROM tgr_setoran');
          await tx.run('DELETE FROM tgr_bosp');
          await tx.run('DELETE FROM judgement');
          await tx.run('DELETE FROM telaah_verifikasi');
          await tx.run('DELETE FROM tindak_lanjut');
          await tx.run('DELETE FROM rekomendasi');
          await tx.run('DELETE FROM temuan');
          await tx.run('DELETE FROM lhp');

          if (Array.isArray(d.pengaturan_sistem)) {
            const sql = 'INSERT OR REPLACE INTO pengaturan_sistem (key, value, updated_at) VALUES (?, ?, ?)';
            for (const r of d.pengaturan_sistem) {
              await tx.run(sql, r.key, r.value, r.updated_at || new Date().toISOString());
            }
          }
          if (Array.isArray(d.referensi_sekolah)) {
            await tx.run('DELETE FROM referensi_sekolah');
            const sql =
              'INSERT INTO referensi_sekolah (id, npsn, nama_sekolah, jenjang, kabupaten_kota, kepala_sekolah, alamat) VALUES (?, ?, ?, ?, ?, ?, ?)';
            for (const r of d.referensi_sekolah) {
              await tx.run(sql, r.id, r.npsn, r.nama_sekolah, r.jenjang, r.kabupaten_kota, r.kepala_sekolah, r.alamat);
            }
          }
          if (Array.isArray(d.referensi_klasifikasi_temuan)) {
            await tx.run('DELETE FROM referensi_klasifikasi_temuan');
            const sql =
              'INSERT INTO referensi_klasifikasi_temuan (id, kode, nama, deskripsi, is_active) VALUES (?, ?, ?, ?, ?)';
            for (const r of d.referensi_klasifikasi_temuan) {
              await tx.run(sql, r.id, r.kode, r.nama, r.deskripsi, r.is_active);
            }
          }
          const lhpSql = `INSERT INTO lhp (id, nomor_lhp, tanggal_lhp, tahun_pengawasan, judul_lhp, jenis_pengawasan, bidang_pelaksana, ketua_tim, anggota_tim, objek_pengawasan, sekolah_id, jenjang_pendidikan, kabupaten_kota, link_dokumen_lhp, is_archived, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
          for (const r of d.lhp) {
            await tx.run(
              lhpSql,
              r.id,
              r.nomor_lhp,
              r.tanggal_lhp,
              r.tahun_pengawasan,
              r.judul_lhp,
              r.jenis_pengawasan,
              r.bidang_pelaksana,
              r.ketua_tim,
              r.anggota_tim,
              r.objek_pengawasan,
              r.sekolah_id,
              r.jenjang_pendidikan,
              r.kabupaten_kota,
              r.link_dokumen_lhp,
              r.is_archived ?? 0,
              r.created_by ?? null,
              r.created_at,
              r.updated_at
            );
          }
          if (Array.isArray(d.temuan)) {
            const temSql = `INSERT INTO temuan (id, lhp_id, nomor_temuan, uraian_temuan, kategori_temuan, sebab, akibat, nilai_temuan, keterangan_tambahan, is_archived, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.temuan) {
              await tx.run(
                temSql,
                r.id,
                r.lhp_id,
                r.nomor_temuan,
                r.uraian_temuan,
                typeof r.kategori_temuan === 'string' ? r.kategori_temuan : JSON.stringify(r.kategori_temuan ?? []),
                r.sebab,
                r.akibat,
                r.nilai_temuan,
                r.keterangan_tambahan,
                r.is_archived ?? 0,
                r.created_at,
                r.updated_at
              );
            }
          }
          if (Array.isArray(d.rekomendasi)) {
            const rekSql = `INSERT INTO rekomendasi (id, temuan_id, nomor_rekomendasi, uraian_rekomendasi, pihak_bertanggung_jawab, target_penyelesaian, klasifikasi_tindak_lanjut, status_judgement, is_archived, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.rekomendasi) {
              await tx.run(
                rekSql,
                r.id,
                r.temuan_id,
                r.nomor_rekomendasi,
                r.uraian_rekomendasi,
                r.pihak_bertanggung_jawab,
                r.target_penyelesaian,
                r.klasifikasi_tindak_lanjut,
                r.status_judgement,
                r.is_archived ?? 0,
                r.created_at,
                r.updated_at
              );
            }
          }
          if (Array.isArray(d.tindak_lanjut)) {
            const tlSql = `INSERT INTO tindak_lanjut (id, rekomendasi_id, nama_sekolah, tanggal_tindak_lanjut, uraian_tindakan, pihak_menyampaikan, link_evidence, nama_dokumen, jenis_dokumen, tanggal_dokumen, keterangan_dokumen, status_validasi_dokumen, versi_dokumen, riwayat_sebelumnya_id, keterangan, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.tindak_lanjut) {
              await tx.run(
                tlSql,
                r.id,
                r.rekomendasi_id,
                r.nama_sekolah,
                r.tanggal_tindak_lanjut,
                r.uraian_tindakan,
                r.pihak_menyampaikan,
                r.link_evidence,
                r.nama_dokumen,
                r.jenis_dokumen,
                r.tanggal_dokumen,
                r.keterangan_dokumen,
                r.status_validasi_dokumen,
                r.versi_dokumen,
                r.riwayat_sebelumnya_id,
                r.keterangan,
                r.created_by ?? null,
                r.created_at
              );
            }
          }
          if (Array.isArray(d.telaah_verifikasi)) {
            const tvSql = `INSERT INTO telaah_verifikasi (id, tindak_lanjut_id, nama_tim_pemeriksa, tanggal_verifikasi, uraian_hasil_telaah, kesesuaian_substansi, kecukupan_bukti, kekurangan_dokumen, catatan_verifikasi, link_evidence_terverifikasi, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.telaah_verifikasi) {
              await tx.run(
                tvSql,
                r.id,
                r.tindak_lanjut_id,
                r.nama_tim_pemeriksa,
                r.tanggal_verifikasi,
                r.uraian_hasil_telaah,
                r.kesesuaian_substansi,
                r.kecukupan_bukti,
                r.kekurangan_dokumen,
                r.catatan_verifikasi,
                r.link_evidence_terverifikasi,
                r.created_by ?? null,
                r.created_at
              );
            }
          }
          if (Array.isArray(d.judgement)) {
            const jSql = `INSERT INTO judgement (id, rekomendasi_id, tindak_lanjut_id, status_sebelumnya, status_judgement, dasar_pertimbangan, catatan_tim_pemeriksa, tanggal_penetapan, nama_pemeriksa, perlu_persetujuan_pimpinan, status_persetujuan, disetujui_oleh, tanggal_persetujuan, catatan_pimpinan, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.judgement) {
              await tx.run(
                jSql,
                r.id,
                r.rekomendasi_id,
                r.tindak_lanjut_id,
                r.status_sebelumnya,
                r.status_judgement,
                r.dasar_pertimbangan,
                r.catatan_tim_pemeriksa,
                r.tanggal_penetapan,
                r.nama_pemeriksa,
                r.perlu_persetujuan_pimpinan,
                r.status_persetujuan,
                r.disetujui_oleh,
                r.tanggal_persetujuan,
                r.catatan_pimpinan,
                r.created_by ?? null,
                r.created_at
              );
            }
          }
          if (Array.isArray(d.tgr_bosp)) {
            const tgrSql = `INSERT INTO tgr_bosp (id, rekomendasi_id, nama_sekolah, uraian_temuan, tahun, nomor_lhp, tanggal_lhp, kabupaten_kota, link_evidence, nilai_kerugian, nilai_harus_dikembalikan, status_tgr_override, catatan_verifikasi, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.tgr_bosp) {
              await tx.run(
                tgrSql,
                r.id,
                r.rekomendasi_id ?? null,
                r.nama_sekolah ?? '',
                r.uraian_temuan ?? '',
                r.tahun ?? null,
                r.nomor_lhp ?? '',
                r.tanggal_lhp ?? '',
                r.kabupaten_kota ?? '',
                r.link_evidence ?? '',
                r.nilai_kerugian,
                r.nilai_harus_dikembalikan,
                r.status_tgr_override ?? '',
                r.catatan_verifikasi ?? '',
                r.created_at,
                r.updated_at
              );
            }
          }
          if (Array.isArray(d.tgr_setoran)) {
            const setSql = `INSERT INTO tgr_setoran (id, tgr_id, tanggal_penyetoran, nomor_bukti_setor, jumlah_setor, link_bukti_setor, status_verifikasi, diverifikasi_oleh, tanggal_verifikasi, catatan, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
            for (const r of d.tgr_setoran) {
              await tx.run(
                setSql,
                r.id,
                r.tgr_id,
                r.tanggal_penyetoran,
                r.nomor_bukti_setor,
                r.jumlah_setor,
                r.link_bukti_setor,
                r.status_verifikasi,
                r.diverifikasi_oleh,
                r.tanggal_verifikasi,
                r.catatan,
                r.created_by ?? null,
                r.created_at
              );
            }
          }
          await tx.run("INSERT OR REPLACE INTO server_meta (key, value) VALUES ('disable_demo_lhp_seed', '1')");
        });
        const integrity = await getDatabaseIntegrityReport();
        if (integrity.foreign_key_violations > 0) {
          throw new Error(`Ditemukan ${integrity.foreign_key_violations} pelanggaran relasi antar tabel.`);
        }
      } catch (err: any) {
        res.status(400).json({
          error: `Pemulihan database dibatalkan karena berkas backup tidak konsisten: ${
            err?.message || 'data tidak valid'
          }.`,
        });
        return;
      }
      await logAudit(req.user!, 'RESTORE', 'sistem', 'snapshot', 'Melakukan pemulihan database dari berkas backup JSON');
      await notifyChange(res, 'system', 'restore', 'snapshot', req.user!.nama_lengkap);
      res.json({ ok: true });
    })
  );

  return router;
}
