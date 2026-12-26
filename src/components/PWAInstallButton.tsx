import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X } from 'lucide-react';

const IOS_INSTALL_GUIDE_DISMISSED_KEY = 'moxi_ios_install_guide_dismissed';

function markIOSGuideDismissed() {
  try {
    window.localStorage.setItem(IOS_INSTALL_GUIDE_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage quota / private mode errors
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const handleCloseIOSGuide = () => {
    markIOSGuideDismissed();
    setShowIOSGuide(false);
  };

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Instalar app Moxi"
        className={
          compact
            ? 'min-h-[40px] px-2.5 sm:px-3 py-2 rounded-xl bg-[#FACC15] border border-[#111827] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors'
            : 'min-h-[48px] px-5 py-3 rounded-xl border border-[#111827] bg-white hover:bg-[#FFFBEB] text-[#111827] text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>Instalar app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Instalar app Moxi en iPhone"
          className={
            compact
              ? 'min-h-[40px] px-2.5 sm:px-3 py-2 rounded-xl bg-[#FACC15] border border-[#111827] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors'
              : 'min-h-[48px] px-5 py-3 rounded-xl border border-[#111827] bg-white hover:bg-[#FFFBEB] text-[#111827] text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors'
          }
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className={compact ? 'hidden sm:inline' : ''}>Instalar app</span>
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Instalar Moxi en iPhone"
              className="fixed inset-0 z-[11000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
              onClick={handleCloseIOSGuide}
            >
              <div
                className="w-full max-w-sm max-h-[85vh] overflow-y-auto rounded-3xl bg-white border-2 border-[#FEF08A] p-5 sm:p-6 shadow-2xl space-y-4 mt-12 mb-4 sm:my-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src="/logo-moxi.png"
                      alt="Moxi"
                      className="w-12 h-12 rounded-2xl border border-[#FEF08A] bg-white object-contain p-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-bold text-[#111827] leading-tight">
                        Instalar Moxi en iPhone
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Agrega el ícono oficial a tu pantalla de inicio
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCloseIOSGuide}
                    aria-label="Cerrar ventana"
                    className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[#111827] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <ol className="space-y-2.5 text-xs text-slate-700 bg-[#FFFBEB] border border-[#FEF08A] rounded-2xl p-4">
                  <li className="flex items-start gap-2">
                    <span className="font-bold text-[#111827]">1.</span>
                    <span>
                      Toca el botón <strong className="inline-flex items-center gap-1 text-[#111827]"><Share className="w-3.5 h-3.5" /> Compartir</strong> en la barra inferior de Safari.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-bold text-[#111827]">2.</span>
                    <span>
                      Desliza hacia abajo y selecciona <strong className="text-[#111827]">Agregar a inicio</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-bold text-[#111827]">3.</span>
                    <span>
                      Toca <strong className="text-[#111827]">Agregar</strong> para ver el patico de Moxi junto a tus apps.
                    </span>
                  </li>
                </ol>

                <button
                  type="button"
                  onClick={handleCloseIOSGuide}
                  className="w-full min-h-[46px] rounded-xl bg-[#111827] text-[#FACC15] text-sm font-bold hover:bg-black cursor-pointer transition-colors"
                >
                  Entendido
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};
