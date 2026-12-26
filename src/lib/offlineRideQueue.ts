import {
  calculateCommission,
  roundToNearestHundred,
  type RideSession,
} from '../types/motoya';

// Deliberately avoid matching clearActiveRideLocalStorage() regex:
// /(active_?ride|viaje_?activo|moxi_?ride|motoya_?ride|taximeter|taximetro|current_?ride)/i
const OFFLINE_QUEUE_STORAGE_KEY = 'moxi_offline_finish_queue_v1';

export interface OfflineRideRatingData {
  rating: number;
  tags: string[];
  comment: string;
  reviewerRole: 'passenger' | 'driver';
  submittedAtIso: string;
  synced: boolean;
}

export interface OfflineRideSnapshot {
  rideId: string;
  plate: string;
  driverUid: string;
  driverName: string;
  driverPhoto?: string;
  driverBadgeCode: string;
  driverRatingAvg?: number;
  driverTotalRides?: number;
  passengerUid: string;
  passengerName: string;
  passengerPhoto?: string;
  passengerRatingAvg?: number;
  passengerTotalRides?: number;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  vehicleType?: RideSession['vehicleType'];
  rideMode?: RideSession['rideMode'];
  baseFare: number;
  ratePerMinute: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  nightSurchargeApplied?: number;
  routeDistanceKm?: number | null;
  routeDurationMinutes?: number | null;
  startedAtMs: number;
  endedAtMs: number;
  durationSeconds: number;
  totalFare: number;
  platformCommission: number;
  endedBy: 'passenger' | 'driver';
  endLat: number | null;
  endLng: number | null;
}

export interface OfflineRideClosureRecord {
  rideId: string;
  role: 'passenger' | 'driver';
  actorUid: string;
  endedAtIso: string;
  endedAtMs: number;
  durationSeconds: number;
  totalFare: number;
  overtimeCharge: number;
  overtimeStartedAtMs: number | null;
  endLat: number | null;
  endLng: number | null;
  finishSynced: boolean;
  rating?: OfflineRideRatingData;
  rideSnapshot: OfflineRideSnapshot;
  attempts: number;
  lastError?: string | null;
  createdAtMs: number;
}

export interface RideFinishMeta {
  endedAtIso?: string;
  endedAtMs?: number;
  overtimeStartedAtMs?: number | null;
  overtimeCharge?: number;
  distanceKm?: number | null;
}

type QueueListener = (records: OfflineRideClosureRecord[]) => void;

const listeners = new Set<QueueListener>();
let activeFlushPromise: Promise<{ syncedFinishes: number; syncedRatings: number; remaining: number }> | null = null;

function makeTimestampLike(ms: number): RideSession['startedAt'] {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : Date.now();
  return {
    toMillis: () => safeMs,
    toDate: () => new Date(safeMs),
  } as RideSession['startedAt'];
}

export function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isNetworkOrOfflineError(err: unknown): boolean {
  if (isDeviceOffline()) return true;
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof TypeError) return true;
  const typed = err as { status?: number; statusCode?: number; name?: string; message?: string; isOffline?: boolean };
  if (typed.isOffline) return true;
  const status = typed.status ?? typed.statusCode;
  if (status === 408 || status === 502 || status === 503 || status === 504) return true;
  // Never treat explicit client/validation errors as offline errors
  if (typeof status === 'number' && status >= 400 && status < 500) return false;
  const msg = String(typed.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('sin conexión') ||
    msg.includes('sin conexion') ||
    msg.includes('offline') ||
    msg.includes('tiempo de espera agotado') ||
    msg.includes('la red tardó demasiado') ||
    msg.includes('no se pudo conectar') ||
    msg.includes('fetch')
  );
}

function emitListeners(records: OfflineRideClosureRecord[]): void {
  for (const listener of listeners) {
    try {
      listener(records);
    } catch {
      // Ignore listener exceptions
    }
  }
}

export function readOfflineQueue(): OfflineRideClosureRecord[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineRideClosureRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.rideId === 'string' &&
        (item.role === 'passenger' || item.role === 'driver') &&
        typeof item.endedAtIso === 'string'
    );
  } catch {
    return [];
  }
}

function writeOfflineQueue(records: OfflineRideClosureRecord[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (records.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(records));
    }
  } catch {
    // Ignore quota / privacy mode storage errors
  }
  emitListeners(records);
}

export function discardOfflineRecord(rideId: string, role?: 'passenger' | 'driver'): void {
  const all = readOfflineQueue();
  const filtered = all.filter(
    (rec) => !(rec.rideId === rideId && (!role || rec.role === role))
  );
  writeOfflineQueue(filtered);
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  listener(readOfflineQueue());
  return () => {
    listeners.delete(listener);
  };
}

export function getOfflineQueueForUser(uid: string): OfflineRideClosureRecord[] {
  if (!uid) return [];
  return readOfflineQueue().filter(
    (rec) =>
      rec.actorUid === uid ||
      rec.rideSnapshot?.driverUid === uid ||
      rec.rideSnapshot?.passengerUid === uid
  );
}

export function getPendingOfflineRecord(
  rideId: string,
  role?: 'passenger' | 'driver'
): OfflineRideClosureRecord | null {
  const all = readOfflineQueue();
  return (
    all.find((rec) => rec.rideId === rideId && (!role || rec.role === role)) ?? null
  );
}

export function hasPendingOfflineFinish(rideId: string): boolean {
  return readOfflineQueue().some((rec) => rec.rideId === rideId && !rec.finishSynced);
}

export function hasPendingOfflineRating(rideId: string, role?: 'passenger' | 'driver'): boolean {
  return readOfflineQueue().some(
    (rec) =>
      rec.rideId === rideId &&
      (!role || rec.role === role) &&
      Boolean(rec.rating && !rec.rating.synced)
  );
}

export function buildSnapshotFromRide(
  ride: RideSession,
  params: {
    durationSeconds: number;
    totalFare: number;
    endedBy: 'passenger' | 'driver';
    endedAtMs: number;
    endLat: number | null;
    endLng: number | null;
  }
): OfflineRideSnapshot {
  const safeFare = roundToNearestHundred(Math.max(0, Math.round(params.totalFare)));
  return {
    rideId: ride.rideId,
    plate: ride.plate,
    driverUid: ride.driverUid,
    driverName: ride.driverName,
    driverPhoto: ride.driverPhoto,
    driverBadgeCode: ride.driverBadgeCode,
    driverRatingAvg: ride.driverRatingAvg,
    driverTotalRides: ride.driverTotalRides,
    passengerUid: ride.passengerUid,
    passengerName: ride.passengerName,
    passengerPhoto: ride.passengerPhoto,
    passengerRatingAvg: ride.passengerRatingAvg,
    passengerTotalRides: ride.passengerTotalRides,
    motoBrand: ride.motoBrand,
    motoModel: ride.motoModel,
    motoColor: ride.motoColor,
    vehicleType: ride.vehicleType,
    rideMode: ride.rideMode,
    baseFare: ride.baseFare,
    ratePerMinute: ride.ratePerMinute,
    ratePerKm: ride.ratePerKm,
    minimumFare: ride.minimumFare,
    nightSurcharge: ride.nightSurcharge,
    nightSurchargeApplied: ride.nightSurchargeApplied,
    routeDistanceKm: ride.routeDistanceKm ?? null,
    routeDurationMinutes: ride.routeDurationMinutes ?? null,
    startedAtMs: ride.startedAt?.toMillis?.() ?? params.endedAtMs - params.durationSeconds * 1000,
    endedAtMs: params.endedAtMs,
    durationSeconds: Math.max(0, Math.round(params.durationSeconds)),
    totalFare: safeFare,
    platformCommission: calculateCommission(safeFare),
    endedBy: params.endedBy,
    endLat: params.endLat,
    endLng: params.endLng,
  };
}

export function buildOptimisticCompletedRide(record: OfflineRideClosureRecord): RideSession {
  const snap = record.rideSnapshot;
  return {
    rideId: snap.rideId,
    plate: snap.plate,
    driverUid: snap.driverUid,
    driverName: snap.driverName,
    driverPhoto: snap.driverPhoto || '',
    driverBadgeCode: snap.driverBadgeCode,
    driverRatingAvg: snap.driverRatingAvg,
    driverTotalRides: snap.driverTotalRides,
    passengerUid: snap.passengerUid,
    passengerName: snap.passengerName,
    passengerPhoto: snap.passengerPhoto || '',
    passengerPhone: '',
    passengerCity: '',
    pickupNote: '',
    driverNote: '',
    passengerRatingAvg: snap.passengerRatingAvg,
    passengerTotalRides: snap.passengerTotalRides,
    motoBrand: snap.motoBrand,
    motoModel: snap.motoModel,
    motoColor: snap.motoColor,
    vehicleType: snap.vehicleType,
    rideMode: snap.rideMode,
    baseFare: snap.baseFare,
    ratePerMinute: snap.ratePerMinute,
    ratePerKm: snap.ratePerKm,
    minimumFare: snap.minimumFare,
    nightSurcharge: snap.nightSurcharge,
    nightSurchargeApplied: snap.nightSurchargeApplied,
    routeDistanceKm: snap.routeDistanceKm,
    routeDurationMinutes: snap.routeDurationMinutes,
    durationSeconds: record.durationSeconds,
    totalFare: record.totalFare,
    platformCommission: calculateCommission(record.totalFare),
    status: 'completed',
    endedBy: record.role,
    startedAt: makeTimestampLike(snap.startedAtMs),
    endedAt: makeTimestampLike(record.endedAtMs),
    updatedAt: makeTimestampLike(record.endedAtMs),
    horaInicio: new Date(snap.startedAtMs).toISOString(),
    horaFin: record.endedAtIso,
    gpsFinLat: record.endLat,
    gpsFinLng: record.endLng,
    overtimeStartedAtMs: record.overtimeStartedAtMs,
    driverAcknowledged: true,
    signalColor: 'amarillo',
    passengerRated: record.role === 'passenger' ? Boolean(record.rating) : false,
    driverRated: record.role === 'driver' ? Boolean(record.rating) : false,
  };
}

export function enqueueOfflineFinish(params: {
  ride: RideSession;
  role: 'passenger' | 'driver';
  actorUid: string;
  durationSeconds: number;
  totalFare: number;
  endLat: number | null;
  endLng: number | null;
  endedAtIso?: string;
  endedAtMs?: number;
  overtimeStartedAtMs?: number | null;
  overtimeCharge?: number;
  errorMessage?: string | null;
}): OfflineRideClosureRecord {
  const endedAtMs =
    typeof params.endedAtMs === 'number' && Number.isFinite(params.endedAtMs) && params.endedAtMs > 0
      ? Math.floor(params.endedAtMs)
      : params.endedAtIso && !Number.isNaN(Date.parse(params.endedAtIso))
      ? Date.parse(params.endedAtIso)
      : Date.now();
  const endedAtIso = params.endedAtIso || new Date(endedAtMs).toISOString();
  const safeFare = roundToNearestHundred(Math.max(0, Math.round(params.totalFare)));
  const safeDuration = Math.max(0, Math.round(params.durationSeconds));

  const current = readOfflineQueue();
  const existingIdx = current.findIndex(
    (item) => item.rideId === params.ride.rideId && item.role === params.role
  );

  const record: OfflineRideClosureRecord = {
    rideId: params.ride.rideId,
    role: params.role,
    actorUid: params.actorUid,
    endedAtIso,
    endedAtMs,
    durationSeconds: safeDuration,
    totalFare: safeFare,
    overtimeCharge: Math.max(0, Math.round(params.overtimeCharge ?? 0)),
    overtimeStartedAtMs:
      typeof params.overtimeStartedAtMs === 'number' && params.overtimeStartedAtMs > 0
        ? Math.floor(params.overtimeStartedAtMs)
        : params.ride.overtimeStartedAtMs ?? null,
    endLat:
      typeof params.endLat === 'number' && Number.isFinite(params.endLat) ? params.endLat : null,
    endLng:
      typeof params.endLng === 'number' && Number.isFinite(params.endLng) ? params.endLng : null,
    finishSynced: existingIdx >= 0 ? current[existingIdx].finishSynced : false,
    rating: existingIdx >= 0 ? current[existingIdx].rating : undefined,
    rideSnapshot: buildSnapshotFromRide(params.ride, {
      durationSeconds: safeDuration,
      totalFare: safeFare,
      endedBy: params.role,
      endedAtMs,
      endLat:
        typeof params.endLat === 'number' && Number.isFinite(params.endLat) ? params.endLat : null,
      endLng:
        typeof params.endLng === 'number' && Number.isFinite(params.endLng) ? params.endLng : null,
    }),
    attempts: existingIdx >= 0 ? current[existingIdx].attempts : 0,
    lastError: params.errorMessage ?? null,
    createdAtMs: existingIdx >= 0 ? current[existingIdx].createdAtMs : Date.now(),
  };

  if (existingIdx >= 0) {
    current[existingIdx] = record;
  } else {
    current.push(record);
  }
  writeOfflineQueue(current);
  return record;
}

export function attachOfflineRating(params: {
  ride: RideSession;
  role: 'passenger' | 'driver';
  actorUid: string;
  rating: number;
  tags: string[];
  comment: string;
  finishAlreadySynced?: boolean;
}): OfflineRideClosureRecord {
  const current = readOfflineQueue();
  const existingIdx = current.findIndex(
    (item) => item.rideId === params.ride.rideId && item.role === params.role
  );
  const ratingPayload: OfflineRideRatingData = {
    rating: Math.max(1, Math.min(5, Math.round(params.rating))),
    tags: Array.isArray(params.tags) ? params.tags : [],
    comment: params.comment.trim(),
    reviewerRole: params.role,
    submittedAtIso: new Date().toISOString(),
    synced: false,
  };

  if (existingIdx >= 0) {
    const updated: OfflineRideClosureRecord = {
      ...current[existingIdx],
      finishSynced: current[existingIdx].finishSynced || Boolean(params.finishAlreadySynced),
      rating: ratingPayload,
    };
    current[existingIdx] = updated;
    writeOfflineQueue(current);
    return updated;
  }

  const endedAtMs = params.ride.endedAt?.toMillis?.() ?? Date.now();
  const newRecord: OfflineRideClosureRecord = {
    rideId: params.ride.rideId,
    role: params.role,
    actorUid: params.actorUid,
    endedAtIso: params.ride.horaFin || new Date(endedAtMs).toISOString(),
    endedAtMs,
    durationSeconds: Math.max(0, Math.round(params.ride.durationSeconds || 0)),
    totalFare: Math.max(0, Math.round(params.ride.totalFare || 0)),
    overtimeCharge: 0,
    overtimeStartedAtMs: params.ride.overtimeStartedAtMs ?? null,
    endLat: typeof params.ride.gpsFinLat === 'number' ? params.ride.gpsFinLat : null,
    endLng: typeof params.ride.gpsFinLng === 'number' ? params.ride.gpsFinLng : null,
    finishSynced:
      params.finishAlreadySynced ??
      (params.ride.status === 'completed' || (params.ride.status as string) === 'FINALIZADO'),
    rating: ratingPayload,
    rideSnapshot: buildSnapshotFromRide(params.ride, {
      durationSeconds: params.ride.durationSeconds || 0,
      totalFare: params.ride.totalFare || 0,
      endedBy: params.role,
      endedAtMs,
      endLat: typeof params.ride.gpsFinLat === 'number' ? params.ride.gpsFinLat : null,
      endLng: typeof params.ride.gpsFinLng === 'number' ? params.ride.gpsFinLng : null,
    }),
    attempts: 0,
    lastError: null,
    createdAtMs: Date.now(),
  };

  current.push(newRecord);
  writeOfflineQueue(current);
  return newRecord;
}

export async function flushOfflineRideQueue(
  actorUid: string,
  executors: {
    sendFinish: (record: OfflineRideClosureRecord) => Promise<void>;
    sendRating: (record: OfflineRideClosureRecord) => Promise<void>;
  }
): Promise<{ syncedFinishes: number; syncedRatings: number; remaining: number }> {
  if (!actorUid || isDeviceOffline()) {
    return {
      syncedFinishes: 0,
      syncedRatings: 0,
      remaining: actorUid ? getOfflineQueueForUser(actorUid).length : 0,
    };
  }
  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  activeFlushPromise = (async () => {
    let syncedFinishes = 0;
    let syncedRatings = 0;
    const queue = readOfflineQueue();
    if (queue.length === 0) {
      return { syncedFinishes: 0, syncedRatings: 0, remaining: 0 };
    }

    const updatedQueue: OfflineRideClosureRecord[] = [];
    let stopNetworkAttempts = false;

    for (const original of queue) {
      const belongsToActor =
        original.actorUid === actorUid ||
        original.rideSnapshot?.driverUid === actorUid ||
        original.rideSnapshot?.passengerUid === actorUid;

      if (!belongsToActor || stopNetworkAttempts) {
        updatedQueue.push(original);
        continue;
      }

      let record: OfflineRideClosureRecord = { ...original };

      // Step 1: Sync finish closure
      if (!record.finishSynced) {
        try {
          await executors.sendFinish(record);
          record.finishSynced = true;
          record.lastError = null;
          syncedFinishes += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = (err as { status?: number; statusCode?: number })?.status ??
            (err as { status?: number; statusCode?: number })?.statusCode;
          // If the server explicitly says ride is already finished/missing/ineligible (404/409/400 "finalizado")
          if (status === 404 || /finalizado|ya finaliz|no encontrado/i.test(msg)) {
            record.finishSynced = true;
            record.lastError = null;
          } else if (isNetworkOrOfflineError(err)) {
            record.attempts += 1;
            record.lastError = msg;
            stopNetworkAttempts = true;
            updatedQueue.push(record);
            continue;
          } else {
            record.attempts += 1;
            record.lastError = msg;
            // For non-network 400 validation errors (e.g., < 5 min), keep record if attempts < 3
            if (record.attempts < 3) {
              updatedQueue.push(record);
            }
            continue;
          }
        }
      }

      // Step 2: Sync rating once finish is confirmed synced
      if (record.finishSynced && record.rating && !record.rating.synced) {
        try {
          await executors.sendRating(record);
          record.rating = { ...record.rating, synced: true };
          record.lastError = null;
          syncedRatings += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = (err as { status?: number; statusCode?: number })?.status ??
            (err as { status?: number; statusCode?: number })?.statusCode;
          if (status === 409 || /ya calificaste|already rated|ya fue calificad/i.test(msg)) {
            record.rating = { ...record.rating, synced: true };
            record.lastError = null;
          } else if (isNetworkOrOfflineError(err)) {
            record.attempts += 1;
            record.lastError = msg;
            stopNetworkAttempts = true;
            updatedQueue.push(record);
            continue;
          } else {
            record.attempts += 1;
            record.lastError = msg;
            if (record.attempts < 3) {
              updatedQueue.push(record);
            }
            continue;
          }
        }
      }

      const isFullyDone = record.finishSynced && (!record.rating || record.rating.synced);
      if (!isFullyDone) {
        updatedQueue.push(record);
      }
    }

    writeOfflineQueue(updatedQueue);
    const remaining = updatedQueue.filter(
      (rec) =>
        rec.actorUid === actorUid ||
        rec.rideSnapshot?.driverUid === actorUid ||
        rec.rideSnapshot?.passengerUid === actorUid
    ).length;

    return { syncedFinishes, syncedRatings, remaining };
  })().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}
