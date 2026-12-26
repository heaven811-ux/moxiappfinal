import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Headphones,
  HelpCircle,
  LogIn,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  SUPPORT_TICKET_MOTIVOS,
  type SupportTicket,
  type UserProfile,
} from '../types/motoya';
import { createSupportTicket, fetchMySupportTickets } from '../lib/supabaseService';

interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

const MOXI_FAQS: readonly FaqItem[] = [
  {
    id: 'validar-placa',
    category: 'Seguridad y abordaje',
    question: '¿Cómo validar la placa por foto?',
    answer:
      'Cuando abordes una moto en la calle, entra a la pestaña "Viajar", elige "Abordar moto en la calle (Tipo Taxi)" y toca el botón amarillo "Tomar foto a la placa". Enfoca la placa amarilla directamente con la cámara en vivo (sin fotos de galería). Moxi leerá la placa automáticamente, comprobará que el conductor esté APROBADO y activará el viaje junto con tu Señal de color y PIN de 4 dígitos. Si eres conductor, debes tomar la foto en vivo de tu placa desde la pestaña "Conductor" cada vez que te conectes para quedar DISPONIBLE.',
  },
  {
    id: 'tiempo-minimo',
    category: 'Tarifas y cobros',
    question: '¿Por qué hay un tiempo mínimo de 5 minutos?',
    answer:
      'El tarifario oficial vigente de Moxi contempla un arranque base más una tarifa mínima de 5 minutos para garantizar que cada trayecto corto cubra el desplazamiento inicial, el combustible y el tiempo de atención del conductor. Puedes consultar los valores oficiales actualizados en la pestaña "Tarifas" en modo solo lectura.',
  },
  {
    id: 'recargar-nequi-wompi',
    category: 'Pagos y comisiones',
    question: '¿Cómo recargar saldo por Nequi / Wompi?',
    answer:
      'Si eres conductor, ingresa a la pestaña "Conductor" y baja hasta tu Billetera de Comisiones Moxi. Allí verás tu comisión pendiente (10% de cada trayecto) o tu saldo inicial prepagado. Toca el botón de pago con Wompi / Nequi, completa la transacción con tu número Nequi y regresa a la app para verificar automáticamente el comprobante aprobado. Si alcanzas el tope de corte configurado por la plataforma (predeterminado $60.000 COP), la plataforma se bloquea temporalmente hasta liquidar ese saldo.',
  },
  {
    id: 'subir-documento',
    category: 'Conductores y KYC',
    question: '¿Cómo subir un documento pendiente?',
    answer:
      'Ingresa a la pestaña "Conductor" y toca el botón discreto "Ver mi vehículo y documentos". Se abrirá una ventana con el detalle de tu placa y la lista de documentos cargados o pendientes (Cédula frente y reverso, Licencia de Conducción, SOAT, Tarjeta de Propiedad y Selfie con cédula). Captura con la cámara en vivo el papel faltante y toca "Guardar cambios" para enviarlo al Panel Administrador.',
  },
  {
    id: 'senal-color-pin',
    category: 'Encuentro seguro',
    question: '¿Cómo funciona la Señal de color y el PIN de inicio?',
    answer:
      'Al activar un viaje, Moxi genera una Señal de color (como Amarillo Moxi) y un PIN único de 4 dígitos en la pantalla del pasajero. Muéstrale tu pantalla al conductor o dile el PIN para que confirme el abordaje en su aplicación e inicie el taxímetro sincronizado.',
  },
  {
    id: 'calificaciones',
    category: 'Reputación mutua',
    question: '¿Cómo funcionan las calificaciones y comentarios?',
    answer:
      'Al finalizar cualquier viaje, tanto el pasajero como el conductor califican la experiencia de 1 a 5 estrellas y pueden dejar etiquetas rápidas o un comentario. Antes de aceptar o iniciar un próximo viaje, puedes tocar el nombre o fotografía de la otra persona para ver su promedio real y todos los comentarios históricos.',
  },
];

interface HelpCenterProps {
  isSignedIn: boolean;
  userProfile: UserProfile | null;
  fallbackName?: string;
  onRequestSignIn?: () => void;
  onBackFromHelp?: () => void;
  isNightMode?: boolean;
}

export function HelpCenter({
  isSignedIn,
  userProfile,
  fallbackName,
  onRequestSignIn,
  onBackFromHelp,
  isNightMode = false,
}: HelpCenterProps) {
  const [activeTab, setActiveTab] = useState<'faq' | 'chat'>('faq');
  const [openFaqId, setOpenFaqId] = useState<string>(MOXI_FAQS[0].id);

  const [motivo, setMotivo] = useState<string>(SUPPORT_TICKET_MOTIVOS[0]);
  const [mensaje, setMensaje] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formFeedback, setFormFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState<boolean>(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    if (!isSignedIn) {
      setTickets([]);
      return;
    }
    setLoadingTickets(true);
    setTicketsError(null);
    try {
      const list = await fetchMySupportTickets();
      setTickets(list);
    } catch (err) {
      setTicketsError(
        err instanceof Error ? err.message : 'No se pudieron consultar tus mensajes enviados.'
      );
    } finally {
      setLoadingTickets(false);
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (activeTab === 'chat' && isSignedIn) {
      void loadTickets();
    }
  }, [activeTab, isSignedIn, loadTickets]);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn) {
      onRequestSignIn?.();
      return;
    }
    setFormFeedback(null);
    const trimmed = mensaje.trim();
    if (trimmed.length < 5) {
      setFormFeedback({
        type: 'error',
        message: 'Por favor escribe un mensaje de al menos 5 caracteres para poder ayudarte.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const created = await createSupportTicket({
        motivo,
        mensaje: trimmed,
        nombre: userProfile?.fullName || fallbackName || 'Usuario Moxi',
        telefono: userProfile?.phone || '',
      });
      setTickets((prev) => [created, ...prev]);
      setMensaje('');
      setFormFeedback({
        type: 'success',
        message:
          '¡Tu mensaje fue enviado al Administrador de Moxi! Aquí abajo podrás ver su respuesta apenas te atiendan.',
      });
    } catch (err) {
      setFormFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo enviar tu solicitud al Administrador.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      {/* Header Banner */}
      <div className={`bg-[#111827] text-white rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm ${isNightMode ? 'border border-[#2A3550]' : ''}`}>
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#FACC15] text-[#111827] text-xs font-bold">
            <Headphones className="w-3.5 h-3.5" />
            <span>Central de Soporte Moxi</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
            Centro de Ayuda y Soporte
          </h1>
          <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
            Resuelve dudas al instante o comunícate directamente con nuestro equipo administrador.
          </p>
        </div>

        {onBackFromHelp && (
          <button
            type="button"
            onClick={onBackFromHelp}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
          >
            Volver
          </button>
        )}
      </div>

      {/* 2 Primary Help Tabs */}
      <div
        role="tablist"
        aria-label="Opciones del Centro de Ayuda"
        className={`grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 border rounded-2xl shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550]' : 'bg-white border-[#FEF08A]'}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'faq'}
          onClick={() => setActiveTab('faq')}
          className={`min-h-[48px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'faq'
              ? 'bg-[#FACC15] text-[#111827] shadow-sm'
              : isNightMode
              ? 'text-[#CBD5E1] hover:text-white hover:bg-[#1E293B]'
              : 'text-slate-600 hover:text-[#111827] hover:bg-[#FFFBEB]'
          }`}
        >
          <HelpCircle className="w-4 h-4 shrink-0" />
          <span className="whitespace-nowrap">Preguntas Frecuentes</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chat'}
          onClick={() => setActiveTab('chat')}
          className={`min-h-[48px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'chat'
              ? 'bg-[#FACC15] text-[#111827] shadow-sm'
              : isNightMode
              ? 'text-[#CBD5E1] hover:text-white hover:bg-[#1E293B]'
              : 'text-slate-600 hover:text-[#111827] hover:bg-[#FFFBEB]'
          }`}
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span className="whitespace-nowrap">Chat Central / Reportar problema</span>
        </button>
      </div>

      {/* TAB 1: Preguntas Frecuentes */}
      {activeTab === 'faq' && (
        <div className="space-y-4">
          <div className={`border rounded-3xl overflow-hidden shadow-sm divide-y ${isNightMode ? 'bg-[#161D31] border-[#2A3550] divide-[#2A3550]' : 'bg-white border-[#FEF08A] divide-[#FEF08A]'}`}>
            {MOXI_FAQS.map((item, idx) => {
              const isOpen = openFaqId === item.id;
              return (
                <div key={item.id} className="transition-colors">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqId(isOpen ? '' : item.id)}
                    className={`w-full text-left px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                      isOpen
                        ? isNightMode ? 'bg-[#1E293B]' : 'bg-[#FFFBEB]'
                        : isNightMode ? 'hover:bg-[#1E293B]/60' : 'hover:bg-[#FEFCE8]/60'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className={`text-[11px] font-semibold ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                        0{idx + 1}. {item.category}
                      </div>
                      <h2 className={`text-sm sm:text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                        {item.question}
                      </h2>
                    </div>
                    <span
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform ${
                        isOpen
                          ? 'bg-[#FACC15] text-[#111827] rotate-180'
                          : isNightMode
                          ? 'bg-[#1E293B] border border-[#334155] text-white'
                          : 'bg-[#FEFCE8] border border-[#FEF08A] text-[#111827]'
                      }`}
                    >
                      <ChevronDown className="w-4 h-4" />
                    </span>
                  </button>

                  {isOpen && (
                    <div className={`px-5 sm:px-6 pb-5 pt-1 text-xs sm:text-sm leading-relaxed ${isNightMode ? 'bg-[#1E293B] text-[#CBD5E1]' : 'bg-[#FFFBEB] text-slate-700'}`}>
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`border rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550]' : 'bg-white border-[#FEF08A]'}`}>
            <div>
              <h3 className={`text-sm font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                ¿Sigues con dudas o tuviste un inconveniente?
              </h3>
              <p className={`text-xs mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                Escríbenos directamente en el Chat Central para que nuestro equipo te responda o te contacte por WhatsApp.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`min-h-[44px] px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${isNightMode ? 'bg-[#FACC15] hover:bg-[#EAB308] text-[#111827]' : 'bg-[#111827] hover:bg-black text-[#FACC15]'}`}
            >
              <MessageSquare className="w-4 h-4" />
              Escribir al Administrador
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Chat Central / Reportar problema */}
      {activeTab === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Friendly Greeting + Ticket Form */}
          <div className={`lg:col-span-6 border rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550]' : 'bg-white border-[#FEF08A]'}`}>
            <div className={`rounded-2xl border p-4 space-y-1.5 ${isNightMode ? 'bg-[#1E293B] border-[#334155]' : 'bg-[#FFFBEB] border-[#FEF08A]'}`}>
              <div className={`flex items-center gap-2 text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                <span className="w-8 h-8 rounded-xl bg-[#FACC15] text-[#111827] flex items-center justify-center shrink-0">
                  <Headphones className="w-4 h-4" />
                </span>
                <span>¡Hola! Estamos aquí para apoyarte</span>
              </div>
              <p className={`text-xs leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                Cuéntanos qué sucedió. Tu mensaje llega directo al Panel Administrador de Moxi y podrás leer la respuesta aquí mismo.
              </p>
            </div>

            {!isSignedIn ? (
              <div className={`rounded-2xl border p-5 text-center space-y-3 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-[#FEF08A] bg-[#FEFCE8]'}`}>
                <p className={`text-sm font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                  Inicia sesión para enviar un mensaje al Administrador y hacer seguimiento a tus casos.
                </p>
                {onRequestSignIn && (
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    Iniciar sesión con Google
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitTicket} className="space-y-4">
                <div>
                  <label className={`block text-xs font-bold mb-2 ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    Selecciona el motivo de tu consulta
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SUPPORT_TICKET_MOTIVOS.map((item) => {
                      const active = motivo === item;
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setMotivo(item)}
                          className={`min-h-[42px] px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? isNightMode
                                ? 'border-[#FACC15] bg-[#FACC15] text-[#111827]'
                                : 'border-[#111827] bg-[#111827] text-[#FACC15]'
                              : isNightMode
                              ? 'border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:bg-[#1E293B] hover:text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-[#FFFBEB]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="support-message-input"
                      className={`text-xs font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}
                    >
                      Describe tu caso o pregunta
                    </label>
                    <span className={`text-[11px] font-mono-tabular ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                      {mensaje.length}/1200
                    </span>
                  </div>
                  <textarea
                    id="support-message-input"
                    required
                    rows={5}
                    maxLength={1200}
                    value={mensaje}
                    onChange={(e) => {
                      setMensaje(e.target.value);
                      if (formFeedback) setFormFeedback(null);
                    }}
                    placeholder="Ej. Hice una recarga por Nequi hace 5 minutos o necesito ayuda con mi documento de SOAT..."
                    className={`w-full px-3.5 py-3 rounded-2xl border text-sm focus:outline-none focus:ring-2 resize-y ${isNightMode ? 'border-[#334155] bg-[#161D31] text-white placeholder-[#94A3B8] focus:ring-[#FACC15]' : 'border-slate-200 bg-white text-[#111827] focus:ring-[#111827]'}`}
                  />
                </div>

                {formFeedback && (
                  <div
                    role={formFeedback.type === 'error' ? 'alert' : 'status'}
                    className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold ${
                      formFeedback.type === 'error'
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    {formFeedback.type === 'error' ? (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{formFeedback.message}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] font-bold text-sm disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>{submitting ? 'Enviando al Administrador...' : 'Enviar al Administrador'}</span>
                </button>
              </form>
            )}
          </div>

          {/* Right: User's Sent Tickets & Admin Responses */}
          <div className={`lg:col-span-6 border rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm ${isNightMode ? 'bg-[#161D31] border-[#2A3550]' : 'bg-white border-[#FEF08A]'}`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className={`text-base font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                  Mis solicitudes y respuestas
                </h2>
                <p className={`text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                  Consulta el estado y las respuestas enviadas por el Administrador.
                </p>
              </div>
              {isSignedIn && (
                <button
                  type="button"
                  onClick={() => void loadTickets()}
                  disabled={loadingTickets}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${isNightMode ? 'border-[#334155] bg-[#1E293B] text-white hover:bg-[#334155]' : 'border-[#FEF08A] bg-[#FFFBEB] text-[#111827] hover:bg-[#FEFCE8]'}`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingTickets ? 'animate-spin' : ''}`} />
                  Actualizar
                </button>
              )}
            </div>

            {ticketsError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-medium">
                {ticketsError}
              </div>
            )}

            {!isSignedIn ? (
              <div className={`py-10 text-center text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                Inicia sesión para consultar tu historial de mensajes con soporte.
              </div>
            ) : loadingTickets && tickets.length === 0 ? (
              <div className={`py-10 text-center text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                Cargando tus mensajes de ayuda...
              </div>
            ) : tickets.length === 0 ? (
              <div className={`rounded-2xl border p-6 text-center space-y-1.5 ${isNightMode ? 'bg-[#1E293B] border-[#334155]' : 'bg-[#FFFBEB] border-[#FEF08A]'}`}>
                <MessageSquare className={`w-7 h-7 mx-auto ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-400'}`} />
                <div className={`text-sm font-semibold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                  Aún no has enviado mensajes de ayuda
                </div>
                <p className={`text-xs ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                  Cuando envíes una consulta o reporte desde el formulario, aparecerá aquí con su respuesta.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {tickets.map((ticket) => {
                  const isResolved = ticket.estado === 'RESUELTO';
                  const formattedDate = ticket.createdAt
                    ? new Date(ticket.createdAt).toLocaleString('es-CO', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                    : 'Reciente';
                  return (
                    <div
                      key={ticket.id}
                      className={`rounded-2xl border p-4 space-y-2.5 ${isNightMode ? 'border-[#334155] bg-[#1E293B]' : 'border-[#FEF08A] bg-[#FEFCE8]/70'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className={`text-xs font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            {ticket.motivo}
                          </div>
                          <div className={`text-[11px] font-mono-tabular ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                            {formattedDate}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                            isResolved
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-[#FACC15] text-[#111827]'
                          }`}
                        >
                          {isResolved ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>{ticket.estado}</span>
                        </span>
                      </div>

                      <p className={`text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${isNightMode ? 'text-[#E2E8F0]' : 'text-slate-800'}`}>
                        {ticket.mensaje}
                      </p>

                      {ticket.respuestaAdmin ? (
                        <div className={`rounded-xl border p-3 space-y-1 ${isNightMode ? 'bg-[#0F172A] border-emerald-500/40' : 'bg-white border-emerald-200'}`}>
                          <div className={`flex items-center gap-1.5 text-[11px] font-bold ${isNightMode ? 'text-emerald-400' : 'text-emerald-800'}`}>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Respuesta del Administrador</span>
                          </div>
                          <p className={`text-xs whitespace-pre-wrap leading-relaxed ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            {ticket.respuestaAdmin}
                          </p>
                        </div>
                      ) : (
                        <div className={`text-[11px] ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                          En espera de respuesta de nuestro equipo administrador.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
