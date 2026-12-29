import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getActiveAuthHeaders, getActiveAuthToken } from './authSession';
import {
  type AccountStatus,
  type AppTimestamp,
  type CommissionPayment,
  DEFAULT_OFFICIAL_TARIFF,
  type DemandRadarSummary,
  type DriverAccountStatus,
  type DriverServiceStatus,
  type EndedBy,
  type KycDocType,
  type KycStorageFileEntry,
  type MotorcyclePlate,
  normalizePlate,
  type OfficialTariffConfig,
  type PassengerAccountStatus,
  resolveDriverStatus,
  resolvePassengerStatus,
  resolveVehicleType,
  type RideGpsSnapshot,
  type RideOriginMode,
  type RideSession,
  type RideStatus,
  type SupportTicket,
  type UserProfile,
  type UserReputationSummary,
  type UserRole,
  type VehicleType,
} from '../types/motoya';

interface UsuarioDto {
  uid: string;
  email: string;
  full_name: string;
  phone: string;
  phone_verified: boolean;
  document_number: string;
  city: string;
  role: UserRole;
  active_plate: string;
  soat_vencimiento?: string | null;
  tecno_vencimiento?: string | null;
  licencia_vencimiento?: string | null;
  photo_url: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  account_status: AccountStatus;
  estado_verificacion?: AccountStatus | string | null;
  es_conductor?: boolean | null;
  verificado_admin?: boolean | null;
  estado_documentos?: string | null;
  estado_pasajero?: PassengerAccountStatus;
  estado_conductor?: DriverAccountStatus;
  permiso_provisional_hasta?: string | null;
  actualizado_para_revision?: boolean;
  rejection_reason: string;
  documentos_subidos?: KycDocType[];
  documentos_pendientes?: KycDocType[];
  documentos_en_revision?: KycDocType[];
  acepto_terminos?: boolean;
  fecha_aceptacion_terminos?: string | null;
  rating_avg?: number;
  calificacion_promedio?: number;
  total_calificaciones?: number;
  total_viajes_completados?: number;
  is_blocked?: boolean;
  bloqueado?: boolean;
  created_at: string;
  updated_at: string;
}

interface VehiculoDto {
  plate: string;
  placa?: string;
  driver_uid: string;
  usuario_id?: string;
  driver_name: string;
  driver_photo: string;
  driver_badge_code: string;
  moto_brand: string;
  marca?: string;
  moto_model: string;
  modelo?: string;
  moto_color: string;
  color?: string;
  vehicle_type?: VehicleType;
  tipo_vehiculo?: VehicleType;
  city: string;
  base_fare: number;
  rate_per_minute: number;
  rate_per_km?: number;
  minimum_fare?: number;
  night_surcharge?: number;
  is_available: boolean;
  driver_status?: DriverServiceStatus;
  service_status?: DriverServiceStatus;
  current_lat?: number | null;
  current_lng?: number | null;
  distance_meters?: number | null;
  gps_updated_at?: string | null;
  rating_avg: number;
  total_rides: number;
  unsettled_gross: number;
  unsettled_commission: number;
  total_paid_commission: number;
  prepaid_credit: number;
  is_blocked: boolean;
  verification_status: AccountStatus;
  permiso_provisional_hasta?: string | null;
  last_ride_id: string;
  last_payment_id: string;
  documentos_subidos?: KycDocType[];
  documentos_pendientes?: KycDocType[];
  licencia_conduccion_url?: string | null;
  licencia_vencimiento?: string | null;
  soat_vencimiento?: string | null;
  tecnomecanica_vencimiento?: string | null;
  tecno_vencimiento?: string | null;
  foto_vehiculo_path?: string;
  created_at: string;
  updated_at: string;
}

export interface ViajeDto {
  ride_id: string;
  plate: string;
  passenger_uid: string;
  driver_uid: string;
  passenger_name: string;
  passenger_phone: string;
  passenger_photo: string;
  passenger_city: string;
  pickup_note: string;
  ride_mode?: RideOriginMode;
  origin_label?: string;
  destination_label?: string;
  estimated_fare?: number;
  estimated_fare_min?: number | null;
  estimated_fare_max?: number | null;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  destination_lat?: number | null;
  destination_lng?: number | null;
  route_distance_km?: number | null;
  route_duration_minutes?: number | null;
  driver_approach_moved?: boolean;
  driver_name: string;
  driver_photo: string;
  driver_badge_code: string;
  moto_brand: string;
  moto_model: string;
  moto_color: string;
  vehicle_type?: VehicleType;
  base_fare: number;
  rate_per_minute: number;
  rate_per_km?: number;
  minimum_fare?: number;
  night_surcharge?: number;
  night_surcharge_applied?: number;
  status: RideStatus | string;
  driver_acknowledged: boolean;
  pickup_pin?: string;
  signal_color?: string;
  driver_note: string;
  overtime_started_at_ms?: number | null;
  duration_seconds: number;
  total_fare: number;
  platform_commission: number;
  ended_by: EndedBy;
  rating: number | null;
  review_comment: string;
  started_at: string;
  ended_at: string | null;
  updated_at: string;
  gps_lock?: RideGpsSnapshot;
  passenger_rating_avg?: number;
  passenger_total_rides?: number;
  driver_rating_avg?: number;
  driver_total_rides?: number;
  passenger_rated?: boolean;
  driver_rated?: boolean;
  calificado_por_pasajero?: boolean | null;
  calificado_por_conductor?: boolean | null;
  gps_inicio_lat?: number | null;
  gps_inicio_lng?: number | null;
  gps_fin_lat?: number | null;
  gps_fin_lng?: number | null;
}

interface PagoWompiDto {
  id: number;
  referencia_unica: string;
  wompi_transaction_id: string;
  usuario_id: string;
  placa: string;
  tipo_pago: 'prepayment' | 'settlement';
  monto_en_centavos: number;
  gross_settled: number;
  commission_paid: number;
  credit_applied: number;
  celular_nequi: string;
  estado: 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR';
  fecha_creacion: string;
  fecha_aprobacion: string | null;
}

function toAppTimestamp(iso?: string | null): AppTimestamp {
  const safeIso = iso && !Number.isNaN(Date.parse(iso)) ? iso : new Date(0).toISOString();
  const ms = Date.parse(safeIso);
  return {
    toDate: () => new Date(ms),
    toMillis: () => ms,
  };
}

function mapUsuarioDto(dto: UsuarioDto): UserProfile {
  const passengerStatus = resolvePassengerStatus({
    passengerStatus: dto.estado_pasajero,
    accountStatus: dto.account_status,
    role: dto.role,
  });
  const driverStatus = resolveDriverStatus({
    driverStatus: dto.estado_conductor,
    accountStatus: dto.account_status,
    role: dto.role,
  });
  return {
    uid: dto.uid,
    fullName: dto.full_name,
    email: dto.email,
    phone: dto.phone,
    documentNumber: dto.document_number,
    city: dto.city,
    role: dto.role,
    activePlate: dto.active_plate,
    soatVencimiento: dto.soat_vencimiento ?? null,
    tecnoVencimiento: dto.tecno_vencimiento ?? null,
    licenciaVencimiento: dto.licencia_vencimiento ?? null,
    photoUrl: dto.photo_url,
    emergencyContactName: dto.emergency_contact_name,
    emergencyContactPhone: dto.emergency_contact_phone,
    phoneVerified: Boolean(dto.phone_verified),
    accountStatus: dto.account_status,
    estadoVerificacion: dto.estado_verificacion || dto.account_status,
    esConductor:
      typeof dto.es_conductor === 'boolean'
        ? dto.es_conductor
        : dto.role === 'driver' ||
          dto.role === 'both' ||
          Boolean((dto.active_plate || '').trim()) ||
          driverStatus === 'APROBADO',
    verificadoAdmin:
      dto.verificado_admin === true
        ? true
        : dto.verificado_admin === false
        ? false
        : null,
    estadoDocumentos: dto.estado_documentos ?? null,
    passengerStatus,
    driverStatus,
    permisoProvisionalHasta: dto.permiso_provisional_hasta ?? null,
    actualizadoParaRevision: Boolean(dto.actualizado_para_revision),
    rejectionReason: dto.rejection_reason || '',
    submittedDocs: Array.isArray(dto.documentos_subidos) ? dto.documentos_subidos : undefined,
    missingDocs: Array.isArray(dto.documentos_pendientes) ? dto.documentos_pendientes : undefined,
    pendingReviewDocs: Array.isArray(dto.documentos_en_revision)
      ? dto.documentos_en_revision
      : undefined,
    aceptoTerminos: Boolean(dto.acepto_terminos),
    fechaAceptacionTerminos: dto.fecha_aceptacion_terminos || null,
    ratingAvg:
      typeof dto.calificacion_promedio === 'number'
        ? Number(dto.calificacion_promedio)
        : typeof dto.rating_avg === 'number'
        ? Number(dto.rating_avg)
        : 5,
    totalReviews: Number(dto.total_calificaciones ?? 0),
    totalCompletedRides: Number(dto.total_viajes_completados ?? 0),
    isBlocked: Boolean(dto.is_blocked || dto.bloqueado),
    bloqueado: Boolean(dto.bloqueado || dto.is_blocked),
    createdAt: toAppTimestamp(dto.created_at),
    updatedAt: toAppTimestamp(dto.updated_at),
  };
}

function mapVehiculoDto(dto: VehiculoDto): MotorcyclePlate {
  const resolvedPlate = dto.plate || dto.placa || '';
  const resolvedBrand = dto.moto_brand || dto.marca || '';
  const resolvedModel = dto.moto_model || dto.modelo || '';
  const resolvedColor = dto.moto_color || dto.color || '';
  return {
    plate: resolvedPlate,
    driverUid: dto.driver_uid || dto.usuario_id || '',
    driverName: dto.driver_name,
    driverPhoto: dto.driver_photo,
    driverBadgeCode: dto.driver_badge_code,
    motoBrand: resolvedBrand,
    motoModel: resolvedModel,
    motoColor: resolvedColor,
    vehicleType: resolveVehicleType({
      vehicleType: dto.vehicle_type || dto.tipo_vehiculo,
      motoBrand: resolvedBrand,
      motoModel: resolvedModel,
      motoColor: resolvedColor,
      plate: resolvedPlate,
    }),
    city: dto.city,
    baseFare: Number(dto.base_fare),
    ratePerMinute: Number(dto.rate_per_minute),
    ratePerKm: typeof dto.rate_per_km === 'number' ? Number(dto.rate_per_km) : undefined,
    minimumFare: typeof dto.minimum_fare === 'number' ? Number(dto.minimum_fare) : undefined,
    nightSurcharge: typeof dto.night_surcharge === 'number' ? Number(dto.night_surcharge) : undefined,
    isAvailable: Boolean(dto.is_available),
    serviceStatus:
      dto.service_status ||
      dto.driver_status ||
      (dto.is_available ? 'DISPONIBLE' : 'DESCONECTADO'),
    currentLat: typeof dto.current_lat === 'number' ? dto.current_lat : null,
    currentLng: typeof dto.current_lng === 'number' ? dto.current_lng : null,
    distanceMeters: typeof dto.distance_meters === 'number' ? dto.distance_meters : null,
    gpsUpdatedAt: dto.gps_updated_at || null,
    ratingAvg: Number(dto.rating_avg ?? 5),
    totalRides: Number(dto.total_rides ?? 0),
    unsettledGross: Number(dto.unsettled_gross ?? 0),
    unsettledCommission: Number(dto.unsettled_commission ?? 0),
    totalPaidCommission: Number(dto.total_paid_commission ?? 0),
    prepaidCredit: Number(dto.prepaid_credit ?? 0),
    isBlocked: Boolean(dto.is_blocked),
    verificationStatus: dto.verification_status,
    permisoProvisionalHasta: dto.permiso_provisional_hasta ?? null,
    lastRideId: dto.last_ride_id || '',
    lastPaymentId: dto.last_payment_id || '',
    submittedDocs: Array.isArray(dto.documentos_subidos) ? dto.documentos_subidos : undefined,
    missingDocs: Array.isArray(dto.documentos_pendientes) ? dto.documentos_pendientes : undefined,
    licenciaConduccionUrl: dto.licencia_conduccion_url ?? null,
    licenciaVencimiento: dto.licencia_vencimiento ?? null,
    soatVencimiento: dto.soat_vencimiento ?? null,
    tecnomecanicaVencimiento: dto.tecno_vencimiento ?? dto.tecnomecanica_vencimiento ?? null,
    fotoVehiculoPath: dto.foto_vehiculo_path || undefined,
    createdAt: toAppTimestamp(dto.created_at),
    updatedAt: toAppTimestamp(dto.updated_at),
  };
}

function normalizeRideDtoStatus(raw: unknown): RideStatus {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'COMPLETED' || upper === 'FINALIZADO') return 'completed';
  if (upper === 'CANCELLED' || upper === 'CANCELADO') return 'cancelled';
  return 'active';
}

export function mapViajeDto(dto: ViajeDto): RideSession {
  return {
    rideId: dto.ride_id,
    plate: dto.plate,
    passengerUid: dto.passenger_uid,
    driverUid: dto.driver_uid,
    passengerName: dto.passenger_name,
    passengerPhone: dto.passenger_phone,
    passengerPhoto: dto.passenger_photo,
    passengerCity: dto.passenger_city,
    pickupNote: dto.pickup_note,
    rideMode: dto.ride_mode || (dto.driver_acknowledged ? 'street_taxi' : 'map_dispatch'),
    originLabel: dto.origin_label || '',
    destinationLabel: dto.destination_label || '',
    estimatedFare: Number(dto.estimated_fare ?? 0),
    estimatedFareMin:
      typeof dto.estimated_fare_min === 'number' ? Number(dto.estimated_fare_min) : undefined,
    estimatedFareMax:
      typeof dto.estimated_fare_max === 'number' ? Number(dto.estimated_fare_max) : undefined,
    pickupLat: typeof dto.pickup_lat === 'number' ? dto.pickup_lat : null,
    pickupLng: typeof dto.pickup_lng === 'number' ? dto.pickup_lng : null,
    destinationLat: typeof dto.destination_lat === 'number' ? dto.destination_lat : null,
    destinationLng: typeof dto.destination_lng === 'number' ? dto.destination_lng : null,
    routeDistanceKm: typeof dto.route_distance_km === 'number' ? dto.route_distance_km : null,
    routeDurationMinutes:
      typeof dto.route_duration_minutes === 'number' ? dto.route_duration_minutes : null,
    driverApproachMoved: Boolean(dto.driver_approach_moved),
    driverName: dto.driver_name,
    driverPhoto: dto.driver_photo,
    driverBadgeCode: dto.driver_badge_code,
    motoBrand: dto.moto_brand,
    motoModel: dto.moto_model,
    motoColor: dto.moto_color,
    vehicleType: resolveVehicleType({
      vehicleType: dto.vehicle_type,
      motoBrand: dto.moto_brand,
      motoModel: dto.moto_model,
      motoColor: dto.moto_color,
      plate: dto.plate,
    }),
    baseFare: Number(dto.base_fare),
    ratePerMinute: Number(dto.rate_per_minute),
    ratePerKm: typeof dto.rate_per_km === 'number' ? Number(dto.rate_per_km) : undefined,
    minimumFare: typeof dto.minimum_fare === 'number' ? Number(dto.minimum_fare) : undefined,
    nightSurcharge: typeof dto.night_surcharge === 'number' ? Number(dto.night_surcharge) : undefined,
    nightSurchargeApplied:
      typeof dto.night_surcharge_applied === 'number' ? Number(dto.night_surcharge_applied) : undefined,
    status: normalizeRideDtoStatus(dto.status),
    driverAcknowledged: Boolean(dto.driver_acknowledged),
    pickupPin: dto.pickup_pin || '',
    signalColor: dto.signal_color || '',
    driverNote: (dto.driver_note || '')
      .replace(/\s*\[OT:\d{10,16}\]\s*/gi, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim(),
    overtimeStartedAtMs: (() => {
      if (
        typeof dto.overtime_started_at_ms === 'number' &&
        Number.isFinite(dto.overtime_started_at_ms) &&
        dto.overtime_started_at_ms > 0
      ) {
        return Math.floor(dto.overtime_started_at_ms);
      }
      const match = (dto.driver_note || '').match(/\[OT:(\d{10,16})\]/i);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
      }
      return null;
    })(),
    durationSeconds: Number(dto.duration_seconds ?? 0),
    totalFare: Number(dto.total_fare ?? 0),
    platformCommission: Number(dto.platform_commission ?? 0),
    endedBy: dto.ended_by,
    startedAt: toAppTimestamp(dto.started_at),
    endedAt: dto.ended_at ? toAppTimestamp(dto.ended_at) : undefined,
    updatedAt: toAppTimestamp(dto.updated_at),
    gpsLock: dto.gps_lock,
    passengerRatingAvg:
      typeof dto.passenger_rating_avg === 'number' ? dto.passenger_rating_avg : 5,
    passengerTotalRides: Number(dto.passenger_total_rides ?? 0),
    driverRatingAvg: typeof dto.driver_rating_avg === 'number' ? dto.driver_rating_avg : 5,
    driverTotalRides: Number(dto.driver_total_rides ?? 0),
    passengerRated: Boolean(dto.passenger_rated || dto.calificado_por_pasajero === true),
    driverRated: Boolean(dto.driver_rated || dto.calificado_por_conductor === true),
    calificadoPorPasajero:
      typeof dto.calificado_por_pasajero === 'boolean'
        ? dto.calificado_por_pasajero
        : Boolean(dto.passenger_rated),
    calificadoPorConductor:
      typeof dto.calificado_por_conductor === 'boolean'
        ? dto.calificado_por_conductor
        : Boolean(dto.driver_rated),
    gpsInicioLat: typeof dto.gps_inicio_lat === 'number' ? dto.gps_inicio_lat : null,
    gpsInicioLng: typeof dto.gps_inicio_lng === 'number' ? dto.gps_inicio_lng : null,
    gpsFinLat: typeof dto.gps_fin_lat === 'number' ? dto.gps_fin_lat : null,
    gpsFinLng: typeof dto.gps_fin_lng === 'number' ? dto.gps_fin_lng : null,
  };
}

function mapPagoDto(dto: PagoWompiDto): CommissionPayment {
  return {
    paymentId: dto.referencia_unica,
    driverUid: dto.usuario_id,
    plate: dto.placa,
    nequiKey: dto.celular_nequi || 'WOMPI-NEQUI',
    referenceCode: dto.referencia_unica,
    wompiTransactionId: dto.wompi_transaction_id || dto.referencia_unica,
    wompiStatus: 'APPROVED',
    approvedAtIso: dto.fecha_aprobacion || dto.fecha_creacion,
    grossSettled: Number(dto.gross_settled ?? 0),
    commissionPaid: Number(dto.commission_paid ?? Math.round(dto.monto_en_centavos / 100)),
    creditApplied: Number(dto.credit_applied ?? 0),
    paymentType: dto.tipo_pago,
    status: 'verified',
    createdAt: toAppTimestamp(dto.fecha_creacion),
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return getActiveAuthHeaders('Debes iniciar sesión primero.');
}

async function parseJsonSafely<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function describeFailedResponse(res: Response, parsedError: string | undefined, fallback: string): string {
  if (parsedError) return parsedError;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    return `${fallback} (HTTP ${res.status}: el servidor devolvió HTML en lugar de JSON; verifica que el backend /api esté activo en esta URL).`;
  }
  return `${fallback} (HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}).`;
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = 15_000,
  timeoutMsg = 'El servidor tardó demasiado en responder. Intenta de nuevo.'
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(timeoutMsg);
    }
    const detail = err instanceof Error && err.message ? err.message : 'sin respuesta de red';
    throw new Error(`No se pudo conectar con el servidor (${detail}). Verifica que el backend /api esté activo e intenta de nuevo.`);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getUserProfile(): Promise<{
  profile: UserProfile | null;
  vehicle: MotorcyclePlate | null;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isSupport: boolean;
  authorityRole: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER';
}> {
  const headers = await getAuthHeaders();
  let res: Response | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      res = await fetchWithTimeout(
        '/api/usuario/perfil',
        { headers, cache: 'no-store' },
        20_000,
        'La consulta de tu perfil tardó demasiado. Intenta de nuevo.'
      );
      if (res.status === 503 && attempt === 0) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        continue;
      }
      break;
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      if (attempt === 0 && (!status || status >= 500)) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        continue;
      }
      throw err;
    }
  }
  if (!res) {
    throw lastError instanceof Error
      ? lastError
      : new Error('La consulta de tu perfil tardó demasiado. Intenta de nuevo.');
  }
  const data = await parseJsonSafely<{
    profile: UsuarioDto | null;
    vehicle: VehiculoDto | null;
    isSuperAdmin?: boolean;
    isAdmin?: boolean;
    isSupport?: boolean;
    authorityRole?: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER';
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    const err = new Error(
      data?.error || 'No se pudo consultar tu perfil en Supabase.'
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const authorityRole =
    data.authorityRole === 'SUPER_ADMIN' ||
    data.authorityRole === 'ADMIN' ||
    data.authorityRole === 'SOPORTE'
      ? data.authorityRole
      : data.isSuperAdmin
      ? 'SUPER_ADMIN'
      : data.isAdmin
      ? 'ADMIN'
      : data.isSupport
      ? 'SOPORTE'
      : 'USER';
  return {
    profile: data.profile ? mapUsuarioDto(data.profile) : null,
    vehicle: data.vehicle ? mapVehiculoDto(data.vehicle) : null,
    isSuperAdmin: Boolean(data.isSuperAdmin),
    isAdmin: Boolean(data.isAdmin),
    isSupport: Boolean(data.isSupport),
    authorityRole,
  };
}

export async function getUserReputation(
  targetUid: string,
  options?: { anonymous?: boolean }
): Promise<UserReputationSummary> {
  const headers = await getAuthHeaders();
  const qs = options?.anonymous ? '?anonymous=1' : '';
  const res = await fetch(
    `/api/usuarios/${encodeURIComponent(targetUid)}/reputacion${qs}`,
    { headers }
  );
  const data = await parseJsonSafely<{ reputation?: UserReputationSummary; error?: string }>(
    res
  );
  if (!res.ok || !data?.reputation) {
    throw new Error(data?.error || 'No se pudo cargar la reputación del usuario.');
  }
  return data.reputation;
}

export async function captureCurrentGpsCoords(
  timeoutMs = 3000
): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return null;
  }
  const safeTimeoutMs = Math.min(Math.max(300, Math.round(timeoutMs)), 3000);
  const geoPromise = new Promise<{ lat: number; lng: number } | null>((resolve) => {
    let settled = false;
    const finish = (coords: { lat: number; lng: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(hardTimer);
      resolve(coords);
    };

    const hardTimer = window.setTimeout(() => finish(null), safeTimeoutMs);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            finish({ lat, lng });
          } else {
            finish(null);
          }
        },
        () => finish(null),
        {
          enableHighAccuracy: true,
          maximumAge: 15_000,
          timeout: safeTimeoutMs,
        }
      );
    } catch {
      finish(null);
    }
  });

  const guardPromise = new Promise<null>((resolve) => {
    window.setTimeout(() => resolve(null), safeTimeoutMs);
  });

  return Promise.race([geoPromise, guardPromise]);
}

export async function getUserKycDocsFull(): Promise<{
  docs: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/usuario/kyc-docs', { headers, cache: 'no-store' });
  const data = await parseJsonSafely<{
    docs?: Partial<Record<KycDocType, string>>;
    storageFiles?: KycStorageFileEntry[];
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar tus documentos.');
  }
  return {
    docs: data.docs || {},
    storageFiles: data.storageFiles || [],
  };
}

export async function getUserKycDocs(): Promise<Partial<Record<KycDocType, string>>> {
  const full = await getUserKycDocsFull();
  return full.docs;
}

export async function getMyPlate(): Promise<MotorcyclePlate | null> {
  const headers = await getAuthHeaders();
  const res = await fetchWithTimeout('/api/vehiculos/mi-moto', { headers, cache: 'no-store' }, 8_000);
  const data = await parseJsonSafely<{ vehicle: VehiculoDto | null; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar tu vehículo.');
  }
  return data.vehicle ? mapVehiculoDto(data.vehicle) : null;
}

export async function getMyVehicles(): Promise<{
  vehicles: MotorcyclePlate[];
  activePlate: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/vehiculos/mis-vehiculos', { headers, cache: 'no-store' });
  const data = await parseJsonSafely<{
    vehicles?: VehiculoDto[];
    activePlate?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron consultar tus vehículos registrados.');
  }
  return {
    vehicles: (data.vehicles || []).map(mapVehiculoDto),
    activePlate: data.activePlate || '',
  };
}

export async function activateMyVehicle(plate: string): Promise<{
  vehicle: MotorcyclePlate;
  vehicles: MotorcyclePlate[];
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/vehiculos/activar', {
    method: 'POST',
    headers,
    body: JSON.stringify({ plate: normalizePlate(plate) }),
  });
  const data = await parseJsonSafely<{
    vehicle?: VehiculoDto;
    vehicles?: VehiculoDto[];
    error?: string;
  }>(res);
  if (!res.ok || !data?.vehicle) {
    throw new Error(data?.error || 'No se pudo activar el vehículo seleccionado.');
  }
  return {
    vehicle: mapVehiculoDto(data.vehicle),
    vehicles: (data.vehicles || []).map(mapVehiculoDto),
  };
}

export async function registerAdditionalVehicle(params: {
  plate: string;
  vehicleType: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  photos?: Partial<Record<KycDocType, string>>;
  soatVencimiento?: string;
  tecnomecanicaVencimiento?: string;
  licenciaVencimiento?: string;
  setAsActive?: boolean;
}): Promise<{
  vehicle: MotorcyclePlate;
  vehicles: MotorcyclePlate[];
}> {
  const headers = await getAuthHeaders();
  const cleanPlate = normalizePlate(params.plate);
  const cleanBrand = params.motoBrand.trim();
  const cleanModel = params.motoModel.trim();
  const cleanColor = params.motoColor.trim();
  const res = await fetch('/api/vehiculos/registrar', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...params,
      plate: cleanPlate,
      placa: cleanPlate,
      vehicleType: params.vehicleType,
      tipo_vehiculo: params.vehicleType,
      motoBrand: cleanBrand,
      marca: cleanBrand,
      motoModel: cleanModel,
      modelo: cleanModel,
      motoColor: cleanColor,
      color: cleanColor,
      ...(params.soatVencimiento ? { soat_vencimiento: params.soatVencimiento } : {}),
      ...(params.tecnomecanicaVencimiento
        ? { tecno_vencimiento: params.tecnomecanicaVencimiento }
        : {}),
      ...(params.licenciaVencimiento
        ? { licencia_vencimiento: params.licenciaVencimiento }
        : {}),
    }),
  });
  const data = await parseJsonSafely<{
    vehicle?: VehiculoDto;
    vehicles?: VehiculoDto[];
    error?: string;
    message?: string;
  }>(res);
  if (!res.ok || !data?.vehicle) {
    throw new Error(
      data?.error ||
        data?.message ||
        `No se pudo guardar el vehículo en Supabase (HTTP ${res.status}).`
    );
  }
  return {
    vehicle: mapVehiculoDto(data.vehicle),
    vehicles: (data.vehicles || []).map(mapVehiculoDto),
  };
}

export async function getPlateByCode(rawPlate: string): Promise<MotorcyclePlate | null> {
  const clean = normalizePlate(rawPlate);
  if (clean.length < 5) return null;
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/vehiculos/${encodeURIComponent(clean)}`, { headers });
  const data = await parseJsonSafely<{ vehicle: VehiculoDto | null; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar la placa.');
  }
  return data.vehicle ? mapVehiculoDto(data.vehicle) : null;
}

export async function listAvailablePlates(
  maxRows = 40,
  nearLat?: number | null,
  nearLng?: number | null,
  vehicleType?: VehicleType | null,
  maxRadiusMeters = 4000
): Promise<MotorcyclePlate[]> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams({ limit: String(Math.min(40, Math.max(1, maxRows))) });
  if (typeof nearLat === 'number' && typeof nearLng === 'number') {
    qs.set('lat', String(nearLat));
    qs.set('lng', String(nearLng));
    qs.set('radiusMeters', String(maxRadiusMeters));
  }
  if (vehicleType) {
    qs.set('vehicleType', vehicleType);
  }
  const res = await fetch(`/api/vehiculos/disponibles?${qs.toString()}`, { headers });
  const data = await parseJsonSafely<{ plates: VehiculoDto[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron listar los vehículos disponibles.');
  }
  return (data.plates || []).map(mapVehiculoDto);
}

export async function updateDriverLocation(params: {
  lat: number;
  lng: number;
  speedKmh: number | null;
}): Promise<{ vehicle: MotorcyclePlate | null; approachMoved: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/vehiculos/ubicacion', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafely<{
    vehicle?: VehiculoDto | null;
    approachMoved?: boolean;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo actualizar ubicación GPS del conductor.');
  }
  return {
    vehicle: data.vehicle ? mapVehiculoDto(data.vehicle) : null,
    approachMoved: Boolean(data.approachMoved),
  };
}

export async function updatePassengerPresence(params: {
  buscandoMoto: boolean;
  lat?: number | null;
  lng?: number | null;
  keepalive?: boolean;
}): Promise<{ buscandoMoto: boolean; updatedAtIso: string } | null> {
  const token = await getActiveAuthToken();
  if (!token) return null;
  const res = await fetch('/api/pasajero/presencia', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      buscandoMoto: params.buscandoMoto,
      lat: params.lat ?? null,
      lng: params.lng ?? null,
    }),
    keepalive: Boolean(params.keepalive),
  });
  const data = await parseJsonSafely<{ buscandoMoto: boolean; updatedAtIso: string }>(res);
  return res.ok ? data : null;
}

export async function fetchDriverDemandRadar(
  driverLat?: number | null,
  driverLng?: number | null
): Promise<DemandRadarSummary> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams();
  if (typeof driverLat === 'number' && typeof driverLng === 'number') {
    qs.set('lat', String(driverLat));
    qs.set('lng', String(driverLng));
  }
  const query = qs.toString();
  const res = await fetch(`/api/conductor/radar-demanda${query ? `?${query}` : ''}`, {
    headers,
  });
  const data = await parseJsonSafely<DemandRadarSummary & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar el radar de demanda.');
  }
  return data;
}

export async function togglePlateAvailability(
  plate: string,
  isAvailable: boolean
): Promise<MotorcyclePlate> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/vehiculos/disponibilidad', {
    method: 'POST',
    headers,
    body: JSON.stringify({ plate: normalizePlate(plate), isAvailable }),
  });
  const data = await parseJsonSafely<{ vehicle: VehiculoDto; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo actualizar la disponibilidad de la moto.');
  }
  return mapVehiculoDto(data.vehicle);
}

export async function scanPlateWithCamera(
  imageDataUrl: string
): Promise<{ plateText: string; reason: string }> {
  const token = await getActiveAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetchWithTimeout(
    '/api/vehiculos/leer-placa',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageDataUrl }),
    },
    20_000,
    'La lectura de la placa tardó demasiado. Intenta de nuevo.'
  );
  const data = await parseJsonSafely<{ plateText?: string; reason?: string; error?: string }>(res);
  if (!res.ok || !data?.plateText) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No se pudo leer la placa en la fotografía. Enfoca bien la placa e inténtalo de nuevo.'
      )
    );
  }
  return {
    plateText: data.plateText,
    reason: data.reason || '',
  };
}

export async function verifyPlateAndGoOnline(
  plate: string,
  imageDataUrl: string
): Promise<{ verified: boolean; detectedPlate: string; vehicle: MotorcyclePlate }> {
  const headers = await getAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/vehiculos/verificar-placa-conectar',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        plate: normalizePlate(plate),
        imageDataUrl,
      }),
    },
    20_000,
    'La verificación de la placa tardó demasiado. Intenta de nuevo.'
  );
  const data = await parseJsonSafely<{
    verified?: boolean;
    detectedPlate?: string;
    vehicle?: VehiculoDto;
    error?: string;
  }>(res);
  if (!res.ok || !data?.verified || !data.vehicle) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'La placa capturada no coincide o la foto está borrosa. Toma la foto de nuevo.'
      )
    );
  }
  return {
    verified: true,
    detectedPlate: data.detectedPlate || plate,
    vehicle: mapVehiculoDto(data.vehicle),
  };
}

export async function getActiveRides(): Promise<{
  passengerActiveRide: RideSession | null;
  driverActiveRide: RideSession | null;
  pendingRatingPassengerRide: RideSession | null;
  pendingRatingDriverRide: RideSession | null;
}> {
  const headers = await getAuthHeaders();
  const res = await fetchWithTimeout('/api/viajes/activo', { headers, cache: 'no-store' }, 10_000);
  const data = await parseJsonSafely<{
    passengerActiveRide: ViajeDto | null;
    driverActiveRide: ViajeDto | null;
    pendingRatingPassengerRide?: ViajeDto | null;
    pendingRatingDriverRide?: ViajeDto | null;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar el estado del viaje.');
  }
  return {
    passengerActiveRide: data.passengerActiveRide ? mapViajeDto(data.passengerActiveRide) : null,
    driverActiveRide: data.driverActiveRide ? mapViajeDto(data.driverActiveRide) : null,
    pendingRatingPassengerRide: data.pendingRatingPassengerRide
      ? mapViajeDto(data.pendingRatingPassengerRide)
      : null,
    pendingRatingDriverRide: data.pendingRatingDriverRide
      ? mapViajeDto(data.pendingRatingDriverRide)
      : null,
  };
}

let browserSupabaseClientPromise: Promise<SupabaseClient | null> | null = null;

export async function getBrowserSupabaseClient(): Promise<SupabaseClient | null> {
  if (typeof window === 'undefined') return null;
  if (!browserSupabaseClientPromise) {
    browserSupabaseClientPromise = (async () => {
      try {
        const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
        const envAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
        if (envUrl && envAnonKey) {
          return createClient(envUrl, envAnonKey, {
            auth: {
              persistSession: false,
              autoRefreshToken: false,
            },
          });
        }
        const res = await fetch('/api/config/supabase-public', { cache: 'no-store' });
        const data = await parseJsonSafely<{ url?: string | null; anonKey?: string | null }>(res);
        if (!res.ok || !data?.url || !data?.anonKey) {
          return null;
        }
        return createClient(data.url, data.anonKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        });
      } catch {
        return null;
      }
    })();
  }
  return browserSupabaseClientPromise;
}

export async function getPendingRatingRides(): Promise<{
  pendingDriverRide: RideSession | null;
  pendingPassengerRide: RideSession | null;
}> {
  const headers = await getAuthHeaders();
  const res = await fetchWithTimeout(
    '/api/viajes/pendiente-calificacion',
    {
      headers,
      cache: 'no-store',
    },
    10_000
  );
  const data = await parseJsonSafely<{
    pendingDriverRide?: ViajeDto | null;
    pendingPassengerRide?: ViajeDto | null;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo verificar calificaciones pendientes.');
  }
  return {
    pendingDriverRide: data.pendingDriverRide ? mapViajeDto(data.pendingDriverRide) : null,
    pendingPassengerRide: data.pendingPassengerRide
      ? mapViajeDto(data.pendingPassengerRide)
      : null,
  };
}

export function clearActiveRideLocalStorage(): void {
  if (typeof window === 'undefined') return;
  const activeRideKeyPattern =
    /(active_?ride|viaje_?activo|moxi_?ride|motoya_?ride|taximeter|taximetro|current_?ride|moxi_overtime_|moxi_trip_dist_|moxi_trip_chat_)/i;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && activeRideKeyPattern.test(key)) {
          keysToDelete.push(key);
        }
      }
      for (const key of keysToDelete) {
        storage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

export async function getRideById(rideId: string): Promise<{
  ride: RideSession | null;
  rated: boolean;
  passengerRated: boolean;
  driverRated: boolean;
}> {
  const headers = await getAuthHeaders();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}`, {
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await parseJsonSafely<{ ride: ViajeDto | null; error?: string }>(res);
    if (!res.ok || !data) {
      return { ride: null, rated: false, passengerRated: false, driverRated: false };
    }
    const mapped = data.ride ? mapViajeDto(data.ride) : null;
    const passengerRated = Boolean(
      mapped?.passengerRated || data.ride?.calificado_por_pasajero === true || data.ride?.rating
    );
    const driverRated = Boolean(
      mapped?.driverRated || data.ride?.calificado_por_conductor === true
    );
    return {
      ride: mapped,
      rated: passengerRated,
      passengerRated,
      driverRated,
    };
  } catch {
    return { ride: null, rated: false, passengerRated: false, driverRated: false };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function startRideByPlate(params: {
  plate: string;
  pickupNote: string;
}): Promise<RideSession> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/viajes/iniciar', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      plate: normalizePlate(params.plate),
      pickupNote: params.pickupNote,
    }),
  });
  const data = await parseJsonSafely<{ ride: ViajeDto; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo iniciar el viaje.');
  }
  return mapViajeDto(data.ride);
}

export async function requestMapRide(params: {
  originLabel?: string;
  destinationLabel: string;
  pickupNote: string;
  pickupLat: number | null;
  pickupLng: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  routeDistanceKm?: number | null;
  routeDurationMinutes?: number | null;
  estimatedFare: number;
  estimatedFareMin?: number | null;
  estimatedFareMax?: number | null;
  preferredPlate?: string;
  vehicleType?: VehicleType;
}): Promise<RideSession> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/viajes/pedir-mapa', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      originLabel: params.originLabel,
      destinationLabel: params.destinationLabel,
      pickupNote: params.pickupNote,
      pickupLat: params.pickupLat,
      pickupLng: params.pickupLng,
      destinationLat: params.destinationLat ?? null,
      destinationLng: params.destinationLng ?? null,
      routeDistanceKm: params.routeDistanceKm ?? null,
      routeDurationMinutes: params.routeDurationMinutes ?? null,
      estimatedFare: params.estimatedFare,
      estimatedFareMin: params.estimatedFareMin ?? null,
      estimatedFareMax: params.estimatedFareMax ?? null,
      preferredPlate: params.preferredPlate ? normalizePlate(params.preferredPlate) : undefined,
      vehicleType: params.vehicleType,
    }),
  });
  const data = await parseJsonSafely<{ ride: ViajeDto; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo solicitar el viaje en el mapa.');
  }
  return mapViajeDto(data.ride);
}

export async function releaseMapRideForStreetBoarding(rideId: string): Promise<{
  reassigned: boolean;
  reassignedToPlate: string | null;
  message: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/viajes/${encodeURIComponent(rideId)}/liberar-abordaje-calle`,
    {
      method: 'POST',
      headers,
    }
  );
  const data = await parseJsonSafely<{
    reassigned?: boolean;
    reassignedToPlate?: string | null;
    message?: string;
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(
      data?.error || 'No fue posible liberar la solicitud en este momento.'
    );
  }
  return {
    reassigned: Boolean(data.reassigned),
    reassignedToPlate: data.reassignedToPlate ?? null,
    message:
      data.message ||
      'Solicitud liberada y reasignada a otro conductor disponible.',
  };
}

export async function acknowledgeRide(
  rideId: string,
  pin: string,
  driverNote: string,
  gpsCoords?: { lat: number; lng: number } | null
): Promise<RideSession> {
  const headers = await Promise.race([
    getAuthHeaders(),
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error('No se pudo verificar tu sesión a tiempo. Intenta nuevamente.')),
        10_000
      );
    }),
  ]);

  const payload = JSON.stringify({
    pin,
    driverNote,
    lat: gpsCoords?.lat ?? null,
    lng: gpsCoords?.lng ?? null,
  });

  const attemptAcknowledge = async (timeoutMs: number): Promise<RideSession> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}/confirmar`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: payload,
      });
      const data = await parseJsonSafely<{ ride?: ViajeDto; error?: string }>(res);
      if (res.ok && data?.ride) {
        return mapViajeDto(data.ride);
      }
      const err = new Error(
        data?.error || 'PIN incorrecto o no se pudo actualizar el inicio del viaje en la base de datos.'
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const isTransientError = (err: unknown): boolean => {
    if (err instanceof DOMException && err.name === 'AbortError') return true;
    if (err instanceof TypeError) return true;
    const status = (err as { status?: number })?.status;
    return status === 502 || status === 503 || status === 504;
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await attemptAcknowledge(16_000);
    } catch (err) {
      lastError = err;
      if (!isTransientError(err)) {
        throw err instanceof Error
          ? err
          : new Error('PIN incorrecto o error al actualizar el viaje en la base de datos.');
      }

      const latest = await getRideById(rideId).catch(() => null);
      if (latest?.ride?.driverAcknowledged) {
        return latest.ride;
      }

      if (attempt === 0) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
    }
  }

  const finalCheck = await getRideById(rideId).catch(() => null);
  if (finalCheck?.ride?.driverAcknowledged) {
    return finalCheck.ride;
  }

  if (isTransientError(lastError)) {
    throw new Error(
      'La conexión tardó demasiado al validar el PIN o actualizar la base de datos. Intenta de nuevo.'
    );
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('No se pudo confirmar el inicio del viaje en la base de datos.');
}

export type PassengerPlateVerifyResult =
  | {
      matched: true;
      detectedPlate: string;
      expectedPlate: string;
      message: string;
      ride: RideSession;
    }
  | {
      matched: false;
      mismatch?: boolean;
      blurry?: boolean;
      detectedPlate?: string;
      expectedPlate?: string;
      error: string;
    };

export async function verifyPassengerRidePlate(
  rideId: string,
  imageDataUrl: string
): Promise<PassengerPlateVerifyResult> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}/validar-placa-pasajero`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ imageDataUrl }),
  });
  const data = await parseJsonSafely<{
    matched?: boolean;
    mismatch?: boolean;
    blurry?: boolean;
    detectedPlate?: string;
    expectedPlate?: string;
    message?: string;
    ride?: ViajeDto;
    error?: string;
  }>(res);

  if (res.ok && data?.matched && data.ride) {
    return {
      matched: true,
      detectedPlate: data.detectedPlate || '',
      expectedPlate: data.expectedPlate || '',
      message: data.message || '¡Moto verificada! Conductor seguro',
      ride: mapViajeDto(data.ride),
    };
  }

  return {
    matched: false,
    mismatch: Boolean(data?.mismatch),
    blurry: Boolean(data?.blurry),
    detectedPlate: data?.detectedPlate,
    expectedPlate: data?.expectedPlate,
    error:
      data?.error ||
      'No pudimos verificar la placa de la motocicleta. Intenta nuevamente o usa el PIN de encuentro.',
  };
}

export async function sendRideGpsPing(params: {
  rideId: string;
  lat: number;
  lng: number;
  speedKmh: number | null;
  role: 'passenger' | 'driver';
}): Promise<RideSession> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/viajes/${encodeURIComponent(params.rideId)}/gps`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      lat: params.lat,
      lng: params.lng,
      speedKmh: params.speedKmh,
      role: params.role,
    }),
  });
  const data = await parseJsonSafely<{ ride?: ViajeDto; error?: string }>(res);
  if (!res.ok || !data?.ride) {
    throw new Error(data?.error || 'No se pudo actualizar la ubicación GPS del viaje.');
  }
  return mapViajeDto(data.ride);
}

export async function activateRideOvertime(
  rideId: string,
  startedAtMs: number
): Promise<RideSession> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}/tiempo-extra`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ startedAtMs }),
  });
  const data = await parseJsonSafely<{ ride?: ViajeDto; error?: string }>(res);
  if (!res.ok || !data?.ride) {
    throw new Error(data?.error || 'No se pudo activar el cobro por tiempo extra.');
  }
  return mapViajeDto(data.ride);
}

export async function finishRide(params: {
  rideId: string;
  status: 'completed' | 'cancelled';
  durationSeconds: number;
  totalFare: number;
  endedBy: Exclude<EndedBy, 'none'>;
  endLat?: number | null;
  endLng?: number | null;
  endedAtIso?: string | null;
  overtimeStartedAtMs?: number | null;
  distanceKm?: number | null;
}): Promise<RideSession> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('Sin conexión a internet.') as Error & { isOffline?: boolean };
    offlineErr.isOffline = true;
    throw offlineErr;
  }
  const headers = await getAuthHeaders();
  const payload = JSON.stringify({
    status: params.status,
    durationSeconds: params.durationSeconds,
    totalFare: params.totalFare,
    endedBy: params.endedBy,
    endLat: params.endLat ?? null,
    endLng: params.endLng ?? null,
    endedAtIso: params.endedAtIso ?? null,
    overtimeStartedAtMs: params.overtimeStartedAtMs ?? null,
    distanceKm:
      typeof params.distanceKm === 'number' && Number.isFinite(params.distanceKm) && params.distanceKm >= 0
        ? Number(params.distanceKm.toFixed(2))
        : null,
  });

  const attemptFinishRequest = async (timeoutMs: number): Promise<RideSession> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`/api/viajes/${encodeURIComponent(params.rideId)}/finalizar`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: payload,
      });
      const data = await parseJsonSafely<{ ride?: ViajeDto; error?: string }>(res);
      if (res.ok && data?.ride) {
        return mapViajeDto(data.ride);
      }
      const err = new Error(data?.error || 'No se pudo finalizar el viaje.') as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const isTransientError = (err: unknown): boolean => {
    if (err instanceof DOMException && err.name === 'AbortError') return true;
    if (err instanceof TypeError) return true;
    const status = (err as { status?: number })?.status;
    return status === 502 || status === 503 || status === 504;
  };

  const finishDeadlineMs = Date.now() + 9_500;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remainingMs = finishDeadlineMs - Date.now();
    if (remainingMs <= 800) break;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineErr = new Error('Sin conexión a internet.') as Error & { isOffline?: boolean };
      offlineErr.isOffline = true;
      throw offlineErr;
    }
    try {
      return await attemptFinishRequest(Math.min(8_500, remainingMs));
    } catch (err) {
      lastError = err;
      if (!isTransientError(err)) {
        const latest = await Promise.race([
          getRideById(params.rideId).catch(() => null),
          new Promise<null>((r) => window.setTimeout(() => r(null), 1500)),
        ]);
        if (latest?.ride && latest.ride.status !== 'active') {
          return latest.ride;
        }
        throw err instanceof Error ? err : new Error('No se pudo finalizar el viaje.');
      }

      if (err instanceof TypeError) {
        const offlineErr = new Error('Sin conexión a internet.') as Error & { isOffline?: boolean };
        offlineErr.isOffline = true;
        throw offlineErr;
      }

      const latest = await Promise.race([
        getRideById(params.rideId).catch(() => null),
        new Promise<null>((r) => window.setTimeout(() => r(null), 1500)),
      ]);
      if (latest?.ride && latest.ride.status !== 'active') {
        return latest.ride;
      }

      if (attempt === 0 && finishDeadlineMs - Date.now() > 2500) {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      } else {
        break;
      }
    }
  }

  const finalCheck = await Promise.race([
    getRideById(params.rideId).catch(() => null),
    new Promise<null>((r) => window.setTimeout(() => r(null), 1200)),
  ]);
  if (finalCheck?.ride && finalCheck.ride.status !== 'active') {
    return finalCheck.ride;
  }

  if (isTransientError(lastError)) {
    const netErr = new Error('La red tardó demasiado en finalizar, intenta de nuevo.') as Error & {
      isOffline?: boolean;
    };
    netErr.isOffline = true;
    throw netErr;
  }
  throw lastError instanceof Error ? lastError : new Error('No se pudo finalizar el viaje.');
}

export async function submitRideReview(params: {
  rideId: string;
  rating: number;
  tags?: string[];
  comment: string;
  reviewerRole?: 'passenger' | 'driver';
}): Promise<RideSession | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('Sin conexión a internet.') as Error & { isOffline?: boolean };
    offlineErr.isOffline = true;
    throw offlineErr;
  }
  const headers = await getAuthHeaders();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`/api/viajes/${encodeURIComponent(params.rideId)}/resena`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        rating: params.rating,
        tags: params.tags || [],
        comment: params.comment,
        reviewerRole: params.reviewerRole,
      }),
    });
    const data = await parseJsonSafely<{ ride?: ViajeDto; error?: string }>(res);
    if (!res.ok) {
      throw new Error(data?.error || 'No se pudo guardar la calificación en Supabase.');
    }
    return data?.ride ? mapViajeDto(data.ride) : null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Tiempo de espera agotado al guardar en Supabase.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function fetchRideHistory(
  roleField: 'passengerUid' | 'driverUid',
  maxRows = 25
): Promise<RideSession[]> {
  const headers = await getAuthHeaders();
  const roleParam = roleField === 'driverUid' ? 'driver' : 'passenger';
  const res = await fetch(`/api/viajes/historial?role=${roleParam}&limit=${maxRows}`, { headers });
  const data = await parseJsonSafely<{ rides: ViajeDto[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar el historial de viajes.');
  }
  return (data.rides || []).map(mapViajeDto);
}

export async function fetchPaymentHistory(maxRows = 15): Promise<CommissionPayment[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/pagos/historial?limit=${maxRows}`, { headers });
  const data = await parseJsonSafely<{ payments: PagoWompiDto[]; error?: string }>(res);
  if (!res.ok || !data) {
    return [];
  }
  return (data.payments || []).map(mapPagoDto);
}

export async function settleZeroBalance(plate: string): Promise<PagoWompiDto> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/pagos/saldo-inicial/liquidar', {
    method: 'POST',
    headers,
    body: JSON.stringify({ plate: normalizePlate(plate) }),
  });
  const data = await parseJsonSafely<PagoWompiDto & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo aplicar el saldo inicial.');
  }
  return data;
}

export async function fetchWompiCutoffCop(): Promise<number> {
  try {
    const res = await fetch('/api/pagos/tope-corte');
    const data = await parseJsonSafely<{ wompiCutoffCop?: number }>(res);
    if (res.ok && typeof data?.wompiCutoffCop === 'number' && Number.isFinite(data.wompiCutoffCop)) {
      return data.wompiCutoffCop;
    }
  } catch {
    // Fallback to default cutoff if unreachable
  }
  return DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop;
}

export async function fetchOfficialTariff(): Promise<OfficialTariffConfig> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/tarifas/oficial', { headers, cache: 'no-store' });
    const data = await parseJsonSafely<{ tariff?: OfficialTariffConfig }>(res);
    if (res.ok && data?.tariff) {
      const t = data.tariff;
      const motoTariff = t.motoTariff ?? {
        minimumFare: t.minimumFare ?? t.minimumFiveMinFare ?? DEFAULT_OFFICIAL_TARIFF.motoTariff.minimumFare,
        baseFare: t.baseFare ?? DEFAULT_OFFICIAL_TARIFF.motoTariff.baseFare,
        ratePerKm: t.ratePerKm ?? DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerKm,
        ratePerMinute: t.ratePerMinute ?? DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerMinute,
        nightSurcharge: t.nightSurcharge ?? DEFAULT_OFFICIAL_TARIFF.motoTariff.nightSurcharge,
      };
      const carTaxiTariff = t.carTaxiTariff ?? DEFAULT_OFFICIAL_TARIFF.carTaxiTariff;
      return {
        ...DEFAULT_OFFICIAL_TARIFF,
        ...t,
        motoTariff,
        carTaxiTariff,
        minimumFare: motoTariff.minimumFare,
        nightSurcharge: motoTariff.nightSurcharge,
        minimumFiveMinFare: motoTariff.minimumFare,
      };
    }
  } catch {
    // Fallback to standard tariff if unreachable
  }
  return DEFAULT_OFFICIAL_TARIFF;
}

export async function fetchMySupportTickets(): Promise<SupportTicket[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/soporte/tickets', { headers });
  const data = await parseJsonSafely<{ tickets?: SupportTicket[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar tus mensajes de ayuda.');
  }
  return data.tickets || [];
}

export async function createSupportTicket(params: {
  motivo: string;
  mensaje: string;
  nombre?: string;
  telefono?: string;
}): Promise<SupportTicket> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/soporte/tickets', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafely<{ ticket?: SupportTicket; error?: string }>(res);
  if (!res.ok || !data?.ticket) {
    throw new Error(data?.error || 'No se pudo enviar tu mensaje al Administrador.');
  }
  return data.ticket;
}

