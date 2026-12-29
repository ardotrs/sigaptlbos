import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Radio, X } from 'lucide-react';
import type { RealtimeChangeEvent } from '../lib/realtime';

export type ToastTone = 'success' | 'error' | 'info' | 'realtime';

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  message?: string;
}

interface ToastContextValue {
  showToast: (opts: { tone?: ToastTone; title: string; message?: string; durationMs?: number }) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

const ENTITY_LABELS: Record<string, string> = {
  lhp: 'Database LHP',
  temuan: 'Temuan Pengawasan',
  rekomendasi: 'Rekomendasi',
  temuan_rekomendasi: 'Temuan & Rekomendasi',
  tindak_lanjut: 'Tindak Lanjut',
  telaah_verifikasi: 'Telaah & Verifikasi',
  judgement: 'Judgement Pemeriksa',
  tgr_bosp: 'Monitoring TGR BOSP',
  tgr_setoran: 'Setoran TGR BOSP',
  referensi: 'Referensi Sistem',
  pengaturan: 'Pengaturan Sistem',
  users: 'Manajemen Pengguna',
  system: 'Sistem',
};

let nextToastId = 1;

export function ToastProvider({ children, enabled = true }: { children: React.ReactNode; enabled?: boolean }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({
      tone = 'info',
      title,
      message,
      durationMs = 4000,
    }: {
      tone?: ToastTone;
      title: string;
      message?: string;
      durationMs?: number;
    }) => {
      const id = nextToastId++;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, message }]);
      if (durationMs > 0 && typeof window !== 'undefined') {
        window.setTimeout(() => dismiss(id), durationMs);
      }
    },
    [dismiss]
  );

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let lastRealtimeToastAt = 0;

    const handleRemoteChange = (raw: Event) => {
      const ev = (raw as CustomEvent<RealtimeChangeEvent>).detail;
      if (!ev || ev.source === 'local' || ev.action === 'sync') return;
      if (!ev.actor) return;
      const now = Date.now();
      if (now - lastRealtimeToastAt < 2200) return;
      lastRealtimeToastAt = now;

      const entityLabel = ENTITY_LABELS[ev.entity] || ev.entity;
      showToast({
        tone: 'realtime',
        title: `Pembaruan Langsung · ${entityLabel}`,
        message: `Data disinkronkan setelah diperbarui oleh ${ev.actor}.`,
        durationMs: 3600,
      });
    };

    window.addEventListener('sigap:data-changed', handleRemoteChange);
    return () => window.removeEventListener('sigap:data-changed', handleRemoteChange);
  }, [enabled, showToast]);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="no-print fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-full max-w-sm px-4 sm:px-0 pointer-events-none"
        >
          {toasts.map((t) => {
            const borderClass =
              t.tone === 'success'
                ? 'border-emerald-200'
                : t.tone === 'error'
                ? 'border-red-200'
                : t.tone === 'realtime'
                ? 'border-blue-200'
                : 'border-slate-200';
            const iconWrapClass =
              t.tone === 'success'
                ? 'bg-emerald-100 text-emerald-700'
                : t.tone === 'error'
                ? 'bg-red-100 text-red-700'
                : t.tone === 'realtime'
                ? 'bg-blue-100 text-blue-700'
                : 'bg-slate-100 text-slate-700';

            return (
              <div
                key={t.id}
                role="status"
                className={`pointer-events-auto relative bg-white/95 backdrop-blur-md border ${borderClass} shadow-lg shadow-slate-900/10 rounded-xl p-3.5 pr-9 flex items-start gap-3 transition-all`}
              >
                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${iconWrapClass}`}>
                  {t.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : t.tone === 'error' ? (
                    <AlertCircle className="w-4 h-4" />
                  ) : t.tone === 'realtime' ? (
                    <Radio className="w-4 h-4" />
                  ) : (
                    <Info className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 leading-snug">{t.title}</p>
                  {t.message && <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">{t.message}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(t.id)}
                  aria-label="Tutup notifikasi"
                  className="absolute top-2.5 right-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}
