import { useCallback, useEffect, useRef, useState } from 'react';

export type ContinuousGpsStatus =
  | 'requesting'
  | 'active'
  | 'denied'
  | 'error'
  | 'unsupported';

export interface ContinuousGpsCoords {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  updatedAtMs: number;
}

export interface ContinuousGpsState {
  status: ContinuousGpsStatus;
  coords: ContinuousGpsCoords | null;
  accuracyMeters: number | null;
  retry: () => void;
}

const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 10000,
};

function parseGeolocationPosition(pos: GeolocationPosition): ContinuousGpsCoords {
  const accuracyMeters =
    typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
      ? Math.max(1, Math.round(pos.coords.accuracy))
      : null;
  const speedKmh =
    typeof pos.coords.speed === 'number' &&
    Number.isFinite(pos.coords.speed) &&
    pos.coords.speed >= 0
      ? Number((pos.coords.speed * 3.6).toFixed(1))
      : null;

  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracyMeters,
    speedKmh,
    updatedAtMs: Date.now(),
  };
}

export function useContinuousGps(options?: { enabled?: boolean }): ContinuousGpsState {
  const enabled = options?.enabled ?? true;
  const [status, setStatus] = useState<ContinuousGpsStatus>(() =>
    typeof navigator === 'undefined' || !('geolocation' in navigator)
      ? 'unsupported'
      : 'requesting'
  );
  const [coords, setCoords] = useState<ContinuousGpsCoords | null>(null);
  const [watchNonce, setWatchNonce] = useState<number>(0);
  const hasFixRef = useRef<boolean>(false);
  const wakeLockSentinelRef = useRef<any>(null);

  useEffect(() => {
    hasFixRef.current = Boolean(coords);
  }, [coords]);

  const requestWakeLock = useCallback(async () => {
    if (!enabled || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    try {
      if (!wakeLockSentinelRef.current) {
        wakeLockSentinelRef.current = await (navigator.wakeLock as any).request('screen');
        wakeLockSentinelRef.current?.addEventListener?.('release', () => {
          wakeLockSentinelRef.current = null;
        });
      }
    } catch {
      // Wake lock request failed or denied
    }
  }, [enabled]);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockSentinelRef.current) {
        await wakeLockSentinelRef.current.release();
        wakeLockSentinelRef.current = null;
      }
    } catch {
      // Ignore
    }
  }, []);

  const retry = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }
    setStatus('requesting');
    setWatchNonce((prev) => prev + 1);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = parseGeolocationPosition(pos);
        hasFixRef.current = true;
        setCoords(next);
        setStatus('active');
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setStatus('denied');
        } else if (!hasFixRef.current) {
          setStatus('error');
        }
      },
      GEOLOCATION_OPTIONS
    );
  }, []);

  useEffect(() => {
    if (!enabled) {
      void releaseWakeLock();
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }

    let cancelled = false;
    setStatus((prev) => (hasFixRef.current ? 'active' : prev === 'unsupported' ? 'requesting' : 'requesting'));

    void requestWakeLock();

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        const next = parseGeolocationPosition(pos);
        hasFixRef.current = true;
        setCoords(next);
        setStatus('active');
      },
      (err) => {
        if (cancelled) return;
        if (err.code === err.PERMISSION_DENIED) {
          setStatus('denied');
        } else if (!hasFixRef.current) {
          setStatus('error');
        }
      },
      GEOLOCATION_OPTIONS
    );

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            const next = parseGeolocationPosition(pos);
            hasFixRef.current = true;
            setCoords(next);
            setStatus('active');
          },
          () => {},
          GEOLOCATION_OPTIONS
        );
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      void releaseWakeLock();
    };
  }, [enabled, watchNonce, requestWakeLock, releaseWakeLock]);

  return {
    status,
    coords,
    accuracyMeters: coords?.accuracyMeters ?? null,
    retry,
  };
}
