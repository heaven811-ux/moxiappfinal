import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Award, CheckCircle2, Loader2, MessageSquareText, ShieldCheck, Star, X } from 'lucide-react';
import { getUserReputation } from '../lib/supabaseService';
import type { UserReputationSummary } from '../types/motoya';

const FALLBACK_USER_IMG = '/src/assets/images/driver_avatar_helmet_1796698232506.jpg';

export interface ReputationTargetPreview {
  uid: string;
  name: string;
  photoUrl?: string;
  roleLabel?: string;
  plate?: string;
  ratingAvg?: number;
  totalRides?: number;
  anonymous?: boolean;
}

interface UserReputationModalProps {
  target: ReputationTargetPreview | null;
  onClose: () => void;
}

export function formatTrustBadgeText(ratingAvg?: number, totalRides?: number): string {
  const safeRating =
    typeof ratingAvg === 'number' && Number.isFinite(ratingAvg) ? ratingAvg.toFixed(1) : '5.0';
  const rides = Math.max(0, Math.round(Number(totalRides ?? 0)));
  const ridesLabel = rides === 1 ? '1 viaje' : `${rides} viajes`;
  return `★ ${safeRating} · ${ridesLabel}`;
}

export function UserReputationModal({ target, onClose }: UserReputationModalProps) {
  const [summary, setSummary] = useState<UserReputationSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!target?.uid) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setSummary(null);

    void getUserReputation(target.uid, { anonymous: Boolean(target.anonymous) })
      .then((data) => {
        if (!cancelled) {
          setSummary(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : 'No pudimos cargar las reseñas en este momento.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target?.uid, target?.anonymous]);

  useEffect(() => {
    if (!target) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [target, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const isAnonymous = Boolean(target.anonymous);
  const displayName = isAnonymous
    ? 'Nuevo pasajero solicitando viaje'
    : summary?.fullName || target.name;
  const displayPhoto = isAnonymous ? '' : summary?.photoUrl || target.photoUrl || FALLBACK_USER_IMG;
  const displayRating = summary ? summary.ratingAvg : target.ratingAvg ?? 5.0;
  const displayRides = summary ? summary.totalCompletedRides : target.totalRides ?? 0;
  const displayReviewsCount = summary?.totalReviews ?? 0;
  const displayPlate = isAnonymous ? undefined : summary?.plate || target.plate;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Reputación de ${displayName}`}
      className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#FEF08A] rounded-3xl max-w-lg w-full overflow-hidden shadow-xl my-auto max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Dark Header */}
        <div className="bg-[#111827] text-white p-5 sm:p-6 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              {isAnonymous ? (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl border-2 border-[#FACC15] bg-[#1F2937] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-8 h-8 text-[#FACC15]" />
                </div>
              ) : (
                <img
                  src={displayPhoto}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = FALLBACK_USER_IMG;
                  }}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-[#FACC15] bg-slate-800 shrink-0"
                />
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="font-display text-lg sm:text-xl font-bold text-white truncate">
                    {displayName}
                  </h3>
                  <ShieldCheck className="w-4 h-4 text-[#FACC15] shrink-0" />
                </div>

                <div className="flex items-center gap-2 flex-wrap text-xs text-slate-300">
                  {target.roleLabel && (
                    <span className="font-semibold text-[#FACC15]">{target.roleLabel}</span>
                  )}
                  {!isAnonymous && summary?.city && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{summary.city}</span>
                    </>
                  )}
                  {displayPlate && (
                    <span className="px-2 py-0.5 rounded bg-[#FACC15] text-[#111827] font-mono-tabular font-bold text-[11px] tracking-wider">
                      {displayPlate}
                    </span>
                  )}
                </div>

                {!isAnonymous && summary?.motoBrand && (
                  <div className="text-[11px] text-slate-400 truncate">
                    {summary.motoBrand} {summary.motoModel}
                    {summary.motoColor ? ` · ${summary.motoColor}` : ''}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar reputación"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Summary KPI Bar */}
          <div className="grid grid-cols-3 gap-2.5 mt-4 pt-4 border-t border-white/15">
            <div className="rounded-2xl bg-white/5 px-3 py-2.5">
              <div className="text-[11px] text-slate-400">Calificación</div>
              <div className="font-mono-tabular text-xl font-extrabold text-[#FACC15] flex items-center gap-1 mt-0.5">
                <Star className="w-4 h-4 fill-[#FACC15] text-[#FACC15]" />
                <span>{Number(displayRating).toFixed(2)}</span>
              </div>
            </div>
            <div className="rounded-2xl bg-white/5 px-3 py-2.5">
              <div className="text-[11px] text-slate-400">Viajes</div>
              <div className="font-mono-tabular text-xl font-extrabold text-white mt-0.5">
                {displayRides}
              </div>
            </div>
            <div className="rounded-2xl bg-white/5 px-3 py-2.5">
              <div className="text-[11px] text-slate-400">Reseñas</div>
              <div className="font-mono-tabular text-xl font-extrabold text-white mt-0.5">
                {displayReviewsCount}
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable Breakdown & Real Comments */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
          {loading ? (
            <div className="py-10 text-center space-y-2 text-sm text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#111827]" />
              <p>Cargando calificaciones y comentarios desde Supabase...</p>
            </div>
          ) : errorMsg ? (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          ) : summary ? (
            <>
              {/* Star Breakdown */}
              <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-[#111827]" />
                    <span>Desglose de estrellas</span>
                  </div>
                  {summary.verified && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Identidad verificada
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {([5, 4, 3, 2, 1] as const).map((starLevel) => {
                    const count = summary.breakdown[starLevel] || 0;
                    const pct =
                      summary.totalReviews > 0
                        ? Math.round((count / summary.totalReviews) * 100)
                        : 0;
                    return (
                      <div key={starLevel} className="flex items-center gap-2.5 text-xs">
                        <div className="w-9 font-mono-tabular font-bold text-[#111827] flex items-center gap-0.5 shrink-0">
                          <span>{starLevel}</span>
                          <Star className="w-3 h-3 fill-[#FACC15] text-[#FACC15]" />
                        </div>
                        <div className="flex-1 h-2.5 rounded-full bg-[#FEFCE8] border border-[#FEF08A] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#FACC15] transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="w-10 text-right font-mono-tabular font-semibold text-slate-700 shrink-0">
                          {count}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Reviews List */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#111827]">
                  <MessageSquareText className="w-4 h-4 text-[#111827]" />
                  <span>Comentarios de viajes anteriores ({summary.reviews.length})</span>
                </div>

                {summary.reviews.length === 0 ? (
                  <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] p-4 text-xs text-slate-600 text-center">
                    Aún no tiene comentarios registrados en Moxi. Completa el viaje para dejar la primera calificación.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {summary.reviews.map((rev) => {
                      const dateStr = rev.createdAt
                        ? new Date(rev.createdAt).toLocaleString('es-CO', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        : 'Reciente';
                      return (
                        <div
                          key={rev.id}
                          className="rounded-2xl bg-white border border-[#FEF08A] p-3.5 space-y-2 shadow-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#111827] truncate">
                                {isAnonymous
                                  ? rev.reviewerRole === 'driver'
                                    ? 'Conductor anónimo Moxi'
                                    : 'Pasajero anónimo Moxi'
                                  : rev.reviewerName}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {rev.reviewerRole === 'driver' ? 'Conductor Moxi' : 'Pasajero Moxi'} · {dateStr}
                              </div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <Star
                                  key={s}
                                  className={`w-3.5 h-3.5 ${
                                    s <= rev.rating
                                      ? 'text-[#FACC15] fill-[#FACC15]'
                                      : 'text-slate-200'
                                  }`}
                                />
                              ))}
                            </div>
                          </div>

                          {rev.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {rev.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-2 py-0.5 rounded-lg bg-[#FFFBEB] border border-[#FEF08A] text-[11px] font-semibold text-[#111827]"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}

                          {rev.comment ? (
                            <p className="text-xs text-slate-700 leading-relaxed">
                              “{rev.comment}”
                            </p>
                          ) : rev.tags.length === 0 ? (
                            <p className="text-[11px] italic text-slate-400">
                              Calificación en estrellas sin comentario escrito.
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="p-4 sm:px-6 border-t border-[#FEF08A] bg-[#FFFBEB] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] font-bold text-sm cursor-pointer transition-colors"
          >
            Cerrar perfil de reputación
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
