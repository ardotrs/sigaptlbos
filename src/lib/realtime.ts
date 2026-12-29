import { useEffect, useRef, useState } from 'react';
import { apiFetch, getAuthToken } from './api';

export interface RealtimeChangeEvent {
  revision: number;
  entity: string;
  action: string;
  id?: string | number;
  actor?: string;
  timestamp: string;
  source: 'sse' | 'poll' | 'local' | 'broadcast';
}

export interface RealtimeStatusState {
  connected: boolean;
  syncing: boolean;
  mode: 'sse' | 'cloud-sync' | 'polling' | 'offline';
  storageMode?: 'turso' | 'local' | 'ephemeral-tmp';
  storagePersistent?: boolean;
  revision: number;
  lastSyncedAt: string | null;
}

const CHANNEL_NAME = 'sigap_tlbos_sync';
const EVENT_NAME = 'sigap:data-changed';
const STATUS_EVENT_NAME = 'sigap:realtime-status';
const SERVERLESS_ACTIVE_SYNC_MS = 2500;

let active = false;
let lastSeenRevision = 0;
let lastDispatchedKey = '';
let eventSource: EventSource | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let pollTimer: number | null = null;
let reconnectTimer: number | null = null;
let serverlessMode = false;

let statusState: RealtimeStatusState = {
  connected: false,
  syncing: false,
  mode: 'polling',
  revision: 0,
  lastSyncedAt: null,
};

function publishStatus(patch: Partial<RealtimeStatusState>) {
  statusState = { ...statusState, ...patch };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<RealtimeStatusState>(STATUS_EVENT_NAME, { detail: statusState }));
  }
}

function dispatchChange(event: RealtimeChangeEvent) {
  if (typeof window === 'undefined') return;
  const rev = typeof event.revision === 'number' ? event.revision : 0;

  if (event.source !== 'local' && rev > 0 && rev <= lastSeenRevision) {
    return;
  }

  const dedupeKey = `${rev}:${event.entity}:${event.action}:${event.id ?? ''}`;
  if (event.source !== 'local' && dedupeKey === lastDispatchedKey && rev === lastSeenRevision) {
    return;
  }

  if (rev > lastSeenRevision) {
    lastSeenRevision = rev;
  }
  lastDispatchedKey = dedupeKey;

  publishStatus({
    revision: lastSeenRevision,
    lastSyncedAt: new Date().toISOString(),
  });

  window.dispatchEvent(new CustomEvent<RealtimeChangeEvent>(EVENT_NAME, { detail: event }));
}

export function notifyLocalMutation(revision: number, path: string) {
  const cleanPath = path.split('?')[0].replace(/^\//, '');
  const segment = cleanPath.split('/')[0] || 'system';
  const entityMap: Record<string, string> = {
    lhp: 'lhp',
    temuan: 'temuan',
    rekomendasi: 'rekomendasi',
    'temuan-rekomendasi': 'temuan_rekomendasi',
    'tindak-lanjut': 'tindak_lanjut',
    telaah: 'telaah_verifikasi',
    judgement: 'judgement',
    tgr: 'tgr_bosp',
    users: 'users',
    'audit-trail': 'audit_trail',
    referensi: 'referensi',
    pengaturan: 'pengaturan',
    system: 'system',
  };
  const entity = entityMap[segment] || segment;
  const ev: RealtimeChangeEvent = {
    revision: revision > 0 ? revision : lastSeenRevision + 1,
    entity,
    action: 'mutate',
    timestamp: new Date().toISOString(),
    source: 'local',
  };
  dispatchChange(ev);
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage({ ...ev, source: 'broadcast' });
    } catch {
      // Ignore closed channel
    }
  }
}

export async function checkRevisionNow(force = false) {
  if (!active) return;
  if (!force && typeof document !== 'undefined' && document.hidden) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    publishStatus({ connected: false, syncing: false, mode: 'offline' });
    return;
  }

  publishStatus({ syncing: true });
  try {
    const res = await apiFetch<{
      revision: number;
      storageMode?: 'turso' | 'local' | 'ephemeral-tmp';
      storagePersistent?: boolean;
      realtimeTransport?: string;
      lastEvent?: {
        revision: number;
        entity: string;
        action: string;
        id?: string | number;
        actor?: string;
        timestamp: string;
      } | null;
    }>('/sync/version');

    if (!active || !res || typeof res.revision !== 'number') {
      publishStatus({ syncing: false });
      return;
    }

    const nextMode: RealtimeStatusState['mode'] =
      eventSource && eventSource.readyState === EventSource.OPEN
        ? 'sse'
        : res.storageMode === 'turso'
        ? 'cloud-sync'
        : 'polling';

    publishStatus({
      connected: true,
      syncing: false,
      mode: nextMode,
      storageMode: res.storageMode,
      storagePersistent: res.storagePersistent,
      revision: res.revision,
      lastSyncedAt: new Date().toISOString(),
    });

    if (lastSeenRevision === 0) {
      lastSeenRevision = res.revision;
      if (force) {
        window.dispatchEvent(
          new CustomEvent<RealtimeChangeEvent>(EVENT_NAME, {
            detail: {
              revision: res.revision,
              entity: '*',
              action: 'sync',
              timestamp: new Date().toISOString(),
              source: 'poll',
            },
          })
        );
      }
      return;
    }

    if (res.revision > lastSeenRevision) {
      dispatchChange({
        revision: res.revision,
        entity: res.lastEvent?.entity || '*',
        action: res.lastEvent?.action || 'update',
        id: res.lastEvent?.id,
        actor: res.lastEvent?.actor,
        timestamp: res.lastEvent?.timestamp || new Date().toISOString(),
        source: 'poll',
      });
    } else if (force) {
      window.dispatchEvent(
        new CustomEvent<RealtimeChangeEvent>(EVENT_NAME, {
          detail: {
            revision: res.revision,
            entity: '*',
            action: 'sync',
            timestamp: new Date().toISOString(),
            source: 'poll',
          },
        })
      );
    }
  } catch {
    publishStatus({
      connected: false,
      syncing: false,
      mode: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : statusState.mode,
    });
  }
}

function stopPolling() {
  if (pollTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPollingFallback() {
  if (!active || pollTimer !== null || typeof window === 'undefined') return;
  pollTimer = window.setInterval(() => {
    void checkRevisionNow();
  }, SERVERLESS_ACTIVE_SYNC_MS);
}

function closeEventSource() {
  if (eventSource) {
    try {
      eventSource.close();
    } catch {
      // Ignore close error
    }
    eventSource = null;
  }
}

function connectEventSource() {
  if (!active || serverlessMode || typeof window === 'undefined' || typeof EventSource === 'undefined') {
    startPollingFallback();
    return;
  }
  closeEventSource();

  try {
    const token = getAuthToken();
    const sseUrl = token ? `/api/events?token=${encodeURIComponent(token)}` : '/api/events';
    const es = new EventSource(sseUrl, { withCredentials: true });
    eventSource = es;

    es.addEventListener('sync', (raw) => {
      try {
        const payload = JSON.parse((raw as MessageEvent).data || '{}');
        if (typeof payload.revision === 'number') {
          if (lastSeenRevision === 0) {
            lastSeenRevision = payload.revision;
          } else if (payload.revision > lastSeenRevision) {
            dispatchChange({
              revision: payload.revision,
              entity: payload.lastEvent?.entity || '*',
              action: payload.lastEvent?.action || 'sync',
              id: payload.lastEvent?.id,
              actor: payload.lastEvent?.actor,
              timestamp: payload.lastEvent?.timestamp || new Date().toISOString(),
              source: 'sse',
            });
          }
        }
        if (payload.mode === 'serverless') {
          serverlessMode = true;
          closeEventSource();
          publishStatus({
            connected: true,
            syncing: false,
            mode: payload.storageMode === 'turso' ? 'cloud-sync' : 'polling',
            storageMode: payload.storageMode,
            storagePersistent: payload.storagePersistent,
            revision: lastSeenRevision,
            lastSyncedAt: new Date().toISOString(),
          });
          startPollingFallback();
        } else {
          stopPolling();
          publishStatus({
            connected: true,
            syncing: false,
            mode: 'sse',
            storageMode: payload.storageMode,
            storagePersistent: payload.storagePersistent,
            revision: lastSeenRevision,
            lastSyncedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener('change', (raw) => {
      try {
        const payload = JSON.parse((raw as MessageEvent).data || '{}');
        if (typeof payload.revision === 'number') {
          dispatchChange({
            revision: payload.revision,
            entity: String(payload.entity || '*'),
            action: String(payload.action || 'update'),
            id: payload.id,
            actor: payload.actor,
            timestamp: payload.timestamp || new Date().toISOString(),
            source: 'sse',
          });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.onerror = () => {
      if (!active) return;
      startPollingFallback();
      if (es.readyState === EventSource.CLOSED) {
        closeEventSource();
        if (reconnectTimer === null && !serverlessMode) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            if (active && !serverlessMode) connectEventSource();
          }, 5000);
        }
      }
    };
  } catch {
    startPollingFallback();
  }
}

function handleVisibilityOrOnline() {
  if (!active) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    publishStatus({ connected: false, mode: 'offline' });
    return;
  }
  if (typeof document !== 'undefined' && document.hidden) return;
  void checkRevisionNow();
  if (!serverlessMode && !eventSource) {
    connectEventSource();
  }
}

function handleLocalMutationEvent(raw: Event) {
  const detail = (raw as CustomEvent<{ revision?: number; path?: string }>).detail;
  if (detail && typeof detail.revision === 'number' && typeof detail.path === 'string') {
    notifyLocalMutation(detail.revision, detail.path);
  }
}

export function startRealtimeSync() {
  if (active || typeof window === 'undefined') return;
  active = true;
  serverlessMode = false;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
      broadcastChannel.onmessage = (msg) => {
        const data = msg?.data as RealtimeChangeEvent | undefined;
        if (data && typeof data.revision === 'number' && data.entity) {
          dispatchChange({ ...data, source: 'broadcast' });
        }
      };
    } catch {
      broadcastChannel = null;
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityOrOnline);
  window.addEventListener('online', handleVisibilityOrOnline);
  window.addEventListener('offline', handleVisibilityOrOnline);
  window.addEventListener('focus', handleVisibilityOrOnline);
  window.addEventListener('sigap:local-mutation', handleLocalMutationEvent);

  connectEventSource();
  void checkRevisionNow();
}

export function stopRealtimeSync() {
  active = false;
  lastSeenRevision = 0;
  lastDispatchedKey = '';
  closeEventSource();
  stopPolling();
  if (reconnectTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (broadcastChannel) {
    try {
      broadcastChannel.close();
    } catch {
      // Ignore close error
    }
    broadcastChannel = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', handleVisibilityOrOnline);
    window.removeEventListener('offline', handleVisibilityOrOnline);
    window.removeEventListener('focus', handleVisibilityOrOnline);
    window.removeEventListener('sigap:local-mutation', handleLocalMutationEvent);
  }
}

export function useRealtimeStatus(): RealtimeStatusState {
  const [status, setStatus] = useState<RealtimeStatusState>(statusState);

  useEffect(() => {
    setStatus(statusState);
    const handler = (raw: Event) => {
      const detail = (raw as CustomEvent<RealtimeStatusState>).detail;
      if (detail) setStatus(detail);
    };
    window.addEventListener(STATUS_EVENT_NAME, handler);
    return () => window.removeEventListener(STATUS_EVENT_NAME, handler);
  }, []);

  return status;
}

/**
 * Subscribe a component to real-time server & cross-tab updates for specific entities.
 * Coalesces rapid bursts with a short debounce so views refresh cleanly without flickering.
 */
export function useRealtimeRefresh(entities: string[], onRefresh: (ev?: RealtimeChangeEvent) => void) {
  const callbackRef = useRef(onRefresh);
  const entitiesKey = entities.join(',');

  useEffect(() => {
    callbackRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const allowed = new Set(entitiesKey.split(',').filter(Boolean));
    let timer: number | null = null;
    let latestEvent: RealtimeChangeEvent | undefined;

    const handler = (raw: Event) => {
      const ev = (raw as CustomEvent<RealtimeChangeEvent>).detail;
      if (!ev) return;
      const matches =
        allowed.size === 0 ||
        allowed.has('*') ||
        ev.entity === '*' ||
        ev.entity === 'system' ||
        allowed.has(ev.entity);
      if (!matches) return;

      latestEvent = ev;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        timer = null;
        callbackRef.current(latestEvent);
      }, 180);
    };

    window.addEventListener(EVENT_NAME, handler);
    return () => {
      window.removeEventListener(EVENT_NAME, handler);
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, [entitiesKey]);
}
