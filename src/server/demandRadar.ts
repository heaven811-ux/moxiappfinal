import crypto from 'node:crypto';
import type { DemandHeatmapZone, DemandRadarSummary } from '../types/motoya.ts';
import { haversineMeters } from './gpsAntiFraud.ts';

export const PRESENCE_INACTIVITY_TTL_MS = 3 * 60 * 1000; // 3 minutes
export const RADAR_MAX_DISTANCE_METERS = 3000; // 3 km
export const PRIVACY_APPROX_RADIUS_METERS = 150; // 150 m privacy circle

// ~150m lat/lng grid step (~0.00135 deg) so exact coordinates are obfuscated immediately
const GRID_STEP_DEG = 0.00135;

interface PassengerPresenceRecord {
  uid: string;
  city: string;
  approxLat: number;
  approxLng: number;
  buscandoMoto: boolean;
  lastHeartbeatMs: number;
}

const passengerPresenceMap = new Map<string, PassengerPresenceRecord>();

function snapToPrivacyGrid(val: number): number {
  const snapped = Math.round(val / GRID_STEP_DEG) * GRID_STEP_DEG;
  return Number(snapped.toFixed(4));
}

function deterministicZoneId(approxLat: number, approxLng: number): string {
  const hash = crypto
    .createHash('sha256')
    .update(`zone:${approxLat.toFixed(4)}:${approxLng.toFixed(4)}`)
    .digest('hex')
    .slice(0, 10);
  return `z_${hash}`;
}

export function formatWaitingZoneLabel(count: number): string {
  if (count === 1) {
    return '1 usuario esperando cerca de esta zona';
  }
  return `${count} usuarios esperando cerca de esta zona`;
}

export function setPassengerDemandPresence(params: {
  uid: string;
  city: string;
  buscandoMoto: boolean;
  lat?: number | null;
  lng?: number | null;
  nowMs?: number;
}): {
  buscandoMoto: boolean;
  approxLat: number | null;
  approxLng: number | null;
  updatedAtIso: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const updatedAtIso = new Date(nowMs).toISOString();

  if (!params.buscandoMoto) {
    passengerPresenceMap.delete(params.uid);
    return {
      buscandoMoto: false,
      approxLat: null,
      approxLng: null,
      updatedAtIso,
    };
  }

  if (
    typeof params.lat !== 'number' ||
    typeof params.lng !== 'number' ||
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng)
  ) {
    passengerPresenceMap.delete(params.uid);
    return {
      buscandoMoto: false,
      approxLat: null,
      approxLng: null,
      updatedAtIso,
    };
  }

  const approxLat = snapToPrivacyGrid(params.lat);
  const approxLng = snapToPrivacyGrid(params.lng);

  passengerPresenceMap.set(params.uid, {
    uid: params.uid,
    city: params.city.trim().toLowerCase(),
    approxLat,
    approxLng,
    buscandoMoto: true,
    lastHeartbeatMs: nowMs,
  });

  return {
    buscandoMoto: true,
    approxLat,
    approxLng,
    updatedAtIso,
  };
}

export function pruneExpiredPassengerPresence(nowMs: number = Date.now()): string[] {
  const expiredUids: string[] = [];
  for (const [uid, rec] of passengerPresenceMap.entries()) {
    if (!rec.buscandoMoto || nowMs - rec.lastHeartbeatMs > PRESENCE_INACTIVITY_TTL_MS) {
      passengerPresenceMap.delete(uid);
      expiredUids.push(uid);
    }
  }
  return expiredUids;
}

export function clearAllDemandPresence(): void {
  passengerPresenceMap.clear();
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function buildDriverDemandRadar(params: {
  driverUid: string;
  driverLat: number | null;
  driverLng: number | null;
  driverCity: string;
  activeRidePassengerUids: Set<string>;
  externalSupabaseRows?: Array<{
    uid: string;
    city: string;
    buscando_moto?: boolean;
    ubicacion_lat_aprox?: number | null;
    ubicacion_lng_aprox?: number | null;
    buscando_moto_actualizado_at?: string | null;
    updated_at?: string;
  }>;
  nowMs?: number;
}): DemandRadarSummary {
  const nowMs = params.nowMs ?? Date.now();
  pruneExpiredPassengerPresence(nowMs);

  // Merge fresh Supabase rows if any were persisted by other instances / before restart
  if (Array.isArray(params.externalSupabaseRows)) {
    for (const row of params.externalSupabaseRows) {
      if (!row.buscando_moto) continue;
      const tsStr = row.buscando_moto_actualizado_at || row.updated_at || '';
      const tsMs = tsStr ? Date.parse(tsStr) : NaN;
      if (!Number.isFinite(tsMs) || nowMs - tsMs > PRESENCE_INACTIVITY_TTL_MS) continue;
      if (
        typeof row.ubicacion_lat_aprox !== 'number' ||
        typeof row.ubicacion_lng_aprox !== 'number'
      ) {
        continue;
      }
      if (!passengerPresenceMap.has(row.uid)) {
        passengerPresenceMap.set(row.uid, {
          uid: row.uid,
          city: (row.city || '').trim().toLowerCase(),
          approxLat: snapToPrivacyGrid(row.ubicacion_lat_aprox),
          approxLng: snapToPrivacyGrid(row.ubicacion_lng_aprox),
          buscandoMoto: true,
          lastHeartbeatMs: tsMs,
        });
      }
    }
  }

  const hasDriverCoords =
    typeof params.driverLat === 'number' &&
    typeof params.driverLng === 'number' &&
    Number.isFinite(params.driverLat) &&
    Number.isFinite(params.driverLng);

  const normalizedCity = params.driverCity.trim().toLowerCase();

  // Filter active searching passengers (excluding self and passengers already in an active ride)
  const candidates: PassengerPresenceRecord[] = [];
  for (const rec of passengerPresenceMap.values()) {
    if (!rec.buscandoMoto) continue;
    if (rec.uid === params.driverUid) continue;
    if (params.activeRidePassengerUids.has(rec.uid)) continue;

    if (hasDriverCoords) {
      const dist = haversineMeters(
        params.driverLat!,
        params.driverLng!,
        rec.approxLat,
        rec.approxLng
      );
      if (dist > RADAR_MAX_DISTANCE_METERS) continue;
    } else if (normalizedCity && rec.city && rec.city !== normalizedCity) {
      continue;
    }

    candidates.push(rec);
  }

  // Cluster candidates into anonymous 150m privacy zones
  const clusters: Array<{
    sumLat: number;
    sumLng: number;
    centerLat: number;
    centerLng: number;
    count: number;
  }> = [];

  for (const cand of candidates) {
    let matchedCluster = clusters.find(
      (c) => haversineMeters(c.centerLat, c.centerLng, cand.approxLat, cand.approxLng) <= PRIVACY_APPROX_RADIUS_METERS
    );
    if (!matchedCluster) {
      clusters.push({
        sumLat: cand.approxLat,
        sumLng: cand.approxLng,
        centerLat: cand.approxLat,
        centerLng: cand.approxLng,
        count: 1,
      });
    } else {
      matchedCluster.count += 1;
      matchedCluster.sumLat += cand.approxLat;
      matchedCluster.sumLng += cand.approxLng;
      matchedCluster.centerLat = matchedCluster.sumLat / matchedCluster.count;
      matchedCluster.centerLng = matchedCluster.sumLng / matchedCluster.count;
    }
  }

  const zones: DemandHeatmapZone[] = clusters.map((cluster, index) => {
    const approxLat = snapToPrivacyGrid(cluster.centerLat);
    const approxLng = snapToPrivacyGrid(cluster.centerLng);
    let distanceMeters: number | null = null;
    let offsetAngleDeg = (index * 72 + 35) % 360;
    let relativeRadiusRatio = 0.45 + ((index % 3) * 0.16);

    if (hasDriverCoords) {
      const rawDist = haversineMeters(
        params.driverLat!,
        params.driverLng!,
        approxLat,
        approxLng
      );
      // Round to nearest 50m for strict privacy margin
      distanceMeters = Math.max(150, Math.round(rawDist / 50) * 50);
      offsetAngleDeg = Math.round(
        computeBearingDeg(params.driverLat!, params.driverLng!, approxLat, approxLng)
      );
      relativeRadiusRatio = Number(
        Math.max(0.18, Math.min(0.88, rawDist / RADAR_MAX_DISTANCE_METERS)).toFixed(2)
      );
    }

    return {
      zoneId: deterministicZoneId(approxLat, approxLng),
      approxLat,
      approxLng,
      radiusMeters: PRIVACY_APPROX_RADIUS_METERS,
      waitingCount: cluster.count,
      distanceMeters,
      label: formatWaitingZoneLabel(cluster.count),
      offsetAngleDeg,
      relativeRadiusRatio,
    };
  });

  // Sort highest demand / nearest first
  zones.sort((a, b) => {
    if (b.waitingCount !== a.waitingCount) return b.waitingCount - a.waitingCount;
    const da = a.distanceMeters ?? Number.MAX_SAFE_INTEGER;
    const db = b.distanceMeters ?? Number.MAX_SAFE_INTEGER;
    return da - db;
  });

  const totalWaitingNearby = zones.reduce((acc, z) => acc + z.waitingCount, 0);

  return {
    totalWaitingNearby,
    radiusKm: RADAR_MAX_DISTANCE_METERS / 1000,
    privacyRadiusMeters: PRIVACY_APPROX_RADIUS_METERS,
    zones,
  };
}
