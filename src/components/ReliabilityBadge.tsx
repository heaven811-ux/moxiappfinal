import React from 'react';
import { getReliabilitySemaphore } from '../types/motoya';

export function ReliabilityBadge({
  ratingAvg,
  label,
  compact = false,
}: {
  ratingAvg?: number | null;
  label?: string;
  compact?: boolean;
}) {
  const sem = getReliabilitySemaphore(ratingAvg);
  const avg = typeof ratingAvg === 'number' && Number.isFinite(ratingAvg) ? ratingAvg : 5.0;
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-xl border-2 ${sem.borderColor} ${sem.bgColor} ${sem.textColor} ${sem.glowClass} font-black tracking-wide shrink-0 ${
        compact ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm'
      }`}
      title={`${sem.label} · ${avg.toFixed(1)} ⭐`}
    >
      <span
        aria-hidden="true"
        className={`rounded-full shrink-0 ${sem.dotClass} ${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'}`}
      />
      <span className="font-mono-tabular">{avg.toFixed(1)}⭐</span>
      <span className="uppercase">{label || sem.label}</span>
    </span>
  );
}

export function ReliabilityNameTag({
  name,
  ratingAvg,
  className = '',
  compact = false,
}: {
  name: string;
  ratingAvg?: number | null;
  className?: string;
  compact?: boolean;
}) {
  const sem = getReliabilitySemaphore(ratingAvg);
  const avg = typeof ratingAvg === 'number' && Number.isFinite(ratingAvg) ? ratingAvg : 5.0;
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-2xl border-2 ${sem.borderColor} ${sem.bgColor} ${sem.textColor} ${sem.glowClass} max-w-full ${
        compact ? 'px-2.5 py-1 text-xs sm:text-sm' : 'px-3.5 py-1.5 text-sm sm:text-base'
      } font-extrabold ${className}`}
      title={`${sem.label} · ${avg.toFixed(1)} ⭐`}
    >
      <span
        aria-hidden="true"
        className={`rounded-full shrink-0 ${sem.dotClass} ${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'}`}
      />
      <span className="truncate font-extrabold">{name}</span>
      <span
        className={`rounded-lg font-black uppercase tracking-wider shrink-0 whitespace-nowrap ${
          sem.pillClass
        } ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}
      >
        {sem.label}
      </span>
    </span>
  );
}

