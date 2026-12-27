import type { RideGpsSnapshot, RideMovementState } from '../types/motoya.ts';

const PAIR_DISTANCE_MAX_METERS = 50;
const MOVING_SPEED_MIN_KMH = 8;
const MOVING_DISPLACEMENT_MIN_METERS = 30;
const STATIONARY_SPEED_MAX_KMH = 3;
const STATIONARY_DISPLACEMENT_MAX_METERS = 15;
const STATIONARY_UNLOCK_SECONDS = 300;
const GPS_FRESHNESS_MAX_MS = 45_000;
const RECENT_WINDOW_MS = 65_000;

export interface ViajeGpsDbColumns {
  passenger_lat?: number | null;
  passenger_lng?: number | null;
  passenger_speed_kmh?: number | null;
  passenger_gps_at?: string | null;
  driver_lat?: number | null;
  driver_lng?: number | null;
  driver_speed_kmh?: number | null;
  driver_gps_at?: string | null;
  movement_state?: string | null;
  stationary_since?: string | null;
}

interface ParticipantTrack {
  lat: number;
  lng: number;
  reportedSpeedKmh: number | null;
  effectiveSpeedKmh: number;
  stepDisplacementMeters: number;
  routeDisplacementMeters: number;
  updatedAtMs: number;
  recentPoints: Array<{ lat: number; lng: number; atMs: number }>;
}

interface RideGpsInternal {
  passenger?: ParticipantTrack;
  driver?: ParticipantTrack;
  movementState: RideMovementState;
  stationarySinceMs: number | null;
  stationaryAnchor: {
    pLat: number;
    pLng: number;
    dLat: number;
    dLng: number;
  } | null;
  pairDistanceMeters: number | null;
  accumulatedDistanceMeters: number;
}

const rideGpsMap = new Map<string, RideGpsInternal>();

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeMovementState(raw?: string | null): RideMovementState {
  if (raw === 'EN_MOVIMIENTO_CONJUNTO') return 'EN_MOVIMIENTO_CONJUNTO';
  if (raw === 'DETENIDO_PERMITIDO') return 'DETENIDO_PERMITIDO';
  return 'NORMAL';
}

function hydrateFromRowIfNeeded(rideId: string, row?: ViajeGpsDbColumns): RideGpsInternal {
  let state = rideGpsMap.get(rideId);
  if (state) return state;

  state = {
    movementState: normalizeMovementState(row?.movement_state),
    stationarySinceMs:
      row?.stationary_since && !Number.isNaN(Date.parse(row.stationary_since))
        ? Date.parse(row.stationary_since)
        : null,
    stationaryAnchor: null,
    pairDistanceMeters: null,
    accumulatedDistanceMeters: 0,
  };

  if (
    typeof row?.passenger_lat === 'number' &&
    typeof row?.passenger_lng === 'number' &&
    row.passenger_gps_at &&
    !Number.isNaN(Date.parse(row.passenger_gps_at))
  ) {
    const atMs = Date.parse(row.passenger_gps_at);
    const spd = typeof row.passenger_speed_kmh === 'number' ? row.passenger_speed_kmh : null;
    state.passenger = {
      lat: row.passenger_lat,
      lng: row.passenger_lng,
      reportedSpeedKmh: spd,
      effectiveSpeedKmh: spd ?? 0,
      stepDisplacementMeters: 0,
      routeDisplacementMeters: 0,
      updatedAtMs: atMs,
      recentPoints: [{ lat: row.passenger_lat, lng: row.passenger_lng, atMs }],
    };
  }

  if (
    typeof row?.driver_lat === 'number' &&
    typeof row?.driver_lng === 'number' &&
    row.driver_gps_at &&
    !Number.isNaN(Date.parse(row.driver_gps_at))
  ) {
    const atMs = Date.parse(row.driver_gps_at);
    const spd = typeof row.driver_speed_kmh === 'number' ? row.driver_speed_kmh : null;
    state.driver = {
      lat: row.driver_lat,
      lng: row.driver_lng,
      reportedSpeedKmh: spd,
      effectiveSpeedKmh: spd ?? 0,
      stepDisplacementMeters: 0,
      routeDisplacementMeters: 0,
      updatedAtMs: atMs,
      recentPoints: [{ lat: row.driver_lat, lng: row.driver_lng, atMs }],
    };
  }

  if (state.passenger && state.driver) {
    state.pairDistanceMeters = Math.round(
      haversineMeters(state.passenger.lat, state.passenger.lng, state.driver.lat, state.driver.lng)
    );
  }

  rideGpsMap.set(rideId, state);
  return state;
}

function buildTrackSample(
  prev: ParticipantTrack | undefined,
  lat: number,
  lng: number,
  reportedSpeedKmh: number | null,
  nowMs: number
): ParticipantTrack {
  const cleanReported =
    reportedSpeedKmh !== null &&
    Number.isFinite(reportedSpeedKmh) &&
    reportedSpeedKmh >= 0 &&
    reportedSpeedKmh <= 180
      ? Number(reportedSpeedKmh.toFixed(1))
      : null;

  if (!prev) {
    return {
      lat,
      lng,
      reportedSpeedKmh: cleanReported,
      effectiveSpeedKmh: cleanReported ?? 0,
      stepDisplacementMeters: 0,
      routeDisplacementMeters: 0,
      updatedAtMs: nowMs,
      recentPoints: [{ lat, lng, atMs: nowMs }],
    };
  }

  const dtSec = Math.max(0, (nowMs - prev.updatedAtMs) / 1000);
  const stepMeters = haversineMeters(prev.lat, prev.lng, lat, lng);
  // Filter absurd multipath spikes > 2km in a few seconds
  const stepSpeedKmh =
    dtSec >= 2 && dtSec <= 60 && stepMeters <= 2000 ? (stepMeters / dtSec) * 3.6 : 0;

  const recentPoints = [
    ...prev.recentPoints.filter((pt) => nowMs - pt.atMs <= RECENT_WINDOW_MS),
    { lat, lng, atMs: nowMs },
  ].slice(-12);

  let maxWindowDisp = stepMeters;
  for (const pt of recentPoints) {
    const d = haversineMeters(pt.lat, pt.lng, lat, lng);
    if (d <= 2500 && d > maxWindowDisp) {
      maxWindowDisp = d;
    }
  }

  const effectiveSpeedKmh = Number(
    Math.max(cleanReported ?? 0, Math.min(180, stepSpeedKmh)).toFixed(1)
  );

  return {
    lat,
    lng,
    reportedSpeedKmh: cleanReported,
    effectiveSpeedKmh,
    stepDisplacementMeters: Number(stepMeters.toFixed(1)),
    routeDisplacementMeters: Number(maxWindowDisp.toFixed(1)),
    updatedAtMs: nowMs,
    recentPoints,
  };
}

function evaluateMovementLock(state: RideGpsInternal, nowMs: number): void {
  const p = state.passenger;
  const d = state.driver;

  if (!p || !d) {
    return;
  }

  const pairDist = haversineMeters(p.lat, p.lng, d.lat, d.lng);
  state.pairDistanceMeters = Math.round(pairDist);

  const pFresh = nowMs - p.updatedAtMs <= GPS_FRESHNESS_MAX_MS;
  const dFresh = nowMs - d.updatedAtMs <= GPS_FRESHNESS_MAX_MS;
  if (!pFresh || !dFresh) {
    // Do not advance stationary unlock timer while one device is missing fresh GPS
    state.stationarySinceMs = null;
    state.stationaryAnchor = null;
    return;
  }

  const pMoving =
    p.effectiveSpeedKmh > MOVING_SPEED_MIN_KMH ||
    p.routeDisplacementMeters > MOVING_DISPLACEMENT_MIN_METERS;
  const dMoving =
    d.effectiveSpeedKmh > MOVING_SPEED_MIN_KMH ||
    d.routeDisplacementMeters > MOVING_DISPLACEMENT_MIN_METERS;

  const isJointMoving = pairDist < PAIR_DISTANCE_MAX_METERS && pMoving && dMoving;

  if (isJointMoving) {
    state.movementState = 'EN_MOVIMIENTO_CONJUNTO';
    state.stationarySinceMs = null;
    state.stationaryAnchor = null;
    return;
  }

  if (state.movementState === 'EN_MOVIMIENTO_CONJUNTO') {
    const pSlow =
      p.effectiveSpeedKmh < STATIONARY_SPEED_MAX_KMH &&
      p.stepDisplacementMeters < STATIONARY_DISPLACEMENT_MAX_METERS;
    const dSlow =
      d.effectiveSpeedKmh < STATIONARY_SPEED_MAX_KMH &&
      d.stepDisplacementMeters < STATIONARY_DISPLACEMENT_MAX_METERS;

    const anchorOk =
      !state.stationaryAnchor ||
      (haversineMeters(
        p.lat,
        p.lng,
        state.stationaryAnchor.pLat,
        state.stationaryAnchor.pLng
      ) < STATIONARY_DISPLACEMENT_MAX_METERS &&
        haversineMeters(
          d.lat,
          d.lng,
          state.stationaryAnchor.dLat,
          state.stationaryAnchor.dLng
        ) < STATIONARY_DISPLACEMENT_MAX_METERS);

    if (pSlow && dSlow && anchorOk) {
      if (!state.stationarySinceMs) {
        state.stationarySinceMs = nowMs;
        state.stationaryAnchor = {
          pLat: p.lat,
          pLng: p.lng,
          dLat: d.lat,
          dLng: d.lng,
        };
      }
      const stationaryElapsedSec = Math.floor((nowMs - state.stationarySinceMs) / 1000);
      if (stationaryElapsedSec >= STATIONARY_UNLOCK_SECONDS) {
        state.movementState = 'DETENIDO_PERMITIDO';
      }
    } else {
      state.stationarySinceMs = null;
      state.stationaryAnchor = null;
    }
  }
}

export function updateParticipantGps(params: {
  rideId: string;
  role: 'passenger' | 'driver';
  lat: number;
  lng: number;
  speedKmh: number | null;
  existingRow?: ViajeGpsDbColumns;
  nowMs?: number;
}): {
  snapshot: RideGpsSnapshot;
  dbColumns: Record<string, unknown>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const state = hydrateFromRowIfNeeded(params.rideId, params.existingRow);

  const prevDriver = state.driver;
  const prevPassenger = state.passenger;
  if (params.role === 'passenger') {
    state.passenger = buildTrackSample(
      state.passenger,
      params.lat,
      params.lng,
      params.speedKmh,
      nowMs
    );
    // Fallback distance accumulation if only passenger GPS is arriving
    if (!state.driver && prevPassenger && state.passenger.stepDisplacementMeters >= 15 && state.passenger.stepDisplacementMeters <= 1500) {
      const dtSec = Math.max(1, (nowMs - prevPassenger.updatedAtMs) / 1000);
      const impliedKmh = (state.passenger.stepDisplacementMeters / dtSec) * 3.6;
      if (impliedKmh <= 140) {
        state.accumulatedDistanceMeters += state.passenger.stepDisplacementMeters;
      }
    }
  } else {
    state.driver = buildTrackSample(
      state.driver,
      params.lat,
      params.lng,
      params.speedKmh,
      nowMs
    );
    if (prevDriver && state.driver.stepDisplacementMeters >= 15 && state.driver.stepDisplacementMeters <= 1500) {
      const dtSec = Math.max(1, (nowMs - prevDriver.updatedAtMs) / 1000);
      const impliedKmh = (state.driver.stepDisplacementMeters / dtSec) * 3.6;
      if (impliedKmh <= 140) {
        state.accumulatedDistanceMeters += state.driver.stepDisplacementMeters;
      }
    }
  }

  evaluateMovementLock(state, nowMs);

  const snapshot = getRideGpsSnapshot(params.rideId, params.existingRow, nowMs);
  const isoNow = new Date(nowMs).toISOString();

  const dbColumns: Record<string, unknown> = {
    movement_state: snapshot.movementState,
    stationary_since: snapshot.stationarySince,
  };
  if (params.role === 'passenger') {
    dbColumns.passenger_lat = Number(params.lat.toFixed(6));
    dbColumns.passenger_lng = Number(params.lng.toFixed(6));
    dbColumns.passenger_speed_kmh = state.passenger?.effectiveSpeedKmh ?? 0;
    dbColumns.passenger_gps_at = isoNow;
  } else {
    dbColumns.driver_lat = Number(params.lat.toFixed(6));
    dbColumns.driver_lng = Number(params.lng.toFixed(6));
    dbColumns.driver_speed_kmh = state.driver?.effectiveSpeedKmh ?? 0;
    dbColumns.driver_gps_at = isoNow;
  }

  return { snapshot, dbColumns };
}

export function getRideGpsSnapshot(
  rideId: string,
  row?: ViajeGpsDbColumns,
  nowMs: number = Date.now()
): RideGpsSnapshot {
  const state = hydrateFromRowIfNeeded(rideId, row);

  // Re-evaluate freshness/stationary expiration on reads too
  if (state.movementState === 'EN_MOVIMIENTO_CONJUNTO' && state.stationarySinceMs) {
    const pFresh =
      state.passenger && nowMs - state.passenger.updatedAtMs <= GPS_FRESHNESS_MAX_MS;
    const dFresh =
      state.driver && nowMs - state.driver.updatedAtMs <= GPS_FRESHNESS_MAX_MS;
    if (!pFresh || !dFresh) {
      state.stationarySinceMs = null;
      state.stationaryAnchor = null;
    } else {
      const elapsedSec = Math.floor((nowMs - state.stationarySinceMs) / 1000);
      if (elapsedSec >= STATIONARY_UNLOCK_SECONDS) {
        state.movementState = 'DETENIDO_PERMITIDO';
      }
    }
  }

  const stationaryElapsedSeconds =
    state.stationarySinceMs !== null
      ? Math.max(0, Math.floor((nowMs - state.stationarySinceMs) / 1000))
      : 0;
  const stationaryRemainingSeconds =
    state.movementState === 'EN_MOVIMIENTO_CONJUNTO' && state.stationarySinceMs !== null
      ? Math.max(0, STATIONARY_UNLOCK_SECONDS - stationaryElapsedSeconds)
      : STATIONARY_UNLOCK_SECONDS;

  return {
    movementState: state.movementState,
    cancelBlockedByMovement: state.movementState === 'EN_MOVIMIENTO_CONJUNTO',
    pairDistanceMeters: state.pairDistanceMeters,
    passengerSpeedKmh: state.passenger?.effectiveSpeedKmh ?? null,
    driverSpeedKmh: state.driver?.effectiveSpeedKmh ?? null,
    passengerLastUpdateAt: state.passenger
      ? new Date(state.passenger.updatedAtMs).toISOString()
      : null,
    driverLastUpdateAt: state.driver ? new Date(state.driver.updatedAtMs).toISOString() : null,
    stationarySince:
      state.stationarySinceMs !== null ? new Date(state.stationarySinceMs).toISOString() : null,
    stationaryElapsedSeconds,
    stationaryRemainingSeconds,
    accumulatedDistanceMeters: Math.round(state.accumulatedDistanceMeters),
    driverLat: state.driver?.lat ?? null,
    driverLng: state.driver?.lng ?? null,
  };
}

export function getAccumulatedRideDistanceKm(rideId: string): number {
  const state = rideGpsMap.get(rideId);
  if (!state || !Number.isFinite(state.accumulatedDistanceMeters)) return 0;
  return Number((Math.max(0, state.accumulatedDistanceMeters) / 1000).toFixed(2));
}

export function getLatestRideParticipantCoords(
  rideId: string,
  row?: ViajeGpsDbColumns
): {
  driverLat: number | null;
  driverLng: number | null;
  passengerLat: number | null;
  passengerLng: number | null;
} {
  const state = rideGpsMap.get(rideId);
  const driverLat =
    state?.driver?.lat ?? (typeof row?.driver_lat === 'number' ? row.driver_lat : null);
  const driverLng =
    state?.driver?.lng ?? (typeof row?.driver_lng === 'number' ? row.driver_lng : null);
  const passengerLat =
    state?.passenger?.lat ?? (typeof row?.passenger_lat === 'number' ? row.passenger_lat : null);
  const passengerLng =
    state?.passenger?.lng ?? (typeof row?.passenger_lng === 'number' ? row.passenger_lng : null);
  return { driverLat, driverLng, passengerLat, passengerLng };
}

export function clearRideGpsState(rideId: string): void {
  rideGpsMap.delete(rideId);
}

export function clearAllRideGpsState(): void {
  rideGpsMap.clear();
}
