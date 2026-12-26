import { useEffect, useRef } from 'react';
import { apiFetch } from './api';

export interface RealtimeChangeEvent {
  revision: number;
  fingerprint?: string;
  entity: string;
  action: string;
  id?: string | number;
  actor?: string;
  timestamp: string;
  source: 'sse' | 'poll' | 'local' | 'broadcast';
}

const CHANNEL_NAME = 'sigap_tlbos_sync';
const EVENT_NAME = 'sigap:data-changed';
const SERVERLESS_SYNC_MS = 5000;

let active = false;
let lastSeenRevision = 0;
let lastSeenFingerprint = '';
let lastDispatchedKey = '';
let eventSource: EventSource | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let pollTimer: number | null = null;
let reconnectTimer: number | null = null;
let serverlessMode = false;

function dispatchChange(event: RealtimeChangeEvent) {
  if (typeof window === 'undefined') return;
  const rev = typeof event.revision === 'number' ? event.revision : 0;
  const fp = typeof event.fingerprint === 'string' ? event.fingerprint : '';

  const revMatches = rev > 0 && rev === lastSeenRevision;
  const fpMatches = !fp || fp === lastSeenFingerprint;
  if (event.source !== 'local' && revMatches && fpMatches) {
    return;
  }

  const dedupeKey = `${rev}:${fp}:${event.entity}:${event.action}:${event.id ?? ''}`;
  if (event.source !== 'local' && dedupeKey === lastDispatchedKey && revMatches) {
    return;
  }

  if (rev > 0) {
    lastSeenRevision = rev;
  }
  if (fp) {
    lastSeenFingerprint = fp;
  }
  lastDispatchedKey = dedupeKey;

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

async function checkRevisionNow() {
  if (!active || (typeof document !== 'undefined' && document.hidden)) return;
  try {
    const res = await apiFetch<{
      revision: number;
      fingerprint?: string;
      lastEvent?: {
        revision: number;
        fingerprint?: string;
        entity: string;
        action: string;
        id?: string | number;
        actor?: string;
        timestamp: string;
      } | null;
    }>('/sync/version');
    if (!active || !res || typeof res.revision !== 'number') return;
    const incomingFp = typeof res.fingerprint === 'string' ? res.fingerprint : '';

    if (lastSeenRevision === 0) {
      lastSeenRevision = res.revision;
      if (incomingFp) lastSeenFingerprint = incomingFp;
      return;
    }

    const revChanged = res.revision !== lastSeenRevision;
    const fpChanged = Boolean(incomingFp && lastSeenFingerprint && incomingFp !== lastSeenFingerprint);
    if (revChanged || fpChanged) {
      dispatchChange({
        revision: res.revision,
        fingerprint: incomingFp || undefined,
        entity: fpChanged && !revChanged ? '*' : res.lastEvent?.entity || '*',
        action: res.lastEvent?.action || 'update',
        id: res.lastEvent?.id,
        actor: res.lastEvent?.actor,
        timestamp: res.lastEvent?.timestamp || new Date().toISOString(),
        source: 'poll',
      });
    }
  } catch {
    // Transient check error ignored; next event/focus retry recovers automatically.
  }
}

function stopPolling() {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPollingFallback() {
  if (!active || pollTimer !== null || typeof window === 'undefined') return;
  pollTimer = window.setInterval(() => {
    void checkRevisionNow();
  }, SERVERLESS_SYNC_MS);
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
    const es = new EventSource('/api/events', { withCredentials: true });
    eventSource = es;

    es.addEventListener('sync', (raw) => {
      try {
        const payload = JSON.parse((raw as MessageEvent).data || '{}');
        const incomingFp = typeof payload.fingerprint === 'string' ? payload.fingerprint : '';
        if (typeof payload.revision === 'number') {
          if (lastSeenRevision === 0) {
            lastSeenRevision = payload.revision;
            if (incomingFp) lastSeenFingerprint = incomingFp;
          } else {
            const revChanged = payload.revision !== lastSeenRevision;
            const fpChanged = Boolean(incomingFp && lastSeenFingerprint && incomingFp !== lastSeenFingerprint);
            if (revChanged || fpChanged) {
              dispatchChange({
                revision: payload.revision,
                fingerprint: incomingFp || undefined,
                entity: fpChanged && !revChanged ? '*' : payload.lastEvent?.entity || '*',
                action: payload.lastEvent?.action || 'sync',
                id: payload.lastEvent?.id,
                actor: payload.lastEvent?.actor,
                timestamp: payload.lastEvent?.timestamp || new Date().toISOString(),
                source: 'sse',
              });
            }
          }
        }
        if (payload.mode === 'serverless') {
          serverlessMode = true;
          closeEventSource();
          startPollingFallback();
        } else {
          stopPolling();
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
            fingerprint: typeof payload.fingerprint === 'string' ? payload.fingerprint : undefined,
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
      // Keep sync alive via revision check if SSE drops behind proxies.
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
  window.addEventListener('focus', handleVisibilityOrOnline);
  window.addEventListener('sigap:local-mutation', handleLocalMutationEvent);

  connectEventSource();
  void checkRevisionNow();
}

export function stopRealtimeSync() {
  active = false;
  lastSeenRevision = 0;
  lastSeenFingerprint = '';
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
    window.removeEventListener('focus', handleVisibilityOrOnline);
    window.removeEventListener('sigap:local-mutation', handleLocalMutationEvent);
  }
}

/**
 * Subscribe a component to real-time server & cross-tab updates for specific entities.
 * Coalesces rapid bursts with a short debounce so views refresh cleanly without flickering.
 */
export function useRealtimeRefresh(entities: string[], onRefresh: () => void) {
  const callbackRef = useRef(onRefresh);
  const entitiesKey = entities.join(',');

  useEffect(() => {
    callbackRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const allowed = new Set(entitiesKey.split(',').filter(Boolean));
    let timer: number | null = null;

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

      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        timer = null;
        callbackRef.current();
      }, 200);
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
