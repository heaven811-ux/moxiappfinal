import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  PlusCircle,
  Receipt,
  RefreshCw,
  Smartphone,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_WOMPI_CUTOFF_COP,
  BLUEPRINT_LIMITS,
  type CommissionPayment,
  formatCop,
  type MotorcyclePlate,
  type OfficialPaymentReceipt,
  WOMPI_PAYMENT_LINK_URL,
} from '../types/motoya';
import {
  fetchPaymentHistory,
  fetchWompiCutoffCop,
  getBrowserSupabaseClient,
  settleZeroBalance,
} from '../lib/supabaseService';
import {
  confirmWompiTransactionApplied,
  createWompiNequiPayment,
  fetchWompiNequiConfig,
  getWompiNequiTransaction,
  verifyWompiTransaction,
  type WompiConfigResponse,
  type WompiTransactionRecord,
} from '../lib/nequiClient';

function formatExactDateTime(isoOrDate?: string | Date): string {
  if (!isoOrDate) return 'Reciente';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return 'Reciente';
  return d.toLocaleString('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

interface PaymentConfirmationCardProps {
  receipt: OfficialPaymentReceipt;
  onDismiss: () => void;
}

export function PaymentConfirmationCard({ receipt, onDismiss }: PaymentConfirmationCardProps) {
  const [copiedId, setCopiedId] = useState(false);

  const handleCopyOfficialId = async () => {
    try {
      await navigator.clipboard.writeText(receipt.wompiTransactionId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      setCopiedId(false);
    }
  };

  return (
    <div className="rounded-3xl bg-white border border-emerald-200 p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex items-start gap-3">
        <img
          src="/logo-moxi.png"
          alt="Logo Moxi"
          className="w-12 h-12 rounded-2xl bg-white border border-emerald-200 object-contain p-0.5 shadow-sm shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-emerald-700 inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Estado {receipt.estado} · Placa {receipt.plate}</span>
          </div>
          <h3 className="font-display text-lg font-bold text-[#111827]">
            {receipt.paymentType === 'prepayment'
              ? 'Pago inicial confirmado'
              : 'Comisión pagada y plataforma desbloqueada'}
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Transacción Moxi registrada con respaldo oficial de Wompi en la base de datos.
          </p>
        </div>
      </div>

      <div className="rounded-2xl bg-[#111827] text-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400">Comprobante oficial Moxi (ID Wompi)</div>
            <div className="font-mono-tabular text-base font-bold text-[#FACC15] mt-0.5 break-all">
              {receipt.wompiTransactionId}
            </div>
          </div>
          <button
            type="button"
            onClick={handleCopyOfficialId}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedId ? 'Copiado' : 'Copiar ID'}
          </button>
        </div>

        <div className="pt-3 border-t border-white/10 grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="text-slate-400">Fecha y hora exacta</div>
            <div className="font-mono-tabular text-slate-100 mt-0.5">
              {formatExactDateTime(receipt.approvedAtIso)}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Valor aprobado</div>
            <div className="font-mono-tabular font-bold text-white mt-0.5">
              {formatCop(receipt.amountCop)}
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] transition-colors cursor-pointer"
      >
        Continuar
      </button>
    </div>
  );
}

interface NequiCheckoutWidgetProps {
  plate: string;
  amount: number;
  paymentType: 'prepayment' | 'settlement';
  submitLabel: string;
  onApproved: (receipt: OfficialPaymentReceipt) => Promise<void>;
  onCancel?: () => void;
}

type CheckoutTab = 'link' | 'push';

function getSafePaymentLink(raw?: string): string {
  if (raw && raw.startsWith('https://checkout.wompi.co/')) {
    return raw;
  }
  return WOMPI_PAYMENT_LINK_URL;
}

function NequiCheckoutWidget({
  plate,
  amount,
  paymentType,
  submitLabel,
  onApproved,
  onCancel,
}: NequiCheckoutWidgetProps) {
  const [config, setConfig] = useState<WompiConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [tab, setTab] = useState<CheckoutTab>('link');

  // Link de pago Wompi state
  const [copiedLink, setCopiedLink] = useState(false);
  const [linkRefCode, setLinkRefCode] = useState('');

  // Push Nequi state
  const [celularNequi, setCelularNequi] = useState('');
  const [amountConfirmed, setAmountConfirmed] = useState(true);
  const [activeTx, setActiveTx] = useState<WompiTransactionRecord | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const appliedRef = useRef<string | null>(null);
  const onApprovedRef = useRef(onApproved);
  onApprovedRef.current = onApproved;

  const isConfigured = Boolean(config?.configured);
  const isSandbox = config?.env !== 'production';
  const paymentLinkUrl = getSafePaymentLink(config?.paymentLinkUrl);

  useEffect(() => {
    let active = true;
    setConfigLoading(true);
    void fetchWompiNequiConfig()
      .then((res) => {
        if (!active) return;
        setConfig(res);
      })
      .catch(() => {
        if (!active) return;
        setConfig({ configured: false, env: 'sandbox', paymentLinkUrl: WOMPI_PAYMENT_LINK_URL });
      })
      .finally(() => {
        if (active) setConfigLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDbSnapshot = useCallback(
    async (tx: WompiTransactionRecord) => {
      setActiveTx(tx);
      if (tx.estado === 'APPROVED') {
        if (appliedRef.current === tx.referencia_unica) return;
        const officialId = (tx.wompi_transaction_id || tx.referencia_unica).trim();
        const approvedAtIso = tx.fecha_aprobacion || tx.fecha_actualizacion || new Date().toISOString();

        appliedRef.current = tx.referencia_unica;
        setBusyAction(true);
        setErrorMsg(null);
        try {
          await confirmWompiTransactionApplied(tx.referencia_unica);
          await onApprovedRef.current({
            wompiTransactionId: officialId,
            referenceCode: tx.referencia_unica,
            estado: 'APPROVED',
            approvedAtIso,
            amountCop: Math.round(tx.monto_en_centavos / 100),
            paymentType,
            plate,
          });
        } catch (err) {
          appliedRef.current = null;
          setErrorMsg(
            err instanceof Error ? err.message : 'Pago aprobado, pero no se pudo actualizar tu saldo.'
          );
        } finally {
          setBusyAction(false);
        }
      } else if (tx.estado === 'DECLINED' || tx.estado === 'ERROR') {
        setErrorMsg(
          tx.estado === 'DECLINED'
            ? 'El cobro fue rechazado en Nequi. Puedes intentar nuevamente.'
            : 'Ocurrió un error al procesar el cobro en Nequi. Intenta de nuevo.'
        );
      }
    },
    [paymentType, plate]
  );

  // Subscribe via Supabase Realtime to pagos_wompi updates while PENDING (20s fallback safety check)
  useEffect(() => {
    if (!activeTx || activeTx.estado !== 'PENDING') return;
    const refCode = activeTx.referencia_unica;
    let disposed = false;
    let activeChannel: any = null;
    let activeSb: any = null;

    const checkOnce = () => {
      void getWompiNequiTransaction(refCode)
        .then((latest) => {
          void handleDbSnapshot(latest);
        })
        .catch(() => {
          // Keep waiting for webhook/Realtime update
        });
    };

    void getBrowserSupabaseClient().then((sb) => {
      if (disposed || !sb) return;
      activeSb = sb;
      activeChannel = sb
        .channel(`moxi-wompi-${refCode}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'pagos_wompi',
            filter: `referencia_unica=eq.${refCode}`,
          },
          () => {
            checkOnce();
          }
        )
        .subscribe();
    });

    const timer = window.setInterval(checkOnce, 20_000);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (activeSb && activeChannel) {
        void activeSb.removeChannel(activeChannel);
      }
    };
  }, [activeTx?.referencia_unica, activeTx?.estado, handleDbSnapshot]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(paymentLinkUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleConfirmLinkPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const INVALID_FORMAT_MSG =
      'El formato del comprobante de Wompi no es válido. Verifica el código e inténtalo de nuevo.';
    const trimmedOfficialId = linkRefCode.trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(trimmedOfficialId)) {
      setErrorMsg(INVALID_FORMAT_MSG);
      return;
    }

    setBusyAction(true);
    try {
      const verifiedTx = await verifyWompiTransaction({
        wompiTransactionId: trimmedOfficialId,
        montoCop: amount,
        placa: plate,
        tipoPago: paymentType,
      });

      if (verifiedTx.estado !== 'APPROVED' || !verifiedTx.wompi_transaction_id) {
        setErrorMsg('Comprobante inválido o no aprobado por Wompi');
        return;
      }

      const cleanedRef = verifiedTx.referencia_unica
        .replace(/[^a-zA-Z0-9-]/g, '')
        .slice(0, BLUEPRINT_LIMITS.REF_CODE_MAX);

      await confirmWompiTransactionApplied(verifiedTx.referencia_unica);
      await onApproved({
        wompiTransactionId: verifiedTx.wompi_transaction_id.slice(0, 80),
        referenceCode: cleanedRef,
        estado: 'APPROVED',
        approvedAtIso: verifiedTx.fecha_aprobacion || verifiedTx.fecha_actualizacion || new Date().toISOString(),
        amountCop: Math.round(verifiedTx.monto_en_centavos / 100),
        paymentType,
        plate,
      });
      setLinkRefCode('');
    } catch (err) {
      const msg = err instanceof Error ? err.message.trim() : '';
      if (/expected pattern|did not match|unexpected token|json/i.test(msg)) {
        setErrorMsg(INVALID_FORMAT_MSG);
      } else {
        setErrorMsg(
          msg && !msg.startsWith('{') ? msg : 'Comprobante inválido o no aprobado por Wompi'
        );
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartPush = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanedPhone = celularNequi.replace(/\D/g, '');
    if (!/^3\d{9}$/.test(cleanedPhone)) {
      setErrorMsg('Ingresa un número de celular Nequi válido de 10 dígitos (ej. 3001234567).');
      return;
    }
    if (!amountConfirmed) {
      setErrorMsg('Confirma el monto a pagar antes de enviar el cobro a Nequi.');
      return;
    }
    if (amount < 1500) {
      setErrorMsg('El monto mínimo para cobro Push en Wompi Nequi es de $1.500 COP.');
      return;
    }

    setBusyAction(true);
    try {
      const tx = await createWompiNequiPayment({
        celularNequi: cleanedPhone,
        montoCop: amount,
        placa: plate,
        tipoPago: paymentType,
      });
      appliedRef.current = null;
      await handleDbSnapshot(tx);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo iniciar el cobro con Nequi.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleManualCheck = async () => {
    if (!activeTx) return;
    setErrorMsg(null);
    setBusyAction(true);
    try {
      const latest = await getWompiNequiTransaction(activeTx.referencia_unica);
      await handleDbSnapshot(latest);
      if (latest.estado === 'PENDING') {
        setErrorMsg('Wompi sigue en estado PENDING. Revisa la notificación en tu app Nequi.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando el estado en base de datos.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetWaiting = () => {
    setActiveTx(null);
    setErrorMsg(null);
  };

  const isWaitingPending = activeTx?.estado === 'PENDING';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
        <div className="flex items-center gap-1.5 font-medium">
          <Smartphone className="w-4 h-4 text-[#111827] shrink-0" />
          <span>
            Pasarela Wompi · Moxi ·{' '}
            {configLoading
              ? 'Verificando...'
              : isConfigured
              ? isSandbox
                ? 'Modo Sandbox (pruebas)'
                : 'Producción'
              : 'Checkout oficial cargado'}
          </span>
        </div>
      </div>

      {/* Mode Switcher */}
      {!isWaitingPending && (
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setTab('link');
            }}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'link' ? 'bg-white text-[#111827] shadow-xs font-bold' : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            Link de pago Wompi
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setTab('push');
            }}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              tab === 'push' ? 'bg-white text-[#111827] shadow-xs font-bold' : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            Push Nequi
          </button>
        </div>
      )}

      {/* Tab 1: Official Wompi Payment Link */}
      {!isWaitingPending && tab === 'link' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#111827]/15 bg-[#FACC15]/15 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#111827]">Checkout oficial de Wompi · Moxi</div>
                <p className="text-[11px] text-slate-700 mt-0.5 break-all font-mono-tabular">
                  {paymentLinkUrl}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-[#111827] hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Copiado' : 'Copiar'}
              </button>
            </div>

            <a
              href={paymentLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] transition-colors inline-flex items-center justify-center gap-2"
            >
              <ExternalLink className="w-4 h-4" />
              Ir a pagar {formatCop(amount)} en Wompi
            </a>
          </div>

          <form onSubmit={handleConfirmLinkPayment} noValidate className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                ID oficial de transacción Wompi (Comprobante oficial)
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={linkRefCode}
                onChange={(e) => setLinkRefCode(e.target.value)}
                placeholder="Ej. 15113-1700000000-12345"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busyAction}
                className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#111827] text-[#FACC15] font-bold text-sm hover:bg-black disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                {busyAction ? 'Verificando con Wompi...' : submitLabel}
              </button>
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Missing Wompi API Keys Notice (Push tab only) */}
      {!configLoading && !isConfigured && tab === 'push' && !isWaitingPending && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Configura tus llaves API de Wompi para cobros Push directos</p>
            <p className="text-amber-800 leading-relaxed">
              Agrega <span className="font-mono-tabular">WOMPI_PUBLIC_KEY</span>,{' '}
              <span className="font-mono-tabular">WOMPI_PRIVATE_KEY</span>,{' '}
              <span className="font-mono-tabular">WOMPI_EVENTS_SECRET</span> y{' '}
              <span className="font-mono-tabular">WOMPI_INTEGRITY_SECRET</span> en los secretos del proyecto,
              o paga directamente usando la pestaña <strong>Link de pago Wompi</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Waiting Screen while DB polls every 3s for Webhook APPROVED */}
      {isWaitingPending && activeTx && (
        <div className="rounded-2xl border border-[#111827]/15 bg-[#FACC15]/15 p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-[#111827]">
                Revisa tu app Nequi y acepta la notificación de cobro
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                Consultando directamente a Wompi y nuestra base de datos cada 3 segundos para el celular{' '}
                <strong className="font-mono-tabular text-[#111827]">{activeTx.celular_nequi}</strong>.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-white border border-[#FEF08A] p-3.5 grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-slate-500">Monto a pagar</div>
              <div className="font-mono-tabular font-bold text-[#111827] mt-0.5">
                {formatCop(Math.round(activeTx.monto_en_centavos / 100))}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Estado en base de datos</div>
              <div className="font-mono-tabular font-bold text-[#111827] mt-0.5">{activeTx.estado}</div>
            </div>
            <div className="col-span-2">
              <div className="text-slate-500">Referencia única</div>
              <div className="font-mono-tabular text-[11px] font-semibold text-slate-700 mt-0.5 break-all">
                {activeTx.referencia_unica}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleManualCheck}
              disabled={busyAction}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Verificar ahora
            </button>
            <button
              type="button"
              onClick={handleResetWaiting}
              disabled={busyAction}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              Cambiar número
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: Push Notification Form */}
      {!isWaitingPending && tab === 'push' && (
        <form onSubmit={handleStartPush} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Número de celular Nequi (10 dígitos)
            </label>
            <input
              type="tel"
              inputMode="numeric"
              required
              maxLength={10}
              value={celularNequi}
              onChange={(e) => setCelularNequi(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder={isSandbox ? 'Ej. 3991111111 (Sandbox aprobado)' : 'Ej. 3001234567'}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
            />
            {isSandbox && isConfigured && (
              <p className="text-[11px] text-slate-500 mt-1">
                Pruebas Sandbox Wompi: usa <span className="font-mono-tabular font-semibold">3991111111</span>{' '}
                para simular pago <span className="font-mono-tabular">APPROVED</span> o{' '}
                <span className="font-mono-tabular font-semibold">3992222222</span> para{' '}
                <span className="font-mono-tabular">DECLINED</span>.
              </p>
            )}
          </div>

          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FFFBEB] border border-[#FEF08A] cursor-pointer">
            <input
              type="checkbox"
              checked={amountConfirmed}
              onChange={(e) => setAmountConfirmed(e.target.checked)}
              className="w-4 h-4 accent-[#111827]"
            />
            <span className="text-xs text-slate-700">
              Confirmo pagar{' '}
              <strong className="font-mono-tabular text-[#111827]">{formatCop(amount)}</strong> desde mi
              cuenta Nequi.
            </span>
          </label>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busyAction || !isConfigured || configLoading}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Smartphone className="w-4 h-4" />}
              {busyAction ? 'Iniciando cobro...' : `Enviar cobro Nequi (${formatCop(amount)})`}
            </button>
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}

interface NequiPaymentFormProps {
  driverUid: string;
  plateDoc: MotorcyclePlate;
  onSettled: (receipt?: OfficialPaymentReceipt) => Promise<void>;
  isBlockedMode: boolean;
}

function NequiPaymentBox({ driverUid, plateDoc, onSettled, isBlockedMode }: NequiPaymentFormProps) {
  const [submittingZero, setSubmittingZero] = useState(false);
  const [zeroError, setZeroError] = useState<string | null>(null);

  const rawCommission = Math.max(
    10,
    plateDoc.unsettledCommission || Math.round(plateDoc.unsettledGross * 0.1)
  );
  const creditApplied = Math.min(plateDoc.prepaidCredit, rawCommission);
  const netToPay = Math.max(0, rawCommission - creditApplied);
  const remainingCredit = Math.max(0, plateDoc.prepaidCredit - creditApplied);

  const handleSettleZeroBalance = async () => {
    setZeroError(null);
    setSubmittingZero(true);
    try {
      const payment = await settleZeroBalance(plateDoc.plate);
      const approvedAtIso = payment.fecha_aprobacion || new Date().toISOString();
      await onSettled({
        wompiTransactionId: 'SALDO-INICIAL',
        referenceCode: payment.referencia_unica || 'SALDO-INICIAL',
        estado: 'APPROVED',
        approvedAtIso,
        amountCop: 0,
        paymentType: 'settlement',
        plate: plateDoc.plate,
      });
    } catch (err) {
      setZeroError(err instanceof Error ? err.message : 'No se pudo aplicar el descuento de saldo inicial.');
    } finally {
      setSubmittingZero(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#111827] text-white p-5 space-y-4">
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-300">
            <span>Comisión Moxi 10% ({formatCop(plateDoc.unsettledGross)} en viajes)</span>
            <span className="font-mono-tabular font-semibold">{formatCop(rawCommission)}</span>
          </div>
          {creditApplied > 0 && (
            <div className="flex items-center justify-between text-emerald-400">
              <span>Descuento pago inicial (saldo a favor)</span>
              <span className="font-mono-tabular font-semibold">-{formatCop(creditApplied)}</span>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-white/10 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs text-slate-400">Neto a pagar ahora</div>
            <div className="font-mono-tabular text-3xl font-bold text-[#FACC15] mt-0.5">
              {formatCop(netToPay)}
            </div>
            {creditApplied > 0 && (
              <div className="text-[11px] text-slate-400 mt-1">
                Saldo restante tras descuento:{' '}
                <strong className="text-slate-200 font-mono-tabular">{formatCop(remainingCredit)}</strong>
              </div>
            )}
          </div>
          <Smartphone className="w-5 h-5 text-[#FACC15] shrink-0" />
        </div>
      </div>

      {netToPay === 0 ? (
        <div className="space-y-3">
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            Tu pago inicial cubre el 100% de esta comisión. No necesitas transferir dinero adicional.
          </div>
          {zeroError && <p className="text-xs text-red-600 font-medium">{zeroError}</p>}
          <button
            type="button"
            disabled={submittingZero}
            onClick={handleSettleZeroBalance}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Unlock className="w-4 h-4" />
            {submittingZero ? 'Procesando...' : 'Descontar de pago inicial y desbloquear'}
          </button>
        </div>
      ) : (
        <NequiCheckoutWidget
          plate={plateDoc.plate}
          amount={netToPay}
          paymentType="settlement"
          submitLabel={
            isBlockedMode ? 'Confirmar pago Wompi y desbloquear' : 'Registrar pago Wompi (10%)'
          }
          onApproved={async (receipt) => {
            await onSettled(receipt);
          }}
        />
      )}
    </div>
  );
}

interface PlatformLockScreenProps {
  driverUid: string;
  plateDoc: MotorcyclePlate;
  wompiCutoffCop?: number;
  onUnlocked: (receipt?: OfficialPaymentReceipt) => Promise<void>;
}

export function PlatformLockScreen({
  driverUid,
  plateDoc,
  wompiCutoffCop,
  onUnlocked,
}: PlatformLockScreenProps) {
  const [liveCutoffCop, setLiveCutoffCop] = useState<number>(
    wompiCutoffCop ?? DEFAULT_WOMPI_CUTOFF_COP
  );

  useEffect(() => {
    if (typeof wompiCutoffCop === 'number' && Number.isFinite(wompiCutoffCop)) {
      setLiveCutoffCop(wompiCutoffCop);
      return;
    }
    let active = true;
    void fetchWompiCutoffCop()
      .then((cutoff) => {
        if (active) setLiveCutoffCop(cutoff);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [wompiCutoffCop]);

  return (
    <section className="max-w-xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <div className="bg-white border border-red-200 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-red-600 mb-1">
              Plataforma bloqueada · Moxi · Placa {plateDoc.plate}
            </div>
            <h1 className="font-display text-2xl font-bold text-[#111827] text-balance">
              Pago de comisión del 10% pendiente
            </h1>
            <p className="text-sm text-slate-600 mt-1 leading-relaxed">
              Tus viajes sin liquidar alcanzaron{' '}
              <strong className="font-mono-tabular text-[#111827]">
                {formatCop(plateDoc.unsettledGross)}
              </strong>{' '}
              (límite de {formatCop(liveCutoffCop > 0 ? liveCutoffCop : DEFAULT_WOMPI_CUTOFF_COP)}).{' '}
              {plateDoc.prepaidCredit > 0
                ? 'Tu pago inicial se descontará automáticamente del 10% a pagar.'
                : 'Realiza el pago del 10% mediante el link oficial de Wompi o por notificación Push Nequi para desbloquear tu cuenta Moxi.'}
            </p>
          </div>
        </div>

        <NequiPaymentBox
          driverUid={driverUid}
          plateDoc={plateDoc}
          onSettled={onUnlocked}
          isBlockedMode={true}
        />
      </div>
    </section>
  );
}

interface CommissionWalletCardProps {
  driverUid: string;
  plateDoc: MotorcyclePlate;
  wompiCutoffCop?: number;
  onSettled: () => Promise<void>;
}

export function CommissionWalletCard({
  driverUid,
  plateDoc,
  wompiCutoffCop,
  onSettled,
}: CommissionWalletCardProps) {
  const [activePanel, setActivePanel] = useState<'none' | 'prepay' | 'settle'>('none');
  const [prepayAmount, setPrepayAmount] = useState<string>('5000');
  const [payments, setPayments] = useState<CommissionPayment[]>([]);
  const [confirmedReceipt, setConfirmedReceipt] = useState<OfficialPaymentReceipt | null>(null);
  const [liveCutoffCop, setLiveCutoffCop] = useState<number>(
    wompiCutoffCop ?? DEFAULT_WOMPI_CUTOFF_COP
  );

  useEffect(() => {
    if (typeof wompiCutoffCop === 'number' && Number.isFinite(wompiCutoffCop)) {
      setLiveCutoffCop(wompiCutoffCop);
      return;
    }
    let active = true;
    void fetchWompiCutoffCop()
      .then((cutoff) => {
        if (active) setLiveCutoffCop(cutoff);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [wompiCutoffCop]);

  useEffect(() => {
    let mounted = true;
    void fetchPaymentHistory(6).then((list) => {
      if (mounted) setPayments(list);
    });
    return () => {
      mounted = false;
    };
  }, [driverUid, plateDoc.lastPaymentId]);

  const hasActiveCutoff = liveCutoffCop > 0;
  const progressPct = hasActiveCutoff
    ? Math.min(100, Math.round((plateDoc.unsettledGross / liveCutoffCop) * 100))
    : 0;
  const netEstimated = Math.max(0, plateDoc.unsettledCommission - plateDoc.prepaidCredit);
  const parsedPrepayAmount = Math.max(1500, Math.round(Number(prepayAmount) || 0));
  const isPrepayAmountValid = Number.isFinite(Number(prepayAmount)) && Math.round(Number(prepayAmount)) >= 1500;

  return (
    <div className="bg-white border border-[#FEF08A] rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-[#111827]">Comisión Moxi (10% por viaje)</div>
          <h3 className="text-base font-bold text-[#111827]">
            {hasActiveCutoff
              ? `Corte en ${formatCop(liveCutoffCop)} · Pasarela Wompi`
              : 'Sin bloqueo por tope ($0) · Pasarela Wompi'}
          </h3>
        </div>
        <Receipt className="w-5 h-5 text-slate-400 shrink-0" />
      </div>

      {confirmedReceipt && (
        <PaymentConfirmationCard
          receipt={confirmedReceipt}
          onDismiss={() => setConfirmedReceipt(null)}
        />
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-600">Acumulado viajes sin liquidar</span>
          <span className="font-mono-tabular font-bold text-[#111827]">
            {hasActiveCutoff
              ? `${formatCop(plateDoc.unsettledGross)} / ${formatCop(liveCutoffCop)}`
              : `${formatCop(plateDoc.unsettledGross)} · Sin tope ($0)`}
          </span>
        </div>
        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              !hasActiveCutoff
                ? 'bg-emerald-500'
                : progressPct >= 85
                  ? 'bg-amber-500'
                  : 'bg-[#FACC15]'
            }`}
            style={{ width: `${hasActiveCutoff ? progressPct : plateDoc.unsettledGross > 0 ? 15 : 0}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5 pt-1">
        <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] p-3">
          <div className="text-[11px] text-slate-500">Pago inicial</div>
          <div className="font-mono-tabular text-sm font-bold text-emerald-700 mt-0.5">
            {formatCop(plateDoc.prepaidCredit)}
          </div>
        </div>
        <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] p-3">
          <div className="text-[11px] text-slate-500">10% causado</div>
          <div className="font-mono-tabular text-sm font-bold text-[#111827] mt-0.5">
            {formatCop(plateDoc.unsettledCommission)}
          </div>
        </div>
        <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] p-3">
          <div className="text-[11px] text-slate-500">Neto a pagar</div>
          <div className="font-mono-tabular text-sm font-bold text-[#111827] mt-0.5">
            {formatCop(netEstimated)}
          </div>
        </div>
      </div>

      {/* Action Buttons: Generate Initial Payment or Settle Early */}
      {activePanel === 'none' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setActivePanel('prepay')}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-semibold hover:bg-black transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4 text-[#FACC15]" />
            Generar pago inicial
          </button>

          {plateDoc.unsettledGross > 0 && (
            <button
              type="button"
              onClick={() => setActivePanel('settle')}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] transition-colors cursor-pointer"
            >
              Liquidar 10% ahora
            </button>
          )}
        </div>
      )}

      {/* Initial Prepayment Panel */}
      {activePanel === 'prepay' && (
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div>
            <div className="text-xs font-bold text-[#111827]">Pago inicial con Wompi</div>
            <p className="text-[11px] text-slate-500 mt-1">
              Elige el valor de abono inicial (mínimo $1.500 COP). Este saldo se descontará automáticamente al
              momento de pedir el pago del 10%.
            </p>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Valor del pago inicial (COP)
            </label>
            <input
              type="number"
              min={1500}
              step={100}
              value={prepayAmount}
              onChange={(e) => setPrepayAmount(e.target.value)}
              placeholder="5000"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
            />
          </div>

          {!isPrepayAmountValid ? (
            <div className="space-y-2">
              <p className="text-xs text-red-600 font-medium">
                Ingresa un monto mínimo de $1.500 COP para cobro por pasarela Wompi.
              </p>
              <button
                type="button"
                onClick={() => setActivePanel('none')}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <NequiCheckoutWidget
              plate={plateDoc.plate}
              amount={parsedPrepayAmount}
              paymentType="prepayment"
              submitLabel="Registrar pago inicial"
              onCancel={() => setActivePanel('none')}
              onApproved={async (receipt) => {
                setConfirmedReceipt(receipt);
                setActivePanel('none');
                await onSettled();
              }}
            />
          )}
        </div>
      )}

      {/* Early 10% Settlement Form */}
      {activePanel === 'settle' && plateDoc.unsettledGross > 0 && (
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <NequiPaymentBox
            driverUid={driverUid}
            plateDoc={plateDoc}
            onSettled={async (receipt) => {
              if (receipt) setConfirmedReceipt(receipt);
              setActivePanel('none');
              await onSettled();
            }}
            isBlockedMode={false}
          />
          <button
            type="button"
            onClick={() => setActivePanel('none')}
            className="w-full text-xs text-slate-500 hover:text-slate-700 py-1 cursor-pointer"
          >
            Ocultar formulario de pago
          </button>
        </div>
      )}

      {payments.length > 0 && (
        <div className="pt-3 border-t border-slate-100 space-y-2">
          <div className="text-xs font-medium text-slate-500">Movimientos Wompi / Nequi</div>
          <div className="divide-y divide-slate-100">
            {payments.map((pay) => {
              const officialId = pay.wompiTransactionId || pay.referenceCode;
              const approvedDate = pay.approvedAtIso
                ? formatExactDateTime(pay.approvedAtIso)
                : pay.createdAt?.toDate
                ? formatExactDateTime(pay.createdAt.toDate())
                : 'Reciente';
              const officialStatus = pay.wompiStatus || 'APPROVED';

              return (
                <div key={pay.paymentId} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-slate-700 flex-wrap">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="font-semibold text-[#111827]">
                        {pay.paymentType === 'prepayment' ? 'Pago inicial' : 'Liquidación 10%'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular font-semibold text-emerald-700">
                        {officialStatus}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 font-mono-tabular break-all">
                      Comprobante oficial: <strong className="text-[#111827]">{officialId}</strong>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-tabular">{approvedDate}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-tabular font-semibold text-[#111827]">
                      {formatCop(pay.commissionPaid)}
                    </div>
                    {(pay.creditApplied ?? 0) > 0 && (
                      <div className="text-[10px] text-emerald-700 font-mono-tabular">
                        Desc. -{formatCop(pay.creditApplied)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
