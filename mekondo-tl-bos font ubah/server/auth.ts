import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { AuthUser, UserRole } from '../src/types.ts';

let cachedSessionSecret: string | null = null;
const ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  if (cachedSessionSecret) return cachedSessionSecret;

  // 1) Explicit SESSION_SECRET environment variable (recommended for production)
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) {
    cachedSessionSecret = envSecret;
    return cachedSessionSecret;
  }

  // 2) Persisted random key inside internal server_meta table (survives restarts and password changes)
  try {
    const existing = db
      .prepare("SELECT value FROM server_meta WHERE key = 'session_secret'")
      .get() as { value: string } | undefined;
    if (existing?.value) {
      cachedSessionSecret = existing.value;
      return cachedSessionSecret;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR REPLACE INTO server_meta (key, value) VALUES ('session_secret', ?)").run(
      generated
    );
    cachedSessionSecret = generated;
    return cachedSessionSecret;
  } catch {
    // 3) Fallback only when DB is temporarily unavailable
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      cachedSessionSecret = crypto
        .createHmac('sha256', envPasscode)
        .update('sigap-tlbos-session-key-v1')
        .digest('hex');
      return cachedSessionSecret;
    }
    return ephemeralFallbackSecret;
  }
}

const rawTtlEnv = process.env.SESSION_TTL_HOURS?.trim();
const parsedTtl = rawTtlEnv ? Number(rawTtlEnv) : NaN;
const HAS_EXPLICIT_TTL = Number.isFinite(parsedTtl) && parsedTtl >= 1 && parsedTtl <= 8760;
const SESSION_TTL_MS = HAS_EXPLICIT_TTL ? parsedTtl * 60 * 60 * 1000 : 0; // 0 = lifetime aktif sampai logout
const TOKEN_PREFIX = 'st1';
export const SESSION_COOKIE_NAME = 'sigap_session';
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60; // 400 hari (batas maksimum browser modern)

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || forwardedProto === 'https' || process.env.VERCEL);
}

function isCrossSiteIframeRequest(req: Request): boolean {
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const fetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  if (fetchSite === 'cross-site' || fetchDest === 'iframe') return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  // AI Studio embedded previews run inside a cross-origin iframe
  if (host.includes('ais-dev-') || host.includes('ais-pre-')) return true;
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = HAS_EXPLICIT_TTL ? Math.floor(SESSION_TTL_MS / 1000) : COOKIE_MAX_AGE_SECONDS;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (isHttpsRequest(req)) {
    if (isCrossSiteIframeRequest(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('Secure', 'SameSite=Lax');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    if (isCrossSiteIframeRequest(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('Secure', 'SameSite=Lax');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function readSessionCookie(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      try {
        return decodeURIComponent(pair.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function isSameOriginForCookieMutation(req: Request): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const originHeader = req.headers.origin;
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!originHeader) {
    return String(req.headers['x-requested-with'] || '').length > 0;
  }
  try {
    const originHost = new URL(String(originHeader)).host.toLowerCase();
    return Boolean(hostHeader && originHost === hostHeader);
  } catch {
    return false;
  }
}

interface SignedTokenPayload {
  sub: number;
  usr: string;
  nam: string;
  nip: string;
  jab: string;
  eml: string;
  rol: UserRole;
  iat: number;
  exp: number;
  jti: string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function signSegment(payloadSegment: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${TOKEN_PREFIX}.${payloadSegment}`)
    .digest('base64url');
}

function verifySignedToken(rawToken: string): SignedTokenPayload | null {
  const parts = rawToken.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [, payloadSegment, sigSegment] = parts;
  if (!payloadSegment || !sigSegment) return null;

  try {
    const expectedSig = signSegment(payloadSegment);
    const sigBuf = Buffer.from(sigSegment);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const decoded = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8')) as Partial<SignedTokenPayload>;
    if (
      typeof decoded.sub !== 'number' ||
      typeof decoded.usr !== 'string' ||
      typeof decoded.nam !== 'string' ||
      typeof decoded.rol !== 'string' ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.jti !== 'string'
    ) {
      return null;
    }
    return {
      sub: decoded.sub,
      usr: decoded.usr,
      nam: decoded.nam,
      nip: typeof decoded.nip === 'string' ? decoded.nip : '',
      jab: typeof decoded.jab === 'string' ? decoded.jab : '',
      eml: typeof decoded.eml === 'string' ? decoded.eml : '',
      rol: decoded.rol as UserRole,
      iat: typeof decoded.iat === 'number' ? decoded.iat : 0,
      exp: decoded.exp,
      jti: decoded.jti,
    };
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof storedHash !== 'string' || typeof password !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex || originalHex.length % 2 !== 0) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const originalBuf = Buffer.from(originalHex, 'hex');
    if (derived.length !== originalBuf.length) return false;
    return crypto.timingSafeEqual(derived, originalBuf);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function createSession(userId: number, userSnapshot?: AuthUser): string {
  const user =
    userSnapshot ??
    (db
      .prepare(
        'SELECT id, username, nama_lengkap, nip, jabatan, email, role, is_active FROM users WHERE id = ?'
      )
      .get(userId) as AuthUser | undefined);

  if (!user) {
    throw new Error('Data pengguna tidak ditemukan untuk pembuatan sesi.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = HAS_EXPLICIT_TTL ? nowSec + Math.floor(SESSION_TTL_MS / 1000) : 0;
  const payload: SignedTokenPayload = {
    sub: user.id,
    usr: user.username,
    nam: user.nama_lengkap,
    nip: user.nip ?? '',
    jab: user.jabatan ?? '',
    eml: user.email ?? '',
    rol: user.role,
    iat: nowSec,
    exp: expSec,
    jti: crypto.randomBytes(16).toString('hex'),
  };

  const payloadSegment = base64UrlEncode(JSON.stringify(payload));
  const signature = signSegment(payloadSegment);
  const signedToken = `${TOKEN_PREFIX}.${payloadSegment}.${signature}`;
  const expiresAtIso =
    expSec > 0 ? new Date(expSec * 1000).toISOString() : '2099-12-31T23:59:59.000Z';

  // Best-effort DB tracking (stateless signature remains authoritative across serverless cold starts)
  try {
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      hashToken(signedToken),
      user.id,
      expiresAtIso
    );
  } catch {
    // Non-fatal on ephemeral/read-only serverless storage
  }

  return signedToken;
}

export function deleteSession(rawToken: string): void {
  const tokenHash = hashToken(rawToken);
  try {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  } catch {
    // Non-fatal
  }

  const payload = verifySignedToken(rawToken);
  if (payload) {
    const expiresAtIso =
      payload.exp > 0 ? new Date(payload.exp * 1000).toISOString() : '2099-12-31T23:59:59.000Z';
    try {
      db.prepare('INSERT OR REPLACE INTO revoked_tokens (token_hash, expires_at) VALUES (?, ?)').run(
        tokenHash,
        expiresAtIso
      );
    } catch {
      // Non-fatal
    }
  }
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  rawToken?: string;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const candidates: Array<{ token: string; fromCookie: boolean }> = [];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerTok = authHeader.slice(7).trim();
    if (bearerTok) candidates.push({ token: bearerTok, fromCookie: false });
  }
  const cookieTok = readSessionCookie(req);
  if (cookieTok && !candidates.some((c) => c.token === cookieTok)) {
    candidates.push({ token: cookieTok, fromCookie: true });
  }

  if (candidates.length === 0) {
    res.status(401).json({
      error: 'Sesi belum aktif. Silakan masuk dengan username dan kata sandi.',
      code: 'SESSION_MISSING',
    });
    return;
  }

  // Try each candidate (Bearer first, falling back to persistent HttpOnly cookie if Bearer is stale)
  let rawToken = candidates[0].token;
  let fromCookie = candidates[0].fromCookie;
  let matchedSigned: SignedTokenPayload | null = null;
  for (const cand of candidates) {
    if (cand.token.startsWith(`${TOKEN_PREFIX}.`)) {
      const payload = verifySignedToken(cand.token);
      if (payload) {
        if (payload.exp > 0 && payload.exp * 1000 < Date.now()) {
          continue;
        }
        rawToken = cand.token;
        fromCookie = cand.fromCookie;
        matchedSigned = payload;
        break;
      }
    }
  }

  if (fromCookie && !isSameOriginForCookieMutation(req)) {
    res.status(403).json({
      error: 'Permintaan lintas domain tidak diizinkan.',
      code: 'CSRF_BLOCKED',
    });
    return;
  }

  // 1) Primary: Stateless HMAC-SHA256 signed token (lifetime aktif & tahan cold start Vercel)
  if (matchedSigned || rawToken.startsWith(`${TOKEN_PREFIX}.`)) {
    const payload = matchedSigned ?? verifySignedToken(rawToken);
    if (!payload) {
      res.status(401).json({
        error: 'Sesi berakhir. Silakan masuk kembali.',
        code: 'SESSION_INVALID',
      });
      return;
    }

    if (payload.exp > 0 && payload.exp * 1000 < Date.now()) {
      res.status(401).json({
        error: 'Sesi telah kedaluwarsa. Silakan masuk kembali.',
        code: 'SESSION_EXPIRED',
      });
      return;
    }

    const tokenHash = hashToken(rawToken);
    try {
      const revoked = db
        .prepare('SELECT token_hash FROM revoked_tokens WHERE token_hash = ?')
        .get(tokenHash) as { token_hash: string } | undefined;
      if (revoked) {
        res.status(401).json({
          error: 'Sesi telah diakhiri. Silakan masuk kembali.',
          code: 'SESSION_REVOKED',
        });
        return;
      }
    } catch {
      // If table lookup fails transiently, continue using verified signed token
    }

    let resolvedUser: AuthUser = {
      id: payload.sub,
      username: payload.usr,
      nama_lengkap: payload.nam,
      nip: payload.nip,
      jabatan: payload.jab,
      email: payload.eml,
      role: payload.rol,
      is_active: 1,
    };

    try {
      const dbUser = db
        .prepare(
          'SELECT id, username, nama_lengkap, nip, jabatan, email, role, is_active FROM users WHERE id = ?'
        )
        .get(payload.sub) as AuthUser | undefined;
      if (!dbUser || dbUser.username.toLowerCase() !== payload.usr.toLowerCase()) {
        res.status(401).json({
          error: 'Akun pengguna sudah tidak tersedia. Silakan masuk kembali.',
          code: 'SESSION_USER_NOT_FOUND',
        });
        return;
      }
      if (!dbUser.is_active) {
        res.status(403).json({
          error: 'Akun pengguna dinonaktifkan.',
          code: 'ACCOUNT_DISABLED',
        });
        return;
      }
      resolvedUser = dbUser;
    } catch {
      // Keep verified signed token snapshot only if DB lookup fails transiently
    }

    req.user = resolvedUser;
    req.rawToken = rawToken;
    next();
    return;
  }

  // 2) Fallback: Legacy opaque database-backed session token
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.nama_lengkap, u.nip, u.jabatan, u.email, u.role, u.is_active, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;

  if (!row) {
    res.status(401).json({
      error: 'Sesi tidak ditemukan atau telah berakhir.',
      code: 'SESSION_INVALID',
    });
    return;
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({
      error: 'Sesi telah kedaluwarsa. Silakan masuk kembali.',
      code: 'SESSION_EXPIRED',
    });
    return;
  }
  if (!row.is_active) {
    res.status(403).json({
      error: 'Akun pengguna dinonaktifkan.',
      code: 'ACCOUNT_DISABLED',
    });
    return;
  }

  req.user = {
    id: row.id,
    username: row.username,
    nama_lengkap: row.nama_lengkap,
    nip: row.nip,
    jabatan: row.jabatan,
    email: row.email,
    role: row.role,
    is_active: row.is_active,
  };
  req.rawToken = rawToken;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Otentikasi diperlukan.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Akses ditolak. Fitur ini memerlukan kewenangan: ${allowedRoles.join(', ')}.`,
      });
      return;
    }
    next();
  };
}

export function sanitizeHttpUrl(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Protokol URL harus http:// atau https://');
    }
    return parsed.toString();
  } catch {
    throw new Error('Format tautan dokumen tidak valid. Gunakan tautan lengkap http:// atau https://');
  }
}

export function logAudit(
  user: AuthUser | null,
  aksi: string,
  entitas: string,
  entitasId: string | number,
  ringkasan: string,
  detail: Record<string, unknown> = {}
) {
  db.prepare(
    `INSERT INTO audit_trail (user_id, username, nama_lengkap, role, aksi, entitas, entitas_id, ringkasan, detail_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    user?.id ?? null,
    user?.username ?? 'sistem',
    user?.nama_lengkap ?? 'Sistem',
    user?.role ?? 'Administrator',
    aksi,
    entitas,
    String(entitasId),
    ringkasan,
    JSON.stringify(detail)
  );
}
