import { AlertCircle, CheckCircle2, Clock, MinusCircle, ShieldAlert } from 'lucide-react';
import type { JudgementStatus, TgrStatus } from '../types';

export function JudgementBadge({ status }: { status: JudgementStatus | string }) {
  if (status === 'Sesuai dengan rekomendasi') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-800 bg-green-100 border border-green-300 px-2 py-0.5 rounded">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Sesuai Rekomendasi</span>
      </span>
    );
  }
  if (status === 'Belum sesuai dan masih dalam proses tindak lanjut') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-yellow-800 bg-yellow-100 border border-yellow-300 px-2 py-0.5 rounded">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Dalam Proses</span>
      </span>
    );
  }
  if (status === 'Tidak dapat ditindaklanjuti') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 bg-blue-100 border border-blue-300 px-2 py-0.5 rounded">
        <MinusCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Tidak Dapat Ditindaklanjuti</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800 bg-red-100 border border-red-300 px-2 py-0.5 rounded">
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      <span>Belum Ditindaklanjuti</span>
    </span>
  );
}

export function EvidenceStatusBadge({ status }: { status: string }) {
  if (status === 'Tervalidasi' || status === 'Terverifikasi' || status === 'Disetujui') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (status === 'Perlu Perbaikan' || status === 'Menunggu Telaah' || status === 'Menunggu Verifikasi' || status === 'Menunggu Persetujuan') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (status === 'Ditolak') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  return <span className="text-xs text-slate-600">{status}</span>;
}

export function TgrStatusBadge({ status }: { status: TgrStatus }) {
  if (status === 'Lunas') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Lunas</span>
      </span>
    );
  }
  if (status === 'Sebagian') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Sebagian/Cicil</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      <span>Belum Dibayar</span>
    </span>
  );
}
