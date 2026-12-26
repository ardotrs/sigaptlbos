import crypto from 'crypto';
import type { Request, Response } from 'express';
import { db } from './db.ts';

export interface DataChangeEvent {
  revision: number;
  fingerprint?: string;
  entity: string;
  action: string;
  id: string | number;
  actor?: string;
  timestamp: string;
}

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const sseClients = new Set<Response>();
const MAX_SSE_CLIENTS = 200;

let cachedRevision = 0;
let cachedFingerprint = '';
let cachedFingerprintAt = 0;
const FINGERPRINT_CACHE_MS = 2000;

function readRevisionFromDb(): number {
  try {
    const row = db
      .prepare("SELECT value FROM server_meta WHERE key = 'data_revision'")
      .get() as { value: string } | undefined;
    const parsed = row ? Number.parseInt(row.value, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  } catch {
    return Math.max(1, cachedRevision);
  }
}

export function getCurrentRevision(): number {
  // Always read from SQLite so updates across processes/workers are immediately visible.
  const rev = readRevisionFromDb();
  cachedRevision = rev;
  return rev;
}

export function getDataFingerprint(forceRefresh = false): string {
  const now = Date.now();
  if (!forceRefresh && cachedFingerprint && now - cachedFingerprintAt < FINGERPRINT_CACHE_MS) {
    return cachedFingerprint;
  }
  try {
    const row = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(updated_at), '') FROM lhp) AS lhp,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(updated_at), '') FROM temuan) AS temuan,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(updated_at), '') FROM rekomendasi) AS rek,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(status_validasi_dokumen), '') FROM tindak_lanjut) AS tl,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM telaah_verifikasi) AS telaah,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(status_persetujuan), '') FROM judgement) AS judg,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(updated_at), '') FROM tgr_bosp) AS tgr,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(SUM(CASE WHEN status_verifikasi = 'Terverifikasi' THEN jumlah_setor ELSE 0 END), 0) FROM tgr_setoran) AS tgr_set,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM referensi_sekolah) AS ref_sek,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM referensi_klasifikasi_temuan) AS ref_klas,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM pengaturan_sistem) AS setting,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM users) AS usr,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM audit_trail) AS aud`
      )
      .get() as Record<string, string> | undefined;
    const raw = row ? JSON.stringify(row) : 'empty';
    cachedFingerprint = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
    cachedFingerprintAt = now;
    return cachedFingerprint;
  } catch {
    return '';
  }
}

export function getLastDataEvent(): DataChangeEvent | null {
  try {
    const row = db
      .prepare("SELECT value FROM server_meta WHERE key = 'last_data_event'")
      .get() as { value: string } | undefined;
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value) as DataChangeEvent;
    if (typeof parsed?.revision === 'number' && typeof parsed?.entity === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function isPersistentRealtimeEnabled(): boolean {
  return !isServerless;
}

function broadcastEvent(eventName: string, payload: unknown) {
  if (sseClients.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    if (client.writableEnded || client.destroyed) {
      sseClients.delete(client);
      continue;
    }
    try {
      client.write(serialized);
    } catch {
      sseClients.delete(client);
    }
  }
}

export function emitDataChange(
  entity: string,
  action: string,
  id: string | number = 0,
  actor?: string
): DataChangeEvent {
  const timestamp = new Date().toISOString();
  const fingerprint = getDataFingerprint(true);
  let nextRevision = cachedRevision + 1;

  try {
    const tx = db.transaction(() => {
      const current = readRevisionFromDb();
      nextRevision = current + 1;
      const event: DataChangeEvent = {
        revision: nextRevision,
        fingerprint,
        entity,
        action,
        id,
        actor,
        timestamp,
      };
      const upsert = db.prepare(
        `INSERT INTO server_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      );
      upsert.run('data_revision', String(nextRevision));
      upsert.run('last_data_event', JSON.stringify(event));
      return event;
    });
    const event = tx();
    cachedRevision = event.revision;
    broadcastEvent('change', event);
    return event;
  } catch (err) {
    console.error('Failed to persist data revision event:', err);
    const fallback: DataChangeEvent = {
      revision: nextRevision,
      fingerprint,
      entity,
      action,
      id,
      actor,
      timestamp,
    };
    cachedRevision = nextRevision;
    broadcastEvent('change', fallback);
    return fallback;
  }
}

export function registerSseStream(req: Request, res: Response) {
  const currentRevision = getCurrentRevision();
  const fingerprint = getDataFingerprint();
  const lastEvent = getLastDataEvent();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  const initialPayload = {
    mode: isServerless ? 'serverless' : 'stream',
    revision: currentRevision,
    fingerprint,
    lastEvent,
    timestamp: new Date().toISOString(),
  };

  if (isServerless) {
    // Avoid holding open serverless invocations on Vercel; client switches to lightweight revision sync.
    res.write(`event: sync\ndata: ${JSON.stringify(initialPayload)}\n\n`);
    res.end();
    return;
  }

  if (sseClients.size >= MAX_SSE_CLIENTS) {
    res.status(503).json({ error: 'Batas koneksi pembaruan langsung tercapai.' });
    return;
  }

  res.flushHeaders?.();
  res.write(`retry: 3000\nevent: sync\ndata: ${JSON.stringify(initialPayload)}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write(': keepalive\n\n');
    } catch {
      cleanup();
    }
  }, 25000);
  heartbeat.unref?.();

  const cleanup = () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);
}

export function closeAllSseClients() {
  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // Ignore closed socket errors during shutdown
    }
  }
  sseClients.clear();
}
