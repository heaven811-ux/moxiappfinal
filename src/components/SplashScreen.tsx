import { useEffect, useState } from 'react';

interface SplashScreenProps {
  visibleDurationMs?: number;
  fadeDurationMs?: number;
}

export function SplashScreen({
  visibleDurationMs = 1500,
  fadeDurationMs = 500,
}: SplashScreenProps) {
  const [fadingOut, setFadingOut] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => {
      setFadingOut(true);
    }, visibleDurationMs);

    const removeTimer = window.setTimeout(() => {
      setUnmounted(true);
    }, visibleDurationMs + fadeDurationMs);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [visibleDurationMs, fadeDurationMs]);

  if (unmounted) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[12000] bg-[#FEFCE8] flex flex-col items-center justify-center p-6 select-none transition-opacity duration-500 ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="animate-moxi-splash flex flex-col items-center gap-4">
        <div className="w-48 h-48 sm:w-56 sm:h-56 rounded-[2rem] bg-white border-2 border-[#FEF08A] shadow-xl flex items-center justify-center p-3">
          <img
            src="/logo-moxi.png"
            alt="Moxi"
            className="w-full h-full object-contain"
          />
        </div>
        <p className="font-display text-sm sm:text-base font-bold tracking-wide text-[#111827]/80">
          Tu moto-taxi seguro
        </p>
      </div>
    </div>
  );
}
