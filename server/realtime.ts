import type { Request, Response } from 'express';
import { db, getStorageStatus } from './db.ts';

export interface DataChangeEvent {
  revision: number;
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

async function readSyncStateFromDb(): Promise<{
  revision: number;
  lastEvent: DataChangeEvent | null;
}> {
  try {
    const rows = await db.all<{ key: string; value: string }>(
      "SELECT key, value FROM server_meta WHERE key IN ('data_revision', 'last_data_event')"
    );
    let revision = Math.max(1, cachedRevision);
    let lastEvent: DataChangeEvent | null = null;
    for (const row of rows) {
      if (row.key === 'data_revision') {
        const parsed = Number.parseInt(row.value, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          revision = parsed;
        }
      } else if (row.key === 'last_data_event' && row.value) {
        try {
          const parsed = JSON.parse(row.value) as DataChangeEvent;
          if (typeof parsed?.revision === 'number' && typeof parsed?.entity === 'string') {
            lastEvent = parsed;
          }
        } catch {
          // Ignore malformed event JSON
        }
      }
    }
    cachedRevision = revision;
    return { revision, lastEvent };
  } catch {
    return { revision: Math.max(1, cachedRevision), lastEvent: null };
  }
}

export async function getCurrentRevision(): Promise<number> {
  const { revision } = await readSyncStateFromDb();
  return revision;
}

export async function getSyncSnapshot() {
  const { revision, lastEvent } = await readSyncStateFromDb();
  const storage = getStorageStatus();
  return {
    revision,
    lastEvent,
    storageMode: storage.mode,
    storagePersistent: storage.persistent,
    realtimeTransport: isServerless ? 'serverless-sync' : 'sse',
    timestamp: new Date().toISOString(),
  };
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

export async function emitDataChange(
  entity: string,
  action: string,
  id: string | number = 0,
  actor?: string
): Promise<DataChangeEvent> {
  const timestamp = new Date().toISOString();
  let nextRevision = cachedRevision + 1;

  try {
    const event = await db.transaction(async (tx) => {
      const row = await tx.get<{ value: string }>(
        "SELECT value FROM server_meta WHERE key = 'data_revision'"
      );
      const current = row ? Number.parseInt(row.value, 10) : 0;
      nextRevision = (Number.isFinite(current) && current > 0 ? current : 1) + 1;

      const ev: DataChangeEvent = {
        revision: nextRevision,
        entity,
        action,
        id,
        actor,
        timestamp,
      };

      const upsertSql = `INSERT INTO server_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      await tx.run(upsertSql, 'data_revision', String(nextRevision));
      await tx.run(upsertSql, 'last_data_event', JSON.stringify(ev));
      return ev;
    });

    cachedRevision = event.revision;
    broadcastEvent('change', event);
    return event;
  } catch (err) {
    console.error('Failed to persist data revision event:', err);
    const fallback: DataChangeEvent = {
      revision: nextRevision,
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

export async function registerSseStream(req: Request, res: Response) {
  const snapshot = await getSyncSnapshot();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  const initialPayload = {
    mode: isServerless ? 'serverless' : 'stream',
    revision: snapshot.revision,
    lastEvent: snapshot.lastEvent,
    storageMode: snapshot.storageMode,
    storagePersistent: snapshot.storagePersistent,
    timestamp: snapshot.timestamp,
  };

  if (isServerless) {
    res.write(`event: sync\ndata: ${JSON.stringify(initialPayload)}\n\n`);
    res.end();
    return;
  }

  if (sseClients.size >= MAX_SSE_CLIENTS) {
    res.status(503).json({ error: 'Batas koneksi pembaruan langsung tercapai.' });
    return;
  }

  res.flushHeaders?.();
  res.write(`retry: 2500\nevent: sync\ndata: ${JSON.stringify(initialPayload)}\n\n`);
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
