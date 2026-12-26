import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Lock,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_OFFICIAL_TARIFF,
  formatCop,
  formatDuration,
  getBogotaSurchargeStatus,
  type OfficialTariffConfig,
  type RideSession,
} from '../types/motoya';
import { fetchOfficialTariff, fetchRideHistory } from '../lib/supabaseService';
import { updateAdminOfficialTariff } from '../lib/kycClient';

interface TariffsViewProps {
  isAdmin?: boolean;
  onTariffUpdated?: () => Promise<void> | void;
  isNightMode?: boolean;
}

export function TariffsView({ isAdmin = false, onTariffUpdated, isNightMode = false }: TariffsViewProps) {
  const [tariff, setTariff] = useState<OfficialTariffConfig>(DEFAULT_OFFICIAL_TARIFF);
  const [loading, setLoading] = useState<boolean>(true);
  const [motoMinFareInput, setMotoMinFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.minimumFare)
  );
  const [motoBaseFareInput, setMotoBaseFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.baseFare)
  );
  const [motoRatePerKmInput, setMotoRatePerKmInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerKm)
  );
  const [motoRatePerMinuteInput, setMotoRatePerMinuteInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerMinute)
  );
  const [motoNightSurchargeInput, setMotoNightSurchargeInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.nightSurcharge)
  );

  const [carMinFareInput, setCarMinFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.minimumFare)
  );
  const [carBaseFareInput, setCarBaseFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.baseFare)
  );
  const [carRatePerKmInput, setCarRatePerKmInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.ratePerKm)
  );
  const [carRatePerMinuteInput, setCarRatePerMinuteInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.ratePerMinute)
  );
  const [carNightSurchargeInput, setCarNightSurchargeInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.nightSurcharge)
  );

  const [wompiCutoffInput, setWompiCutoffInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop)
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadTariff = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const current = await fetchOfficialTariff();
      setTariff(current);
      const moto = current.motoTariff ?? DEFAULT_OFFICIAL_TARIFF.motoTariff;
      const car = current.carTaxiTariff ?? DEFAULT_OFFICIAL_TARIFF.carTaxiTariff;
      setMotoMinFareInput(String(moto.minimumFare));
      setMotoBaseFareInput(String(moto.baseFare));
      setMotoRatePerKmInput(String(moto.ratePerKm));
      setMotoRatePerMinuteInput(String(moto.ratePerMinute));
      setMotoNightSurchargeInput(String(moto.nightSurcharge));
      setCarMinFareInput(String(car.minimumFare));
      setCarBaseFareInput(String(car.baseFare));
      setCarRatePerKmInput(String(car.ratePerKm));
      setCarRatePerMinuteInput(String(car.ratePerMinute));
      setCarNightSurchargeInput(String(car.nightSurcharge));
      setWompiCutoffInput(String(current.wompiCutoffCop ?? DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop));
    } catch {
      // Keep current tariff state on transient error
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadTariff();
  }, [loadTariff]);

  const parsedCutoff = wompiCutoffInput.trim() === '' ? NaN : Math.round(Number(wompiCutoffInput));
  const surchargeStatus = getBogotaSurchargeStatus();

  const handleSaveOfficialTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setFeedback(null);

    const motoScheme = {
      minimumFare: Math.round(Number(motoMinFareInput) || 0),
      baseFare: Math.round(Number(motoBaseFareInput) || 0),
      ratePerKm: Math.round(Number(motoRatePerKmInput) || 0),
      ratePerMinute: Math.round(Number(motoRatePerMinuteInput) || 0),
      nightSurcharge: Math.round(Number(motoNightSurchargeInput) || 0),
    };
    const carScheme = {
      minimumFare: Math.round(Number(carMinFareInput) || 0),
      baseFare: Math.round(Number(carBaseFareInput) || 0),
      ratePerKm: Math.round(Number(carRatePerKmInput) || 0),
      ratePerMinute: Math.round(Number(carRatePerMinuteInput) || 0),
      nightSurcharge: Math.round(Number(carNightSurchargeInput) || 0),
    };

    for (const [label, scheme] of [
      ['Moto', motoScheme],
      ['Carro / Taxi', carScheme],
    ] as const) {
      if (
        scheme.minimumFare < BLUEPRINT_LIMITS.MIN_FARE_MIN ||
        scheme.minimumFare > BLUEPRINT_LIMITS.MIN_FARE_MAX
      ) {
        setFeedback({
          type: 'error',
          message: `${label}: la tarifa mínima debe estar entre ${formatCop(BLUEPRINT_LIMITS.MIN_FARE_MIN)} y ${formatCop(BLUEPRINT_LIMITS.MIN_FARE_MAX)}.`,
        });
        return;
      }
      if (
        scheme.baseFare < BLUEPRINT_LIMITS.BASE_FARE_MIN ||
        scheme.baseFare > BLUEPRINT_LIMITS.BASE_FARE_MAX
      ) {
        setFeedback({
          type: 'error',
          message: `${label}: el arranque/base debe estar entre ${formatCop(BLUEPRINT_LIMITS.BASE_FARE_MIN)} y ${formatCop(BLUEPRINT_LIMITS.BASE_FARE_MAX)}.`,
        });
        return;
      }
      if (
        scheme.ratePerKm < BLUEPRINT_LIMITS.RATE_PER_KM_MIN ||
        scheme.ratePerKm > BLUEPRINT_LIMITS.RATE_PER_KM_MAX
      ) {
        setFeedback({
          type: 'error',
          message: `${label}: el valor por kilómetro debe estar entre ${formatCop(BLUEPRINT_LIMITS.RATE_PER_KM_MIN)} y ${formatCop(BLUEPRINT_LIMITS.RATE_PER_KM_MAX)}.`,
        });
        return;
      }
      if (
        scheme.ratePerMinute < BLUEPRINT_LIMITS.RATE_PER_MIN_MIN ||
        scheme.ratePerMinute > BLUEPRINT_LIMITS.RATE_PER_MIN_MAX
      ) {
        setFeedback({
          type: 'error',
          message: `${label}: el valor por minuto debe estar entre ${formatCop(BLUEPRINT_LIMITS.RATE_PER_MIN_MIN)} y ${formatCop(BLUEPRINT_LIMITS.RATE_PER_MIN_MAX)}.`,
        });
        return;
      }
      if (
        scheme.nightSurcharge < BLUEPRINT_LIMITS.SURCHARGE_MIN ||
        scheme.nightSurcharge > BLUEPRINT_LIMITS.SURCHARGE_MAX
      ) {
        setFeedback({
          type: 'error',
          message: `${label}: el recargo nocturno/dominical/festivo debe estar entre $0 y ${formatCop(BLUEPRINT_LIMITS.SURCHARGE_MAX)}.`,
        });
        return;
      }
    }

    if (
      !Number.isFinite(parsedCutoff) ||
      parsedCutoff < BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN ||
      parsedCutoff > BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX
    ) {
      setFeedback({
        type: 'error',
        message: `El tope de corte Wompi debe estar entre ${formatCop(BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN)} y ${formatCop(BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX)}.`,
      });
      return;
    }

    setSaving(true);
    try {
      const updated = await updateAdminOfficialTariff({
        motoTariff: motoScheme,
        carTaxiTariff: carScheme,
        wompiCutoffCop: parsedCutoff,
      });
      setTariff(updated);
      setMotoMinFareInput(String(updated.motoTariff.minimumFare));
      setMotoBaseFareInput(String(updated.motoTariff.baseFare));
      setMotoRatePerKmInput(String(updated.motoTariff.ratePerKm));
      setMotoRatePerMinuteInput(String(updated.motoTariff.ratePerMinute));
      setMotoNightSurchargeInput(String(updated.motoTariff.nightSurcharge));
      setCarMinFareInput(String(updated.carTaxiTariff.minimumFare));
      setCarBaseFareInput(String(updated.carTaxiTariff.baseFare));
      setCarRatePerKmInput(String(updated.carTaxiTariff.ratePerKm));
      setCarRatePerMinuteInput(String(updated.carTaxiTariff.ratePerMinute));
      setCarNightSurchargeInput(String(updated.carTaxiTariff.nightSurcharge));
      setWompiCutoffInput(String(updated.wompiCutoffCop));
      setFeedback({
        type: 'success',
        message: 'Esquemas de tarifas (Moto y Carro/Taxi) y tope Wompi actualizados en Supabase.',
      });
      await onTariffUpdated?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo actualizar el tarifario oficial en Supabase.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return (
      <section className="max-w-xl mx-auto px-4 sm:px-6 py-12">
        <div className={`border-2 rounded-3xl p-6 sm:p-8 text-center space-y-3 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A]'}`}>
          <div className="w-12 h-12 rounded-2xl bg-[#111827] text-[#FACC15] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className={`font-display text-xl sm:text-2xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
            Sección exclusiva de Administración
          </h1>
          <p className={`text-sm leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
            La consulta y gestión de tarifas oficiales está restringida únicamente a usuarios con rol de Administrador en Moxi.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] text-xs font-bold mb-2">
            <Lock className="w-3.5 h-3.5" />
            <span>Tarifario oficial vigente · Solo lectura</span>
          </div>
          <h1 className={`font-display text-2xl sm:text-4xl font-bold text-balance ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
            Tarifas oficiales de Moxi
          </h1>
          <p className={`text-sm sm:text-base mt-2 leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
            Precios únicos y transparentes establecidos por la plataforma. Ni conductores ni pasajeros
            pueden alterar estas tarifas antes o durante un trayecto.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTariff()}
          disabled={loading}
          className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${isNightMode ? 'border-[#334155] bg-[#161D31] text-white hover:bg-[#1E293B]' : 'border-[#FEF08A] bg-white text-[#111827] hover:bg-[#FFFBEB]'}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar tarifario
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-6">
          <div className={`border rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A]'}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className={`text-lg font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Esquemas oficiales Bogotá 2026</h2>
                <p className={`text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                  Dos esquemas oficiales: Moto vs. Carro y Taxi unificado.
                </p>
              </div>
              {surchargeStatus.isSurchargeActive && (
                <span className="px-2.5 py-1 rounded-lg bg-[#111827] text-[#FACC15] text-[11px] font-bold">
                  {surchargeStatus.label}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Scheme 1: Moto */}
              <div className={`rounded-2xl border p-4 space-y-3 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-[#FEF08A] bg-[#FFFBEB]'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1.5 text-sm font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    <Bike className="w-4 h-4" />
                    Esquema 1 — Moto
                  </span>
                  <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-[#111827] text-[#FACC15]">
                    Mín. {formatCop(tariff.motoTariff.minimumFare)}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Arranque / base</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.motoTariff.baseFare)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Valor por km</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.motoTariff.ratePerKm)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Valor por minuto</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.motoTariff.ratePerMinute)}</span>
                  </div>
                  <div className={`flex justify-between pt-1 border-t ${isNightMode ? 'border-[#334155]' : 'border-[#FEF08A]'}`}>
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Recargo noct./dom./fest. (19:00–06:00)</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-amber-300' : 'text-[#111827]'}`}>+{formatCop(tariff.motoTariff.nightSurcharge)}</span>
                  </div>
                </div>
              </div>

              {/* Scheme 2: Carro / Taxi */}
              <div className={`rounded-2xl border p-4 space-y-3 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1.5 text-sm font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    <Car className="w-4 h-4" />
                    Esquema 2 — Carro y Taxi
                  </span>
                  <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-[#111827] text-[#FACC15]">
                    Mín. {formatCop(tariff.carTaxiTariff.minimumFare)}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Arranque / base</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.carTaxiTariff.baseFare)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Valor por km</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.carTaxiTariff.ratePerKm)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Valor por minuto</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{formatCop(tariff.carTaxiTariff.ratePerMinute)}</span>
                  </div>
                  <div className={`flex justify-between pt-1 border-t ${isNightMode ? 'border-[#334155]' : 'border-slate-200'}`}>
                    <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Recargo noct./dom./fest. (19:00–06:00)</span>
                    <span className={`font-mono-tabular font-bold ${isNightMode ? 'text-amber-300' : 'text-[#111827]'}`}>+{formatCop(tariff.carTaxiTariff.nightSurcharge)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${isNightMode ? 'bg-[#0F172A] border-[#334155] text-[#CBD5E1]' : 'bg-[#FEFCE8] border-[#FEF08A] text-slate-700'}`}>
              <Lock className={`w-4 h-4 shrink-0 mt-0.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`} />
              <span>
                Este tarifario es de <strong>solo consulta</strong>. Todos los cobros se calculan desde el
                servidor con los valores oficiales vigentes en la plataforma.
              </span>
            </div>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleSaveOfficialTariff}
              className={`border-2 rounded-2xl p-6 space-y-4 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#334155] text-slate-100' : 'bg-white border-[#111827]'}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11px] font-bold mb-1 ${isNightMode ? 'bg-[#FACC15] text-[#111827]' : 'bg-[#111827] text-[#FACC15]'}`}>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Exclusivo Administrador (ADMIN)</span>
                  </div>
                  <h3 className={`text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    Editar precios oficiales (Moto y Carro / Taxi)
                  </h3>
                  <p className={`text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                    Al guardar, los nuevos precios se aplican de inmediato a toda la plataforma.
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                <div className={`rounded-xl border p-3.5 space-y-2.5 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-[#FEF08A] bg-[#FFFBEB]/60'}`}>
                  <div className={`text-xs font-bold flex items-center gap-1.5 ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    <Bike className="w-4 h-4" />
                    Esquema 1 — Moto
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Mínima (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.MIN_FARE_MIN} max={BLUEPRINT_LIMITS.MIN_FARE_MAX} step={100} value={motoMinFareInput} onChange={(e) => setMotoMinFareInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Base (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.BASE_FARE_MIN} max={BLUEPRINT_LIMITS.BASE_FARE_MAX} step={100} value={motoBaseFareInput} onChange={(e) => setMotoBaseFareInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Por km (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.RATE_PER_KM_MIN} max={BLUEPRINT_LIMITS.RATE_PER_KM_MAX} step={50} value={motoRatePerKmInput} onChange={(e) => setMotoRatePerKmInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Por min (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.RATE_PER_MIN_MIN} max={BLUEPRINT_LIMITS.RATE_PER_MIN_MAX} step={10} value={motoRatePerMinuteInput} onChange={(e) => setMotoRatePerMinuteInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div className="col-span-2">
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Recargo noct./festivo (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.SURCHARGE_MIN} max={BLUEPRINT_LIMITS.SURCHARGE_MAX} step={100} value={motoNightSurchargeInput} onChange={(e) => setMotoNightSurchargeInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                  </div>
                </div>

                <div className={`rounded-xl border p-3.5 space-y-2.5 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-slate-200 bg-slate-50'}`}>
                  <div className={`text-xs font-bold flex items-center gap-1.5 ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    <Car className="w-4 h-4" />
                    Esquema 2 — Carro y Taxi
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Mínima (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.MIN_FARE_MIN} max={BLUEPRINT_LIMITS.MIN_FARE_MAX} step={100} value={carMinFareInput} onChange={(e) => setCarMinFareInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Base (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.BASE_FARE_MIN} max={BLUEPRINT_LIMITS.BASE_FARE_MAX} step={100} value={carBaseFareInput} onChange={(e) => setCarBaseFareInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Por km (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.RATE_PER_KM_MIN} max={BLUEPRINT_LIMITS.RATE_PER_KM_MAX} step={50} value={carRatePerKmInput} onChange={(e) => setCarRatePerKmInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Por min (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.RATE_PER_MIN_MIN} max={BLUEPRINT_LIMITS.RATE_PER_MIN_MAX} step={10} value={carRatePerMinuteInput} onChange={(e) => setCarRatePerMinuteInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                    <div className="col-span-2">
                      <label className={`block text-[11px] font-semibold mb-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-[#111827]'}`}>Recargo noct./festivo (COP)</label>
                      <input type="number" required min={BLUEPRINT_LIMITS.SURCHARGE_MIN} max={BLUEPRINT_LIMITS.SURCHARGE_MAX} step={100} value={carNightSurchargeInput} onChange={(e) => setCarNightSurchargeInput(e.target.value)} className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-sm" />
                    </div>
                  </div>
                </div>

                <div>
                  <label className={`block text-xs font-semibold mb-1 ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    Tope de corte para liquidación Wompi ($ COP)
                  </label>
                  <input
                    type="number"
                    required
                    min={BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN}
                    max={BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX}
                    step={500}
                    value={wompiCutoffInput}
                    onChange={(e) => setWompiCutoffInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                </div>
              </div>

              {feedback && (
                <div
                  role={feedback.type === 'error' ? 'alert' : 'status'}
                  className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold ${
                    feedback.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {feedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{feedback.message}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] font-bold text-sm disabled:opacity-50 transition-colors cursor-pointer"
              >
                {saving ? 'Guardando tarifas oficiales...' : 'Guardar tarifas oficiales'}
              </button>
            </form>
          )}
        </div>

        <div className={`lg:col-span-5 border rounded-2xl p-6 space-y-4 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A]'}`}>
          <h3 className={`text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Reglas del cobro</h3>
          <div className={`divide-y text-sm ${isNightMode ? 'divide-[#2A3550] text-[#CBD5E1]' : 'divide-slate-100 text-slate-600'}`}>
            <div className="py-3">
              <div className={`font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Inicio sincronizado</div>
              <p className={`text-xs mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                El reloj arranca con la hora exacta del servidor al momento de activar la placa.
              </p>
            </div>
            <div className="py-3">
              <div className={`font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Tarifa oficial protegida</div>
              <p className={`text-xs mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                Las tarifas las fija únicamente la administración de Moxi y quedan bloqueadas al iniciar cada viaje.
              </p>
            </div>
            <div className="py-3">
              <div className={`font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Cierre mutuo</div>
              <p className={`text-xs mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                Tanto el pasajero como el conductor pueden finalizar el trayecto al llegar al destino.
              </p>
            </div>
            <div className="py-3">
              <div className={`font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>Comisión de plataforma (10%)</div>
              <p className={`text-xs mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                {tariff.wompiCutoffCop === 0
                  ? 'Cada trayecto genera un 10% para la plataforma. Tope de corte actual en $0 COP (sin bloqueo automático por acumulado).'
                  : `Cada trayecto genera un 10% para la plataforma. Al acumular ${formatCop(tariff.wompiCutoffCop)} COP o más, la app se bloquea hasta liquidar el 10% a través de Wompi / Nequi.`}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

interface HistoryViewProps {
  uid: string;
  isNightMode?: boolean;
}

export function HistoryView({ uid, isNightMode = false }: HistoryViewProps) {
  const [tab, setTab] = useState<'passengerUid' | 'driverUid'>('passengerUid');
  const [rides, setRides] = useState<RideSession[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const loadHistory = async (roleField: 'passengerUid' | 'driverUid') => {
    setLoading(true);
    try {
      const list = await fetchRideHistory(roleField, 25);
      setRides(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHistory(tab);
  }, [uid, tab]);

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className={`font-display text-2xl sm:text-3xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
            Historial de trayectos
          </h1>
          <p className={`text-sm mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
            Consulta tus viajes realizados como pasajero o conductor.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className={`flex items-center gap-1 p-1 rounded-xl border ${isNightMode ? 'bg-[#161D31] border-[#2A3550]' : 'bg-[#FEF08A]/55 border-[#FEF08A]'}`}>
            <button
              type="button"
              onClick={() => setTab('passengerUid')}
              className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'passengerUid'
                  ? isNightMode
                    ? 'bg-[#FACC15] text-[#111827] shadow-sm font-bold'
                    : 'bg-white text-[#111827] shadow-sm font-semibold'
                  : isNightMode
                  ? 'text-[#CBD5E1] hover:text-white'
                  : 'text-slate-700 hover:text-[#111827]'
              }`}
            >
              Como Pasajero
            </button>
            <button
              type="button"
              onClick={() => setTab('driverUid')}
              className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'driverUid'
                  ? isNightMode
                    ? 'bg-[#FACC15] text-[#111827] shadow-sm font-bold'
                    : 'bg-white text-[#111827] shadow-sm font-semibold'
                  : isNightMode
                  ? 'text-[#CBD5E1] hover:text-white'
                  : 'text-slate-700 hover:text-[#111827]'
              }`}
            >
              Como Conductor
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadHistory(tab)}
            disabled={loading}
            className={`min-w-[40px] min-h-[40px] rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${isNightMode ? 'border-[#2A3550] bg-[#161D31] hover:bg-[#1E293B]' : 'border-[#FEF08A] bg-white hover:bg-[#FFFBEB]'}`}
            aria-label="Actualizar historial"
          >
            <RefreshCw className={`w-4 h-4 ${isNightMode ? 'text-white' : 'text-slate-600'} ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className={`border rounded-2xl overflow-hidden shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A]'}`}>
        {loading ? (
          <div className={`p-10 text-center text-sm ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>Cargando trayectos...</div>
        ) : rides.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <History className={`w-8 h-8 mx-auto ${isNightMode ? 'text-slate-500' : 'text-slate-300'}`} />
            <p className={`text-sm font-medium ${isNightMode ? 'text-white' : 'text-slate-700'}`}>No hay trayectos registrados en este modo</p>
            <p className={`text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
              Cuando actives una placa o completes un viaje aparecerá aquí con su tiempo y tarifa.
            </p>
          </div>
        ) : (
          <div className={`divide-y ${isNightMode ? 'divide-[#2A3550]' : 'divide-slate-100'}`}>
            {rides.map((ride) => {
              const dateLabel = ride.startedAt?.toDate
                ? ride.startedAt.toDate().toLocaleString('es-CO', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })
                : 'Reciente';
              const counterpart =
                tab === 'passengerUid' ? `Conductor: ${ride.driverName}` : `Pasajero: ${ride.passengerName}`;
              const statusText =
                ride.status === 'active'
                  ? 'En curso'
                  : ride.status === 'completed'
                  ? 'Finalizado'
                  : 'Cancelado';

              const hasStartGps =
                typeof ride.gpsInicioLat === 'number' && typeof ride.gpsInicioLng === 'number';
              const hasEndGps =
                typeof ride.gpsFinLat === 'number' && typeof ride.gpsFinLng === 'number';
              const startTimeLabel = ride.horaInicio
                ? new Date(ride.horaInicio).toLocaleString('es-CO', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })
                : dateLabel;
              const endTimeLabel = ride.horaFin
                ? new Date(ride.horaFin).toLocaleString('es-CO', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })
                : ride.endedAt?.toDate
                ? ride.endedAt.toDate().toLocaleString('es-CO', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })
                : '';

              const routeMapsUrl =
                hasStartGps && hasEndGps
                  ? `https://www.google.com/maps/dir/?api=1&origin=${ride.gpsInicioLat},${ride.gpsInicioLng}&destination=${ride.gpsFinLat},${ride.gpsFinLng}&travelmode=driving`
                  : null;
              const startPointUrl = hasStartGps
                ? `https://www.google.com/maps/search/?api=1&query=${ride.gpsInicioLat},${ride.gpsInicioLng}`
                : null;
              const endPointUrl = hasEndGps
                ? `https://www.google.com/maps/search/?api=1&query=${ride.gpsFinLat},${ride.gpsFinLng}`
                : null;

              return (
                <div
                  key={ride.rideId}
                  className="p-4 sm:px-6 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="font-mono-tabular font-bold text-xs px-2 py-0.5 rounded bg-[#FACC15] text-[#111827] border border-[#111827]">
                          {ride.plate}
                        </span>
                        <span className={`text-sm font-semibold truncate ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>{counterpart}</span>
                      </div>
                      <div className={`text-xs mt-1 flex items-center gap-2 flex-wrap ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                        <span>{dateLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {ride.motoBrand} {ride.motoModel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            ride.status === 'completed'
                              ? isNightMode ? 'text-emerald-400 font-medium' : 'text-emerald-700 font-medium'
                              : ride.status === 'active'
                              ? isNightMode ? 'text-amber-300 font-bold' : 'text-[#111827] font-bold'
                              : isNightMode ? 'text-slate-400' : 'text-slate-500'
                          }
                        >
                          {statusText}
                        </span>
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                      <div className={`font-mono-tabular text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                        {formatCop(ride.totalFare)}
                      </div>
                      <div className={`font-mono-tabular text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                        {formatDuration(ride.durationSeconds)}
                      </div>
                    </div>
                  </div>

                  {/* Start & End GPS Traceability */}
                  <div className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-2 ${isNightMode ? 'bg-[#0F172A] border-[#2A3550]' : 'bg-[#FFFBEB] border-[#FEF08A]'}`}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <MapPin className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isNightMode ? 'text-emerald-400' : 'text-emerald-700'}`} />
                        <div className="min-w-0">
                          <div className={`font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            Inicio GPS {startTimeLabel ? `· ${startTimeLabel}` : ''}
                          </div>
                          {hasStartGps ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`font-mono-tabular text-[11px] ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-700'}`}>
                                {ride.gpsInicioLat!.toFixed(5)}, {ride.gpsInicioLng!.toFixed(5)}
                              </span>
                              {startPointUrl && (
                                <a
                                  href={startPointUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`text-[11px] font-bold underline inline-flex items-center gap-0.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}
                                >
                                  Ver punto
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className={`text-[11px] ${isNightMode ? 'text-slate-400' : 'text-slate-500'}`}>Sin coordenadas de inicio</div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-start gap-2 min-w-0">
                        <Navigation className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`} />
                        <div className="min-w-0">
                          <div className={`font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            Fin GPS {endTimeLabel ? `· ${endTimeLabel}` : ''}
                          </div>
                          {hasEndGps ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`font-mono-tabular text-[11px] ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-700'}`}>
                                {ride.gpsFinLat!.toFixed(5)}, {ride.gpsFinLng!.toFixed(5)}
                              </span>
                              {endPointUrl && (
                                <a
                                  href={endPointUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`text-[11px] font-bold underline inline-flex items-center gap-0.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}
                                >
                                  Ver punto
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className={`text-[11px] ${isNightMode ? 'text-slate-400' : 'text-slate-500'}`}>
                              {ride.status === 'active'
                                ? 'Se guardará al finalizar el viaje'
                                : 'Sin coordenadas de fin'}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {routeMapsUrl && (
                      <div className={`pt-1 border-t ${isNightMode ? 'border-[#2A3550]' : 'border-[#FEF08A]'}`}>
                        <a
                          href={routeMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1.5 text-[11px] font-bold hover:underline ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}
                        >
                          <MapPin className={`w-3.5 h-3.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`} />
                          Ver recorrido inicio → fin en Google Maps
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
