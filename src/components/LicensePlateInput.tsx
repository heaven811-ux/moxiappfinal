import React from 'react';
import { Play } from 'lucide-react';
import { BLUEPRINT_LIMITS, normalizePlate } from '../types/motoya';

interface LicensePlateInputProps {
  value: string;
  onChange: (plate: string) => void;
  onSubmit: () => void;
  loading?: boolean;
  disabled?: boolean;
  submitLabel?: string;
  autoFocus?: boolean;
}

export function LicensePlateInput({
  value,
  onChange,
  onSubmit,
  loading = false,
  disabled = false,
  submitLabel = 'Validar placa e iniciar viaje',
  autoFocus = false,
}: LicensePlateInputProps) {
  const clean = normalizePlate(value);
  const isValidFormat = BLUEPRINT_LIMITS.PLATE_REGEX.test(clean);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && isValidFormat && !loading && !disabled) {
      onSubmit();
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl bg-[#111827] p-4 text-white">
        <div className="flex items-center justify-between text-xs text-slate-400 mb-2.5">
          <span>Placa de la motocicleta</span>
          <span>5 a 8 caracteres</span>
        </div>

        <div className="rounded-xl bg-[#FACC15] border-2 border-[#111827] p-1.5 shadow-inner">
          <div className="border-2 border-[#111827]/80 rounded-lg px-3 py-1.5 flex items-center justify-between gap-3">
            <input
              type="text"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoFocus={autoFocus}
              spellCheck={false}
              maxLength={BLUEPRINT_LIMITS.PLATE_MAX}
              value={clean}
              onChange={(e) => onChange(normalizePlate(e.target.value))}
              onKeyDown={handleKeyDown}
              placeholder="ABC12D"
              aria-label="Ingresa la placa de la moto"
              disabled={disabled}
              className="w-full bg-transparent text-center font-mono-tabular text-3xl font-bold tracking-[0.22em] text-[#111827] placeholder:text-[#111827]/30 focus:outline-none uppercase"
            />
          </div>
          <div className="text-center text-[10px] font-semibold tracking-[0.26em] text-[#111827]/80 pt-1 uppercase">
            Moxi · Moto-Taxi Registrado
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onSubmit}
        disabled={!isValidFormat || loading || disabled}
        className="w-full min-h-[50px] px-6 py-3.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm sm:text-base hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-400 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
      >
        <Play className="w-4 h-4 fill-current" />
        {loading ? 'Validando placa en Supabase...' : submitLabel}
      </button>
    </div>
  );
}
