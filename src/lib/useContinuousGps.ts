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
  headingDegrees: number | null;
  cardinalDirection: string;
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

export function formatCardinalDirectionEs(deg: number | null | undefined): string {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 'N';
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return dirs[Math.round(normalized / 45) % 8];
}

function haversineDistMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function parseGeolocationPosition(
  pos: GeolocationPosition,
  prevFix?: { lat: number; lng: number; headingDegrees: number | null } | null
): ContinuousGpsCoords {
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

  let headingDegrees: number | null =
    typeof pos.coords.heading === 'number' &&
    Number.isFinite(pos.coords.heading) &&
    pos.coords.heading >= 0 &&
    pos.coords.heading <= 360
      ? Math.round(pos.coords.heading % 360)
      : null;

  if (headingDegrees === null && prevFix) {
    const moved = haversineDistMeters(
      prevFix.lat,
      prevFix.lng,
      pos.coords.latitude,
      pos.coords.longitude
    );
    if (moved >= 5) {
      headingDegrees = Math.round(
        computeBearingDeg(prevFix.lat, prevFix.lng, pos.coords.latitude, pos.coords.longitude)
      );
    } else if (prevFix.headingDegrees !== null) {
      headingDegrees = prevFix.headingDegrees;
    }
  }

  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracyMeters,
    speedKmh,
    headingDegrees,
    cardinalDirection: formatCardinalDirectionEs(headingDegrees),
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
  const lastCoordsRef = useRef<{ lat: number; lng: number; headingDegrees: number | null } | null>(
    null
  );
  const wakeLockSentinelRef = useRef<any>(null);

  const commitPosition = useCallback((pos: GeolocationPosition) => {
    const next = parseGeolocationPosition(pos, lastCoordsRef.current);
    lastCoordsRef.current = {
      lat: next.lat,
      lng: next.lng,
      headingDegrees: next.headingDegrees,
    };
    hasFixRef.current = true;
    setCoords(next);
    setStatus('active');
  }, []);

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
      (pos) => commitPosition(pos),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setStatus('denied');
        } else if (!hasFixRef.current) {
          setStatus('error');
        }
      },
      GEOLOCATION_OPTIONS
    );
  }, [commitPosition]);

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
    setStatus((prev) =>
      hasFixRef.current ? 'active' : prev === 'unsupported' ? 'requesting' : 'requesting'
    );

    void requestWakeLock();

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        commitPosition(pos);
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
            commitPosition(pos);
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
  }, [enabled, watchNonce, requestWakeLock, releaseWakeLock, commitPosition]);

  return {
    status,
    coords,
    accuracyMeters: coords?.accuracyMeters ?? null,
    retry,
  };
}
