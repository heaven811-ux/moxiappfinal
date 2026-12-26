import { useEffect, useState } from 'react';

export function useNightMode(): boolean {
  const [isNightMode, setIsNightMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const h = new Date().getHours();
    // Night mode active between 18:00 (6 PM) and 05:59 (5:59 AM)
    return h >= 18 || h < 6;
  });

  useEffect(() => {
    const check = () => {
      const h = new Date().getHours();
      setIsNightMode(h >= 18 || h < 6);
    };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return isNightMode;
}
