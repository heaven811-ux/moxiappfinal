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
      className={`inline-flex items-center gap-1 rounded-xl border-2 ${sem.borderColor} ${sem.bgColor} ${sem.textColor} font-extrabold shadow-xs shrink-0 ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs'
      }`}
      title={`${sem.label} · ${avg.toFixed(1)} ⭐`}
    >
      <span aria-hidden="true">{sem.emoji}</span>
      <span className="font-mono-tabular">{avg.toFixed(1)}⭐</span>
      <span>{label || sem.label}</span>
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
      className={`inline-flex items-center gap-1.5 rounded-xl border-2 ${sem.borderColor} ${sem.bgColor} ${sem.textColor} max-w-full ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-sm'
      } font-bold ${className}`}
      title={`${sem.label} · ${avg.toFixed(1)} ⭐`}
    >
      <span aria-hidden="true" className="shrink-0">
        {sem.emoji}
      </span>
      <span className="truncate">{name}</span>
      <span className="text-[10px] font-extrabold opacity-90 shrink-0 whitespace-nowrap">
        {sem.label}
      </span>
    </span>
  );
}
