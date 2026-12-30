import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Maximize2,
  MessageSquare,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  calculateCommission,
  calculateRouteFareRange,
  calculateStreetPickupFare,
  DEFAULT_OFFICIAL_TARIFF,
  DRIVER_RATING_TAGS,
  formatCop,
  formatDuration,
  getBogotaSurchargeStatus,
  getMeetupSignalPreset,
  getReliabilitySemaphore,
  getTariffForVehicle,
  PASSENGER_RATING_TAGS,
  resolveVehicleType,
  roundToNearestHundred,
  STREET_PICKUP_TARIFF,
  VEHICLE_TYPE_META,
  type RideSession,
} from '../types/motoya';
import {
  activateRideOvertime,
  captureCurrentGpsCoords,
  getRideById,
  sendRideGpsPing,
} from '../lib/supabaseService';
import {
  hasPendingOfflineFinish,
  type RideFinishMeta,
} from '../lib/offlineRideQueue';
import { useContinuousGps } from '../lib/useContinuousGps';
import { GpsStatusIndicator } from './GpsStatusIndicator';
import {
  formatTrustBadgeText,
  type ReputationTargetPreview,
  UserReputationModal,
} from './UserReputationModal';
import { TripChatModal } from './TripChatModal';
import { ReliabilityNameTag } from './ReliabilityBadge';

const FALLBACK_DRIVER_IMG = '/src/assets/images/driver_avatar_helmet_1796698232506.jpg';
const MIN_CANCEL_LOCK_SECONDS = 300;

function resolveMotoColorHex(colorName: string): string {
  const clean = (colorName || '').trim().toLowerCase();
  if (clean.includes('negro') || clean.includes('black')) return '#18181B';
  if (clean.includes('blanco') || clean.includes('white')) return '#F8FAFC';
  if (clean.includes('rojo') || clean.includes('red') || clean.includes('vinotinto')) return '#DC2626';
  if (clean.includes('azul') || clean.includes('blue')) return '#2563EB';
  if (clean.includes('verde') || clean.includes('green')) return '#16A34A';
  if (clean.includes('amarillo') || clean.includes('yellow')) return '#FACC15';
  if (clean.includes('naranja') || clean.includes('orange')) return '#F97316';
  if (clean.includes('gris') || clean.includes('plata') || clean.includes('silver')) return '#94A3B8';
  if (clean.includes('morado') || clean.includes('violeta')) return '#7C3AED';
  return '#64748B';
}

interface LiveTaximeterProps {
  ride: RideSession;
  viewerRole: 'passenger' | 'driver';
  fallbackGpsCoords?: { lat: number; lng: number } | null;
  onFinishRide: (
    durationSeconds: number,
    totalFare: number,
    gpsCoords?: { lat: number; lng: number } | null,
    finishMeta?: RideFinishMeta
  ) => Promise<void>;
  onCancelRide: (
    durationSeconds: number,
    gpsCoords?: { lat: number; lng: number } | null
  ) => Promise<void>;
  onAcknowledgeRide?: (
    pin: string,
    note: string,
    gpsCoords?: { lat: number; lng: number } | null
  ) => Promise<void>;
  onRideUpdated?: (ride: RideSession) => void;
  submitting?: boolean;
  isNightMode?: boolean;
}

const arrivalAlertTriggeredRideIds = new Set<string>();
const OVERTIME_STORAGE_PREFIX = 'moxi_overtime_start_';

function getOvertimeStorageKey(rideId: string): string {
  return `${OVERTIME_STORAGE_PREFIX}${rideId}`;
}

function readStoredOvertimeStartMs(rideId: string): number | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(getOvertimeStorageKey(rideId));
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  } catch {
    return null;
  }
}

function saveStoredOvertimeStartMs(rideId: string, ms: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getOvertimeStorageKey(rideId), String(Math.floor(ms)));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function clearStoredOvertimeStartMs(rideId: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(getOvertimeStorageKey(rideId));
  } catch {
    // Ignore storage errors
  }
}

const TRIP_DIST_STORAGE_PREFIX = 'moxi_trip_dist_km_';

function readStoredTripDistanceKm(rideId: string): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 0;
    const raw = window.localStorage.getItem(`${TRIP_DIST_STORAGE_PREFIX}${rideId}`);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 500 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveStoredTripDistanceKm(rideId: string, km: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      `${TRIP_DIST_STORAGE_PREFIX}${rideId}`,
      String(Number(Math.max(0, km).toFixed(3)))
    );
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function clearStoredTripDistanceKm(rideId: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(`${TRIP_DIST_STORAGE_PREFIX}${rideId}`);
  } catch {
    // Ignore storage errors
  }
}

const OVERTIME_DIST_BASE_PREFIX = 'moxi_overtime_dist_base_';

function readStoredOvertimeBaseDistKm(rideId: string): number | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${OVERTIME_DIST_BASE_PREFIX}${rideId}`);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredOvertimeBaseDistKm(rideId: string, km: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      `${OVERTIME_DIST_BASE_PREFIX}${rideId}`,
      String(Number(Math.max(0, km).toFixed(3)))
    );
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function clearStoredOvertimeBaseDistKm(rideId: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(`${OVERTIME_DIST_BASE_PREFIX}${rideId}`);
  } catch {
    // Ignore storage errors
  }
}

function haversineMetersClient(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function resolveValidOvertimeStartMs(
  rideId: string,
  serverOtMs: number | null | undefined,
  rideStartedAtMs: number
): number | null {
  const nowMs = Date.now();
  const minAllowed = Number.isFinite(rideStartedAtMs) ? rideStartedAtMs - 60_000 : nowMs - 86_400_000;
  const maxAllowed = nowMs + 10_000;
  const localMs = readStoredOvertimeStartMs(rideId);
  const candidates = [localMs, typeof serverOtMs === 'number' ? Math.floor(serverOtMs) : null].filter(
    (v): v is number => v !== null && Number.isFinite(v) && v >= minAllowed && v <= maxAllowed
  );
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

export function LiveTaximeter({
  ride,
  viewerRole,
  fallbackGpsCoords = null,
  onFinishRide,
  onCancelRide,
  onAcknowledgeRide,
  onRideUpdated,
  submitting = false,
  isNightMode = false,
}: LiveTaximeterProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [lockElapsedSeconds, setLockElapsedSeconds] = useState<number>(0);
  const [pinInput, setPinInput] = useState<string>('');
  const [driverNote, setDriverNote] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState<boolean>(false);
  const [finishingGps, setFinishingGps] = useState<boolean>(false);
  const [confirmCancel, setConfirmCancel] = useState<boolean>(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [showColorSignal, setShowColorSignal] = useState<boolean>(false);
  const [beaconPulse, setBeaconPulse] = useState<boolean>(true);
  const [dimmedPhase, setDimmedPhase] = useState<boolean>(false);
  const [showPinInBeacon, setShowPinInBeacon] = useState<boolean>(true);
  const [zoomDriverPhoto, setZoomDriverPhoto] = useState<boolean>(false);
  const [reputationTarget, setReputationTarget] = useState<ReputationTargetPreview | null>(null);
  const [liveStationaryRemaining, setLiveStationaryRemaining] = useState<number>(300);
  const [showChatModal, setShowChatModal] = useState<boolean>(false);
  const [chatUnreadCount, setChatUnreadCount] = useState<number>(0);
  const [showArrivalAlertModal, setShowArrivalAlertModal] = useState<boolean>(false);
  const [showDriverRouteFinishModal, setShowDriverRouteFinishModal] = useState<boolean>(false);
  const [showPassengerFinishConfirm, setShowPassengerFinishConfirm] = useState<boolean>(false);
  const initialRideStartMs = ride.startedAt?.toMillis?.() ?? Date.now();
  const initialOvertimeMs =
    ride.status === 'active'
      ? resolveValidOvertimeStartMs(ride.rideId, ride.overtimeStartedAtMs, initialRideStartMs)
      : null;
  const [overtimeActive, setOvertimeActive] = useState<boolean>(() => initialOvertimeMs !== null);
  const [overtimeStartedAtMs, setOvertimeStartedAtMs] = useState<number | null>(
    () => initialOvertimeMs
  );
  const [overtimeElapsedSeconds, setOvertimeElapsedSeconds] = useState<number>(() =>
    initialOvertimeMs !== null ? Math.max(0, Math.floor((Date.now() - initialOvertimeMs) / 1000)) : 0
  );
  const [accumulatedDistanceKm, setAccumulatedDistanceKm] = useState<number>(() =>
    readStoredTripDistanceKm(ride.rideId)
  );
  const [overtimeBaseDistanceKm, setOvertimeBaseDistanceKm] = useState<number | null>(() =>
    readStoredOvertimeBaseDistKm(ride.rideId)
  );
  const accumulatedDistanceKmRef = useRef<number>(accumulatedDistanceKm);
  const lastTrackPointRef = useRef<{ lat: number; lng: number; atMs: number } | null>(null);
  const overtimeSyncAttemptedRef = useRef<string | null>(null);

  const gps = useContinuousGps({ enabled: ride.status === 'active' });
  const resolvedVehicleType = resolveVehicleType(ride);
  const overtimeRatePerMin = resolvedVehicleType === 'moto' ? 200 : 350;
  const fallbackOvertimeScheme = getTariffForVehicle(DEFAULT_OFFICIAL_TARIFF, resolvedVehicleType);
  const overtimeRatePerKm = ride.ratePerKm ?? fallbackOvertimeScheme.ratePerKm;
  const liveOvertimeBaseKm = overtimeBaseDistanceKm ?? 0;
  const overtimeExtraDistanceKm = overtimeActive
    ? Math.max(0, Number((accumulatedDistanceKm - liveOvertimeBaseKm).toFixed(2)))
    : 0;
  const overtimeCharge =
    overtimeActive && overtimeStartedAtMs !== null
      ? roundToNearestHundred(
          (overtimeElapsedSeconds / 60) * overtimeRatePerMin +
            overtimeExtraDistanceKm * overtimeRatePerKm
        )
      : 0;

  useEffect(() => {
    if (ride.status !== 'active') {
      clearStoredOvertimeStartMs(ride.rideId);
      clearStoredOvertimeBaseDistKm(ride.rideId);
      setOvertimeActive(false);
      setOvertimeStartedAtMs(null);
      setOvertimeElapsedSeconds(0);
      setOvertimeBaseDistanceKm(null);
      setShowArrivalAlertModal(false);
      setShowDriverRouteFinishModal(false);
      return;
    }

    const startMs = ride.startedAt?.toMillis?.() ?? Date.now();
    const resolved = resolveValidOvertimeStartMs(ride.rideId, ride.overtimeStartedAtMs, startMs);
    if (resolved !== null) {
      arrivalAlertTriggeredRideIds.add(ride.rideId);
      saveStoredOvertimeStartMs(ride.rideId, resolved);
      setShowArrivalAlertModal(false);
      setOvertimeActive(true);
      setOvertimeStartedAtMs(resolved);
      setOvertimeElapsedSeconds(Math.max(0, Math.floor((Date.now() - resolved) / 1000)));

      // If localStorage has overtime saved before Supabase synced (e.g. phone locked), sync it up now
      const syncKey = `${ride.rideId}:${resolved}`;
      if (
        viewerRole === 'driver' &&
        !ride.overtimeStartedAtMs &&
        overtimeSyncAttemptedRef.current !== syncKey
      ) {
        overtimeSyncAttemptedRef.current = syncKey;
        void activateRideOvertime(ride.rideId, resolved)
          .then((updated) => onRideUpdatedRef.current?.(updated))
          .catch(() => {
            overtimeSyncAttemptedRef.current = null;
          });
      }
    } else {
      setOvertimeActive(false);
      setOvertimeStartedAtMs(null);
      setOvertimeElapsedSeconds(0);
      setShowArrivalAlertModal(false);
    }
  }, [ride.rideId, ride.status, ride.overtimeStartedAtMs, ride.startedAt, viewerRole]);

  useEffect(() => {
    if (!overtimeActive || overtimeStartedAtMs === null) return;
    const tick = () => {
      const startMs = ride.startedAt?.toMillis?.() ?? Date.now();
      const persisted =
        resolveValidOvertimeStartMs(ride.rideId, ride.overtimeStartedAtMs, startMs) ??
        overtimeStartedAtMs;
      setOvertimeElapsedSeconds(Math.max(0, Math.floor((Date.now() - persisted) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    const handleResume = () => tick();
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
    };
  }, [overtimeActive, overtimeStartedAtMs, ride.rideId, ride.overtimeStartedAtMs, ride.startedAt]);

  const computeHaversineDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371000;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  useEffect(() => {
    if (
      viewerRole !== 'driver' ||
      ride.status !== 'active' ||
      !ride.driverAcknowledged ||
      showArrivalAlertModal ||
      arrivalAlertTriggeredRideIds.has(ride.rideId)
    ) {
      return;
    }
    if (
      typeof ride.destinationLat !== 'number' ||
      typeof ride.destinationLng !== 'number' ||
      !Number.isFinite(ride.destinationLat) ||
      !Number.isFinite(ride.destinationLng)
    ) {
      return;
    }
    const current = gps.coords || fallbackGpsCoords;
    if (!current || !Number.isFinite(current.lat) || !Number.isFinite(current.lng)) {
      return;
    }

    const distMeters = computeHaversineDistanceMeters(
      current.lat,
      current.lng,
      ride.destinationLat,
      ride.destinationLng
    );

    const estimatedTotalSecs =
      (ride.routeDurationMinutes && ride.routeDurationMinutes > 0 ? ride.routeDurationMinutes : 5) * 60;

    const isWithin100m = distMeters <= 100;
    const isTimeMet = elapsedSeconds >= estimatedTotalSecs * 0.9;

    if (isWithin100m && isTimeMet) {
      arrivalAlertTriggeredRideIds.add(ride.rideId);
      setShowArrivalAlertModal(true);

      try {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextClass) {
          const ctx = new AudioContextClass();
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const playTone = (freq: number, start: number, duration: number) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
            gain.gain.setValueAtTime(0.001, ctx.currentTime + start);
            gain.gain.linearRampToValueAtTime(0.22, ctx.currentTime + start + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime + start);
            osc.stop(ctx.currentTime + start + duration);
          };
          playTone(587.33, 0, 0.22);
          playTone(880, 0.26, 0.34);
          window.setTimeout(() => {
            void ctx.close().catch(() => {});
          }, 1200);
        }
      } catch {
        // AudioContext may be blocked on restricted browsers
      }

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([300, 150, 300]);
        } catch {
          // Ignore unsupported vibration API errors
        }
      }
    }
  }, [
    viewerRole,
    ride.rideId,
    ride.status,
    ride.driverAcknowledged,
    ride.destinationLat,
    ride.destinationLng,
    ride.routeDurationMinutes,
    showArrivalAlertModal,
    gps.coords,
    fallbackGpsCoords,
    elapsedSeconds,
  ]);
  const gpsCoordsRef = useRef(gps.coords);
  const fallbackGpsCoordsRef = useRef(fallbackGpsCoords);
  const onRideUpdatedRef = useRef(onRideUpdated);
  const lastGpsSyncMsRef = useRef<number>(0);

  onRideUpdatedRef.current = onRideUpdated;

  useEffect(() => {
    gpsCoordsRef.current = gps.coords;
    if (ride.status !== 'active' || !ride.driverAcknowledged || !gps.coords) return;
    const { lat, lng } = gps.coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const nowMs = Date.now();
    const prev = lastTrackPointRef.current;
    if (!prev) {
      lastTrackPointRef.current = { lat, lng, atMs: nowMs };
      return;
    }
    const deltaMeters = haversineMetersClient(prev.lat, prev.lng, lat, lng);
    const dtSec = Math.max(1, (nowMs - prev.atMs) / 1000);
    const impliedKmh = (deltaMeters / dtSec) * 3.6;
    if (deltaMeters >= 15 && deltaMeters <= 1500 && impliedKmh <= 140) {
      lastTrackPointRef.current = { lat, lng, atMs: nowMs };
      const nextKm = Number((accumulatedDistanceKmRef.current + deltaMeters / 1000).toFixed(3));
      accumulatedDistanceKmRef.current = nextKm;
      setAccumulatedDistanceKm(nextKm);
      saveStoredTripDistanceKm(ride.rideId, nextKm);
    } else if (deltaMeters > 1500) {
      // Reset anchor after absurd GPS teleport jump without billing bogus distance
      lastTrackPointRef.current = { lat, lng, atMs: nowMs };
    }
  }, [gps.coords, ride.status, ride.driverAcknowledged, ride.rideId]);

  useEffect(() => {
    fallbackGpsCoordsRef.current = fallbackGpsCoords;
  }, [fallbackGpsCoords]);

  const hasStoredGpsCoords = Boolean(
    (gps.coords && Number.isFinite(gps.coords.lat) && Number.isFinite(gps.coords.lng)) ||
      (fallbackGpsCoords &&
        Number.isFinite(fallbackGpsCoords.lat) &&
        Number.isFinite(fallbackGpsCoords.lng))
  );

  const lastSentGpsCoordsRef = useRef<{ lat: number; lng: number } | null>(null);

  const syncRideGps = useCallback(
    async (
      coordsOverride?: { lat: number; lng: number; speedKmh: number | null } | null,
      force = false
    ) => {
      if (ride.status !== 'active') return;
      const current = coordsOverride ?? gpsCoordsRef.current;
      if (!current) return;
      const now = Date.now();
      if (!force && now - lastGpsSyncMsRef.current < 8_800) {
        return;
      }
      const lastSent = lastSentGpsCoordsRef.current;
      if (lastSent && !force) {
        const toRad = (d: number) => (d * Math.PI) / 180;
        const dLat = toRad(current.lat - lastSent.lat);
        const dLng = toRad(current.lng - lastSent.lng);
        const a =
          Math.sin(dLat / 2) ** 2 +
          Math.cos(toRad(lastSent.lat)) *
            Math.cos(toRad(current.lat)) *
            Math.sin(dLng / 2) ** 2;
        const movedMeters = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        if (movedMeters < 20) {
          return;
        }
      }
      lastGpsSyncMsRef.current = now;
      try {
        const updatedRide = await sendRideGpsPing({
          rideId: ride.rideId,
          lat: current.lat,
          lng: current.lng,
          speedKmh: current.speedKmh,
          role: viewerRole,
        });
        lastSentGpsCoordsRef.current = { lat: current.lat, lng: current.lng };
        onRideUpdatedRef.current?.(updatedRide);
      } catch {
        // Transient GPS upload error; will retry on next 9s interval
      }
    },
    [ride.rideId, ride.status, viewerRole]
  );

  useEffect(() => {
    if (ride.status !== 'active' || !gps.coords) return;
    void syncRideGps(gps.coords, false);
  }, [ride.status, gps.coords?.lat, gps.coords?.lng, syncRideGps]);

  useEffect(() => {
    if (ride.status !== 'active') {
      lastSentGpsCoordsRef.current = null;
      return;
    }
    void syncRideGps(null, true);
    const gpsTimer = window.setInterval(() => {
      void syncRideGps(null, false);
    }, 9_000);
    const handleResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void syncRideGps(null, false);
      }
    };
    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('focus', handleResumeSync);
    return () => {
      window.clearInterval(gpsTimer);
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('focus', handleResumeSync);
    };
  }, [ride.status, syncRideGps]);

  useEffect(() => {
    const computeSeconds = () => {
      const startMs = ride.startedAt?.toMillis?.() ?? Date.now();
      return Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    };

    const updateTimers = () => {
      const secs = computeSeconds();
      setLockElapsedSeconds(secs);
      setElapsedSeconds(ride.driverAcknowledged ? secs : 0);

      const stationarySince = ride.gpsLock?.stationarySince;
      if (stationarySince && !Number.isNaN(Date.parse(stationarySince))) {
        const stationaryElapsed = Math.max(
          0,
          Math.floor((Date.now() - Date.parse(stationarySince)) / 1000)
        );
        setLiveStationaryRemaining(Math.max(0, MIN_CANCEL_LOCK_SECONDS - stationaryElapsed));
      } else {
        setLiveStationaryRemaining(
          ride.gpsLock?.stationaryRemainingSeconds ?? MIN_CANCEL_LOCK_SECONDS
        );
      }
    };

    updateTimers();
    const timer = window.setInterval(updateTimers, 1000);

    return () => window.clearInterval(timer);
  }, [
    ride.driverAcknowledged,
    ride.startedAt,
    ride.gpsLock?.stationarySince,
    ride.gpsLock?.stationaryRemainingSeconds,
  ]);

  useEffect(() => {
    if (!showColorSignal || !beaconPulse) {
      setDimmedPhase(false);
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setDimmedPhase(false);
      return;
    }
    const pulseTimer = window.setInterval(() => {
      setDimmedPhase((prev) => !prev);
    }, 950);
    return () => window.clearInterval(pulseTimer);
  }, [showColorSignal, beaconPulse]);

  const remainingLockSeconds = Math.max(0, MIN_CANCEL_LOCK_SECONDS - lockElapsedSeconds);
  const isInitialTimeLocked = remainingLockSeconds > 0;
  const isMovementLocked = Boolean(ride.gpsLock?.cancelBlockedByMovement);
  const isFinishLocked = isInitialTimeLocked;
  const isCancelLocked = isInitialTimeLocked || isMovementLocked;

  useEffect(() => {
    if (isCancelLocked && confirmCancel) {
      setConfirmCancel(false);
    }
  }, [isCancelLocked, confirmCancel]);

  useEffect(() => {
    if (ride.status !== 'active') {
      setShowChatModal(false);
    }
  }, [ride.status]);

  useEffect(() => {
    setShowChatModal(false);
    setChatUnreadCount(0);
  }, [ride.rideId]);

  const fallbackScheme = getTariffForVehicle(DEFAULT_OFFICIAL_TARIFF, resolvedVehicleType);
  const effectiveMinFare = ride.minimumFare ?? fallbackScheme.minimumFare;
  const effectiveNightSurcharge = ride.nightSurcharge ?? fallbackScheme.nightSurcharge;
  const startDateRef = ride.horaInicio || ride.startedAt?.toDate();
  const surchargeStatus = getBogotaSurchargeStatus(startDateRef);
  const isSurchargeActive =
    (ride.nightSurchargeApplied ?? 0) > 0 || surchargeStatus.isSurchargeActive;
  const activeSurchargeAmount = isSurchargeActive
    ? (ride.nightSurchargeApplied ?? effectiveNightSurcharge)
    : 0;

  const serverAccumulatedKm = Math.max(
    typeof ride.gpsLock?.accumulatedDistanceMeters === 'number'
      ? ride.gpsLock.accumulatedDistanceMeters / 1000
      : 0,
    ride.rideMode !== 'map_dispatch' &&
      typeof ride.routeDistanceKm === 'number' &&
      ride.routeDistanceKm > 0
      ? ride.routeDistanceKm
      : 0
  );
  const trackedDistanceKm = Math.max(accumulatedDistanceKm, serverAccumulatedKm);

  const isRouteFixedFare =
    ride.rideMode === 'map_dispatch' &&
    typeof ride.estimatedFare === 'number' &&
    ride.estimatedFare > 0;

  const streetFareCalc = calculateStreetPickupFare({
    distanceKm: ride.driverAcknowledged ? trackedDistanceKm : 0,
    durationSeconds: ride.driverAcknowledged ? elapsedSeconds : 0,
    nightSurcharge: activeSurchargeAmount,
    isSurchargeActive,
  });
  const minFiveMinFare = calculateStreetPickupFare({
    distanceKm: 0,
    durationSeconds: MIN_CANCEL_LOCK_SECONDS,
    nightSurcharge: activeSurchargeAmount,
    isSurchargeActive,
  }).totalFare;
  const liveFare = ride.driverAcknowledged
    ? streetFareCalc.totalFare
    : roundToNearestHundred(STREET_PICKUP_TARIFF.minimumFare + activeSurchargeAmount);
  const exactRouteFare = isRouteFixedFare
    ? roundToNearestHundred(Math.max(minFiveMinFare, ride.estimatedFare!))
    : null;
  const fallbackRange =
    isRouteFixedFare &&
    typeof ride.routeDistanceKm === 'number' &&
    ride.routeDistanceKm > 0 &&
    typeof ride.routeDurationMinutes === 'number' &&
    ride.routeDurationMinutes > 0
      ? calculateRouteFareRange({
          baseFare: ride.baseFare,
          ratePerMinute: ride.ratePerMinute,
          ratePerKm: ride.ratePerKm ?? fallbackScheme.ratePerKm,
          distanceKm: ride.routeDistanceKm,
          durationMinutes: ride.routeDurationMinutes,
          minimumFare: effectiveMinFare,
          nightSurcharge: effectiveNightSurcharge,
          isSurchargeActive,
          applyTrafficFactor: false,
        })
      : null;
  const rangeMinFare =
    typeof ride.estimatedFareMin === 'number' && ride.estimatedFareMin > 0
      ? roundToNearestHundred(Math.max(minFiveMinFare, ride.estimatedFareMin))
      : fallbackRange?.minFare ?? null;
  const rangeMaxFare =
    typeof ride.estimatedFareMax === 'number' && ride.estimatedFareMax > 0
      ? roundToNearestHundred(Math.max(minFiveMinFare, ride.estimatedFareMax))
      : fallbackRange?.maxFare ?? null;
  const displayedFare = roundToNearestHundred((exactRouteFare ?? liveFare) + overtimeCharge);
  const finalChargeFare = roundToNearestHundred(
    (exactRouteFare ?? Math.max(minFiveMinFare, liveFare)) + overtimeCharge
  );

  const signalPreset = getMeetupSignalPreset(ride.signalColor);
  const driverPhotoSrc = ride.driverPhoto || FALLBACK_DRIVER_IMG;
  const passengerPhotoSrc = ride.passengerPhoto || FALLBACK_DRIVER_IMG;

  const resolveFastActionGpsCoords = async (
    maxTimeoutMs = 3000
  ): Promise<{ lat: number; lng: number } | null> => {
    const live = gpsCoordsRef.current;
    if (live && Number.isFinite(live.lat) && Number.isFinite(live.lng)) {
      return { lat: live.lat, lng: live.lng };
    }
    const fallback = fallbackGpsCoordsRef.current;
    if (fallback && Number.isFinite(fallback.lat) && Number.isFinite(fallback.lng)) {
      return { lat: fallback.lat, lng: fallback.lng };
    }
    try {
      return await Promise.race([
        captureCurrentGpsCoords(maxTimeoutMs),
        new Promise<null>((resolve) => {
          window.setTimeout(() => resolve(null), maxTimeoutMs);
        }),
      ]);
    } catch {
      return null;
    }
  };

  const activateExtraTaximeterMode = () => {
    const nowMs = Date.now();
    const currentDistBase = Math.max(accumulatedDistanceKmRef.current, serverAccumulatedKm);
    arrivalAlertTriggeredRideIds.add(ride.rideId);
    saveStoredOvertimeStartMs(ride.rideId, nowMs);
    saveStoredOvertimeBaseDistKm(ride.rideId, currentDistBase);
    setShowArrivalAlertModal(false);
    setShowDriverRouteFinishModal(false);
    setOvertimeBaseDistanceKm(currentDistBase);
    setOvertimeStartedAtMs(nowMs);
    setOvertimeElapsedSeconds(0);
    setOvertimeActive(true);
    overtimeSyncAttemptedRef.current = `${ride.rideId}:${nowMs}`;
    void activateRideOvertime(ride.rideId, nowMs)
      .then((updated) => onRideUpdatedRef.current?.(updated))
      .catch(() => {
        overtimeSyncAttemptedRef.current = null;
      });
  };

  const handleConfirmFinish = async () => {
    if (isFinishLocked || finishingGps) return;
    setCancelError(null);
    setFinishingGps(true);
    setShowPassengerFinishConfirm(false);
    setShowDriverRouteFinishModal(false);

    const runFinishWithTimeout = async () => {
      const nowMs = Date.now();
      const rideStartMs = ride.startedAt?.toMillis?.() ?? nowMs;
      const freshElapsedSeconds = ride.driverAcknowledged
        ? Math.max(0, Math.floor((nowMs - rideStartMs) / 1000))
        : elapsedSeconds;
      const resolvedOtStartMs =
        overtimeStartedAtMs ??
        resolveValidOvertimeStartMs(ride.rideId, ride.overtimeStartedAtMs, rideStartMs);
      const freshOtSeconds =
        resolvedOtStartMs !== null ? Math.max(0, Math.floor((nowMs - resolvedOtStartMs) / 1000)) : 0;
      const freshDistanceKm = Number(
        Math.max(accumulatedDistanceKmRef.current, serverAccumulatedKm).toFixed(2)
      );
      const freshOtDistKm =
        resolvedOtStartMs !== null
          ? Math.max(0, Number((freshDistanceKm - (overtimeBaseDistanceKm ?? 0)).toFixed(2)))
          : 0;
      const freshOtCharge =
        resolvedOtStartMs !== null
          ? roundToNearestHundred(
              (freshOtSeconds / 60) * overtimeRatePerMin + freshOtDistKm * overtimeRatePerKm
            )
          : 0;
      const freshLiveFare = ride.driverAcknowledged
        ? calculateStreetPickupFare({
            distanceKm: freshDistanceKm,
            durationSeconds: freshElapsedSeconds,
            nightSurcharge: activeSurchargeAmount,
            isSurchargeActive,
          }).totalFare
        : liveFare;
      const freshFinalChargeFare = roundToNearestHundred(
        (exactRouteFare ?? Math.max(minFiveMinFare, freshLiveFare)) + freshOtCharge
      );

      const endCoords = await resolveFastActionGpsCoords(1500);
      await onFinishRide(freshElapsedSeconds, freshFinalChargeFare, endCoords, {
        endedAtIso: new Date(nowMs).toISOString(),
        endedAtMs: nowMs,
        overtimeStartedAtMs: resolvedOtStartMs,
        overtimeCharge: freshOtCharge,
        distanceKm: freshDistanceKm,
      });
      clearStoredOvertimeStartMs(ride.rideId);
      clearStoredOvertimeBaseDistKm(ride.rideId);
      clearStoredTripDistanceKm(ride.rideId);
    };

    try {
      await Promise.race([
        runFinishWithTimeout(),
        new Promise<never>((_, reject) => {
          window.setTimeout(
            () =>
              reject(
                new Error(
                  'El cierre del viaje tardó más de 10 segundos. Verifica tu conexión e intenta nuevamente.'
                )
              ),
            10_000
          );
        }),
      ]);
    } catch (err) {
      try {
        const latest = await Promise.race([
          getRideById(ride.rideId),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
        ]);
        if (latest?.ride && latest.ride.status !== 'active') {
          clearStoredOvertimeStartMs(ride.rideId);
          clearStoredOvertimeBaseDistKm(ride.rideId);
          onRideUpdatedRef.current?.(latest.ride);
          return;
        }
      } catch {
        // Ignore secondary status lookup failure
      }
      setCancelError(
        err instanceof Error
          ? err.message
          : 'No se pudo finalizar el viaje en este momento. Intenta nuevamente.'
      );
    } finally {
      setFinishingGps(false);
      setShowDriverRouteFinishModal(false);
      setShowPassengerFinishConfirm(false);
      setShowArrivalAlertModal(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (isCancelLocked || finishingGps) return;
    setCancelError(null);
    setFinishingGps(true);
    try {
      const endCoords = await resolveFastActionGpsCoords(3000);
      await onCancelRide(elapsedSeconds, endCoords);
    } catch (err) {
      try {
        const latest = await getRideById(ride.rideId);
        if (latest.ride && latest.ride.status !== 'active') {
          onRideUpdatedRef.current?.(latest.ride);
          return;
        }
      } catch {
        // Ignore secondary status lookup failure
      }
      setConfirmCancel(false);
      setCancelError(
        err instanceof Error
          ? err.message
          : 'No se pudo cancelar el viaje en este momento.'
      );
    } finally {
      setFinishingGps(false);
    }
  };

  const handleConfirmPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAcknowledgeRide || verifyingPin) return;
    setPinError(null);
    const isStreetBoarding = ride.rideMode === 'street_taxi';
    const cleanPin = pinInput.replace(/\D/g, '').slice(0, 4);
    if (!isStreetBoarding && cleanPin.length !== 4) {
      setPinError('Ingresa los 4 dígitos del PIN que aparece en la pantalla del pasajero.');
      return;
    }
    setVerifyingPin(true);
    try {
      const live = gpsCoordsRef.current;
      const fallback = fallbackGpsCoordsRef.current;
      const startCoords =
        live && Number.isFinite(live.lat) && Number.isFinite(live.lng)
          ? { lat: live.lat, lng: live.lng }
          : fallback && Number.isFinite(fallback.lat) && Number.isFinite(fallback.lng)
          ? { lat: fallback.lat, lng: fallback.lng }
          : await resolveFastActionGpsCoords(3000);

      await Promise.race([
        onAcknowledgeRide(isStreetBoarding ? '' : cleanPin, driverNote, startCoords),
        new Promise<never>((_, reject) => {
          window.setTimeout(
            () =>
              reject(
                new Error(
                  'La conexión tardó demasiado al validar el PIN o actualizar la base de datos. Intenta de nuevo.'
                )
              ),
            36_000
          );
        }),
      ]);
      setPinInput('');
    } catch (err) {
      const rawMessage =
        err instanceof Error && err.message
          ? err.message
          : 'PIN incorrecto o error al actualizar el viaje en la base de datos.';
      const isPinValidationError = /pin|dígitos|califica primero/i.test(rawMessage);
      if (!isPinValidationError) {
        try {
          const latest = await getRideById(ride.rideId);
          if (latest.ride?.driverAcknowledged) {
            onRideUpdated?.(latest.ride);
            setPinInput('');
            return;
          }
        } catch {
          // Ignore secondary status lookup failure and present clear error alert
        }
      }
      setPinError(rawMessage);
    } finally {
      setVerifyingPin(false);
    }
  };

  return (
    <>
      <div className="bg-white border border-[#FEF08A] rounded-2xl overflow-hidden shadow-sm">
        {/* Taximeter Hero Display */}
        <div className="bg-[#111827] text-white p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="text-xs text-slate-300 flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#FACC15]" />
              <span>
                {ride.driverAcknowledged ? 'Trayecto Moxi en curso' : 'Solicitud PENDIENTE_ACEPTACION'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold text-white">{ride.plate}</span>
            </div>

            <div className="text-xs text-slate-300">
              {ride.driverAcknowledged
                ? 'EN_CURSO · Datos desbloqueados'
                : 'PENDIENTE_ACEPTACION · Privacidad activa'}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 py-4 border-y border-white/10">
            <div>
              <div className="text-xs text-slate-400 mb-1">
                {ride.driverAcknowledged ? 'Tiempo transcurrido' : 'Esperando inicio'}
              </div>
              <div className="font-mono-tabular text-3xl sm:text-4xl font-bold tracking-tight text-white">
                {formatDuration(elapsedSeconds)}
              </div>
              {overtimeActive && (
                <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400 text-amber-300 text-xs font-bold">
                  <span className="animate-pulse">⏱️ Taxímetro extra activo</span>
                  <span className="font-mono-tabular">
                    ({formatDuration(overtimeElapsedSeconds)} · +{overtimeExtraDistanceKm.toFixed(2)} km) · +{formatCop(overtimeCharge)}
                  </span>
                </div>
              )}
            </div>

            <div className="text-right">
              <div className="text-xs text-slate-400 mb-1">
                {isRouteFixedFare
                  ? 'Tarifa estimada del viaje'
                  : ride.driverAcknowledged
                  ? 'Tarifa acumulada'
                  : 'Viaje confirmado'}
              </div>
              <div className="font-mono-tabular text-3xl sm:text-4xl font-bold tracking-tight text-[#FACC15]">
                {formatCop(displayedFare)}
              </div>
              {overtimeActive && exactRouteFare !== null && overtimeCharge > 0 ? (
                <div className="text-[11px] font-mono-tabular text-amber-300 mt-0.5">
                  Base {formatCop(exactRouteFare)} + Extra {formatCop(overtimeCharge)}
                </div>
              ) : isRouteFixedFare && rangeMinFare !== null && rangeMaxFare !== null ? (
                <div className="text-[11px] font-mono-tabular text-slate-300 mt-0.5">
                  Rango (±5 min): {formatCop(rangeMinFare)} – {formatCop(rangeMaxFare)}
                </div>
              ) : !isRouteFixedFare && ride.driverAcknowledged ? (
                <div className="text-[11px] font-mono-tabular text-slate-300 mt-0.5">
                  Base {formatCop(streetFareCalc.baseFare)} + {trackedDistanceKm.toFixed(2)} km (
                  {formatCop(streetFareCalc.distanceCharge)}) + {Math.floor(elapsedSeconds / 60)} min (
                  {formatCop(streetFareCalc.timeCharge)})
                  {overtimeCharge > 0 ? ` + Extra ${formatCop(overtimeCharge)}` : ''}
                </div>
              ) : !isRouteFixedFare ? (
                <div className="text-[11px] font-mono-tabular text-slate-300 mt-0.5">
                  Estimado inicial: Mín. {formatCop(STREET_PICKUP_TARIFF.minimumFare)} · Base{' '}
                  {formatCop(STREET_PICKUP_TARIFF.baseFare)} + {formatCop(STREET_PICKUP_TARIFF.ratePerKm)}/km +{' '}
                  {formatCop(STREET_PICKUP_TARIFF.ratePerMinute)}/min
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Tarifa oficial Moxi ·{' '}
              <strong className="text-slate-200">
                {VEHICLE_TYPE_META[resolvedVehicleType].label}
              </strong>
            </span>
            {activeSurchargeAmount > 0 && (
              <span>
                Recargo noct./fest. activo:{' '}
                <strong className="text-[#FACC15] font-mono-tabular">
                  +{formatCop(activeSurchargeAmount)}
                </strong>
              </span>
            )}
            {isRouteFixedFare &&
              typeof ride.routeDistanceKm === 'number' &&
              ride.routeDistanceKm > 0 && (
                <span>
                  Ruta real:{' '}
                  <strong className="text-[#FACC15] font-mono-tabular">
                    {ride.routeDistanceKm.toFixed(2)} km
                    {typeof ride.routeDurationMinutes === 'number' && ride.routeDurationMinutes > 0
                      ? ` · ~${ride.routeDurationMinutes} min`
                      : ''}
                  </strong>
                </span>
              )}
          </div>
        </div>

        {/* Visual Meetup Card + Driver Verification + Color Beacon Action */}
        <div className="p-5 sm:p-7 space-y-5">
          {viewerRole === 'passenger' ? (
            <div className="space-y-5">
              {ride.driverAcknowledged && (
                <div
                  role="status"
                  className="rounded-2xl bg-emerald-600 border border-emerald-500 p-4 text-white flex items-start gap-3 shadow-sm"
                >
                  <ShieldCheck className="w-6 h-6 text-white shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-display text-sm sm:text-base font-bold leading-snug">
                      Moto verificada y aprobada en Moxi
                    </div>
                    <p className="text-xs text-emerald-50">
                      Viaje vinculado con {ride.driverName}. El contador de trayecto y el tiempo mínimo de 5 minutos ya están activos.
                    </p>
                  </div>
                </div>
              )}

              {/* Large Verified Driver Photo + Vehicle Card */}
              <div className="space-y-3">
                <div className="text-xs font-medium text-slate-500">
                  Verificación visual del conductor y motocicleta
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setZoomDriverPhoto(true)}
                    className={`relative group self-start shrink-0 rounded-2xl overflow-hidden bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111827] cursor-pointer ${
                      getReliabilitySemaphore(ride.driverRatingAvg).avatarRingClass
                    }`}
                    aria-label="Ampliar foto verificada del conductor"
                  >
                    <img
                      src={driverPhotoSrc}
                      alt={`Foto verificada de ${ride.driverName}`}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                      }}
                      className="w-28 h-28 sm:w-32 sm:h-32 object-cover"
                    />
                    <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/70 text-white flex items-center justify-center">
                      <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </button>

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setReputationTarget({
                          uid: ride.driverUid,
                          name: ride.driverName,
                          photoUrl: driverPhotoSrc,
                          roleLabel: 'Conductor Moxi',
                          plate: ride.plate,
                          ratingAvg: ride.driverRatingAvg,
                          totalRides: ride.driverTotalRides,
                        })
                      }
                      className="w-full text-left rounded-2xl p-2 -m-2 hover:bg-[#FFFBEB] transition-colors cursor-pointer group"
                      aria-label={`Ver estrellas y comentarios de ${ride.driverName}`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ReliabilityNameTag
                            name={ride.driverName}
                            ratingAvg={ride.driverRatingAvg}
                            className="group-hover:underline"
                          />
                          <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                        </div>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FFFBEB] border border-[#FEF08A] text-xs font-bold text-[#111827] shrink-0">
                          <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                          <span>
                            {formatTrustBadgeText(ride.driverRatingAvg, ride.driverTotalRides).replace('★ ', '')}
                          </span>
                        </span>
                      </div>
                      <div className="text-xs text-emerald-700 font-medium mt-0.5 flex items-center justify-between gap-2 flex-wrap">
                        <span>Conductor verificado · Carnet {ride.driverBadgeCode}</span>
                        <span className="text-[11px] font-semibold text-[#111827] underline">
                          Ver reseñas y comentarios
                        </span>
                      </div>
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-block px-3 py-1 rounded-lg bg-[#FACC15] text-[#111827] border-2 border-[#111827] font-mono-tabular text-xl font-bold tracking-[0.16em]">
                        {ride.plate}
                      </span>

                      <div className="text-sm text-slate-700 font-medium flex items-center gap-2">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-slate-300 shrink-0"
                          style={{ backgroundColor: resolveMotoColorHex(ride.motoColor) }}
                          aria-hidden="true"
                        />
                        <span>
                          {ride.motoBrand} {ride.motoModel} · {ride.motoColor}
                        </span>
                      </div>
                    </div>

                    {ride.driverNote && (
                      <div className="text-xs text-slate-600">
                        Nota del conductor:{' '}
                        <strong className="text-[#111827]">{ride.driverNote}</strong>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 4-Digit Meetup PIN Fallback when ride not yet acknowledged */}
              {!ride.driverAcknowledged && (
                <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] p-5 text-center space-y-2">
                  <div className="text-xs font-bold text-[#111827] flex items-center justify-center gap-1.5">
                    <KeyRound className="w-4 h-4" />
                    <span>PIN de encuentro para iniciar la carrera</span>
                  </div>
                  <div className="font-mono-tabular text-4xl sm:text-5xl font-bold tracking-[0.28em] text-[#111827] pl-[0.28em]">
                    {ride.pickupPin || '----'}
                  </div>
                  <p className="text-xs text-slate-600 max-w-sm mx-auto">
                    Muéstrale este PIN de 4 dígitos al conductor si aún no ha arrancado el viaje.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!ride.driverAcknowledged ? (
                <>
                  {/* Pre-Acceptance Strict Privacy Card: Only Stars, Total Rides & Anonymous Reviews */}
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                    <span className="font-bold text-[#111827]">
                      Solicitud de viaje · PENDIENTE_ACEPTACION
                    </span>
                    <span className="text-[11px] font-semibold text-[#111827]">
                      Datos privados hasta aceptar
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setReputationTarget({
                        uid: ride.passengerUid,
                        name: 'Nuevo pasajero solicitando viaje',
                        roleLabel: 'Reseñas anónimas del pasajero',
                        ratingAvg: ride.passengerRatingAvg,
                        totalRides: ride.passengerTotalRides,
                        anonymous: true,
                      })
                    }
                    className="w-full text-left flex items-start gap-4 p-3.5 rounded-2xl border-2 border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEFCE8] transition-colors cursor-pointer group"
                    aria-label="Ver calificación en estrellas y reseñas anónimas del pasajero"
                  >
                    <div
                      className={`w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0 ${
                        getReliabilitySemaphore(ride.passengerRatingAvg).avatarRingClass
                      }`}
                    >
                      <User className="w-8 h-8" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ReliabilityNameTag
                            name="Nuevo pasajero solicitando viaje"
                            ratingAvg={ride.passengerRatingAvg}
                            compact
                          />
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        </div>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-[#FEF08A] text-xs font-bold text-[#111827] shrink-0">
                          <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                          <span>{Number(ride.passengerRatingAvg ?? 5).toFixed(2)}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-slate-700 font-semibold flex-wrap">
                        <span>
                          {Math.max(0, Math.round(Number(ride.passengerTotalRides ?? 0)))}{' '}
                          {Number(ride.passengerTotalRides ?? 0) === 1
                            ? 'viaje realizado'
                            : 'viajes realizados'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#111827] underline font-bold">
                          Leer reseñas anónimas
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 leading-snug">
                        Nombre completo y foto verificada se desbloquearán al tocar &quot;Aceptar viaje e iniciar&quot;. Tu número permanece 100 % privado.
                      </p>
                    </div>
                  </button>

                  {/* Accept Ride & Start GPS Form */}
                  {onAcknowledgeRide && (
                    <form
                      onSubmit={handleConfirmPin}
                      className="pt-4 border-t border-slate-100 space-y-3"
                    >
                      {ride.rideMode === 'street_taxi' ? (
                        <div>
                          <div className="text-xs font-semibold text-[#121619] mb-1">
                            Abordaje en calle pendiente de aceptación
                          </div>
                          <p className="text-xs text-slate-500">
                            Al tocar &quot;Aceptar viaje e iniciar&quot; pasará a EN_CURSO, guardará tu ubicación GPS de inicio y desbloqueará la identidad del pasajero.
                          </p>
                        </div>
                      ) : (
                        <div>
                          <label
                            htmlFor="driver-pickup-pin"
                            className="block text-xs font-semibold text-[#121619] mb-1"
                          >
                            Ingresa el PIN de 4 dígitos del pasajero para aceptar e iniciar
                          </label>
                          <p className="text-xs text-slate-500">
                            Al aceptar e iniciar con el PIN pasará a EN_CURSO, se registrará el GPS de inicio y verás el nombre y foto verificada del pasajero.
                          </p>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        {ride.rideMode !== 'street_taxi' && (
                          <input
                            id="driver-pickup-pin"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={4}
                            value={pinInput}
                            onChange={(e) => {
                              setPinError(null);
                              setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                            }}
                            placeholder="0000"
                            className="sm:col-span-5 min-h-[48px] px-3.5 py-2 rounded-xl border border-slate-300 font-mono-tabular text-2xl font-bold tracking-[0.35em] text-center text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                        )}
                        <input
                          type="text"
                          maxLength={BLUEPRINT_LIMITS.NOTE_MAX}
                          value={driverNote}
                          onChange={(e) => setDriverNote(e.target.value)}
                          placeholder="Nota opcional (ej. Casco listo)"
                          className={`${
                            ride.rideMode === 'street_taxi' ? 'sm:col-span-12' : 'sm:col-span-7'
                          } min-h-[48px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]`}
                        />
                      </div>

                      {pinError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-xl bg-red-50 border-2 border-red-300 text-xs text-red-800 flex items-start justify-between gap-2.5 shadow-xs"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                            <div className="space-y-0.5">
                              <div className="font-bold text-red-900">
                                No se pudo iniciar el viaje
                              </div>
                              <div className="font-medium leading-snug">{pinError}</div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPinError(null)}
                            className="p-1 rounded-lg text-red-600 hover:bg-red-100 shrink-0 cursor-pointer"
                            aria-label="Cerrar alerta de error"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={
                          verifyingPin ||
                          submitting ||
                          (ride.rideMode !== 'street_taxi' && pinInput.length !== 4)
                        }
                        className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] disabled:opacity-50 transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        {verifyingPin
                          ? hasStoredGpsCoords
                            ? 'Validando PIN e iniciando...'
                            : 'Capturando GPS e iniciando...'
                          : 'Aceptar viaje e iniciar'}
                      </button>
                    </form>
                  )}
                </>
              ) : (
                <>
                  {/* Unlocked Verified Passenger Card After Driver Accepted (EN_CURSO) */}
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                    <span className="text-emerald-700 font-bold">
                      Viaje EN_CURSO · Pasajero verificado
                    </span>
                    <span className="text-[11px] font-semibold text-[#111827]">
                      Toca sobre el pasajero para ver reseñas
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setReputationTarget({
                        uid: ride.passengerUid,
                        name: ride.passengerName,
                        photoUrl: passengerPhotoSrc,
                        roleLabel: 'Pasajero Moxi',
                        ratingAvg: ride.passengerRatingAvg,
                        totalRides: ride.passengerTotalRides,
                      })
                    }
                    className="w-full text-left flex items-start gap-4 p-3 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB]/60 hover:bg-[#FFFBEB] transition-colors cursor-pointer group"
                    aria-label={`Ver estrellas y comentarios de ${ride.passengerName}`}
                  >
                    <img
                      src={passengerPhotoSrc}
                      alt={ride.passengerName}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                      }}
                      className={`w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover bg-slate-100 shrink-0 ${
                        getReliabilitySemaphore(ride.passengerRatingAvg).avatarRingClass
                      }`}
                    />

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ReliabilityNameTag
                            name={ride.passengerName}
                            ratingAvg={ride.passengerRatingAvg}
                            className="group-hover:underline"
                          />
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        </div>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-[#FEF08A] text-xs font-bold text-[#111827] shrink-0">
                          <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                          <span>
                            {formatTrustBadgeText(ride.passengerRatingAvg, ride.passengerTotalRides).replace('★ ', '')}
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-emerald-700 font-semibold flex-wrap">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Privacidad activa · Usa el chat interno</span>
                        {ride.passengerCity ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{ride.passengerCity}</span>
                          </>
                        ) : null}
                      </div>

                      {ride.pickupNote ? (
                        <div className="text-xs text-slate-600">
                          Referencia: <strong className="text-[#111827]">{ride.pickupNote}</strong>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500">
                          Pasajero verificado en Moxi · Tu{' '}
                          {VEHICLE_TYPE_META[ride.vehicleType || 'moto'].label.toLowerCase()}{' '}
                          {ride.motoBrand} {ride.motoColor} ({ride.plate})
                        </div>
                      )}
                    </div>
                  </button>
                </>
              )}
            </div>
          )}

          {/* Trip Chat Button */}
          <div className="pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setShowChatModal(true);
                setChatUnreadCount(0);
              }}
              className="relative w-full min-h-[48px] px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-bold flex items-center justify-center gap-2.5 transition-colors shadow-md cursor-pointer"
            >
              <MessageSquare className="w-4 h-4 text-emerald-400" />
              <span>Chat del viaje 💬</span>
              {chatUnreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white shadow">
                  {chatUnreadCount}
                </span>
              )}
            </button>
          </div>

          {/* Shared Color Beacon Trigger for Easy Street Meetup */}
          <div className="pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowColorSignal(true)}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl border-2 border-[#111827]/15 bg-[#FACC15]/15 hover:bg-[#FACC15]/25 text-[#111827] text-sm font-bold flex items-center justify-between gap-3 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-5 h-5 rounded-md border border-[#111827]/30 shrink-0"
                  style={{ backgroundColor: signalPreset.hex }}
                  aria-hidden="true"
                />
                <span className="truncate">Mostrar señal de color</span>
              </span>
              <span className="text-xs font-semibold text-[#111827] whitespace-nowrap shrink-0 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[#111827]" />
                {signalPreset.label}
              </span>
            </button>
          </div>

          {/* Anti-Fraud GPS Movement Lock & Mandatory 5-Minute Service Timer */}
          {isMovementLocked && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-4 py-3.5 text-red-900 space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                  <div className="text-xs leading-snug space-y-1">
                    <div className="font-bold text-red-950">
                      Viaje en curso y en movimiento: la cancelación está bloqueada mientras el vehículo avanza.
                    </div>
                    <div className="text-red-800">
                      {ride.gpsLock?.stationarySince
                        ? `Moto detenida. Se habilitará cancelar tras 5 min continuos quietos (${formatDuration(
                            liveStationaryRemaining
                          )}).`
                        : 'Solo se habilitará cancelar si ambos GPS permanecen quietos (< 3 km/h) durante 5 minutos continuos.'}
                    </div>
                  </div>
                </div>
                {ride.gpsLock?.stationarySince && (
                  <div className="font-mono-tabular text-base font-bold text-red-950 shrink-0">
                    {formatDuration(liveStationaryRemaining)}
                  </div>
                )}
              </div>
              <div className="text-[11px] text-red-800 flex flex-wrap items-center gap-2">
                <Navigation className="w-3.5 h-3.5 shrink-0" />
                <span>Estado: EN_MOVIMIENTO_CONJUNTO</span>
                {typeof ride.gpsLock?.pairDistanceMeters === 'number' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      Distancia entre GPS: {ride.gpsLock.pairDistanceMeters} m
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Continuous High-Precision GPS Anti-Fraud Telemetry */}
          <GpsStatusIndicator
            status={gps.status}
            accuracyMeters={gps.accuracyMeters}
            onRetry={gps.retry}
            syncNote="Sincronizando cada 4 s"
            compact
          />

          {cancelError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-medium">
              {cancelError}
            </div>
          )}

          {/* Clear Minimum 5-Minute Service Notice Directly Above Action Buttons */}
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
              isInitialTimeLocked
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {isInitialTimeLocked ? (
                <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              )}
              <div className="text-xs leading-snug font-semibold">
                {isInitialTimeLocked
                  ? `Tiempo mínimo de servicio: 5:00 min. Podrás finalizar o cancelar en ${formatDuration(
                      remainingLockSeconds
                    )}`
                  : isMovementLocked
                  ? 'Tiempo mínimo de 5:00 min cumplido · Cancelación bloqueada mientras la moto avanza.'
                  : 'Tiempo mínimo de 5:00 min cumplido. Ya puedes finalizar o cancelar el viaje.'}
              </div>
            </div>
            <div className="font-mono-tabular text-base font-bold tracking-tight shrink-0">
              {formatDuration(remainingLockSeconds)}
            </div>
          </div>

          {/* Finish / Cancel Controls */}
          <div className="pt-1 flex flex-col sm:flex-row gap-3">
            {ride.driverAcknowledged && (
              <button
                type="button"
                disabled={submitting || finishingGps || isFinishLocked}
                onClick={() => {
                  if (viewerRole === 'passenger') {
                    setCancelError(null);
                    setShowPassengerFinishConfirm(true);
                  } else if (ride.rideMode === 'map_dispatch' && !overtimeActive) {
                    setCancelError(null);
                    setShowDriverRouteFinishModal(true);
                  } else {
                    void handleConfirmFinish();
                  }
                }}
                title={
                  isFinishLocked
                    ? `Tiempo mínimo de servicio: 5:00 min. Podrás finalizar o cancelar en ${formatDuration(
                        remainingLockSeconds
                      )}`
                    : overtimeActive && ride.rideMode === 'map_dispatch'
                    ? 'Finalizar ruta completa'
                    : 'Finalizar viaje'
                }
                className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {isFinishLocked ? (
                  <Lock className="w-4 h-4" />
                ) : (
                  <Square className="w-4 h-4 fill-current" />
                )}
                {finishingGps
                  ? 'Finalizando viaje...'
                  : isFinishLocked
                  ? `Finalizar viaje (${formatDuration(remainingLockSeconds)})`
                  : overtimeActive && ride.rideMode === 'map_dispatch'
                  ? `Finalizar ruta completa (${formatCop(finalChargeFare)})`
                  : `Finalizar viaje (${formatCop(finalChargeFare)})`}
              </button>
            )}

            {!confirmCancel || isCancelLocked ? (
              <button
                type="button"
                disabled={submitting || finishingGps || isCancelLocked}
                onClick={() => {
                  setCancelError(null);
                  setConfirmCancel(true);
                }}
                title={
                  isInitialTimeLocked
                    ? `Tiempo mínimo de servicio: 5:00 min. Podrás finalizar o cancelar en ${formatDuration(
                        remainingLockSeconds
                      )}`
                    : isMovementLocked
                    ? 'Viaje en curso y en movimiento: la cancelación está bloqueada mientras el vehículo avanza.'
                    : 'Cancelar viaje'
                }
                className={`${
                  ride.driverAcknowledged ? '' : 'w-full'
                } min-h-[48px] px-5 py-3 rounded-xl border border-slate-200 text-slate-700 font-medium text-sm hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer`}
              >
                {isCancelLocked ? <Lock className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                {isInitialTimeLocked
                  ? `Cancelar viaje (${formatDuration(remainingLockSeconds)})`
                  : isMovementLocked
                  ? ride.gpsLock?.stationarySince
                    ? `Cancelar bloqueado (${formatDuration(liveStationaryRemaining)})`
                    : 'Cancelar bloqueado (en movimiento)'
                  : 'Cancelar viaje'}
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || finishingGps}
                onClick={() => void handleConfirmCancel()}
                className={`${
                  ride.driverAcknowledged ? '' : 'w-full'
                } min-h-[48px] px-5 py-3 rounded-xl bg-red-600 text-white font-medium text-sm hover:bg-red-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 cursor-pointer`}
              >
                {finishingGps ? 'Guardando GPS...' : 'Confirmar Cancelación'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Fullscreen Street Color Beacon Overlay (Portaled above all headers/navs, 100% Opaque) */}
      {showColorSignal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Señal de color para encuentro en la calle"
            className="fixed inset-0 z-[9999] isolate overflow-y-auto overscroll-contain flex flex-col justify-between pt-4 px-4 pb-[120px] sm:p-10"
            style={{
              backgroundColor: signalPreset.hex,
              color: signalPreset.textColor,
              opacity: 1,
            }}
          >
            <div className="flex items-center justify-between gap-3 pt-1 pb-2 shrink-0">
              <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold tracking-tight min-w-0">
                <span
                  className={`w-3 h-3 rounded-full bg-current shrink-0 transition-transform duration-300 ${
                    dimmedPhase ? 'scale-125' : 'scale-90'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">Moxi · Señal de encuentro</span>
              </div>
              <button
                type="button"
                onClick={() => setShowColorSignal(false)}
                className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#111827] text-[#FACC15] hover:bg-black text-sm font-bold inline-flex items-center gap-2 shadow-lg border-2 border-white/85 shrink-0 cursor-pointer"
                aria-label="Cerrar señal y volver al viaje"
              >
                <X className="w-4 h-4" />
                <span>Cerrar señal</span>
              </button>
            </div>

            <div className="my-auto py-2 sm:py-6 text-center space-y-2.5 sm:space-y-4 max-w-lg mx-auto w-full">
              <div className="text-xs sm:text-sm font-extrabold tracking-wide uppercase">
                {signalPreset.label}
              </div>

              <div
                className={`inline-block px-5 py-2 sm:px-6 sm:py-3 rounded-2xl border-4 font-mono-tabular text-3xl sm:text-5xl font-bold tracking-[0.16em] transition-shadow duration-300 ${
                  signalPreset.hex === '#FACC15'
                    ? 'bg-[#111827] text-[#FACC15] border-white/90'
                    : 'bg-[#FACC15] text-[#111827] border-[#111827]'
                } ${dimmedPhase ? 'shadow-[0_0_0_8px_rgba(17,24,39,0.22)]' : 'shadow-lg'}`}
              >
                {ride.plate}
              </div>

              <div className="text-base sm:text-2xl font-display font-bold leading-tight">
                {ride.motoBrand} {ride.motoModel} · {ride.motoColor}
              </div>

              {viewerRole === 'passenger' && ride.pickupPin && (
                <div className="rounded-2xl bg-[#111827] text-white px-4 py-2.5 sm:px-6 sm:py-4 space-y-1 sm:space-y-2 shadow-lg">
                  <div className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-300">
                    <span>PIN de inicio</span>
                    <button
                      type="button"
                      onClick={() => setShowPinInBeacon((prev) => !prev)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      {showPinInBeacon ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" /> Ocultar
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" /> Mostrar
                        </>
                      )}
                    </button>
                  </div>
                  <div className="font-mono-tabular text-3xl sm:text-4xl font-bold tracking-[0.28em] pl-[0.28em] text-[#FACC15]">
                    {showPinInBeacon ? ride.pickupPin : '••••'}
                  </div>
                </div>
              )}

              <p className="text-xs sm:text-sm font-semibold max-w-sm mx-auto leading-snug">
                Muestra la pantalla hacia la vía para reconocerse al instante entre el tráfico.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 max-w-md w-full mx-auto pt-2 shrink-0">
              <button
                type="button"
                onClick={() => setBeaconPulse((prev) => !prev)}
                className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-white text-[#111827] hover:bg-slate-100 font-bold text-sm shadow-sm border border-[#111827]/20 cursor-pointer"
              >
                {beaconPulse ? 'Cambiar a borde fijo' : 'Activar pulso en placa'}
              </button>
              <button
                type="button"
                onClick={() => setShowColorSignal(false)}
                className="flex-1 min-h-[52px] px-5 py-3 rounded-xl bg-[#111827] text-[#FACC15] font-extrabold text-sm sm:text-base hover:bg-black shadow-lg border-2 border-white/85 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Cerrar señal · Volver al viaje</span>
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Large Verified Driver Photo Lightbox */}
      {zoomDriverPhoto &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Foto verificada del conductor"
            className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setZoomDriverPhoto(false)}
          >
            <div
              className="bg-white rounded-3xl max-w-md w-full overflow-hidden border border-[#FEF08A]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative bg-slate-900">
                <img
                  src={driverPhotoSrc}
                  alt={`Foto verificada de ${ride.driverName}`}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                  }}
                  className="w-full max-h-[65vh] object-cover"
                />
                <button
                  type="button"
                  onClick={() => setZoomDriverPhoto(false)}
                  className="absolute top-3 right-3 min-w-[44px] min-h-[44px] rounded-xl bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  aria-label="Cerrar foto"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h4 className="font-display text-lg font-bold text-[#111827] truncate">
                      {ride.driverName}
                    </h4>
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  </div>
                  <div className="text-xs text-slate-600">
                    {ride.motoBrand} {ride.motoModel} · {ride.motoColor}
                  </div>
                </div>
                <span className="px-3 py-1 rounded-lg bg-[#FACC15] text-[#111827] border-2 border-[#111827] font-mono-tabular text-base font-bold tracking-[0.14em] shrink-0">
                  {ride.plate}
                </span>
              </div>
            </div>
          </div>,
          document.body
        )}

      <TripChatModal
        rideId={ride.rideId}
        viewerRole={viewerRole}
        viewerUid={viewerRole === 'driver' ? ride.driverUid : ride.passengerUid}
        viewerName={viewerRole === 'driver' ? ride.driverName : ride.passengerName}
        rideStatus={ride.status}
        isOpen={showChatModal}
        onClose={() => setShowChatModal(false)}
        onUnreadCountChange={setChatUnreadCount}
      />

      <UserReputationModal
        target={reputationTarget}
        onClose={() => setReputationTarget(null)}
      />

      {showArrivalAlertModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Alerta de llegada al destino"
            className="fixed inset-0 z-[10060] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          >
            <div
              className={`border-2 border-[#FACC15] rounded-3xl max-w-md w-full overflow-hidden shadow-2xl p-6 space-y-5 ${
                isNightMode ? 'bg-[#161D31] text-slate-100' : 'bg-white text-[#111827]'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#FACC15] text-[#111827] flex items-center justify-center shrink-0 font-bold text-xl">
                  📍
                </div>
                <div>
                  <div className={`text-xs font-bold uppercase tracking-wider ${isNightMode ? 'text-[#FACC15]' : 'text-amber-600'}`}>
                    Moxi · Alerta inteligente
                  </div>
                  <h3 className={`font-display text-xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    ¡Llegada al destino detectada!
                  </h3>
                </div>
              </div>

              <p className={`text-sm leading-relaxed ${isNightMode ? 'text-slate-300' : 'text-slate-600'}`}>
                Estás a menos de 100 metros del destino y ya se cumplió al menos el 90% del tiempo estimado del recorrido. ¿Qué deseas hacer?
              </p>

              <div
                className={`rounded-2xl border p-4 space-y-1 text-xs ${
                  isNightMode
                    ? 'bg-[#1E293B] border-[#2A3550] text-slate-100'
                    : 'bg-[#FFFBEB] border-[#FEF08A] text-[#111827]'
                }`}
              >
                <div className="font-bold flex items-center justify-between">
                  <span>Tarifa actual:</span>
                  <span className={`font-mono-tabular text-base ${isNightMode ? 'text-[#FACC15]' : 'text-emerald-700'}`}>
                    {formatCop(finalChargeFare)}
                  </span>
                </div>
                <div className={isNightMode ? 'text-slate-300' : 'text-slate-600'}>
                  Tiempo transcurrido:{' '}
                  <span className="font-mono-tabular font-bold">{formatDuration(elapsedSeconds)}</span>
                </div>
                <div className={isNightMode ? 'text-slate-300' : 'text-slate-600'}>
                  Tiempo extra si continúas:{' '}
                  <span className="font-mono-tabular font-bold">+{formatCop(overtimeRatePerMin)}/min</span>{' '}
                  ({VEHICLE_TYPE_META[resolvedVehicleType].label})
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  disabled={isFinishLocked || finishingGps || submitting}
                  onClick={() => {
                    setShowArrivalAlertModal(false);
                    void handleConfirmFinish();
                  }}
                  className="w-full min-h-[52px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-400 disabled:text-white text-white text-base font-extrabold shadow-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>
                    {isFinishLocked
                      ? `Finalizar viaje ahora (${formatDuration(remainingLockSeconds)})`
                      : 'Finalizar viaje ahora'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={activateExtraTaximeterMode}
                  className="w-full min-h-[52px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-base font-extrabold shadow-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Clock className="w-5 h-5" />
                  <span>Seguir en ruta (activar taxímetro extra)</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {showDriverRouteFinishModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Opciones al finalizar ruta del mapa"
            className="fixed inset-0 z-[10060] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          >
            <div
              className={`border-2 border-[#FACC15] rounded-3xl max-w-md w-full overflow-hidden shadow-2xl p-6 space-y-5 ${
                isNightMode ? 'bg-[#161D31] text-slate-100' : 'bg-white text-[#111827]'
              }`}
            >
              <div className="space-y-1.5">
                <div
                  className={`text-xs font-bold uppercase tracking-wider ${
                    isNightMode ? 'text-[#FACC15]' : 'text-amber-700'
                  }`}
                >
                  Ruta desde el mapa · Opciones de cierre
                </div>
                <h3
                  className={`font-display text-xl font-bold ${
                    isNightMode ? 'text-white' : 'text-[#111827]'
                  }`}
                >
                  ¿Qué deseas hacer con este recorrido?
                </h3>
                <p
                  className={`text-xs leading-relaxed ${
                    isNightMode ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  Si el pasajero pidió una parada adicional o continuar el trayecto, activa el taxímetro extra en vivo para sumar tiempo y distancia extra a la tarifa base.
                </p>
              </div>

              <div
                className={`rounded-2xl border p-4 space-y-1.5 text-xs ${
                  isNightMode
                    ? 'bg-[#1E293B] border-[#334155] text-slate-100'
                    : 'bg-[#FFFBEB] border-[#FEF08A] text-[#111827]'
                }`}
              >
                <div className="font-bold flex items-center justify-between">
                  <span>Tarifa base acumulada:</span>
                  <span
                    className={`font-mono-tabular text-lg ${
                      isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'
                    }`}
                  >
                    {formatCop(finalChargeFare)}
                  </span>
                </div>
                <div className={isNightMode ? 'text-slate-300' : 'text-slate-600'}>
                  Recargo extra por tiempo + distancia: +{formatCop(overtimeRatePerMin)}/min +{' '}
                  {formatCop(overtimeRatePerKm)}/km
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  disabled={finishingGps || submitting}
                  onClick={activateExtraTaximeterMode}
                  className="w-full min-h-[52px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm sm:text-base font-extrabold shadow-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Clock className="w-5 h-5 shrink-0" />
                  <span>Seguir en ruta (activar taxímetro extra)</span>
                </button>

                <button
                  type="button"
                  disabled={isFinishLocked || finishingGps || submitting}
                  onClick={() => void handleConfirmFinish()}
                  className="w-full min-h-[52px] px-5 py-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-slate-300 text-[#111827] text-sm sm:text-base font-extrabold shadow-md flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>Finalizar ruta completa</span>
                </button>

                <button
                  type="button"
                  disabled={finishingGps}
                  onClick={() => setShowDriverRouteFinishModal(false)}
                  className={`w-full min-h-[42px] px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    isNightMode
                      ? 'border-[#334155] text-slate-300 hover:text-white'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Volver atrás
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {showPassengerFinishConfirm &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar finalización del viaje"
            className="fixed inset-0 z-[10060] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          >
            <div
              className={`border-2 border-[#FACC15] rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl p-5 sm:p-6 space-y-4 ${
                isNightMode ? 'bg-[#161D31] text-slate-100' : 'bg-white text-[#111827]'
              }`}
            >
              <div className="space-y-1">
                <div className={`text-xs font-bold uppercase tracking-wider ${isNightMode ? 'text-[#FACC15]' : 'text-amber-700'}`}>
                  Confirmación rápida
                </div>
                <h3 className={`font-display text-xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                  ¿Finalizar este viaje ahora?
                </h3>
                <p className={`text-xs leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                  Al confirmar se cerrará el taxímetro y pasarás de inmediato a la pantalla de calificación. Si no tienes internet, se guardará en tu teléfono y se sincronizará al volver la red.
                </p>
              </div>

              <div
                className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${
                  isNightMode
                    ? 'bg-[#1E293B] border-[#334155]'
                    : 'bg-[#FFFBEB] border-[#FEF08A]'
                }`}
              >
                <div>
                  <div className={`text-[11px] font-semibold ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                    Tiempo transcurrido
                  </div>
                  <div className={`font-mono-tabular text-sm font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                    {formatDuration(elapsedSeconds)}
                  </div>
                </div>
                <div className="text-right">
                  <div className={`text-[11px] font-semibold ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                    Total a pagar
                  </div>
                  <div className={`font-mono-tabular text-xl font-extrabold ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}>
                    {formatCop(finalChargeFare)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={finishingGps || submitting || isFinishLocked}
                  onClick={() => void handleConfirmFinish()}
                  className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-sm font-extrabold disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {finishingGps ? 'Finalizando...' : 'Sí, finalizar viaje'}
                </button>
                <button
                  type="button"
                  disabled={finishingGps}
                  onClick={() => setShowPassengerFinishConfirm(false)}
                  className={`w-full min-h-[44px] px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                    isNightMode
                      ? 'border-[#334155] bg-[#0F172A] text-[#CBD5E1] hover:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Cancelar · Seguir en viaje
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

interface CompletedReceiptProps {
  ride: RideSession;
  alreadyRated: boolean;
  viewerRole: 'passenger' | 'driver';
  onSubmitRating?: (rating: number, tags: string[], comment: string) => Promise<void>;
  onDismiss: () => void;
  hideRatingModal?: boolean;
  portalOnly?: boolean;
  unclosable?: boolean;
}

const STAR_DESCRIPTORS: Record<number, string> = {
  1: 'Muy mala experiencia',
  2: 'Puede mejorar',
  3: 'Servicio aceptable',
  4: 'Buen servicio',
  5: 'Excelente viaje',
};

export function CompletedReceipt({
  ride,
  alreadyRated,
  viewerRole,
  onSubmitRating,
  onDismiss,
  hideRatingModal = false,
  portalOnly = false,
  unclosable = false,
}: CompletedReceiptProps) {
  const [rating, setRating] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const [justSubmitted, setJustSubmitted] = useState<boolean>(false);
  const [reputationTarget, setReputationTarget] = useState<ReputationTargetPreview | null>(null);

  useEffect(() => {
    setRating(0);
    setSelectedTags([]);
    setComment('');
    setSaving(false);
    setRatingError(null);
    setJustSubmitted(false);
  }, [ride.rideId, viewerRole]);

  const isPassenger = viewerRole === 'passenger';
  const counterpartName = isPassenger ? ride.driverName : ride.passengerName;
  const counterpartUid = isPassenger ? ride.driverUid : ride.passengerUid;
  const counterpartPhoto =
    (isPassenger ? ride.driverPhoto : ride.passengerPhoto) || FALLBACK_DRIVER_IMG;
  const counterpartRating = isPassenger ? ride.driverRatingAvg : ride.passengerRatingAvg;
  const counterpartRides = isPassenger ? ride.driverTotalRides : ride.passengerTotalRides;
  const quickTags = isPassenger ? PASSENGER_RATING_TAGS : DRIVER_RATING_TAGS;

  const isFinishedStatus =
    ride.status === 'completed' || (ride.status as string) === 'FINALIZADO';
  const isOfflinePendingSync = hasPendingOfflineFinish(ride.rideId);
  const isAlreadyRatedEffective = alreadyRated || justSubmitted;
  const mustRateBeforeClosing =
    Boolean(unclosable && !isAlreadyRatedEffective && onSubmitRating) ||
    (isFinishedStatus && !isAlreadyRatedEffective && Boolean(onSubmitRating));

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleRate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!onSubmitRating || saving) return;
    if (rating < 1 || rating > 5) {
      setRatingError('Selecciona de 1 a 5 estrellas para enviar tu calificación.');
      return;
    }
    if (comment.trim().length < 2) {
      setRatingError('Escribe un comentario sobre tu experiencia para enviar la calificación.');
      return;
    }
    setRatingError(null);
    setSaving(true);
    try {
      await onSubmitRating(rating, selectedTags, comment.trim());
    } catch (err) {
      setRatingError(
        err instanceof Error ? err.message : 'No se pudo guardar tu calificación en Supabase.'
      );
    } finally {
      setSaving(false);
      setJustSubmitted(true);
      onDismiss();
    }
  };

  return (
    <>
      {!portalOnly && (
      <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-8 space-y-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <img
              src="/logo-moxi.png"
              alt="Logo Moxi"
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white border border-[#FEF08A] object-contain p-0.5 shadow-sm shrink-0"
            />
            <div>
              <div className="flex items-center gap-2 text-emerald-700 text-sm font-semibold mb-1">
                <CheckCircle2 className="w-4 h-4" />
                <span>{ride.status === 'cancelled' ? 'Trayecto cancelado' : 'Trayecto finalizado'}</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-bold text-[#111827]">Recibo de viaje Moxi</h3>
              <p className="text-xs text-slate-500 mt-1">
                Moxi · Tu moto-taxi seguro · Placa {ride.plate} · {ride.motoBrand} {ride.motoModel}
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-xs text-slate-500">Total a pagar</div>
            <div className="font-mono-tabular text-2xl sm:text-3xl font-bold text-[#111827]">
              {formatCop(ride.totalFare)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4 py-4 border-y border-slate-100 text-sm">
          <div>
            <div className="text-xs text-slate-500">Tiempo total</div>
            <div className="font-mono-tabular font-semibold text-[#111827] mt-0.5">
              {formatDuration(ride.durationSeconds)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Arranque base</div>
            <div className="font-mono-tabular font-semibold text-[#111827] mt-0.5">
              {formatCop(
                ride.rideMode === 'map_dispatch'
                  ? ride.baseFare
                  : STREET_PICKUP_TARIFF.baseFare
              )}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">
              {typeof ride.routeDistanceKm === 'number' && ride.routeDistanceKm > 0
                ? ride.rideMode === 'map_dispatch'
                  ? `Ruta (${ride.routeDistanceKm.toFixed(2)} km)`
                  : `Distancia (${ride.routeDistanceKm.toFixed(2)} km) + tiempo`
                : ride.rideMode === 'map_dispatch'
                ? 'Cobro por ruta'
                : 'Distancia GPS + tiempo'}
            </div>
            <div className="font-mono-tabular font-semibold text-[#111827] mt-0.5">
              {formatCop(
                Math.max(
                  0,
                  ride.totalFare -
                    (ride.rideMode === 'map_dispatch'
                      ? ride.baseFare
                      : STREET_PICKUP_TARIFF.baseFare)
                )
              )}
            </div>
          </div>
        </div>

        {ride.status === 'completed' || (ride.status as string) === 'FINALIZADO' ? (
          <div className="flex items-center justify-between text-xs text-slate-600 bg-[#FFFBEB] border border-[#FEF08A] rounded-xl px-4 py-2.5">
            <span>Comisión Moxi (10% del trayecto)</span>
            <span className="font-mono-tabular font-semibold text-[#111827]">
              {formatCop(ride.platformCommission ?? calculateCommission(ride.totalFare))}
            </span>
          </div>
        ) : null}

        {isFinishedStatus && isAlreadyRatedEffective && (
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-center gap-3 text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div className="text-xs font-semibold">
              ¡Gracias! Tu calificación para {counterpartName} quedó registrada en Supabase y actualizó su reputación.
            </div>
          </div>
        )}

        {!mustRateBeforeClosing && (
          <button
            type="button"
            onClick={onDismiss}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] transition-colors cursor-pointer"
          >
            Volver al mapa principal
          </button>
        )}
      </div>
      )}

      {/* Automatic Mandatory Popup Modal: Calificar al Pasajero / Conductor */}
      {mustRateBeforeClosing &&
        !hideRatingModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isPassenger ? 'Calificar al Conductor' : 'Calificar al Pasajero'}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            className={`fixed inset-0 z-[10050] flex items-center justify-center p-3 sm:p-5 overflow-y-auto overscroll-contain ${
              unclosable ? 'bg-[#111827]/95 backdrop-blur-md' : 'bg-black/80 backdrop-blur-sm'
            }`}
          >
            <form
              onSubmit={(e) => void handleRate(e)}
              className="bg-white border border-[#FEF08A] rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl my-auto flex flex-col max-h-[94vh]"
            >
              {/* Dark Header */}
              <div className="bg-[#111827] text-white px-5 py-4 sm:px-6 sm:py-5 shrink-0 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src="/logo-moxi.png"
                      alt="Moxi"
                      className="w-10 h-10 rounded-xl bg-white border border-[#FACC15] object-contain p-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#FACC15]">
                        Calificación obligatoria · Moxi
                      </div>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-white mt-0.5">
                        {isPassenger ? 'Calificar al Conductor' : 'Calificar al Pasajero'}
                      </h2>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-tabular text-base font-bold text-[#FACC15]">
                      {formatCop(ride.totalFare)}
                    </div>
                    <div className="text-[11px] text-slate-300 font-mono-tabular">
                      {formatDuration(ride.durationSeconds)} · {ride.plate}
                    </div>
                  </div>
                </div>

                {/* Counterpart Profile Pill (clickable to see detailed stars & reviews) */}
                <button
                  type="button"
                  onClick={() =>
                    setReputationTarget({
                      uid: counterpartUid,
                      name: counterpartName,
                      photoUrl: counterpartPhoto,
                      roleLabel: isPassenger ? 'Conductor Moxi' : 'Pasajero Moxi',
                      plate: isPassenger ? ride.plate : undefined,
                      ratingAvg: counterpartRating,
                      totalRides: counterpartRides,
                    })
                  }
                  className="w-full text-left flex items-center gap-3 p-2.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 transition-colors cursor-pointer"
                >
                  <img
                    src={counterpartPhoto}
                    alt={counterpartName}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                    }}
                    className={`w-12 h-12 rounded-xl object-cover shrink-0 ${
                      getReliabilitySemaphore(counterpartRating).avatarRingClass
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-[11px] text-slate-300">
                      {isPassenger ? 'Califica a tu conductor' : 'Califica a tu pasajero'}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ReliabilityNameTag
                        name={counterpartName}
                        ratingAvg={counterpartRating}
                        compact
                      />
                      <ShieldCheck className="w-4 h-4 text-[#FACC15] shrink-0" />
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 text-xs font-bold text-[#FACC15] shrink-0">
                    <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                    <span>
                      {typeof counterpartRating === 'number'
                        ? counterpartRating.toFixed(1)
                        : '5.0'}
                    </span>
                  </span>
                </button>
              </div>

              {/* Scrollable Form Body */}
              <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
                {isOfflinePendingSync && (
                  <div
                    role="status"
                    className="rounded-2xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-900 font-semibold leading-snug"
                  >
                    Sin conexión: el cierre del viaje quedó guardado localmente. Envía tu calificación y todo se sincronizará automáticamente al volver internet.
                  </div>
                )}
                {/* 1 to 5 Stars Selector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#111827]">
                      Selecciona de 1 a 5 estrellas *
                    </span>
                    <span className="font-bold text-[#111827]">
                      {rating >= 1
                        ? `${rating} ★ · ${STAR_DESCRIPTORS[rating]}`
                        : 'Toca una estrella'}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => {
                          setRating(star);
                          setRatingError(null);
                        }}
                        className={`min-h-[52px] rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                          star <= rating
                            ? 'border-[#111827] bg-[#FACC15]/25'
                            : 'border-[#FEF08A] bg-[#FFFBEB]/60 hover:bg-[#FEFCE8]'
                        }`}
                        aria-label={`${star} ${star === 1 ? 'estrella' : 'estrellas'}`}
                      >
                        <Star
                          className={`w-6 h-6 ${
                            star <= rating ? 'text-[#FACC15] fill-[#FACC15]' : 'text-slate-300'
                          }`}
                        />
                        <span className="text-[10px] font-mono-tabular font-bold text-[#111827]">
                          {star}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick Tags */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[#111827]">
                    Aspectos destacados (toca uno o varios)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {quickTags.map((tag) => {
                      const active = selectedTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleTag(tag)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                              : 'bg-white text-[#111827] border-[#FEF08A] hover:bg-[#FFFBEB]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Required Comment */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="moxi-review-comment"
                    className="block text-sm font-bold text-[#111827]"
                  >
                    Comentario obligatorio sobre el viaje *
                  </label>
                  <textarea
                    id="moxi-review-comment"
                    required
                    rows={4}
                    maxLength={BLUEPRINT_LIMITS.COMMENT_MAX}
                    value={comment}
                    onChange={(e) => {
                      setComment(e.target.value);
                      if (ratingError) setRatingError(null);
                    }}
                    placeholder={`Escribe aquí tu comentario sobre el viaje con ${counterpartName}...`}
                    className="w-full min-h-[112px] px-4 py-3 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB]/40 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827] focus:bg-white resize-y"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {isPassenger
                        ? 'Obligatorio para poder pedir otro viaje.'
                        : 'Obligatorio para volver a conectarte en vía.'}
                    </span>
                    <span className="font-mono-tabular text-slate-400">
                      {comment.length}/{BLUEPRINT_LIMITS.COMMENT_MAX}
                    </span>
                  </div>
                </div>

                {ratingError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-semibold"
                  >
                    {ratingError}
                  </div>
                )}
              </div>

              {/* Footer Submit Button */}
              <div className="p-4 sm:px-6 border-t border-[#FEF08A] bg-[#FFFBEB] shrink-0">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full min-h-[52px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] text-sm sm:text-base font-extrabold hover:bg-[#EAB308] disabled:opacity-60 transition-colors shadow-sm cursor-pointer"
                >
                  {saving ? 'Enviando calificación...' : 'Enviar calificación'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      <UserReputationModal
        target={reputationTarget}
        onClose={() => setReputationTarget(null)}
      />
    </>
  );
}
