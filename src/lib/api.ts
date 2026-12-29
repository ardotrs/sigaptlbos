import type { AuthUser, UserRole } from '../types';

const TOKEN_STORAGE_KEY = 'sigap_tlbos_token';

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const localTok = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (localTok) return localTok;
  } catch {
    // Ignore localStorage error
  }
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

let inMemoryToken: string | null = readStoredToken();

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== TOKEN_STORAGE_KEY) return;
    inMemoryToken = event.newValue;
    if (!event.newValue) {
      window.dispatchEvent(new CustomEvent('sigap:external-logout'));
    }
  });
}

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  isTransient: boolean;

  constructor(message: string, status: number, options?: { code?: string; isTransient?: boolean }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options?.code;
    this.isTransient = Boolean(options?.isTransient);
  }
}

const TRANSIENT_STATUS_CODES = new Set([502, 503, 504]);

function isConfirmedSessionExpiry(path: string, status: number, isJson: boolean, code?: string): boolean {
  if (status !== 401 || !isJson) return false;
  if (path === '/auth/login' || path === '/auth/bootstrap' || path.startsWith('/auth/status')) {
    return false;
  }
  if (code === 'TRANSIENT') return false;
  return true;
}

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = options.signal ? null : new AbortController();
  const timeoutId = controller ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...options,
      signal: options.signal ?? controller?.signal,
    });
  } finally {
    if (timeoutId !== null) {
      globalThis.clearTimeout(timeoutId);
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD';
  const maxAttempts = canRetry ? 2 : 1;

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  const requestStartToken = inMemoryToken;
  if (requestStartToken) {
    headers.set('Authorization', `Bearer ${requestStartToken}`);
  }

  let res: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetchWithTimeout(
        `/api${path}`,
        { ...options, headers, credentials: options.credentials ?? 'same-origin' },
        25000
      );
      if (TRANSIENT_STATUS_CODES.has(res.status) && attempt < maxAttempts) {
        await delay(700);
        continue;
      }
      break;
    } catch (err: any) {
      lastError = err;
      if (attempt < maxAttempts && !options.signal?.aborted) {
        await delay(700);
        continue;
      }
      if (err?.name === 'AbortError') {
        throw new ApiError(
          'Permintaan ke server melebihi batas waktu. Silakan coba beberapa saat lagi.',
          504,
          { code: 'TIMEOUT', isTransient: true }
        );
      }
      throw new ApiError(
        'Koneksi ke server terputus sementara. Periksa jaringan Anda lalu coba lagi.',
        0,
        { code: 'NETWORK_ERROR', isTransient: true }
      );
    }
  }

  if (!res) {
    const err = lastError as any;
    throw new ApiError(
      err?.message || 'Gagal menghubungi server sementara.',
      0,
      { code: 'NETWORK_ERROR', isTransient: true }
    );
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  const errorCode = typeof data?.code === 'string' ? data.code : undefined;

  if (!res.ok) {
    const tokenStillCurrent = requestStartToken === inMemoryToken;
    if (tokenStillCurrent && isConfirmedSessionExpiry(path, res.status, isJson, errorCode)) {
      setAuthToken(null);
      if (typeof window !== 'undefined' && !path.startsWith('/auth/')) {
        window.dispatchEvent(
          new CustomEvent('sigap:unauthorized', {
            detail: {
              message: data?.error || 'Sesi berakhir. Silakan masuk kembali.',
              code: errorCode,
            },
          })
        );
      }
      throw new ApiError(data?.error || 'Sesi berakhir. Silakan masuk kembali.', 401, {
        code: errorCode,
        isTransient: false,
      });
    }
    if (res.status === 404 && (path.startsWith('/auth/') || !isJson)) {
      throw new ApiError(
        'Layanan login backend tidak ditemukan (404). Pastikan aplikasi dijalankan dengan server Node.js (npm start), bukan hosting statis saja.',
        404,
        { code: 'BACKEND_NOT_FOUND', isTransient: false }
      );
    }
    const isTransient = res.status >= 500 || TRANSIENT_STATUS_CODES.has(res.status);
    throw new ApiError(
      data?.error ||
        (isTransient
          ? `Server sedang sibuk atau memulai ulang (${res.status}). Silakan coba beberapa saat lagi.`
          : `Permintaan gagal (${res.status})`),
      res.status,
      { code: errorCode, isTransient }
    );
  }
  if (!isJson) {
    throw new ApiError(
      'Respon server tidak sesuai (bukan API JSON). Pastikan server backend Node.js aktif dan rute /api diarahkan ke backend.',
      502,
      { code: 'INVALID_RESPONSE', isTransient: true }
    );
  }
  const revisionHeader = res.headers.get('X-Sigap-Revision');
  if (method !== 'GET' && method !== 'HEAD' && revisionHeader && !path.startsWith('/auth/')) {
    const revNum = Number.parseInt(revisionHeader, 10);
    if (Number.isFinite(revNum) && revNum > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('sigap:local-mutation', { detail: { revision: revNum, path } })
      );
    }
  }
  return data as T;
}

export function formatRupiah(amount: number | null | undefined): string {
  const val = Number(amount ?? 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(val);
}

export function formatDateId(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function getSafeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate =
    !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function canManageDatabase(role?: UserRole): boolean {
  return role === 'Administrator' || role === 'Pengelola Evaluasi dan Pelaporan';
}

export function canSubmitTindakLanjut(role?: UserRole): boolean {
  return (
    role === 'Administrator' ||
    role === 'Pengelola Evaluasi dan Pelaporan' ||
    role === 'Tim Pemeriksa/Verifikator'
  );
}

export function canVerifyAndJudge(role?: UserRole): boolean {
  return role === 'Administrator' || role === 'Tim Pemeriksa/Verifikator';
}

export function canApproveJudgement(role?: UserRole): boolean {
  return role === 'Administrator' || role === 'Pimpinan/Reviewer';
}

export function isAdmin(user?: AuthUser | null): boolean {
  return user?.role === 'Administrator';
}

export const KABUPATEN_SULTRA = [
  'Kota Kendari',
  'Kota Baubau',
  'Kab. Konawe',
  'Kab. Konawe Selatan',
  'Kab. Konawe Utara',
  'Kab. Konawe Kepulauan',
  'Kab. Kolaka',
  'Kab. Kolaka Timur',
  'Kab. Kolaka Utara',
  'Kab. Bombana',
  'Kab. Muna',
  'Kab. Muna Barat',
  'Kab. Buton',
  'Kab. Buton Selatan',
  'Kab. Buton Tengah',
  'Kab. Buton Utara',
  'Kab. Wakatobi',
];
