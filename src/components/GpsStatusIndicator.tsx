import React from 'react';
import { AlertCircle, Navigation, RefreshCw } from 'lucide-react';
import type { ContinuousGpsStatus } from '../lib/useContinuousGps';

interface GpsStatusIndicatorProps {
  status: ContinuousGpsStatus;
  accuracyMeters: number | null;
  onRetry: () => void;
  syncNote?: string;
  compact?: boolean;
}

export function GpsStatusIndicator({
  status,
  accuracyMeters,
  onRetry,
  syncNote,
  compact = false,
}: GpsStatusIndicatorProps) {
  if (status === 'active') {
    const accuracyLabel =
      typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)
        ? `Precisión: ${accuracyMeters}m`
        : 'Precisión: alta';
    return (
      <div
        className={`rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center justify-between gap-2 ${
          compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
          </span>
          <Navigation className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span className="font-bold truncate">
            GPS Activo ({accuracyLabel})
          </span>
        </div>
        {syncNote && (
          <span className="text-[10px] font-medium text-emerald-700 shrink-0 hidden sm:inline">
            {syncNote}
          </span>
        )}
      </div>
    );
  }

  if (status === 'denied' || status === 'error') {
    const isDenied = status === 'denied';
    return (
      <div
        role="alert"
        className={`rounded-xl border flex items-center justify-between gap-2.5 ${
          isDenied
            ? 'bg-red-50 border-red-200 text-red-800'
            : 'bg-amber-50 border-amber-200 text-amber-900'
        } ${compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertCircle
            className={`w-4 h-4 shrink-0 ${isDenied ? 'text-red-600' : 'text-amber-700'}`}
          />
          <span className="font-semibold truncate">
            {isDenied
              ? 'Permiso GPS bloqueado en el navegador'
              : 'Señal GPS no disponible o sin respuesta'}
          </span>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="px-2.5 py-1 rounded-lg bg-[#111827] text-[#FACC15] hover:bg-black font-bold text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          Reintentar GPS
        </button>
      </div>
    );
  }

  if (status === 'unsupported') {
    return (
      <div
        className={`rounded-xl bg-slate-100 border border-slate-200 text-slate-600 flex items-center gap-2 ${
          compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
        }`}
      >
        <Navigation className="w-3.5 h-3.5 shrink-0" />
        <span>Navegador sin sensor GPS</span>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl bg-[#FFFBEB] border border-[#FEF08A] text-[#111827] flex items-center justify-between gap-2 ${
        compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Navigation className="w-3.5 h-3.5 text-[#111827] animate-pulse shrink-0" />
        <span className="font-medium truncate">Conectando GPS de alta precisión...</span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="text-[11px] font-bold text-[#111827] underline hover:opacity-75 shrink-0 cursor-pointer"
      >
        Reintentar
      </button>
    </div>
  );
}
