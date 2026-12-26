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

  useEffect(() => {
    hasFixRef.current = Boolean(coords);
  }, [coords]);

  const retry = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }
    setStatus('requesting');
    setWatchNonce((prev) => prev + 1);

    // Trigger an immediate position read on user click so mobile browsers prompt right away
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
    if (!enabled) return;

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }

    let cancelled = false;
    setStatus((prev) => (hasFixRef.current ? 'active' : prev === 'unsupported' ? 'requesting' : 'requesting'));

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

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled, watchNonce]);

  return {
    status,
    coords,
    accuracyMeters: coords?.accuracyMeters ?? null,
    retry,
  };
}
