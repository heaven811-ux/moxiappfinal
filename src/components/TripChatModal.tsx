import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquare, RotateCw, Send, ShieldCheck, X } from 'lucide-react';
import { getBrowserSupabaseClient } from '../lib/supabaseService';
import { getViajeChatMessagesApi, sendViajeChatMessageApi, type ViajeChatMessage } from '../lib/kycClient';

interface ChatUiMessage extends ViajeChatMessage {
  optimistic?: boolean;
  failed?: boolean;
}

interface TripChatModalProps {
  rideId: string;
  viewerRole: 'passenger' | 'driver';
  viewerUid: string;
  viewerName: string;
  rideStatus: string;
  isOpen: boolean;
  onClose: () => void;
  onUnreadCountChange?: (count: number) => void;
}

const DRIVER_QUICK_RESPONSES = [
  'Ya voy llegando',
  'Estoy en el punto',
  '¿Cuál es tu referencia?',
];

const PASSENGER_QUICK_RESPONSES = [
  'Ya salgo',
  'Estoy en la esquina',
  'Te veo en el mapa',
];

function getLastSeenStorageKey(rideId: string, viewerRole: 'passenger' | 'driver'): string {
  return `moxi_chat_last_seen_${rideId}_${viewerRole}`;
}

function readLastSeenId(rideId: string, viewerRole: 'passenger' | 'driver'): number {
  try {
    const raw = window.localStorage.getItem(getLastSeenStorageKey(rideId, viewerRole));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeLastSeenId(rideId: string, viewerRole: 'passenger' | 'driver', id: number): void {
  try {
    window.localStorage.setItem(getLastSeenStorageKey(rideId, viewerRole), String(id));
  } catch {
    // Ignore storage errors
  }
}

export function TripChatModal({
  rideId,
  viewerRole,
  viewerUid,
  viewerName,
  rideStatus,
  isOpen,
  onClose,
  onUnreadCountChange,
}: TripChatModalProps) {
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isOpenRef = useRef(isOpen);
  const onCloseRef = useRef(onClose);
  const onUnreadCountChangeRef = useRef(onUnreadCountChange);

  isOpenRef.current = isOpen;
  onCloseRef.current = onClose;
  onUnreadCountChangeRef.current = onUnreadCountChange;

  const isClosed = rideStatus !== 'active';

  // Auto-close modal if ride becomes FINALIZADO or CANCELADO
  useEffect(() => {
    if (isClosed && isOpen) {
      onCloseRef.current();
    }
  }, [isClosed, isOpen]);

  const syncUnreadAndSeen = useCallback(
    (list: ChatUiMessage[]) => {
      if (!rideId) return;
      const maxId = list.reduce((max, m) => (m.id > max ? m.id : max), 0);
      if (isOpenRef.current) {
        if (maxId > 0) {
          writeLastSeenId(rideId, viewerRole, maxId);
        }
        onUnreadCountChangeRef.current?.(0);
      } else {
        const lastSeen = readLastSeenId(rideId, viewerRole);
        const unread = list.filter(
          (m) => m.id > 0 && m.sender_role !== viewerRole && m.id > lastSeen
        ).length;
        onUnreadCountChangeRef.current?.(unread);
      }
    },
    [rideId, viewerRole]
  );

  const syncUnreadRef = useRef(syncUnreadAndSeen);
  syncUnreadRef.current = syncUnreadAndSeen;

  const loadMessages = useCallback(async () => {
    if (!rideId) return;
    try {
      const data = await getViajeChatMessagesApi(rideId);
      setMessages((prev) => {
        const pendingOrFailed = prev.filter(
          (m) =>
            (m.optimistic || m.failed) &&
            !data.some(
              (serverMsg) =>
                serverMsg.sender_role === m.sender_role && serverMsg.message === m.message
            )
        );
        const merged: ChatUiMessage[] = [...data, ...pendingOrFailed];
        syncUnreadRef.current(merged);
        return merged;
      });
    } catch {
      // Silent error on transient poll failure
    }
  }, [rideId]);

  const loadMessagesRef = useRef(loadMessages);
  loadMessagesRef.current = loadMessages;

  // Strictly primitive deps for Realtime chat subscription (no periodic polling)
  useEffect(() => {
    if (!rideId) return;
    void loadMessagesRef.current();
    if (isClosed) return;

    const handleResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void loadMessagesRef.current();
      }
    };
    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    let activeChannel: any = null;
    let activeSupabase: any = null;
    let cancelled = false;

    const setupRealtime = async () => {
      const supabase = await getBrowserSupabaseClient();
      if (!supabase || cancelled) return;
      activeSupabase = supabase;
      const channel = supabase
        .channel(`viaje_chat_${rideId}_${viewerRole}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'viaje_chat',
            filter: `viaje_id=eq.${rideId}`,
          },
          (payload: { new: ViajeChatMessage }) => {
            const newMsg = payload.new;
            if (!newMsg) return;
            setMessages((prev) => {
              if (prev.some((m) => m.id === newMsg.id)) return prev;
              const matchOptimisticIdx = prev.findIndex(
                (m) =>
                  m.optimistic &&
                  m.sender_role === newMsg.sender_role &&
                  m.message === newMsg.message
              );
              const next: ChatUiMessage[] =
                matchOptimisticIdx >= 0
                  ? prev.map((m, idx) => (idx === matchOptimisticIdx ? newMsg : m))
                  : [...prev, newMsg];
              syncUnreadRef.current(next);
              return next;
            });
          }
        )
        .subscribe();
      activeChannel = channel;
    };

    void setupRealtime();

    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      if (activeSupabase && activeChannel) {
        void activeSupabase.removeChannel(activeChannel);
      }
    };
  }, [rideId, viewerRole, isClosed]);

  useEffect(() => {
    if (isOpen) {
      syncUnreadRef.current(messages);
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const sendMessageOptimistic = async (text: string, retryTempId?: number) => {
    const tempId = retryTempId ?? -(Date.now() * 1000 + Math.floor(Math.random() * 1000));
    const optimisticMsg: ChatUiMessage = {
      id: tempId,
      viaje_id: rideId,
      sender_uid: viewerUid,
      sender_role: viewerRole,
      sender_name: viewerName || (viewerRole === 'driver' ? 'Conductor' : 'Pasajero'),
      message: text,
      created_at: new Date().toISOString(),
      optimistic: true,
      failed: false,
    };

    setErrorMsg(null);
    setMessages((prev) => {
      if (retryTempId !== undefined) {
        return prev.map((m) => (m.id === retryTempId ? optimisticMsg : m));
      }
      return [...prev, optimisticMsg];
    });

    try {
      const created = await sendViajeChatMessageApi(rideId, text, viewerRole, viewerName);
      setMessages((prev) => {
        const alreadyInsertedByRealtime = prev.some((m) => m.id === created.id);
        const next: ChatUiMessage[] = alreadyInsertedByRealtime
          ? prev.filter((m) => m.id !== tempId)
          : prev.map((m) => (m.id === tempId ? created : m));
        syncUnreadRef.current(next);
        return next;
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, optimistic: false, failed: true } : m))
      );
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    }
  };

  const handleSend = (textToSend?: string) => {
    const text = (textToSend ?? inputText).trim();
    if (!text || isClosed) return;
    if (!textToSend) {
      setInputText('');
    }
    void sendMessageOptimistic(text);
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const quickResponses =
    viewerRole === 'driver' ? DRIVER_QUICK_RESPONSES : PASSENGER_QUICK_RESPONSES;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chat del viaje"
      className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="relative flex h-[580px] max-h-[90vh] w-full max-w-md flex-col rounded-3xl bg-zinc-900 border border-zinc-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/95 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
              <MessageSquare className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Chat del Viaje</h3>
              <div className="flex items-center gap-1.5 text-xs text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Privacidad protegida (Sin teléfonos)</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar chat del viaje"
            className="rounded-full p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Closed notice */}
        {isClosed && (
          <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-2.5 text-center text-xs text-amber-300 font-medium">
            Chat cerrado automáticamente porque el viaje ha finalizado o fue cancelado.
          </div>
        )}

        {/* Message list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-zinc-950/70">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-zinc-500 p-6">
              <MessageSquare className="h-10 w-10 mb-2 opacity-30" />
              <p className="text-sm font-medium text-zinc-300">No hay mensajes aún.</p>
              <p className="text-xs text-zinc-500 mt-1">
                Escribe un mensaje o usa las respuestas rápidas para coordinar el punto de encuentro.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isMine = m.sender_role === viewerRole;
              const roleLabel = m.sender_role === 'driver' ? 'Conductor' : 'Pasajero';
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <span className="text-[11px] text-zinc-400 mb-1 px-1 font-semibold flex items-center gap-1.5">
                    <span
                      className={
                        m.sender_role === 'driver' ? 'text-amber-400' : 'text-emerald-400'
                      }
                    >
                      {roleLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-500">
                      {m.sender_name || roleLabel}
                    </span>
                  </span>
                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                      m.failed
                        ? 'bg-red-900/70 text-red-100 rounded-br-none border border-red-500/40'
                        : isMine
                        ? `${m.optimistic ? 'bg-emerald-600/80' : 'bg-emerald-600'} text-white rounded-br-none`
                        : 'bg-zinc-800 text-zinc-100 rounded-bl-none border border-zinc-700/70'
                    }`}
                  >
                    <p className="break-words leading-relaxed">{m.message}</p>
                    <div className="mt-1 flex items-center justify-end gap-2">
                      {m.failed ? (
                        <button
                          type="button"
                          onClick={() => void sendMessageOptimistic(m.message, m.id)}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-200 underline hover:text-white cursor-pointer"
                        >
                          <RotateCw className="h-3 w-3" />
                          <span>No enviado · Reintentar</span>
                        </button>
                      ) : (
                        <span
                          className={`block text-[10px] text-right ${
                            isMine ? 'text-emerald-100' : 'text-zinc-400'
                          }`}
                        >
                          {m.optimistic
                            ? 'Enviando...'
                            : new Date(m.created_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {errorMsg && (
          <div className="bg-red-500/10 border-t border-red-500/20 px-4 py-2 text-xs text-red-400 text-center">
            {errorMsg}
          </div>
        )}

        {/* Quick responses */}
        {!isClosed && (
          <div className="border-t border-zinc-800 bg-zinc-900/95 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5 px-1">
              Respuestas rápidas (Un toque):
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {quickResponses.map((qr) => (
                <button
                  key={qr}
                  type="button"
                  onClick={() => handleSend(qr)}
                  className="whitespace-nowrap rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-emerald-400 transition-colors cursor-pointer"
                >
                  {qr}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Text input footer */}
        <div className="border-t border-zinc-800 bg-zinc-900 p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isClosed}
              placeholder={isClosed ? 'Chat cerrado' : 'Escribe un mensaje al chat...'}
              maxLength={300}
              className="flex-1 rounded-2xl bg-zinc-950 border border-zinc-800 px-4 py-3 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || isClosed}
              aria-label="Enviar mensaje"
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500 text-zinc-950 font-bold hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:hover:bg-emerald-500 shadow-lg shadow-emerald-500/20 cursor-pointer"
            >
              <Send className="h-5 w-5" />
            </button>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}
