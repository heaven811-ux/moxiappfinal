import crypto from 'node:crypto';
import {
  BLOCK_ALERT_CEDULA,
  BLOCK_ALERT_MULTIPLE_DOCS,
  evaluateGracePeriodEligibility,
  CRITICAL_IDENTITY_DOCS,
  GRACE_PERIOD_DAYS,
  GRACE_PERIOD_HOURS,
  type AccountStatus,
  calculateRouteFare,
  calculateRouteFareRange,
  calculateStreetPickupFare,
  calculateTimedFare,
  canDriverWork,
  canDriverWorkWithSplitStatus,
  DEFAULT_CAR_TAXI_TARIFF,
  DEFAULT_MOTO_TARIFF,
  DEFAULT_OFFICIAL_TARIFF,
  type DemandRadarSummary,
  type DriverAccountStatus,
  type DriverServiceStatus,
  driverStatusToLegacyAccountStatus,
  type EndedBy,
  formatProvisionalDateEs,
  getBogotaSurchargeStatus,
  getTariffForVehicle,
  hasActiveProvisionalPermission,
  isDriverRoleOrProfile,
  isPassengerAllowed,
  isProvisionalPermissionExpired,
  type KycDocType,
  type KycStorageFileEntry,
  MEETUP_SIGNAL_COLORS,
  normalizeLicenseDateIso,
  type OfficialTariffConfig,
  type PassengerAccountStatus,
  resolveDriverStatus,
  resolvePassengerStatus,
  resolveVehicleType,
  roundToNearestHundred,
  type RideGpsSnapshot,
  type RideOriginMode,
  type RideStatus,
  STREET_PICKUP_TARIFF,
  type SupportTicket,
  type SupportTicketStatus,
  type MotoyaNotification,
  type TariffSchemeConfig,
  type UserReputationReview,
  type UserReputationSummary,
  type UserRole,
  VEHICLE_TYPE_META,
  type VehicleDossierRecord,
  type VehicleType,
} from '../types/motoya.ts';
import { getSupabaseAdmin, KYC_BUCKET_NAME } from './supabaseAdmin.ts';
import {
  clearAllRideGpsState,
  clearRideGpsState,
  getAccumulatedRideDistanceKm,
  getLatestRideParticipantCoords,
  getRideGpsSnapshot,
  haversineMeters,
  updateParticipantGps,
  type ViajeGpsDbColumns,
} from './gpsAntiFraud.ts';
import {
  buildDriverDemandRadar,
  clearAllDemandPresence,
  PRESENCE_INACTIVITY_TTL_MS,
  pruneExpiredPassengerPresence,
  setPassengerDemandPresence,
} from './demandRadar.ts';

export const ALL_KYC_DOC_TYPES: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
  'cedula_back',
  'driver_license',
  'soat',
  'property_card',
  'selfie_with_id',
  'plate_photo',
  'vehicle_photo',
];

export const DRIVER_REQUIRED_DOCS: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
  'driver_license',
  'property_card',
  'selfie_with_id',
];

const DOC_PATH_COLUMN: Partial<Record<KycDocType, keyof VehiculoRow>> = {
  cedula_front: 'cedula_frente_path',
  cedula_back: 'cedula_reverso_path',
  driver_license: 'licencia_path',
  soat: 'soat_path',
  property_card: 'tarjeta_propiedad_path',
  selfie_with_id: 'selfie_con_cedula_path',
  plate_photo: 'plate_photo_path',
  vehicle_photo: 'foto_vehiculo_path',
};

const DOC_LABELS_ES: Record<KycDocType, string> = {
  profile_live: 'Foto de perfil en vivo',
  cedula_front: 'Cédula (Frente)',
  cedula_back: 'Cédula (Reverso)',
  driver_license: 'Licencia de Conducción',
  soat: 'SOAT vigente',
  property_card: 'Tarjeta de Propiedad',
  selfie_with_id: 'Selfie con cédula',
  plate_photo: 'Foto de placa en vivo',
  vehicle_photo: 'Foto del vehículo / moto',
};

// Explicit lightweight column projections per table/view (avoids select('*') overfetch)
const KYC_USER_PATH_COLS =
  'uid, foto_perfil_path, cedula_frente_path, selfie_con_cedula_path, plate_photo_path' as '*';
const KYC_VEHICULO_PATH_COLS =
  'plate, cedula_frente_path, cedula_reverso_path, licencia_path, soat_path, tarjeta_propiedad_path, selfie_con_cedula_path, plate_photo_path' as '*';
const OTP_VERIFICACIONES_COLS =
  'id, uid, phone, code_hash, salt, expires_at, verified, verified_at, attempts, created_at' as '*';
const USUARIOS_CORE_COLS =
  'uid, email, full_name, phone, phone_verified, document_number, city, role, active_plate, photo_url, foto_perfil_path, cedula_frente_path, selfie_con_cedula_path, plate_photo_path, emergency_contact_name, emergency_contact_phone, account_status, permiso_provisional_hasta, rejection_reason, reviewed_by, reviewed_at, documentos_subidos, documentos_pendientes, rating_avg, calificacion_promedio, total_calificaciones, total_viajes_completados, created_at, updated_at' as '*';
const USUARIOS_PROFILE_COLS =
  `${USUARIOS_CORE_COLS}, actualizado_para_revision, estado_pasajero, estado_conductor, documentos_en_revision, acepto_terminos, fecha_aceptacion_terminos` as '*';
const VEHICULOS_CORE_COLS =
  'plate, driver_uid, driver_name, driver_photo, driver_badge_code, moto_brand, moto_model, moto_color, city, base_fare, rate_per_minute, is_available, rating_avg, total_rides, unsettled_gross, unsettled_commission, total_paid_commission, prepaid_credit, is_blocked, verification_status, last_ride_id, last_payment_id, cedula_frente_path, cedula_reverso_path, licencia_path, soat_path, tarjeta_propiedad_path, selfie_con_cedula_path, plate_photo_path, created_at, updated_at' as '*';
const VEHICULOS_EXT_COLS =
  `${VEHICULOS_CORE_COLS}, vehicle_type, driver_status, current_lat, current_lng, gps_updated_at, documentos_subidos, documentos_pendientes` as '*';
const VIAJES_CORE_COLS =
  'ride_id, plate, passenger_uid, driver_uid, passenger_name, passenger_phone, passenger_photo, passenger_city, pickup_note, driver_name, driver_photo, driver_badge_code, moto_brand, moto_model, moto_color, base_fare, rate_per_minute, status, driver_acknowledged, pickup_pin, signal_color, driver_note, duration_seconds, total_fare, platform_commission, ended_by, rating, review_comment, reviewed_at, started_at, ended_at, updated_at, calificado_por_pasajero, calificado_por_conductor, gps_inicio_lat, gps_inicio_lng, gps_fin_lat, gps_fin_lng' as '*';
const VIAJES_EXT_COLS =
  `${VIAJES_CORE_COLS}, ride_mode, vehicle_type, destination_label, estimated_fare, pickup_lat, pickup_lng, driver_approach_moved` as '*';
const PAGOS_WOMPI_COLS =
  'id, referencia_unica, wompi_transaction_id, usuario_id, placa, tipo_pago, monto_en_centavos, gross_settled, commission_paid, credit_applied, celular_nequi, estado, webhook_verificado, aplicado_en_plataforma, fecha_creacion, fecha_actualizacion, fecha_aprobacion' as '*';
const NOTIFICACIONES_COLS =
  'id, destinatario_uid, remitente_uid, remitente_rol, titulo, mensaje, leida, created_at, updated_at' as '*';
const METAS_RETOS_COLS =
  'id, tipo, destinatario_uid, premio_tipo, premio_descripcion, meta_viajes, plazo_dias, estado, ganador_uid, ganador_nombre, ganador_at, creado_por, created_at, updated_at' as '*';
const RETOS_PROGRESO_COLS =
  'id, reto_id, conductor_uid, viajes_completados, completado, updated_at' as '*';
const VIAJE_CHAT_COLS =
  'id, viaje_id, sender_uid, sender_role, sender_name, message, created_at' as '*';
const CALIFICACIONES_PRIMARY_COLS =
  'id, viaje_id, evaluador_uid, evaluado_uid, evaluador_nombre, evaluador_rol, estrellas, etiquetas, comentario, fecha' as '*';
const CALIFICACIONES_LEGACY_COLS =
  'id, viaje_id, evaluador_id, evaluado_id, estrellas, comentario, created_at' as '*';
const SOPORTE_CORE_COLS =
  'id, usuario_uid, nombre, telefono, rol, motivo, mensaje, estado, respondido_por, respondido_at, created_at, updated_at' as '*';
const SOPORTE_FULL_COLS = `${SOPORTE_CORE_COLS}, respuesta, respuesta_admin` as '*';

const VEHICULOS_MAP_COLS =
  'plate, driver_uid, driver_name, driver_photo, driver_badge_code, vehicle_type, moto_brand, moto_model, moto_color, city, base_fare, rate_per_minute, is_available, rating_avg, total_rides, unsettled_gross, is_blocked, verification_status, current_lat, current_lng, gps_updated_at, updated_at' as '*';
const VEHICULOS_GPS_COLS =
  'plate, driver_uid, is_available, current_lat, current_lng, gps_updated_at, updated_at' as '*';
const USUARIOS_SAFE_FALLBACK_COLS =
  'uid, email, full_name, phone, city, role, active_plate, account_status, rating_avg, updated_at' as '*';
const VEHICULOS_SAFE_FALLBACK_COLS =
  'plate, driver_uid, driver_name, driver_photo, moto_brand, moto_model, moto_color, city, is_available, is_blocked, verification_status, rating_avg, updated_at' as '*';
const VIAJES_SAFE_FALLBACK_COLS =
  'ride_id, plate, passenger_uid, driver_uid, status, duration_seconds, total_fare, started_at, ended_at, updated_at' as '*';
const CALIFICACIONES_CHECK_COLS = 'evaluador_uid, evaluador_id, evaluador_rol' as '*';

let usuariosExtendedSelectSupported = true;
let usuariosAdmissionColsSupported = true;
let usuariosAliasColsSupported = true;
let usuariosVehicleDateColsSupported = true;
let usuariosCoreColsSupported = true;
let usuariosPasswordColSupported = true;
let usuariosGpsColsSupported = true;
let vehiculosExtendedSelectSupported = true;
let vehiculosCoreColsSupported = true;
let viajesExtendedSelectSupported = true;
let viajesCoreColsSupported = true;
let soporteExtendedSelectSupported = true;

function getUsuariosSelectCols(includePassword = false): '*' {
  if (!usuariosCoreColsSupported) return USUARIOS_SAFE_FALLBACK_COLS;
  const ext = usuariosExtendedSelectSupported ? USUARIOS_PROFILE_COLS : USUARIOS_CORE_COLS;
  let base = usuariosAdmissionColsSupported
    ? `${ext}, verificado_admin, estado_documentos`
    : ext;
  if (usuariosAliasColsSupported) {
    base = `${base}, estado_verificacion, es_conductor` as '*';
  }
  if (usuariosVehicleDateColsSupported) {
    base = `${base}, soat_vencimiento, tecno_vencimiento, licencia_vencimiento` as '*';
  }
  return (includePassword && usuariosPasswordColSupported ? `${base}, password_hash` : base) as '*';
}

function isMissingAdmissionColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('verificado_admin') || msg.includes('estado_documentos');
}

function isMissingUsuarioAliasColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('estado_verificacion') || msg.includes('es_conductor');
}

function isAccountStatusCheckConstraintError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('23514') || msg.includes('account_status') && msg.includes('check constraint');
}

const driverWorkOverrideMap = new Map<string, AccountStatus>();

function isMissingUsuarioVehicleDateColError(
  err: { message?: string; code?: string } | null
): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('soat_vencimiento') ||
    msg.includes('tecno_vencimiento') ||
    msg.includes('licencia_vencimiento')
  );
}

function resolveEsConductorFlag(
  row: {
    es_conductor?: boolean | null;
    role?: string | null;
    active_plate?: string | null;
    estado_conductor?: string | null;
  },
  hasVehicle = false
): boolean {
  if (typeof row.es_conductor === 'boolean') return row.es_conductor;
  const roleNorm = String(row.role || '').trim().toLowerCase();
  if (roleNorm === 'driver' || roleNorm === 'both') return true;
  if (hasVehicle) return true;
  if ((row.active_plate || '').trim().length > 0) return true;
  return row.estado_conductor === 'APROBADO';
}

function getVehiculosSelectCols(): '*' {
  if (!vehiculosCoreColsSupported) return VEHICULOS_SAFE_FALLBACK_COLS;
  return vehiculosExtendedSelectSupported ? VEHICULOS_EXT_COLS : VEHICULOS_CORE_COLS;
}

function getViajesSelectCols(): '*' {
  if (!viajesCoreColsSupported) return VIAJES_SAFE_FALLBACK_COLS;
  return viajesExtendedSelectSupported ? VIAJES_EXT_COLS : VIAJES_CORE_COLS;
}

function getSoporteSelectCols(): '*' {
  return soporteExtendedSelectSupported ? SOPORTE_FULL_COLS : SOPORTE_CORE_COLS;
}

function isMissingColumnSelectError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('42703') || msg.includes('pgrst204') || msg.includes('does not exist');
}

export interface UsuarioRow {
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
  foto_perfil_path: string;
  cedula_frente_path?: string;
  selfie_con_cedula_path?: string;
  plate_photo_path?: string;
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
  reviewed_by: string;
  reviewed_at: string | null;
  documentos_subidos?: KycDocType[];
  documentos_pendientes?: KycDocType[];
  documentos_en_revision?: KycDocType[];
  acepto_terminos?: boolean;
  fecha_aceptacion_terminos?: string | null;
  password_hash?: string | null;
  rating_avg?: number;
  calificacion_promedio?: number;
  total_calificaciones?: number;
  total_viajes_completados?: number;
  is_blocked?: boolean;
  bloqueado?: boolean;
  created_at: string;
  updated_at: string;
}

export interface VehiculoRow {
  plate: string;
  placa?: string;
  driver_uid: string;
  usuario_id?: string;
  driver_name: string;
  driver_photo: string;
  driver_badge_code: string;
  vehicle_type?: VehicleType;
  tipo_vehiculo?: VehicleType;
  moto_brand: string;
  marca?: string;
  moto_model: string;
  modelo?: string;
  moto_color: string;
  color?: string;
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
  cedula_frente_path: string;
  cedula_reverso_path: string;
  licencia_path: string;
  licencia_conduccion_url?: string | null;
  licencia_vencimiento?: string | null;
  soat_path: string;
  soat_vencimiento?: string | null;
  tecnomecanica_vencimiento?: string | null;
  tecno_vencimiento?: string | null;
  tarjeta_propiedad_path: string;
  selfie_con_cedula_path: string;
  plate_photo_path?: string;
  foto_vehiculo_path?: string;
  documentos_subidos?: KycDocType[];
  documentos_pendientes?: KycDocType[];
  created_at: string;
  updated_at: string;
}

export interface ViajeRow extends ViajeGpsDbColumns {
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
  vehicle_type?: VehicleType;
  moto_brand: string;
  moto_model: string;
  moto_color: string;
  base_fare: number;
  rate_per_minute: number;
  rate_per_km?: number;
  minimum_fare?: number;
  night_surcharge?: number;
  night_surcharge_applied?: number;
  status: RideStatus;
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
  reviewed_at: string | null;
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
  hora_inicio?: string | null;
  gps_fin_lat?: number | null;
  gps_fin_lng?: number | null;
  hora_fin?: string | null;
  conductor_uid?: string;
  estado?: string;
}

export interface CalificacionRow {
  id?: number;
  viaje_id: string;
  evaluador_uid: string;
  evaluado_uid: string;
  evaluador_id?: string;
  evaluado_id?: string;
  evaluador_nombre?: string;
  evaluador_rol?: 'passenger' | 'driver';
  estrellas: number;
  etiquetas?: string[];
  comentario: string;
  fecha?: string;
  created_at?: string;
}

export type TransactionStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR';

export interface PagoWompiRow {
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
  estado: TransactionStatus;
  webhook_verificado: boolean;
  aplicado_en_plataforma: boolean;
  fecha_creacion: string;
  fecha_actualizacion: string;
  fecha_aprobacion: string | null;
}

export interface OtpRow {
  id: number;
  uid: string;
  phone: string;
  code_hash: string;
  salt: string;
  expires_at: string;
  verified: boolean;
  verified_at: string | null;
  attempts: number;
  created_at: string;
}

function throwIfError(err: { message: string } | null, context: string): void {
  if (err) {
    console.error(`[Supabase:${context}]`, err.message);
    throw new Error(`Error de base de datos (${context}): ${err.message}`);
  }
}

export function generateBadgeCode(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = (clean.slice(-4) || '1024').padStart(4, '0');
  return `MT-${suffix}`;
}

export function isValidLiveImageDataUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  if (val.length < 200 || val.length > 900_000) return false;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

function parseImageDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string; ext: string } {
  const match = /^data:(image\/(jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('Formato de fotografía inválido.');
  }
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const ext = match[2] === 'png' ? 'png' : match[2] === 'webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(match[3], 'base64');
  if (buffer.length < 100 || buffer.length > 5 * 1024 * 1024) {
    throw new Error('Tamaño de fotografía fuera de rango permitido.');
  }
  return { buffer, mimeType, ext };
}

const STORAGE_BASENAME_TO_DOC: Record<string, KycDocType> = {
  profile_live: 'profile_live',
  foto_perfil: 'profile_live',
  perfil: 'profile_live',
  profile: 'profile_live',
  cedula_front: 'cedula_front',
  cedula_frente: 'cedula_front',
  cedula: 'cedula_front',
  cedula_back: 'cedula_back',
  cedula_reverso: 'cedula_back',
  driver_license: 'driver_license',
  licencia: 'driver_license',
  soat: 'soat',
  property_card: 'property_card',
  tarjeta_propiedad: 'property_card',
  selfie_with_id: 'selfie_with_id',
  selfie_con_cedula: 'selfie_with_id',
  selfie: 'selfie_with_id',
  plate_photo: 'plate_photo',
  placa: 'plate_photo',
  plate: 'plate_photo',
  vehicle_photo: 'vehicle_photo',
  foto_vehiculo: 'vehicle_photo',
  foto_moto: 'vehicle_photo',
  vehiculo: 'vehicle_photo',
};

const VEHICLE_SPECIFIC_DOC_TYPES: readonly KycDocType[] = [
  'plate_photo',
  'property_card',
  'soat',
  'vehicle_photo',
];

function resolveDocTypeFromFileName(fileName: string): KycDocType | null {
  const base = fileName.replace(/\.[^.]+$/, '').trim().toLowerCase();
  if ((ALL_KYC_DOC_TYPES as readonly string[]).includes(base)) {
    return base as KycDocType;
  }
  return STORAGE_BASENAME_TO_DOC[base] || null;
}

function getPathVehicleFolder(objectPath: string | null | undefined, uid: string): VehicleType | null {
  if (!objectPath || !objectPath.startsWith(`${uid}/`)) return null;
  const rel = objectPath.slice(uid.length + 1);
  const parts = rel.split('/');
  if (parts.length < 2) return null;
  const folder = parts[0].trim().toLowerCase();
  if (folder === 'moto' || folder === 'carro' || folder === 'taxi') {
    return folder;
  }
  return null;
}

export async function uploadKycPhotosToBucket(
  uid: string,
  photos: Partial<Record<KycDocType, unknown>>,
  vehicleType?: VehicleType | string
): Promise<Partial<Record<KycDocType, string>>> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error('UID inválido para almacenamiento.');
  }
  const sb = getSupabaseAdmin();
  const uploadedPaths: Partial<Record<KycDocType, string>> = {};
  const rawType = String(vehicleType || 'moto').trim().toLowerCase();
  const cleanVehType: VehicleType =
    rawType === 'carro' || rawType === 'taxi' || rawType === 'moto' ? rawType : 'moto';

  // Inspect existing files in root and THIS vehicle's subfolder so replacing a doc cleans up older extensions without touching other vehicles
  const [rootListRes, subListRes] = await Promise.all([
    sb.storage.from(KYC_BUCKET_NAME).list(uid, { limit: 100 }),
    sb.storage.from(KYC_BUCKET_NAME).list(`${uid}/${cleanVehType}`, { limit: 50 }).catch(() => ({ data: [] })),
  ]);
  const existingFiles = [
    ...((rootListRes.data || []) as Array<{ name?: string }>).map((f) => ({ ...f, folder: '' })),
    ...(((subListRes as { data?: Array<{ name?: string }> }).data || []) as Array<{ name?: string }>).map((f) => ({
      ...f,
      folder: cleanVehType,
    })),
  ];

  for (const docType of ALL_KYC_DOC_TYPES) {
    const raw = photos[docType];
    if (!isValidLiveImageDataUrl(raw)) continue;
    const { buffer, mimeType, ext } = parseImageDataUrl(raw);
    const isVehDoc = VEHICLE_SPECIFIC_DOC_TYPES.includes(docType);
    const objectPath = isVehDoc ? `${uid}/${cleanVehType}/${docType}.${ext}` : `${uid}/${docType}.${ext}`;

    const stalePaths = existingFiles
      .map((f) => ({ name: f.name || '', folder: f.folder }))
      .filter((item) => {
        if (!item.name) return false;
        const resolved = resolveDocTypeFromFileName(item.name);
        if (resolved !== docType) return false;
        // For vehicle-specific docs, only delete stale extensions inside this exact vehicle category folder
        if (isVehDoc && item.folder !== cleanVehType) return false;
        const fullExistingPath = item.folder ? `${uid}/${item.folder}/${item.name}` : `${uid}/${item.name}`;
        return fullExistingPath !== objectPath;
      })
      .map((item) => (item.folder ? `${uid}/${item.folder}/${item.name}` : `${uid}/${item.name}`));

    if (stalePaths.length > 0) {
      await sb.storage.from(KYC_BUCKET_NAME).remove(stalePaths).catch(() => undefined);
    }

    const { error } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .upload(objectPath, buffer, {
        contentType: mimeType,
        upsert: true,
        cacheControl: '0',
      });
    throwIfError(error, `storage.upload:${docType}`);
    uploadedPaths[docType] = objectPath;
  }

  return uploadedPaths;
}

export async function listUserKycSignedUrlsFull(uid: string): Promise<{
  photos: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
  vehicles: VehicleDossierRecord[];
}> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error('UID inválido.');
  }
  const sb = getSupabaseAdmin();

  // Strict isolation: check user role first. Passengers never have vehicles in vehiculos_documentos.
  let userRes = await sb.from('usuarios').select('role, active_plate, ' + KYC_USER_PATH_COLS).eq('uid', uid).maybeSingle();
  if (userRes.error && isMissingColumnSelectError(userRes.error)) {
    userRes = await sb.from('usuarios').select('uid, role, active_plate').eq('uid', uid).maybeSingle();
  }
  const u = userRes.data as (UsuarioRow & { role?: string }) | null;
  const isPassenger = String(u?.role || '').trim().toLowerCase() === 'passenger';

  let vehRows: VehiculoRow[] = [];
  if (!isPassenger) {
    let vehListRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('driver_uid', uid)
      .order('updated_at', { ascending: false })
      .limit(50);
    if (vehListRes.error && isMissingColumnSelectError(vehListRes.error)) {
      vehiculosExtendedSelectSupported = false;
      vehListRes = await sb
        .from('vehiculos_documentos')
        .select(VEHICULOS_CORE_COLS)
        .eq('driver_uid', uid)
        .order('updated_at', { ascending: false })
        .limit(50);
      if (vehListRes.error && isMissingColumnSelectError(vehListRes.error)) {
        vehiculosCoreColsSupported = false;
        vehListRes = await sb
          .from('vehiculos_documentos')
          .select(VEHICULOS_SAFE_FALLBACK_COLS)
          .eq('driver_uid', uid)
          .order('updated_at', { ascending: false })
          .limit(50);
      }
    }
    vehRows = ((vehListRes.data as VehiculoRow[]) || []).filter((r) => r.driver_uid === uid);
    if (vehRows.length > 0) {
      await hydrateVehiculoLicenseMeta(vehRows);
    }
  }

  const rootListRes = await sb.storage.from(KYC_BUCKET_NAME).list(uid, { limit: 100 });

  const pathByDocType = new Map<KycDocType, string>();
  const storageMetaByPath = new Map<string, { name: string; folder: string; updatedAt: string | null | undefined }>();
  const folderDocPathMap = new Map<string, Map<KycDocType, string>>();

  // Discover subfolders under uid/ (e.g. moto, carro, taxi)
  const subFolders: string[] = [];
  if (rootListRes.data && Array.isArray(rootListRes.data)) {
    for (const item of rootListRes.data) {
      const name = String(item.name || '').trim();
      if (!name || name === '.emptyFolderPlaceholder' || name.startsWith('.')) continue;
      if (!item.id && !item.metadata) {
        subFolders.push(name);
      }
    }
  }
  for (const t of ['moto', 'carro', 'taxi']) {
    if (!subFolders.includes(t)) subFolders.push(t);
  }

  const subLists = await Promise.all(
    subFolders.map((sub) =>
      sb.storage
        .from(KYC_BUCKET_NAME)
        .list(`${uid}/${sub}`, { limit: 50 })
        .then((res) => ({ sub, data: res.data || [] }))
        .catch(() => ({ sub, data: [] }))
    )
  );

  const allFileObjects: Array<{
    name: string;
    folder: string;
    updated_at?: string | null;
    created_at?: string | null;
  }> = [];

  if (rootListRes.data && Array.isArray(rootListRes.data)) {
    for (const f of rootListRes.data) {
      if (f.name && f.name !== '.emptyFolderPlaceholder' && (f.id || f.metadata)) {
        allFileObjects.push({
          name: f.name,
          folder: '',
          updated_at: f.updated_at,
          created_at: f.created_at,
        });
      }
    }
  }
  for (const sl of subLists) {
    if (Array.isArray(sl.data)) {
      for (const f of sl.data) {
        if (f.name && f.name !== '.emptyFolderPlaceholder') {
          allFileObjects.push({
            name: f.name,
            folder: sl.sub,
            updated_at: f.updated_at,
            created_at: f.created_at,
          });
        }
      }
    }
  }

  const sortedFiles = allFileObjects.sort((a, b) => {
    const aTime = Date.parse(String(a.updated_at || a.created_at || '')) || 0;
    const bTime = Date.parse(String(b.updated_at || b.created_at || '')) || 0;
    return bTime - aTime;
  });

  for (const fileObj of sortedFiles) {
    const fileName = String(fileObj.name || '').trim();
    if (!fileName) continue;
    const folder = fileObj.folder ? fileObj.folder.trim().toLowerCase() : '';
    const fullPath = folder ? `${uid}/${folder}/${fileName}` : `${uid}/${fileName}`;
    storageMetaByPath.set(fullPath, {
      name: fileName,
      folder,
      updatedAt: (fileObj.updated_at || fileObj.created_at || null) as string | null,
    });
    const resolvedDoc = resolveDocTypeFromFileName(fileName);
    if (resolvedDoc) {
      if (!folderDocPathMap.has(folder)) {
        folderDocPathMap.set(folder, new Map<KycDocType, string>());
      }
      const fMap = folderDocPathMap.get(folder)!;
      if (!fMap.has(resolvedDoc)) {
        fMap.set(resolvedDoc, fullPath);
      }
      if (!pathByDocType.has(resolvedDoc)) {
        pathByDocType.set(resolvedDoc, fullPath);
      }
    }
  }

  // Identity / user-level DB path columns
  if (u?.foto_perfil_path && !pathByDocType.has('profile_live')) {
    pathByDocType.set('profile_live', u.foto_perfil_path);
  }
  if (u?.cedula_frente_path && !pathByDocType.has('cedula_front')) {
    pathByDocType.set('cedula_front', u.cedula_frente_path);
  }
  if (u?.selfie_con_cedula_path && !pathByDocType.has('selfie_with_id')) {
    pathByDocType.set('selfie_with_id', u.selfie_con_cedula_path);
  }
  if (u?.plate_photo_path && !pathByDocType.has('plate_photo')) {
    pathByDocType.set('plate_photo', u.plate_photo_path);
  }

  const activePlateUpper = (u?.active_plate || '').trim().toUpperCase();
  const primaryVeh =
    vehRows.find((r) => r.plate.toUpperCase() === activePlateUpper) || vehRows[0] || null;

  const extraVehicleDbPaths = new Set<string>();
  for (const veh of vehRows) {
    for (const col of Object.values(DOC_PATH_COLUMN) as Array<keyof VehiculoRow>) {
      const p = veh[col];
      if (typeof p === 'string' && p && p.startsWith(`${uid}/`)) {
        extraVehicleDbPaths.add(p);
      }
    }
  }

  if (primaryVeh) {
    const primaryType = resolveVehicleType({
      vehicleType: primaryVeh.vehicle_type || vehiculoTypeFallbackMap.get(primaryVeh.plate),
      motoBrand: primaryVeh.moto_brand,
      motoModel: primaryVeh.moto_model,
      motoColor: primaryVeh.moto_color,
      plate: primaryVeh.plate,
    });
    const primaryFolderMap = folderDocPathMap.get(primaryType);
    for (const dt of VEHICLE_SPECIFIC_DOC_TYPES) {
      const folderPath = primaryFolderMap?.get(dt);
      const col = DOC_PATH_COLUMN[dt];
      const dbPath = col && typeof primaryVeh[col] === 'string' ? (primaryVeh[col] as string) : '';
      if (folderPath) {
        pathByDocType.set(dt, folderPath);
      } else if (dbPath && dbPath.startsWith(`${uid}/`)) {
        pathByDocType.set(dt, dbPath);
      }
    }
    for (const [docType, col] of Object.entries(DOC_PATH_COLUMN) as Array<[KycDocType, keyof VehiculoRow]>) {
      if (VEHICLE_SPECIFIC_DOC_TYPES.includes(docType)) continue;
      const p = primaryVeh[col];
      if (typeof p === 'string' && p && !pathByDocType.has(docType)) {
        pathByDocType.set(docType, p);
      }
    }
  }

  // Record detected docs in fallback cache so listing stays in sync
  userStorageDocFallbackMap.set(uid, Array.from(pathByDocType.keys()));

  const allUniquePaths = Array.from(
    new Set<string>([
      ...Array.from(storageMetaByPath.keys()),
      ...Array.from(pathByDocType.values()),
      ...Array.from(extraVehicleDbPaths),
    ])
  );

  const signedByPath = new Map<string, string>();
  if (allUniquePaths.length > 0) {
    const { data: signedList, error: signErr } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .createSignedUrls(allUniquePaths, 600);

    if (!signErr && Array.isArray(signedList)) {
      allUniquePaths.forEach((p, idx) => {
        const byPath = signedList.find((item) => item?.path === p && item?.signedUrl);
        const item = byPath || signedList[idx];
        if (item?.signedUrl) {
          signedByPath.set(p, item.signedUrl);
        }
      });
    }

    const missingUrlPaths = allUniquePaths.filter((p) => !signedByPath.has(p));
    if (missingUrlPaths.length > 0) {
      const individualResults = await Promise.allSettled(
        missingUrlPaths.map(async (p) => {
          const res = await sb.storage.from(KYC_BUCKET_NAME).createSignedUrl(p, 600);
          return { path: p, signedUrl: res.data?.signedUrl || '' };
        })
      );
      for (const r of individualResults) {
        if (r.status === 'fulfilled' && r.value.signedUrl) {
          signedByPath.set(r.value.path, r.value.signedUrl);
        }
      }
    }
  }

  const photos: Partial<Record<KycDocType, string>> = {};
  for (const [docType, p] of pathByDocType.entries()) {
    const url = signedByPath.get(p);
    if (url) {
      photos[docType] = url;
    }
  }

  const storageFiles: KycStorageFileEntry[] = [];
  for (const p of allUniquePaths) {
    const signedUrl = signedByPath.get(p);
    if (!signedUrl) continue;
    const meta = storageMetaByPath.get(p);
    const fileName = meta?.name || p.split('/').pop() || p;
    const docType = resolveDocTypeFromFileName(fileName);
    storageFiles.push({
      name: fileName,
      path: p,
      docType,
      label: docType ? DOC_LABELS_ES[docType] : fileName,
      signedUrl,
      updatedAt: meta?.updatedAt ?? null,
    });
  }

  // Build strict per-vehicle dossiers reading from {uid}/{tipo_vehiculo}/ + vehiculos_documentos row
  const rootFilesMap = folderDocPathMap.get('');
  const vehicles: VehicleDossierRecord[] = isPassenger
    ? []
    : vehRows.map((veh) => {
        const vType = resolveVehicleType({
          vehicleType: veh.vehicle_type || vehiculoTypeFallbackMap.get(veh.plate),
          motoBrand: veh.moto_brand,
          motoModel: veh.moto_model,
          motoColor: veh.moto_color,
          plate: veh.plate,
        });
        const fb = vehiculoDossierMetaFallbackMap.get(veh.plate);
        const typeFolderMap = folderDocPathMap.get(vType);

        const resolveVehDocPath = (docType: KycDocType, dbColVal?: string | null): string => {
          const fromTypeFolder = typeFolderMap?.get(docType);
          if (fromTypeFolder) return fromTypeFolder;
          const cleanDbVal = typeof dbColVal === 'string' && dbColVal.startsWith(`${uid}/`) ? dbColVal : '';
          if (cleanDbVal) {
            const pathFolder = getPathVehicleFolder(cleanDbVal, uid);
            // Strictly reject paths belonging to a different vehicle category folder
            if (!pathFolder || pathFolder === vType) {
              return cleanDbVal;
            }
          }
          if (vehRows.length === 1 && !VEHICLE_SPECIFIC_DOC_TYPES.includes(docType)) {
            return rootFilesMap?.get(docType) || '';
          }
          if (vehRows.length === 1) {
            const rootFallback = rootFilesMap?.get(docType);
            if (rootFallback) return rootFallback;
          }
          return '';
        };

        const resolveLicenseDocPath = (): string => {
          const fromTypeFolder = typeFolderMap?.get('driver_license');
          if (fromTypeFolder) return fromTypeFolder;
          if (veh.licencia_path && veh.licencia_path.startsWith(`${uid}/`)) {
            return veh.licencia_path;
          }
          return rootFilesMap?.get('driver_license') || pathByDocType.get('driver_license') || '';
        };

        const vehiclePhotoPath = resolveVehDocPath(
          'vehicle_photo',
          veh.foto_vehiculo_path || fb?.fotoVehiculoPath
        );
        const platePhotoPath = resolveVehDocPath('plate_photo', veh.plate_photo_path);
        const propertyCardPath = resolveVehDocPath('property_card', veh.tarjeta_propiedad_path);
        const soatPath = resolveVehDocPath('soat', veh.soat_path);
        const driverLicensePath = resolveLicenseDocPath();

        return {
          plate: veh.plate,
          vehicleType: vType,
          motoBrand: veh.moto_brand || '',
          motoModel: veh.moto_model || '',
          motoColor: veh.moto_color || '',
          verificationStatus: veh.verification_status,
          isAvailable: Boolean(veh.is_available),
          isBlocked: Boolean(veh.is_blocked),
          isActivePlate:
            Boolean(activePlateUpper && veh.plate.toUpperCase() === activePlateUpper) ||
            vehRows.length === 1,
          soatVencimiento:
            normalizeLicenseExpiryDate(veh.soat_vencimiento) || fb?.soatVencimiento || null,
          tecnomecanicaVencimiento:
            normalizeLicenseExpiryDate(veh.tecnomecanica_vencimiento) ||
            fb?.tecnomecanicaVencimiento ||
            null,
          licenciaVencimiento:
            normalizeLicenseExpiryDate(veh.licencia_vencimiento) || fb?.licenciaVencimiento || null,
          fotoVehiculoPath: vehiclePhotoPath || '',
          docs: {
            vehicle_photo: vehiclePhotoPath ? signedByPath.get(vehiclePhotoPath) : undefined,
            plate_photo: platePhotoPath ? signedByPath.get(platePhotoPath) : undefined,
            property_card: propertyCardPath ? signedByPath.get(propertyCardPath) : undefined,
            soat: soatPath ? signedByPath.get(soatPath) : undefined,
            driver_license: driverLicensePath ? signedByPath.get(driverLicensePath) : undefined,
          },
          docPaths: {
            vehicle_photo: vehiclePhotoPath || undefined,
            plate_photo: platePhotoPath || undefined,
            property_card: propertyCardPath || undefined,
            soat: soatPath || undefined,
            driver_license: driverLicensePath || undefined,
          },
        };
      });

  return { photos, storageFiles, vehicles };
}

export async function listUserKycSignedUrls(
  uid: string
): Promise<Partial<Record<KycDocType, string>>> {
  const full = await listUserKycSignedUrlsFull(uid);
  return full.photos;
}

export async function getSingleKycSignedUrl(
  uid: string,
  docType: KycDocType
): Promise<{ docType: KycDocType; imageDataUrl: string; capturedAt: string } | null> {
  const all = await listUserKycSignedUrls(uid);
  const url = all[docType];
  if (!url) return null;
  return {
    docType,
    imageDataUrl: url,
    capturedAt: new Date().toISOString(),
  };
}

// ============================================================================
// OTP Verification (otp_verificaciones)
// ============================================================================
export async function upsertOtpVerification(
  uid: string,
  phone: string,
  codeHash: string,
  salt: string,
  expiresAtIso: string
): Promise<void> {
  const sb = getSupabaseAdmin();
  const { error } = await sb.from('otp_verificaciones').upsert(
    {
      uid,
      phone,
      code_hash: codeHash,
      salt,
      expires_at: expiresAtIso,
      verified: false,
      verified_at: null,
      attempts: 0,
      created_at: new Date().toISOString(),
    },
    { onConflict: 'uid,phone' }
  );
  throwIfError(error, 'otp.upsert');
}

export async function findOtpVerification(uid: string, phone: string): Promise<OtpRow | null> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('otp_verificaciones')
    .select(OTP_VERIFICACIONES_COLS)
    .eq('uid', uid)
    .eq('phone', phone)
    .maybeSingle();
  throwIfError(error, 'otp.find');
  return (data as OtpRow | null) ?? null;
}

export async function incrementOtpAttempts(id: number, currentAttempts: number): Promise<void> {
  const sb = getSupabaseAdmin();
  const { error } = await sb
    .from('otp_verificaciones')
    .update({ attempts: currentAttempts + 1 })
    .eq('id', id);
  throwIfError(error, 'otp.attempts');
}

export async function markOtpVerified(id: number, verifiedAtIso: string): Promise<void> {
  const sb = getSupabaseAdmin();
  const { error } = await sb
    .from('otp_verificaciones')
    .update({ verified: true, verified_at: verifiedAtIso })
    .eq('id', id);
  throwIfError(error, 'otp.verify');
}

// ============================================================================
// Users & Vehicles/Documents (usuarios + vehiculos_documentos)
// ============================================================================
const provisionalPermissionFallbackMap = new Map<string, string | null>();
const actualizadoParaRevisionFallbackMap = new Map<string, boolean>();
const pendingReviewDocsFallbackMap = new Map<string, KycDocType[]>();
const userStorageDocFallbackMap = new Map<string, KycDocType[]>();
const userExtraPathFallbackMap = new Map<
  string,
  { cedulaFrentePath?: string; selfieWithIdPath?: string; platePhotoPath?: string }
>();

interface SplitAccountStatusRecord {
  estado_pasajero: PassengerAccountStatus;
  estado_conductor: DriverAccountStatus;
  updated_at?: string;
}
const splitStatusFallbackMap = new Map<string, SplitAccountStatusRecord>();
const splitStatusMissingCache = new Map<string, number>();
const SPLIT_STATUS_MISSING_TTL_MS = 5 * 60_000;

function isMissingSplitStatusColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('estado_pasajero') ||
    msg.includes('estado_conductor') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

async function saveSplitStatusFallback(
  uid: string,
  passengerStatus: PassengerAccountStatus,
  driverStatus: DriverAccountStatus
): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
  const record: SplitAccountStatusRecord = {
    estado_pasajero: passengerStatus,
    estado_conductor: driverStatus,
    updated_at: new Date().toISOString(),
  };
  splitStatusFallbackMap.set(uid, record);
  splitStatusMissingCache.delete(uid);
  try {
    const sb = getSupabaseAdmin();
    await sb.storage
      .from(KYC_BUCKET_NAME)
      .upload(`_status/${uid}.json`, Buffer.from(JSON.stringify(record), 'utf8'), {
        contentType: 'application/json',
        upsert: true,
        cacheControl: '0',
      });
  } catch {
    // Keep memory map if storage fails transiently
  }
}

async function readSplitStatusFallback(uid: string): Promise<SplitAccountStatusRecord | null> {
  const mem = splitStatusFallbackMap.get(uid);
  if (mem) return mem;
  const missingAt = splitStatusMissingCache.get(uid);
  if (missingAt && Date.now() - missingAt < SPLIT_STATUS_MISSING_TTL_MS) {
    return null;
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;
  try {
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.storage.from(KYC_BUCKET_NAME).download(`_status/${uid}.json`);
    if (error || !data) {
      splitStatusMissingCache.set(uid, Date.now());
      return null;
    }
    const raw = await data.text();
    const parsed = JSON.parse(raw) as Partial<SplitAccountStatusRecord>;
    if (parsed.estado_pasajero && parsed.estado_conductor) {
      const normalized: SplitAccountStatusRecord = {
        estado_pasajero: parsed.estado_pasajero === 'BLOQUEADO' ? 'BLOQUEADO' : 'ACTIVO',
        estado_conductor:
          parsed.estado_conductor === 'APROBADO' ||
          parsed.estado_conductor === 'BLOQUEADO_CONDUCTOR'
            ? parsed.estado_conductor
            : 'PENDIENTE_DOCUMENTOS',
        updated_at: parsed.updated_at,
      };
      splitStatusFallbackMap.set(uid, normalized);
      splitStatusMissingCache.delete(uid);
      return normalized;
    }
    splitStatusMissingCache.set(uid, Date.now());
  } catch {
    splitStatusMissingCache.set(uid, Date.now());
    return null;
  }
  return null;
}

function attachSplitStatusSync(row: UsuarioRow): UsuarioRow {
  const mem = splitStatusFallbackMap.get(row.uid);
  const estado_pasajero = resolvePassengerStatus({
    passengerStatus: row.estado_pasajero || mem?.estado_pasajero || null,
    accountStatus: row.account_status,
    role: row.role,
  });
  const estado_conductor = resolveDriverStatus({
    driverStatus: row.estado_conductor || mem?.estado_conductor || null,
    accountStatus: row.account_status,
    role: row.role,
  });
  return {
    ...row,
    estado_pasajero,
    estado_conductor,
  };
}

async function hydrateSplitStatusesFromStorage(rows: UsuarioRow[]): Promise<void> {
  const needsHydration = rows.filter(
    (r) => (!r.estado_pasajero || !r.estado_conductor) && !splitStatusFallbackMap.has(r.uid)
  );
  if (needsHydration.length === 0) return;
  try {
    const sb = getSupabaseAdmin();
    const { data: files } = await sb.storage.from(KYC_BUCKET_NAME).list('_status', { limit: 1000 });
    if (!Array.isArray(files) || files.length === 0) return;
    const existingJsonUids = new Set(
      files
        .map((f) => String(f.name || ''))
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.replace(/\.json$/i, ''))
    );
    const toDownload = needsHydration.filter((r) => existingJsonUids.has(r.uid));
    if (toDownload.length === 0) return;
    await Promise.allSettled(toDownload.slice(0, 100).map((r) => readSplitStatusFallback(r.uid)));
  } catch {
    // Ignore storage listing failure
  }
}

function isMissingProvisionalColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('permiso_provisional_hasta') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

function isMissingKycExtraColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('cedula_frente_path') ||
    msg.includes('selfie_con_cedula_path') ||
    msg.includes('plate_photo_path') ||
    msg.includes('actualizado_para_revision') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

function isMissingPendingReviewColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('documentos_en_revision') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

function parsePendingReviewDocsFromReason(reason?: string | null): KycDocType[] {
  if (!reason || typeof reason !== 'string') return [];
  const prefixMatch = reason.match(
    /^(?:Cambio en revisión por el administrador:\s*([^·]+)|Actualizado - Listo para revisión\s*\(([^)]+)\))/i
  );
  if (!prefixMatch) return [];
  const segment = (prefixMatch[1] || prefixMatch[2] || '').toLowerCase();
  const matched: KycDocType[] = [];
  for (const docType of ALL_KYC_DOC_TYPES) {
    const label = DOC_LABELS_ES[docType].toLowerCase();
    if (segment.includes(label) || segment.includes(docType.toLowerCase())) {
      matched.push(docType);
    }
  }
  return matched;
}

function resolvePendingReviewDocs(
  u: Pick<UsuarioRow, 'uid' | 'documentos_en_revision' | 'actualizado_para_revision' | 'rejection_reason'>
): KycDocType[] {
  if (Array.isArray(u.documentos_en_revision)) {
    return ALL_KYC_DOC_TYPES.filter((d) => u.documentos_en_revision!.includes(d));
  }
  if (pendingReviewDocsFallbackMap.has(u.uid)) {
    return pendingReviewDocsFallbackMap.get(u.uid) || [];
  }
  return parsePendingReviewDocsFromReason(u.rejection_reason);
}

function stripPendingReviewPrefix(reason?: string | null): string {
  if (!reason || typeof reason !== 'string') return '';
  return reason
    .replace(/^Cambio en revisión por el administrador:\s*[^·]+(?:·\s*)?/i, '')
    .replace(/^Actualizado - Listo para revisión(?:\s*\([^)]*\))?\s*(?:·|:)?\s*/i, '')
    .trim();
}

function formatPendingReviewReason(docs: KycDocType[], existingReason?: string | null): string {
  const cleanExisting = stripPendingReviewPrefix(existingReason);
  const labels = docs.map((d) => DOC_LABELS_ES[d]).join(', ');
  const base = labels
    ? `Cambio en revisión por el administrador: ${labels}`
    : 'Cambio en revisión por el administrador';
  return (cleanExisting ? `${base} · ${cleanExisting}` : base).slice(0, 240);
}

const SPANISH_MONTH_INDEX: Record<string, number> = {
  ene: 0,
  feb: 1,
  mar: 2,
  abr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  ago: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dic: 11,
};

function parseProvisionalReasonFallback(reason?: string | null): string | null {
  if (!reason || typeof reason !== 'string') return null;
  const match = reason.match(/permiso provisional hasta\s+(\d{1,2})\s+de\s+([a-záéíóú]+)\.?\s+de\s+(\d{4})/i);
  if (!match) return null;
  const day = Number(match[1]);
  const monthKey = match[2]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.$/, '');
  const monthIdx = SPANISH_MONTH_INDEX[monthKey];
  const year = Number(match[3]);
  if (!Number.isInteger(day) || monthIdx === undefined || !Number.isInteger(year)) return null;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const iso = `${year}-${pad2(monthIdx + 1)}-${pad2(day)}T23:59:59-05:00`;
  const parsedMs = Date.parse(iso);
  return Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;
}

function resolveUsuarioProvisionalUntil(u: UsuarioRow): string | null {
  if ('permiso_provisional_hasta' in u) {
    return u.permiso_provisional_hasta ?? null;
  }
  if (provisionalPermissionFallbackMap.has(u.uid)) {
    return provisionalPermissionFallbackMap.get(u.uid) ?? null;
  }
  if (u.account_status === 'PENDIENTE_VERIFICACION') {
    return parseProvisionalReasonFallback(u.rejection_reason);
  }
  return null;
}

function resolveVehiculoProvisionalUntil(v: VehiculoRow): string | null {
  if ('permiso_provisional_hasta' in v) {
    return v.permiso_provisional_hasta ?? null;
  }
  return provisionalPermissionFallbackMap.get(v.driver_uid) ?? null;
}

function parseProvisionalDeadlineIso(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T23:59:59-05:00`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function normalizeSearchText(raw: string): string {
  return (raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function firstInitialNormalized(name: string): string {
  const clean = normalizeSearchText(name);
  const first = clean.charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : '';
}

export function sanitizeUsuarioRow(row: UsuarioRow): UsuarioRow {
  const { password_hash: _omitted, ...safeRow } = row;
  return safeRow;
}

const passwordHashFallbackMap = new Map<string, string>();

export function normalizeColombianPhone10(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (/^3\d{9}$/.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith('57') && /^3\d{9}$/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0') && /^3\d{9}$/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  return '';
}

export function hashPasswordScrypt(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(plainPassword: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derivedBuf = crypto.scryptSync(plainPassword, salt, expectedBuf.length);
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

function isMissingPasswordHashColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('password_hash');
}

async function saveUserPasswordHashFallback(
  uid: string,
  phone10: string,
  passwordHash: string
): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
  passwordHashFallbackMap.set(uid, passwordHash);
  try {
    const sb = getSupabaseAdmin();
    const payload = Buffer.from(
      JSON.stringify({
        uid,
        phone: phone10,
        password_hash: passwordHash,
        updated_at: new Date().toISOString(),
      }),
      'utf8'
    );
    await sb.storage.from(KYC_BUCKET_NAME).upload(`_auth/${uid}.json`, payload, {
      contentType: 'application/json',
      upsert: true,
      cacheControl: '0',
    });
  } catch {
    // Keep in-memory fallback map if storage write fails transiently
  }
}

async function readUserPasswordHashFallback(uid: string): Promise<string | null> {
  const mem = passwordHashFallbackMap.get(uid);
  if (mem) return mem;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return null;
  try {
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.storage.from(KYC_BUCKET_NAME).download(`_auth/${uid}.json`);
    if (error || !data) return null;
    const rawText = await data.text();
    const parsed = JSON.parse(rawText) as { password_hash?: string };
    if (typeof parsed.password_hash === 'string' && parsed.password_hash.startsWith('scrypt$')) {
      passwordHashFallbackMap.set(uid, parsed.password_hash);
      return parsed.password_hash;
    }
  } catch {
    return null;
  }
  return null;
}

export async function findUsuarioByPhoneForAuth(rawPhone: string): Promise<{
  usuario: UsuarioRow;
  passwordHash: string | null;
} | null> {
  const phone10 = normalizeColombianPhone10(rawPhone);
  if (!phone10) return null;
  const sb = getSupabaseAdmin();
  const phoneUid = `tel_57_${phone10}`;

  const runPhoneLookup = (cols: '*') =>
    sb
      .from('usuarios')
      .select(cols)
      .or(`uid.eq.${phoneUid},phone.eq.${phone10},phone.eq.57${phone10},phone.eq.+57${phone10}`)
      .order('updated_at', { ascending: false })
      .limit(10);

  let { data, error } = await runPhoneLookup(getUsuariosSelectCols(true));
  for (let retry = 0; retry < 5 && error && isMissingColumnSelectError(error); retry += 1) {
    if (isMissingPasswordHashColError(error) && usuariosPasswordColSupported) {
      usuariosPasswordColSupported = false;
    } else if (isMissingUsuarioVehicleDateColError(error) && usuariosVehicleDateColsSupported) {
      usuariosVehicleDateColsSupported = false;
    } else if (isMissingUsuarioAliasColError(error) && usuariosAliasColsSupported) {
      usuariosAliasColsSupported = false;
    } else if (isMissingAdmissionColumnError(error) && usuariosAdmissionColsSupported) {
      usuariosAdmissionColsSupported = false;
    } else if (usuariosExtendedSelectSupported) {
      usuariosExtendedSelectSupported = false;
    } else if (usuariosCoreColsSupported) {
      usuariosCoreColsSupported = false;
    } else {
      break;
    }
    ({ data, error } = await runPhoneLookup(getUsuariosSelectCols(true)));
  }
  if (error && isMissingColumnSelectError(error)) {
    usuariosExtendedSelectSupported = false;
    usuariosCoreColsSupported = false;
    ({ data, error } = await runPhoneLookup('*'));
  }
  throwIfError(error, 'usuarios.findByPhone');

  let candidates = ((data as UsuarioRow[]) || []).filter(
    (r) => r.uid === phoneUid || normalizeColombianPhone10(r.phone) === phone10
  );

  if (candidates.length === 0) {
    const suffix = phone10.slice(-7);
    let { data: fuzzyData, error: fuzzyErr } = await sb
      .from('usuarios')
      .select(getUsuariosSelectCols(false))
      .ilike('phone', `%${suffix}%`)
      .limit(25);
    if (fuzzyErr && isMissingColumnSelectError(fuzzyErr)) {
      usuariosExtendedSelectSupported = false;
      usuariosCoreColsSupported = false;
      ({ data: fuzzyData } = await sb
        .from('usuarios')
        .select(USUARIOS_SAFE_FALLBACK_COLS)
        .ilike('phone', `%${suffix}%`)
        .limit(25));
    }
    candidates = ((fuzzyData as UsuarioRow[]) || []).filter(
      (r) => normalizeColombianPhone10(r.phone) === phone10
    );
  }

  if (candidates.length === 0) return null;

  // Prefer the record matching the deterministic phone UID or having a password hash
  const sorted = [...candidates].sort((a, b) => {
    const aIsTel = a.uid === phoneUid ? 1 : 0;
    const bIsTel = b.uid === phoneUid ? 1 : 0;
    if (aIsTel !== bIsTel) return bIsTel - aIsTel;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  for (const row of sorted) {
    const hash = row.password_hash || (await readUserPasswordHashFallback(row.uid));
    if (hash) {
      if (!row.estado_pasajero || !row.estado_conductor) {
        await readSplitStatusFallback(row.uid).catch(() => null);
      }
      return { usuario: attachSplitStatusSync(sanitizeUsuarioRow(row)), passwordHash: hash };
    }
  }

  if (!sorted[0].estado_pasajero || !sorted[0].estado_conductor) {
    await readSplitStatusFallback(sorted[0].uid).catch(() => null);
  }
  return { usuario: attachSplitStatusSync(sanitizeUsuarioRow(sorted[0])), passwordHash: null };
}

export async function getUsuarioByUid(uid: string): Promise<UsuarioRow | null> {
  const sb = getSupabaseAdmin();
  let { data, error } = await sb
    .from('usuarios')
    .select(getUsuariosSelectCols(false))
    .eq('uid', uid)
    .maybeSingle();
  for (let retry = 0; retry < 6 && error && isMissingColumnSelectError(error); retry += 1) {
    if (isMissingUsuarioVehicleDateColError(error) && usuariosVehicleDateColsSupported) {
      usuariosVehicleDateColsSupported = false;
    } else if (isMissingUsuarioAliasColError(error) && usuariosAliasColsSupported) {
      usuariosAliasColsSupported = false;
    } else if (isMissingAdmissionColumnError(error) && usuariosAdmissionColsSupported) {
      usuariosAdmissionColsSupported = false;
    } else if (usuariosExtendedSelectSupported) {
      usuariosExtendedSelectSupported = false;
    } else if (usuariosCoreColsSupported) {
      usuariosCoreColsSupported = false;
    } else {
      break;
    }
    ({ data, error } = await sb
      .from('usuarios')
      .select(getUsuariosSelectCols(false))
      .eq('uid', uid)
      .maybeSingle());
  }
  throwIfError(error, 'usuarios.get');
  const row = (data as UsuarioRow | null) ?? null;
  if (!row) return null;
  if (!row.estado_pasajero || !row.estado_conductor) {
    await readSplitStatusFallback(uid).catch(() => null);
  }
  const safeRow = attachSplitStatusSync(sanitizeUsuarioRow(row));
  const extraPaths = userExtraPathFallbackMap.get(uid);
  const resolvedPendingReview = resolvePendingReviewDocs(safeRow);
  const acctUpper = String(safeRow.account_status || '').trim().toUpperCase();
  const estVerUpper = String(safeRow.estado_verificacion || '').trim().toUpperCase();
  const isRejected = acctUpper === 'RECHAZADO' || Boolean(safeRow.bloqueado || safeRow.is_blocked);
  const isApprovedOrVerified =
    !isRejected &&
    (acctUpper === 'APROBADO' || estVerUpper === 'VERIFICADO' || estVerUpper === 'APROBADO');
  const isPendienteConPermiso =
    !isRejected &&
    !isApprovedOrVerified &&
    (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO');
  const isPendienteSinPermiso =
    !isRejected &&
    !isApprovedOrVerified &&
    !isPendienteConPermiso &&
    (acctUpper === 'PENDIENTE_SIN_PERMISO' || estVerUpper === 'PENDIENTE_SIN_PERMISO');

  if (isApprovedOrVerified || isPendienteConPermiso) {
    actualizadoParaRevisionFallbackMap.set(uid, false);
    pendingReviewDocsFallbackMap.set(uid, []);
  }
  const normalizedAccountStatus: AccountStatus = isApprovedOrVerified
    ? 'APROBADO'
    : isPendienteConPermiso
    ? 'PENDIENTE_CON_PERMISO'
    : isPendienteSinPermiso
    ? 'PENDIENTE_SIN_PERMISO'
    : safeRow.account_status;
  driverWorkOverrideMap.set(uid, normalizedAccountStatus);

  const normalizedRole = String(safeRow.role || '').trim().toLowerCase();
  const resolvedDriverState: DriverAccountStatus =
    isApprovedOrVerified && normalizedRole !== 'passenger'
      ? 'APROBADO'
      : safeRow.estado_conductor || 'PENDIENTE_DOCUMENTOS';
  return {
    ...safeRow,
    account_status: normalizedAccountStatus,
    estado_verificacion:
      estVerUpper === 'VERIFICADO'
        ? 'VERIFICADO'
        : isApprovedOrVerified
        ? 'APROBADO'
        : isPendienteConPermiso
        ? 'PENDIENTE_CON_PERMISO'
        : isPendienteSinPermiso
        ? 'PENDIENTE_SIN_PERMISO'
        : safeRow.estado_verificacion || safeRow.account_status,
    verificado_admin:
      isApprovedOrVerified || isPendienteConPermiso
        ? safeRow.verificado_admin === false
          ? true
          : safeRow.verificado_admin ?? true
        : safeRow.verificado_admin ?? null,
    estado_conductor: resolvedDriverState,
    es_conductor:
      isPendienteConPermiso ||
      resolveEsConductorFlag({
        ...safeRow,
        estado_conductor: resolvedDriverState,
      }),
    cedula_frente_path: safeRow.cedula_frente_path || extraPaths?.cedulaFrentePath || '',
    selfie_con_cedula_path: safeRow.selfie_con_cedula_path || extraPaths?.selfieWithIdPath || '',
    plate_photo_path: safeRow.plate_photo_path || extraPaths?.platePhotoPath || '',
    documentos_en_revision:
      isApprovedOrVerified || isPendienteConPermiso ? [] : resolvedPendingReview,
    actualizado_para_revision:
      isApprovedOrVerified || isPendienteConPermiso
        ? false
        : Boolean(
            safeRow.actualizado_para_revision ||
              actualizadoParaRevisionFallbackMap.get(uid) ||
              resolvedPendingReview.length > 0 ||
              (safeRow.rejection_reason || '').includes('Actualizado - Listo para revisión') ||
              (safeRow.rejection_reason || '').includes('Cambio en revisión por el administrador')
          ),
    permiso_provisional_hasta: isApprovedOrVerified
      ? null
      : resolveUsuarioProvisionalUntil(safeRow),
  };
}

const vehiculoRuntimeMap = new Map<
  string,
  {
    serviceStatus?: DriverServiceStatus;
    currentLat?: number | null;
    currentLng?: number | null;
    gpsUpdatedAt?: string | null;
  }
>();

const vehiculoTypeFallbackMap = new Map<string, VehicleType>();
interface VehiculoDossierMeta {
  licenciaConduccionUrl?: string;
  licenciaVencimiento?: string | null;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  fotoVehiculoPath?: string;
}
const vehiculoLicenseMetaFallbackMap = new Map<string, VehiculoDossierMeta>();
const vehiculoDossierMetaFallbackMap = vehiculoLicenseMetaFallbackMap;
let vehiculosLicenseColsSupported = true;
let vehiculosDossierColsSupported = true;
let vehiculosAliasColsSupported = true;

export function normalizeLicenseExpiryDate(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  return normalizeLicenseDateIso(val);
}

function isMissingLicenseExtraColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return msg.includes('licencia_conduccion_url') || msg.includes('licencia_vencimiento');
}

function extractMissingColumnName(err: { message?: string; code?: string } | null): string | null {
  if (!err?.message) return null;
  const msg = err.message;
  // PostgREST schema cache error: Could not find the 'col_name' column of 'table' in the schema cache
  const pgrstMatch = msg.match(/could not find the ['"]?([a-zA-Z0-9_]+)['"]?\s+column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1].toLowerCase();
  // PostgreSQL error: column "col_name" of relation "table" does not exist
  const pgQuotedMatch = msg.match(/column\s+"([a-zA-Z0-9_]+)"(?:\s+of\s+relation\s+"[^"]+")?\s+does not exist/i);
  if (pgQuotedMatch?.[1]) return pgQuotedMatch[1].toLowerCase();
  // PostgreSQL unquoted error: column table.col_name does not exist
  const pgUnquotedMatch = msg.match(/column\s+(?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+)\s+does not exist/i);
  if (pgUnquotedMatch?.[1]) return pgUnquotedMatch[1].toLowerCase();
  return null;
}

function isMissingDossierExtraColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('foto_vehiculo_path') ||
    msg.includes('soat_vencimiento') ||
    msg.includes('tecnomecanica_vencimiento')
  );
}

function isMissingVehiculoAliasColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const missingCol = extractMissingColumnName(err);
  if (missingCol) {
    return (
      missingCol === 'usuario_id' ||
      missingCol === 'tipo_vehiculo' ||
      missingCol === 'tecno_vencimiento' ||
      missingCol === 'placa' ||
      missingCol === 'marca' ||
      missingCol === 'modelo' ||
      missingCol === 'color'
    );
  }
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('usuario_id') ||
    msg.includes('tipo_vehiculo') ||
    msg.includes('tecno_vencimiento') ||
    msg.includes('placa') ||
    msg.includes('marca') ||
    msg.includes('modelo') ||
    (msg.includes('color') && !msg.includes('moto_color'))
  );
}

async function upsertVehiculoRecordResilient(
  sb: ReturnType<typeof getSupabaseAdmin>,
  fullPayload: Record<string, unknown>,
  preferredSelectCols: string
) {
  const workingPayload: Record<string, unknown> = { ...fullPayload };
  const removedCols = new Set<string>();
  let selectCols = preferredSelectCols;

  let res = await sb
    .from('vehiculos_documentos')
    .upsert(workingPayload, { onConflict: 'plate' })
    .select(selectCols as '*')
    .single();

  for (let attempt = 0; attempt < 20 && res.error; attempt += 1) {
    const missingCol = extractMissingColumnName(res.error);
    if (missingCol && missingCol in workingPayload && !removedCols.has(missingCol)) {
      removedCols.add(missingCol);
      delete workingPayload[missingCol];
      if (selectCols !== '*' && selectCols.includes(missingCol)) {
        selectCols = VEHICULOS_CORE_COLS;
      }
      res = await sb
        .from('vehiculos_documentos')
        .upsert(workingPayload, { onConflict: 'plate' })
        .select(selectCols as '*')
        .single();
      continue;
    }
    if (missingCol && selectCols !== VEHICULOS_CORE_COLS && selectCols !== '*') {
      selectCols = VEHICULOS_CORE_COLS;
      res = await sb
        .from('vehiculos_documentos')
        .upsert(workingPayload, { onConflict: 'plate' })
        .select(selectCols as '*')
        .single();
      continue;
    }
    if (missingCol && selectCols === VEHICULOS_CORE_COLS) {
      selectCols = VEHICULOS_SAFE_FALLBACK_COLS;
      res = await sb
        .from('vehiculos_documentos')
        .upsert(workingPayload, { onConflict: 'plate' })
        .select(VEHICULOS_SAFE_FALLBACK_COLS)
        .single();
      continue;
    }
    break;
  }

  return res;
}

async function updateUsuarioVehicleFieldsResilient(
  sb: ReturnType<typeof getSupabaseAdmin>,
  uid: string,
  fullPayload: Record<string, unknown>,
  contextLabel: string
): Promise<void> {
  const workingPayload: Record<string, unknown> = { ...fullPayload };
  const removedCols = new Set<string>();

  let res = await sb.from('usuarios').update(workingPayload).eq('uid', uid);
  for (let attempt = 0; attempt < 16 && res.error; attempt += 1) {
    const missingCol = extractMissingColumnName(res.error);
    if (missingCol && missingCol in workingPayload && !removedCols.has(missingCol)) {
      removedCols.add(missingCol);
      delete workingPayload[missingCol];
      if (Object.keys(workingPayload).length === 0) {
        return;
      }
      res = await sb.from('usuarios').update(workingPayload).eq('uid', uid);
      continue;
    }
    break;
  }
  throwIfError(res.error, contextLabel);
}

function setVehiculoDossierMetaFallback(plate: string, patch: Partial<VehiculoDossierMeta>) {
  const prev = vehiculoDossierMetaFallbackMap.get(plate) || {};
  const next: VehiculoDossierMeta = { ...prev };
  if ('licenciaConduccionUrl' in patch) next.licenciaConduccionUrl = patch.licenciaConduccionUrl;
  if ('licenciaVencimiento' in patch) next.licenciaVencimiento = patch.licenciaVencimiento;
  if ('soatVencimiento' in patch) next.soatVencimiento = patch.soatVencimiento;
  if ('tecnomecanicaVencimiento' in patch) next.tecnomecanicaVencimiento = patch.tecnomecanicaVencimiento;
  if ('fotoVehiculoPath' in patch) next.fotoVehiculoPath = patch.fotoVehiculoPath;
  vehiculoDossierMetaFallbackMap.set(plate, next);
}

async function createLicenseSignedUrl(objectPath: string): Promise<string> {
  const clean = (objectPath || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  try {
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .createSignedUrl(clean, 60 * 60 * 24 * 365);
    if (!error && data?.signedUrl) {
      return data.signedUrl;
    }
  } catch {
    // Fallback to storage object path if signing fails
  }
  return clean;
}

async function hydrateVehiculoLicenseMeta(rows: VehiculoRow[]): Promise<void> {
  if (!rows.length) return;
  const plates = Array.from(new Set(rows.map((r) => r.plate).filter(Boolean)));
  if (plates.length > 0 && (vehiculosDossierColsSupported || vehiculosLicenseColsSupported || vehiculosAliasColsSupported)) {
    try {
      const sb = getSupabaseAdmin();
      let rowsData: unknown[] | null = null;
      let queryError: unknown = null;
      if (vehiculosDossierColsSupported && vehiculosAliasColsSupported) {
        const res = await sb
          .from('vehiculos_documentos')
          .select(
            'plate, placa, usuario_id, tipo_vehiculo, marca, modelo, color, licencia_conduccion_url, licencia_vencimiento, soat_vencimiento, tecnomecanica_vencimiento, tecno_vencimiento, foto_vehiculo_path'
          )
          .in('plate', plates);
        rowsData = res.data as unknown[] | null;
        queryError = res.error;
        if (queryError && isMissingVehiculoAliasColError(queryError)) {
          vehiculosAliasColsSupported = false;
        }
      }
      if ((!rowsData || queryError) && vehiculosDossierColsSupported) {
        const res = await sb
          .from('vehiculos_documentos')
          .select(
            'plate, licencia_conduccion_url, licencia_vencimiento, soat_vencimiento, tecnomecanica_vencimiento, foto_vehiculo_path'
          )
          .in('plate', plates);
        rowsData = res.data as unknown[] | null;
        queryError = res.error;
        if (queryError && isMissingDossierExtraColError(queryError)) {
          vehiculosDossierColsSupported = false;
          if (vehiculosLicenseColsSupported) {
            const fallbackRes = await sb
              .from('vehiculos_documentos')
              .select('plate, licencia_conduccion_url, licencia_vencimiento')
              .in('plate', plates);
            rowsData = fallbackRes.data as unknown[] | null;
            queryError = fallbackRes.error;
          }
        }
      } else if (!rowsData && vehiculosLicenseColsSupported) {
        const res = await sb
          .from('vehiculos_documentos')
          .select('plate, licencia_conduccion_url, licencia_vencimiento')
          .in('plate', plates);
        rowsData = res.data as unknown[] | null;
        queryError = res.error;
      }
      if (queryError) {
        if (isMissingLicenseExtraColError(queryError) || isMissingColumnSelectError(queryError)) {
          vehiculosLicenseColsSupported = false;
        }
      } else if (Array.isArray(rowsData)) {
        const data = rowsData;
        const metaByPlate = new Map<
          string,
          {
            placa?: string | null;
            usuario_id?: string | null;
            tipo_vehiculo?: VehicleType | null;
            marca?: string | null;
            modelo?: string | null;
            color?: string | null;
            licencia_conduccion_url?: string | null;
            licencia_vencimiento?: string | null;
            soat_vencimiento?: string | null;
            tecnomecanica_vencimiento?: string | null;
            tecno_vencimiento?: string | null;
            foto_vehiculo_path?: string | null;
          }
        >();
        for (const item of data as Array<{
          plate?: string;
          placa?: string | null;
          usuario_id?: string | null;
          tipo_vehiculo?: VehicleType | null;
          marca?: string | null;
          modelo?: string | null;
          color?: string | null;
          licencia_conduccion_url?: string | null;
          licencia_vencimiento?: string | null;
          soat_vencimiento?: string | null;
          tecnomecanica_vencimiento?: string | null;
          tecno_vencimiento?: string | null;
          foto_vehiculo_path?: string | null;
        }>) {
          if (item.plate) metaByPlate.set(item.plate, item);
        }
        for (const row of rows) {
          const dbMeta = metaByPlate.get(row.plate);
          if (dbMeta) {
            if (dbMeta.placa && !row.placa) {
              row.placa = dbMeta.placa;
            }
            if (dbMeta.usuario_id && !row.usuario_id) {
              row.usuario_id = dbMeta.usuario_id;
            }
            if (dbMeta.tipo_vehiculo && !row.vehicle_type) {
              row.vehicle_type = dbMeta.tipo_vehiculo;
              row.tipo_vehiculo = dbMeta.tipo_vehiculo;
            }
            if (dbMeta.marca) {
              if (!row.moto_brand) row.moto_brand = dbMeta.marca;
              row.marca = dbMeta.marca;
            }
            if (dbMeta.modelo) {
              if (!row.moto_model) row.moto_model = dbMeta.modelo;
              row.modelo = dbMeta.modelo;
            }
            if (dbMeta.color && !row.moto_color) {
              row.moto_color = dbMeta.color;
              row.color = dbMeta.color;
            }
            if (dbMeta.licencia_conduccion_url) {
              row.licencia_conduccion_url = dbMeta.licencia_conduccion_url;
            }
            if (dbMeta.licencia_vencimiento) {
              row.licencia_vencimiento = normalizeLicenseExpiryDate(dbMeta.licencia_vencimiento);
            }
            if (dbMeta.soat_vencimiento) {
              row.soat_vencimiento = normalizeLicenseExpiryDate(dbMeta.soat_vencimiento);
            }
            const dbTecno = dbMeta.tecno_vencimiento || dbMeta.tecnomecanica_vencimiento;
            if (dbTecno) {
              const normTec = normalizeLicenseExpiryDate(dbTecno);
              row.tecnomecanica_vencimiento = normTec;
              row.tecno_vencimiento = normTec;
            }
            if (dbMeta.foto_vehiculo_path) {
              row.foto_vehiculo_path = dbMeta.foto_vehiculo_path;
            }
          }
        }
      }
    } catch {
      // Keep fallback map values
    }
  }
  for (const row of rows) {
    const fb = vehiculoDossierMetaFallbackMap.get(row.plate);
    if (!row.placa) row.placa = row.plate;
    if (!row.plate && row.placa) row.plate = row.placa;
    if (!row.usuario_id) row.usuario_id = row.driver_uid;
    if (!row.moto_brand && row.marca) row.moto_brand = row.marca;
    if (!row.marca && row.moto_brand) row.marca = row.moto_brand;
    if (!row.moto_model && row.modelo) row.moto_model = row.modelo;
    if (!row.modelo && row.moto_model) row.modelo = row.moto_model;
    if (!row.moto_color && row.color) row.moto_color = row.color;
    if (!row.color && row.moto_color) row.color = row.moto_color;
    if (!row.vehicle_type && row.tipo_vehiculo) row.vehicle_type = row.tipo_vehiculo;
    if (!row.licencia_conduccion_url && fb?.licenciaConduccionUrl) {
      row.licencia_conduccion_url = fb.licenciaConduccionUrl;
    }
    if (!row.licencia_vencimiento && fb?.licenciaVencimiento) {
      row.licencia_vencimiento = fb.licenciaVencimiento;
    }
    if (!row.soat_vencimiento && fb?.soatVencimiento) {
      row.soat_vencimiento = fb.soatVencimiento;
    }
    const existingTec = row.tecno_vencimiento || row.tecnomecanica_vencimiento;
    if (!existingTec && fb?.tecnomecanicaVencimiento) {
      row.tecnomecanica_vencimiento = fb.tecnomecanicaVencimiento;
      row.tecno_vencimiento = fb.tecnomecanicaVencimiento;
    } else if (existingTec) {
      row.tecnomecanica_vencimiento = existingTec;
      row.tecno_vencimiento = existingTec;
    }
    if (!row.foto_vehiculo_path && fb?.fotoVehiculoPath) {
      row.foto_vehiculo_path = fb.fotoVehiculoPath;
    }
  }
}

function isMissingVehiculoExtendedColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('driver_status') ||
    msg.includes('vehicle_type') ||
    msg.includes('current_lat') ||
    msg.includes('current_lng') ||
    msg.includes('gps_updated_at')
  );
}

async function getActiveRideDriverUidSet(): Promise<Set<string>> {
  const sb = getSupabaseAdmin();
  const { data } = await sb.from('viajes').select('driver_uid').eq('status', 'active').limit(50);
  const set = new Set<string>();
  for (const row of (data as Array<{ driver_uid?: string }>) || []) {
    if (row.driver_uid) set.add(row.driver_uid);
  }
  return set;
}

function isGrossBlockedByCutoff(unsettledGross: number, cutoffCop: number): boolean {
  if (!Number.isFinite(cutoffCop) || cutoffCop <= 0) return false;
  return Number(unsettledGross || 0) >= cutoffCop;
}

function enrichVehiculoRow(
  row: VehiculoRow,
  isInActiveRide: boolean,
  nearLat?: number | null,
  nearLng?: number | null,
  cutoffCop?: number
): VehiculoRow {
  const rt = vehiculoRuntimeMap.get(row.driver_uid);
  const currentLat =
    typeof row.current_lat === 'number'
      ? row.current_lat
      : typeof rt?.currentLat === 'number'
      ? rt.currentLat
      : null;
  const currentLng =
    typeof row.current_lng === 'number'
      ? row.current_lng
      : typeof rt?.currentLng === 'number'
      ? rt.currentLng
      : null;
  const gpsUpdatedAt = row.gps_updated_at || rt?.gpsUpdatedAt || null;
  const provisionalUntil = resolveVehiculoProvisionalUntil(row);
  const resolvedCutoff =
    typeof cutoffCop === 'number' && Number.isFinite(cutoffCop)
      ? cutoffCop
      : officialTariffMemoryCache?.wompiCutoffCop ?? DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop;
  const effectiveBlocked = isGrossBlockedByCutoff(Number(row.unsettled_gross ?? 0), resolvedCutoff);
  const effectiveVerification =
    row.verification_status === 'RECHAZADO'
      ? 'RECHAZADO'
      : driverWorkOverrideMap.get(row.driver_uid) || row.verification_status;
  const workAllowed = canDriverWork(effectiveVerification, provisionalUntil) && !effectiveBlocked;

  let serviceStatus: DriverServiceStatus;
  if (isInActiveRide || rt?.serviceStatus === 'OCUPADO_EN_VIAJE') {
    serviceStatus = 'OCUPADO_EN_VIAJE';
  } else if (row.is_available && workAllowed) {
    serviceStatus = 'DISPONIBLE';
  } else {
    serviceStatus = 'DESCONECTADO';
  }

  let distanceMeters: number | null = null;
  if (
    typeof nearLat === 'number' &&
    typeof nearLng === 'number' &&
    typeof currentLat === 'number' &&
    typeof currentLng === 'number'
  ) {
    distanceMeters = Math.round(haversineMeters(nearLat, nearLng, currentLat, currentLng));
  }

  const resolvedPlate = row.plate || row.placa || '';
  const resolvedBrand = row.moto_brand || row.marca || '';
  const resolvedModel = row.moto_model || row.modelo || '';
  const resolvedColor = row.moto_color || row.color || '';
  const resolvedVehicleType = resolveVehicleType({
    vehicleType: row.vehicle_type || row.tipo_vehiculo || vehiculoTypeFallbackMap.get(resolvedPlate),
    motoBrand: resolvedBrand,
    motoModel: resolvedModel,
    motoColor: resolvedColor,
    plate: resolvedPlate,
  });
  const vehicleScheme = getTariffForVehicle(
    officialTariffMemoryCache || DEFAULT_OFFICIAL_TARIFF,
    resolvedVehicleType
  );

  const dossierFallback = vehiculoDossierMetaFallbackMap.get(resolvedPlate);
  const resolvedTecno =
    normalizeLicenseExpiryDate(row.tecno_vencimiento || row.tecnomecanica_vencimiento) ||
    dossierFallback?.tecnomecanicaVencimiento ||
    null;
  return {
    ...row,
    plate: resolvedPlate,
    placa: resolvedPlate,
    usuario_id: row.usuario_id || row.driver_uid,
    moto_brand: resolvedBrand,
    marca: resolvedBrand,
    moto_model: resolvedModel,
    modelo: resolvedModel,
    moto_color: resolvedColor,
    color: resolvedColor,
    vehicle_type: resolvedVehicleType,
    tipo_vehiculo: resolvedVehicleType,
    base_fare: vehicleScheme.baseFare,
    rate_per_minute: vehicleScheme.ratePerMinute,
    rate_per_km: vehicleScheme.ratePerKm,
    minimum_fare: vehicleScheme.minimumFare,
    night_surcharge: vehicleScheme.nightSurcharge,
    is_blocked: effectiveBlocked,
    permiso_provisional_hasta: provisionalUntil,
    is_available: serviceStatus === 'DISPONIBLE',
    driver_status: serviceStatus,
    service_status: serviceStatus,
    current_lat: currentLat,
    current_lng: currentLng,
    gps_updated_at: gpsUpdatedAt,
    distance_meters: distanceMeters,
    licencia_conduccion_url:
      row.licencia_conduccion_url ||
      dossierFallback?.licenciaConduccionUrl ||
      row.licencia_path ||
      null,
    licencia_vencimiento:
      normalizeLicenseExpiryDate(row.licencia_vencimiento) ||
      dossierFallback?.licenciaVencimiento ||
      null,
    soat_vencimiento:
      normalizeLicenseExpiryDate(row.soat_vencimiento) ||
      dossierFallback?.soatVencimiento ||
      null,
    tecnomecanica_vencimiento: resolvedTecno,
    tecno_vencimiento: resolvedTecno,
    foto_vehiculo_path: row.foto_vehiculo_path || dossierFallback?.fotoVehiculoPath || '',
  };
}

async function updateVehiculoServiceStatus(
  plate: string,
  driverUid: string,
  isAvailable: boolean,
  serviceStatus: DriverServiceStatus
): Promise<VehiculoRow | null> {
  const sb = getSupabaseAdmin();
  const prev = vehiculoRuntimeMap.get(driverUid) || {};
  vehiculoRuntimeMap.set(driverUid, {
    ...prev,
    serviceStatus,
  });

  const nowIso = new Date().toISOString();
  let res = await sb
    .from('vehiculos_documentos')
    .update({
      is_available: isAvailable,
      driver_status: serviceStatus,
      updated_at: nowIso,
    })
    .eq('plate', plate)
    .eq('driver_uid', driverUid)
    .select(getVehiculosSelectCols())
    .maybeSingle();

  if (res.error && isMissingVehiculoExtendedColError(res.error)) {
    vehiculosExtendedSelectSupported = false;
    res = await sb
      .from('vehiculos_documentos')
      .update({
        is_available: isAvailable,
        updated_at: nowIso,
      })
      .eq('plate', plate)
      .eq('driver_uid', driverUid)
      .select(VEHICULOS_CORE_COLS)
      .maybeSingle();
  }
  throwIfError(res.error, 'vehiculos.updateStatus');
  if (!res.data) return null;
  return enrichVehiculoRow(res.data as VehiculoRow, serviceStatus === 'OCUPADO_EN_VIAJE');
}

export async function getVehiculoByPlate(plate: string): Promise<VehiculoRow | null> {
  const sb = getSupabaseAdmin();
  let [vehRes, officialTariff] = await Promise.all([
    sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('plate', plate)
      .maybeSingle(),
    getOfficialTariff().catch(() => DEFAULT_OFFICIAL_TARIFF),
  ]);
  if (vehRes.error && isMissingColumnSelectError(vehRes.error)) {
    vehiculosExtendedSelectSupported = false;
    vehRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('plate', plate)
      .maybeSingle();
    if (vehRes.error && isMissingColumnSelectError(vehRes.error)) {
      vehiculosCoreColsSupported = false;
      vehRes = await sb
        .from('vehiculos_documentos')
        .select(VEHICULOS_SAFE_FALLBACK_COLS)
        .eq('plate', plate)
        .maybeSingle();
    }
  }
  throwIfError(vehRes.error, 'vehiculos.getByPlate');
  const row = vehRes.data as VehiculoRow | null;
  if (!row) return null;
  const [activeDrivers, driverMetrics, verifiedPhoto] = await Promise.all([
    getActiveRideDriverUidSet().catch(() => new Set<string>()),
    getQuickTrustMetricsForUid(row.driver_uid).catch(() => ({
      hasReviews: false,
      ratingAvg: Number(row.rating_avg ?? 5),
      completedRides: Number(row.total_rides ?? 0),
    })),
    resolveUserVerifiedPhotoUrl(row.driver_uid, row.driver_photo).catch(() => row.driver_photo || ''),
  ]);
  const enriched = enrichVehiculoRow(
    row,
    activeDrivers.has(row.driver_uid),
    null,
    null,
    officialTariff.wompiCutoffCop
  );
  return {
    ...enriched,
    driver_photo: verifiedPhoto || enriched.driver_photo,
    rating_avg: driverMetrics.hasReviews ? driverMetrics.ratingAvg : Number(row.rating_avg ?? 5),
    total_rides: Math.max(Number(row.total_rides ?? 0), driverMetrics.completedRides),
  };
}

export async function getVehiculoByDriverUid(uid: string, activePlate?: string): Promise<VehiculoRow | null> {
  const sb = getSupabaseAdmin();
  let row: VehiculoRow | null = null;
  if (activePlate) {
    let plateRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('plate', activePlate)
      .maybeSingle();
    if (plateRes.error && isMissingColumnSelectError(plateRes.error)) {
      vehiculosExtendedSelectSupported = false;
      plateRes = await sb
        .from('vehiculos_documentos')
        .select(getVehiculosSelectCols())
        .eq('plate', activePlate)
        .maybeSingle();
      if (plateRes.error && isMissingColumnSelectError(plateRes.error)) {
        vehiculosCoreColsSupported = false;
        plateRes = await sb
          .from('vehiculos_documentos')
          .select(VEHICULOS_SAFE_FALLBACK_COLS)
          .eq('plate', activePlate)
          .maybeSingle();
      }
    }
    const plateCandidate = (plateRes.data as VehiculoRow | null) ?? null;
    if (
      plateCandidate &&
      (plateCandidate.driver_uid === uid || plateCandidate.usuario_id === uid)
    ) {
      row = plateCandidate;
    }
    if (!row && vehiculosAliasColsSupported) {
      const placaRes = await sb
        .from('vehiculos_documentos')
        .select(getVehiculosSelectCols())
        .eq('placa', activePlate)
        .eq('usuario_id', uid)
        .maybeSingle();
      if (placaRes.error && isMissingVehiculoAliasColError(placaRes.error)) {
        vehiculosAliasColsSupported = false;
      } else if (!placaRes.error && placaRes.data) {
        row = placaRes.data as VehiculoRow;
      }
    }
  }
  if (!row) {
    let drvRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('driver_uid', uid)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (drvRes.error && isMissingColumnSelectError(drvRes.error)) {
      vehiculosExtendedSelectSupported = false;
      drvRes = await sb
        .from('vehiculos_documentos')
        .select(getVehiculosSelectCols())
        .eq('driver_uid', uid)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (drvRes.error && isMissingColumnSelectError(drvRes.error)) {
        vehiculosCoreColsSupported = false;
        drvRes = await sb
          .from('vehiculos_documentos')
          .select(VEHICULOS_SAFE_FALLBACK_COLS)
          .eq('driver_uid', uid)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
      }
    }
    throwIfError(drvRes.error, 'vehiculos.getByDriver');
    row = (drvRes.data as VehiculoRow | null) ?? null;
  }
  if (!row && vehiculosAliasColsSupported) {
    const byUsuarioRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('usuario_id', uid)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byUsuarioRes.error && isMissingVehiculoAliasColError(byUsuarioRes.error)) {
      vehiculosAliasColsSupported = false;
    } else if (!byUsuarioRes.error && byUsuarioRes.data) {
      row = byUsuarioRes.data as VehiculoRow;
    }
  }
  if (!row) return null;
  await hydrateVehiculoLicenseMeta([row]);
  const [activeDrivers, officialTariff] = await Promise.all([
    getActiveRideDriverUidSet().catch(() => new Set<string>()),
    getOfficialTariff().catch(() => DEFAULT_OFFICIAL_TARIFF),
  ]);
  return enrichVehiculoRow(
    row,
    activeDrivers.has(row.driver_uid),
    null,
    null,
    officialTariff.wompiCutoffCop
  );
}

export async function listVehiculosByDriverUid(uid: string): Promise<VehiculoRow[]> {
  const sb = getSupabaseAdmin();
  let [listRes, activeDrivers, officialTariff] = await Promise.all([
    sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('driver_uid', uid)
      .order('is_available', { ascending: false })
      .order('updated_at', { ascending: false }),
    getActiveRideDriverUidSet().catch(() => new Set<string>()),
    getOfficialTariff().catch(() => DEFAULT_OFFICIAL_TARIFF),
  ]);
  if (listRes.error && isMissingColumnSelectError(listRes.error)) {
    vehiculosExtendedSelectSupported = false;
    listRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('driver_uid', uid)
      .order('is_available', { ascending: false })
      .order('updated_at', { ascending: false });
    if (listRes.error && isMissingColumnSelectError(listRes.error)) {
      vehiculosCoreColsSupported = false;
      listRes = await sb
        .from('vehiculos_documentos')
        .select(VEHICULOS_SAFE_FALLBACK_COLS)
        .eq('driver_uid', uid)
        .order('is_available', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(50);
    }
  }
  throwIfError(listRes.error, 'vehiculos.listByDriver');
  const mergedMap = new Map<string, VehiculoRow>();
  for (const r of ((listRes.data as VehiculoRow[]) || [])) {
    if (r.plate) mergedMap.set(r.plate, r);
  }
  if (vehiculosAliasColsSupported) {
    const aliasRes = await sb
      .from('vehiculos_documentos')
      .select(getVehiculosSelectCols())
      .eq('usuario_id', uid)
      .order('is_available', { ascending: false })
      .order('updated_at', { ascending: false });
    if (aliasRes.error && isMissingVehiculoAliasColError(aliasRes.error)) {
      vehiculosAliasColsSupported = false;
    } else if (!aliasRes.error && Array.isArray(aliasRes.data)) {
      for (const r of aliasRes.data as VehiculoRow[]) {
        if (r.plate && !mergedMap.has(r.plate)) mergedMap.set(r.plate, r);
      }
    }
  }
  const rows = Array.from(mergedMap.values());
  if (rows.length > 0) {
    await hydrateVehiculoLicenseMeta(rows);
  }
  return rows.map((row) =>
    enrichVehiculoRow(
      row,
      activeDrivers.has(row.driver_uid),
      null,
      null,
      officialTariff.wompiCutoffCop
    )
  );
}

export async function activateDriverVehiculo(
  driverUid: string,
  targetPlate: string
): Promise<{ vehicle: VehiculoRow; vehicles: VehiculoRow[] }> {
  const sb = getSupabaseAdmin();
  const cleanPlate = targetPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const existing = await getVehiculoByPlate(cleanPlate);
  if (!existing || (existing.driver_uid !== driverUid && existing.usuario_id !== driverUid)) {
    const err = new Error('El vehículo seleccionado no pertenece a tu cuenta.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const activeDrivers = await getActiveRideDriverUidSet();
  if (activeDrivers.has(driverUid)) {
    const err = new Error('Finaliza o cancela tu viaje actual antes de cambiar de vehículo.');
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  const nowIso = new Date().toISOString();
  // Disconnect all vehicles for this driver so they never remain online simultaneously
  let disconnectRes = await sb
    .from('vehiculos_documentos')
    .update({
      is_available: false,
      driver_status: 'DESCONECTADO',
      updated_at: nowIso,
    })
    .eq('driver_uid', driverUid);

  if (disconnectRes.error && isMissingVehiculoExtendedColError(disconnectRes.error)) {
    disconnectRes = await sb
      .from('vehiculos_documentos')
      .update({
        is_available: false,
        updated_at: nowIso,
      })
      .eq('driver_uid', driverUid);
  }
  throwIfError(disconnectRes.error, 'vehiculos.disconnectBeforeSwitch');

  vehiculoRuntimeMap.set(driverUid, {
    ...(vehiculoRuntimeMap.get(driverUid) || {}),
    serviceStatus: 'DESCONECTADO',
  });

  const existingUser = await getUsuarioByUid(driverUid).catch(() => null);
  const activeFb = vehiculoDossierMetaFallbackMap.get(cleanPlate);
  const activeSoatVenc =
    normalizeLicenseExpiryDate(existing.soat_vencimiento) ?? activeFb?.soatVencimiento ?? null;
  const activeTecnoVenc =
    normalizeLicenseExpiryDate(existing.tecno_vencimiento || existing.tecnomecanica_vencimiento) ??
    activeFb?.tecnomecanicaVencimiento ??
    null;
  const activeLicVenc =
    normalizeLicenseExpiryDate(existing.licencia_vencimiento) ??
    activeFb?.licenciaVencimiento ??
    null;

  await updateUsuarioVehicleFieldsResilient(
    sb,
    driverUid,
    {
      active_plate: cleanPlate,
      placa: cleanPlate,
      marca: existing.moto_brand || existing.marca || '',
      modelo: existing.moto_model || existing.modelo || '',
      color: existing.moto_color || existing.color || '',
      ...(activeSoatVenc ? { soat_vencimiento: activeSoatVenc } : {}),
      ...(activeTecnoVenc ? { tecno_vencimiento: activeTecnoVenc } : {}),
      ...(activeLicVenc ? { licencia_vencimiento: activeLicVenc } : {}),
      es_conductor: true,
      ...(existingUser?.account_status
        ? { estado_verificacion: existingUser.estado_verificacion || existingUser.account_status }
        : {}),
      updated_at: nowIso,
    },
    'usuarios.switchActivePlate'
  );

  const vehicles = await listVehiculosByDriverUid(driverUid);
  const activated = vehicles.find((v) => v.plate === cleanPlate) || existing;
  return { vehicle: activated, vehicles };
}

export async function registerOrUpdateDriverVehicle(params: {
  uid: string;
  plate: string;
  vehicleType: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  photos?: Partial<Record<KycDocType, unknown>>;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  licenciaVencimiento?: string | null;
  setAsActive?: boolean;
}): Promise<{ vehicle: VehiculoRow; vehicles: VehiculoRow[] }> {
  const sb = getSupabaseAdmin();
  const cleanPlate = params.plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const existingUser = await getUsuarioByUid(params.uid);
  if (!existingUser) {
    throw new Error('Usuario no encontrado en Supabase.');
  }

  const plateOwner = await getVehiculoByPlate(cleanPlate);
  if (plateOwner && plateOwner.driver_uid !== params.uid) {
    const err = new Error(`La placa ${cleanPlate} ya está registrada por otro conductor.`);
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  const resolvedType = resolveVehicleType({
    vehicleType: params.vehicleType,
    motoBrand: params.motoBrand,
    motoModel: params.motoModel,
    motoColor: params.motoColor,
    plate: cleanPlate,
  });
  vehiculoTypeFallbackMap.set(cleanPlate, resolvedType);

  const uploadedPaths = params.photos
    ? await uploadKycPhotosToBucket(params.uid, params.photos, resolvedType)
    : {};

  const primaryVeh = await getVehiculoByDriverUid(params.uid, existingUser.active_plate);
  const officialTariff = await getOfficialTariff();
  const nowIso = new Date().toISOString();

  const cedulaFrentePath =
    uploadedPaths.cedula_front ||
    plateOwner?.cedula_frente_path ||
    primaryVeh?.cedula_frente_path ||
    existingUser.cedula_frente_path ||
    '';
  const cedulaReversoPath =
    uploadedPaths.cedula_back ||
    plateOwner?.cedula_reverso_path ||
    primaryVeh?.cedula_reverso_path ||
    '';
  const licenciaPath =
    uploadedPaths.driver_license ||
    plateOwner?.licencia_path ||
    primaryVeh?.licencia_path ||
    '';
  const soatPath =
    uploadedPaths.soat || plateOwner?.soat_path || '';
  const tarjetaPath =
    uploadedPaths.property_card || plateOwner?.tarjeta_propiedad_path || '';
  const selfieWithIdPath =
    uploadedPaths.selfie_with_id ||
    plateOwner?.selfie_con_cedula_path ||
    primaryVeh?.selfie_con_cedula_path ||
    existingUser.selfie_con_cedula_path ||
    '';
  const platePhotoPath =
    uploadedPaths.plate_photo || plateOwner?.plate_photo_path || '';
  const fotoVehiculoPath =
    uploadedPaths.vehicle_photo || plateOwner?.foto_vehiculo_path || '';

  const existingDossierFb = vehiculoDossierMetaFallbackMap.get(cleanPlate);
  const resolvedSoatVenc =
    normalizeLicenseExpiryDate(params.soatVencimiento) ??
    normalizeLicenseExpiryDate(plateOwner?.soat_vencimiento) ??
    existingDossierFb?.soatVencimiento ??
    null;
  const resolvedTecnoVenc =
    normalizeLicenseExpiryDate(params.tecnomecanicaVencimiento) ??
    normalizeLicenseExpiryDate(plateOwner?.tecno_vencimiento || plateOwner?.tecnomecanica_vencimiento) ??
    existingDossierFb?.tecnomecanicaVencimiento ??
    null;
  const resolvedLicVenc =
    normalizeLicenseExpiryDate(params.licenciaVencimiento) ??
    normalizeLicenseExpiryDate(plateOwner?.licencia_vencimiento) ??
    normalizeLicenseExpiryDate(primaryVeh?.licencia_vencimiento) ??
    normalizeLicenseExpiryDate(existingUser.licencia_vencimiento) ??
    existingDossierFb?.licenciaVencimiento ??
    null;

  setVehiculoDossierMetaFallback(cleanPlate, {
    soatVencimiento: resolvedSoatVenc,
    tecnomecanicaVencimiento: resolvedTecnoVenc,
    licenciaVencimiento: resolvedLicVenc,
    fotoVehiculoPath: fotoVehiculoPath || undefined,
  });

  const userIsApproved =
    existingUser.account_status === 'APROBADO' ||
    existingUser.estado_conductor === 'APROBADO';
  const hasVehicleDocs = Boolean(
    soatPath || tarjetaPath || platePhotoPath || fotoVehiculoPath || plateOwner
  );
  const nextVehVerification: AccountStatus =
    plateOwner?.verification_status === 'APROBADO'
      ? 'APROBADO'
      : userIsApproved && hasVehicleDocs
      ? 'APROBADO'
      : 'PENDIENTE_VERIFICACION';

  const metaPreset = VEHICLE_TYPE_META[resolvedType];
  const resolvedScheme = getTariffForVehicle(officialTariff, resolvedType);
  const basePayload: Record<string, unknown> = {
    plate: cleanPlate,
    driver_uid: params.uid,
    driver_name: existingUser.full_name,
    driver_photo: existingUser.photo_url || plateOwner?.driver_photo || '',
    driver_badge_code:
      plateOwner?.driver_badge_code ||
      primaryVeh?.driver_badge_code ||
      generateBadgeCode(params.uid),
    moto_brand: params.motoBrand.trim() || metaPreset.defaultBrand,
    moto_model: params.motoModel.trim() || metaPreset.defaultModel,
    moto_color: params.motoColor.trim() || metaPreset.defaultColor,
    city: existingUser.city || 'Bogotá',
    base_fare: resolvedScheme.baseFare,
    rate_per_minute: resolvedScheme.ratePerMinute,
    is_available: false,
    rating_avg: plateOwner?.rating_avg ?? primaryVeh?.rating_avg ?? 5.0,
    total_rides: plateOwner?.total_rides ?? 0,
    unsettled_gross: plateOwner?.unsettled_gross ?? 0,
    unsettled_commission: plateOwner?.unsettled_commission ?? 0,
    total_paid_commission: plateOwner?.total_paid_commission ?? 0,
    prepaid_credit: plateOwner?.prepaid_credit ?? 0,
    is_blocked: plateOwner?.is_blocked ?? false,
    verification_status: nextVehVerification,
    last_ride_id: plateOwner?.last_ride_id || '',
    last_payment_id: plateOwner?.last_payment_id || '',
    cedula_frente_path: cedulaFrentePath,
    cedula_reverso_path: cedulaReversoPath,
    licencia_path: licenciaPath,
    soat_path: soatPath,
    tarjeta_propiedad_path: tarjetaPath,
    selfie_con_cedula_path: selfieWithIdPath,
    updated_at: nowIso,
  };

  const resolvedBrand = String(basePayload.moto_brand || '').trim();
  const resolvedModel = String(basePayload.moto_model || '').trim();
  const resolvedColor = String(basePayload.moto_color || '').trim();
  const fullVehPayload: Record<string, unknown> = {
    ...basePayload,
    usuario_id: params.uid,
    tipo_vehiculo: resolvedType,
    vehicle_type: resolvedType,
    placa: cleanPlate,
    marca: resolvedBrand,
    moto_brand: resolvedBrand,
    modelo: resolvedModel,
    moto_model: resolvedModel,
    color: resolvedColor,
    moto_color: resolvedColor,
    ...(platePhotoPath ? { plate_photo_path: platePhotoPath } : {}),
    ...(fotoVehiculoPath ? { foto_vehiculo_path: fotoVehiculoPath } : {}),
    ...(resolvedSoatVenc ? { soat_vencimiento: resolvedSoatVenc } : {}),
    ...(resolvedTecnoVenc
      ? {
          tecno_vencimiento: resolvedTecnoVenc,
          tecnomecanica_vencimiento: resolvedTecnoVenc,
        }
      : {}),
    ...(resolvedLicVenc ? { licencia_vencimiento: resolvedLicVenc } : {}),
  };

  const vehRes = await upsertVehiculoRecordResilient(
    sb,
    fullVehPayload,
    `${VEHICULOS_CORE_COLS}, vehicle_type`
  );
  throwIfError(vehRes.error, 'vehiculos_documentos.guardar');

  if (params.setAsActive !== false) {
    const shouldPromoteRole = existingUser.role === 'passenger';
    const nextRole: UserRole = shouldPromoteRole ? 'both' : existingUser.role;
    await updateUsuarioVehicleFieldsResilient(
      sb,
      params.uid,
      {
        active_plate: cleanPlate,
        placa: cleanPlate,
        marca: resolvedBrand,
        modelo: resolvedModel,
        color: resolvedColor,
        ...(resolvedSoatVenc ? { soat_vencimiento: resolvedSoatVenc } : {}),
        ...(resolvedTecnoVenc ? { tecno_vencimiento: resolvedTecnoVenc } : {}),
        ...(resolvedLicVenc ? { licencia_vencimiento: resolvedLicVenc } : {}),
        es_conductor: true,
        estado_verificacion: existingUser.estado_verificacion || existingUser.account_status,
        role: nextRole,
        updated_at: nowIso,
      },
      'usuarios.actualizarVehiculo'
    );
  } else if (resolvedLicVenc) {
    await updateUsuarioVehicleFieldsResilient(
      sb,
      params.uid,
      {
        licencia_vencimiento: resolvedLicVenc,
        es_conductor: true,
        updated_at: nowIso,
      },
      'usuarios.actualizarLicencia'
    );
  }

  const vehicles = await listVehiculosByDriverUid(params.uid);
  const saved = vehicles.find((v) => v.plate === cleanPlate) ||
    enrichVehiculoRow({ ...(vehRes.data as VehiculoRow), vehicle_type: resolvedType }, false);
  return { vehicle: saved, vehicles };
}

export async function listAvailableVehiculos(
  maxRows = 40,
  nearLat?: number | null,
  nearLng?: number | null,
  vehicleType?: VehicleType | null,
  maxRadiusMeters = 4000
): Promise<VehiculoRow[]> {
  const effectiveMaxRows = Math.max(1, Math.min(50, Math.round(maxRows)));
  const fetchLimit = Math.min(effectiveMaxRows, 50);
  const hasNearCoords =
    typeof nearLat === 'number' &&
    Number.isFinite(nearLat) &&
    typeof nearLng === 'number' &&
    Number.isFinite(nearLng);
  const effectiveRadiusMeters = Number.isFinite(maxRadiusMeters)
    ? Math.max(500, Math.min(10_000, maxRadiusMeters))
    : 4000;

  const sb = getSupabaseAdmin();
  const buildAvailQuery = (cols: string, useBbox: boolean) => {
    let q = sb
      .from('vehiculos_documentos')
      .select(cols)
      .eq('is_available', true)
      .in('verification_status', ['APROBADO', 'PENDIENTE_VERIFICACION']);
    if (useBbox && hasNearCoords && nearLat !== null && nearLng !== null) {
      const radiusKm = effectiveRadiusMeters / 1000;
      const latDelta = radiusKm / 111.32;
      const cosLat = Math.max(0.2, Math.cos((nearLat * Math.PI) / 180));
      const lngDelta = radiusKm / (111.32 * cosLat);
      q = q
        .gte('current_lat', nearLat - latDelta)
        .lte('current_lat', nearLat + latDelta)
        .gte('current_lng', nearLng - lngDelta)
        .lte('current_lng', nearLng + lngDelta);
    }
    return q.order('updated_at', { ascending: false }).limit(fetchLimit);
  };

  let [availRes, activeDrivers, officialTariff] = await Promise.all([
    buildAvailQuery(
      vehiculosExtendedSelectSupported ? VEHICULOS_MAP_COLS : VEHICULOS_SAFE_FALLBACK_COLS,
      vehiculosExtendedSelectSupported && hasNearCoords
    ),
    getActiveRideDriverUidSet(),
    getOfficialTariff(),
  ]);
  if (availRes.error && isMissingColumnSelectError(availRes.error)) {
    vehiculosExtendedSelectSupported = false;
    availRes = await buildAvailQuery(VEHICULOS_SAFE_FALLBACK_COLS, false);
  }
  throwIfError(availRes.error, 'vehiculos.listAvailable');

  const rawRows = (availRes.data as unknown as VehiculoRow[]) || [];
  const driverUids = Array.from(new Set(rawRows.map((r) => r.driver_uid).filter(Boolean)));
  const driverByUid = new Map<
    string,
    {
      account_status?: string | null;
      estado_verificacion?: string | null;
      permiso_provisional_hasta?: string | null;
      bloqueado?: boolean | null;
      is_blocked?: boolean | null;
    }
  >();
  if (driverUids.length > 0) {
    let driverUsersRes: any = await sb
      .from('usuarios')
      .select('uid, account_status, estado_verificacion, permiso_provisional_hasta, bloqueado, is_blocked')
      .in('uid', driverUids);
    if (driverUsersRes.error && isMissingColumnSelectError(driverUsersRes.error)) {
      driverUsersRes = await sb
        .from('usuarios')
        .select('uid, account_status')
        .in('uid', driverUids);
    }
    if (!driverUsersRes.error && Array.isArray(driverUsersRes.data)) {
      for (const du of driverUsersRes.data as Array<{
        uid: string;
        account_status?: string | null;
        estado_verificacion?: string | null;
        permiso_provisional_hasta?: string | null;
        bloqueado?: boolean | null;
        is_blocked?: boolean | null;
      }>) {
        driverByUid.set(du.uid, du);
      }
    }
  }

  const expiredPlates: string[] = [];
  const rows = rawRows
    .filter((row) => {
      if (activeDrivers.has(row.driver_uid)) return false;
      if (isGrossBlockedByCutoff(Number(row.unsettled_gross ?? 0), officialTariff.wompiCutoffCop)) {
        return false;
      }
      const driverUser = driverByUid.get(row.driver_uid);
      if (driverUser?.bloqueado || driverUser?.is_blocked) return false;
      const acctUpper = String(driverUser?.account_status || '').trim().toUpperCase();
      const estVerUpper = String(driverUser?.estado_verificacion || '').trim().toUpperCase();
      if (acctUpper === 'RECHAZADO' || row.verification_status === 'RECHAZADO') return false;
      const effectiveStatus: AccountStatus =
        acctUpper === 'APROBADO' || estVerUpper === 'VERIFICADO' || estVerUpper === 'APROBADO'
          ? 'APROBADO'
          : acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO'
          ? 'PENDIENTE_CON_PERMISO'
          : acctUpper === 'PENDIENTE_SIN_PERMISO' || estVerUpper === 'PENDIENTE_SIN_PERMISO'
          ? 'PENDIENTE_SIN_PERMISO'
          : driverWorkOverrideMap.get(row.driver_uid) || row.verification_status;
      driverWorkOverrideMap.set(row.driver_uid, effectiveStatus);
      const provisionalUntil =
        driverUser?.permiso_provisional_hasta ?? resolveVehiculoProvisionalUntil(row);
      if (!canDriverWork(effectiveStatus, provisionalUntil)) {
        if (isProvisionalPermissionExpired(effectiveStatus, provisionalUntil)) {
          expiredPlates.push(row.plate);
        }
        return false;
      }
      return true;
    })
    .map((row) =>
      enrichVehiculoRow(row, false, nearLat, nearLng, officialTariff.wompiCutoffCop)
    )
    .filter((row) => {
      if (vehicleType && row.vehicle_type !== vehicleType) return false;
      if (hasNearCoords) {
        if (typeof row.distance_meters !== 'number') return false;
        if (row.distance_meters > effectiveRadiusMeters) return false;
      }
      return true;
    });

  if (expiredPlates.length > 0) {
    void sb
      .from('vehiculos_documentos')
      .update({ is_available: false, updated_at: new Date().toISOString() })
      .in('plate', expiredPlates);
  }

  if (hasNearCoords) {
    rows.sort((a, b) => {
      const da = typeof a.distance_meters === 'number' ? a.distance_meters : Number.MAX_SAFE_INTEGER;
      const db = typeof b.distance_meters === 'number' ? b.distance_meters : Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }

  const sliced = rows.slice(0, effectiveMaxRows);
  const enriched = await Promise.all(
    sliced.map(async (item) => {
      const [metrics, photo] = await Promise.all([
        getQuickTrustMetricsForUid(item.driver_uid),
        resolveUserVerifiedPhotoUrl(item.driver_uid, item.driver_photo),
      ]);
      const avg = metrics.hasReviews ? metrics.ratingAvg : Number(item.rating_avg ?? 5);
      return {
        ...item,
        driver_photo: photo || item.driver_photo,
        rating_avg: avg,
        total_rides: Math.max(Number(item.total_rides ?? 0), metrics.completedRides),
      };
    })
  );
  return enriched.filter((item) => !item.is_blocked && Number(item.rating_avg ?? 5) > 1.4);
}

export async function updateDriverVehicleGpsLocation(params: {
  driverUid: string;
  lat: number;
  lng: number;
  speedKmh?: number | null;
}): Promise<{ vehicle: VehiculoRow | null; approachMoved: boolean }> {
  const sb = getSupabaseAdmin();
  const existing = await getVehiculoByDriverUid(params.driverUid);
  if (!existing || existing.driver_uid !== params.driverUid) {
    return { vehicle: null, approachMoved: false };
  }

  const nextLat = Number(params.lat.toFixed(6));
  const nextLng = Number(params.lng.toFixed(6));
  const nowMs = Date.now();
  const prevRt = vehiculoRuntimeMap.get(params.driverUid) || {};
  if (
    typeof prevRt.currentLat === 'number' &&
    typeof prevRt.currentLng === 'number' &&
    prevRt.gpsUpdatedAt
  ) {
    const elapsedMs = nowMs - Date.parse(prevRt.gpsUpdatedAt);
    const movedMeters = haversineMeters(prevRt.currentLat, prevRt.currentLng, nextLat, nextLng);
    if (Number.isFinite(elapsedMs) && elapsedMs < 8_000 && movedMeters < 20) {
      return {
        vehicle: enrichVehiculoRow(existing, false),
        approachMoved: false,
      };
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  vehiculoRuntimeMap.set(params.driverUid, {
    ...prevRt,
    currentLat: nextLat,
    currentLng: nextLng,
    gpsUpdatedAt: nowIso,
  });

  const userGpsPatchPromise = usuariosGpsColsSupported
    ? sb
        .from('usuarios')
        .update({
          lat: nextLat,
          lng: nextLng,
          ultima_conexion: nowIso,
        })
        .eq('uid', params.driverUid)
        .then((res) => {
          if (res.error && isMissingColumnSelectError(res.error)) {
            usuariosGpsColsSupported = false;
          }
        })
    : Promise.resolve();

  const [updateResInitial, activeDriverRideRes, activeDrivers] = await Promise.all([
    sb
      .from('vehiculos_documentos')
      .update({
        current_lat: nextLat,
        current_lng: nextLng,
        gps_updated_at: nowIso,
      })
      .eq('plate', existing.plate)
      .eq('driver_uid', params.driverUid)
      .select(VEHICULOS_GPS_COLS)
      .maybeSingle(),
    sb
      .from('viajes')
      .select('ride_id')
      .eq('driver_uid', params.driverUid)
      .eq('status', 'active')
      .eq('driver_acknowledged', false)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    getActiveRideDriverUidSet(),
    userGpsPatchPromise,
  ]);

  let updateRes = updateResInitial;
  if (updateRes.error && isMissingVehiculoExtendedColError(updateRes.error)) {
    vehiculosExtendedSelectSupported = false;
    updateRes = await sb
      .from('vehiculos_documentos')
      .select(VEHICULOS_SAFE_FALLBACK_COLS)
      .eq('plate', existing.plate)
      .maybeSingle();
  }

  let approachMoved = false;
  const activeDriverRide = activeDriverRideRes.data as { ride_id?: string } | null;
  if (activeDriverRide?.ride_id) {
    approachMoved = evaluateAndTrackDriverApproach(
      activeDriverRide.ride_id,
      nextLat,
      nextLng,
      params.speedKmh ?? null
    );
  }

  const row = updateRes.data
    ? ({ ...existing, ...(updateRes.data as Partial<VehiculoRow>) } as VehiculoRow)
    : existing;
  return {
    vehicle: enrichVehiculoRow(row, activeDrivers.has(row.driver_uid)),
    approachMoved,
  };
}

export async function setVehiculoAvailability(
  driverUid: string,
  plate: string,
  isAvailable: boolean
): Promise<VehiculoRow> {
  const [existing, driverUser] = await Promise.all([
    getVehiculoByPlate(plate),
    getUsuarioByUid(driverUid),
  ]);
  if (!existing || existing.driver_uid !== driverUid) {
    throw new Error('No eres propietario de esta placa.');
  }
  const acctUpper = String(driverUser?.account_status || '').trim().toUpperCase();
  const estVerUpper = String(driverUser?.estado_verificacion || '').trim().toUpperCase();
  const isApprovedOrVerifiedUser =
    acctUpper === 'APROBADO' || estVerUpper === 'VERIFICADO' || estVerUpper === 'APROBADO';
  const isPendienteConPermisoUser =
    !isApprovedOrVerifiedUser &&
    (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO');
  const isPendienteSinPermisoUser =
    !isApprovedOrVerifiedUser &&
    !isPendienteConPermisoUser &&
    (acctUpper === 'PENDIENTE_SIN_PERMISO' || estVerUpper === 'PENDIENTE_SIN_PERMISO');
  const effectiveStatus: AccountStatus = isApprovedOrVerifiedUser
    ? 'APROBADO'
    : driverUser?.account_status === 'RECHAZADO' || existing.verification_status === 'RECHAZADO'
    ? 'RECHAZADO'
    : isPendienteConPermisoUser
    ? 'PENDIENTE_CON_PERMISO'
    : isPendienteSinPermisoUser
    ? 'PENDIENTE_SIN_PERMISO'
    : driverUser?.account_status ?? existing.verification_status;
  const driverSplitStatus = resolveDriverStatus({
    driverStatus: driverUser?.estado_conductor,
    accountStatus: effectiveStatus,
    estadoVerificacion: driverUser?.estado_verificacion,
    role: driverUser?.role || 'driver',
  });
  const provisionalUntil =
    driverUser?.permiso_provisional_hasta ?? existing.permiso_provisional_hasta ?? null;

  if (isAvailable) {
    const driverMetrics = await getQuickTrustMetricsForUid(driverUid).catch(() => null);
    if (
      Boolean(driverUser?.bloqueado) ||
      Boolean(driverUser?.is_blocked) ||
      (driverMetrics && driverMetrics.ratingAvg <= 1.4)
    ) {
      throw new Error(
        'Cuenta suspendida por baja calificación (promedio 1 estrella). Contacta al Administrador.'
      );
    }
    if (existing.is_blocked) {
      throw new Error('Tu cuenta tiene bloqueos pendientes para conectarte.');
    }
    if (driverSplitStatus === 'BLOQUEADO_CONDUCTOR') {
      throw new Error(
        'Tu permiso de Conductor está bloqueado por el Administrador. Tu modo Pasajero sigue activo si deseas pedir viajes.'
      );
    }
    if (
      !canDriverWorkWithSplitStatus(
        driverSplitStatus,
        provisionalUntil,
        undefined,
        effectiveStatus,
        driverUser?.estado_verificacion
      )
    ) {
      if (isProvisionalPermissionExpired(effectiveStatus, provisionalUntil)) {
        const formatted = formatProvisionalDateEs(provisionalUntil);
        throw new Error(
          `Tu permiso provisional de conductor venció${formatted ? ` el ${formatted}` : ''}. Sube tus documentos pendientes para poder conectarte.`
        );
      }
      throw new Error(
        'Tu modo Conductor está pendiente de documentos o aprobación por el Administrador (tu perfil de Pasajero sigue activo).'
      );
    }
    const pendingRating = await getPendingUnratedRideForRole(driverUid, 'driver');
    if (pendingRating) {
      const err = new Error(
        'Tienes un viaje finalizado pendiente por calificar. Envía tu calificación con estrellas y comentario antes de conectarte.'
      );
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  const nextStatus: DriverServiceStatus = isAvailable ? 'DISPONIBLE' : 'DESCONECTADO';
  const updated = await updateVehiculoServiceStatus(plate, driverUid, isAvailable, nextStatus);
  if (!updated) {
    throw new Error('No se pudo actualizar la disponibilidad de la moto.');
  }
  return updated;
}

function isMissingDemandRadarColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('buscando_moto') ||
    msg.includes('ubicacion_lat_aprox') ||
    msg.includes('ubicacion_lng_aprox') ||
    msg.includes('buscando_moto_actualizado_at') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

export async function updatePassengerPresenceInSupabase(params: {
  uid: string;
  buscandoMoto: boolean;
  lat?: number | null;
  lng?: number | null;
}): Promise<{ buscandoMoto: boolean; updatedAtIso: string }> {
  const sb = getSupabaseAdmin();
  const user = await getUsuarioByUid(params.uid);
  if (!user) {
    return { buscandoMoto: false, updatedAtIso: new Date().toISOString() };
  }

  // Any active passenger (regardless of missing motorcycle/driver docs) may broadcast passenger demand presence
  let allowPresence =
    params.buscandoMoto &&
    isPassengerAllowed({
      passengerStatus: user.estado_pasajero,
      accountStatus: user.account_status,
      role: user.role,
    });

  if (allowPresence) {
    const { data: activePassRide } = await sb
      .from('viajes')
      .select('ride_id')
      .eq('passenger_uid', params.uid)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle();
    if (activePassRide) {
      allowPresence = false;
    }
  }

  const state = setPassengerDemandPresence({
    uid: params.uid,
    city: user.city || '',
    buscandoMoto: allowPresence,
    lat: params.lat ?? null,
    lng: params.lng ?? null,
  });

  const updRes = await sb
    .from('usuarios')
    .update({
      buscando_moto: state.buscandoMoto,
      ubicacion_lat_aprox: state.approxLat,
      ubicacion_lng_aprox: state.approxLng,
      buscando_moto_actualizado_at: state.buscandoMoto ? state.updatedAtIso : null,
      updated_at: state.updatedAtIso,
    })
    .eq('uid', params.uid);

  if (updRes.error && !isMissingDemandRadarColError(updRes.error)) {
    throwIfError(updRes.error, 'usuarios.updatePresence');
  }

  return {
    buscandoMoto: state.buscandoMoto,
    updatedAtIso: state.updatedAtIso,
  };
}

export async function getDemandRadarForDriver(params: {
  driverUid: string;
  driverLat?: number | null;
  driverLng?: number | null;
}): Promise<DemandRadarSummary> {
  const sb = getSupabaseAdmin();
  const [driverUser, driverVehicle] = await Promise.all([
    getUsuarioByUid(params.driverUid),
    getVehiculoByDriverUid(params.driverUid),
  ]);

  const isDriverAuthorized =
    Boolean(driverVehicle && driverVehicle.driver_uid === params.driverUid) ||
    driverUser?.role === 'driver' ||
    driverUser?.role === 'both';

  if (!driverUser || !isDriverAuthorized) {
    const err = new Error('Solo conductores registrados pueden consultar el radar de demanda.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  // Cleanup expired (> 3 min inactivity) in memory & Supabase
  const expiredUids = pruneExpiredPassengerPresence();
  const cutoffIso = new Date(Date.now() - PRESENCE_INACTIVITY_TTL_MS).toISOString();

  if (expiredUids.length > 0) {
    const expireByUidRes = await sb
      .from('usuarios')
      .update({ buscando_moto: false })
      .in('uid', expiredUids);
    if (expireByUidRes.error && !isMissingDemandRadarColError(expireByUidRes.error)) {
      console.warn('[DemandRadar] expireByUidRes:', expireByUidRes.error.message);
    }
  }

  // Also expire stale Supabase rows older than 3 min and fetch active searching rows
  await sb
    .from('usuarios')
    .update({ buscando_moto: false })
    .eq('buscando_moto', true)
    .lt('buscando_moto_actualizado_at', cutoffIso);

  const [activeRidesRes, searchingUsersRes] = await Promise.all([
    sb.from('viajes').select('passenger_uid').eq('status', 'active').limit(50),
    sb
      .from('usuarios')
      .select(
        'uid, city, buscando_moto, ubicacion_lat_aprox, ubicacion_lng_aprox, buscando_moto_actualizado_at, updated_at'
      )
      .eq('buscando_moto', true)
      .limit(50),
  ]);

  const activeRidePassengerUids = new Set<string>();
  for (const r of (activeRidesRes.data as Array<{ passenger_uid?: string }>) || []) {
    if (r.passenger_uid) activeRidePassengerUids.add(r.passenger_uid);
  }

  const externalSupabaseRows =
    searchingUsersRes.error && isMissingDemandRadarColError(searchingUsersRes.error)
      ? []
      : ((searchingUsersRes.data as Array<{
          uid: string;
          city: string;
          buscando_moto?: boolean;
          ubicacion_lat_aprox?: number | null;
          ubicacion_lng_aprox?: number | null;
          buscando_moto_actualizado_at?: string | null;
          updated_at?: string;
        }>) || []);

  const resolvedLat =
    typeof params.driverLat === 'number'
      ? params.driverLat
      : typeof driverVehicle?.current_lat === 'number'
      ? driverVehicle.current_lat
      : null;
  const resolvedLng =
    typeof params.driverLng === 'number'
      ? params.driverLng
      : typeof driverVehicle?.current_lng === 'number'
      ? driverVehicle.current_lng
      : null;

  return buildDriverDemandRadar({
    driverUid: params.driverUid,
    driverLat: resolvedLat,
    driverLng: resolvedLng,
    driverCity: driverUser.city || driverVehicle?.city || '',
    activeRidePassengerUids,
    externalSupabaseRows,
  });
}

export const PASSENGER_REQUIRED_DOCS: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
];

export function computeDocLists(
  role: UserRole,
  fotoPerfilPath: string,
  v?: Partial<VehiculoRow> | null,
  extra?: {
    uid?: string;
    cedulaFrentePath?: string;
    selfieWithIdPath?: string;
    platePhotoPath?: string;
    existingSubmitted?: KycDocType[];
  }
): { submittedDocs: KycDocType[]; missingDocs: KycDocType[] } {
  const submittedSet = new Set<KycDocType>();
  if (fotoPerfilPath) submittedSet.add('profile_live');
  if (extra?.cedulaFrentePath) submittedSet.add('cedula_front');
  if (extra?.selfieWithIdPath) submittedSet.add('selfie_with_id');
  if (extra?.platePhotoPath) submittedSet.add('plate_photo');

  if (extra?.uid) {
    const fallbackExtra = userExtraPathFallbackMap.get(extra.uid);
    if (fallbackExtra?.cedulaFrentePath) submittedSet.add('cedula_front');
    if (fallbackExtra?.selfieWithIdPath) submittedSet.add('selfie_with_id');
    if (fallbackExtra?.platePhotoPath) submittedSet.add('plate_photo');
    for (const d of userStorageDocFallbackMap.get(extra.uid) || []) {
      submittedSet.add(d);
    }
  }
  if (Array.isArray(extra?.existingSubmitted)) {
    for (const d of extra.existingSubmitted) {
      submittedSet.add(d);
    }
  }
  if (v) {
    if (v.cedula_frente_path) submittedSet.add('cedula_front');
    if (v.cedula_reverso_path) submittedSet.add('cedula_back');
    if (v.licencia_path) submittedSet.add('driver_license');
    if (v.soat_path) submittedSet.add('soat');
    if (v.tarjeta_propiedad_path) submittedSet.add('property_card');
    if (v.selfie_con_cedula_path) submittedSet.add('selfie_with_id');
    if (v.plate_photo_path) submittedSet.add('plate_photo');
    if (v.foto_vehiculo_path) submittedSet.add('vehicle_photo');
  }

  const requiredDocs: readonly KycDocType[] =
    role === 'driver' || role === 'both'
      ? DRIVER_REQUIRED_DOCS
      : PASSENGER_REQUIRED_DOCS;

  const submittedDocs = ALL_KYC_DOC_TYPES.filter((d) => submittedSet.has(d));
  const missingDocs = requiredDocs.filter((d) => !submittedSet.has(d));
  return { submittedDocs, missingDocs };
}

export function buildKycApplicationView(
  u: UsuarioRow,
  v?: VehiculoRow | null,
  resolvedAuthorityRole?: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER',
  driverVehicles?: VehiculoRow[]
) {
  const ownDriverVehicles = (driverVehicles || []).filter((item) => item.driver_uid === u.uid);
  const ownedPrimaryVeh = v && v.driver_uid === u.uid ? v : ownDriverVehicles[0] || null;
  const isDriverUser = isDriverRoleOrProfile({
    role: u.role,
    es_conductor: u.es_conductor,
    vehicles: ownDriverVehicles.length > 0 ? ownDriverVehicles : ownedPrimaryVeh ? [ownedPrimaryVeh] : [],
  });
  const isPassengerOnly = !isDriverUser;
  const effectiveVeh = isPassengerOnly ? null : ownedPrimaryVeh;
  const { submittedDocs, missingDocs } = computeDocLists(
    isDriverUser ? (u.role === 'passenger' ? 'both' : u.role) : u.role,
    u.foto_perfil_path,
    effectiveVeh,
    {
      uid: u.uid,
      cedulaFrentePath: u.cedula_frente_path,
      selfieWithIdPath: u.selfie_con_cedula_path,
      platePhotoPath: isPassengerOnly ? '' : u.plate_photo_path,
      existingSubmitted: Array.isArray(u.documentos_subidos) ? u.documentos_subidos : undefined,
    }
  );
  const acctUpper = String(u.account_status || '').trim().toUpperCase();
  const estVerUpper = String(u.estado_verificacion || '').trim().toUpperCase();
  const isBlockedOrRejected = Boolean(u.bloqueado || u.is_blocked) || acctUpper === 'RECHAZADO';
  const isApprovedOrVerifiedInDb =
    !isBlockedOrRejected &&
    (acctUpper === 'APROBADO' || estVerUpper === 'VERIFICADO' || estVerUpper === 'APROBADO');
  const isPendienteConPermisoInDb =
    !isBlockedOrRejected &&
    !isApprovedOrVerifiedInDb &&
    (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO');
  const isPendienteSinPermisoInDb =
    !isBlockedOrRejected &&
    !isApprovedOrVerifiedInDb &&
    !isPendienteConPermisoInDb &&
    (acctUpper === 'PENDIENTE_SIN_PERMISO' || estVerUpper === 'PENDIENTE_SIN_PERMISO');

  const provisionalUntil = isApprovedOrVerifiedInDb
    ? null
    : resolveUsuarioProvisionalUntil(u) || (effectiveVeh ? resolveVehiculoProvisionalUntil(effectiveVeh) : null) || null;
  const pendingReviewDocs =
    isApprovedOrVerifiedInDb || isPendienteConPermisoInDb ? [] : resolvePendingReviewDocs(u);
  const actualizadoParaRevision =
    isApprovedOrVerifiedInDb || isPendienteConPermisoInDb
      ? false
      : Boolean(
          u.actualizado_para_revision ||
            actualizadoParaRevisionFallbackMap.get(u.uid) ||
            pendingReviewDocs.length > 0 ||
            (u.rejection_reason || '').includes('Actualizado - Listo para revisión') ||
            (u.rejection_reason || '').includes('Cambio en revisión por el administrador')
        );
  const rawUpperRole = String(u.role || '').trim().toUpperCase();
  const fallbackAuthority: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER' =
    rawUpperRole === 'SUPER_ADMIN'
      ? 'SUPER_ADMIN'
      : rawUpperRole === 'ADMIN'
      ? 'ADMIN'
      : rawUpperRole === 'SOPORTE' || rawUpperRole === 'MODERADOR' || rawUpperRole === 'COORDINADOR'
      ? 'SOPORTE'
      : 'USER';
  const authorityRole = resolvedAuthorityRole || fallbackAuthority;

  const normalizedAccountStatus: AccountStatus = isApprovedOrVerifiedInDb
    ? 'APROBADO'
    : isPendienteConPermisoInDb
    ? 'PENDIENTE_CON_PERMISO'
    : isPendienteSinPermisoInDb
    ? 'PENDIENTE_SIN_PERMISO'
    : u.account_status;

  const normalizedUsuarioForSync: UsuarioRow = isApprovedOrVerifiedInDb
    ? {
        ...u,
        account_status: 'APROBADO',
        estado_conductor: isPassengerOnly ? u.estado_conductor : 'APROBADO',
        actualizado_para_revision: false,
        documentos_en_revision: [],
        permiso_provisional_hasta: null,
      }
    : {
        ...u,
        account_status: normalizedAccountStatus,
        ...(isPendienteConPermisoInDb
          ? { actualizado_para_revision: false, documentos_en_revision: [] }
          : {}),
      };
  const withSplit = attachSplitStatusSync(normalizedUsuarioForSync);
  const licenseFb = effectiveVeh?.plate ? vehiculoDossierMetaFallbackMap.get(effectiveVeh.plate) : undefined;

  const vehListSource = isPassengerOnly
    ? []
    : driverVehicles && driverVehicles.length > 0
    ? driverVehicles.filter((item) => item.driver_uid === u.uid)
    : effectiveVeh
    ? [effectiveVeh]
    : [];

  const activeUpper = (u.active_plate || '').trim().toUpperCase();
  const mappedVehicles: VehicleDossierRecord[] = vehListSource.map((vehItem) => {
    const itemPlate = vehItem.plate || vehItem.placa || '';
    const itemBrand = vehItem.moto_brand || vehItem.marca || '';
    const itemModel = vehItem.moto_model || vehItem.modelo || '';
    const itemColor = vehItem.moto_color || vehItem.color || '';
    const itemType = resolveVehicleType({
      vehicleType: vehItem.vehicle_type || vehItem.tipo_vehiculo || vehiculoTypeFallbackMap.get(itemPlate),
      motoBrand: itemBrand,
      motoModel: itemModel,
      motoColor: itemColor,
      plate: itemPlate,
    });
    const itemFb = vehiculoDossierMetaFallbackMap.get(itemPlate);
    return {
      plate: itemPlate,
      vehicleType: itemType,
      motoBrand: itemBrand,
      motoModel: itemModel,
      motoColor: itemColor,
      verificationStatus:
        isApprovedOrVerifiedInDb && vehItem.verification_status !== 'RECHAZADO' && !vehItem.is_blocked
          ? 'APROBADO'
          : vehItem.verification_status,
      isAvailable: Boolean(vehItem.is_available),
      isBlocked: Boolean(vehItem.is_blocked),
      isActivePlate:
        Boolean(activeUpper && itemPlate.toUpperCase() === activeUpper) ||
        vehListSource.length === 1,
      soatVencimiento:
        normalizeLicenseExpiryDate(vehItem.soat_vencimiento) || itemFb?.soatVencimiento || null,
      tecnomecanicaVencimiento:
        normalizeLicenseExpiryDate(vehItem.tecno_vencimiento || vehItem.tecnomecanica_vencimiento) ||
        itemFb?.tecnomecanicaVencimiento ||
        null,
      licenciaVencimiento:
        normalizeLicenseExpiryDate(vehItem.licencia_vencimiento) ||
        itemFb?.licenciaVencimiento ||
        null,
      fotoVehiculoPath: vehItem.foto_vehiculo_path || itemFb?.fotoVehiculoPath || '',
      docs: {},
      docPaths: {
        vehicle_photo: vehItem.foto_vehiculo_path || itemFb?.fotoVehiculoPath || undefined,
        plate_photo: vehItem.plate_photo_path || undefined,
        property_card: vehItem.tarjeta_propiedad_path || undefined,
        soat: vehItem.soat_path || undefined,
        driver_license: vehItem.licencia_path || undefined,
      },
    };
  });

  const primaryVehicleType: VehicleType = effectiveVeh
    ? resolveVehicleType({
        vehicleType: effectiveVeh.vehicle_type || effectiveVeh.tipo_vehiculo || vehiculoTypeFallbackMap.get(effectiveVeh.plate),
        motoBrand: effectiveVeh.moto_brand || effectiveVeh.marca,
        motoModel: effectiveVeh.moto_model || effectiveVeh.modelo,
        motoColor: effectiveVeh.moto_color || effectiveVeh.color,
        plate: effectiveVeh.plate || effectiveVeh.placa,
      })
    : 'moto';

  return {
    uid: u.uid,
    email: u.email,
    full_name: u.full_name,
    phone: u.phone,
    phone_verified: u.phone_verified ? 1 : 0,
    document_number: u.document_number,
    city: u.city,
    role: u.role,
    authority_role: authorityRole,
    emergency_contact_name: u.emergency_contact_name,
    emergency_contact_phone: u.emergency_contact_phone,
    plate: isPassengerOnly ? '' : effectiveVeh?.plate || effectiveVeh?.placa || u.active_plate || '',
    vehicle_type: isPassengerOnly ? undefined : primaryVehicleType,
    moto_brand: isPassengerOnly ? '' : effectiveVeh?.moto_brand || effectiveVeh?.marca || '',
    moto_model: isPassengerOnly ? '' : effectiveVeh?.moto_model || effectiveVeh?.modelo || '',
    moto_color: isPassengerOnly ? '' : effectiveVeh?.moto_color || effectiveVeh?.color || '',
    base_fare: effectiveVeh?.base_fare ?? 2000,
    rate_per_minute: effectiveVeh?.rate_per_minute ?? 450,
    account_status: normalizedUsuarioForSync.account_status,
    estado_verificacion:
      isApprovedOrVerifiedInDb
        ? u.estado_verificacion || 'VERIFICADO'
        : isPendienteConPermisoInDb
        ? 'PENDIENTE_CON_PERMISO'
        : isPendienteSinPermisoInDb
        ? 'PENDIENTE_SIN_PERMISO'
        : u.estado_verificacion || u.account_status,
    es_conductor:
      isPendienteConPermisoInDb || resolveEsConductorFlag(u, vehListSource.length > 0),
    verificado_admin:
      u.verificado_admin === true
        ? true
        : isApprovedOrVerifiedInDb || isPendienteConPermisoInDb
        ? true
        : u.verificado_admin === false
        ? false
        : null,
    estado_documentos: u.estado_documentos ?? null,
    estado_pasajero: withSplit.estado_pasajero,
    estado_conductor: withSplit.estado_conductor,
    permiso_provisional_hasta: provisionalUntil,
    actualizado_para_revision: actualizadoParaRevision,
    is_blocked: Boolean(effectiveVeh?.is_blocked || u.is_blocked || u.bloqueado || u.account_status === 'RECHAZADO'),
    bloqueado: Boolean(u.bloqueado || u.is_blocked || effectiveVeh?.is_blocked),
    rating_avg:
      typeof u.calificacion_promedio === 'number' && Number.isFinite(u.calificacion_promedio)
        ? Number(u.calificacion_promedio)
        : typeof u.rating_avg === 'number' && Number.isFinite(u.rating_avg)
        ? Number(u.rating_avg)
        : typeof effectiveVeh?.rating_avg === 'number' && Number.isFinite(effectiveVeh.rating_avg)
        ? Number(effectiveVeh.rating_avg)
        : 5.0,
    rejection_reason: u.rejection_reason || '',
    reviewed_by: u.reviewed_by || '',
    reviewed_at: u.reviewed_at || '',
    created_at: u.created_at,
    updated_at: u.updated_at,
    photoDocTypes: submittedDocs,
    missingDocTypes: missingDocs,
    pending_review_docs: pendingReviewDocs,
    licencia_conduccion_url: isPassengerOnly
      ? null
      : effectiveVeh?.licencia_conduccion_url ||
        licenseFb?.licenciaConduccionUrl ||
        effectiveVeh?.licencia_path ||
        null,
    licencia_vencimiento: isPassengerOnly
      ? null
      : normalizeLicenseExpiryDate(effectiveVeh?.licencia_vencimiento) ||
        licenseFb?.licenciaVencimiento ||
        null,
    soat_vencimiento: isPassengerOnly
      ? null
      : normalizeLicenseExpiryDate(effectiveVeh?.soat_vencimiento) ||
        licenseFb?.soatVencimiento ||
        null,
    tecnomecanica_vencimiento: isPassengerOnly
      ? null
      : normalizeLicenseExpiryDate(effectiveVeh?.tecnomecanica_vencimiento) ||
        licenseFb?.tecnomecanicaVencimiento ||
        null,
    foto_vehiculo_path: isPassengerOnly
      ? ''
      : effectiveVeh?.foto_vehiculo_path || licenseFb?.fotoVehiculoPath || '',
    vehicles: mappedVehicles,
    acepto_terminos: Boolean(u.acepto_terminos),
    fecha_aceptacion_terminos: u.fecha_aceptacion_terminos || null,
  };
}

function isMissingDocArrayColumnError(err: { message?: string } | null): boolean {
  const msg = (err?.message || '').toLowerCase();
  return msg.includes('documentos_subidos') || msg.includes('documentos_pendientes');
}

function isMissingLegalColumnError(err: { message?: string } | null): boolean {
  const msg = (err?.message || '').toLowerCase();
  return msg.includes('acepto_terminos') || msg.includes('fecha_aceptacion_terminos');
}

export async function saveRegistrationOrSync(params: {
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  phoneVerified: boolean;
  documentNumber: string;
  city: string;
  role: UserRole;
  emergencyContactName: string;
  emergencyContactPhone: string;
  photoUrl: string;
  plate: string;
  vehicleType?: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  baseFare: number;
  ratePerMinute: number;
  photos: Partial<Record<KycDocType, unknown>>;
  licenseExpiry?: string | null;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  secondVehicle?: {
    plate: string;
    vehicleType: VehicleType;
    motoBrand: string;
    motoModel: string;
    motoColor: string;
    photos?: Partial<Record<KycDocType, unknown>>;
    soatVencimiento?: string | null;
    tecnomecanicaVencimiento?: string | null;
  } | null;
  forceInitialSubmit?: boolean;
  initialAccountStatus?: AccountStatus;
  passwordHash?: string;
  aceptoTerminos?: boolean;
  fechaAceptacionTerminos?: string | null;
}) {
  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.uid);
  const existingVeh = await getVehiculoByDriverUid(params.uid, params.plate || existingUser?.active_plate);

  const roleUpperForVeh = String(params.role || '').trim().toUpperCase();
  const isPrivilegedRole =
    roleUpperForVeh === 'SUPER_ADMIN' ||
    roleUpperForVeh === 'ADMIN' ||
    roleUpperForVeh === 'SOPORTE' ||
    roleUpperForVeh === 'MODERADOR' ||
    roleUpperForVeh === 'COORDINADOR';
  const isDriverRole =
    params.role === 'driver' ||
    params.role === 'both' ||
    Boolean(existingUser?.es_conductor) ||
    (isPrivilegedRole && Boolean(params.plate || existingVeh || existingUser?.active_plate));

  // Ensure plate isn't already owned by a different driver, and avoid inheriting vehicle-specific docs from a different plate
  let plateMatchedVeh: VehiculoRow | null = null;
  if (isDriverRole && params.plate) {
    const plateOwner = await getVehiculoByPlate(params.plate);
    if (plateOwner && plateOwner.driver_uid !== params.uid) {
      const err = new Error(`La placa ${params.plate} ya está registrada por otro conductor.`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
    plateMatchedVeh = plateOwner;
  }
  const samePlateVeh =
    plateMatchedVeh ||
    (existingVeh && (!params.plate || existingVeh.plate.toUpperCase() === params.plate.toUpperCase())
      ? existingVeh
      : null);

  const vehTypeParam = params.vehicleType || samePlateVeh?.vehicle_type || existingVeh?.vehicle_type || 'moto';
  const uploadedPaths = await uploadKycPhotosToBucket(params.uid, params.photos, vehTypeParam);

  const finalFotoPerfilPath = uploadedPaths.profile_live || existingUser?.foto_perfil_path || '';
  const finalCedulaFrentePath =
    uploadedPaths.cedula_front ||
    samePlateVeh?.cedula_frente_path ||
    existingVeh?.cedula_frente_path ||
    existingUser?.cedula_frente_path ||
    '';
  const finalSelfieWithIdPath =
    uploadedPaths.selfie_with_id ||
    samePlateVeh?.selfie_con_cedula_path ||
    existingVeh?.selfie_con_cedula_path ||
    existingUser?.selfie_con_cedula_path ||
    '';
  const finalPlatePhotoPath =
    uploadedPaths.plate_photo ||
    samePlateVeh?.plate_photo_path ||
    (!params.plate ? existingUser?.plate_photo_path || '' : '');
  const finalFotoVehiculoPath =
    uploadedPaths.vehicle_photo || samePlateVeh?.foto_vehiculo_path || '';

  userExtraPathFallbackMap.set(params.uid, {
    cedulaFrentePath: finalCedulaFrentePath,
    selfieWithIdPath: finalSelfieWithIdPath,
    platePhotoPath: finalPlatePhotoPath || existingUser?.plate_photo_path || '',
  });

  const finalVehPaths = {
    cedula_frente_path: finalCedulaFrentePath,
    cedula_reverso_path:
      uploadedPaths.cedula_back || samePlateVeh?.cedula_reverso_path || existingVeh?.cedula_reverso_path || '',
    licencia_path:
      uploadedPaths.driver_license || samePlateVeh?.licencia_path || existingVeh?.licencia_path || '',
    soat_path: uploadedPaths.soat || samePlateVeh?.soat_path || '',
    tarjeta_propiedad_path:
      uploadedPaths.property_card || samePlateVeh?.tarjeta_propiedad_path || '',
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    foto_vehiculo_path: finalFotoVehiculoPath,
  };

  const { submittedDocs, missingDocs } = computeDocLists(
    params.role,
    finalFotoPerfilPath,
    isDriverRole ? finalVehPaths : null,
    {
      uid: params.uid,
      cedulaFrentePath: finalCedulaFrentePath,
      selfieWithIdPath: finalSelfieWithIdPath,
      platePhotoPath: finalPlatePhotoPath,
      existingSubmitted: existingUser?.documentos_subidos,
    }
  );

  const uploadedDocTypes = Object.keys(uploadedPaths) as KycDocType[];
  const uploadedNewPhotosCount = uploadedDocTypes.length;
  const isExistingUserPhotoUpdate =
    !params.forceInitialSubmit && Boolean(existingUser) && uploadedNewPhotosCount > 0;

  const existingPassengerStatus = existingUser
    ? resolvePassengerStatus({
        passengerStatus: existingUser.estado_pasajero,
        accountStatus: existingUser.account_status,
        role: existingUser.role,
      })
    : params.initialAccountStatus === 'APROBADO' || params.initialAccountStatus === 'PENDIENTE_CON_PERMISO'
    ? 'ACTIVO'
    : 'BLOQUEADO';
  const nextPassengerStatus: PassengerAccountStatus =
    existingPassengerStatus === 'BLOQUEADO' ? 'BLOQUEADO' : 'ACTIVO';

  const existingDriverStatus = existingUser
    ? resolveDriverStatus({
        driverStatus: existingUser.estado_conductor,
        accountStatus: existingUser.account_status,
        role: existingUser.role,
      })
    : 'PENDIENTE_DOCUMENTOS';

  const existingAcctUpper = String(existingUser?.account_status || '').trim().toUpperCase();
  const existingEstVerUpper = String(existingUser?.estado_verificacion || '').trim().toUpperCase();
  const existingAlreadyApproved =
    !Boolean(existingUser?.bloqueado || existingUser?.is_blocked) &&
    existingAcctUpper !== 'RECHAZADO' &&
    (existingAcctUpper === 'APROBADO' ||
      existingEstVerUpper === 'VERIFICADO' ||
      existingEstVerUpper === 'APROBADO');
  const existingHasProvisionalPermit =
    !Boolean(existingUser?.bloqueado || existingUser?.is_blocked) &&
    existingAcctUpper !== 'RECHAZADO' &&
    (existingAcctUpper === 'PENDIENTE_CON_PERMISO' ||
      existingEstVerUpper === 'PENDIENTE_CON_PERMISO');

  let nextDriverStatus: DriverAccountStatus;
  if (!existingUser && params.initialAccountStatus === 'APROBADO' && isDriverRole) {
    nextDriverStatus = 'APROBADO';
  } else if (params.forceInitialSubmit || !existingUser) {
    nextDriverStatus = 'PENDIENTE_DOCUMENTOS';
  } else if (existingHasProvisionalPermit) {
    nextDriverStatus = 'PENDIENTE_DOCUMENTOS';
  } else if (existingAlreadyApproved && !isExistingUserPhotoUpdate) {
    nextDriverStatus = 'APROBADO';
  } else if (
    (existingUser.role === 'passenger' && isDriverRole) ||
    existingDriverStatus === 'BLOQUEADO_CONDUCTOR' ||
    isExistingUserPhotoUpdate
  ) {
    nextDriverStatus = 'PENDIENTE_DOCUMENTOS';
  } else {
    nextDriverStatus = existingDriverStatus;
  }

  let nextStatus: AccountStatus;
  if (!existingUser && params.initialAccountStatus) {
    nextStatus = params.initialAccountStatus;
  } else if (params.forceInitialSubmit || !existingUser) {
    nextStatus = params.initialAccountStatus || 'PENDIENTE_VERIFICACION';
  } else if (existingHasProvisionalPermit) {
    nextStatus = 'PENDIENTE_CON_PERMISO';
  } else if (existingAlreadyApproved && !isExistingUserPhotoUpdate) {
    nextStatus = 'APROBADO';
  } else if (
    (existingUser.role === 'passenger' && isDriverRole) ||
    existingUser.account_status === 'RECHAZADO' ||
    isExistingUserPhotoUpdate
  ) {
    nextStatus = 'PENDIENTE_VERIFICACION';
  } else {
    nextStatus = existingUser.account_status;
  }

  const shouldFlagUpdatedForReview =
    isExistingUserPhotoUpdate && !existingHasProvisionalPermit;
  const previousPendingReview = existingUser ? resolvePendingReviewDocs(existingUser) : [];
  const nextPendingReviewDocs: KycDocType[] = shouldFlagUpdatedForReview
    ? ALL_KYC_DOC_TYPES.filter(
        (d) => previousPendingReview.includes(d) || uploadedDocTypes.includes(d)
      )
    : existingHasProvisionalPermit
    ? []
    : previousPendingReview;
  pendingReviewDocsFallbackMap.set(params.uid, nextPendingReviewDocs);

  const nowIso = new Date().toISOString();
  const resolvedPlate = isDriverRole ? params.plate || existingUser?.active_plate || '' : '';

  const pendingNote = shouldFlagUpdatedForReview
    ? formatPendingReviewReason(nextPendingReviewDocs, existingUser?.rejection_reason)
    : nextStatus === 'PENDIENTE_VERIFICACION'
    ? missingDocs.length === 0
      ? existingUser?.rejection_reason || ''
      : existingUser?.rejection_reason?.startsWith('Pendiente por documentos')
      ? `Pendiente por documentos: ${missingDocs.map((d) => DOC_LABELS_ES[d]).join(', ')}`
      : existingUser?.rejection_reason || ''
    : existingUser?.rejection_reason || '';

  const finalAceptoTerminos =
    params.aceptoTerminos !== undefined
      ? Boolean(params.aceptoTerminos)
      : Boolean(existingUser?.acepto_terminos);
  const finalFechaAceptacionTerminos = finalAceptoTerminos
    ? params.fechaAceptacionTerminos || existingUser?.fecha_aceptacion_terminos || nowIso
    : existingUser?.fecha_aceptacion_terminos || null;

  const wasPreviouslyApprovedOrRejected =
    existingUser?.account_status === 'APROBADO' || existingUser?.account_status === 'RECHAZADO';
  const nextProvisionalUntil =
    (nextStatus === 'PENDIENTE_VERIFICACION' || nextStatus === 'PENDIENTE_CON_PERMISO') &&
    !wasPreviouslyApprovedOrRejected
      ? existingUser?.permiso_provisional_hasta || existingVeh?.permiso_provisional_hasta || null
      : null;

  const nextActualizadoParaRevision = shouldFlagUpdatedForReview
    ? true
    : existingHasProvisionalPermit
    ? false
    : Boolean(existingUser?.actualizado_para_revision);
  actualizadoParaRevisionFallbackMap.set(params.uid, nextActualizadoParaRevision);

  const existingUpperRole = String(existingUser?.role || '').trim().toUpperCase();
  const preservedRole: UserRole =
    existingUpperRole === 'SUPER_ADMIN' ||
    existingUpperRole === 'ADMIN' ||
    existingUpperRole === 'SOPORTE' ||
    existingUpperRole === 'MODERADOR' ||
    existingUpperRole === 'COORDINADOR'
      ? (existingUpperRole as UserRole)
      : params.role;

  const baseUserPayload = {
    uid: params.uid,
    email: params.email || existingUser?.email || '',
    full_name: params.fullName,
    phone: params.phone,
    phone_verified: params.phoneVerified || existingUser?.phone_verified || false,
    document_number: params.documentNumber,
    city: params.city,
    role: preservedRole,
    active_plate: resolvedPlate,
    photo_url: params.photoUrl || existingUser?.photo_url || '',
    foto_perfil_path: finalFotoPerfilPath,
    emergency_contact_name: params.emergencyContactName,
    emergency_contact_phone: params.emergencyContactPhone,
    account_status: nextStatus,
    rejection_reason: pendingNote,
    reviewed_by: nextStatus === 'PENDIENTE_VERIFICACION' && !existingUser ? '' : existingUser?.reviewed_by || '',
    reviewed_at: nextStatus === 'PENDIENTE_VERIFICACION' && !existingUser ? null : existingUser?.reviewed_at || null,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeLegalCols = true;
  let includeProvisionalCol = true;
  let includeExtraKycCols = true;
  let includePendingReviewCol = true;
  let includeSplitStatusCols = true;
  let includeAdmissionCols = !existingUser;
  let includeUsuarioAliasCols = usuariosAliasColsSupported;
  let includePasswordHashCol = Boolean(params.passwordHash);

  const attemptUsuarioUpsert = async () => {
    const payload: Record<string, unknown> = { ...baseUserPayload };
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeLegalCols) {
      payload.acepto_terminos = finalAceptoTerminos;
      payload.fecha_aceptacion_terminos = finalFechaAceptacionTerminos;
    }
    if (includeProvisionalCol) {
      payload.permiso_provisional_hasta = nextProvisionalUntil;
    }
    if (includeExtraKycCols) {
      payload.cedula_frente_path = finalCedulaFrentePath;
      payload.selfie_con_cedula_path = finalSelfieWithIdPath;
      payload.plate_photo_path = finalPlatePhotoPath;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = nextPendingReviewDocs;
    }
    if (includeSplitStatusCols) {
      payload.estado_pasajero = nextPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    if (includeAdmissionCols) {
      payload.verificado_admin = false;
      payload.estado_documentos = nextStatus;
    }
    if (includeUsuarioAliasCols) {
      payload.estado_verificacion = nextStatus;
      payload.es_conductor = Boolean(isDriverRole || resolvedPlate);
    }
    if (includePasswordHashCol && params.passwordHash) {
      payload.password_hash = params.passwordHash;
    }
    return sb.from('usuarios').upsert(payload, { onConflict: 'uid' }).select(USUARIOS_CORE_COLS).single();
  };

  let savedUserRes = await attemptUsuarioUpsert();
  for (let retry = 0; retry < 9 && savedUserRes.error; retry += 1) {
    let handled = false;
    if (isMissingUsuarioAliasColError(savedUserRes.error) && includeUsuarioAliasCols) {
      includeUsuarioAliasCols = false;
      usuariosAliasColsSupported = false;
      handled = true;
    }
    if (isMissingAdmissionColumnError(savedUserRes.error) && includeAdmissionCols) {
      includeAdmissionCols = false;
      handled = true;
    }
    if (isMissingPasswordHashColError(savedUserRes.error) && includePasswordHashCol) {
      includePasswordHashCol = false;
      handled = true;
    }
    if (isMissingSplitStatusColumnError(savedUserRes.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingDocArrayColumnError(savedUserRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingLegalColumnError(savedUserRes.error) && includeLegalCols) {
      includeLegalCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(savedUserRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(savedUserRes.error) && includeExtraKycCols) {
      includeExtraKycCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(savedUserRes.error) && includeProvisionalCol) {
      includeProvisionalCol = false;
      handled = true;
    }
    if (!handled) break;
    savedUserRes = await attemptUsuarioUpsert();
  }
  throwIfError(savedUserRes.error, 'usuarios.upsert');
  provisionalPermissionFallbackMap.set(params.uid, nextProvisionalUntil);
  await saveSplitStatusFallback(params.uid, nextPassengerStatus, nextDriverStatus);

  if (params.passwordHash) {
    await saveUserPasswordHashFallback(
      params.uid,
      normalizeColombianPhone10(params.phone) || params.phone,
      params.passwordHash
    );
  }

  const rawSavedUser = sanitizeUsuarioRow(savedUserRes.data as UsuarioRow);
  const savedUser: UsuarioRow = {
    ...rawSavedUser,
    estado_verificacion: nextStatus,
    es_conductor: Boolean(isDriverRole || resolvedPlate),
    verificado_admin: existingUser ? existingUser.verificado_admin ?? null : false,
    estado_documentos: existingUser ? existingUser.estado_documentos ?? null : 'pendiente',
    estado_pasajero: nextPassengerStatus,
    estado_conductor: nextDriverStatus,
    cedula_frente_path: finalCedulaFrentePath,
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    actualizado_para_revision: nextActualizadoParaRevision,
    permiso_provisional_hasta: nextProvisionalUntil,
    documentos_subidos: submittedDocs,
    documentos_pendientes: missingDocs,
    documentos_en_revision: nextPendingReviewDocs,
    acepto_terminos: rawSavedUser.acepto_terminos ?? finalAceptoTerminos,
    fecha_aceptacion_terminos:
      rawSavedUser.fecha_aceptacion_terminos ?? finalFechaAceptacionTerminos,
  };

  let savedVeh: VehiculoRow | null = existingVeh;
  if (isDriverRole && resolvedPlate) {
    const resolvedPrimaryVehicleType = resolveVehicleType({
      vehicleType: params.vehicleType || vehiculoTypeFallbackMap.get(resolvedPlate),
      motoBrand: params.motoBrand || existingVeh?.moto_brand,
      motoModel: params.motoModel || existingVeh?.moto_model,
      motoColor: params.motoColor || existingVeh?.moto_color,
      plate: resolvedPlate,
    });
    vehiculoTypeFallbackMap.set(resolvedPlate, resolvedPrimaryVehicleType);

    const officialTariff = await getOfficialTariff();
    const resolvedScheme = getTariffForVehicle(officialTariff, resolvedPrimaryVehicleType);
    const canGoOnline =
      canDriverWorkWithSplitStatus(nextDriverStatus, nextProvisionalUntil) &&
      !(existingVeh?.is_blocked ?? false);
    const {
      plate_photo_path: platePhotoPathVal,
      foto_vehiculo_path: fotoVehiculoPathVal,
      ...coreVehPaths
    } = finalVehPaths;
    const baseVehPayload = {
      plate: resolvedPlate,
      driver_uid: params.uid,
      driver_name: params.fullName,
      driver_photo: params.photoUrl || existingVeh?.driver_photo || '',
      driver_badge_code: existingVeh?.driver_badge_code || generateBadgeCode(params.uid),
      moto_brand: params.motoBrand || existingVeh?.moto_brand || '',
      moto_model: params.motoModel || existingVeh?.moto_model || 'Moto',
      moto_color: params.motoColor || existingVeh?.moto_color || '',
      city: params.city,
      base_fare: resolvedScheme.baseFare,
      rate_per_minute: resolvedScheme.ratePerMinute,
      is_available: canGoOnline ? Boolean(existingVeh?.is_available) : false,
      rating_avg: existingVeh?.rating_avg ?? 5.0,
      total_rides: existingVeh?.total_rides ?? 0,
      unsettled_gross: existingVeh?.unsettled_gross ?? 0,
      unsettled_commission: existingVeh?.unsettled_commission ?? 0,
      total_paid_commission: existingVeh?.total_paid_commission ?? 0,
      prepaid_credit: existingVeh?.prepaid_credit ?? 0,
      is_blocked: existingVeh?.is_blocked ?? false,
      verification_status: nextStatus,
      last_ride_id: existingVeh?.last_ride_id || '',
      last_payment_id: existingVeh?.last_payment_id || '',
      ...coreVehPaths,
      updated_at: nowIso,
    };

    const existingLicenseFb = vehiculoDossierMetaFallbackMap.get(resolvedPlate);
    const resolvedLicenseExpiry =
      normalizeLicenseExpiryDate(params.licenseExpiry) ??
      normalizeLicenseExpiryDate(existingVeh?.licencia_vencimiento) ??
      normalizeLicenseExpiryDate(existingUser?.licencia_vencimiento) ??
      existingLicenseFb?.licenciaVencimiento ??
      null;
    const resolvedSoatExpiry =
      normalizeLicenseExpiryDate(params.soatVencimiento) ??
      normalizeLicenseExpiryDate(existingVeh?.soat_vencimiento) ??
      normalizeLicenseExpiryDate(existingUser?.soat_vencimiento) ??
      existingLicenseFb?.soatVencimiento ??
      null;
    const resolvedTecnoExpiry =
      normalizeLicenseExpiryDate(params.tecnomecanicaVencimiento) ??
      normalizeLicenseExpiryDate(
        existingVeh?.tecno_vencimiento || existingVeh?.tecnomecanica_vencimiento
      ) ??
      normalizeLicenseExpiryDate(existingUser?.tecno_vencimiento) ??
      existingLicenseFb?.tecnomecanicaVencimiento ??
      null;
    const resolvedLicenseUrl = uploadedPaths.driver_license
      ? await createLicenseSignedUrl(uploadedPaths.driver_license)
      : existingVeh?.licencia_conduccion_url ||
        existingLicenseFb?.licenciaConduccionUrl ||
        (finalVehPaths.licencia_path ? await createLicenseSignedUrl(finalVehPaths.licencia_path) : '');
    setVehiculoDossierMetaFallback(resolvedPlate, {
      licenciaConduccionUrl: resolvedLicenseUrl || undefined,
      licenciaVencimiento: resolvedLicenseExpiry,
      soatVencimiento: resolvedSoatExpiry,
      tecnomecanicaVencimiento: resolvedTecnoExpiry,
      fotoVehiculoPath: fotoVehiculoPathVal || undefined,
    });

    const resolvedVehBrand = String(baseVehPayload.moto_brand || '').trim();
    const resolvedVehModel = String(baseVehPayload.moto_model || '').trim();
    const resolvedVehColor = String(baseVehPayload.moto_color || '').trim();
    const fullVehPayload: Record<string, unknown> = {
      ...baseVehPayload,
      usuario_id: params.uid,
      tipo_vehiculo: resolvedPrimaryVehicleType,
      vehicle_type: resolvedPrimaryVehicleType,
      placa: resolvedPlate,
      marca: resolvedVehBrand,
      moto_brand: resolvedVehBrand,
      modelo: resolvedVehModel,
      moto_model: resolvedVehModel,
      color: resolvedVehColor,
      moto_color: resolvedVehColor,
      documentos_subidos: submittedDocs,
      documentos_pendientes: missingDocs,
      plate_photo_path: platePhotoPathVal,
      foto_vehiculo_path: fotoVehiculoPathVal,
      licencia_conduccion_url: resolvedLicenseUrl,
      ...(resolvedLicenseExpiry ? { licencia_vencimiento: resolvedLicenseExpiry } : {}),
      ...(resolvedSoatExpiry ? { soat_vencimiento: resolvedSoatExpiry } : {}),
      ...(resolvedTecnoExpiry
        ? {
            tecno_vencimiento: resolvedTecnoExpiry,
            tecnomecanica_vencimiento: resolvedTecnoExpiry,
          }
        : {}),
    };

    const vehRes = await upsertVehiculoRecordResilient(
      sb,
      fullVehPayload,
      VEHICULOS_CORE_COLS
    );
    throwIfError(vehRes.error, 'vehiculos_documentos.upsert');

    await updateUsuarioVehicleFieldsResilient(
      sb,
      params.uid,
      {
        active_plate: resolvedPlate,
        placa: resolvedPlate,
        marca: resolvedVehBrand,
        modelo: resolvedVehModel,
        color: resolvedVehColor,
        ...(resolvedSoatExpiry ? { soat_vencimiento: resolvedSoatExpiry } : {}),
        ...(resolvedTecnoExpiry ? { tecno_vencimiento: resolvedTecnoExpiry } : {}),
        ...(resolvedLicenseExpiry ? { licencia_vencimiento: resolvedLicenseExpiry } : {}),
        es_conductor: true,
        updated_at: nowIso,
      },
      'usuarios.actualizarVehiculo'
    );
    savedVeh = {
      ...(vehRes.data as VehiculoRow),
      vehicle_type: resolvedPrimaryVehicleType,
      plate_photo_path: platePhotoPathVal,
      foto_vehiculo_path: fotoVehiculoPathVal,
      licencia_conduccion_url: resolvedLicenseUrl || null,
      licencia_vencimiento: resolvedLicenseExpiry,
      soat_vencimiento: resolvedSoatExpiry,
      tecnomecanica_vencimiento: resolvedTecnoExpiry,
      permiso_provisional_hasta: nextProvisionalUntil,
      documentos_subidos: submittedDocs,
      documentos_pendientes: missingDocs,
    };

    if (
      params.secondVehicle &&
      params.secondVehicle.plate &&
      params.secondVehicle.plate !== resolvedPlate
    ) {
      await registerOrUpdateDriverVehicle({
        uid: params.uid,
        plate: params.secondVehicle.plate,
        vehicleType: params.secondVehicle.vehicleType,
        motoBrand: params.secondVehicle.motoBrand,
        motoModel: params.secondVehicle.motoModel,
        motoColor: params.secondVehicle.motoColor,
        photos: params.secondVehicle.photos,
        soatVencimiento: params.secondVehicle.soatVencimiento,
        tecnomecanicaVencimiento: params.secondVehicle.tecnomecanicaVencimiento,
        licenciaVencimiento: resolvedLicenseExpiry,
        setAsActive: false,
      });
    }
  }

  const allDriverVehs = isDriverRole ? await listVehiculosByDriverUid(params.uid).catch(() => []) : [];
  return {
    usuario: savedUser,
    vehiculo: savedVeh,
    application: buildKycApplicationView(savedUser, savedVeh, undefined, allDriverVehs),
  };
}

export async function replaceUserKycDocument(params: {
  uid: string;
  docType: KycDocType;
  imageDataUrl: string;
  licenseExpiry?: string | null;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  vehicleType?: VehicleType;
  plate?: string;
}) {
  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.uid);
  if (!existingUser) {
    const err = new Error('Usuario no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const allUserVehs =
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? []
      : await listVehiculosByDriverUid(params.uid).catch(() => []);
  const cleanParamPlate = (params.plate || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const existingVeh =
    (cleanParamPlate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === cleanParamPlate)
      : undefined) ||
    (params.vehicleType
      ? allUserVehs.find((v) => v.vehicle_type === params.vehicleType)
      : undefined) ||
    (existingUser.active_plate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === existingUser.active_plate.toUpperCase())
      : undefined) ||
    allUserVehs[0] ||
    (await getVehiculoByDriverUid(params.uid, params.plate || existingUser.active_plate));

  const vehType = resolveVehicleType({
    vehicleType: params.vehicleType || existingVeh?.vehicle_type,
    motoBrand: existingVeh?.moto_brand,
    motoModel: existingVeh?.moto_model,
    motoColor: existingVeh?.moto_color,
    plate: existingVeh?.plate || cleanParamPlate,
  });
  const uploadedPaths = await uploadKycPhotosToBucket(
    params.uid,
    {
      [params.docType]: params.imageDataUrl,
    },
    vehType
  );
  const newPath = uploadedPaths[params.docType];
  if (!newPath) {
    throw new Error('No se pudo subir la nueva fotografía al bucket kyc-documentos.');
  }

  const isPrimaryOrSingleVeh =
    !existingVeh ||
    allUserVehs.length <= 1 ||
    existingVeh.plate.toUpperCase() === (existingUser.active_plate || '').trim().toUpperCase();

  const finalFotoPerfilPath =
    params.docType === 'profile_live' ? newPath : existingUser.foto_perfil_path || '';
  const finalCedulaFrentePath =
    params.docType === 'cedula_front'
      ? newPath
      : existingVeh?.cedula_frente_path || existingUser.cedula_frente_path || '';
  const finalSelfieWithIdPath =
    params.docType === 'selfie_with_id'
      ? newPath
      : existingVeh?.selfie_con_cedula_path || existingUser.selfie_con_cedula_path || '';
  const finalPlatePhotoPath =
    params.docType === 'plate_photo' && isPrimaryOrSingleVeh
      ? newPath
      : existingVeh?.plate_photo_path || existingUser.plate_photo_path || '';

  userExtraPathFallbackMap.set(params.uid, {
    cedulaFrentePath: finalCedulaFrentePath,
    selfieWithIdPath: finalSelfieWithIdPath,
    platePhotoPath: finalPlatePhotoPath,
  });

  const existingFallbackDocs = new Set<KycDocType>(userStorageDocFallbackMap.get(params.uid) || []);
  existingFallbackDocs.add(params.docType);
  userStorageDocFallbackMap.set(params.uid, Array.from(existingFallbackDocs));

  const updatedVehPaths: Partial<VehiculoRow> | null = existingVeh
    ? {
        ...existingVeh,
        ...(DOC_PATH_COLUMN[params.docType] ? { [DOC_PATH_COLUMN[params.docType]!]: newPath } : {}),
      }
    : null;

  const { submittedDocs, missingDocs } = computeDocLists(
    existingUser.role,
    finalFotoPerfilPath,
    updatedVehPaths,
    {
      uid: params.uid,
      cedulaFrentePath: finalCedulaFrentePath,
      selfieWithIdPath: finalSelfieWithIdPath,
      platePhotoPath: finalPlatePhotoPath,
      existingSubmitted: Array.from(existingFallbackDocs),
    }
  );

  // Mandatory approval workflow: every new or replaced photo requires Admin/Support validation
  const previousPendingReview = resolvePendingReviewDocs(existingUser);
  const nextPendingReviewDocs: KycDocType[] = ALL_KYC_DOC_TYPES.filter(
    (d) => previousPendingReview.includes(d) || d === params.docType
  );
  const preservedPassengerStatus: PassengerAccountStatus =
    resolvePassengerStatus({
      passengerStatus: existingUser.estado_pasajero,
      accountStatus: existingUser.account_status,
      role: existingUser.role,
    }) === 'BLOQUEADO'
      ? 'BLOQUEADO'
      : 'ACTIVO';
  const nextDriverStatus: DriverAccountStatus = 'PENDIENTE_DOCUMENTOS';
  const nextStatus: AccountStatus = 'PENDIENTE_VERIFICACION';
  const wasApprovedOrRejected =
    existingUser.account_status === 'APROBADO' || existingUser.account_status === 'RECHAZADO';
  const nextProvisionalUntil = wasApprovedOrRejected
    ? null
    : resolveUsuarioProvisionalUntil(existingUser);

  const reviewUpdatedFlag = true;
  const nowIso = new Date().toISOString();

  pendingReviewDocsFallbackMap.set(params.uid, nextPendingReviewDocs);
  actualizadoParaRevisionFallbackMap.set(params.uid, true);
  if (wasApprovedOrRejected) {
    provisionalPermissionFallbackMap.set(params.uid, null);
  }

  const nextReason = formatPendingReviewReason(nextPendingReviewDocs, existingUser.rejection_reason);

  const baseUserUpdate: Record<string, unknown> = {
    foto_perfil_path: finalFotoPerfilPath,
    account_status: nextStatus,
    rejection_reason: nextReason,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeExtraCols = true;
  let includeProvCol = wasApprovedOrRejected;
  let includePendingReviewCol = true;
  let includeSplitStatusCols = true;
  let includeUsuarioAliasCols = usuariosAliasColsSupported;
  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseUserUpdate };
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeExtraCols) {
      payload.cedula_frente_path = finalCedulaFrentePath;
      payload.selfie_con_cedula_path = finalSelfieWithIdPath;
      payload.plate_photo_path = finalPlatePhotoPath;
      payload.actualizado_para_revision = true;
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = null;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = nextPendingReviewDocs;
    }
    if (includeSplitStatusCols) {
      payload.estado_pasajero = preservedPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    if (includeUsuarioAliasCols) {
      payload.estado_verificacion = nextStatus;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.uid).select(USUARIOS_CORE_COLS).single();
  };

  let userRes = await attemptUserUpdate();
  for (let retry = 0; retry < 7 && userRes.error; retry += 1) {
    let handled = false;
    if (isMissingUsuarioAliasColError(userRes.error) && includeUsuarioAliasCols) {
      includeUsuarioAliasCols = false;
      usuariosAliasColsSupported = false;
      handled = true;
    }
    if (isMissingSplitStatusColumnError(userRes.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingDocArrayColumnError(userRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userRes.error) && includeExtraCols) {
      includeExtraCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(userRes.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (!handled) break;
    userRes = await attemptUserUpdate();
  }
  throwIfError(userRes.error, 'usuarios.replaceKycDoc');
  await saveSplitStatusFallback(params.uid, preservedPassengerStatus, nextDriverStatus);

  let updatedVeh: VehiculoRow | null = existingVeh;
  if (existingVeh) {
    const allowWorkAfterPhoto = canDriverWorkWithSplitStatus(nextDriverStatus, nextProvisionalUntil);
    if (!allowWorkAfterPhoto) {
      const prevRt = vehiculoRuntimeMap.get(params.uid) || {};
      vehiculoRuntimeMap.set(params.uid, {
        ...prevRt,
        serviceStatus: 'DESCONECTADO',
      });
    }

    const col = DOC_PATH_COLUMN[params.docType];
    const baseVehUpdate: Record<string, unknown> = {
      verification_status: nextStatus,
      updated_at: nowIso,
    };
    if (!allowWorkAfterPhoto) {
      baseVehUpdate.is_available = false;
    }
    if (col && col !== 'plate_photo_path' && col !== 'foto_vehiculo_path') {
      baseVehUpdate[col] = newPath;
    }

    const isDriverLicenseDoc = params.docType === 'driver_license';
    const isVehiclePhotoDoc = params.docType === 'vehicle_photo';
    const nextLicenseUrl = isDriverLicenseDoc ? await createLicenseSignedUrl(newPath) : null;
    const nextLicenseExpiry = isDriverLicenseDoc
      ? normalizeLicenseExpiryDate(params.licenseExpiry) ??
        normalizeLicenseExpiryDate(existingVeh.licencia_vencimiento) ??
        vehiculoDossierMetaFallbackMap.get(existingVeh.plate)?.licenciaVencimiento ??
        null
      : normalizeLicenseExpiryDate(existingVeh.licencia_vencimiento) ?? null;
    const nextSoatExpiry =
      normalizeLicenseExpiryDate(params.soatVencimiento) ??
      normalizeLicenseExpiryDate(existingVeh.soat_vencimiento) ??
      vehiculoDossierMetaFallbackMap.get(existingVeh.plate)?.soatVencimiento ??
      null;
    const nextTecnoExpiry =
      normalizeLicenseExpiryDate(params.tecnomecanicaVencimiento) ??
      normalizeLicenseExpiryDate(
        existingVeh.tecno_vencimiento || existingVeh.tecnomecanica_vencimiento
      ) ??
      vehiculoDossierMetaFallbackMap.get(existingVeh.plate)?.tecnomecanicaVencimiento ??
      null;

    setVehiculoDossierMetaFallback(existingVeh.plate, {
      ...(isDriverLicenseDoc ? { licenciaConduccionUrl: nextLicenseUrl || undefined, licenciaVencimiento: nextLicenseExpiry } : {}),
      ...(params.soatVencimiento !== undefined ? { soatVencimiento: nextSoatExpiry } : {}),
      ...(params.tecnomecanicaVencimiento !== undefined ? { tecnomecanicaVencimiento: nextTecnoExpiry } : {}),
      ...(isVehiclePhotoDoc ? { fotoVehiculoPath: newPath } : {}),
    });

    let includeVehDocCols = true;
    let includeVehPlatePhotoCol = col === 'plate_photo_path';
    let includeVehProvCol = wasApprovedOrRejected;
    let includeVehLicenseCols = isDriverLicenseDoc && vehiculosLicenseColsSupported;
    let includeVehDossierCols =
      vehiculosDossierColsSupported &&
      (isVehiclePhotoDoc || params.soatVencimiento !== undefined || params.tecnomecanicaVencimiento !== undefined);
    let includeVehAliasCols = vehiculosAliasColsSupported;
    const attemptVehUpdate = async () => {
      const payload: Record<string, unknown> = { ...baseVehUpdate };
      if (includeVehAliasCols) {
        payload.placa = existingVeh.plate;
        payload.usuario_id = params.uid;
        payload.tipo_vehiculo = vehType;
        if (existingVeh.moto_brand || existingVeh.marca) {
          payload.marca = existingVeh.moto_brand || existingVeh.marca;
        }
        if (existingVeh.moto_model || existingVeh.modelo) {
          payload.modelo = existingVeh.moto_model || existingVeh.modelo;
        }
        if (params.tecnomecanicaVencimiento !== undefined && nextTecnoExpiry) {
          payload.tecno_vencimiento = nextTecnoExpiry;
        }
      }
      if (includeVehDocCols) {
        payload.documentos_subidos = submittedDocs;
        payload.documentos_pendientes = missingDocs;
      }
      if (includeVehPlatePhotoCol) {
        payload.plate_photo_path = newPath;
      }
      if (includeVehProvCol) {
        payload.permiso_provisional_hasta = null;
      }
      if (includeVehLicenseCols && isDriverLicenseDoc) {
        payload.licencia_conduccion_url = nextLicenseUrl;
        if (nextLicenseExpiry) {
          payload.licencia_vencimiento = nextLicenseExpiry;
        }
      }
      if (includeVehDossierCols) {
        if (isVehiclePhotoDoc) payload.foto_vehiculo_path = newPath;
        if (params.soatVencimiento !== undefined) payload.soat_vencimiento = nextSoatExpiry;
        if (params.tecnomecanicaVencimiento !== undefined) {
          payload.tecnomecanica_vencimiento = nextTecnoExpiry;
        }
      }
      return sb
        .from('vehiculos_documentos')
        .update(payload)
        .eq('plate', existingVeh.plate)
        .eq('driver_uid', params.uid)
        .select(VEHICULOS_CORE_COLS)
        .single();
    };

    let vehRes = await attemptVehUpdate();
    for (let retry = 0; retry < 7 && vehRes.error; retry += 1) {
      let handled = false;
      if (isMissingVehiculoAliasColError(vehRes.error) && includeVehAliasCols) {
        includeVehAliasCols = false;
        vehiculosAliasColsSupported = false;
        handled = true;
      }
      if (isMissingDossierExtraColError(vehRes.error) && includeVehDossierCols) {
        includeVehDossierCols = false;
        vehiculosDossierColsSupported = false;
        handled = true;
      }
      if (isMissingLicenseExtraColError(vehRes.error) && includeVehLicenseCols) {
        includeVehLicenseCols = false;
        vehiculosLicenseColsSupported = false;
        handled = true;
      }
      if (isMissingDocArrayColumnError(vehRes.error) && includeVehDocCols) {
        includeVehDocCols = false;
        handled = true;
      }
      if (isMissingKycExtraColumnError(vehRes.error) && includeVehPlatePhotoCol) {
        includeVehPlatePhotoCol = false;
        handled = true;
      }
      if (isMissingProvisionalColumnError(vehRes.error) && includeVehProvCol) {
        includeVehProvCol = false;
        handled = true;
      }
      if (!handled) break;
      vehRes = await attemptVehUpdate();
    }
    if (!vehRes.error && vehRes.data) {
      updatedVeh = {
        ...(vehRes.data as VehiculoRow),
        ...(isVehiclePhotoDoc ? { foto_vehiculo_path: newPath } : {}),
        ...(nextSoatExpiry ? { soat_vencimiento: nextSoatExpiry } : {}),
        ...(nextTecnoExpiry ? { tecnomecanica_vencimiento: nextTecnoExpiry } : {}),
        ...(isDriverLicenseDoc
          ? {
              licencia_conduccion_url: nextLicenseUrl,
              licencia_vencimiento: nextLicenseExpiry,
            }
          : {}),
      };
    }

    if (nextSoatExpiry || nextTecnoExpiry || nextLicenseExpiry) {
      await updateUsuarioVehicleFieldsResilient(
        sb,
        params.uid,
        {
          ...(nextSoatExpiry ? { soat_vencimiento: nextSoatExpiry } : {}),
          ...(nextTecnoExpiry ? { tecno_vencimiento: nextTecnoExpiry } : {}),
          ...(nextLicenseExpiry ? { licencia_vencimiento: nextLicenseExpiry } : {}),
          updated_at: nowIso,
        },
        'usuarios.replaceKycDocDates'
      );
    }
  }

  const allSigned = await listUserKycSignedUrlsFull(params.uid);
  const signedUrl = allSigned.photos[params.docType] || '';
  const allAfterVehs =
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? []
      : await listVehiculosByDriverUid(params.uid).catch(() => []);

  const savedUserRow: UsuarioRow = {
    ...(userRes.data as UsuarioRow),
    cedula_frente_path: finalCedulaFrentePath,
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    actualizado_para_revision: true,
    documentos_subidos: submittedDocs,
    documentos_pendientes: missingDocs,
    documentos_en_revision: nextPendingReviewDocs,
    permiso_provisional_hasta: nextProvisionalUntil,
  };

  return {
    docType: params.docType,
    signedUrl,
    photos: allSigned.photos,
    vehicles: allSigned.vehicles,
    reviewUpdatedFlag,
    pendingReviewDocs: nextPendingReviewDocs,
    application: buildKycApplicationView(savedUserRow, updatedVeh, undefined, allAfterVehs),
  };
}

export async function updateDriverLicenseExpiry(uid: string, rawLicenseExpiry: string): Promise<{
  licenciaVencimiento: string;
  licenciaConduccionUrl: string | null;
  vehicle: VehiculoRow | null;
}> {
  const cleanDate = normalizeLicenseExpiryDate(rawLicenseExpiry);
  if (!cleanDate) {
    const err = new Error('Ingresa una fecha de vencimiento válida (formato YYYY-MM-DD).');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const sb = getSupabaseAdmin();
  const vehicles = await listVehiculosByDriverUid(uid);
  const primaryVeh = vehicles[0] || (await getVehiculoByDriverUid(uid));
  if (!primaryVeh) {
    const err = new Error('Aún no tienes un vehículo registrado para asociar la licencia de conducción.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  let resolvedUrl: string | null = primaryVeh.licencia_conduccion_url || null;
  if (!resolvedUrl && primaryVeh.licencia_path) {
    resolvedUrl = await createLicenseSignedUrl(primaryVeh.licencia_path);
  }

  const targetPlates = Array.from(
    new Set([primaryVeh.plate, ...vehicles.map((v) => v.plate)].filter(Boolean))
  );
  const nowIso = new Date().toISOString();
  for (const plate of targetPlates) {
    const existingFb = vehiculoLicenseMetaFallbackMap.get(plate);
    const vehObj = vehicles.find((v) => v.plate === plate) || primaryVeh;
    const plateUrl =
      vehObj.licencia_conduccion_url ||
      existingFb?.licenciaConduccionUrl ||
      (vehObj.licencia_path ? await createLicenseSignedUrl(vehObj.licencia_path) : '');

    vehiculoLicenseMetaFallbackMap.set(plate, {
      licenciaConduccionUrl: plateUrl || undefined,
      licenciaVencimiento: cleanDate,
    });

    if (vehiculosLicenseColsSupported) {
      const payload: Record<string, unknown> = {
        licencia_vencimiento: cleanDate,
        updated_at: nowIso,
      };
      if (plateUrl) {
        payload.licencia_conduccion_url = plateUrl;
      }
      const { error } = await sb
        .from('vehiculos_documentos')
        .update(payload)
        .eq('plate', plate);
      if (error) {
        if (isMissingLicenseExtraColError(error)) {
          vehiculosLicenseColsSupported = false;
        } else {
          throwIfError(error, 'vehiculos.updateLicenseExpiry');
        }
      }
    }
  }

  await updateUsuarioVehicleFieldsResilient(
    sb,
    uid,
    {
      licencia_vencimiento: cleanDate,
      updated_at: nowIso,
    },
    'usuarios.updateLicenseExpiry'
  );

  const updatedPrimary = {
    ...primaryVeh,
    licencia_conduccion_url: resolvedUrl,
    licencia_vencimiento: cleanDate,
  };
  return {
    licenciaVencimiento: cleanDate,
    licenciaConduccionUrl: resolvedUrl,
    vehicle: updatedPrimary,
  };
}

export async function adminApproveUserKycPhoto(params: {
  targetUid: string;
  docType?: KycDocType | null;
  storagePath?: string | null;
  vehicleType?: VehicleType | null;
  plate?: string | null;
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: string;
}) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.targetUid)) {
    const err = new Error('UID de usuario inválido.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.targetUid);
  if (!existingUser) {
    const err = new Error('Usuario no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  let effectiveDocType: KycDocType | null =
    params.docType && (ALL_KYC_DOC_TYPES as readonly string[]).includes(params.docType)
      ? params.docType
      : null;

  const requestedPath = typeof params.storagePath === 'string' ? params.storagePath.trim() : '';
  if (!effectiveDocType && requestedPath) {
    const fileName = requestedPath.split('/').pop() || '';
    effectiveDocType = resolveDocTypeFromFileName(fileName);
  }

  const pathFolder = requestedPath ? getPathVehicleFolder(requestedPath, params.targetUid) : null;
  const allUserVehs =
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? []
      : await listVehiculosByDriverUid(params.targetUid).catch(() => []);
  const cleanParamPlate = (params.plate || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const existingVeh =
    (cleanParamPlate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === cleanParamPlate)
      : undefined) ||
    (pathFolder ? allUserVehs.find((v) => v.vehicle_type === pathFolder) : undefined) ||
    (params.vehicleType ? allUserVehs.find((v) => v.vehicle_type === params.vehicleType) : undefined) ||
    (existingUser.active_plate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === existingUser.active_plate.toUpperCase())
      : undefined) ||
    allUserVehs[0] ||
    (await getVehiculoByDriverUid(params.targetUid, params.plate || existingUser.active_plate));

  const { submittedDocs, missingDocs } = computeDocLists(
    existingUser.role,
    existingUser.foto_perfil_path,
    existingVeh,
    {
      uid: existingUser.uid,
      cedulaFrentePath: existingUser.cedula_frente_path,
      selfieWithIdPath: existingUser.selfie_con_cedula_path,
      platePhotoPath: existingUser.plate_photo_path,
      existingSubmitted: existingUser.documentos_subidos,
    }
  );

  const currentPendingReview = resolvePendingReviewDocs(existingUser);
  const remainingPendingReview = effectiveDocType
    ? currentPendingReview.filter((d) => d !== effectiveDocType)
    : [];

  const allPhotosReviewed = remainingPendingReview.length === 0;
  const preservedPassengerStatus: PassengerAccountStatus =
    resolvePassengerStatus({
      passengerStatus: existingUser.estado_pasajero,
      accountStatus: existingUser.account_status,
      role: existingUser.role,
    }) === 'BLOQUEADO'
      ? 'BLOQUEADO'
      : 'ACTIVO';
  const nextDriverStatus: DriverAccountStatus = allPhotosReviewed ? 'APROBADO' : 'PENDIENTE_DOCUMENTOS';
  const nextStatus: AccountStatus = allPhotosReviewed ? 'APROBADO' : 'PENDIENTE_VERIFICACION';
  const nextActualizadoFlag = !allPhotosReviewed;
  const nextReason = allPhotosReviewed
    ? ''
    : formatPendingReviewReason(remainingPendingReview, existingUser.rejection_reason);
  const nowIso = new Date().toISOString();

  pendingReviewDocsFallbackMap.set(params.targetUid, remainingPendingReview);
  actualizadoParaRevisionFallbackMap.set(params.targetUid, nextActualizadoFlag);
  if (allPhotosReviewed) {
    provisionalPermissionFallbackMap.set(params.targetUid, null);
  }

  const baseUserUpdate: Record<string, unknown> = {
    account_status: nextStatus,
    rejection_reason: nextReason,
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeExtraCols = true;
  let includeProvCol = allPhotosReviewed;
  let includePendingReviewCol = true;
  let includeSplitStatusCols = true;
  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseUserUpdate };
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeExtraCols) {
      payload.actualizado_para_revision = nextActualizadoFlag;
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = null;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = remainingPendingReview;
    }
    if (includeSplitStatusCols) {
      payload.estado_pasajero = preservedPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.targetUid).select(USUARIOS_CORE_COLS).single();
  };

  let userRes = await attemptUserUpdate();
  for (let retry = 0; retry < 6 && userRes.error; retry += 1) {
    let handled = false;
    if (isMissingSplitStatusColumnError(userRes.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingDocArrayColumnError(userRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userRes.error) && includeExtraCols) {
      includeExtraCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(userRes.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (!handled) break;
    userRes = await attemptUserUpdate();
  }
  throwIfError(userRes.error, 'admin.approveKycPhoto.usuario');
  await saveSplitStatusFallback(params.targetUid, preservedPassengerStatus, nextDriverStatus);

  let updatedVeh: VehiculoRow | null = existingVeh;
  if (existingVeh) {
    const baseVehUpdate: Record<string, unknown> = {
      verification_status: nextStatus,
      updated_at: nowIso,
    };

    let includeVehDocCols = true;
    let includeVehProvCol = allPhotosReviewed;
    const attemptVehUpdate = async () => {
      const payload: Record<string, unknown> = { ...baseVehUpdate };
      if (includeVehDocCols) {
        payload.documentos_subidos = submittedDocs;
        payload.documentos_pendientes = missingDocs;
      }
      if (includeVehProvCol) {
        payload.permiso_provisional_hasta = null;
      }
      return sb
        .from('vehiculos_documentos')
        .update(payload)
        .eq('plate', existingVeh.plate)
        .eq('driver_uid', params.targetUid)
        .select(VEHICULOS_CORE_COLS)
        .maybeSingle();
    };

    let vehRes = await attemptVehUpdate();
    for (let retry = 0; retry < 3 && vehRes.error; retry += 1) {
      let handled = false;
      if (isMissingDocArrayColumnError(vehRes.error) && includeVehDocCols) {
        includeVehDocCols = false;
        handled = true;
      }
      if (isMissingProvisionalColumnError(vehRes.error) && includeVehProvCol) {
        includeVehProvCol = false;
        handled = true;
      }
      if (!handled) break;
      vehRes = await attemptVehUpdate();
    }
    if (!vehRes.error && vehRes.data) {
      updatedVeh = vehRes.data as VehiculoRow;
    }
  }

  const docLabel = effectiveDocType
    ? DOC_LABELS_ES[effectiveDocType]
    : requestedPath.split('/').pop() || 'Documento';

  const notifMessage = allPhotosReviewed
    ? `Tu nuevo documento (${docLabel}) fue validado y aprobado por el administrador. Tu cuenta ha sido reactivada a estado APROBADO.`
    : `Tu nuevo documento (${docLabel}) fue aprobado. Aún quedan documentos pendientes por validar: ${remainingPendingReview
        .map((d) => DOC_LABELS_ES[d])
        .join(', ')}.`;

  await createNotification({
    destinatarioUid: params.targetUid,
    remitenteUid: params.reviewerUid,
    remitenteRol: params.reviewerRole || 'ADMIN',
    titulo: 'Tu nuevo documento fue aprobado',
    mensaje: notifMessage,
  }).catch(() => undefined);

  const [fullAfter, allAfterVehs] = await Promise.all([
    listUserKycSignedUrlsFull(params.targetUid),
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? Promise.resolve([] as VehiculoRow[])
      : listVehiculosByDriverUid(params.targetUid).catch(() => []),
  ]);
  const nextProvisional = allPhotosReviewed ? null : resolveUsuarioProvisionalUntil(existingUser);
  const savedUserRow: UsuarioRow = {
    ...(userRes.data as UsuarioRow),
    actualizado_para_revision: nextActualizadoFlag,
    documentos_subidos: submittedDocs,
    documentos_pendientes: missingDocs,
    documentos_en_revision: remainingPendingReview,
    permiso_provisional_hasta: nextProvisional,
  };

  return {
    docType: effectiveDocType,
    photos: fullAfter.photos,
    storageFiles: fullAfter.storageFiles,
    vehicles: fullAfter.vehicles,
    pendingReviewDocs: remainingPendingReview,
    application: buildKycApplicationView(savedUserRow, updatedVeh, undefined, allAfterVehs),
  };
}

export async function adminDeleteUserKycPhoto(params: {
  targetUid: string;
  docType?: KycDocType | null;
  storagePath?: string | null;
  vehicleType?: VehicleType | null;
  plate?: string | null;
  reason?: string;
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: string;
}) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.targetUid)) {
    const err = new Error('UID de usuario inválido.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.targetUid);
  if (!existingUser) {
    const err = new Error('Usuario no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  let effectiveDocType: KycDocType | null =
    params.docType && (ALL_KYC_DOC_TYPES as readonly string[]).includes(params.docType)
      ? params.docType
      : null;

  const requestedPath = typeof params.storagePath === 'string' ? params.storagePath.trim() : '';
  if (requestedPath) {
    if (
      !requestedPath.startsWith(`${params.targetUid}/`) ||
      requestedPath.includes('..') ||
      requestedPath.includes('//')
    ) {
      const err = new Error('Ruta de archivo inválida para el usuario.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    if (!effectiveDocType) {
      const fileName = requestedPath.split('/').pop() || '';
      effectiveDocType = resolveDocTypeFromFileName(fileName);
    }
  }

  if (!effectiveDocType && !requestedPath) {
    const err = new Error('Debes indicar el documento o archivo a eliminar.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const pathFolder = requestedPath ? getPathVehicleFolder(requestedPath, params.targetUid) : null;
  const allUserVehs =
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? []
      : await listVehiculosByDriverUid(params.targetUid).catch(() => []);
  const cleanParamPlate = (params.plate || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const existingVeh =
    (cleanParamPlate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === cleanParamPlate)
      : undefined) ||
    (pathFolder ? allUserVehs.find((v) => v.vehicle_type === pathFolder) : undefined) ||
    (params.vehicleType ? allUserVehs.find((v) => v.vehicle_type === params.vehicleType) : undefined) ||
    (existingUser.active_plate
      ? allUserVehs.find((v) => v.plate.toUpperCase() === existingUser.active_plate.toUpperCase())
      : undefined) ||
    allUserVehs[0] ||
    (await getVehiculoByDriverUid(params.targetUid, params.plate || existingUser.active_plate));

  const targetVehType: VehicleType | null =
    pathFolder ||
    params.vehicleType ||
    (existingVeh
      ? resolveVehicleType({
          vehicleType: existingVeh.vehicle_type,
          motoBrand: existingVeh.moto_brand,
          motoModel: existingVeh.moto_model,
          motoColor: existingVeh.moto_color,
          plate: existingVeh.plate,
        })
      : null);

  const isVehSpecificDoc = Boolean(
    effectiveDocType && VEHICLE_SPECIFIC_DOC_TYPES.includes(effectiveDocType)
  );
  const isSingleOrActiveVeh =
    !existingVeh ||
    allUserVehs.length <= 1 ||
    existingVeh.plate.toUpperCase() === (existingUser.active_plate || '').trim().toUpperCase();

  const pathsToRemove = new Set<string>();
  if (requestedPath) {
    pathsToRemove.add(requestedPath);
  }

  // If targeting a vehicle-specific doc with a known vehicle folder, scan ONLY that vehicle subfolder (plus root legacy ONLY if single vehicle)
  if (targetVehType) {
    const { data: subListed } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .list(`${params.targetUid}/${targetVehType}`, { limit: 100 });
    if (Array.isArray(subListed)) {
      for (const fileObj of subListed) {
        const fileName = String(fileObj.name || '').trim();
        if (!fileName || fileName === '.emptyFolderPlaceholder' || fileName.startsWith('.')) continue;
        const fullPath = `${params.targetUid}/${targetVehType}/${fileName}`;
        if (requestedPath && fullPath === requestedPath) {
          pathsToRemove.add(fullPath);
        } else if (effectiveDocType && resolveDocTypeFromFileName(fileName) === effectiveDocType) {
          pathsToRemove.add(fullPath);
        }
      }
    }
  }

  if (!isVehSpecificDoc || !targetVehType || allUserVehs.length <= 1) {
    const { data: listedFiles } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .list(params.targetUid, { limit: 100 });
    if (Array.isArray(listedFiles)) {
      for (const fileObj of listedFiles) {
        const fileName = String(fileObj.name || '').trim();
        if (!fileName || fileName === '.emptyFolderPlaceholder' || fileName.startsWith('.')) continue;
        if (!fileObj.id && !fileObj.metadata) continue;
        const fullPath = `${params.targetUid}/${fileName}`;
        if (requestedPath && fullPath === requestedPath) {
          pathsToRemove.add(fullPath);
        } else if (effectiveDocType && resolveDocTypeFromFileName(fileName) === effectiveDocType) {
          pathsToRemove.add(fullPath);
        }
      }
    }
  }

  const addIfOwnedPath = (p?: string | null) => {
    if (!p || !p.startsWith(`${params.targetUid}/`)) return;
    if (isVehSpecificDoc && targetVehType) {
      const pf = getPathVehicleFolder(p, params.targetUid);
      if (pf && pf !== targetVehType) return;
    }
    pathsToRemove.add(p);
  };
  if (effectiveDocType === 'profile_live') addIfOwnedPath(existingUser.foto_perfil_path);
  if (effectiveDocType === 'cedula_front') addIfOwnedPath(existingUser.cedula_frente_path);
  if (effectiveDocType === 'selfie_with_id') addIfOwnedPath(existingUser.selfie_con_cedula_path);
  if (effectiveDocType === 'plate_photo' && isSingleOrActiveVeh) {
    addIfOwnedPath(existingUser.plate_photo_path);
  }
  if (effectiveDocType && existingVeh && DOC_PATH_COLUMN[effectiveDocType]) {
    const col = DOC_PATH_COLUMN[effectiveDocType]!;
    const vPath = existingVeh[col];
    if (typeof vPath === 'string') {
      addIfOwnedPath(vPath);
    }
  }

  if (pathsToRemove.size > 0) {
    const { error: removeErr } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .remove(Array.from(pathsToRemove));
    throwIfError(removeErr, 'storage.adminDeleteKycPhoto');
  }

  const finalFotoPerfilPath =
    effectiveDocType === 'profile_live' ? '' : existingUser.foto_perfil_path || '';
  const finalCedulaFrentePath =
    effectiveDocType === 'cedula_front'
      ? ''
      : existingVeh?.cedula_frente_path || existingUser.cedula_frente_path || '';
  const finalSelfieWithIdPath =
    effectiveDocType === 'selfie_with_id'
      ? ''
      : existingVeh?.selfie_con_cedula_path || existingUser.selfie_con_cedula_path || '';
  const finalPlatePhotoPath =
    effectiveDocType === 'plate_photo' && isSingleOrActiveVeh
      ? ''
      : existingUser.plate_photo_path || existingVeh?.plate_photo_path || '';

  userExtraPathFallbackMap.set(params.targetUid, {
    cedulaFrentePath: finalCedulaFrentePath,
    selfieWithIdPath: finalSelfieWithIdPath,
    platePhotoPath: finalPlatePhotoPath,
  });

  if (effectiveDocType && (!isVehSpecificDoc || isSingleOrActiveVeh)) {
    const existingFallbackDocs = (userStorageDocFallbackMap.get(params.targetUid) || []).filter(
      (d) => d !== effectiveDocType
    );
    userStorageDocFallbackMap.set(params.targetUid, existingFallbackDocs);
  }

  const vehCol = effectiveDocType ? DOC_PATH_COLUMN[effectiveDocType] : undefined;
  if (existingVeh && effectiveDocType === 'vehicle_photo') {
    setVehiculoDossierMetaFallback(existingVeh.plate, { fotoVehiculoPath: '' });
  }
  const updatedVehPaths: Partial<VehiculoRow> | null = existingVeh
    ? {
        ...existingVeh,
        ...(vehCol ? { [vehCol]: '' } : {}),
      }
    : null;

  const existingSubmittedFiltered = Array.isArray(existingUser.documentos_subidos)
    ? existingUser.documentos_subidos.filter((d) => d !== effectiveDocType)
    : undefined;

  const { submittedDocs, missingDocs } = computeDocLists(
    existingUser.role,
    finalFotoPerfilPath,
    updatedVehPaths,
    {
      uid: params.targetUid,
      cedulaFrentePath: finalCedulaFrentePath,
      selfieWithIdPath: finalSelfieWithIdPath,
      platePhotoPath: finalPlatePhotoPath,
      existingSubmitted: existingSubmittedFiltered,
    }
  );

  const currentPendingReview = resolvePendingReviewDocs(existingUser);
  const remainingPendingReview = effectiveDocType
    ? currentPendingReview.filter((d) => d !== effectiveDocType)
    : [];

  const docLabel = effectiveDocType
    ? DOC_LABELS_ES[effectiveDocType]
    : requestedPath.split('/').pop() || 'Documento';
  const cleanCustomReason = (params.reason || '').trim();

  const graceEval = evaluateGracePeriodEligibility(missingDocs);
  const nowIso = new Date().toISOString();
  let nextStatus: AccountStatus = 'PENDIENTE_VERIFICACION';
  let nextProvisional: string | null = null;
  let rejectionReasonText = '';
  let notifTitle = '';
  let notifMessage = '';

  if (graceEval.hasCriticalCedulaMissing) {
    nextProvisional = null;
    rejectionReasonText = cleanCustomReason
      ? `${BLOCK_ALERT_CEDULA}. Motivo: ${cleanCustomReason}`
      : BLOCK_ALERT_CEDULA;
    notifTitle = 'Acceso bloqueado: Cédula requerida';
    notifMessage = cleanCustomReason
      ? `${BLOCK_ALERT_CEDULA}. Motivo: ${cleanCustomReason}. Vuelve a tomar tu cédula con la cámara en vivo desde "Ver mis documentos".`
      : `${BLOCK_ALERT_CEDULA}. Vuelve a tomar tu cédula con la cámara en vivo desde "Ver mis documentos".`;
  } else if (graceEval.hasExcessivePendingDocs) {
    nextProvisional = null;
    rejectionReasonText = cleanCustomReason
      ? `${BLOCK_ALERT_MULTIPLE_DOCS}. Motivo: ${cleanCustomReason}`
      : BLOCK_ALERT_MULTIPLE_DOCS;
    notifTitle = 'Acceso bloqueado: Documentos pendientes';
    notifMessage = cleanCustomReason
      ? `${BLOCK_ALERT_MULTIPLE_DOCS}. Motivo: ${cleanCustomReason}. Debes actualizar tus documentos pendientes para volver a operar.`
      : `${BLOCK_ALERT_MULTIPLE_DOCS}. Debes actualizar tus documentos pendientes para volver a operar.`;
  } else {
    const deadlineMs = Date.now() + 48 * 3600 * 1000;
    nextProvisional = new Date(deadlineMs).toISOString();
    const formattedDeadline = formatProvisionalDateEs(nextProvisional);
    rejectionReasonText = cleanCustomReason
      ? `Foto rechazada (${docLabel}): ${cleanCustomReason}. Tienes hasta el ${formattedDeadline} (2 días de gracia) para subirla.`
      : `Foto rechazada (${docLabel}). Tienes hasta el ${formattedDeadline} (2 días de gracia) para volver a tomarla en vivo.`;
    notifTitle = 'Plazo provisional de 2 días otorgado';
    notifMessage = `Tu fotografía de "${docLabel}" fue rechazada por el administrador. Tienes un plazo provisional de 2 días (hasta el ${formattedDeadline}) para subirla con la cámara en vivo mientras continúas operando.${cleanCustomReason ? ` Motivo: ${cleanCustomReason}` : ''}`;
  }

  const nextActualizadoFlag = remainingPendingReview.length > 0;
  const preservedPassengerStatus: PassengerAccountStatus =
    resolvePassengerStatus({
      passengerStatus: existingUser.estado_pasajero,
      accountStatus: existingUser.account_status,
      role: existingUser.role,
    }) === 'BLOQUEADO'
      ? 'BLOQUEADO'
      : 'ACTIVO';
  const nextDriverStatus: DriverAccountStatus = 'PENDIENTE_DOCUMENTOS';

  provisionalPermissionFallbackMap.set(params.targetUid, nextProvisional);
  pendingReviewDocsFallbackMap.set(params.targetUid, remainingPendingReview);
  actualizadoParaRevisionFallbackMap.set(params.targetUid, nextActualizadoFlag);

  const baseUserUpdate: Record<string, unknown> = {
    foto_perfil_path: finalFotoPerfilPath,
    account_status: nextStatus,
    rejection_reason: rejectionReasonText.slice(0, 240),
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeExtraCols = true;
  let includeProvCol = true;
  let includePendingReviewCol = true;
  let includeSplitStatusCols = true;
  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseUserUpdate };
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeExtraCols) {
      payload.cedula_frente_path = finalCedulaFrentePath;
      payload.selfie_con_cedula_path = finalSelfieWithIdPath;
      payload.plate_photo_path = finalPlatePhotoPath;
      payload.actualizado_para_revision = nextActualizadoFlag;
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = nextProvisional;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = remainingPendingReview;
    }
    if (includeSplitStatusCols) {
      payload.estado_pasajero = preservedPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.targetUid).select(USUARIOS_CORE_COLS).single();
  };

  let userRes = await attemptUserUpdate();
  for (let retry = 0; retry < 6 && userRes.error; retry += 1) {
    let handled = false;
    if (isMissingSplitStatusColumnError(userRes.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingDocArrayColumnError(userRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userRes.error) && includeExtraCols) {
      includeExtraCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(userRes.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (!handled) break;
    userRes = await attemptUserUpdate();
  }
  throwIfError(userRes.error, 'admin.deleteKycPhoto.usuario');
  await saveSplitStatusFallback(params.targetUid, preservedPassengerStatus, nextDriverStatus);

  let updatedVeh: VehiculoRow | null = existingVeh;
  if (existingVeh) {
    if (!nextProvisional) {
      const prevRt = vehiculoRuntimeMap.get(params.targetUid) || {};
      vehiculoRuntimeMap.set(params.targetUid, {
        ...prevRt,
        serviceStatus: 'DESCONECTADO',
      });
    }

    const baseVehUpdate: Record<string, unknown> = {
      verification_status: nextStatus,
      is_available: nextProvisional ? Boolean(existingVeh.is_available) : false,
      updated_at: nowIso,
    };
    if (vehCol && vehCol !== 'plate_photo_path' && vehCol !== 'foto_vehiculo_path') {
      baseVehUpdate[vehCol] = '';
    }

    let includeVehDocCols = true;
    let includeVehPlatePhotoCol = vehCol === 'plate_photo_path';
    let includeVehFotoVehCol = vehCol === 'foto_vehiculo_path' && vehiculosDossierColsSupported;
    let includeVehProvCol = true;
    const attemptVehUpdate = async () => {
      const payload: Record<string, unknown> = { ...baseVehUpdate };
      if (includeVehDocCols) {
        payload.documentos_subidos = submittedDocs;
        payload.documentos_pendientes = missingDocs;
      }
      if (includeVehPlatePhotoCol) {
        payload.plate_photo_path = '';
      }
      if (includeVehFotoVehCol) {
        payload.foto_vehiculo_path = '';
      }
      if (includeVehProvCol) {
        payload.permiso_provisional_hasta = nextProvisional;
      }
      return sb
        .from('vehiculos_documentos')
        .update(payload)
        .eq('plate', existingVeh.plate)
        .eq('driver_uid', params.targetUid)
        .select(VEHICULOS_CORE_COLS)
        .maybeSingle();
    };

    let vehRes = await attemptVehUpdate();
    for (let retry = 0; retry < 5 && vehRes.error; retry += 1) {
      let handled = false;
      if (isMissingDossierExtraColError(vehRes.error) && includeVehFotoVehCol) {
        includeVehFotoVehCol = false;
        vehiculosDossierColsSupported = false;
        handled = true;
      }
      if (isMissingDocArrayColumnError(vehRes.error) && includeVehDocCols) {
        includeVehDocCols = false;
        handled = true;
      }
      if (isMissingKycExtraColumnError(vehRes.error) && includeVehPlatePhotoCol) {
        includeVehPlatePhotoCol = false;
        handled = true;
      }
      if (isMissingProvisionalColumnError(vehRes.error) && includeVehProvCol) {
        includeVehProvCol = false;
        handled = true;
      }
      if (!handled) break;
      vehRes = await attemptVehUpdate();
    }
    if (!vehRes.error && vehRes.data) {
      updatedVeh = vehRes.data as VehiculoRow;
    }
  }

  await createNotification({
    destinatarioUid: params.targetUid,
    remitenteUid: params.reviewerUid,
    remitenteRol: params.reviewerRole || 'ADMIN',
    titulo: notifTitle,
    mensaje: notifMessage,
  }).catch(() => undefined);

  const [fullAfter, allAfterVehs] = await Promise.all([
    listUserKycSignedUrlsFull(params.targetUid),
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? Promise.resolve([] as VehiculoRow[])
      : listVehiculosByDriverUid(params.targetUid).catch(() => []),
  ]);
  const savedUserRow: UsuarioRow = {
    ...(userRes.data as UsuarioRow),
    foto_perfil_path: finalFotoPerfilPath,
    cedula_frente_path: finalCedulaFrentePath,
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    actualizado_para_revision: nextActualizadoFlag,
    documentos_subidos: submittedDocs,
    documentos_pendientes: missingDocs,
    documentos_en_revision: remainingPendingReview,
    permiso_provisional_hasta: nextProvisional,
  };

  return {
    docType: effectiveDocType,
    photos: fullAfter.photos,
    storageFiles: fullAfter.storageFiles,
    vehicles: fullAfter.vehicles,
    pendingReviewDocs: remainingPendingReview,
    application: buildKycApplicationView(savedUserRow, updatedVeh, undefined, allAfterVehs),
  };
}

export async function adminUpdateUserAndPhotos(params: {
  targetUid: string;
  fullName?: string;
  phone?: string;
  documentNumber?: string;
  city?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  originalPlate?: string;
  plate?: string;
  vehicleType?: VehicleType;
  motoBrand?: string;
  motoModel?: string;
  motoColor?: string;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  licenciaVencimiento?: string | null;
  photos?: Partial<Record<KycDocType, string>>;
  deleteDocTypes?: KycDocType[];
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: string;
}) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.targetUid)) {
    const err = new Error('UID de usuario inválido.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.targetUid);
  if (!existingUser) {
    const err = new Error('Usuario no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const cleanOrigPlate = (params.originalPlate || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const existingVeh = await getVehiculoByDriverUid(
    params.targetUid,
    cleanOrigPlate || existingUser.active_plate
  );

  const normalizedPlateInput =
    typeof params.plate === 'string'
      ? params.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : undefined;
  const resolvedPlate =
    normalizedPlateInput !== undefined
      ? normalizedPlateInput
      : (existingVeh?.plate || existingUser.active_plate || '').trim().toUpperCase();

  if (resolvedPlate && (!existingVeh || resolvedPlate !== existingVeh.plate)) {
    const plateOwner = await getVehiculoByPlate(resolvedPlate);
    if (plateOwner && plateOwner.driver_uid !== params.targetUid) {
      const err = new Error(`La placa ${resolvedPlate} ya está registrada por otro conductor.`);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
  }

  const vehType = resolveVehicleType({
    vehicleType: params.vehicleType || existingVeh?.vehicle_type,
    motoBrand: params.motoBrand ?? existingVeh?.moto_brand,
    motoModel: params.motoModel ?? existingVeh?.moto_model,
    motoColor: params.motoColor ?? existingVeh?.moto_color,
    plate: resolvedPlate || existingVeh?.plate,
  });

  const deleteSet = new Set<KycDocType>(
    Array.isArray(params.deleteDocTypes)
      ? params.deleteDocTypes.filter((d): d is KycDocType =>
          (ALL_KYC_DOC_TYPES as readonly string[]).includes(d)
        )
      : []
  );

  // 1. Remove any photos marked for deletion from Storage (root + this vehicle folder)
  if (deleteSet.size > 0) {
    const pathsToRemove = new Set<string>();
    const [rootListRes, subListRes] = await Promise.all([
      sb.storage.from(KYC_BUCKET_NAME).list(params.targetUid, { limit: 100 }),
      sb.storage.from(KYC_BUCKET_NAME).list(`${params.targetUid}/${vehType}`, { limit: 100 }).catch(() => ({ data: [] })),
    ]);
    for (const fileObj of (rootListRes.data || []) as Array<{ name?: string; id?: unknown; metadata?: unknown }>) {
      const fileName = String(fileObj.name || '').trim();
      if (!fileName || fileName === '.emptyFolderPlaceholder' || fileName.startsWith('.')) continue;
      if (!fileObj.id && !fileObj.metadata) continue;
      const resolvedDoc = resolveDocTypeFromFileName(fileName);
      if (resolvedDoc && deleteSet.has(resolvedDoc)) {
        pathsToRemove.add(`${params.targetUid}/${fileName}`);
      }
    }
    for (const fileObj of ((subListRes as { data?: Array<{ name?: string }> }).data || [])) {
      const fileName = String(fileObj.name || '').trim();
      if (!fileName || fileName === '.emptyFolderPlaceholder' || fileName.startsWith('.')) continue;
      const resolvedDoc = resolveDocTypeFromFileName(fileName);
      if (resolvedDoc && deleteSet.has(resolvedDoc)) {
        pathsToRemove.add(`${params.targetUid}/${vehType}/${fileName}`);
      }
    }
    const addIfOwnedPath = (p?: string | null) => {
      if (p && p.startsWith(`${params.targetUid}/`)) {
        pathsToRemove.add(p);
      }
    };
    if (deleteSet.has('profile_live')) addIfOwnedPath(existingUser.foto_perfil_path);
    if (deleteSet.has('cedula_front')) addIfOwnedPath(existingUser.cedula_frente_path);
    if (deleteSet.has('selfie_with_id')) addIfOwnedPath(existingUser.selfie_con_cedula_path);
    if (deleteSet.has('plate_photo')) addIfOwnedPath(existingUser.plate_photo_path);
    if (existingVeh) {
      for (const dt of deleteSet) {
        const col = DOC_PATH_COLUMN[dt];
        if (col) {
          const val = existingVeh[col];
          if (typeof val === 'string') addIfOwnedPath(val);
        }
      }
    }
    if (pathsToRemove.size > 0) {
      const { error: removeErr } = await sb.storage
        .from(KYC_BUCKET_NAME)
        .remove(Array.from(pathsToRemove));
      throwIfError(removeErr, 'storage.adminUpdateDeleteKycPhoto');
    }
  }

  const uploadedPaths = params.photos
    ? await uploadKycPhotosToBucket(params.targetUid, params.photos, vehType)
    : {};
  const uploadedDocTypes = Object.keys(uploadedPaths) as KycDocType[];

  const resolveDocPath = (docType: KycDocType, currentVal?: string | null): string => {
    if (uploadedPaths[docType]) return uploadedPaths[docType]!;
    if (deleteSet.has(docType)) return '';
    return currentVal || '';
  };

  const finalFotoPerfilPath = resolveDocPath('profile_live', existingUser.foto_perfil_path);
  const finalCedulaFrentePath = resolveDocPath(
    'cedula_front',
    existingVeh?.cedula_frente_path || existingUser.cedula_frente_path
  );
  const finalSelfieWithIdPath = resolveDocPath(
    'selfie_with_id',
    existingVeh?.selfie_con_cedula_path || existingUser.selfie_con_cedula_path
  );
  const finalPlatePhotoPath = resolveDocPath(
    'plate_photo',
    existingVeh?.plate_photo_path || existingUser.plate_photo_path
  );
  const finalCedulaBackPath = resolveDocPath('cedula_back', existingVeh?.cedula_reverso_path);
  const finalLicensePath = resolveDocPath('driver_license', existingVeh?.licencia_path);
  const finalSoatPath = resolveDocPath('soat', existingVeh?.soat_path);
  const finalPropertyCardPath = resolveDocPath(
    'property_card',
    existingVeh?.tarjeta_propiedad_path
  );
  const finalFotoVehiculoPath = resolveDocPath(
    'vehicle_photo',
    existingVeh?.foto_vehiculo_path
  );

  userExtraPathFallbackMap.set(params.targetUid, {
    cedulaFrentePath: finalCedulaFrentePath,
    selfieWithIdPath: finalSelfieWithIdPath,
    platePhotoPath: finalPlatePhotoPath,
  });

  const nextFallbackDocs = new Set<KycDocType>(userStorageDocFallbackMap.get(params.targetUid) || []);
  for (const dt of deleteSet) nextFallbackDocs.delete(dt);
  for (const dt of uploadedDocTypes) nextFallbackDocs.add(dt);
  userStorageDocFallbackMap.set(params.targetUid, Array.from(nextFallbackDocs));

  const vehPathFields = {
    cedula_frente_path: finalCedulaFrentePath,
    cedula_reverso_path: finalCedulaBackPath,
    licencia_path: finalLicensePath,
    soat_path: finalSoatPath,
    tarjeta_propiedad_path: finalPropertyCardPath,
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    foto_vehiculo_path: finalFotoVehiculoPath,
  };

  const existingSubmittedFiltered = Array.isArray(existingUser.documentos_subidos)
    ? existingUser.documentos_subidos.filter((d) => !deleteSet.has(d))
    : [];
  const combinedExistingSubmitted = Array.from(
    new Set<KycDocType>([...existingSubmittedFiltered, ...uploadedDocTypes])
  );

  const { submittedDocs, missingDocs } = computeDocLists(
    existingUser.role,
    finalFotoPerfilPath,
    existingVeh || resolvedPlate ? vehPathFields : null,
    {
      uid: params.targetUid,
      cedulaFrentePath: finalCedulaFrentePath,
      selfieWithIdPath: finalSelfieWithIdPath,
      platePhotoPath: finalPlatePhotoPath,
      existingSubmitted: combinedExistingSubmitted,
    }
  );

  const adminTouchedDocs = new Set<KycDocType>([...uploadedDocTypes, ...Array.from(deleteSet)]);
  const remainingPendingReview = resolvePendingReviewDocs(existingUser).filter(
    (d) => !adminTouchedDocs.has(d)
  );
  const nextActualizadoFlag = remainingPendingReview.length > 0;
  pendingReviewDocsFallbackMap.set(params.targetUid, remainingPendingReview);
  actualizadoParaRevisionFallbackMap.set(params.targetUid, nextActualizadoFlag);

  const nextFullName =
    typeof params.fullName === 'string' && params.fullName.trim()
      ? params.fullName.trim().slice(0, 80)
      : existingUser.full_name;
  const nextPhone =
    typeof params.phone === 'string'
      ? params.phone.replace(/\D/g, '').slice(0, 15)
      : existingUser.phone;
  const nextDocNumber =
    typeof params.documentNumber === 'string'
      ? params.documentNumber.trim().slice(0, 24)
      : existingUser.document_number;
  const nextCity =
    typeof params.city === 'string' ? params.city.trim().slice(0, 60) : existingUser.city;
  const nextEmergName =
    typeof params.emergencyContactName === 'string'
      ? params.emergencyContactName.trim().slice(0, 80)
      : existingUser.emergency_contact_name;
  const nextEmergPhone =
    typeof params.emergencyContactPhone === 'string'
      ? params.emergencyContactPhone.replace(/\D/g, '').slice(0, 15)
      : existingUser.emergency_contact_phone;

  const nowIso = new Date().toISOString();

  const shouldUpdateActivePlate =
    !existingVeh ||
    existingVeh.plate.toUpperCase() === (existingUser.active_plate || '').trim().toUpperCase() ||
    !existingUser.active_plate;

  const baseUserUpdate: Record<string, unknown> = {
    full_name: nextFullName,
    phone: nextPhone,
    document_number: nextDocNumber,
    city: nextCity,
    emergency_contact_name: nextEmergName,
    emergency_contact_phone: nextEmergPhone,
    active_plate: shouldUpdateActivePlate ? resolvedPlate : existingUser.active_plate,
    foto_perfil_path: finalFotoPerfilPath,
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeExtraCols = true;
  let includePendingReviewCol = true;
  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseUserUpdate };
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeExtraCols) {
      payload.cedula_frente_path = finalCedulaFrentePath;
      payload.selfie_con_cedula_path = finalSelfieWithIdPath;
      payload.plate_photo_path = finalPlatePhotoPath;
      payload.actualizado_para_revision = nextActualizadoFlag;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = remainingPendingReview;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.targetUid).select(USUARIOS_CORE_COLS).single();
  };

  let userRes = await attemptUserUpdate();
  for (let retry = 0; retry < 4 && userRes.error; retry += 1) {
    let handled = false;
    if (isMissingDocArrayColumnError(userRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userRes.error) && includeExtraCols) {
      includeExtraCols = false;
      handled = true;
    }
    if (!handled) break;
    userRes = await attemptUserUpdate();
  }
  throwIfError(userRes.error, 'admin.updateUserAndPhotos.usuario');

  const nextMotoBrand =
    typeof params.motoBrand === 'string'
      ? params.motoBrand.trim().slice(0, 50)
      : existingVeh?.moto_brand || '';
  const nextMotoModel =
    typeof params.motoModel === 'string'
      ? params.motoModel.trim().slice(0, 50)
      : existingVeh?.moto_model || '';
  const nextMotoColor =
    typeof params.motoColor === 'string'
      ? params.motoColor.trim().slice(0, 40)
      : existingVeh?.moto_color || '';

  const resolvedSoatVenc =
    params.soatVencimiento !== undefined
      ? normalizeLicenseExpiryDate(params.soatVencimiento)
      : normalizeLicenseExpiryDate(existingVeh?.soat_vencimiento) ??
        vehiculoDossierMetaFallbackMap.get(existingVeh?.plate || '')?.soatVencimiento ??
        null;
  const resolvedTecnoVenc =
    params.tecnomecanicaVencimiento !== undefined
      ? normalizeLicenseExpiryDate(params.tecnomecanicaVencimiento)
      : normalizeLicenseExpiryDate(
          existingVeh?.tecno_vencimiento || existingVeh?.tecnomecanica_vencimiento
        ) ??
        vehiculoDossierMetaFallbackMap.get(existingVeh?.plate || '')?.tecnomecanicaVencimiento ??
        null;
  const resolvedLicVenc =
    params.licenciaVencimiento !== undefined
      ? normalizeLicenseExpiryDate(params.licenciaVencimiento)
      : normalizeLicenseExpiryDate(existingVeh?.licencia_vencimiento) ??
        vehiculoDossierMetaFallbackMap.get(existingVeh?.plate || '')?.licenciaVencimiento ??
        null;

  let updatedVeh: VehiculoRow | null = existingVeh;
  const hasVehicleData = Boolean(existingVeh || resolvedPlate);
  if (hasVehicleData) {
    const {
      plate_photo_path: platePhotoPathVal,
      foto_vehiculo_path: fotoVehiculoPathVal,
      ...coreVehPaths
    } = vehPathFields;
    const targetVehPlate = resolvedPlate || existingVeh?.plate || '';
    if (targetVehPlate) {
      vehiculoTypeFallbackMap.set(targetVehPlate, vehType);
      setVehiculoDossierMetaFallback(targetVehPlate, {
        soatVencimiento: resolvedSoatVenc,
        tecnomecanicaVencimiento: resolvedTecnoVenc,
        licenciaVencimiento: resolvedLicVenc,
        fotoVehiculoPath: fotoVehiculoPathVal,
      });
    }
    if (existingVeh) {
      const baseVehUpdate: Record<string, unknown> = {
        plate: targetVehPlate,
        driver_name: nextFullName,
        city: nextCity,
        moto_brand: nextMotoBrand,
        moto_model: nextMotoModel,
        moto_color: nextMotoColor,
        ...coreVehPaths,
        updated_at: nowIso,
      };
      let includeVehDocCols = true;
      let includeVehPlatePhotoCol = true;
      let includeVehDossierCols = vehiculosDossierColsSupported;
      let includeVehLicCols = vehiculosLicenseColsSupported && params.licenciaVencimiento !== undefined;
      let includeVehTypeCol = params.vehicleType !== undefined;
      let includeVehAliasCols = vehiculosAliasColsSupported;
      const attemptVehUpdate = async () => {
        const payload: Record<string, unknown> = { ...baseVehUpdate };
        if (includeVehTypeCol) {
          payload.vehicle_type = vehType;
        }
        if (includeVehAliasCols) {
          payload.placa = targetVehPlate;
          payload.usuario_id = params.targetUid;
          payload.tipo_vehiculo = vehType;
          payload.marca = nextMotoBrand;
          payload.modelo = nextMotoModel;
          payload.color = nextMotoColor;
          payload.tecno_vencimiento = resolvedTecnoVenc;
        }
        if (includeVehDocCols) {
          payload.documentos_subidos = submittedDocs;
          payload.documentos_pendientes = missingDocs;
        }
        if (includeVehPlatePhotoCol) {
          payload.plate_photo_path = platePhotoPathVal;
        }
        if (includeVehDossierCols) {
          payload.foto_vehiculo_path = fotoVehiculoPathVal;
          payload.soat_vencimiento = resolvedSoatVenc;
          payload.tecnomecanica_vencimiento = resolvedTecnoVenc;
        }
        if (includeVehLicCols) {
          payload.licencia_vencimiento = resolvedLicVenc;
        }
        return sb
          .from('vehiculos_documentos')
          .update(payload)
          .eq('plate', existingVeh.plate)
          .eq('driver_uid', params.targetUid)
          .select(VEHICULOS_CORE_COLS)
          .maybeSingle();
      };

      let vehRes = await attemptVehUpdate();
      for (let retry = 0; retry < 7 && vehRes.error; retry += 1) {
        let handled = false;
        if (isMissingVehiculoAliasColError(vehRes.error) && includeVehAliasCols) {
          includeVehAliasCols = false;
          vehiculosAliasColsSupported = false;
          handled = true;
        }
        if (isMissingDossierExtraColError(vehRes.error) && includeVehDossierCols) {
          includeVehDossierCols = false;
          vehiculosDossierColsSupported = false;
          handled = true;
        }
        if (isMissingLicenseExtraColError(vehRes.error) && includeVehLicCols) {
          includeVehLicCols = false;
          vehiculosLicenseColsSupported = false;
          handled = true;
        }
        if (isMissingVehiculoExtendedColError(vehRes.error) && includeVehTypeCol) {
          includeVehTypeCol = false;
          handled = true;
        }
        if (isMissingDocArrayColumnError(vehRes.error) && includeVehDocCols) {
          includeVehDocCols = false;
          handled = true;
        }
        if (isMissingKycExtraColumnError(vehRes.error) && includeVehPlatePhotoCol) {
          includeVehPlatePhotoCol = false;
          handled = true;
        }
        if (!handled) break;
        vehRes = await attemptVehUpdate();
      }
      throwIfError(vehRes.error, 'admin.updateUserAndPhotos.vehiculo');
      if (vehRes.data) {
        updatedVeh = {
          ...(vehRes.data as VehiculoRow),
          vehicle_type: vehType,
          plate_photo_path: platePhotoPathVal,
          foto_vehiculo_path: fotoVehiculoPathVal,
          soat_vencimiento: resolvedSoatVenc,
          tecnomecanica_vencimiento: resolvedTecnoVenc,
          licencia_vencimiento: resolvedLicVenc,
          documentos_subidos: submittedDocs,
          documentos_pendientes: missingDocs,
        };
      }
    } else if (resolvedPlate) {
      const baseVehInsert: Record<string, unknown> = {
        plate: resolvedPlate,
        driver_uid: params.targetUid,
        driver_name: nextFullName,
        driver_photo: existingUser.photo_url || '',
        driver_badge_code: generateBadgeCode(params.targetUid),
        moto_brand: nextMotoBrand,
        moto_model: nextMotoModel || 'Moto',
        moto_color: nextMotoColor,
        city: nextCity,
        base_fare: 2000,
        rate_per_minute: 450,
        is_available: false,
        rating_avg: 5.0,
        total_rides: 0,
        unsettled_gross: 0,
        unsettled_commission: 0,
        total_paid_commission: 0,
        prepaid_credit: 0,
        is_blocked: false,
        verification_status: existingUser.account_status,
        last_ride_id: '',
        last_payment_id: '',
        ...coreVehPaths,
        updated_at: nowIso,
      };
      let includeVehDocCols = true;
      let includeVehPlatePhotoCol = true;
      let includeVehDossierCols = vehiculosDossierColsSupported;
      let includeVehLicCols = vehiculosLicenseColsSupported && Boolean(resolvedLicVenc);
      let includeVehTypeCol = true;
      let includeVehAliasCols = vehiculosAliasColsSupported;
      const attemptVehInsert = async () => {
        const payload: Record<string, unknown> = { ...baseVehInsert };
        if (includeVehTypeCol) payload.vehicle_type = vehType;
        if (includeVehAliasCols) {
          payload.placa = resolvedPlate;
          payload.usuario_id = params.targetUid;
          payload.tipo_vehiculo = vehType;
          payload.marca = nextMotoBrand;
          payload.modelo = nextMotoModel || 'Moto';
          payload.color = nextMotoColor;
          if (resolvedTecnoVenc) payload.tecno_vencimiento = resolvedTecnoVenc;
        }
        if (includeVehDocCols) {
          payload.documentos_subidos = submittedDocs;
          payload.documentos_pendientes = missingDocs;
        }
        if (includeVehPlatePhotoCol) {
          payload.plate_photo_path = platePhotoPathVal;
        }
        if (includeVehDossierCols) {
          payload.foto_vehiculo_path = fotoVehiculoPathVal;
          if (resolvedSoatVenc) payload.soat_vencimiento = resolvedSoatVenc;
          if (resolvedTecnoVenc) payload.tecnomecanica_vencimiento = resolvedTecnoVenc;
        }
        if (includeVehLicCols && resolvedLicVenc) {
          payload.licencia_vencimiento = resolvedLicVenc;
        }
        return sb.from('vehiculos_documentos').upsert(payload, { onConflict: 'plate' }).select(VEHICULOS_CORE_COLS).single();
      };
      let vehRes = await attemptVehInsert();
      for (let retry = 0; retry < 7 && vehRes.error; retry += 1) {
        let handled = false;
        if (isMissingVehiculoAliasColError(vehRes.error) && includeVehAliasCols) {
          includeVehAliasCols = false;
          vehiculosAliasColsSupported = false;
          handled = true;
        }
        if (isMissingDossierExtraColError(vehRes.error) && includeVehDossierCols) {
          includeVehDossierCols = false;
          vehiculosDossierColsSupported = false;
          handled = true;
        }
        if (isMissingLicenseExtraColError(vehRes.error) && includeVehLicCols) {
          includeVehLicCols = false;
          vehiculosLicenseColsSupported = false;
          handled = true;
        }
        if (isMissingVehiculoExtendedColError(vehRes.error) && includeVehTypeCol) {
          includeVehTypeCol = false;
          handled = true;
        }
        if (isMissingDocArrayColumnError(vehRes.error) && includeVehDocCols) {
          includeVehDocCols = false;
          handled = true;
        }
        if (isMissingKycExtraColumnError(vehRes.error) && includeVehPlatePhotoCol) {
          includeVehPlatePhotoCol = false;
          handled = true;
        }
        if (!handled) break;
        vehRes = await attemptVehInsert();
      }
      throwIfError(vehRes.error, 'admin.updateUserAndPhotos.vehiculoInsert');
      if (vehRes.data) {
        updatedVeh = {
          ...(vehRes.data as VehiculoRow),
          vehicle_type: vehType,
          plate_photo_path: platePhotoPathVal,
          foto_vehiculo_path: fotoVehiculoPathVal,
          soat_vencimiento: resolvedSoatVenc,
          tecnomecanica_vencimiento: resolvedTecnoVenc,
          licencia_vencimiento: resolvedLicVenc,
          documentos_subidos: submittedDocs,
          documentos_pendientes: missingDocs,
        };
      }
    }
    if (shouldUpdateActivePlate) {
      await updateUsuarioVehicleFieldsResilient(
        sb,
        params.targetUid,
        {
          ...(targetVehPlate ? { active_plate: targetVehPlate, placa: targetVehPlate } : {}),
          marca: nextMotoBrand,
          modelo: nextMotoModel,
          color: nextMotoColor,
          soat_vencimiento: resolvedSoatVenc,
          tecno_vencimiento: resolvedTecnoVenc,
          licencia_vencimiento: resolvedLicVenc,
          es_conductor: true,
          updated_at: nowIso,
        },
        'admin.updateUserAndPhotos.usuarioDates'
      );
    }
  }

  await createNotification({
    destinatarioUid: params.targetUid,
    remitenteUid: params.reviewerUid,
    remitenteRol: params.reviewerRole || 'ADMIN',
    titulo: 'Actualización de información y documentos',
    mensaje: 'Tu información o documentos han sido actualizados por administración',
  }).catch(() => undefined);

  const [fullAfter, allAfterVehs] = await Promise.all([
    listUserKycSignedUrlsFull(params.targetUid),
    String(existingUser.role || '').trim().toLowerCase() === 'passenger'
      ? Promise.resolve([] as VehiculoRow[])
      : listVehiculosByDriverUid(params.targetUid).catch(() => []),
  ]);
  const savedUserRow: UsuarioRow = {
    ...(userRes.data as UsuarioRow),
    cedula_frente_path: finalCedulaFrentePath,
    selfie_con_cedula_path: finalSelfieWithIdPath,
    plate_photo_path: finalPlatePhotoPath,
    actualizado_para_revision: nextActualizadoFlag,
    documentos_subidos: submittedDocs,
    documentos_pendientes: missingDocs,
    documentos_en_revision: remainingPendingReview,
  };

  return {
    photos: fullAfter.photos,
    storageFiles: fullAfter.storageFiles,
    vehicles: fullAfter.vehicles,
    application: buildKycApplicationView(savedUserRow, updatedVeh, undefined, allAfterVehs),
  };
}

export async function adminUpdateVehicleDossier(params: {
  targetUid: string;
  originalPlate: string;
  plate?: string;
  vehicleType?: VehicleType;
  motoBrand?: string;
  motoModel?: string;
  motoColor?: string;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  licenciaVencimiento?: string | null;
  photos?: Partial<Record<KycDocType, string>>;
  deleteDocTypes?: KycDocType[];
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: string;
}) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.targetUid)) {
    const err = new Error('UID de usuario inválido.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const sb = getSupabaseAdmin();
  const existingUser = await getUsuarioByUid(params.targetUid);
  if (!existingUser) {
    const err = new Error('Usuario no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  if (String(existingUser.role || '').trim().toLowerCase() === 'passenger') {
    const err = new Error('Este usuario tiene rol Pasajero únicamente y no posee expediente de vehículo.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const cleanOrigPlate = (params.originalPlate || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (!cleanOrigPlate) {
    const err = new Error('Placa original requerida para actualizar el vehículo.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const userVehicles = await listVehiculosByDriverUid(params.targetUid);
  const targetVeh = userVehicles.find((v) => v.plate.toUpperCase() === cleanOrigPlate);
  if (!targetVeh || targetVeh.driver_uid !== params.targetUid) {
    const err = new Error(`Vehículo ${cleanOrigPlate} no encontrado para este conductor.`);
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const newPlate =
    typeof params.plate === 'string' && params.plate.trim()
      ? params.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : targetVeh.plate;

  if (!newPlate || newPlate.length < 4) {
    const err = new Error('Ingresa una placa válida.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  if (newPlate !== targetVeh.plate) {
    const owner = await getVehiculoByPlate(newPlate);
    if (owner) {
      const msg =
        owner.driver_uid === params.targetUid
          ? `Este conductor ya tiene otro vehículo registrado con la placa ${newPlate}.`
          : `La placa ${newPlate} ya está registrada por otro conductor.`;
      const err = new Error(msg);
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
  }

  const vehType = resolveVehicleType({
    vehicleType: params.vehicleType || targetVeh.vehicle_type,
    motoBrand: params.motoBrand ?? targetVeh.moto_brand,
    motoModel: params.motoModel ?? targetVeh.moto_model,
    motoColor: params.motoColor ?? targetVeh.moto_color,
    plate: newPlate,
  });

  const deleteSet = new Set<KycDocType>(
    Array.isArray(params.deleteDocTypes)
      ? params.deleteDocTypes.filter((d): d is KycDocType =>
          (ALL_KYC_DOC_TYPES as readonly string[]).includes(d)
        )
      : []
  );

  // Remove any vehicle docs marked for deletion strictly inside this vehicle folder
  if (deleteSet.size > 0) {
    const pathsToRemove = new Set<string>();
    const { data: subListed } = await sb.storage
      .from(KYC_BUCKET_NAME)
      .list(`${params.targetUid}/${vehType}`, { limit: 100 })
      .catch(() => ({ data: [] }));
    for (const fileObj of ((subListed as Array<{ name?: string }>) || [])) {
      const fileName = String(fileObj.name || '').trim();
      if (!fileName || fileName === '.emptyFolderPlaceholder' || fileName.startsWith('.')) continue;
      const resolvedDoc = resolveDocTypeFromFileName(fileName);
      if (resolvedDoc && deleteSet.has(resolvedDoc)) {
        pathsToRemove.add(`${params.targetUid}/${vehType}/${fileName}`);
      }
    }
    for (const dt of deleteSet) {
      const col = DOC_PATH_COLUMN[dt];
      if (!col) continue;
      const val = targetVeh[col];
      if (typeof val === 'string' && val.startsWith(`${params.targetUid}/`)) {
        const pf = getPathVehicleFolder(val, params.targetUid);
        if (!pf || pf === vehType) {
          pathsToRemove.add(val);
        }
      }
    }
    if (pathsToRemove.size > 0) {
      const { error: rmErr } = await sb.storage
        .from(KYC_BUCKET_NAME)
        .remove(Array.from(pathsToRemove));
      throwIfError(rmErr, 'storage.adminUpdateVehicleDossierDelete');
    }
  }

  const uploadedPaths = params.photos
    ? await uploadKycPhotosToBucket(params.targetUid, params.photos, vehType)
    : {};

  const resolveVehDoc = (dt: KycDocType, curVal?: string | null): string => {
    if (uploadedPaths[dt]) return uploadedPaths[dt]!;
    if (deleteSet.has(dt)) return '';
    return curVal || '';
  };

  const finalFotoVehiculoPath = resolveVehDoc('vehicle_photo', targetVeh.foto_vehiculo_path);
  const finalPlatePhotoPath = resolveVehDoc('plate_photo', targetVeh.plate_photo_path);
  const finalPropertyCardPath = resolveVehDoc('property_card', targetVeh.tarjeta_propiedad_path);
  const finalSoatPath = resolveVehDoc('soat', targetVeh.soat_path);
  const finalLicensePath = resolveVehDoc('driver_license', targetVeh.licencia_path);

  const nextMotoBrand =
    typeof params.motoBrand === 'string'
      ? params.motoBrand.trim().slice(0, 50)
      : targetVeh.moto_brand;
  const nextMotoModel =
    typeof params.motoModel === 'string'
      ? params.motoModel.trim().slice(0, 50)
      : targetVeh.moto_model;
  const nextMotoColor =
    typeof params.motoColor === 'string'
      ? params.motoColor.trim().slice(0, 40)
      : targetVeh.moto_color;

  const existingFb = vehiculoDossierMetaFallbackMap.get(targetVeh.plate);
  const resolvedSoatVenc =
    params.soatVencimiento !== undefined
      ? params.soatVencimiento
        ? normalizeLicenseExpiryDate(params.soatVencimiento)
        : null
      : normalizeLicenseExpiryDate(targetVeh.soat_vencimiento) ?? existingFb?.soatVencimiento ?? null;
  const resolvedTecnoVenc =
    params.tecnomecanicaVencimiento !== undefined
      ? params.tecnomecanicaVencimiento
        ? normalizeLicenseExpiryDate(params.tecnomecanicaVencimiento)
        : null
      : normalizeLicenseExpiryDate(
          targetVeh.tecno_vencimiento || targetVeh.tecnomecanica_vencimiento
        ) ??
        existingFb?.tecnomecanicaVencimiento ??
        null;
  const resolvedLicVenc =
    params.licenciaVencimiento !== undefined
      ? params.licenciaVencimiento
        ? normalizeLicenseExpiryDate(params.licenciaVencimiento)
        : null
      : normalizeLicenseExpiryDate(targetVeh.licencia_vencimiento) ??
        existingFb?.licenciaVencimiento ??
        null;

  const nextLicUrl = uploadedPaths.driver_license
    ? await createLicenseSignedUrl(uploadedPaths.driver_license)
    : deleteSet.has('driver_license')
    ? ''
    : targetVeh.licencia_conduccion_url || existingFb?.licenciaConduccionUrl || '';

  if (newPlate !== targetVeh.plate) {
    vehiculoDossierMetaFallbackMap.delete(targetVeh.plate);
    vehiculoTypeFallbackMap.delete(targetVeh.plate);
  }
  vehiculoTypeFallbackMap.set(newPlate, vehType);
  setVehiculoDossierMetaFallback(newPlate, {
    soatVencimiento: resolvedSoatVenc,
    tecnomecanicaVencimiento: resolvedTecnoVenc,
    licenciaVencimiento: resolvedLicVenc,
    licenciaConduccionUrl: nextLicUrl || undefined,
    fotoVehiculoPath: finalFotoVehiculoPath,
  });

  const nowIso = new Date().toISOString();
  const baseVehUpdate: Record<string, unknown> = {
    plate: newPlate,
    moto_brand: nextMotoBrand,
    moto_model: nextMotoModel,
    moto_color: nextMotoColor,
    licencia_path: finalLicensePath,
    soat_path: finalSoatPath,
    tarjeta_propiedad_path: finalPropertyCardPath,
    updated_at: nowIso,
  };

  let includeVehTypeCol = true;
  let includeVehPlatePhotoCol = true;
  let includeVehDossierCols = vehiculosDossierColsSupported;
  let includeVehLicenseCols = vehiculosLicenseColsSupported;
  let includeVehAliasCols = vehiculosAliasColsSupported;

  const attemptVehUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseVehUpdate };
    if (includeVehTypeCol) payload.vehicle_type = vehType;
    if (includeVehAliasCols) {
      payload.placa = newPlate;
      payload.usuario_id = params.targetUid;
      payload.tipo_vehiculo = vehType;
      payload.marca = nextMotoBrand;
      payload.modelo = nextMotoModel;
      payload.color = nextMotoColor;
      payload.tecno_vencimiento = resolvedTecnoVenc;
    }
    if (includeVehPlatePhotoCol) payload.plate_photo_path = finalPlatePhotoPath;
    if (includeVehDossierCols) {
      payload.foto_vehiculo_path = finalFotoVehiculoPath;
      payload.soat_vencimiento = resolvedSoatVenc;
      payload.tecnomecanica_vencimiento = resolvedTecnoVenc;
    }
    if (includeVehLicenseCols) {
      payload.licencia_vencimiento = resolvedLicVenc;
      if (uploadedPaths.driver_license || deleteSet.has('driver_license')) {
        payload.licencia_conduccion_url = nextLicUrl;
      }
    }
    return sb
      .from('vehiculos_documentos')
      .update(payload)
      .eq('plate', targetVeh.plate)
      .eq('driver_uid', params.targetUid)
      .select(VEHICULOS_CORE_COLS)
      .single();
  };

  let vehRes = await attemptVehUpdate();
  for (let retry = 0; retry < 6 && vehRes.error; retry += 1) {
    let handled = false;
    if (isMissingVehiculoAliasColError(vehRes.error) && includeVehAliasCols) {
      includeVehAliasCols = false;
      vehiculosAliasColsSupported = false;
      handled = true;
    }
    if (isMissingDossierExtraColError(vehRes.error) && includeVehDossierCols) {
      includeVehDossierCols = false;
      vehiculosDossierColsSupported = false;
      handled = true;
    }
    if (isMissingLicenseExtraColError(vehRes.error) && includeVehLicenseCols) {
      includeVehLicenseCols = false;
      vehiculosLicenseColsSupported = false;
      handled = true;
    }
    if (isMissingVehiculoExtendedColError(vehRes.error) && includeVehTypeCol) {
      includeVehTypeCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(vehRes.error) && includeVehPlatePhotoCol) {
      includeVehPlatePhotoCol = false;
      handled = true;
    }
    if (!handled) break;
    vehRes = await attemptVehUpdate();
  }
  throwIfError(vehRes.error, 'admin.updateVehicleDossier');

  const isEditingActiveOrOnlyVehicle =
    userVehicles.length <= 1 ||
    !(existingUser.active_plate || '').trim() ||
    (existingUser.active_plate || '').trim().toUpperCase() === targetVeh.plate.toUpperCase();

  if (isEditingActiveOrOnlyVehicle) {
    await updateUsuarioVehicleFieldsResilient(
      sb,
      params.targetUid,
      {
        active_plate: newPlate,
        placa: newPlate,
        marca: nextMotoBrand,
        modelo: nextMotoModel,
        color: nextMotoColor,
        soat_vencimiento: resolvedSoatVenc,
        tecno_vencimiento: resolvedTecnoVenc,
        licencia_vencimiento: resolvedLicVenc,
        es_conductor: true,
        updated_at: nowIso,
      },
      'admin.updateVehicleDossier.usuarioDates'
    );
  } else if (params.licenciaVencimiento !== undefined) {
    await updateUsuarioVehicleFieldsResilient(
      sb,
      params.targetUid,
      {
        licencia_vencimiento: resolvedLicVenc,
        updated_at: nowIso,
      },
      'admin.updateVehicleDossier.usuarioLicenseDate'
    );
  }

  await createNotification({
    destinatarioUid: params.targetUid,
    remitenteUid: params.reviewerUid,
    remitenteRol: params.reviewerRole || 'ADMIN',
    titulo: `Vehículo ${newPlate} actualizado`,
    mensaje: `Los datos o documentos de tu vehículo (${newPlate}) fueron actualizados por administración.`,
  }).catch(() => undefined);

  const [refreshedUser, fullAfter, allAfterVehs] = await Promise.all([
    getUsuarioByUid(params.targetUid),
    listUserKycSignedUrlsFull(params.targetUid),
    listVehiculosByDriverUid(params.targetUid).catch(() => []),
  ]);

  const userForView = refreshedUser || existingUser;
  const primaryVeh =
    allAfterVehs.find((v) => v.plate.toUpperCase() === (userForView.active_plate || '').toUpperCase()) ||
    allAfterVehs.find((v) => v.plate === newPlate) ||
    allAfterVehs[0] ||
    null;

  return {
    photos: fullAfter.photos,
    storageFiles: fullAfter.storageFiles,
    vehicles: fullAfter.vehicles,
    application: buildKycApplicationView(userForView, primaryVeh, undefined, allAfterVehs),
  };
}

// ============================================================================
// Admin KYC Listing (Alphabetical Directory + Status & A-Z Filters)
// ============================================================================
export type AdminApplicationsFilter =
  | 'all'
  | 'pending'
  | 'pending_provisional'
  | 'approved'
  | 'drivers'
  | 'passengers';

export async function listAdminApplications(params: {
  filter: AdminApplicationsFilter;
  search: string;
  letter?: string;
  page: number;
  pageSize: number;
}) {
  const sb = getSupabaseAdmin();
  const cleanSearch = normalizeSearchText(params.search).slice(0, 60);
  const cleanLetter = (params.letter || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 1);

  let [usersRes, vehsRes] = await Promise.all([
    sb.from('usuarios').select(getUsuariosSelectCols(false)).order('full_name', { ascending: true }).limit(1000),
    sb.from('vehiculos_documentos').select(getVehiculosSelectCols()).limit(1000),
  ]);
  for (let retry = 0; retry < 6 && usersRes.error && isMissingColumnSelectError(usersRes.error); retry += 1) {
    if (isMissingUsuarioVehicleDateColError(usersRes.error) && usuariosVehicleDateColsSupported) {
      usuariosVehicleDateColsSupported = false;
    } else if (isMissingUsuarioAliasColError(usersRes.error) && usuariosAliasColsSupported) {
      usuariosAliasColsSupported = false;
    } else if (isMissingAdmissionColumnError(usersRes.error) && usuariosAdmissionColsSupported) {
      usuariosAdmissionColsSupported = false;
    } else if (usuariosExtendedSelectSupported) {
      usuariosExtendedSelectSupported = false;
    } else if (usuariosCoreColsSupported) {
      usuariosCoreColsSupported = false;
    } else {
      break;
    }
    usersRes = await sb.from('usuarios').select(getUsuariosSelectCols(false)).order('full_name', { ascending: true }).limit(1000);
  }
  if (vehsRes.error && isMissingColumnSelectError(vehsRes.error)) {
    vehiculosExtendedSelectSupported = false;
    vehsRes = await sb.from('vehiculos_documentos').select(VEHICULOS_CORE_COLS).limit(1000);
  }

  throwIfError(usersRes.error, 'admin.listUsuarios');
  throwIfError(vehsRes.error, 'admin.listVehiculos');

  const usuarios = (usersRes.data as UsuarioRow[]) || [];
  const vehiculos = (vehsRes.data as VehiculoRow[]) || [];
  await hydrateVehiculoLicenseMeta(vehiculos);
  await hydrateSplitStatusesFromStorage(usuarios);

  const vehByPlate = new Map<string, VehiculoRow>();
  const vehByDriver = new Map<string, VehiculoRow>();
  const vehiclesByDriver = new Map<string, VehiculoRow[]>();
  for (const v of vehiculos) {
    vehByPlate.set(v.plate.toUpperCase(), v);
    if (!vehByDriver.has(v.driver_uid)) {
      vehByDriver.set(v.driver_uid, v);
    }
    const list = vehiclesByDriver.get(v.driver_uid) || [];
    list.push(v);
    vehiclesByDriver.set(v.driver_uid, list);
  }

  const authoritySnapshot = await getAuthorityConfigSnapshot();
  const allViews = usuarios.map((u) => {
    const driverVehicles = (vehiclesByDriver.get(u.uid) || []).filter(
      (veh) => veh.driver_uid === u.uid
    );
    const activeUpper = (u.active_plate || '').trim().toUpperCase();
    const matchedVeh =
      (activeUpper
        ? driverVehicles.find((veh) => (veh.plate || '').toUpperCase() === activeUpper)
        : undefined) ||
      driverVehicles[0] ||
      null;
    const authRole = resolveAuthorityRoleSync(u, authoritySnapshot);
    return buildKycApplicationView(u, matchedVeh, authRole, driverVehicles);
  });

  // Sort alphabetically by full_name (Spanish locale, accent-insensitive)
  allViews.sort((a, b) => {
    const nameDiff = (a.full_name || '').localeCompare(b.full_name || '', 'es', {
      sensitivity: 'base',
    });
    if (nameDiff !== 0) return nameDiff;
    return b.updated_at.localeCompare(a.updated_at);
  });

  const counts = {
    all: allViews.length,
    pending: allViews.filter(
      (a) =>
        a.account_status === 'PENDIENTE_VERIFICACION' ||
        a.account_status === 'PENDIENTE_SIN_PERMISO'
    ).length,
    pendingProvisional: allViews.filter((a) =>
      hasActiveProvisionalPermission(a.account_status, a.permiso_provisional_hasta)
    ).length,
    approved: allViews.filter((a) => a.account_status === 'APROBADO').length,
    drivers: allViews.filter((a) => isDriverRoleOrProfile(a)).length,
    passengers: allViews.length,
  };

  let filtered = allViews.filter((app) => {
    if (params.filter === 'pending') {
      return (
        app.account_status === 'PENDIENTE_VERIFICACION' ||
        app.account_status === 'PENDIENTE_SIN_PERMISO'
      );
    }
    if (params.filter === 'pending_provisional') {
      return hasActiveProvisionalPermission(app.account_status, app.permiso_provisional_hasta);
    }
    if (params.filter === 'approved') return app.account_status === 'APROBADO';
    if (params.filter === 'drivers') return isDriverRoleOrProfile(app);
    if (params.filter === 'passengers') return true;
    return true;
  });

  if (cleanLetter) {
    filtered = filtered.filter((app) => firstInitialNormalized(app.full_name) === cleanLetter);
  }

  if (cleanSearch) {
    filtered = filtered.filter((app) => {
      const nameMatch = normalizeSearchText(app.full_name).includes(cleanSearch);
      const docMatch = normalizeSearchText(app.document_number).includes(cleanSearch);
      const plateMatch =
        normalizeSearchText(app.plate).includes(cleanSearch) ||
        Boolean(app.vehicles?.some((v) => normalizeSearchText(v.plate).includes(cleanSearch)));
      const phoneMatch = normalizeSearchText(app.phone).includes(cleanSearch);
      const emailMatch = normalizeSearchText(app.email).includes(cleanSearch);
      return nameMatch || docMatch || plateMatch || phoneMatch || emailMatch;
    });
  }

  if (params.filter === 'pending') {
    filtered.sort((a, b) => {
      const aUrgent =
        Boolean(a.actualizado_para_revision) || (a.pending_review_docs?.length ?? 0) > 0;
      const bUrgent =
        Boolean(b.actualizado_para_revision) || (b.pending_review_docs?.length ?? 0) > 0;
      if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;
      return (a.full_name || '').localeCompare(b.full_name || '', 'es', { sensitivity: 'base' });
    });
  }

  const total = filtered.length;
  const pageSize = Math.max(1, Math.min(100, params.pageSize));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, params.page));
  const offset = (safePage - 1) * pageSize;

  return {
    applications: filtered.slice(offset, offset + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
    counts,
  };
}

export async function listDirectUsuariosDirectory() {
  const sb = getSupabaseAdmin();
  let [usersRes, vehsRes] = await Promise.all([
    sb.from('usuarios').select(getUsuariosSelectCols(false)).order('full_name', { ascending: true }).limit(5000),
    sb.from('vehiculos_documentos').select(getVehiculosSelectCols()).limit(5000),
  ]);
  for (let retry = 0; retry < 6 && usersRes.error && isMissingColumnSelectError(usersRes.error); retry += 1) {
    if (isMissingUsuarioVehicleDateColError(usersRes.error) && usuariosVehicleDateColsSupported) {
      usuariosVehicleDateColsSupported = false;
    } else if (isMissingUsuarioAliasColError(usersRes.error) && usuariosAliasColsSupported) {
      usuariosAliasColsSupported = false;
    } else if (isMissingAdmissionColumnError(usersRes.error) && usuariosAdmissionColsSupported) {
      usuariosAdmissionColsSupported = false;
    } else if (usuariosExtendedSelectSupported) {
      usuariosExtendedSelectSupported = false;
    } else if (usuariosCoreColsSupported) {
      usuariosCoreColsSupported = false;
    } else {
      break;
    }
    usersRes = await sb.from('usuarios').select(getUsuariosSelectCols(false)).order('full_name', { ascending: true }).limit(5000);
  }
  if (vehsRes.error && isMissingColumnSelectError(vehsRes.error)) {
    vehiculosExtendedSelectSupported = false;
    vehsRes = await sb.from('vehiculos_documentos').select(VEHICULOS_CORE_COLS).limit(5000);
  }

  throwIfError(usersRes.error, 'admin.listDirectUsuarios');
  throwIfError(vehsRes.error, 'admin.listDirectVehiculos');

  const usuarios = (usersRes.data as UsuarioRow[]) || [];
  const vehiculos = (vehsRes.data as VehiculoRow[]) || [];
  await hydrateVehiculoLicenseMeta(vehiculos);
  await hydrateSplitStatusesFromStorage(usuarios);

  const vehByPlate = new Map<string, VehiculoRow>();
  const vehByDriver = new Map<string, VehiculoRow>();
  const vehiclesByDriver = new Map<string, VehiculoRow[]>();
  for (const v of vehiculos) {
    vehByPlate.set(v.plate.toUpperCase(), v);
    if (!vehByDriver.has(v.driver_uid)) {
      vehByDriver.set(v.driver_uid, v);
    }
    const list = vehiclesByDriver.get(v.driver_uid) || [];
    list.push(v);
    vehiclesByDriver.set(v.driver_uid, list);
  }

  const authoritySnapshot = await getAuthorityConfigSnapshot();
  const users = usuarios.map((u) => {
    const driverVehicles = (vehiclesByDriver.get(u.uid) || []).filter(
      (veh) => veh.driver_uid === u.uid
    );
    const activeUpper = (u.active_plate || '').trim().toUpperCase();
    const matchedVeh =
      (activeUpper
        ? driverVehicles.find((veh) => (veh.plate || '').toUpperCase() === activeUpper)
        : undefined) ||
      driverVehicles[0] ||
      null;
    const authRole = resolveAuthorityRoleSync(u, authoritySnapshot);
    return buildKycApplicationView(u, matchedVeh, authRole, driverVehicles);
  });

  users.sort((a, b) => {
    const nameDiff = (a.full_name || '').localeCompare(b.full_name || '', 'es', {
      sensitivity: 'base',
    });
    if (nameDiff !== 0) return nameDiff;
    return b.updated_at.localeCompare(a.updated_at);
  });

  const isBloqueado = (u: (typeof users)[number]) =>
    u.account_status === 'RECHAZADO' || Boolean(u.is_blocked);
  const isProvisional = (u: (typeof users)[number]) =>
    !isBloqueado(u) && hasActiveProvisionalPermission(u.account_status, u.permiso_provisional_hasta);
  const isPendiente = (u: (typeof users)[number]) =>
    !isBloqueado(u) &&
    (u.account_status === 'PENDIENTE_VERIFICACION' ||
      u.account_status === 'PENDIENTE_SIN_PERMISO') &&
    !hasActiveProvisionalPermission(u.account_status, u.permiso_provisional_hasta);
  const isAprobado = (u: (typeof users)[number]) =>
    !isBloqueado(u) && u.account_status === 'APROBADO';

  return {
    users,
    total: users.length,
    counts: {
      all: users.length,
      pending: users.filter(isPendiente).length,
      pendingProvisional: users.filter(isProvisional).length,
      approved: users.filter(isAprobado).length,
      blocked: users.filter(isBloqueado).length,
    },
  };
}

export async function updateAdminApplicationStatus(params: {
  targetUid: string;
  status: AccountStatus;
  reason: string;
  reviewerEmail: string;
  permisoProvisionalHasta?: string | null;
}) {
  const sb = getSupabaseAdmin();
  const existing = await getUsuarioByUid(params.targetUid);
  if (!existing) {
    return null;
  }
  const existingVeh = await getVehiculoByDriverUid(params.targetUid, existing.active_plate);
  const { submittedDocs, missingDocs } = computeDocLists(
    existing.role,
    existing.foto_perfil_path,
    existingVeh,
    {
      uid: existing.uid,
      cedulaFrentePath: existing.cedula_frente_path,
      selfieWithIdPath: existing.selfie_con_cedula_path,
      platePhotoPath: existing.plate_photo_path,
      existingSubmitted: existing.documentos_subidos,
    }
  );

  const nowIso = new Date().toISOString();
  const isPendienteConPermiso = params.status === 'PENDIENTE_CON_PERMISO';
  const isPendienteSinPermiso = params.status === 'PENDIENTE_SIN_PERMISO';
  const parsedProvisional =
    params.status === 'PENDIENTE_VERIFICACION' || isPendienteConPermiso
      ? parseProvisionalDeadlineIso(params.permisoProvisionalHasta)
      : null;

  const existingAcctUpper = String(existing.account_status || '').trim().toUpperCase();
  const wasManuallyBlockedPassenger =
    existing.estado_pasajero === 'BLOQUEADO' &&
    existingAcctUpper !== 'PENDIENTE_SIN_PERMISO' &&
    existingAcctUpper !== 'RECHAZADO';
  const preservedPassengerStatus: PassengerAccountStatus =
    params.status === 'APROBADO' || params.status === 'PENDIENTE_CON_PERMISO'
      ? wasManuallyBlockedPassenger
        ? 'BLOQUEADO'
        : 'ACTIVO'
      : params.status === 'RECHAZADO' || params.status === 'PENDIENTE_SIN_PERMISO'
      ? 'BLOQUEADO'
      : resolvePassengerStatus({
          passengerStatus: existing.estado_pasajero,
          accountStatus: existing.account_status,
          role: existing.role,
        }) === 'BLOQUEADO'
      ? 'BLOQUEADO'
      : 'ACTIVO';
  const nextDriverStatus: DriverAccountStatus =
    params.status === 'APROBADO' || params.status === 'PENDIENTE_CON_PERMISO'
      ? 'APROBADO'
      : params.status === 'RECHAZADO'
      ? 'BLOQUEADO_CONDUCTOR'
      : 'PENDIENTE_DOCUMENTOS';
  let includeUsuarioAliasCols = usuariosAliasColsSupported;

  let dbAccountStatus: AccountStatus = params.status;
  let dbEstadoDocumentos = String(params.status);
  let dbEstadoVerificacion = String(params.status);
  let computedEsConductor = existing.es_conductor || false;
  let finalReason = params.reason || '';
  let documentosRechazados: string[] = [];

  if (params.status === 'APROBADO') {
    dbAccountStatus = 'APROBADO';
    dbEstadoDocumentos = 'APROBADO';
    dbEstadoVerificacion = 'VERIFICADO';
    computedEsConductor = true;
    finalReason = '';
    documentosRechazados = [];
  } else if (params.status === 'PENDIENTE_CON_PERMISO') {
    dbAccountStatus = 'PENDIENTE_CON_PERMISO';
    dbEstadoDocumentos = 'PENDIENTE_CON_PERMISO';
    dbEstadoVerificacion = 'PENDIENTE_CON_PERMISO';
    computedEsConductor = true;
    finalReason = '';
  } else if (params.status === 'PENDIENTE_SIN_PERMISO') {
    dbAccountStatus = 'PENDIENTE_SIN_PERMISO';
    dbEstadoDocumentos = 'PENDIENTE_SIN_PERMISO';
    dbEstadoVerificacion = 'PENDIENTE_SIN_PERMISO';
  } else if (params.status === 'RECHAZADO') {
    dbAccountStatus = 'RECHAZADO';
    dbEstadoDocumentos = 'RECHAZADO';
    dbEstadoVerificacion = 'RECHAZADO';
    finalReason = params.reason || 'Documentos o identidad rechazados por el administrador.';
  }

  provisionalPermissionFallbackMap.set(params.targetUid, parsedProvisional);
  actualizadoParaRevisionFallbackMap.set(params.targetUid, false);
  pendingReviewDocsFallbackMap.set(params.targetUid, []);
  driverWorkOverrideMap.set(params.targetUid, params.status);

  const baseUpdate = {
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  let includeDocCols = true;
  let includeProvCol = true;
  let includeReviewFlagCol = true;
  let includePendingReviewCol = true;
  let includeSplitStatusCols = true;
  let includeRejectionCol = true;
  let includeDocRechazadosCol = true;

  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = {
      ...baseUpdate,
      account_status: dbAccountStatus,
      estado_documentos: dbEstadoDocumentos,
      estado_verificacion: dbEstadoVerificacion,
      es_conductor: computedEsConductor,
    };
    if (includeRejectionCol) {
      payload.rejection_reason = finalReason;
    }
    if (includeDocRechazadosCol) {
      payload.documentos_rechazados = documentosRechazados;
    }
    if (includeDocCols) {
      payload.documentos_subidos = submittedDocs;
      payload.documentos_pendientes = missingDocs;
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = parsedProvisional;
    }
    if (includeReviewFlagCol) {
      payload.actualizado_para_revision = false;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = [];
    }
    if (includeSplitStatusCols) {
      payload.estado_pasajero = preservedPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.targetUid).select(USUARIOS_CORE_COLS).single();
  };

  let userUpdateRes = await attemptUserUpdate();
  for (let retry = 0; retry < 8 && userUpdateRes.error; retry += 1) {
    let handled = false;
    if (
      isAccountStatusCheckConstraintError(userUpdateRes.error) &&
      (dbAccountStatus === 'PENDIENTE_CON_PERMISO' || dbAccountStatus === 'PENDIENTE_SIN_PERMISO')
    ) {
      dbAccountStatus = 'PENDIENTE_VERIFICACION';
      handled = true;
    }
    if (isMissingUsuarioAliasColError(userUpdateRes.error) && includeUsuarioAliasCols) {
      includeUsuarioAliasCols = false;
      usuariosAliasColsSupported = false;
      handled = true;
    }

    if (isMissingSplitStatusColumnError(userUpdateRes.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingDocArrayColumnError(userUpdateRes.error) && includeDocCols) {
      includeDocCols = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userUpdateRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userUpdateRes.error) && includeReviewFlagCol) {
      includeReviewFlagCol = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(userUpdateRes.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (isMissingColumnSelectError(userUpdateRes.error) && includeDocRechazadosCol) {
      includeDocRechazadosCol = false;
      handled = true;
    }
    if (!handled) break;
    userUpdateRes = await attemptUserUpdate();
  }
  throwIfError(userUpdateRes.error, 'admin.updateUsuarioStatus');
  await saveSplitStatusFallback(params.targetUid, preservedPassengerStatus, nextDriverStatus);

  const allowWorkAfterUpdate = canDriverWork(params.status, parsedProvisional);
  const vehVerificationStatus =
    params.status === 'APROBADO'
      ? 'APROBADO'
      : params.status === 'RECHAZADO'
      ? 'RECHAZADO'
      : 'PENDIENTE_VERIFICACION';
  const vehUpdate: Record<string, unknown> = {
    verification_status: vehVerificationStatus,
    updated_at: nowIso,
  };
  if (!allowWorkAfterUpdate) {
    vehUpdate.is_available = false;
    const prevRt = vehiculoRuntimeMap.get(params.targetUid) || {};
    vehiculoRuntimeMap.set(params.targetUid, {
      ...prevRt,
      serviceStatus: 'DESCONECTADO',
    });
  }

  const updateVehiculosWithFallback = async (
    columnFilter: 'driver_uid' | 'plate',
    filterValue: string
  ) => {
    let includeVehDocCols = true;
    const runQuery = () => {
      const payload: Record<string, unknown> = { ...vehUpdate };
      if (includeVehDocCols) {
        payload.documentos_subidos = submittedDocs;
        payload.documentos_pendientes = missingDocs;
      }
      return sb.from('vehiculos_documentos').update(payload).eq(columnFilter, filterValue);
    };

    let res = await runQuery();
    for (let retry = 0; retry < 3 && res.error; retry += 1) {
      let handled = false;
      if (isMissingDocArrayColumnError(res.error) && includeVehDocCols) {
        includeVehDocCols = false;
        handled = true;
      }
      if (!handled) break;
      res = await runQuery();
    }
    if (res.error) {
      res = await sb.from('vehiculos_documentos').update(vehUpdate).eq(columnFilter, filterValue);
    }
    throwIfError(res.error, `admin.updateVehiculoStatus.${columnFilter}`);
  };

  await updateVehiculosWithFallback('driver_uid', params.targetUid);
  const targetPlate = (existing.active_plate || existingVeh?.plate || '').trim().toUpperCase();
  if (targetPlate) {
    await updateVehiculosWithFallback('plate', targetPlate);
  }

  const savedUserRow: UsuarioRow = {
    ...(userUpdateRes.data as UsuarioRow),
    account_status: params.status,
    estado_verificacion: dbEstadoVerificacion,
    es_conductor: computedEsConductor,
    ...(params.status === 'APROBADO' || isPendienteConPermiso ? { verificado_admin: true } : {}),
    estado_pasajero: preservedPassengerStatus,
    estado_conductor: nextDriverStatus,
    actualizado_para_revision: false,
    documentos_en_revision: [],
    permiso_provisional_hasta: parsedProvisional,
  };
  const updatedVeh = await getVehiculoByDriverUid(params.targetUid, savedUserRow.active_plate);
  return buildKycApplicationView(savedUserRow, updatedVeh);
}

export async function updateAdminSplitUserStatus(params: {
  targetUid: string;
  passengerStatus?: PassengerAccountStatus;
  driverStatus?: DriverAccountStatus;
  reason?: string;
  reviewerUid: string;
  reviewerEmail: string;
  reviewerRole: string;
  permisoProvisionalHasta?: string | null;
}) {
  const sb = getSupabaseAdmin();
  const existing = await getUsuarioByUid(params.targetUid);
  if (!existing) {
    return null;
  }

  const existingVeh = await getVehiculoByDriverUid(params.targetUid, existing.active_plate);
  const currentPassengerStatus = resolvePassengerStatus({
    passengerStatus: existing.estado_pasajero,
    accountStatus: existing.account_status,
    role: existing.role,
  });
  const currentDriverStatus = resolveDriverStatus({
    driverStatus: existing.estado_conductor,
    accountStatus: existing.account_status,
    role: existing.role,
  });

  const existingAcctUpper = String(existing.account_status || '').trim().toUpperCase();
  const wasManuallyBlockedPassenger =
    existing.estado_pasajero === 'BLOQUEADO' &&
    existingAcctUpper !== 'PENDIENTE_SIN_PERMISO' &&
    existingAcctUpper !== 'RECHAZADO';
  const nextPassengerStatus: PassengerAccountStatus =
    params.passengerStatus !== undefined
      ? params.passengerStatus
      : params.driverStatus === 'APROBADO'
      ? wasManuallyBlockedPassenger
        ? 'BLOQUEADO'
        : 'ACTIVO'
      : currentPassengerStatus;
  const nextDriverStatus: DriverAccountStatus =
    params.driverStatus ?? currentDriverStatus;

  const isDriverStatusChanged = params.driverStatus !== undefined;
  const nextLegacyAccountStatus: AccountStatus = isDriverStatusChanged
    ? nextDriverStatus === 'APROBADO'
      ? 'APROBADO'
      : nextDriverStatus === 'BLOQUEADO_CONDUCTOR'
      ? 'RECHAZADO'
      : params.permisoProvisionalHasta
      ? 'PENDIENTE_CON_PERMISO'
      : 'PENDIENTE_SIN_PERMISO'
    : existing.account_status;
  const nextEstadoVerificacion = isDriverStatusChanged
    ? nextLegacyAccountStatus === 'APROBADO'
      ? 'VERIFICADO'
      : nextLegacyAccountStatus
    : existing.estado_verificacion || existing.account_status;
  const nextEstadoDocumentos = isDriverStatusChanged
    ? nextLegacyAccountStatus
    : existing.estado_documentos || existing.account_status;
  const nowIso = new Date().toISOString();

  let nextProvisional: string | null = resolveUsuarioProvisionalUntil(existing);
  if (isDriverStatusChanged) {
    if (nextDriverStatus === 'APROBADO' || nextDriverStatus === 'BLOQUEADO_CONDUCTOR') {
      nextProvisional = null;
    } else if (params.permisoProvisionalHasta !== undefined) {
      nextProvisional = parseProvisionalDeadlineIso(params.permisoProvisionalHasta);
    } else {
      nextProvisional = null;
    }
  }

  const cleanReason = (params.reason || '').trim().slice(0, 240);
  let nextReason = existing.rejection_reason || '';
  if (isDriverStatusChanged) {
    if (nextDriverStatus === 'APROBADO') {
      nextReason = cleanReason;
    } else if (nextDriverStatus === 'BLOQUEADO_CONDUCTOR') {
      nextReason =
        cleanReason ||
        'Permiso de Conductor bloqueado por el Administrador (tu perfil de Pasajero sigue independiente).';
    } else if (nextProvisional) {
      const formattedDeadline = formatProvisionalDateEs(nextProvisional);
      nextReason =
        cleanReason ||
        `Permiso provisional para trabajar hasta ${formattedDeadline} (tu perfil de Pasajero sigue activo).`;
    } else {
      nextReason =
        cleanReason ||
        'Conductor pendiente de documentos o validación por el Administrador (tu perfil de Pasajero sigue activo).';
    }
  } else if (params.passengerStatus !== undefined && cleanReason) {
    nextReason = cleanReason;
  }

  if (isDriverStatusChanged) {
    provisionalPermissionFallbackMap.set(params.targetUid, nextProvisional);
    driverWorkOverrideMap.set(params.targetUid, nextLegacyAccountStatus);
    if (params.driverStatus === 'APROBADO') {
      actualizadoParaRevisionFallbackMap.set(params.targetUid, false);
      pendingReviewDocsFallbackMap.set(params.targetUid, []);
    }
  }

  const baseUpdate: Record<string, unknown> = {
    rejection_reason: nextReason,
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };
  if (isDriverStatusChanged) {
    baseUpdate.account_status = nextLegacyAccountStatus;
  }

  let includeSplitCols = true;
  let includeProvCol = isDriverStatusChanged;
  let includeReviewFlagCol = params.driverStatus === 'APROBADO';
  let includePendingReviewCol = params.driverStatus === 'APROBADO';
  let includeAdmissionCols = params.driverStatus === 'APROBADO' || Boolean(nextProvisional);
  let includeUsuarioAliasCols = isDriverStatusChanged && usuariosAliasColsSupported;
  let dbAccountStatus: AccountStatus = nextLegacyAccountStatus;
  const computedEsConductor = isDriverStatusChanged
    ? resolveEsConductorFlag(
        { ...existing, estado_conductor: nextDriverStatus },
        Boolean(existingVeh)
      )
    : Boolean(existing.es_conductor);

  const attemptUserUpdate = async () => {
    const payload: Record<string, unknown> = { ...baseUpdate };
    if (isDriverStatusChanged) {
      payload.account_status = dbAccountStatus;
    }
    if (includeSplitCols) {
      payload.estado_pasajero = nextPassengerStatus;
      payload.estado_conductor = nextDriverStatus;
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = nextProvisional;
    }
    if (includeReviewFlagCol) {
      payload.actualizado_para_revision = false;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = [];
    }
    if (includeAdmissionCols) {
      payload.verificado_admin = true;
      payload.estado_documentos = nextEstadoDocumentos;
    }
    if (includeUsuarioAliasCols) {
      payload.estado_verificacion = nextEstadoVerificacion;
      payload.es_conductor = computedEsConductor;
    }
    return sb.from('usuarios').update(payload).eq('uid', params.targetUid).select(USUARIOS_CORE_COLS).single();
  };

  let userRes = await attemptUserUpdate();
  for (let retry = 0; retry < 7 && userRes.error; retry += 1) {
    let handled = false;
    if (
      isAccountStatusCheckConstraintError(userRes.error) &&
      (dbAccountStatus === 'PENDIENTE_CON_PERMISO' || dbAccountStatus === 'PENDIENTE_SIN_PERMISO')
    ) {
      dbAccountStatus = 'PENDIENTE_VERIFICACION';
      handled = true;
    }
    if (isMissingUsuarioAliasColError(userRes.error) && includeUsuarioAliasCols) {
      includeUsuarioAliasCols = false;
      usuariosAliasColsSupported = false;
      handled = true;
    }
    if (isMissingAdmissionColumnError(userRes.error) && includeAdmissionCols) {
      includeAdmissionCols = false;
      handled = true;
    }
    if (isMissingSplitStatusColumnError(userRes.error) && includeSplitCols) {
      includeSplitCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(userRes.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(userRes.error) && includeReviewFlagCol) {
      includeReviewFlagCol = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(userRes.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (!handled) break;
    userRes = await attemptUserUpdate();
  }
  throwIfError(userRes.error, 'admin.updateSplitUserStatus.usuario');
  await saveSplitStatusFallback(params.targetUid, nextPassengerStatus, nextDriverStatus);

  if (isDriverStatusChanged) {
    const allowDriverWork = canDriverWorkWithSplitStatus(
      nextDriverStatus,
      nextProvisional,
      undefined,
      nextLegacyAccountStatus,
      nextEstadoVerificacion
    );
    const vehVerificationStatus =
      nextDriverStatus === 'APROBADO'
        ? 'APROBADO'
        : nextDriverStatus === 'BLOQUEADO_CONDUCTOR'
        ? 'RECHAZADO'
        : 'PENDIENTE_VERIFICACION';
    const vehUpdate: Record<string, unknown> = {
      verification_status: vehVerificationStatus,
      updated_at: nowIso,
    };
    if (!allowDriverWork) {
      vehUpdate.is_available = false;
      const prevRt = vehiculoRuntimeMap.get(params.targetUid) || {};
      vehiculoRuntimeMap.set(params.targetUid, {
        ...prevRt,
        serviceStatus: 'DESCONECTADO',
      });
    }
    const updateVehCol = async (col: 'driver_uid' | 'plate', val: string) => {
      const res = await sb
        .from('vehiculos_documentos')
        .update(vehUpdate)
        .eq(col, val);
      throwIfError(res.error, `admin.updateSplitVehStatus.${col}`);
    };
    await updateVehCol('driver_uid', params.targetUid);
    const targetPlate = (existing.active_plate || existingVeh?.plate || '').trim().toUpperCase();
    if (targetPlate) {
      await updateVehCol('plate', targetPlate);
    }
  }

  // Notify user cleanly about independent status change
  const changeNotices: string[] = [];
  if (params.passengerStatus !== undefined && params.passengerStatus !== currentPassengerStatus) {
    changeNotices.push(
      nextPassengerStatus === 'ACTIVO'
        ? 'Tu acceso como Pasajero quedó ACTIVO para solicitar viajes.'
        : 'Tu acceso como Pasajero fue BLOQUEADO por administración.'
    );
  }
  if (params.driverStatus !== undefined && params.driverStatus !== currentDriverStatus) {
    changeNotices.push(
      nextDriverStatus === 'APROBADO'
        ? 'Tu acceso como Conductor quedó APROBADO para recibir viajes.'
        : nextDriverStatus === 'PENDIENTE_DOCUMENTOS'
        ? 'Tu acceso como Conductor quedó en PENDIENTE_DOCUMENTOS (tu perfil de Pasajero sigue independiente).'
        : 'Tu acceso como Conductor fue BLOQUEADO (tu perfil de Pasajero sigue independiente).'
    );
  }
  if (changeNotices.length > 0) {
    await createNotification({
      destinatarioUid: params.targetUid,
      remitenteUid: params.reviewerUid,
      remitenteRol: params.reviewerRole || 'ADMIN',
      titulo: 'Actualización de estado en Moxi',
      mensaje: changeNotices.join(' '),
    }).catch(() => undefined);
  }

  const savedUserRow: UsuarioRow = {
    ...(userRes.data as UsuarioRow),
    account_status: nextLegacyAccountStatus,
    estado_verificacion: nextEstadoVerificacion,
    estado_documentos: nextEstadoDocumentos,
    es_conductor: computedEsConductor,
    estado_pasajero: nextPassengerStatus,
    estado_conductor: nextDriverStatus,
    permiso_provisional_hasta: nextProvisional,
    ...(params.driverStatus === 'APROBADO'
      ? { actualizado_para_revision: false, documentos_en_revision: [] }
      : {}),
  };
  const updatedVeh = await getVehiculoByDriverUid(params.targetUid, savedUserRow.active_plate);
  return buildKycApplicationView(savedUserRow, updatedVeh);
}

// ============================================================================
// Rides & Reviews (viajes)
// ============================================================================
const viajeMeetupFallbackCache = new Map<string, { pickupPin: string; signalColor: string }>();
const viajeOvertimeFallbackMap = new Map<string, number>();

const OVERTIME_TAG_REGEX = /\[OT:(\d{10,16})\]/i;

function parseOvertimeStartMsFromNote(note?: string | null): number | null {
  if (!note || typeof note !== 'string') return null;
  const match = note.match(OVERTIME_TAG_REGEX);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

function stripOvertimeTagFromNote(note?: string | null): string {
  if (!note || typeof note !== 'string') return '';
  return note.replace(/\s*\[OT:\d{10,16}\]\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim();
}

function buildNoteWithOvertimeTag(note: string | null | undefined, overtimeStartMs: number): string {
  const clean = stripOvertimeTagFromNote(note);
  const tag = `[OT:${Math.floor(overtimeStartMs)}]`;
  if (!clean) return tag;
  const maxCleanLen = Math.max(0, 140 - tag.length - 1);
  return `${clean.slice(0, maxCleanLen).trim()} ${tag}`.trim();
}

function resolvePersistedOvertimeStartMs(
  rideId: string,
  driverNote?: string | null,
  explicitMs?: number | null
): number | null {
  const candidates = [
    viajeOvertimeFallbackMap.get(rideId) ?? null,
    parseOvertimeStartMsFromNote(driverNote),
    typeof explicitMs === 'number' && Number.isFinite(explicitMs) && explicitMs > 0
      ? Math.floor(explicitMs)
      : null,
  ].filter((v): v is number => v !== null && v > 0);
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

interface RideDispatchRuntimeMeta {
  rideMode: RideOriginMode;
  vehicleType?: VehicleType;
  originLabel?: string;
  destinationLabel: string;
  estimatedFare: number;
  estimatedFareMin?: number;
  estimatedFareMax?: number;
  minimumFare?: number;
  ratePerKm?: number;
  nightSurcharge?: number;
  nightSurchargeApplied?: number;
  pickupLat: number | null;
  pickupLng: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  routeDistanceKm?: number | null;
  routeDurationMinutes?: number | null;
  driverApproachMoved: boolean;
  approachOriginLatLng: { lat: number; lng: number } | null;
  excludedDriverUids: string[];
}

const rideDispatchRuntimeMap = new Map<string, RideDispatchRuntimeMeta>();

function evaluateAndTrackDriverApproach(
  rideId: string,
  lat: number,
  lng: number,
  speedKmh: number | null
): boolean {
  const meta = rideDispatchRuntimeMap.get(rideId);
  if (!meta || meta.rideMode !== 'map_dispatch') return false;
  if (meta.driverApproachMoved) return true;

  if (!meta.approachOriginLatLng) {
    meta.approachOriginLatLng = { lat, lng };
    if (typeof speedKmh === 'number' && speedKmh >= 6) {
      meta.driverApproachMoved = true;
    }
    return meta.driverApproachMoved;
  }

  const movedMeters = haversineMeters(
    meta.approachOriginLatLng.lat,
    meta.approachOriginLatLng.lng,
    lat,
    lng
  );
  if (movedMeters >= 25 || (typeof speedKmh === 'number' && speedKmh >= 6 && movedMeters >= 10)) {
    meta.driverApproachMoved = true;
  }
  return meta.driverApproachMoved;
}

function isMissingViajeCalificadoFlagError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('calificado_por_pasajero') ||
    msg.includes('calificado_por_conductor') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

function isMissingViajeMeetupColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pickup_pin') ||
    msg.includes('signal_color') ||
    msg.includes('passenger_lat') ||
    msg.includes('driver_lat') ||
    msg.includes('movement_state') ||
    msg.includes('stationary_since') ||
    msg.includes('ride_mode') ||
    msg.includes('vehicle_type') ||
    msg.includes('destination_label') ||
    msg.includes('estimated_fare') ||
    msg.includes('pickup_lat') ||
    msg.includes('pickup_lng') ||
    msg.includes('driver_approach_moved') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

interface ViajeStartEndGpsTrace {
  gps_inicio_lat: number | null;
  gps_inicio_lng: number | null;
  hora_inicio: string | null;
  gps_fin_lat: number | null;
  gps_fin_lng: number | null;
  hora_fin: string | null;
}

const viajeStartEndGpsFallbackMap = new Map<string, ViajeStartEndGpsTrace>();

function isMissingViajeTraceGpsColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('gps_inicio_lat') ||
    msg.includes('gps_inicio_lng') ||
    msg.includes('hora_inicio') ||
    msg.includes('gps_fin_lat') ||
    msg.includes('gps_fin_lng') ||
    msg.includes('hora_fin') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

function mergeViajeGpsTrace(row: ViajeRow): ViajeStartEndGpsTrace {
  const cached = viajeStartEndGpsFallbackMap.get(row.ride_id);
  return {
    gps_inicio_lat:
      typeof row.gps_inicio_lat === 'number'
        ? row.gps_inicio_lat
        : cached?.gps_inicio_lat ?? null,
    gps_inicio_lng:
      typeof row.gps_inicio_lng === 'number'
        ? row.gps_inicio_lng
        : cached?.gps_inicio_lng ?? null,
    hora_inicio: row.hora_inicio || cached?.hora_inicio || (row.driver_acknowledged ? row.started_at : null),
    gps_fin_lat:
      typeof row.gps_fin_lat === 'number'
        ? row.gps_fin_lat
        : cached?.gps_fin_lat ?? null,
    gps_fin_lng:
      typeof row.gps_fin_lng === 'number'
        ? row.gps_fin_lng
        : cached?.gps_fin_lng ?? null,
    hora_fin: row.hora_fin || cached?.hora_fin || row.ended_at || null,
  };
}

const calificacionesFallbackMap = new Map<string, CalificacionRow>();
const viajeRoleRatedFallbackMap = new Set<string>();

function isMissingCalificacionesTableError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst205') ||
    msg.includes('42p01') ||
    (msg.includes('calificaciones') && msg.includes('does not exist'))
  );
}

function isMissingCalificacionesColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst204') ||
    msg.includes('42703') ||
    msg.includes('42p10') ||
    msg.includes('evaluador_uid') ||
    msg.includes('evaluado_uid') ||
    msg.includes('evaluador_nombre') ||
    msg.includes('evaluador_rol') ||
    msg.includes('etiquetas') ||
    msg.includes('fecha')
  );
}

function isMissingUsuarioRatingColError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('rating_avg') ||
    msg.includes('calificacion_promedio') ||
    msg.includes('total_calificaciones') ||
    msg.includes('total_viajes_completados') ||
    msg.includes('pgrst204') ||
    msg.includes('42703')
  );
}

async function resolveUserVerifiedPhotoUrl(
  uid: string,
  fallbackUrl: string
): Promise<string> {
  try {
    const sb = getSupabaseAdmin();
    const user = await getUsuarioByUid(uid);
    if (user?.foto_perfil_path) {
      const { data } = await sb.storage
        .from(KYC_BUCKET_NAME)
        .createSignedUrl(user.foto_perfil_path, 3600);
      if (data?.signedUrl) {
        return data.signedUrl;
      }
    }
    const liveDoc = await getSingleKycSignedUrl(uid, 'profile_live');
    if (liveDoc?.imageDataUrl) {
      return liveDoc.imageDataUrl;
    }
    return user?.photo_url || fallbackUrl || '';
  } catch {
    return fallbackUrl || '';
  }
}

async function listCalificacionesForEvaluado(targetUid: string): Promise<CalificacionRow[]> {
  const sb = getSupabaseAdmin();
  const byKey = new Map<string, CalificacionRow>();

  let calRes = await sb
    .from('calificaciones')
    .select(CALIFICACIONES_PRIMARY_COLS)
    .eq('evaluado_uid', targetUid)
    .limit(200);

  if (calRes.error && isMissingCalificacionesColError(calRes.error)) {
    calRes = await sb
      .from('calificaciones')
      .select(CALIFICACIONES_LEGACY_COLS)
      .eq('evaluado_id', targetUid)
      .limit(200);
  }

  if (!calRes.error && Array.isArray(calRes.data)) {
    for (const raw of calRes.data as CalificacionRow[]) {
      const evUid = raw.evaluador_uid || raw.evaluador_id || '';
      const target = raw.evaluado_uid || raw.evaluado_id || targetUid;
      const fechaIso = raw.fecha || raw.created_at || new Date().toISOString();
      const rol = String(raw.evaluador_rol || 'passenger').toLowerCase();
      byKey.set(`${raw.viaje_id}::${evUid}::${rol}`, {
        ...raw,
        evaluador_uid: evUid,
        evaluado_uid: target,
        estrellas: Math.max(1, Math.min(5, Number(raw.estrellas) || 5)),
        etiquetas: Array.isArray(raw.etiquetas) ? raw.etiquetas : [],
        comentario: raw.comentario || '',
        fecha: fechaIso,
      });
    }
  } else if (calRes.error && !isMissingCalificacionesTableError(calRes.error)) {
    console.warn('[Supabase:calificaciones.list]', calRes.error.message);
  }

  for (const row of calificacionesFallbackMap.values()) {
    const target = row.evaluado_uid || row.evaluado_id;
    const evUid = row.evaluador_uid || row.evaluador_id || '';
    const rol = String(row.evaluador_rol || 'passenger').toLowerCase();
    if (target === targetUid) {
      const k = `${row.viaje_id}::${evUid}::${rol}`;
      if (!byKey.has(k)) {
        byKey.set(k, row);
      }
    }
  }

  // Include any legacy passenger reviews stored directly on `viajes` for drivers
  const { data: legacyDriverRides } = await sb
    .from('viajes')
    .select('ride_id, passenger_uid, passenger_name, rating, review_comment, reviewed_at, ended_at')
    .eq('driver_uid', targetUid)
    .not('rating', 'is', null)
    .order('reviewed_at', { ascending: false })
    .limit(100);

  if (Array.isArray(legacyDriverRides)) {
    for (const r of legacyDriverRides as Array<{
      ride_id: string;
      passenger_uid: string;
      passenger_name: string;
      rating: number;
      review_comment?: string;
      reviewed_at?: string | null;
      ended_at?: string | null;
    }>) {
      const k = `${r.ride_id}::${r.passenger_uid}::passenger`;
      if (!byKey.has(k) && r.rating) {
        byKey.set(k, {
          viaje_id: r.ride_id,
          evaluador_uid: r.passenger_uid,
          evaluado_uid: targetUid,
          evaluador_nombre: r.passenger_name || 'Pasajero Moxi',
          evaluador_rol: 'passenger',
          estrellas: Math.max(1, Math.min(5, Math.round(Number(r.rating)))),
          etiquetas: [],
          comentario: r.review_comment || '',
          fecha: r.reviewed_at || r.ended_at || new Date().toISOString(),
        });
      }
    }
  }

  const rows = Array.from(byKey.values());

  // Enrich reviewer name/role from `usuarios` & `viajes` if minimal `calificaciones` table lacked those columns
  const missingNameUids = Array.from(
    new Set(
      rows
        .filter((r) => !r.evaluador_nombre && r.evaluador_uid)
        .map((r) => r.evaluador_uid)
    )
  );
  const missingRoleRideIds = Array.from(
    new Set(rows.filter((r) => !r.evaluador_rol && r.viaje_id).map((r) => r.viaje_id))
  );

  if (missingNameUids.length > 0 || missingRoleRideIds.length > 0) {
    const [usersRes, ridesRes] = await Promise.all([
      missingNameUids.length > 0
        ? sb.from('usuarios').select('uid, full_name').in('uid', missingNameUids)
        : Promise.resolve({ data: [] }),
      missingRoleRideIds.length > 0
        ? sb.from('viajes').select('ride_id, driver_uid, passenger_uid').in('ride_id', missingRoleRideIds)
        : Promise.resolve({ data: [] }),
    ]);

    const nameMap = new Map<string, string>();
    for (const u of (usersRes.data as Array<{ uid: string; full_name: string }>) || []) {
      if (u.uid && u.full_name) nameMap.set(u.uid, u.full_name);
    }
    const rideRoleMap = new Map<string, { driver_uid: string; passenger_uid: string }>();
    for (const r of (ridesRes.data as Array<{ ride_id: string; driver_uid: string; passenger_uid: string }>) || []) {
      if (r.ride_id) rideRoleMap.set(r.ride_id, r);
    }

    for (const item of rows) {
      if (!item.evaluador_rol) {
        const rideMeta = rideRoleMap.get(item.viaje_id);
        item.evaluador_rol =
          rideMeta && rideMeta.driver_uid === item.evaluador_uid ? 'driver' : 'passenger';
      }
      if (!item.evaluador_nombre) {
        item.evaluador_nombre =
          nameMap.get(item.evaluador_uid) ||
          (item.evaluador_rol === 'driver' ? 'Conductor Moxi' : 'Pasajero Moxi');
      }
    }
  }

  return rows.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
}

async function countCompletedRidesForUid(uid: string): Promise<number> {
  const sb = getSupabaseAdmin();
  const [passRes1, passRes2, drvRes1, drvRes2, altDrvRes] = await Promise.all([
    sb
      .from('viajes')
      .select('ride_id')
      .eq('passenger_uid', uid)
      .in('status', ['completed', 'FINALIZADO', 'COMPLETED'])
      .limit(500),
    sb
      .from('viajes')
      .select('ride_id')
      .eq('passenger_uid', uid)
      .in('estado', ['completed', 'FINALIZADO', 'COMPLETED'])
      .limit(500),
    sb
      .from('viajes')
      .select('ride_id')
      .eq('driver_uid', uid)
      .in('status', ['completed', 'FINALIZADO', 'COMPLETED'])
      .limit(500),
    sb
      .from('viajes')
      .select('ride_id')
      .eq('driver_uid', uid)
      .in('estado', ['completed', 'FINALIZADO', 'COMPLETED'])
      .limit(500),
    sb
      .from('viajes')
      .select('ride_id')
      .eq('conductor_uid', uid)
      .limit(500),
  ]);
  const ids = new Set<string>();
  for (const res of [passRes1, passRes2, drvRes1, drvRes2, altDrvRes]) {
    if (!res.error && Array.isArray(res.data)) {
      for (const r of res.data as Array<{ ride_id?: string }>) {
        if (r.ride_id) ids.add(r.ride_id);
      }
    }
  }
  return ids.size;
}

async function getQuickTrustMetricsForUid(uid: string): Promise<{
  ratingAvg: number;
  completedRides: number;
  hasReviews: boolean;
}> {
  const [userRow, reviews, completedCount] = await Promise.all([
    getUsuarioByUid(uid),
    listCalificacionesForEvaluado(uid),
    countCompletedRidesForUid(uid),
  ]);

  const userStoredCount = Number(userRow?.total_viajes_completados ?? 0);
  const userReviewsCount = Number(userRow?.total_calificaciones ?? reviews.length);
  const completedRides = Math.max(completedCount, userStoredCount, userReviewsCount);

  const isUnblockReset =
    Boolean(userRow?.reviewed_at) &&
    String(userRow?.rejection_reason || '').startsWith('Desbloqueado y reiniciado a 2.0');
  const unblockMs = isUnblockReset && userRow?.reviewed_at ? Date.parse(userRow.reviewed_at) : 0;
  const effectiveReviews =
    isUnblockReset && Number.isFinite(unblockMs) && unblockMs > 0
      ? reviews.filter((r) => {
          const ts = Date.parse(r.fecha || r.created_at || '');
          return Number.isFinite(ts) && ts > unblockMs;
        })
      : reviews;

  if (effectiveReviews.length > 0) {
    const sum = effectiveReviews.reduce((acc, item) => acc + Number(item.estrellas || 0), 0);
    return {
      ratingAvg: Number((sum / effectiveReviews.length).toFixed(2)),
      completedRides,
      hasReviews: true,
    };
  }
  const storedAvg =
    typeof userRow?.calificacion_promedio === 'number' &&
    Number.isFinite(userRow.calificacion_promedio)
      ? userRow.calificacion_promedio
      : userRow?.rating_avg;
  const fallbackAvg =
    typeof storedAvg === 'number' && Number.isFinite(storedAvg)
      ? Number(storedAvg.toFixed(2))
      : 5.0;
  return {
    ratingAvg: fallbackAvg,
    completedRides,
    hasReviews: isUnblockReset,
  };
}

async function getRideRatingFlags(
  rideId: string,
  passengerUid: string,
  driverUid: string,
  legacyPassengerRating: number | null,
  calificadoPorPasajero?: boolean | null,
  calificadoPorConductor?: boolean | null
): Promise<{ passengerRated: boolean; driverRated: boolean }> {
  const sb = getSupabaseAdmin();
  let passengerRated =
    calificadoPorPasajero === true ||
    Boolean(legacyPassengerRating) ||
    viajeRoleRatedFallbackMap.has(`${rideId}::passenger`) ||
    calificacionesFallbackMap.has(`${rideId}::${passengerUid}::passenger`);
  let driverRated =
    calificadoPorConductor === true ||
    viajeRoleRatedFallbackMap.has(`${rideId}::driver`) ||
    calificacionesFallbackMap.has(`${rideId}::${driverUid}::driver`);

  for (const fallbackRow of calificacionesFallbackMap.values()) {
    if (fallbackRow.viaje_id !== rideId) continue;
    const role = String(fallbackRow.evaluador_rol || '').toLowerCase();
    if (role === 'passenger' || role === 'pasajero') passengerRated = true;
    if (role === 'driver' || role === 'conductor') driverRated = true;
  }

  const { data, error } = await sb
    .from('calificaciones')
    .select(CALIFICACIONES_CHECK_COLS)
    .eq('viaje_id', rideId);

  if (!error && Array.isArray(data)) {
    for (const row of data as Array<{
      evaluador_uid?: string;
      evaluador_id?: string;
      evaluador_rol?: string;
    }>) {
      const role = String(row.evaluador_rol || '').toLowerCase();
      if (role === 'passenger' || role === 'pasajero') {
        passengerRated = true;
      } else if (role === 'driver' || role === 'conductor') {
        driverRated = true;
      } else {
        const evalUid = String(row.evaluador_uid || row.evaluador_id || '').trim();
        if (evalUid && evalUid === passengerUid) passengerRated = true;
        if (evalUid && evalUid === driverUid) driverRated = true;
      }
    }
  }

  return { passengerRated, driverRated };
}

export async function hasUnacceptedActiveRideWithPassenger(
  driverUid: string,
  passengerUid: string
): Promise<boolean> {
  if (!driverUid || !passengerUid || driverUid === passengerUid) return false;
  const sb = getSupabaseAdmin();
  const { data } = await sb
    .from('viajes')
    .select('ride_id')
    .eq('driver_uid', driverUid)
    .eq('passenger_uid', passengerUid)
    .eq('status', 'active')
    .eq('driver_acknowledged', false)
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}

export async function getUserReputationSummary(
  targetUid: string,
  options?: { anonymous?: boolean }
): Promise<UserReputationSummary | null> {
  const isAnonymous = Boolean(options?.anonymous);
  const [user, vehicle, reviews, completedCount, verifiedPhoto] = await Promise.all([
    getUsuarioByUid(targetUid),
    getVehiculoByDriverUid(targetUid),
    listCalificacionesForEvaluado(targetUid),
    countCompletedRidesForUid(targetUid),
    isAnonymous ? Promise.resolve('') : resolveUserVerifiedPhotoUrl(targetUid, ''),
  ]);

  if (!user) return null;

  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  for (const r of reviews) {
    const s = Math.max(1, Math.min(5, Math.round(r.estrellas))) as 1 | 2 | 3 | 4 | 5;
    breakdown[s] += 1;
    sum += s;
  }

  const totalReviews =
    reviews.length > 0 ? reviews.length : Number(user.total_calificaciones ?? 0);
  const storedAvg =
    typeof user.calificacion_promedio === 'number' && Number.isFinite(user.calificacion_promedio)
      ? user.calificacion_promedio
      : user.rating_avg;
  const ratingAvg =
    reviews.length > 0
      ? Number((sum / reviews.length).toFixed(2))
      : typeof storedAvg === 'number' && Number.isFinite(storedAvg)
      ? Number(storedAvg.toFixed(2))
      : 5.0;

  const totalCompletedRides = Math.max(
    completedCount,
    Number(user.total_viajes_completados ?? 0),
    vehicle && vehicle.driver_uid === targetUid ? Number(vehicle.total_rides ?? 0) : 0
  );

  const mappedReviews: UserReputationReview[] = reviews.map((r, idx) => ({
    id: r.id ? String(r.id) : `${r.viaje_id}_${r.evaluador_uid}_${idx}`,
    rideId: r.viaje_id,
    reviewerName: isAnonymous
      ? r.evaluador_rol === 'driver'
        ? 'Conductor anónimo Moxi'
        : 'Pasajero anónimo Moxi'
      : r.evaluador_nombre || (r.evaluador_rol === 'driver' ? 'Conductor Moxi' : 'Pasajero Moxi'),
    reviewerRole: r.evaluador_rol || 'passenger',
    rating: r.estrellas,
    tags: Array.isArray(r.etiquetas) ? r.etiquetas : [],
    comment: r.comentario || '',
    createdAt: r.fecha || r.created_at || new Date().toISOString(),
  }));

  const isDriver = !isAnonymous && Boolean(vehicle && vehicle.driver_uid === targetUid);

  return {
    uid: user.uid,
    fullName: isAnonymous ? 'Nuevo pasajero solicitando viaje' : user.full_name,
    photoUrl: isAnonymous ? '' : verifiedPhoto || user.photo_url || vehicle?.driver_photo || '',
    city: isAnonymous ? '' : user.city,
    role: user.role,
    ratingAvg,
    totalReviews,
    totalCompletedRides,
    verified: user.account_status === 'APROBADO',
    plate: isDriver ? vehicle?.plate : undefined,
    motoBrand: isDriver ? vehicle?.moto_brand : undefined,
    motoModel: isDriver ? vehicle?.moto_model : undefined,
    motoColor: isDriver ? vehicle?.moto_color : undefined,
    breakdown,
    reviews: mappedReviews,
  };
}

async function enrichViajeForViewer(row: ViajeRow, viewerUid: string): Promise<ViajeRow> {
  const cached = viajeMeetupFallbackCache.get(row.ride_id);
  const dispatchMeta = rideDispatchRuntimeMap.get(row.ride_id);
  const rawPin = (row.pickup_pin || cached?.pickupPin || '').trim();
  const signalColor =
    (row.signal_color || cached?.signalColor || '').trim() || MEETUP_SIGNAL_COLORS[0].hex;
  const shouldHidePassengerIdentity =
    viewerUid === row.driver_uid &&
    viewerUid !== row.passenger_uid &&
    !row.driver_acknowledged &&
    row.status === 'active';

  const [
    verifiedDriverPhoto,
    verifiedPassengerPhoto,
    passengerMetrics,
    driverMetrics,
    ratingFlags,
  ] = await Promise.all([
    resolveUserVerifiedPhotoUrl(row.driver_uid, row.driver_photo),
    shouldHidePassengerIdentity
      ? Promise.resolve('')
      : resolveUserVerifiedPhotoUrl(row.passenger_uid, row.passenger_photo),
    getQuickTrustMetricsForUid(row.passenger_uid),
    getQuickTrustMetricsForUid(row.driver_uid),
    getRideRatingFlags(
      row.ride_id,
      row.passenger_uid,
      row.driver_uid,
      row.rating,
      row.calificado_por_pasajero,
      row.calificado_por_conductor
    ),
  ]);

  // Only expose the meetup PIN to the passenger; the driver must ask the passenger and submit it.
  const visiblePin = viewerUid === row.passenger_uid ? rawPin : '';
  const gpsLock = getRideGpsSnapshot(row.ride_id, row);
  const gpsTrace = mergeViajeGpsTrace(row);

  const inferredMode: RideOriginMode =
    row.ride_mode === 'map_dispatch' ||
    dispatchMeta?.rideMode === 'map_dispatch' ||
    (!row.driver_acknowledged && !row.ride_mode)
      ? 'map_dispatch'
      : 'street_taxi';

  const resolvedVehicleType = resolveVehicleType({
    vehicleType:
      row.vehicle_type || dispatchMeta?.vehicleType || vehiculoTypeFallbackMap.get(row.plate),
    motoBrand: row.moto_brand,
    motoModel: row.moto_model,
    motoColor: row.moto_color,
    plate: row.plate,
  });
  const rideScheme = getTariffForVehicle(
    officialTariffMemoryCache || DEFAULT_OFFICIAL_TARIFF,
    resolvedVehicleType
  );
  const surchargeStatus = getBogotaSurchargeStatus(row.hora_inicio || row.started_at);
  const resolvedNightSurcharge = dispatchMeta?.nightSurcharge ?? rideScheme.nightSurcharge;
  const resolvedNightSurchargeApplied =
    dispatchMeta?.nightSurchargeApplied ??
    (surchargeStatus.isSurchargeActive ? resolvedNightSurcharge : 0);

  const resolvedEstimatedFare = row.estimated_fare ?? dispatchMeta?.estimatedFare ?? 0;
  const gpsAccumulatedKm =
    typeof gpsLock?.accumulatedDistanceMeters === 'number' && gpsLock.accumulatedDistanceMeters > 0
      ? Number((gpsLock.accumulatedDistanceMeters / 1000).toFixed(2))
      : null;
  const rawRouteDist = row.route_distance_km ?? dispatchMeta?.routeDistanceKm ?? null;
  const resolvedRouteDist =
    inferredMode === 'map_dispatch'
      ? rawRouteDist
      : Math.max(rawRouteDist ?? 0, gpsAccumulatedKm ?? 0) > 0
      ? Math.max(rawRouteDist ?? 0, gpsAccumulatedKm ?? 0)
      : rawRouteDist;
  const resolvedRouteDur = row.route_duration_minutes ?? dispatchMeta?.routeDurationMinutes ?? null;
  let resolvedEstimatedFareMin =
    row.estimated_fare_min ?? dispatchMeta?.estimatedFareMin ?? null;
  let resolvedEstimatedFareMax =
    row.estimated_fare_max ?? dispatchMeta?.estimatedFareMax ?? null;
  if (
    inferredMode === 'map_dispatch' &&
    (resolvedEstimatedFareMin === null || resolvedEstimatedFareMax === null) &&
    typeof resolvedRouteDist === 'number' &&
    resolvedRouteDist > 0 &&
    typeof resolvedRouteDur === 'number' &&
    resolvedRouteDur > 0
  ) {
    const recomputedRange = calculateRouteFareRange({
      baseFare: Number(row.base_fare || rideScheme.baseFare),
      ratePerMinute: Number(row.rate_per_minute || rideScheme.ratePerMinute),
      ratePerKm: dispatchMeta?.ratePerKm ?? rideScheme.ratePerKm,
      distanceKm: resolvedRouteDist,
      durationMinutes: resolvedRouteDur,
      minimumFare: dispatchMeta?.minimumFare ?? rideScheme.minimumFare,
      nightSurcharge: resolvedNightSurcharge,
      isSurchargeActive: resolvedNightSurchargeApplied > 0,
      applyTrafficFactor: false,
    });
    resolvedEstimatedFareMin = recomputedRange.minFare;
    resolvedEstimatedFareMax = recomputedRange.maxFare;
  }

  return {
    ...row,
    vehicle_type: resolvedVehicleType,
    rate_per_km: dispatchMeta?.ratePerKm ?? rideScheme.ratePerKm,
    minimum_fare: dispatchMeta?.minimumFare ?? rideScheme.minimumFare,
    night_surcharge: resolvedNightSurcharge,
    night_surcharge_applied: resolvedNightSurchargeApplied,
    passenger_name: shouldHidePassengerIdentity
      ? 'Nuevo pasajero solicitando viaje'
      : row.passenger_name,
    passenger_phone: '',
    passenger_photo: shouldHidePassengerIdentity
      ? ''
      : verifiedPassengerPhoto || row.passenger_photo || '',
    passenger_city: shouldHidePassengerIdentity ? '' : row.passenger_city,
    pickup_note: shouldHidePassengerIdentity ? '' : row.pickup_note,
    driver_photo: verifiedDriverPhoto || row.driver_photo || '',
    pickup_pin: visiblePin,
    signal_color: signalColor,
    ride_mode: inferredMode,
    origin_label: row.origin_label || dispatchMeta?.originLabel || '',
    destination_label: row.destination_label || dispatchMeta?.destinationLabel || '',
    estimated_fare: resolvedEstimatedFare,
    estimated_fare_min: resolvedEstimatedFareMin,
    estimated_fare_max: resolvedEstimatedFareMax,
    pickup_lat: row.pickup_lat ?? dispatchMeta?.pickupLat ?? null,
    pickup_lng: row.pickup_lng ?? dispatchMeta?.pickupLng ?? null,
    destination_lat: row.destination_lat ?? dispatchMeta?.destinationLat ?? null,
    destination_lng: row.destination_lng ?? dispatchMeta?.destinationLng ?? null,
    route_distance_km: resolvedRouteDist,
    route_duration_minutes: resolvedRouteDur,
    driver_approach_moved: Boolean(row.driver_approach_moved || dispatchMeta?.driverApproachMoved),
    gps_lock: gpsLock,
    passenger_rating_avg: passengerMetrics.ratingAvg,
    passenger_total_rides: passengerMetrics.completedRides,
    driver_rating_avg: driverMetrics.ratingAvg,
    driver_total_rides: driverMetrics.completedRides,
    passenger_rated: ratingFlags.passengerRated,
    driver_rated: ratingFlags.driverRated,
    calificado_por_pasajero: ratingFlags.passengerRated,
    calificado_por_conductor: ratingFlags.driverRated,
    gps_inicio_lat: gpsTrace.gps_inicio_lat,
    gps_inicio_lng: gpsTrace.gps_inicio_lng,
    hora_inicio: gpsTrace.hora_inicio,
    gps_fin_lat: gpsTrace.gps_fin_lat,
    gps_fin_lng: gpsTrace.gps_fin_lng,
    hora_fin: gpsTrace.hora_fin,
    driver_note: stripOvertimeTagFromNote(row.driver_note),
    overtime_started_at_ms: resolvePersistedOvertimeStartMs(
      row.ride_id,
      row.driver_note,
      row.overtime_started_at_ms
    ),
  };
}

function isViajeFinishedStatus(row: Pick<ViajeRow, 'status' | 'estado'>): boolean {
  const s = String(row.status || '').trim().toUpperCase();
  const e = String(row.estado || '').trim().toUpperCase();
  return s === 'COMPLETED' || s === 'FINALIZADO' || e === 'FINALIZADO' || e === 'COMPLETED';
}

function isViajeCancelledStatus(row: Pick<ViajeRow, 'status' | 'estado'>): boolean {
  const s = String(row.status || '').trim().toUpperCase();
  const e = String(row.estado || '').trim().toUpperCase();
  return s === 'CANCELLED' || s === 'CANCELADO' || e === 'CANCELADO' || e === 'CANCELLED';
}

export async function getPendingUnratedRideForRole(
  uid: string,
  role: 'passenger' | 'driver'
): Promise<ViajeRow | null> {
  const sb = getSupabaseAdmin();
  const primaryField = role === 'passenger' ? 'passenger_uid' : 'driver_uid';
  const rowsById = new Map<string, ViajeRow>();

  const runLookup = async (cols: '*') =>
    Promise.all([
      sb
        .from('viajes')
        .select(cols)
        .eq(primaryField, uid)
        .order('updated_at', { ascending: false })
        .limit(30),
      role === 'driver'
        ? sb
            .from('viajes')
            .select(cols)
            .eq('conductor_uid', uid)
            .order('updated_at', { ascending: false })
            .limit(30)
        : Promise.resolve(null),
    ]);

  let [primaryRes, altRes] = await runLookup(getViajesSelectCols());
  if (primaryRes.error && isMissingColumnSelectError(primaryRes.error)) {
    viajesExtendedSelectSupported = false;
    [primaryRes, altRes] = await runLookup(getViajesSelectCols());
    if (primaryRes.error && isMissingColumnSelectError(primaryRes.error)) {
      viajesCoreColsSupported = false;
      [primaryRes, altRes] = await runLookup('*');
    }
  }

  if (!primaryRes.error && Array.isArray(primaryRes.data)) {
    for (const r of primaryRes.data as ViajeRow[]) {
      rowsById.set(r.ride_id, r);
    }
  }

  if (altRes && !altRes.error && Array.isArray(altRes.data)) {
    for (const r of altRes.data as ViajeRow[]) {
      rowsById.set(r.ride_id, r);
    }
  }

  const finishedRows = Array.from(rowsById.values()).filter(
    (row) => isViajeFinishedStatus(row) && !isViajeCancelledStatus(row)
  );
  if (finishedRows.length === 0) {
    return null;
  }

  const sorted = finishedRows.sort((a, b) =>
    (b.ended_at || b.updated_at || '').localeCompare(a.ended_at || a.updated_at || '')
  );

  for (const row of sorted) {
    const flags = await getRideRatingFlags(
      row.ride_id,
      row.passenger_uid,
      row.driver_uid || row.conductor_uid || uid,
      row.rating,
      row.calificado_por_pasajero,
      row.calificado_por_conductor
    );
    const hasRated = role === 'passenger' ? flags.passengerRated : flags.driverRated;
    if (!hasRated) {
      return enrichViajeForViewer(row, uid);
    }
  }
  return null;
}

export async function getActiveViajesForUser(uid: string) {
  const sb = getSupabaseAdmin();
  const runActiveQueries = (cols: '*') =>
    Promise.all([
      sb
        .from('viajes')
        .select(cols)
        .eq('passenger_uid', uid)
        .eq('status', 'active')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      sb
        .from('viajes')
        .select(cols)
        .eq('driver_uid', uid)
        .eq('status', 'active')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  let [passengerRes, driverRes] = await runActiveQueries(getViajesSelectCols());
  if (
    (passengerRes.error && isMissingColumnSelectError(passengerRes.error)) ||
    (driverRes.error && isMissingColumnSelectError(driverRes.error))
  ) {
    viajesExtendedSelectSupported = false;
    [passengerRes, driverRes] = await runActiveQueries(getViajesSelectCols());
    if (
      (passengerRes.error && isMissingColumnSelectError(passengerRes.error)) ||
      (driverRes.error && isMissingColumnSelectError(driverRes.error))
    ) {
      viajesCoreColsSupported = false;
      [passengerRes, driverRes] = await runActiveQueries('*');
    }
  }
  throwIfError(passengerRes.error, 'viajes.activePassenger');
  throwIfError(driverRes.error, 'viajes.activeDriver');

  const candidatePassenger = (passengerRes.data as ViajeRow | null) ?? null;
  const candidateDriver = (driverRes.data as ViajeRow | null) ?? null;
  const rawPassengerRide =
    candidatePassenger &&
    !isViajeFinishedStatus(candidatePassenger) &&
    !isViajeCancelledStatus(candidatePassenger)
      ? candidatePassenger
      : null;
  const rawDriverRide =
    candidateDriver &&
    !isViajeFinishedStatus(candidateDriver) &&
    !isViajeCancelledStatus(candidateDriver)
      ? candidateDriver
      : null;

  const [passengerActiveRide, driverActiveRide, pendingRatingPassengerRide, pendingRatingDriverRide] =
    await Promise.all([
      rawPassengerRide ? enrichViajeForViewer(rawPassengerRide, uid) : Promise.resolve(null),
      rawDriverRide ? enrichViajeForViewer(rawDriverRide, uid) : Promise.resolve(null),
      getPendingUnratedRideForRole(uid, 'passenger').catch(() => null),
      getPendingUnratedRideForRole(uid, 'driver').catch(() => null),
    ]);

  return {
    passengerActiveRide,
    driverActiveRide,
    pendingRatingPassengerRide,
    pendingRatingDriverRide,
  };
}

export async function getViajeByIdForParticipant(uid: string, rideId: string): Promise<ViajeRow | null> {
  const sb = getSupabaseAdmin();
  let { data, error } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq('ride_id', rideId)
    .maybeSingle();
  if (error && isMissingColumnSelectError(error)) {
    viajesExtendedSelectSupported = false;
    ({ data, error } = await sb
      .from('viajes')
      .select(getViajesSelectCols())
      .eq('ride_id', rideId)
      .maybeSingle());
    if (error && isMissingColumnSelectError(error)) {
      viajesCoreColsSupported = false;
      ({ data, error } = await sb
        .from('viajes')
        .select(VIAJES_SAFE_FALLBACK_COLS)
        .eq('ride_id', rideId)
        .maybeSingle());
    }
  }
  throwIfError(error, 'viajes.getById');
  const row = data as ViajeRow | null;
  if (!row) return null;
  if (row.passenger_uid !== uid && row.driver_uid !== uid && row.conductor_uid !== uid) {
    const err = new Error('No autorizado para ver este viaje.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  return enrichViajeForViewer(row, uid);
}

async function tryReassignOrCancelPendingMapRide(
  pendingRide: ViajeRow,
  excludingDriverUid: string
): Promise<{
  reassigned: boolean;
  reassignedToPlate: string | null;
  reassignedDriverName: string | null;
  updatedRide: ViajeRow;
}> {
  const sb = getSupabaseAdmin();
  const meta = rideDispatchRuntimeMap.get(pendingRide.ride_id) || {
    rideMode: 'map_dispatch' as RideOriginMode,
    destinationLabel: pendingRide.destination_label || '',
    estimatedFare: pendingRide.estimated_fare || 0,
    pickupLat: pendingRide.pickup_lat ?? null,
    pickupLng: pendingRide.pickup_lng ?? null,
    driverApproachMoved: false,
    approachOriginLatLng: null,
    excludedDriverUids: [],
  };

  if (!meta.excludedDriverUids.includes(excludingDriverUid)) {
    meta.excludedDriverUids.push(excludingDriverUid);
  }

  const requestedVehicleType = resolveVehicleType({
    vehicleType: pendingRide.vehicle_type || meta.vehicleType || vehiculoTypeFallbackMap.get(pendingRide.plate),
    motoBrand: pendingRide.moto_brand,
    motoModel: pendingRide.moto_model,
    motoColor: pendingRide.moto_color,
    plate: pendingRide.plate,
  });

  const candidates = await listAvailableVehiculos(20, meta.pickupLat, meta.pickupLng, requestedVehicleType);
  const replacement = candidates.find(
    (c) =>
      c.driver_uid !== pendingRide.passenger_uid &&
      !meta.excludedDriverUids.includes(c.driver_uid)
  );

  const nowIso = new Date().toISOString();

  if (replacement) {
    const nextDriverUser = await getUsuarioByUid(replacement.driver_uid);
    const nextDriverPhoto =
      nextDriverUser?.photo_url || replacement.driver_photo || '';

    const { data: updatedRow, error: updErr } = await sb
      .from('viajes')
      .update({
        plate: replacement.plate,
        driver_uid: replacement.driver_uid,
        driver_name: nextDriverUser?.full_name || replacement.driver_name,
        driver_photo: nextDriverPhoto,
        driver_badge_code: replacement.driver_badge_code,
        moto_brand: replacement.moto_brand,
        moto_model: replacement.moto_model,
        moto_color: replacement.moto_color,
        base_fare: replacement.base_fare,
        rate_per_minute: replacement.rate_per_minute,
        driver_note: 'Conductor reasignado automáticamente en tiempo real',
        updated_at: nowIso,
      })
      .eq('ride_id', pendingRide.ride_id)
      .eq('status', 'active')
      .select(getViajesSelectCols())
      .single();
    throwIfError(updErr, 'viajes.reassignDriver');

    meta.approachOriginLatLng =
      typeof replacement.current_lat === 'number' && typeof replacement.current_lng === 'number'
        ? { lat: replacement.current_lat, lng: replacement.current_lng }
        : null;
    meta.driverApproachMoved = false;
    rideDispatchRuntimeMap.set(pendingRide.ride_id, meta);

    await updateVehiculoServiceStatus(
      replacement.plate,
      replacement.driver_uid,
      false,
      'OCUPADO_EN_VIAJE'
    );

    return {
      reassigned: true,
      reassignedToPlate: replacement.plate,
      reassignedDriverName: nextDriverUser?.full_name || replacement.driver_name,
      updatedRide: updatedRow as ViajeRow,
    };
  }

  // No replacement driver online right now -> cancel waiting dispatch cleanly without penalty
  const { data: cancelledRow, error: cancelErr } = await sb
    .from('viajes')
    .update({
      status: 'cancelled' as RideStatus,
      duration_seconds: 0,
      total_fare: 0,
      platform_commission: 0,
      ended_by: 'driver' as EndedBy,
      driver_note:
        'Solicitud cancelada por abordaje presencial en calle (sin otro conductor disponible en mapa)',
      ended_at: nowIso,
      updated_at: nowIso,
    })
    .eq('ride_id', pendingRide.ride_id)
    .eq('status', 'active')
    .select(getViajesSelectCols())
    .single();
  throwIfError(cancelErr, 'viajes.cancelPendingMapReassign');

  clearRideGpsState(pendingRide.ride_id);
  rideDispatchRuntimeMap.delete(pendingRide.ride_id);

  return {
    reassigned: false,
    reassignedToPlate: null,
    reassignedDriverName: null,
    updatedRide: cancelledRow as ViajeRow,
  };
}

export async function startViajeByPlate(params: {
  passengerUid: string;
  plate: string;
  pickupNote: string;
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  const [passenger, plateDoc] = await Promise.all([
    getUsuarioByUid(params.passengerUid),
    getVehiculoByPlate(params.plate),
  ]);

  if (!passenger) {
    throw new Error('Completa tu perfil antes de iniciar un viaje.');
  }
  const passengerAllowed = isPassengerAllowed({
    passengerStatus: passenger.estado_pasajero,
    accountStatus: passenger.account_status,
    role: passenger.role,
  });
  if (
    passenger.bloqueado ||
    passenger.is_blocked ||
    (typeof passenger.rating_avg === 'number' && passenger.rating_avg <= 1.4) ||
    (typeof passenger.calificacion_promedio === 'number' && passenger.calificacion_promedio <= 1.4)
  ) {
    const err = new Error(
      'Cuenta suspendida por baja calificación (1 estrella o menos). Contacta al Administrador.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (!passengerAllowed) {
    const err = new Error(
      passenger.account_status === 'PENDIENTE_SIN_PERMISO'
        ? 'Tu cuenta está en revisión por un administrador o moderador. Pronto te habilitaremos el servicio.'
        : 'Tu perfil de Pasajero está bloqueado por el Administrador. Contacta a Soporte Moxi.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const [
    pendingRatingPassenger,
    pendingRatingDriver,
    driverUser,
    existingDriverRideRes,
    officialTariff,
  ] = await Promise.all([
    getPendingUnratedRideForRole(passenger.uid, 'passenger'),
    getPendingUnratedRideForRole(passenger.uid, 'driver'),
    plateDoc ? getUsuarioByUid(plateDoc.driver_uid) : Promise.resolve(null),
    plateDoc
      ? sb
          .from('viajes')
          .select(getViajesSelectCols())
          .eq('driver_uid', plateDoc.driver_uid)
          .eq('status', 'active')
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    getOfficialTariff(),
  ]);

  if (pendingRatingPassenger || pendingRatingDriver) {
    const err = new Error(
      'Tienes un viaje finalizado pendiente por calificar. Envía tu calificación con estrellas y comentario antes de pedir otro viaje.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const driverEffectiveStatus: AccountStatus =
    !plateDoc || !driverUser
      ? 'PENDIENTE_VERIFICACION'
      : driverUser.account_status === 'RECHAZADO' || plateDoc.verification_status === 'RECHAZADO'
      ? 'RECHAZADO'
      : driverUser.account_status;
  const driverSplitStatus = resolveDriverStatus({
    driverStatus: driverUser?.estado_conductor,
    accountStatus: driverEffectiveStatus,
    role: driverUser?.role || 'driver',
  });
  const provisionalUntil =
    driverUser?.permiso_provisional_hasta ?? plateDoc?.permiso_provisional_hasta ?? null;
  if (
    !plateDoc ||
    !driverUser ||
    !canDriverWorkWithSplitStatus(
      driverSplitStatus,
      provisionalUntil,
      undefined,
      driverUser.account_status,
      driverUser.estado_verificacion
    )
  ) {
    const err = new Error('Esta moto no está registrada o no está verificada en Moxi');
    (err as Error & { statusCode?: number }).statusCode = !plateDoc ? 404 : 403;
    throw err;
  }
  if (plateDoc.is_blocked) {
    const err = new Error(
      `La motocicleta ${params.plate} está bloqueada temporalmente por pago de comisión pendiente con la plataforma.`
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  let existingDriverRideData = existingDriverRideRes?.data ?? null;
  if (existingDriverRideRes?.error && isMissingColumnSelectError(existingDriverRideRes.error)) {
    viajesExtendedSelectSupported = false;
    const retryRes = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('driver_uid', plateDoc.driver_uid)
      .eq('status', 'active')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    existingDriverRideData = retryRes.data ?? null;
  }

  const existingDriverRide = (existingDriverRideData as ViajeRow | null) ?? null;
  if (existingDriverRide) {
    const dispatchMeta = rideDispatchRuntimeMap.get(existingDriverRide.ride_id);
    const isUnstartedMapRequest =
      !existingDriverRide.driver_acknowledged &&
      (existingDriverRide.ride_mode === 'map_dispatch' || dispatchMeta?.rideMode === 'map_dispatch') &&
      !dispatchMeta?.driverApproachMoved;

    if (isUnstartedMapRequest) {
      // Street-boarding priority rule: automatically reassign/release pending unmoved map request
      await tryReassignOrCancelPendingMapRide(existingDriverRide, plateDoc.driver_uid);
    } else {
      const err = new Error(
        `La motocicleta ${plateDoc.plate} ya se encuentra en estado OCUPADO_EN_VIAJE con otro pasajero.`
      );
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }
  }

  const randomPart = crypto.randomBytes(3).toString('hex');
  const rideId = `ride_${Date.now()}_${randomPart}`;
  const pickupPin = String(crypto.randomInt(1000, 10000));
  const signalColor =
    MEETUP_SIGNAL_COLORS[crypto.randomInt(0, MEETUP_SIGNAL_COLORS.length)].hex;
  const nowIso = new Date().toISOString();

  const rideVehicleType = resolveVehicleType({
    vehicleType: plateDoc.vehicle_type || vehiculoTypeFallbackMap.get(plateDoc.plate),
    motoBrand: plateDoc.moto_brand,
    motoModel: plateDoc.moto_model,
    motoColor: plateDoc.moto_color,
    plate: plateDoc.plate,
  });

  const rideScheme = getTariffForVehicle(officialTariff, rideVehicleType);
  const surchargeStatus = getBogotaSurchargeStatus(nowIso);
  const activeSurcharge = surchargeStatus.isSurchargeActive ? rideScheme.nightSurcharge : 0;

  viajeMeetupFallbackCache.set(rideId, { pickupPin, signalColor });
  rideDispatchRuntimeMap.set(rideId, {
    rideMode: 'street_taxi',
    vehicleType: rideVehicleType,
    destinationLabel: params.pickupNote.slice(0, 140),
    estimatedFare: 0,
    minimumFare: rideScheme.minimumFare,
    ratePerKm: rideScheme.ratePerKm,
    nightSurcharge: rideScheme.nightSurcharge,
    nightSurchargeApplied: activeSurcharge,
    pickupLat: null,
    pickupLng: null,
    driverApproachMoved: false,
    approachOriginLatLng: null,
    excludedDriverUids: [],
  });

  const baseInsertPayload = {
    ride_id: rideId,
    plate: plateDoc.plate,
    passenger_uid: passenger.uid,
    driver_uid: plateDoc.driver_uid,
    passenger_name: passenger.full_name,
    passenger_phone: passenger.phone,
    passenger_photo: passenger.photo_url || '',
    passenger_city: passenger.city,
    pickup_note: params.pickupNote.slice(0, 140),
    driver_name: driverUser.full_name || plateDoc.driver_name,
    driver_photo: driverUser.photo_url || plateDoc.driver_photo || '',
    driver_badge_code: plateDoc.driver_badge_code,
    moto_brand: plateDoc.moto_brand,
    moto_model: plateDoc.moto_model,
    moto_color: plateDoc.moto_color,
    base_fare: rideScheme.baseFare,
    rate_per_minute: rideScheme.ratePerMinute,
    status: 'active' as RideStatus,
    driver_acknowledged: false,
    driver_note: 'Abordaje presencial en calle (Pendiente de aceptación)',
    duration_seconds: 0,
    total_fare: roundToNearestHundred(rideScheme.baseFare + activeSurcharge),
    platform_commission: 0,
    ended_by: 'none' as EndedBy,
    started_at: nowIso,
    updated_at: nowIso,
  };

  let insertRes = await sb
    .from('viajes')
    .insert({
      ...baseInsertPayload,
      pickup_pin: pickupPin,
      signal_color: signalColor,
      ride_mode: 'street_taxi',
      vehicle_type: rideVehicleType,
      destination_label: params.pickupNote.slice(0, 140),
    })
    .select(getViajesSelectCols())
    .single();

  if (insertRes.error && isMissingViajeMeetupColumnError(insertRes.error)) {
    viajesExtendedSelectSupported = false;
    insertRes = await sb
      .from('viajes')
      .insert(baseInsertPayload)
      .select(VIAJES_CORE_COLS)
      .single();
  }

  throwIfError(insertRes.error, 'viajes.insert');

  // Immediately transition driver status in Supabase to OCUPADO_EN_VIAJE
  await Promise.all([
    updateVehiculoServiceStatus(
      plateDoc.plate,
      plateDoc.driver_uid,
      false,
      'OCUPADO_EN_VIAJE'
    ),
    updatePassengerPresenceInSupabase({
      uid: passenger.uid,
      buscandoMoto: false,
    }),
  ]);

  return enrichViajeForViewer(insertRes.data as ViajeRow, passenger.uid);
}

export async function requestMapRide(params: {
  passengerUid: string;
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
  preferredPlate?: string;
  vehicleType?: VehicleType;
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  const passenger = await getUsuarioByUid(params.passengerUid);
  if (!passenger) {
    throw new Error('Completa tu perfil antes de solicitar un viaje.');
  }
  const passengerAllowed = isPassengerAllowed({
    passengerStatus: passenger.estado_pasajero,
    accountStatus: passenger.account_status,
    role: passenger.role,
  });
  if (
    passenger.bloqueado ||
    passenger.is_blocked ||
    (typeof passenger.rating_avg === 'number' && passenger.rating_avg <= 1.4) ||
    (typeof passenger.calificacion_promedio === 'number' && passenger.calificacion_promedio <= 1.4)
  ) {
    const err = new Error(
      'Cuenta suspendida por baja calificación (1 estrella o menos). Contacta al Administrador.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (!passengerAllowed) {
    const err = new Error(
      passenger.account_status === 'PENDIENTE_SIN_PERMISO'
        ? 'Tu cuenta está en revisión por un administrador o moderador. Pronto te habilitaremos el servicio.'
        : 'Tu perfil de Pasajero está bloqueado por el Administrador. Contacta a Soporte Moxi.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const requestedVehicleType: VehicleType = params.vehicleType || 'moto';
  const vehicleMeta = VEHICLE_TYPE_META[requestedVehicleType];

  const [
    pendingRatingPassenger,
    pendingRatingDriver,
    existingPassRes,
    available,
    officialTariff,
  ] = await Promise.all([
    getPendingUnratedRideForRole(passenger.uid, 'passenger'),
    getPendingUnratedRideForRole(passenger.uid, 'driver'),
    sb
      .from('viajes')
      .select(getViajesSelectCols())
      .eq('passenger_uid', passenger.uid)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle(),
    listAvailableVehiculos(25, params.pickupLat, params.pickupLng, requestedVehicleType),
    getOfficialTariff(),
  ]);

  if (pendingRatingPassenger || pendingRatingDriver) {
    const err = new Error(
      'Tienes un viaje finalizado pendiente por calificar. Envía tu calificación con estrellas y comentario antes de pedir otro viaje.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  let existingPassRide = existingPassRes.data;
  if (existingPassRes.error && isMissingColumnSelectError(existingPassRes.error)) {
    viajesExtendedSelectSupported = false;
    const retryRes = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('passenger_uid', passenger.uid)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle();
    existingPassRide = retryRes.data;
  }

  if (existingPassRide) {
    return enrichViajeForViewer(existingPassRide as ViajeRow, passenger.uid);
  }

  const eligible = available.filter((v) => v.driver_uid !== passenger.uid);
  const pool = eligible.length > 0 ? eligible : available;

  if (pool.length === 0) {
    const err = new Error(
      `No hay ${vehicleMeta.pluralLabel.toLowerCase()} DISPONIBLE en este momento en el mapa. Intenta otra categoría o aborda un vehículo en la calle.`
    );
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const chosen =
    (params.preferredPlate && pool.find((v) => v.plate === params.preferredPlate)) || pool[0];
  const driverUser = await getUsuarioByUid(chosen.driver_uid);
  const chosenProvisionalUntil =
    driverUser?.permiso_provisional_hasta ?? chosen.permiso_provisional_hasta ?? null;
  const chosenDriverStatus: DriverAccountStatus = !driverUser
    ? 'PENDIENTE_DOCUMENTOS'
    : chosen.verification_status === 'RECHAZADO'
    ? 'BLOQUEADO_CONDUCTOR'
    : resolveDriverStatus({
        driverStatus: driverUser.estado_conductor,
        accountStatus: driverUser.account_status,
        role: driverUser.role,
      });
  if (
    !driverUser ||
    !canDriverWorkWithSplitStatus(
      chosenDriverStatus,
      chosenProvisionalUntil,
      undefined,
      driverUser.account_status,
      driverUser.estado_verificacion
    ) ||
    chosen.is_blocked
  ) {
    const err = new Error('El conductor seleccionado dejó de estar disponible. Intenta nuevamente.');
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }

  const randomPart = crypto.randomBytes(3).toString('hex');
  const rideId = `ride_${Date.now()}_${randomPart}`;
  const pickupPin = String(crypto.randomInt(1000, 10000));
  const signalColor =
    MEETUP_SIGNAL_COLORS[crypto.randomInt(0, MEETUP_SIGNAL_COLORS.length)].hex;
  const nowIso = new Date().toISOString();

  const cleanOrigin = (params.originLabel || '').trim().slice(0, 100);
  const cleanDestination = params.destinationLabel.trim().slice(0, 100);
  const routeSummary =
    typeof params.routeDistanceKm === 'number' &&
    params.routeDistanceKm > 0 &&
    typeof params.routeDurationMinutes === 'number' &&
    params.routeDurationMinutes > 0
      ? `${params.routeDistanceKm.toFixed(1)} km · ${params.routeDurationMinutes} min`
      : '';
  const combinedPickupNote = [
    cleanOrigin ? `Origen: ${cleanOrigin}` : '',
    cleanDestination ? `Destino: ${cleanDestination}` : '',
    routeSummary ? `Ruta: ${routeSummary}` : '',
    params.pickupNote.trim(),
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 140);

  const rideScheme = getTariffForVehicle(officialTariff, requestedVehicleType);
  const surchargeStatus = getBogotaSurchargeStatus(nowIso);
  const activeSurcharge = surchargeStatus.isSurchargeActive ? rideScheme.nightSurcharge : 0;
  const minFloorWithSurcharge = rideScheme.minimumFare + activeSurcharge;

  const hasExactRouteMetrics =
    typeof params.routeDistanceKm === 'number' &&
    Number.isFinite(params.routeDistanceKm) &&
    params.routeDistanceKm > 0 &&
    typeof params.routeDurationMinutes === 'number' &&
    Number.isFinite(params.routeDurationMinutes) &&
    params.routeDurationMinutes > 0;
  const routeFareRange = hasExactRouteMetrics
    ? calculateRouteFareRange({
        baseFare: rideScheme.baseFare,
        ratePerMinute: rideScheme.ratePerMinute,
        ratePerKm: rideScheme.ratePerKm,
        distanceKm: params.routeDistanceKm!,
        durationMinutes: params.routeDurationMinutes!,
        minimumFare: rideScheme.minimumFare,
        nightSurcharge: rideScheme.nightSurcharge,
        isSurchargeActive: surchargeStatus.isSurchargeActive,
        applyTrafficFactor: false,
      })
    : null;
  const resolvedEstimatedFare = routeFareRange
    ? routeFareRange.fare
    : roundToNearestHundred(
        Math.max(minFloorWithSurcharge, Math.round(params.estimatedFare || minFloorWithSurcharge))
      );
  const resolvedEstimatedFareMin = routeFareRange
    ? routeFareRange.minFare
    : resolvedEstimatedFare;
  const resolvedEstimatedFareMax = routeFareRange
    ? routeFareRange.maxFare
    : resolvedEstimatedFare;

  viajeMeetupFallbackCache.set(rideId, { pickupPin, signalColor });
  rideDispatchRuntimeMap.set(rideId, {
    rideMode: 'map_dispatch',
    vehicleType: requestedVehicleType,
    originLabel: cleanOrigin,
    destinationLabel: cleanDestination,
    estimatedFare: resolvedEstimatedFare,
    estimatedFareMin: resolvedEstimatedFareMin,
    estimatedFareMax: resolvedEstimatedFareMax,
    minimumFare: rideScheme.minimumFare,
    ratePerKm: rideScheme.ratePerKm,
    nightSurcharge: rideScheme.nightSurcharge,
    nightSurchargeApplied: activeSurcharge,
    pickupLat: params.pickupLat,
    pickupLng: params.pickupLng,
    destinationLat: params.destinationLat ?? null,
    destinationLng: params.destinationLng ?? null,
    routeDistanceKm: params.routeDistanceKm ?? null,
    routeDurationMinutes: params.routeDurationMinutes ?? null,
    driverApproachMoved: false,
    approachOriginLatLng:
      typeof chosen.current_lat === 'number' && typeof chosen.current_lng === 'number'
        ? { lat: chosen.current_lat, lng: chosen.current_lng }
        : null,
    excludedDriverUids: [],
  });

  const baseInsertPayload = {
    ride_id: rideId,
    plate: chosen.plate,
    passenger_uid: passenger.uid,
    driver_uid: chosen.driver_uid,
    passenger_name: passenger.full_name,
    passenger_phone: passenger.phone,
    passenger_photo: passenger.photo_url || '',
    passenger_city: passenger.city,
    pickup_note: combinedPickupNote,
    driver_name: driverUser.full_name || chosen.driver_name,
    driver_photo: driverUser.photo_url || chosen.driver_photo || '',
    driver_badge_code: chosen.driver_badge_code,
    moto_brand: chosen.moto_brand,
    moto_model: chosen.moto_model,
    moto_color: chosen.moto_color,
    base_fare: rideScheme.baseFare,
    rate_per_minute: rideScheme.ratePerMinute,
    status: 'active' as RideStatus,
    driver_acknowledged: false,
    driver_note: '',
    duration_seconds: 0,
    total_fare: roundToNearestHundred(rideScheme.baseFare + activeSurcharge),
    platform_commission: 0,
    ended_by: 'none' as EndedBy,
    started_at: nowIso,
    updated_at: nowIso,
  };

  let insertRes = await sb
    .from('viajes')
    .insert({
      ...baseInsertPayload,
      pickup_pin: pickupPin,
      signal_color: signalColor,
      ride_mode: 'map_dispatch',
      vehicle_type: requestedVehicleType,
      destination_label: cleanDestination,
      estimated_fare: resolvedEstimatedFare,
      pickup_lat: params.pickupLat,
      pickup_lng: params.pickupLng,
      driver_approach_moved: false,
    })
    .select(getViajesSelectCols())
    .single();

  if (insertRes.error && isMissingViajeMeetupColumnError(insertRes.error)) {
    viajesExtendedSelectSupported = false;
    insertRes = await sb
      .from('viajes')
      .insert(baseInsertPayload)
      .select(VIAJES_CORE_COLS)
      .single();
  }

  throwIfError(insertRes.error, 'viajes.requestMap');

  await Promise.all([
    updateVehiculoServiceStatus(chosen.plate, chosen.driver_uid, false, 'OCUPADO_EN_VIAJE'),
    updatePassengerPresenceInSupabase({
      uid: passenger.uid,
      buscandoMoto: false,
    }),
  ]);

  return enrichViajeForViewer(insertRes.data as ViajeRow, passenger.uid);
}

export async function releaseMapRideForStreetBoarding(params: {
  driverUid: string;
  rideId: string;
}): Promise<{
  reassigned: boolean;
  reassignedToPlate: string | null;
  message: string;
}> {
  const sb = getSupabaseAdmin();
  let { data: rawData, error: rawError } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq('ride_id', params.rideId)
    .maybeSingle();
  if (rawError && isMissingColumnSelectError(rawError)) {
    viajesExtendedSelectSupported = false;
    ({ data: rawData, error: rawError } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('ride_id', params.rideId)
      .maybeSingle());
  }
  throwIfError(rawError, 'viajes.releaseMap.lookup');

  const existing = rawData as ViajeRow | null;
  if (!existing) {
    const err = new Error('Solicitud de viaje no encontrada.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (existing.driver_uid !== params.driverUid) {
    const err = new Error('Solo el conductor asignado puede liberar esta solicitud.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.status !== 'active') {
    const err = new Error('Esta solicitud ya no está activa.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (existing.driver_acknowledged) {
    const err = new Error('No puedes cancelar la solicitud después de iniciar el viaje con el pasajero.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const meta = rideDispatchRuntimeMap.get(existing.ride_id);
  const alreadyMoved = Boolean(existing.driver_approach_moved || meta?.driverApproachMoved);
  if (alreadyMoved) {
    const err = new Error(
      'Ya iniciaste el desplazamiento GPS hacia el pasajero del mapa. Esta opción solo está disponible antes de moverte hacia el usuario.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const result = await tryReassignOrCancelPendingMapRide(existing, params.driverUid);

  // Put releasing driver cleanly in DESCONECTADO (zero penalty, ready for immediate street boarding)
  await updateVehiculoServiceStatus(
    existing.plate,
    params.driverUid,
    false,
    'DESCONECTADO'
  );

  return {
    reassigned: result.reassigned,
    reassignedToPlate: result.reassignedToPlate,
    message: result.reassigned
      ? `Solicitud liberada sin penalización y reasignada automáticamente al conductor ${result.reassignedToPlate}. Ya puedes atender tu abordaje presencial en la calle.`
      : 'Solicitud liberada sin penalización. No hubo otro conductor en línea en este segundo y la solicitud se cerró. Ya puedes iniciar tu abordaje presencial en la calle.',
  };
}

export async function acknowledgeViaje(
  driverUid: string,
  rideId: string,
  pin: string,
  driverNote: string,
  startCoords?: { lat?: number | null; lng?: number | null }
): Promise<ViajeRow> {
  const cleanPin = pin.trim();
  const sb = getSupabaseAdmin();
  const [rawLookupRes, pendingDriverRating] = await Promise.all([
    sb.from('viajes').select(getViajesSelectCols()).eq('ride_id', rideId).maybeSingle(),
    getPendingUnratedRideForRole(driverUid, 'driver'),
  ]);
  let rawData = rawLookupRes.data;
  let rawError = rawLookupRes.error;
  if (rawError && isMissingColumnSelectError(rawError)) {
    viajesExtendedSelectSupported = false;
    ({ data: rawData, error: rawError } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('ride_id', rideId)
      .maybeSingle());
  }
  throwIfError(rawError, 'viajes.acknowledge.lookup');

  const existing = rawData as ViajeRow | null;
  if (!existing) {
    const err = new Error('Viaje no encontrado.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (existing.driver_uid !== driverUid) {
    const err = new Error('Solo el conductor asignado puede confirmar el inicio.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.status !== 'active') {
    const err = new Error('Este viaje ya no está activo.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (existing.driver_acknowledged) {
    return enrichViajeForViewer(existing, driverUid);
  }
  if (pendingDriverRating && pendingDriverRating.ride_id !== rideId) {
    const err = new Error(
      'Tienes un viaje finalizado pendiente por calificar al pasajero. Envía tu calificación antes de aceptar otro viaje.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const dispatchMeta = rideDispatchRuntimeMap.get(rideId);
  const isStreetBoarding =
    existing.ride_mode === 'street_taxi' || dispatchMeta?.rideMode === 'street_taxi';

  // Street boarding allows direct 1-tap accept; map dispatch requires 4-digit PIN verification
  if (!isStreetBoarding || cleanPin.length > 0) {
    if (!/^\d{4}$/.test(cleanPin)) {
      const err = new Error('Ingresa el PIN de 4 dígitos que aparece en la pantalla del pasajero.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    const expectedPin = (
      existing.pickup_pin ||
      viajeMeetupFallbackCache.get(rideId)?.pickupPin ||
      ''
    ).trim();

    if (expectedPin) {
      const a = Buffer.from(cleanPin, 'utf8');
      const b = Buffer.from(expectedPin, 'utf8');
      const matches = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!matches) {
        const err = new Error(
          'PIN incorrecto. Verifica los 4 dígitos en la pantalla del pasajero para iniciar la carrera.'
        );
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const runtimeCoords = getLatestRideParticipantCoords(rideId, existing);
  let resolvedStartLat =
    typeof startCoords?.lat === 'number' && Number.isFinite(startCoords.lat)
      ? startCoords.lat
      : runtimeCoords.driverLat ?? runtimeCoords.passengerLat;
  let resolvedStartLng =
    typeof startCoords?.lng === 'number' && Number.isFinite(startCoords.lng)
      ? startCoords.lng
      : runtimeCoords.driverLng ?? runtimeCoords.passengerLng;

  if (resolvedStartLat === null || resolvedStartLng === null) {
    const veh = await getVehiculoByPlate(existing.plate);
    if (veh && typeof veh.current_lat === 'number' && typeof veh.current_lng === 'number') {
      resolvedStartLat = resolvedStartLat ?? veh.current_lat;
      resolvedStartLng = resolvedStartLng ?? veh.current_lng;
    }
  }

  const prevTrace = viajeStartEndGpsFallbackMap.get(rideId);
  viajeStartEndGpsFallbackMap.set(rideId, {
    gps_inicio_lat: resolvedStartLat,
    gps_inicio_lng: resolvedStartLng,
    hora_inicio: nowIso,
    gps_fin_lat: prevTrace?.gps_fin_lat ?? existing.gps_fin_lat ?? null,
    gps_fin_lng: prevTrace?.gps_fin_lng ?? existing.gps_fin_lng ?? null,
    hora_fin: prevTrace?.hora_fin ?? existing.hora_fin ?? null,
  });

  const resolvedNote =
    driverNote.trim() ||
    (isStreetBoarding ? 'Abordaje presencial en calle (En curso)' : '');

  const baseAckPayload = {
    driver_acknowledged: true,
    driver_note: resolvedNote.slice(0, 140),
    started_at: nowIso,
    updated_at: nowIso,
  };

  let ackRes = await sb
    .from('viajes')
    .update({
      ...baseAckPayload,
      gps_inicio_lat: resolvedStartLat,
      gps_inicio_lng: resolvedStartLng,
      hora_inicio: nowIso,
    })
    .eq('ride_id', rideId)
    .eq('driver_uid', driverUid)
    .select(getViajesSelectCols())
    .single();

  if (ackRes.error && isMissingViajeTraceGpsColError(ackRes.error)) {
    ackRes = await sb
      .from('viajes')
      .update(baseAckPayload)
      .eq('ride_id', rideId)
      .eq('driver_uid', driverUid)
      .select(VIAJES_CORE_COLS)
      .single();
  }

  throwIfError(ackRes.error, 'viajes.acknowledge');
  return enrichViajeForViewer(ackRes.data as ViajeRow, driverUid);
}

export async function activateViajeByPassengerPlateVerification(
  passengerUid: string,
  rideId: string,
  detectedPlate: string
): Promise<{
  matched: boolean;
  expectedPlate: string;
  detectedPlate: string;
  ride: ViajeRow;
}> {
  const sb = getSupabaseAdmin();
  let { data: rawData, error: rawError } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq('ride_id', rideId)
    .maybeSingle();
  if (rawError && isMissingColumnSelectError(rawError)) {
    viajesExtendedSelectSupported = false;
    ({ data: rawData, error: rawError } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('ride_id', rideId)
      .maybeSingle());
  }
  throwIfError(rawError, 'viajes.passengerPlateCheck.lookup');

  const existing = rawData as ViajeRow | null;
  if (!existing) {
    const err = new Error('Viaje no encontrado.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (existing.passenger_uid !== passengerUid) {
    const err = new Error('Solo el pasajero que solicitó este viaje puede validar la moto.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.status !== 'active') {
    const err = new Error('Este viaje ya no está activo.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  // Verify official assigned plate from vehiculos_documentos / viaje
  const officialVeh = await getVehiculoByPlate(existing.plate);
  const expectedPlate = (officialVeh?.plate || existing.plate || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const cleanDetected = detectedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (!expectedPlate || cleanDetected !== expectedPlate) {
    return {
      matched: false,
      expectedPlate,
      detectedPlate: cleanDetected,
      ride: await enrichViajeForViewer(existing, passengerUid),
    };
  }

  if (existing.driver_acknowledged) {
    return {
      matched: true,
      expectedPlate,
      detectedPlate: cleanDetected,
      ride: await enrichViajeForViewer(existing, passengerUid),
    };
  }

  const nowIso = new Date().toISOString();
  const runtimeCoords = getLatestRideParticipantCoords(rideId, existing);
  const resolvedStartLat =
    runtimeCoords.driverLat ?? runtimeCoords.passengerLat ?? officialVeh?.current_lat ?? null;
  const resolvedStartLng =
    runtimeCoords.driverLng ?? runtimeCoords.passengerLng ?? officialVeh?.current_lng ?? null;

  const prevTrace = viajeStartEndGpsFallbackMap.get(rideId);
  viajeStartEndGpsFallbackMap.set(rideId, {
    gps_inicio_lat: resolvedStartLat,
    gps_inicio_lng: resolvedStartLng,
    hora_inicio: nowIso,
    gps_fin_lat: prevTrace?.gps_fin_lat ?? existing.gps_fin_lat ?? null,
    gps_fin_lng: prevTrace?.gps_fin_lng ?? existing.gps_fin_lng ?? null,
    hora_fin: prevTrace?.hora_fin ?? existing.hora_fin ?? null,
  });

  const baseActivatePayload = {
    driver_acknowledged: true,
    driver_note: existing.driver_note || 'Placa validada por pasajero con cámara',
    started_at: nowIso,
    updated_at: nowIso,
  };

  let activateRes = await sb
    .from('viajes')
    .update({
      ...baseActivatePayload,
      gps_inicio_lat: resolvedStartLat,
      gps_inicio_lng: resolvedStartLng,
      hora_inicio: nowIso,
    })
    .eq('ride_id', rideId)
    .eq('passenger_uid', passengerUid)
    .select(getViajesSelectCols())
    .single();

  if (activateRes.error && isMissingViajeTraceGpsColError(activateRes.error)) {
    activateRes = await sb
      .from('viajes')
      .update(baseActivatePayload)
      .eq('ride_id', rideId)
      .eq('passenger_uid', passengerUid)
      .select(VIAJES_CORE_COLS)
      .single();
  }
  throwIfError(activateRes.error, 'viajes.passengerPlateCheck.activate');

  return {
    matched: true,
    expectedPlate,
    detectedPlate: cleanDetected,
    ride: await enrichViajeForViewer(activateRes.data as ViajeRow, passengerUid),
  };
}

export async function recordViajeGpsTelemetry(params: {
  actorUid: string;
  rideId: string;
  lat: number;
  lng: number;
  speedKmh: number | null;
  preferredRole?: 'passenger' | 'driver';
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  let { data: rawData, error: rawError } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq('ride_id', params.rideId)
    .maybeSingle();
  if (rawError && isMissingColumnSelectError(rawError)) {
    viajesExtendedSelectSupported = false;
    ({ data: rawData, error: rawError } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('ride_id', params.rideId)
      .maybeSingle());
  }
  throwIfError(rawError, 'viajes.gps.lookup');

  const existing = rawData as ViajeRow | null;
  if (!existing) {
    const err = new Error('Viaje no encontrado.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (existing.passenger_uid !== params.actorUid && existing.driver_uid !== params.actorUid) {
    const err = new Error('No autorizado para reportar ubicación en este viaje.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.status !== 'active') {
    return enrichViajeForViewer(existing, params.actorUid);
  }

  let resolvedRole: 'passenger' | 'driver';
  if (params.preferredRole === 'driver' && existing.driver_uid === params.actorUid) {
    resolvedRole = 'driver';
  } else if (params.preferredRole === 'passenger' && existing.passenger_uid === params.actorUid) {
    resolvedRole = 'passenger';
  } else {
    resolvedRole = existing.driver_uid === params.actorUid ? 'driver' : 'passenger';
  }

  if (resolvedRole === 'driver' && !existing.driver_acknowledged) {
    evaluateAndTrackDriverApproach(params.rideId, params.lat, params.lng, params.speedKmh);
  }

  const { dbColumns } = updateParticipantGps({
    rideId: params.rideId,
    role: resolvedRole,
    lat: params.lat,
    lng: params.lng,
    speedKmh: params.speedKmh,
    existingRow: existing,
  });

  const nowIso = new Date().toISOString();
  let updateRes = await sb
    .from('viajes')
    .update({
      ...dbColumns,
      updated_at: nowIso,
    })
    .eq('ride_id', params.rideId)
    .eq('status', 'active')
    .select(getViajesSelectCols())
    .maybeSingle();

  if (updateRes.error && isMissingViajeMeetupColumnError(updateRes.error)) {
    viajesExtendedSelectSupported = false;
    updateRes = await sb
      .from('viajes')
      .update({ updated_at: nowIso })
      .eq('ride_id', params.rideId)
      .eq('status', 'active')
      .select(VIAJES_CORE_COLS)
      .maybeSingle();
  }

  throwIfError(updateRes.error, 'viajes.gps.update');
  const rowToEnrich = (updateRes.data as ViajeRow | null) || existing;
  return enrichViajeForViewer(rowToEnrich, params.actorUid);
}

export async function activateViajeOvertime(params: {
  driverUid: string;
  rideId: string;
  startedAtMs?: number;
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  let { data: rawData, error: rawError } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq('ride_id', params.rideId)
    .maybeSingle();
  if (rawError && isMissingColumnSelectError(rawError)) {
    viajesExtendedSelectSupported = false;
    ({ data: rawData, error: rawError } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq('ride_id', params.rideId)
      .maybeSingle());
  }
  throwIfError(rawError, 'viajes.overtime.lookup');

  const existing = rawData as ViajeRow | null;
  if (!existing) {
    const err = new Error('Viaje no encontrado.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  if (existing.driver_uid !== params.driverUid) {
    const err = new Error('Solo el conductor asignado puede activar el tiempo extra.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.status !== 'active') {
    return enrichViajeForViewer(existing, params.driverUid);
  }

  const nowMs = Date.now();
  const rideStartMs = Date.parse(existing.started_at);
  const existingOtMs = resolvePersistedOvertimeStartMs(
    existing.ride_id,
    existing.driver_note,
    existing.overtime_started_at_ms
  );

  let resolvedOtMs = existingOtMs;
  if (resolvedOtMs === null) {
    const requested =
      typeof params.startedAtMs === 'number' && Number.isFinite(params.startedAtMs)
        ? Math.floor(params.startedAtMs)
        : nowMs;
    const minAllowed = Number.isFinite(rideStartMs) ? rideStartMs - 60_000 : nowMs - 86_400_000;
    const maxAllowed = nowMs + 10_000;
    resolvedOtMs = Math.min(maxAllowed, Math.max(minAllowed, requested));
  }

  viajeOvertimeFallbackMap.set(params.rideId, resolvedOtMs);

  const nextNote = buildNoteWithOvertimeTag(existing.driver_note, resolvedOtMs);
  const nowIso = new Date().toISOString();
  let updateRes = await sb
    .from('viajes')
    .update({
      driver_note: nextNote,
      updated_at: nowIso,
    })
    .eq('ride_id', params.rideId)
    .eq('driver_uid', params.driverUid)
    .eq('status', 'active')
    .select(getViajesSelectCols())
    .maybeSingle();

  if (updateRes.error && isMissingColumnSelectError(updateRes.error)) {
    viajesExtendedSelectSupported = false;
    updateRes = await sb
      .from('viajes')
      .update({
        driver_note: nextNote,
        updated_at: nowIso,
      })
      .eq('ride_id', params.rideId)
      .eq('driver_uid', params.driverUid)
      .eq('status', 'active')
      .select(VIAJES_CORE_COLS)
      .maybeSingle();
  }

  throwIfError(updateRes.error, 'viajes.overtime.update');
  const updatedRow = (updateRes.data as ViajeRow | null) || {
    ...existing,
    driver_note: nextNote,
    updated_at: nowIso,
  };
  return enrichViajeForViewer(updatedRow, params.driverUid);
}

export async function finishViaje(params: {
  actorUid: string;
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
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  const existing = await getViajeByIdForParticipant(params.actorUid, params.rideId);
  if (!existing) {
    throw new Error('Viaje no encontrado.');
  }
  if (existing.status !== 'active' || isViajeFinishedStatus(existing)) {
    return existing;
  }
  if (params.status === 'completed' && !existing.driver_acknowledged) {
    const err = new Error(
      'El conductor debe aceptar e iniciar el viaje primero antes de finalizar el trayecto.'
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const MIN_SERVICE_SECONDS = 300;
  const startMs = Date.parse(existing.started_at);
  const nowMs = Date.now();
  const requestedEndMs =
    params.endedAtIso && !Number.isNaN(Date.parse(params.endedAtIso))
      ? Date.parse(params.endedAtIso)
      : NaN;
  const resolvedEndMs =
    Number.isFinite(requestedEndMs) &&
    requestedEndMs <= nowMs + 60_000 &&
    (!Number.isFinite(startMs) || requestedEndMs >= startMs)
      ? Math.floor(requestedEndMs)
      : nowMs;
  const serverElapsedSec = Number.isFinite(startMs)
    ? Math.max(0, Math.floor((resolvedEndMs - startMs) / 1000))
    : 0;

  if (serverElapsedSec < MIN_SERVICE_SECONDS) {
    const remaining = MIN_SERVICE_SECONDS - serverElapsedSec;
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    const remText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const err = new Error(
      `Tiempo mínimo de servicio: 5:00 min. Podrás finalizar o cancelar en ${remText}.`
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  if (params.status === 'cancelled') {
    const gpsSnapshot = getRideGpsSnapshot(existing.ride_id, existing);
    if (gpsSnapshot.cancelBlockedByMovement) {
      const err = new Error(
        'Viaje en curso y en movimiento: la cancelación está bloqueada mientras el vehículo avanza.'
      );
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  const runtimeCoords = getLatestRideParticipantCoords(params.rideId, existing);
  const resolvedEndLat =
    typeof params.endLat === 'number' && Number.isFinite(params.endLat)
      ? params.endLat
      : runtimeCoords.driverLat ?? runtimeCoords.passengerLat;
  const resolvedEndLng =
    typeof params.endLng === 'number' && Number.isFinite(params.endLng)
      ? params.endLng
      : runtimeCoords.driverLng ?? runtimeCoords.passengerLng;

  const nowIso = new Date(resolvedEndMs).toISOString();
  const prevTrace = viajeStartEndGpsFallbackMap.get(params.rideId);
  viajeStartEndGpsFallbackMap.set(params.rideId, {
    gps_inicio_lat: prevTrace?.gps_inicio_lat ?? existing.gps_inicio_lat ?? null,
    gps_inicio_lng: prevTrace?.gps_inicio_lng ?? existing.gps_inicio_lng ?? null,
    hora_inicio: prevTrace?.hora_inicio ?? existing.hora_inicio ?? existing.started_at,
    gps_fin_lat: resolvedEndLat,
    gps_fin_lng: resolvedEndLng,
    hora_fin: nowIso,
  });

  const safeDuration = Math.max(
    MIN_SERVICE_SECONDS,
    Math.min(86400, Math.max(serverElapsedSec, Math.round(params.durationSeconds)))
  );
  const dispatchMeta = rideDispatchRuntimeMap.get(existing.ride_id);
  const needsCommissionCheck = params.status === 'completed';
  const [officialTariff, fetchedPlateDoc, specialCommRes] = await Promise.all([
    getOfficialTariff(),
    getVehiculoByPlate(existing.plate).catch(() => null),
    needsCommissionCheck
      ? sb
          .from('usuarios')
          .select('comision_especial_porcentaje, comision_especial_hasta')
          .eq('uid', existing.driver_uid)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  let explicitVehicleType =
    existing.vehicle_type ||
    dispatchMeta?.vehicleType ||
    vehiculoTypeFallbackMap.get(existing.plate) ||
    fetchedPlateDoc?.vehicle_type;
  if (!explicitVehicleType && Number(existing.base_fare || 0) >= officialTariff.carTaxiTariff.baseFare * 0.85) {
    explicitVehicleType = 'carro';
  }
  const rideVehicleType = resolveVehicleType({
    vehicleType: explicitVehicleType,
    motoBrand: existing.moto_brand,
    motoModel: existing.moto_model,
    motoColor: existing.moto_color,
    plate: existing.plate,
  });
  const rideScheme = getTariffForVehicle(officialTariff, rideVehicleType);
  const effectiveBaseFare = Number(existing.base_fare || rideScheme.baseFare);
  const effectiveRatePerMin = Number(existing.rate_per_minute || rideScheme.ratePerMinute);
  const effectiveMinFare = dispatchMeta?.minimumFare ?? rideScheme.minimumFare;
  const effectiveNightSurcharge = dispatchMeta?.nightSurcharge ?? rideScheme.nightSurcharge;
  const surchargeStatus = getBogotaSurchargeStatus(existing.hora_inicio || existing.started_at);
  const isSurchargeActive =
    (dispatchMeta?.nightSurchargeApplied ?? 0) > 0 || surchargeStatus.isSurchargeActive;

  const rawEstimatedFare = existing.estimated_fare ?? dispatchMeta?.estimatedFare ?? null;
  const hasRouteDistance =
    (typeof existing.route_distance_km === 'number' && existing.route_distance_km > 0) ||
    (typeof dispatchMeta?.routeDistanceKm === 'number' && dispatchMeta.routeDistanceKm > 0);
  const isMapDispatchRoute =
    (existing.ride_mode === 'map_dispatch' || dispatchMeta?.rideMode === 'map_dispatch') &&
    typeof rawEstimatedFare === 'number' &&
    Number.isFinite(rawEstimatedFare) &&
    rawEstimatedFare > 0 &&
    (hasRouteDistance || existing.ride_mode === 'map_dispatch');

  // Real GPS distance traveled (for street pickup / timed rides without fixed route)
  const serverAccumulatedKm = getAccumulatedRideDistanceKm(params.rideId);
  const startLatForDist = prevTrace?.gps_inicio_lat ?? existing.gps_inicio_lat ?? null;
  const startLngForDist = prevTrace?.gps_inicio_lng ?? existing.gps_inicio_lng ?? null;
  const straightLineKm =
    typeof startLatForDist === 'number' &&
    typeof startLngForDist === 'number' &&
    typeof resolvedEndLat === 'number' &&
    typeof resolvedEndLng === 'number'
      ? Number(
          (
            Math.max(
              0,
              haversineMeters(startLatForDist, startLngForDist, resolvedEndLat, resolvedEndLng)
            ) / 1000
          ).toFixed(2)
        )
      : 0;
  const maxPlausibleKm = Math.max(2, (Math.max(60, safeDuration) / 3600) * 110);
  const clientReportedKm =
    typeof params.distanceKm === 'number' && Number.isFinite(params.distanceKm) && params.distanceKm >= 0
      ? Math.min(maxPlausibleKm, params.distanceKm)
      : 0;
  const realDistanceKm = Number(
    Math.max(serverAccumulatedKm, clientReportedKm, straightLineKm).toFixed(2)
  );

  const minFareWithSurcharge = isMapDispatchRoute
    ? calculateTimedFare(effectiveBaseFare, effectiveRatePerMin, MIN_SERVICE_SECONDS, {
        minimumFare: effectiveMinFare,
        nightSurcharge: effectiveNightSurcharge,
        isSurchargeActive,
      })
    : calculateStreetPickupFare({
        distanceKm: 0,
        durationSeconds: MIN_SERVICE_SECONDS,
        nightSurcharge: effectiveNightSurcharge,
        isSurchargeActive,
      }).totalFare;
  const serverComputedFare = isMapDispatchRoute
    ? calculateTimedFare(effectiveBaseFare, effectiveRatePerMin, safeDuration, {
        minimumFare: effectiveMinFare,
        nightSurcharge: effectiveNightSurcharge,
        isSurchargeActive,
      })
    : calculateStreetPickupFare({
        distanceKm: realDistanceKm,
        durationSeconds: safeDuration,
        nightSurcharge: effectiveNightSurcharge,
        isSurchargeActive,
      }).totalFare;

  const overtimeRatePerMin = rideVehicleType === 'moto' ? 200 : 350;
  const persistedOtStartMs = resolvePersistedOvertimeStartMs(
    params.rideId,
    existing.driver_note,
    existing.overtime_started_at_ms
  );
  const validClientOtStartMs =
    typeof params.overtimeStartedAtMs === 'number' &&
    Number.isFinite(params.overtimeStartedAtMs) &&
    params.overtimeStartedAtMs <= resolvedEndMs + 10_000 &&
    (!Number.isFinite(startMs) || params.overtimeStartedAtMs >= startMs - 60_000)
      ? Math.floor(params.overtimeStartedAtMs)
      : null;
  const effectiveOtStartMs =
    persistedOtStartMs !== null && validClientOtStartMs !== null
      ? Math.min(persistedOtStartMs, validClientOtStartMs)
      : persistedOtStartMs ?? validClientOtStartMs;
  const serverOvertimeSecs =
    effectiveOtStartMs !== null ? Math.max(0, Math.floor((resolvedEndMs - effectiveOtStartMs) / 1000)) : 0;
  const serverOvertimeCharge =
    effectiveOtStartMs !== null
      ? roundToNearestHundred((serverOvertimeSecs / 60) * overtimeRatePerMin)
      : 0;
  const maxAllowedOvertime = Math.max(
    Math.ceil((safeDuration / 60) * overtimeRatePerMin) + 200,
    serverOvertimeCharge
  );
  const requestedFare = Number.isFinite(params.totalFare) ? Math.round(params.totalFare) : 0;
  const baseEstimatedFare = rawEstimatedFare ? Math.round(rawEstimatedFare) : 0;
  const expectedMapFareWithOvertime = baseEstimatedFare + serverOvertimeCharge;
  const expectedStreetFareWithOvertime = serverComputedFare + serverOvertimeCharge;
  const safeFare =
    params.status === 'cancelled'
      ? 0
      : isMapDispatchRoute
      ? roundToNearestHundred(
          Math.max(
            minFareWithSurcharge,
            Math.min(
              10_000_000,
              baseEstimatedFare + maxAllowedOvertime,
              Math.max(expectedMapFareWithOvertime, requestedFare)
            )
          )
        )
      : roundToNearestHundred(
          Math.max(
            minFareWithSurcharge,
            expectedStreetFareWithOvertime,
            Math.min(10_000_000, requestedFare)
          )
        );
  let commission = 0;
  if (params.status === 'completed') {
    const specialData = specialCommRes?.data as
      | { comision_especial_porcentaje?: number | null; comision_especial_hasta?: string | null }
      | null
      | undefined;
    if (
      specialData &&
      specialData.comision_especial_porcentaje !== null &&
      specialData.comision_especial_porcentaje !== undefined &&
      specialData.comision_especial_hasta
    ) {
      const untilMs = Date.parse(specialData.comision_especial_hasta);
      const pct = Number(specialData.comision_especial_porcentaje);
      if (Number.isFinite(untilMs) && untilMs > Date.now() && Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        commission = Math.max(0, Math.round(safeFare * (pct / 100)));
      } else {
        commission = Math.max(0, Math.round(safeFare * 0.1));
      }
    } else {
      commission = Math.max(0, Math.round(safeFare * 0.1));
    }
  }

  const baseFinishPayload: Record<string, unknown> = {
    status: params.status,
    duration_seconds: safeDuration,
    total_fare: safeFare,
    platform_commission: commission,
    ended_by: params.endedBy,
    ended_at: nowIso,
    updated_at: nowIso,
    gps_fin_lat: resolvedEndLat,
    gps_fin_lng: resolvedEndLng,
    hora_fin: nowIso,
  };
  if (params.status === 'completed') {
    baseFinishPayload.calificado_por_pasajero = false;
    baseFinishPayload.calificado_por_conductor = false;
  }

  // Atomic guard: only finish if still active
  let finishRes = await sb
    .from('viajes')
    .update(baseFinishPayload)
    .eq('ride_id', params.rideId)
    .eq('status', 'active')
    .select(getViajesSelectCols())
    .maybeSingle();

  for (let attempt = 0; attempt < 2 && finishRes.error; attempt += 1) {
    let nextPayload: Record<string, unknown> | null = null;
    if (isMissingViajeTraceGpsColError(finishRes.error)) {
      const {
        gps_fin_lat: _glat,
        gps_fin_lng: _glng,
        hora_fin: _hf,
        ...withoutTrace
      } = baseFinishPayload;
      nextPayload = withoutTrace;
    } else if (isMissingViajeCalificadoFlagError(finishRes.error)) {
      const { calificado_por_pasajero: _p, calificado_por_conductor: _d, ...withoutCalif } =
        baseFinishPayload;
      nextPayload = withoutCalif;
    } else if (isMissingColumnSelectError(finishRes.error)) {
      viajesExtendedSelectSupported = false;
      nextPayload = baseFinishPayload;
    }
    if (!nextPayload) break;
    if (attempt === 1) {
      delete nextPayload.gps_fin_lat;
      delete nextPayload.gps_fin_lng;
      delete nextPayload.hora_fin;
      delete nextPayload.calificado_por_pasajero;
      delete nextPayload.calificado_por_conductor;
    }
    finishRes = await sb
      .from('viajes')
      .update(nextPayload)
      .eq('ride_id', params.rideId)
      .eq('status', 'active')
      .select(VIAJES_CORE_COLS)
      .maybeSingle();
  }

  const finished = finishRes.data;
  const finishErr = finishRes.error;
  throwIfError(finishErr, 'viajes.finish');

  clearRideGpsState(params.rideId);
  rideDispatchRuntimeMap.delete(params.rideId);
  viajeOvertimeFallbackMap.delete(params.rideId);

  if (!finished) {
    const fresh = await getViajeByIdForParticipant(params.actorUid, params.rideId);
    return fresh!;
  }

  // Keep driver connected/DISPONIBLE after a ride unless blocked by debt cutoff
  vehiculoRuntimeMap.set(existing.driver_uid, {
    ...(vehiculoRuntimeMap.get(existing.driver_uid) || {}),
    serviceStatus: 'DISPONIBLE',
  });

  if (params.status === 'completed') {
    const plateDoc = fetchedPlateDoc;
    if (plateDoc) {
      const nextGross = plateDoc.unsettled_gross + safeFare;
      const nextCommission = plateDoc.unsettled_commission + commission;
      const shouldBlock = isGrossBlockedByCutoff(nextGross, officialTariff.wompiCutoffCop);
      const nextAvailable = !shouldBlock;
      const nextStatus = shouldBlock ? 'DESCONECTADO' : 'DISPONIBLE';
      vehiculoRuntimeMap.set(existing.driver_uid, {
        ...(vehiculoRuntimeMap.get(existing.driver_uid) || {}),
        serviceStatus: nextStatus,
      });
      let plateUpdRes = await sb
        .from('vehiculos_documentos')
        .update({
          total_rides: plateDoc.total_rides + 1,
          unsettled_gross: nextGross,
          unsettled_commission: nextCommission,
          is_blocked: shouldBlock,
          is_available: nextAvailable,
          driver_status: nextStatus,
          last_ride_id: params.rideId,
          updated_at: nowIso,
        })
        .eq('plate', existing.plate);

      if (plateUpdRes.error && isMissingVehiculoExtendedColError(plateUpdRes.error)) {
        plateUpdRes = await sb
          .from('vehiculos_documentos')
          .update({
            total_rides: plateDoc.total_rides + 1,
            unsettled_gross: nextGross,
            unsettled_commission: nextCommission,
            is_blocked: shouldBlock,
            is_available: nextAvailable,
            last_ride_id: params.rideId,
            updated_at: nowIso,
          })
          .eq('plate', existing.plate);
      }
      throwIfError(plateUpdRes.error, 'vehiculos.postRideUpdate');
    }

    // Secondary analytics/counters run asynchronously so HTTP response never stalls
    void Promise.allSettled([
      ...[existing.passenger_uid, existing.driver_uid]
        .filter((uid, idx, arr) => Boolean(uid) && arr.indexOf(uid) === idx)
        .map(async (uid) => {
          const completedTotal = await countCompletedRidesForUid(uid);
          const { error: userCountErr } = await sb
            .from('usuarios')
            .update({
              total_viajes_completados: completedTotal,
              updated_at: nowIso,
            })
            .eq('uid', uid);
          if (userCountErr && !isMissingUsuarioRatingColError(userCountErr)) {
            console.warn('[usuarios.postRideCount]', userCountErr.message);
          }
        }),
      incrementDriverRetoProgressOnCompletedRide(existing.driver_uid, existing.driver_name),
    ]).catch(() => undefined);
  } else {
    void updateVehiculoServiceStatus(
      existing.plate,
      existing.driver_uid,
      !Boolean(fetchedPlateDoc?.is_blocked),
      fetchedPlateDoc?.is_blocked ? 'DESCONECTADO' : 'DISPONIBLE'
    ).catch(() => undefined);
  }

  const finishedRow = finished as ViajeRow;
  if (!isMapDispatchRoute) {
    finishedRow.base_fare = STREET_PICKUP_TARIFF.baseFare;
    finishedRow.rate_per_minute = STREET_PICKUP_TARIFF.ratePerMinute;
    finishedRow.rate_per_km = STREET_PICKUP_TARIFF.ratePerKm;
    if (realDistanceKm > 0) {
      finishedRow.route_distance_km = realDistanceKm;
      if (viajesExtendedSelectSupported) {
        void sb
          .from('viajes')
          .update({ route_distance_km: realDistanceKm })
          .eq('ride_id', params.rideId)
          .then(() => undefined, () => undefined);
      }
    }
  }
  return enrichViajeForViewer(finishedRow, params.actorUid);
}

export async function submitViajeReview(params: {
  actorUid: string;
  rideId: string;
  rating: number;
  tags?: string[];
  comment: string;
  reviewerRole?: 'passenger' | 'driver';
}): Promise<ViajeRow> {
  const sb = getSupabaseAdmin();
  const existing = await getViajeByIdForParticipant(params.actorUid, params.rideId);
  if (!existing) {
    throw new Error('Viaje no encontrado.');
  }
  const isParticipantPassenger = existing.passenger_uid === params.actorUid;
  const isParticipantDriver =
    existing.driver_uid === params.actorUid || existing.conductor_uid === params.actorUid;
  if (!isParticipantPassenger && !isParticipantDriver) {
    const err = new Error('Solo los participantes del trayecto pueden calificar este viaje.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (isViajeCancelledStatus(existing)) {
    const err = new Error('Este viaje fue cancelado y no requiere calificación.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (!isViajeFinishedStatus(existing)) {
    // Ensure ride is finalized immediately in Supabase if rating arrived while still active
    const finishNowIso = new Date().toISOString();
    const { error: autoFinErr } = await sb
      .from('viajes')
      .update({
        status: 'completed',
        ended_by: isParticipantDriver ? 'driver' : 'passenger',
        ended_at: finishNowIso,
        updated_at: finishNowIso,
      })
      .eq('ride_id', params.rideId)
      .eq('status', 'active');
    if (autoFinErr) {
      console.warn('[viajes.autoFinishOnReview]', autoFinErr.message);
    }
    existing.status = 'completed';
    clearRideGpsState(params.rideId);
    rideDispatchRuntimeMap.delete(params.rideId);
    viajeOvertimeFallbackMap.delete(params.rideId);
  }

  // Strictly determine WHICH role is submitting so passenger & driver ratings are 100% independent
  let actingRole: 'passenger' | 'driver';
  if (params.reviewerRole === 'driver' && isParticipantDriver) {
    actingRole = 'driver';
  } else if (params.reviewerRole === 'passenger' && isParticipantPassenger) {
    actingRole = 'passenger';
  } else if (isParticipantPassenger && !isParticipantDriver) {
    actingRole = 'passenger';
  } else if (isParticipantDriver && !isParticipantPassenger) {
    actingRole = 'driver';
  } else {
    actingRole = existing.calificado_por_pasajero === true ? 'driver' : 'passenger';
  }
  const actingAsPassenger = actingRole === 'passenger';
  const actingAsDriver = actingRole === 'driver';

  const safeRating = Math.max(1, Math.min(5, Math.round(params.rating)));
  const cleanTags = Array.isArray(params.tags)
    ? params.tags
        .map((t) => (typeof t === 'string' ? t.trim().slice(0, 40) : ''))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const cleanComment = (params.comment || '').trim().slice(0, 240);
  if (cleanComment.length < 2) {
    const err = new Error('Debes escribir un comentario sobre el viaje además de las estrellas.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const nowIso = new Date().toISOString();

  const evaluadorRol: 'passenger' | 'driver' = actingRole;
  const evaluadoUid = actingAsPassenger ? existing.driver_uid : existing.passenger_uid;
  const evaluadorNombre = actingAsPassenger
    ? existing.passenger_name || 'Pasajero Moxi'
    : existing.driver_name || 'Conductor Moxi';

  const mergedCommentWithTags =
    cleanTags.length > 0 && cleanComment
      ? `${cleanTags.join(' · ')} — ${cleanComment}`.slice(0, 240)
      : cleanTags.length > 0
      ? cleanTags.join(' · ').slice(0, 240)
      : cleanComment;

  const [evaluadoUserBefore, existingCalCheck] = await Promise.all([
    getUsuarioByUid(evaluadoUid),
    sb
      .from('calificaciones')
      .select('viaje_id, evaluador_rol')
      .eq('viaje_id', params.rideId)
      .eq('evaluador_uid', params.actorUid),
  ]);

  const existingCalRows = Array.isArray(existingCalCheck.data)
    ? (existingCalCheck.data as Array<{ viaje_id?: string; evaluador_rol?: string }>)
    : [];
  const hadExistingReviewForRole =
    existingCalRows.some(
      (r) => String(r.evaluador_rol || '').toLowerCase() === evaluadorRol
    ) || calificacionesFallbackMap.has(`${params.rideId}::${params.actorUid}::${evaluadorRol}`);
  const hadOtherRoleReviewInTable = existingCalRows.some(
    (r) => String(r.evaluador_rol || '').toLowerCase() !== evaluadorRol
  );

  const calRow: CalificacionRow = {
    viaje_id: params.rideId,
    evaluador_uid: params.actorUid,
    evaluado_uid: evaluadoUid,
    evaluador_nombre: evaluadorNombre,
    evaluador_rol: evaluadorRol,
    estrellas: safeRating,
    etiquetas: cleanTags,
    comentario: cleanComment,
    fecha: nowIso,
  };

  calificacionesFallbackMap.set(`${params.rideId}::${params.actorUid}::${evaluadorRol}`, calRow);
  viajeRoleRatedFallbackMap.add(`${params.rideId}::${evaluadorRol}`);

  let calErr: { code?: string; message: string } | null = null;
  if (hadExistingReviewForRole) {
    calErr = (
      await sb
        .from('calificaciones')
        .update(calRow)
        .eq('viaje_id', params.rideId)
        .eq('evaluador_uid', params.actorUid)
        .eq('evaluador_rol', evaluadorRol)
    ).error;
  } else {
    calErr = (
      await sb
        .from('calificaciones')
        .upsert(calRow, { onConflict: 'viaje_id,evaluador_uid,evaluador_rol' })
    ).error;

    // Fallback if live DB still has legacy UNIQUE (viaje_id, evaluador_uid) without evaluador_rol
    const errMsgLower = `${calErr?.code || ''} ${calErr?.message || ''}`.toLowerCase();
    if (calErr && (calErr.code === '42P10' || errMsgLower.includes('no unique or exclusion constraint'))) {
      if (!hadOtherRoleReviewInTable) {
        calErr = (
          await sb
            .from('calificaciones')
            .upsert(calRow, { onConflict: 'viaje_id,evaluador_uid' })
        ).error;
      } else {
        // Legacy single-row constraint prevents storing 2 rows for same UID; keep existing role row intact
        // and rely on calificacionesFallbackMap + viajes.calificado_por_pasajero / calificado_por_conductor
        calErr = null;
      }
    }
  }

  // Fallback 1: minimal `calificaciones` table (only viaje_id, evaluador_uid, evaluado_uid, estrellas, comentario + optional fecha)
  if (calErr && isMissingCalificacionesColError(calErr)) {
    const errMsgLower = `${calErr.code || ''} ${calErr.message || ''}`.toLowerCase();
    const usesLegacyIdColumns =
      errMsgLower.includes('evaluador_uid') && errMsgLower.includes('does not exist');

    if (usesLegacyIdColumns) {
      calErr = (
        await sb
          .from('calificaciones')
          .upsert(
            {
              viaje_id: params.rideId,
              evaluador_id: params.actorUid,
              evaluado_id: evaluadoUid,
              evaluador_nombre: evaluadorNombre,
              evaluador_rol: evaluadorRol,
              estrellas: safeRating,
              etiquetas: cleanTags,
              comentario: cleanComment,
              fecha: nowIso,
            },
            { onConflict: 'viaje_id,evaluador_id' }
          )
      ).error;
    } else if (!hadOtherRoleReviewInTable) {
      const existingMinimal = await sb
        .from('calificaciones')
        .select('viaje_id')
        .eq('viaje_id', params.rideId)
        .eq('evaluador_uid', params.actorUid)
        .maybeSingle();

      if (!existingMinimal.error && existingMinimal.data) {
        calErr = (
          await sb
            .from('calificaciones')
            .update({
              estrellas: safeRating,
              comentario: mergedCommentWithTags,
              fecha: nowIso,
            })
            .eq('viaje_id', params.rideId)
            .eq('evaluador_uid', params.actorUid)
        ).error;
        if (calErr && isMissingCalificacionesColError(calErr)) {
          calErr = (
            await sb
              .from('calificaciones')
              .update({
                estrellas: safeRating,
                comentario: mergedCommentWithTags,
              })
              .eq('viaje_id', params.rideId)
              .eq('evaluador_uid', params.actorUid)
          ).error;
        }
      } else {
        calErr = (
          await sb.from('calificaciones').insert({
            viaje_id: params.rideId,
            evaluador_uid: params.actorUid,
            evaluado_uid: evaluadoUid,
            estrellas: safeRating,
            comentario: mergedCommentWithTags,
            fecha: nowIso,
          })
        ).error;
        if (calErr && isMissingCalificacionesColError(calErr)) {
          calErr = (
            await sb.from('calificaciones').insert({
              viaje_id: params.rideId,
              evaluador_uid: params.actorUid,
              evaluado_uid: evaluadoUid,
              estrellas: safeRating,
              comentario: mergedCommentWithTags,
            })
          ).error;
        }
      }
    } else {
      calErr = null;
    }
  }

  // Allow single-user testing where evaluador_uid === evaluado_uid even if DB has a self-rating CHECK constraint
  const isSelfRatingCheckRejection =
    Boolean(calErr) &&
    params.actorUid === evaluadoUid &&
    (`${calErr?.code || ''}` === '23514' ||
      `${calErr?.message || ''}`.toLowerCase().includes('check constraint'));

  if (calErr && !isMissingCalificacionesTableError(calErr) && !isSelfRatingCheckRejection) {
    throwIfError(calErr, 'calificaciones.upsert');
  }

  // Mirror ONLY the submitting role's rating flag onto `viajes` and keep status completed/FINALIZADO
  if (actingAsPassenger) {
    let updErr = (
      await sb
        .from('viajes')
        .update({
          status: 'completed',
          rating: safeRating,
          review_comment: mergedCommentWithTags,
          reviewed_at: nowIso,
          calificado_por_pasajero: true,
          updated_at: nowIso,
        })
        .eq('ride_id', params.rideId)
    ).error;
    if (updErr && isMissingViajeCalificadoFlagError(updErr)) {
      updErr = (
        await sb
          .from('viajes')
          .update({
            status: 'completed',
            rating: safeRating,
            review_comment: mergedCommentWithTags,
            reviewed_at: nowIso,
            updated_at: nowIso,
          })
          .eq('ride_id', params.rideId)
      ).error;
    }
    if (updErr) {
      console.warn('[viajes.review]', updErr.message);
    }
  }
  if (actingAsDriver) {
    const { error: drvFlagErr } = await sb
      .from('viajes')
      .update({
        status: 'completed',
        calificado_por_conductor: true,
        updated_at: nowIso,
      })
      .eq('ride_id', params.rideId);
    if (drvFlagErr && !isMissingViajeCalificadoFlagError(drvFlagErr)) {
      console.warn('[viajes.driverReviewFlag]', drvFlagErr.message);
    }
  }

  // Recalculate `calificacion_promedio` and increment `total_calificaciones` (+1 on new rating) in `usuarios`
  const allReviewsForEvaluado = await listCalificacionesForEvaluado(evaluadoUid);
  const isEvaluadoUnblockReset =
    Boolean(evaluadoUserBefore?.reviewed_at) &&
    String(evaluadoUserBefore?.rejection_reason || '').startsWith('Desbloqueado y reiniciado a 2.0');
  const unblockResetMs =
    isEvaluadoUnblockReset && evaluadoUserBefore?.reviewed_at
      ? Date.parse(evaluadoUserBefore.reviewed_at)
      : 0;
  const effectiveReviewsForAvg =
    isEvaluadoUnblockReset && Number.isFinite(unblockResetMs) && unblockResetMs > 0
      ? allReviewsForEvaluado.filter((r) => {
          const ts = Date.parse(r.fecha || r.created_at || '');
          return Number.isFinite(ts) && ts > unblockResetMs;
        })
      : allReviewsForEvaluado;

  if (effectiveReviewsForAvg.length > 0) {
    const sum = effectiveReviewsForAvg.reduce((acc, r) => acc + Number(r.estrellas || 0), 0);
    const avg = Number((sum / effectiveReviewsForAvg.length).toFixed(2));
    const prevTotal = Number(evaluadoUserBefore?.total_calificaciones ?? 0);
    const nextTotal = hadExistingReviewForRole
      ? Math.max(prevTotal, allReviewsForEvaluado.length)
      : Math.max(prevTotal + 1, allReviewsForEvaluado.length);

    const shouldBlock = avg <= 1.4;
    const blockReason = 'Cuenta suspendida automáticamente por baja calificación (promedio 1 estrella).';

    const updateCandidates: Array<Record<string, unknown>> = [
      {
        calificacion_promedio: avg,
        total_calificaciones: nextTotal,
        rating_avg: avg,
        updated_at: nowIso,
        ...(shouldBlock
          ? {
              bloqueado: true,
              is_blocked: true,
              account_status: 'RECHAZADO',
              estado_pasajero: 'BLOQUEADO',
              estado_conductor: 'BLOQUEADO_CONDUCTOR',
              rejection_reason: blockReason,
            }
          : {}),
      },
      {
        rating_avg: avg,
        updated_at: nowIso,
        ...(shouldBlock
          ? {
              bloqueado: true,
              account_status: 'RECHAZADO',
              estado_pasajero: 'BLOQUEADO',
              estado_conductor: 'BLOQUEADO_CONDUCTOR',
              rejection_reason: blockReason,
            }
          : {}),
      },
      {
        rating_avg: avg,
        updated_at: nowIso,
        ...(shouldBlock
          ? {
              is_blocked: true,
              account_status: 'RECHAZADO',
              rejection_reason: blockReason,
            }
          : {}),
      },
      {
        rating_avg: avg,
        updated_at: nowIso,
        ...(shouldBlock
          ? {
              account_status: 'RECHAZADO',
              rejection_reason: blockReason,
            }
          : {}),
      },
    ];

    for (const candidate of updateCandidates) {
      const { error: uErr } = await sb
        .from('usuarios')
        .update(candidate)
        .eq('uid', evaluadoUid);
      if (!uErr) break;
      if (!isMissingColumnSelectError(uErr) && !isMissingUsuarioRatingColError(uErr)) {
        console.warn('[usuarios.ratingUpdate]', uErr.message);
        break;
      }
    }

    if (shouldBlock) {
      await sb
        .from('vehiculos_documentos')
        .update({
          is_blocked: true,
          is_available: false,
          verification_status: 'RECHAZADO',
          rating_avg: avg,
          updated_at: nowIso,
        })
        .eq('driver_uid', evaluadoUid);

      try {
        await createNotification({
          destinatarioUid: evaluadoUid,
          remitenteUid: 'system',
          remitenteRol: 'SISTEMA',
          titulo: 'Cuenta suspendida por baja calificación',
          mensaje:
            'Tu promedio de calificación bajó a 1 estrella (<= 1.4). Tu cuenta fue suspendida indefinidamente de forma automática hasta que el Administrador la desbloquee.',
        });
      } catch {
        // Ignore non-critical notification write failure
      }
    } else if (evaluadoUid === existing.driver_uid) {
      const { error: vehRatingErr } = await sb
        .from('vehiculos_documentos')
        .update({ rating_avg: avg, updated_at: nowIso })
        .eq('driver_uid', evaluadoUid);
      if (vehRatingErr) {
        console.warn('[vehiculos.ratingUpdate]', vehRatingErr.message);
      }
    }
  }

  const fresh = await getViajeByIdForParticipant(params.actorUid, params.rideId);
  return fresh || existing;
}

export async function listViajeHistory(
  uid: string,
  roleField: 'passenger_uid' | 'driver_uid',
  maxRows = 25
): Promise<ViajeRow[]> {
  const sb = getSupabaseAdmin();
  const limitVal = Math.max(1, Math.min(100, maxRows));
  let { data, error } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .eq(roleField, uid)
    .order('started_at', { ascending: false })
    .limit(limitVal);
  if (error && isMissingColumnSelectError(error)) {
    viajesExtendedSelectSupported = false;
    ({ data, error } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .eq(roleField, uid)
      .order('started_at', { ascending: false })
      .limit(limitVal));
  }
  throwIfError(error, 'viajes.history');
  return ((data as ViajeRow[]) || []).map((row) => {
    const gpsTrace = mergeViajeGpsTrace(row);
    const hidePassenger =
      roleField === 'driver_uid' &&
      uid === row.driver_uid &&
      uid !== row.passenger_uid &&
      !row.driver_acknowledged &&
      row.status === 'active';
    return {
      ...row,
      passenger_name: hidePassenger ? 'Nuevo pasajero solicitando viaje' : row.passenger_name,
      passenger_phone: '',
      passenger_photo: hidePassenger ? '' : row.passenger_photo,
      passenger_city: hidePassenger ? '' : row.passenger_city,
      gps_inicio_lat: gpsTrace.gps_inicio_lat,
      gps_inicio_lng: gpsTrace.gps_inicio_lng,
      hora_inicio: gpsTrace.hora_inicio,
      gps_fin_lat: gpsTrace.gps_fin_lat,
      gps_fin_lng: gpsTrace.gps_fin_lng,
      hora_fin: gpsTrace.hora_fin,
    };
  });
}

export async function listAdminViajeHistory(maxRows = 50): Promise<ViajeRow[]> {
  const sb = getSupabaseAdmin();
  const limitVal = Math.max(1, Math.min(150, maxRows));
  let { data, error } = await sb
    .from('viajes')
    .select(getViajesSelectCols())
    .order('started_at', { ascending: false })
    .limit(limitVal);
  if (error && isMissingColumnSelectError(error)) {
    viajesExtendedSelectSupported = false;
    ({ data, error } = await sb
      .from('viajes')
      .select(VIAJES_CORE_COLS)
      .order('started_at', { ascending: false })
      .limit(limitVal));
  }
  throwIfError(error, 'admin.viajes.history');
  return ((data as ViajeRow[]) || []).map((row) => {
    const gpsTrace = mergeViajeGpsTrace(row);
    return {
      ...row,
      gps_inicio_lat: gpsTrace.gps_inicio_lat,
      gps_inicio_lng: gpsTrace.gps_inicio_lng,
      hora_inicio: gpsTrace.hora_inicio,
      gps_fin_lat: gpsTrace.gps_fin_lat,
      gps_fin_lng: gpsTrace.gps_fin_lng,
      hora_fin: gpsTrace.hora_fin,
    };
  });
}

// ============================================================================
// Wompi Payments & Wallet Ledger (pagos_wompi + vehiculos_documentos)
// ============================================================================
export async function insertPendingWompiTx(params: {
  referenciaUnica: string;
  usuarioId: string;
  placa: string;
  tipoPago: 'prepayment' | 'settlement';
  montoEnCentavos: number;
  celularNequi: string;
}): Promise<PagoWompiRow> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from('pagos_wompi')
    .insert({
      referencia_unica: params.referenciaUnica,
      wompi_transaction_id: '',
      usuario_id: params.usuarioId,
      placa: params.placa,
      tipo_pago: params.tipoPago,
      monto_en_centavos: params.montoEnCentavos,
      gross_settled: 0,
      commission_paid: Math.round(params.montoEnCentavos / 100),
      credit_applied: 0,
      celular_nequi: params.celularNequi,
      estado: 'PENDING',
      webhook_verificado: false,
      aplicado_en_plataforma: false,
      fecha_creacion: nowIso,
      fecha_actualizacion: nowIso,
      fecha_aprobacion: null,
    })
    .select(PAGOS_WOMPI_COLS)
    .single();
  throwIfError(error, 'pagos_wompi.insertPending');
  return data as PagoWompiRow;
}

export async function updateCreatedWompiTx(
  referenciaUnica: string,
  wompiTransactionId: string,
  estado: TransactionStatus
): Promise<PagoWompiRow | null> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .update({
      wompi_transaction_id: wompiTransactionId,
      estado,
      fecha_actualizacion: new Date().toISOString(),
    })
    .eq('referencia_unica', referenciaUnica)
    .select(PAGOS_WOMPI_COLS)
    .maybeSingle();
  throwIfError(error, 'pagos_wompi.updateCreated');
  return (data as PagoWompiRow | null) ?? null;
}

export async function findPagoByRef(referenciaUnica: string): Promise<PagoWompiRow | null> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .select(PAGOS_WOMPI_COLS)
    .eq('referencia_unica', referenciaUnica)
    .maybeSingle();
  throwIfError(error, 'pagos_wompi.findByRef');
  return (data as PagoWompiRow | null) ?? null;
}

export async function findPagoByRefOrWompiId(
  referenciaUnica: string,
  wompiTxId: string
): Promise<PagoWompiRow | null> {
  const sb = getSupabaseAdmin();
  if (referenciaUnica) {
    const byRef = await findPagoByRef(referenciaUnica);
    if (byRef) return byRef;
  }
  if (wompiTxId) {
    const { data, error } = await sb
      .from('pagos_wompi')
      .select(PAGOS_WOMPI_COLS)
      .eq('wompi_transaction_id', wompiTxId)
      .maybeSingle();
    throwIfError(error, 'pagos_wompi.findByWompiId');
    return (data as PagoWompiRow | null) ?? null;
  }
  return null;
}

export async function isWompiTxIdAlreadyUsed(wompiTxId: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .select('id')
    .eq('wompi_transaction_id', wompiTxId)
    .limit(1)
    .maybeSingle();
  throwIfError(error, 'pagos_wompi.checkDuplicate');
  return Boolean(data);
}

export async function updateDirectWompiStatus(params: {
  referenciaUnica: string;
  estado: TransactionStatus;
  wompiTransactionId: string;
  fechaAprobacion: string | null;
}): Promise<PagoWompiRow | null> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .update({
      estado: params.estado,
      wompi_transaction_id: params.wompiTransactionId,
      fecha_aprobacion: params.fechaAprobacion,
      fecha_actualizacion: new Date().toISOString(),
    })
    .eq('referencia_unica', params.referenciaUnica)
    .eq('estado', 'PENDING')
    .select(PAGOS_WOMPI_COLS)
    .maybeSingle();
  throwIfError(error, 'pagos_wompi.updateDirectStatus');
  if (data) return data as PagoWompiRow;
  return findPagoByRef(params.referenciaUnica);
}

export async function updateWebhookWompiStatus(params: {
  referenciaUnica: string;
  estado: TransactionStatus;
  wompiTransactionId: string;
  fechaAprobacion: string | null;
}): Promise<PagoWompiRow | null> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .update({
      estado: params.estado,
      wompi_transaction_id: params.wompiTransactionId,
      fecha_aprobacion: params.fechaAprobacion,
      webhook_verificado: true,
      fecha_actualizacion: new Date().toISOString(),
    })
    .eq('referencia_unica', params.referenciaUnica)
    .select(PAGOS_WOMPI_COLS)
    .maybeSingle();
  throwIfError(error, 'pagos_wompi.updateWebhook');
  return (data as PagoWompiRow | null) ?? null;
}

export async function insertVerifiedManualLinkPago(params: {
  referenciaUnica: string;
  usuarioId: string;
  placa: string;
  tipoPago: 'prepayment' | 'settlement';
  montoEnCentavos: number;
  wompiTransactionId: string;
  fechaAprobacion: string;
}): Promise<PagoWompiRow> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from('pagos_wompi')
    .insert({
      referencia_unica: params.referenciaUnica,
      wompi_transaction_id: params.wompiTransactionId,
      usuario_id: params.usuarioId,
      placa: params.placa,
      tipo_pago: params.tipoPago,
      monto_en_centavos: params.montoEnCentavos,
      gross_settled: 0,
      commission_paid: Math.round(params.montoEnCentavos / 100),
      credit_applied: 0,
      celular_nequi: 'WOMPI-LINK',
      estado: 'APPROVED',
      webhook_verificado: false,
      aplicado_en_plataforma: false,
      fecha_creacion: nowIso,
      fecha_actualizacion: nowIso,
      fecha_aprobacion: params.fechaAprobacion,
    })
    .select(PAGOS_WOMPI_COLS)
    .single();
  throwIfError(error, 'pagos_wompi.insertVerifiedManual');
  return data as PagoWompiRow;
}

export async function applyApprovedPagoToWallet(
  referenciaUnica: string,
  usuarioId: string
): Promise<PagoWompiRow> {
  const sb = getSupabaseAdmin();
  const existing = await findPagoByRef(referenciaUnica);
  if (!existing) {
    throw new Error('Transacción no encontrada.');
  }
  if (existing.usuario_id !== usuarioId) {
    const err = new Error('No autorizado.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (existing.estado !== 'APPROVED' || !existing.wompi_transaction_id) {
    const err = new Error('La transacción aún no ha sido confirmada como APPROVED por Wompi.');
    (err as Error & { statusCode?: number }).statusCode = 409;
    throw err;
  }
  if (existing.aplicado_en_plataforma) {
    return existing;
  }

  const nowIso = new Date().toISOString();
  const [claimRes, plateDoc] = await Promise.all([
    sb
      .from('pagos_wompi')
      .update({
        aplicado_en_plataforma: true,
        fecha_actualizacion: nowIso,
      })
      .eq('referencia_unica', referenciaUnica)
      .eq('usuario_id', usuarioId)
      .eq('estado', 'APPROVED')
      .eq('aplicado_en_plataforma', false)
      .select(PAGOS_WOMPI_COLS)
      .maybeSingle(),
    getVehiculoByPlate(existing.placa),
  ]);
  const { data: claimed, error: claimErr } = claimRes;
  throwIfError(claimErr, 'pagos_wompi.claimApplied');

  if (!claimed) {
    const fresh = await findPagoByRef(referenciaUnica);
    return fresh!;
  }

  const paidCop = Math.max(0, Math.round(existing.monto_en_centavos / 100));
  if (plateDoc && plateDoc.driver_uid === usuarioId) {
    if (existing.tipo_pago === 'prepayment') {
      const [, updatedPagoRes] = await Promise.all([
        sb
          .from('vehiculos_documentos')
          .update({
            prepaid_credit: plateDoc.prepaid_credit + paidCop,
            total_paid_commission: plateDoc.total_paid_commission + paidCop,
            last_payment_id: existing.wompi_transaction_id,
            updated_at: nowIso,
          })
          .eq('plate', plateDoc.plate),
        sb
          .from('pagos_wompi')
          .update({
            gross_settled: 0,
            commission_paid: paidCop,
            credit_applied: 0,
          })
          .eq('referencia_unica', referenciaUnica)
          .select(PAGOS_WOMPI_COLS)
          .maybeSingle(),
      ]);
      if (updatedPagoRes.data) return updatedPagoRes.data as PagoWompiRow;
    } else {
      const grossToSettle = plateDoc.unsettled_gross;
      const rawCommission = plateDoc.unsettled_commission || Math.round(grossToSettle * 0.1);
      const creditApplied = Math.min(plateDoc.prepaid_credit, rawCommission);
      const remainingCredit = Math.max(0, plateDoc.prepaid_credit - creditApplied);

      const [, updatedPagoRes] = await Promise.all([
        sb
          .from('vehiculos_documentos')
          .update({
            unsettled_gross: 0,
            unsettled_commission: 0,
            prepaid_credit: remainingCredit,
            total_paid_commission: plateDoc.total_paid_commission + paidCop,
            is_blocked: false,
            last_payment_id: existing.wompi_transaction_id,
            updated_at: nowIso,
          })
          .eq('plate', plateDoc.plate),
        sb
          .from('pagos_wompi')
          .update({
            gross_settled: grossToSettle,
            commission_paid: paidCop,
            credit_applied: creditApplied,
          })
          .eq('referencia_unica', referenciaUnica)
          .select(PAGOS_WOMPI_COLS)
          .maybeSingle(),
      ]);
      if (updatedPagoRes.data) return updatedPagoRes.data as PagoWompiRow;
    }
  }

  return (await findPagoByRef(referenciaUnica))!;
}

export async function settleZeroBalanceWithPrepaidCredit(
  usuarioId: string,
  plate: string
): Promise<PagoWompiRow> {
  const sb = getSupabaseAdmin();
  const plateDoc = await getVehiculoByPlate(plate);
  if (!plateDoc || plateDoc.driver_uid !== usuarioId) {
    throw new Error('Placa no encontrada para este conductor.');
  }

  const grossToSettle = Math.max(0, plateDoc.unsettled_gross);
  const rawCommission = plateDoc.unsettled_commission || Math.round(grossToSettle * 0.1);
  const creditApplied = Math.min(plateDoc.prepaid_credit, rawCommission);
  const netToPay = Math.max(0, rawCommission - creditApplied);
  if (netToPay > 0) {
    throw new Error('Tu saldo inicial no alcanza para cubrir el 100% de la comisión pendiente.');
  }

  const remainingCredit = Math.max(0, plateDoc.prepaid_credit - creditApplied);
  const nowIso = new Date().toISOString();
  const referenciaUnica = `SI-${plate}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  const [insRes, vehRes] = await Promise.all([
    sb
      .from('pagos_wompi')
      .insert({
        referencia_unica: referenciaUnica,
        wompi_transaction_id: 'SALDO-INICIAL',
        usuario_id: usuarioId,
        placa: plateDoc.plate,
        tipo_pago: 'settlement',
        monto_en_centavos: 0,
        gross_settled: grossToSettle,
        commission_paid: 0,
        credit_applied: creditApplied,
        celular_nequi: 'SALDO-INICIAL',
        estado: 'APPROVED',
        webhook_verificado: false,
        aplicado_en_plataforma: true,
        fecha_creacion: nowIso,
        fecha_actualizacion: nowIso,
        fecha_aprobacion: nowIso,
      })
      .select(PAGOS_WOMPI_COLS)
      .single(),
    sb
      .from('vehiculos_documentos')
      .update({
        unsettled_gross: 0,
        unsettled_commission: 0,
        prepaid_credit: remainingCredit,
        is_blocked: false,
        last_payment_id: referenciaUnica,
        updated_at: nowIso,
      })
      .eq('plate', plateDoc.plate),
  ]);
  throwIfError(insRes.error, 'pagos_wompi.insertZeroSettlement');
  throwIfError(vehRes.error, 'vehiculos.zeroSettlement');

  return insRes.data as PagoWompiRow;
}

export async function listApprovedPagosForDriver(
  usuarioId: string,
  maxRows = 15
): Promise<PagoWompiRow[]> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('pagos_wompi')
    .select(PAGOS_WOMPI_COLS)
    .eq('usuario_id', usuarioId)
    .eq('estado', 'APPROVED')
    .order('fecha_creacion', { ascending: false })
    .limit(Math.max(1, Math.min(50, maxRows)));
  throwIfError(error, 'pagos_wompi.history');
  return (data as PagoWompiRow[]) || [];
}

export interface TestingResetResult {
  deletedRides: number;
  deletedRatings: number;
  deletedPayments: number;
  resetDrivers: number;
  resetUsers: number;
  executedAt: string;
  warnings?: string[];
}

function isBooleanOrColumnResetError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('invalid input syntax for type boolean') ||
    msg.includes('22p02') ||
    isMissingUsuarioRatingColError(err) ||
    isMissingDemandRadarColError(err)
  );
}

export async function resetTestingDataAndBalances(): Promise<TestingResetResult> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const warnings: string[] = [];

  // Clear server runtime caches first
  vehiculoRuntimeMap.clear();
  viajeMeetupFallbackCache.clear();
  rideDispatchRuntimeMap.clear();
  calificacionesFallbackMap.clear();
  viajeRoleRatedFallbackMap.clear();
  splitStatusMissingCache.clear();
  officialTariffCacheAtMs = 0;
  invalidateAuthorityConfigSnapshotCache();
  clearAllRideGpsState();
  clearAllDemandPresence();

  // 1. Delete test ratings
  let deletedRatings = 0;
  const calDelRes = await sb
    .from('calificaciones')
    .delete()
    .not('viaje_id', 'is', null)
    .select('viaje_id');
  if (calDelRes.error && !isMissingCalificacionesTableError(calDelRes.error)) {
    throwIfError(calDelRes.error, 'calificaciones.resetDelete');
  } else if (Array.isArray(calDelRes.data)) {
    deletedRatings = calDelRes.data.length;
  }

  // 2. Delete trip history
  let deletedRides = 0;
  const ridesDelRes = await sb
    .from('viajes')
    .delete()
    .not('ride_id', 'is', null)
    .select('ride_id');
  throwIfError(ridesDelRes.error, 'viajes.resetDelete');
  if (Array.isArray(ridesDelRes.data)) {
    deletedRides = ridesDelRes.data.length;
  }

  // 3. Delete test Wompi payment records so wallet history & pending settlements match $0
  let deletedPayments = 0;
  const pagosDelRes = await sb
    .from('pagos_wompi')
    .delete()
    .not('referencia_unica', 'is', null)
    .select('referencia_unica');
  throwIfError(pagosDelRes.error, 'pagos_wompi.resetDelete');
  if (Array.isArray(pagosDelRes.data)) {
    deletedPayments = pagosDelRes.data.length;
  }

  // 4. Reset all drivers' pending commissions, balances, blocks, and ride counters to $0 / 0
  const baseVehReset = {
    unsettled_gross: 0,
    unsettled_commission: 0,
    total_paid_commission: 0,
    prepaid_credit: 0,
    is_blocked: false,
    is_available: false,
    total_rides: 0,
    rating_avg: 5.0,
    last_ride_id: '',
    last_payment_id: '',
    updated_at: nowIso,
  };

  let vehResetRes = await sb
    .from('vehiculos_documentos')
    .update({
      ...baseVehReset,
      driver_status: 'DESCONECTADO',
      current_lat: null,
      current_lng: null,
      gps_updated_at: null,
    })
    .neq('plate', '')
    .select('plate');

  if (vehResetRes.error && isMissingVehiculoExtendedColError(vehResetRes.error)) {
    vehResetRes = await sb
      .from('vehiculos_documentos')
      .update(baseVehReset)
      .neq('plate', '')
      .select('plate');
  }
  throwIfError(vehResetRes.error, 'vehiculos.resetBalances');
  const resetDrivers = Array.isArray(vehResetRes.data) ? vehResetRes.data.length : 0;

  // 5. Reset ride & rating counters on all registered users (preserving accounts & KYC status)
  // Never pass any timestamp column here; also isolate any column/trigger mismatch via step-down fallbacks.
  const fullUserReset: Record<string, unknown> = {
    total_viajes_completados: 0,
    total_calificaciones: 0,
    calificacion_promedio: 5.0,
    rating_avg: 5.0,
    buscando_moto: false,
    ubicacion_lat_aprox: null,
    ubicacion_lng_aprox: null,
  };

  let resetUsers = 0;
  let lastUserResetErr: { message: string; code?: string } | null = null;

  const firstTry = await sb
    .from('usuarios')
    .update(fullUserReset)
    .neq('uid', '')
    .select('uid');

  if (!firstTry.error) {
    resetUsers = Array.isArray(firstTry.data) ? firstTry.data.length : 0;
  } else {
    lastUserResetErr = firstTry.error;
    console.warn('[Supabase:usuarios.resetCounters] fullUserReset failed:', firstTry.error.message);

    // Retry without demand-radar / boolean columns first
    const ratingOnlyReset: Record<string, unknown> = {
      total_viajes_completados: 0,
      total_calificaciones: 0,
      calificacion_promedio: 5.0,
      rating_avg: 5.0,
    };

    const secondTry = await sb
      .from('usuarios')
      .update(ratingOnlyReset)
      .neq('uid', '')
      .select('uid');

    if (!secondTry.error) {
      resetUsers = Array.isArray(secondTry.data) ? secondTry.data.length : 0;
      lastUserResetErr = null;
      // Best-effort clear demand radar flags separately without failing the reset
      await sb
        .from('usuarios')
        .update({ buscando_moto: false, ubicacion_lat_aprox: null, ubicacion_lng_aprox: null })
        .neq('uid', '');
    } else {
      lastUserResetErr = secondTry.error;
      console.warn(
        '[Supabase:usuarios.resetCounters] ratingOnlyReset failed:',
        secondTry.error.message
      );

      // Isolate column-by-column in bulk so a single problematic column/trigger doesn't block counters
      const singleColumnPayloads: Array<Record<string, unknown>> = [
        { total_viajes_completados: 0 },
        { total_calificaciones: 0 },
        { calificacion_promedio: 5.0 },
        { rating_avg: 5.0 },
        { buscando_moto: false },
        { ubicacion_lat_aprox: null, ubicacion_lng_aprox: null },
      ];

      let anyBulkColSucceeded = false;
      for (const payload of singleColumnPayloads) {
        const colRes = await sb.from('usuarios').update(payload).neq('uid', '').select('uid');
        if (!colRes.error) {
          anyBulkColSucceeded = true;
          const count = Array.isArray(colRes.data) ? colRes.data.length : 0;
          if (count > resetUsers) resetUsers = count;
          lastUserResetErr = null;
        } else {
          lastUserResetErr = colRes.error;
        }
      }

      // If bulk updates all failed, try per-row update (.eq('uid', uid)) in case one row triggers a bad condition
      if (!anyBulkColSucceeded) {
        const { data: userIdRows, error: listUsersErr } = await sb
          .from('usuarios')
          .select('uid')
          .limit(1000);
        if (!listUsersErr && Array.isArray(userIdRows) && userIdRows.length > 0) {
          const updatedUidSet = new Set<string>();
          for (const row of userIdRows as Array<{ uid?: string }>) {
            const targetUid = String(row.uid || '').trim();
            if (!targetUid) continue;
            const perUserRes = await sb
              .from('usuarios')
              .update(ratingOnlyReset)
              .eq('uid', targetUid);
            if (!perUserRes.error) {
              updatedUidSet.add(targetUid);
              continue;
            }
            const fallbackSingle = await sb
              .from('usuarios')
              .update({ rating_avg: 5.0 })
              .eq('uid', targetUid);
            if (!fallbackSingle.error) {
              updatedUidSet.add(targetUid);
            } else {
              lastUserResetErr = fallbackSingle.error;
            }
          }
          if (updatedUidSet.size > 0) {
            resetUsers = updatedUidSet.size;
            lastUserResetErr = null;
          }
        }
      }
    }
  }

  if (lastUserResetErr && resetUsers === 0) {
    if (isBooleanOrColumnResetError(lastUserResetErr)) {
      console.warn(
        '[Supabase:usuarios.resetCounters] Non-fatal PostgreSQL trigger/type mismatch on usuarios:',
        lastUserResetErr.message
      );
      warnings.push(
        `Viajes, calificaciones, pagos y comisiones de conductores fueron reiniciados a $0, pero Supabase rechazó actualizar la tabla usuarios por un trigger o tipo booleano interno (${lastUserResetErr.message}). Revisa el tipo de columna updated_at / triggers de public.usuarios en el SQL Editor.`
      );
    } else {
      throwIfError(lastUserResetErr, 'usuarios.resetCounters');
    }
  }

  return {
    deletedRides,
    deletedRatings,
    deletedPayments,
    resetDrivers,
    resetUsers,
    executedAt: nowIso,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

// ============================================================================
// Official Platform Tariffs & Wompi Cutoff (configuracion_tarifas + tarifas_oficiales)
// ============================================================================
let officialTariffMemoryCache: OfficialTariffConfig | null = null;
let officialTariffCacheAtMs = 0;
const OFFICIAL_TARIFF_CACHE_TTL_MS = 60_000;
const tariffSchemeExtraCache = new Map<'moto' | 'carro_taxi', { minimumFare: number; nightSurcharge: number }>();

interface RawTariffRow {
  id?: string;
  base_fare: number;
  rate_per_minute: number;
  rate_per_km: number;
  minimum_fare?: number | null;
  night_surcharge?: number | null;
  wompi_cutoff_cop?: number | null;
  updated_by?: string;
  updated_at?: string;
}

function isMissingTarifasTableError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst205') ||
    msg.includes('42p01') ||
    (msg.includes('tarifas_oficiales') && msg.includes('does not exist')) ||
    (msg.includes('configuracion_tarifas') && msg.includes('does not exist'))
  );
}

function isMissingTarifasColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst204') ||
    msg.includes('42703') ||
    msg.includes('schema cache') ||
    msg.includes('wompi_cutoff_cop') ||
    msg.includes('minimum_fare') ||
    msg.includes('night_surcharge')
  );
}

function sanitizeTariffScheme(
  raw: Partial<TariffSchemeConfig> | null | undefined,
  fallback: TariffSchemeConfig
): TariffSchemeConfig {
  const safeBase = Math.max(
    500,
    Math.min(50000, Math.round(Number(raw?.baseFare ?? fallback.baseFare)))
  );
  const safePerMin = Math.max(
    100,
    Math.min(10000, Math.round(Number(raw?.ratePerMinute ?? fallback.ratePerMinute)))
  );
  const safePerKm = Math.max(
    100,
    Math.min(20000, Math.round(Number(raw?.ratePerKm ?? fallback.ratePerKm)))
  );
  const safeMinFare = Math.max(
    1000,
    Math.min(100000, Math.round(Number(raw?.minimumFare ?? fallback.minimumFare)))
  );
  const safeNightSurcharge = Math.max(
    0,
    Math.min(50000, Math.round(Number(raw?.nightSurcharge ?? fallback.nightSurcharge)))
  );
  return {
    minimumFare: safeMinFare,
    baseFare: safeBase,
    ratePerKm: safePerKm,
    ratePerMinute: safePerMin,
    nightSurcharge: safeNightSurcharge,
  };
}

function buildOfficialTariffObject(params: {
  motoTariff?: Partial<TariffSchemeConfig> | null;
  carTaxiTariff?: Partial<TariffSchemeConfig> | null;
  baseFare?: number;
  ratePerMinute?: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  wompiCutoffCop?: number;
  updatedAt?: string;
  updatedBy?: string;
}): OfficialTariffConfig {
  const moto = sanitizeTariffScheme(
    params.motoTariff ?? {
      baseFare: params.baseFare,
      ratePerMinute: params.ratePerMinute,
      ratePerKm: params.ratePerKm,
      minimumFare: params.minimumFare,
      nightSurcharge: params.nightSurcharge,
    },
    DEFAULT_MOTO_TARIFF
  );
  const carTaxi = sanitizeTariffScheme(params.carTaxiTariff, DEFAULT_CAR_TAXI_TARIFF);
  const rawCutoff = params.wompiCutoffCop;
  const safeCutoff =
    typeof rawCutoff === 'number' && Number.isFinite(rawCutoff)
      ? Math.max(0, Math.min(5000000, Math.round(rawCutoff)))
      : DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop;
  return {
    baseFare: moto.baseFare,
    ratePerMinute: moto.ratePerMinute,
    ratePerKm: moto.ratePerKm,
    minimumFare: moto.minimumFare,
    nightSurcharge: moto.nightSurcharge,
    motoTariff: moto,
    carTaxiTariff: carTaxi,
    wompiCutoffCop: safeCutoff,
    minimumFiveMinFare: moto.minimumFare,
    updatedAt: params.updatedAt || new Date().toISOString(),
    updatedBy: params.updatedBy || 'Moxi Oficial',
  };
}

async function readTariffRowFromTable(
  sb: ReturnType<typeof getSupabaseAdmin>,
  tableName: 'configuracion_tarifas' | 'tarifas_oficiales',
  rowId: 'official' | 'official_car_taxi' = 'official'
): Promise<RawTariffRow | null> {
  const { data, error } = await sb
    .from(tableName)
    .select(
      'id, base_fare, rate_per_minute, rate_per_km, minimum_fare, night_surcharge, wompi_cutoff_cop, updated_by, updated_at'
    )
    .eq('id', rowId)
    .maybeSingle();

  if (!error && data) {
    return data as RawTariffRow;
  }

  if (error && isMissingTarifasColumnError(error)) {
    const mid = await sb
      .from(tableName)
      .select('id, base_fare, rate_per_minute, rate_per_km, wompi_cutoff_cop, updated_by, updated_at')
      .eq('id', rowId)
      .maybeSingle();
    if (!mid.error && mid.data) {
      return mid.data as RawTariffRow;
    }

    const legacy = await sb
      .from(tableName)
      .select('id, base_fare, rate_per_minute, rate_per_km, updated_by, updated_at')
      .eq('id', rowId)
      .maybeSingle();
    if (!legacy.error && legacy.data) {
      return legacy.data as RawTariffRow;
    }
  }

  if (error && !isMissingTarifasTableError(error) && !isMissingTarifasColumnError(error)) {
    console.warn(`[${tableName}.get:${rowId}]`, error.message);
  }
  return null;
}

function pickNewestTariffRow(a: RawTariffRow | null, b: RawTariffRow | null): RawTariffRow | null {
  if (a && b) {
    const aTs = Date.parse(a.updated_at || '') || 0;
    const bTs = Date.parse(b.updated_at || '') || 0;
    return bTs > aTs ? b : a;
  }
  return a || b;
}

function resolveMotoRowWithLegacySeedUpgrade(
  row: RawTariffRow | null,
  cachedExtra: { minimumFare: number; nightSurcharge: number } | undefined,
  cachedMoto?: TariffSchemeConfig
): Partial<TariffSchemeConfig> | null {
  if (!row) return null;
  const isDefaultAuthor = (row.updated_by || 'Moxi Oficial') === 'Moxi Oficial';
  const isLegacyV1Seed =
    isDefaultAuthor &&
    Number(row.base_fare) === 2000 &&
    Number(row.rate_per_minute) === 450 &&
    Number(row.rate_per_km) === 800;
  const isPrior2026Seed =
    isDefaultAuthor &&
    Number(row.base_fare) === 2200 &&
    Number(row.rate_per_minute) === 180 &&
    Number(row.rate_per_km) === 950;
  const isOverpricedV3Seed =
    Number(row.base_fare) === 4400 &&
    Number(row.rate_per_minute) === 360 &&
    Number(row.rate_per_km) === 1900;
  if (isLegacyV1Seed || isPrior2026Seed || isOverpricedV3Seed) {
    return { ...DEFAULT_MOTO_TARIFF };
  }
  return {
    baseFare: Number(row.base_fare ?? cachedMoto?.baseFare ?? DEFAULT_MOTO_TARIFF.baseFare),
    ratePerMinute: Number(
      row.rate_per_minute ?? cachedMoto?.ratePerMinute ?? DEFAULT_MOTO_TARIFF.ratePerMinute
    ),
    ratePerKm: Number(row.rate_per_km ?? cachedMoto?.ratePerKm ?? DEFAULT_MOTO_TARIFF.ratePerKm),
    minimumFare:
      row.minimum_fare !== undefined && row.minimum_fare !== null
        ? Number(row.minimum_fare)
        : cachedExtra?.minimumFare ?? cachedMoto?.minimumFare ?? DEFAULT_MOTO_TARIFF.minimumFare,
    nightSurcharge:
      row.night_surcharge !== undefined && row.night_surcharge !== null
        ? Number(row.night_surcharge)
        : cachedExtra?.nightSurcharge ??
          cachedMoto?.nightSurcharge ??
          DEFAULT_MOTO_TARIFF.nightSurcharge,
  };
}

function resolveCarTaxiRowWithLegacySeedUpgrade(
  row: RawTariffRow | null,
  cachedExtra: { minimumFare: number; nightSurcharge: number } | undefined,
  cachedCar?: TariffSchemeConfig
): Partial<TariffSchemeConfig> | null {
  if (!row) return null;
  const isDefaultAuthor = (row.updated_by || 'Moxi Oficial') === 'Moxi Oficial';
  const isPrior2026Seed =
    isDefaultAuthor &&
    Number(row.base_fare) === 4200 &&
    Number(row.rate_per_minute) === 340 &&
    Number(row.rate_per_km) === 1550;
  const isOverpricedV3Seed =
    Number(row.base_fare) === 8800 &&
    Number(row.rate_per_minute) === 720 &&
    Number(row.rate_per_km) === 3800;
  if (isPrior2026Seed || isOverpricedV3Seed) {
    return { ...DEFAULT_CAR_TAXI_TARIFF };
  }
  return {
    baseFare: Number(row.base_fare ?? cachedCar?.baseFare ?? DEFAULT_CAR_TAXI_TARIFF.baseFare),
    ratePerMinute: Number(
      row.rate_per_minute ?? cachedCar?.ratePerMinute ?? DEFAULT_CAR_TAXI_TARIFF.ratePerMinute
    ),
    ratePerKm: Number(row.rate_per_km ?? cachedCar?.ratePerKm ?? DEFAULT_CAR_TAXI_TARIFF.ratePerKm),
    minimumFare:
      row.minimum_fare !== undefined && row.minimum_fare !== null
        ? Number(row.minimum_fare)
        : cachedExtra?.minimumFare ??
          cachedCar?.minimumFare ??
          DEFAULT_CAR_TAXI_TARIFF.minimumFare,
    nightSurcharge:
      row.night_surcharge !== undefined && row.night_surcharge !== null
        ? Number(row.night_surcharge)
        : cachedExtra?.nightSurcharge ??
          cachedCar?.nightSurcharge ??
          DEFAULT_CAR_TAXI_TARIFF.nightSurcharge,
  };
}

export async function getOfficialTariff(): Promise<OfficialTariffConfig> {
  if (
    officialTariffMemoryCache &&
    Date.now() - officialTariffCacheAtMs < OFFICIAL_TARIFF_CACHE_TTL_MS
  ) {
    return officialTariffMemoryCache;
  }
  try {
    const sb = getSupabaseAdmin();
    const [configMoto, officialMoto, configCar, officialCar] = await Promise.all([
      readTariffRowFromTable(sb, 'configuracion_tarifas', 'official'),
      readTariffRowFromTable(sb, 'tarifas_oficiales', 'official'),
      readTariffRowFromTable(sb, 'configuracion_tarifas', 'official_car_taxi'),
      readTariffRowFromTable(sb, 'tarifas_oficiales', 'official_car_taxi'),
    ]);

    const chosenMoto = pickNewestTariffRow(configMoto, officialMoto);
    const chosenCar = pickNewestTariffRow(configCar, officialCar);

    if (chosenMoto || chosenCar) {
      const motoExtra = tariffSchemeExtraCache.get('moto');
      const carExtra = tariffSchemeExtraCache.get('carro_taxi');
      const motoScheme = resolveMotoRowWithLegacySeedUpgrade(
        chosenMoto,
        motoExtra,
        officialTariffMemoryCache?.motoTariff
      );
      const carScheme =
        resolveCarTaxiRowWithLegacySeedUpgrade(
          chosenCar,
          carExtra,
          officialTariffMemoryCache?.carTaxiTariff
        ) ||
        officialTariffMemoryCache?.carTaxiTariff ||
        null;

      const hasCutoffValue =
        chosenMoto?.wompi_cutoff_cop !== undefined &&
        chosenMoto?.wompi_cutoff_cop !== null &&
        Number.isFinite(Number(chosenMoto.wompi_cutoff_cop));
      const built = buildOfficialTariffObject({
        motoTariff: motoScheme || officialTariffMemoryCache?.motoTariff,
        carTaxiTariff: carScheme || officialTariffMemoryCache?.carTaxiTariff,
        wompiCutoffCop: hasCutoffValue
          ? Number(chosenMoto!.wompi_cutoff_cop)
          : officialTariffMemoryCache?.wompiCutoffCop ?? DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop,
        updatedAt: chosenMoto?.updated_at || chosenCar?.updated_at || new Date().toISOString(),
        updatedBy: chosenMoto?.updated_by || chosenCar?.updated_by || 'Moxi Oficial',
      });
      officialTariffMemoryCache = built;
      officialTariffCacheAtMs = Date.now();
      return built;
    }
  } catch {
    // Fallback to memory cache or defaults if Supabase is temporarily unreachable
  }

  if (officialTariffMemoryCache) {
    return officialTariffMemoryCache;
  }

  return buildOfficialTariffObject({
    motoTariff: DEFAULT_MOTO_TARIFF,
    carTaxiTariff: DEFAULT_CAR_TAXI_TARIFF,
    wompiCutoffCop: DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop,
    updatedAt: new Date().toISOString(),
    updatedBy: DEFAULT_OFFICIAL_TARIFF.updatedBy,
  });
}

async function upsertTariffSchemeRow(
  sb: ReturnType<typeof getSupabaseAdmin>,
  tableName: 'configuracion_tarifas' | 'tarifas_oficiales',
  rowId: 'official' | 'official_car_taxi',
  scheme: TariffSchemeConfig,
  wompiCutoffCop: number,
  updatedBy: string,
  nowIso: string
): Promise<{ saved: boolean; error: { message: string; code?: string } | null }> {
  const fullPayload = {
    id: rowId,
    base_fare: scheme.baseFare,
    rate_per_minute: scheme.ratePerMinute,
    rate_per_km: scheme.ratePerKm,
    minimum_fare: scheme.minimumFare,
    night_surcharge: scheme.nightSurcharge,
    wompi_cutoff_cop: wompiCutoffCop,
    updated_by: updatedBy,
    updated_at: nowIso,
  };

  let { error } = await sb.from(tableName).upsert(fullPayload, { onConflict: 'id' });
  if (error && isMissingTarifasColumnError(error)) {
    const { minimum_fare: _mf, night_surcharge: _ns, ...midPayload } = fullPayload;
    const retryMid = await sb.from(tableName).upsert(midPayload, { onConflict: 'id' });
    error = retryMid.error;

    if (error && isMissingTarifasColumnError(error)) {
      const { wompi_cutoff_cop: _wc, ...legacyPayload } = midPayload;
      const retryLegacy = await sb.from(tableName).upsert(legacyPayload, { onConflict: 'id' });
      error = retryLegacy.error;
    }
  }

  if (!error) return { saved: true, error: null };
  if (isMissingTarifasTableError(error)) return { saved: false, error };
  return { saved: false, error };
}

export async function updateOfficialTariff(params: {
  motoTariff?: Partial<TariffSchemeConfig>;
  carTaxiTariff?: Partial<TariffSchemeConfig>;
  baseFare?: number;
  ratePerMinute?: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  wompiCutoffCop?: number;
  updatedBy: string;
}): Promise<OfficialTariffConfig> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const current = await getOfficialTariff();
  const resolvedCutoff =
    params.wompiCutoffCop !== undefined
      ? params.wompiCutoffCop
      : current.wompiCutoffCop ?? DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop;

  const nextMotoInput: Partial<TariffSchemeConfig> = {
    ...current.motoTariff,
    ...(params.motoTariff || {}),
  };
  if (params.baseFare !== undefined && params.motoTariff?.baseFare === undefined) {
    nextMotoInput.baseFare = params.baseFare;
  }
  if (params.ratePerMinute !== undefined && params.motoTariff?.ratePerMinute === undefined) {
    nextMotoInput.ratePerMinute = params.ratePerMinute;
  }
  if (params.ratePerKm !== undefined && params.motoTariff?.ratePerKm === undefined) {
    nextMotoInput.ratePerKm = params.ratePerKm;
  }
  if (params.minimumFare !== undefined && params.motoTariff?.minimumFare === undefined) {
    nextMotoInput.minimumFare = params.minimumFare;
  }
  if (params.nightSurcharge !== undefined && params.motoTariff?.nightSurcharge === undefined) {
    nextMotoInput.nightSurcharge = params.nightSurcharge;
  }

  const nextCarInput: Partial<TariffSchemeConfig> = {
    ...current.carTaxiTariff,
    ...(params.carTaxiTariff || {}),
  };

  const built = buildOfficialTariffObject({
    motoTariff: nextMotoInput,
    carTaxiTariff: nextCarInput,
    wompiCutoffCop: resolvedCutoff,
    updatedAt: nowIso,
    updatedBy: params.updatedBy.slice(0, 120) || 'Administrador Moxi',
  });

  officialTariffMemoryCache = built;
  officialTariffCacheAtMs = Date.now();
  tariffSchemeExtraCache.set('moto', {
    minimumFare: built.motoTariff.minimumFare,
    nightSurcharge: built.motoTariff.nightSurcharge,
  });
  tariffSchemeExtraCache.set('carro_taxi', {
    minimumFare: built.carTaxiTariff.minimumFare,
    nightSurcharge: built.carTaxiTariff.nightSurcharge,
  });

  const [configMotoRes, officialMotoRes, configCarRes, officialCarRes] = await Promise.all([
    upsertTariffSchemeRow(
      sb,
      'configuracion_tarifas',
      'official',
      built.motoTariff,
      built.wompiCutoffCop,
      built.updatedBy,
      nowIso
    ),
    upsertTariffSchemeRow(
      sb,
      'tarifas_oficiales',
      'official',
      built.motoTariff,
      built.wompiCutoffCop,
      built.updatedBy,
      nowIso
    ),
    upsertTariffSchemeRow(
      sb,
      'configuracion_tarifas',
      'official_car_taxi',
      built.carTaxiTariff,
      built.wompiCutoffCop,
      built.updatedBy,
      nowIso
    ),
    upsertTariffSchemeRow(
      sb,
      'tarifas_oficiales',
      'official_car_taxi',
      built.carTaxiTariff,
      built.wompiCutoffCop,
      built.updatedBy,
      nowIso
    ),
  ]);

  if (!configMotoRes.saved && !officialMotoRes.saved && !configCarRes.saved && !officialCarRes.saved) {
    const primaryErr = configMotoRes.error || officialMotoRes.error;
    if (primaryErr && !isMissingTarifasTableError(primaryErr)) {
      throwIfError(primaryErr, 'configuracion_tarifas.upsert');
    }
  }

  // Synchronize all registered vehicles per vehicle category (Moto vs Carro/Taxi)
  const { data: allVehRows, error: listVehErr } = await sb
    .from('vehiculos_documentos')
    .select('plate, vehicle_type, moto_brand, moto_model, moto_color');

  if (!listVehErr && Array.isArray(allVehRows) && allVehRows.length > 0) {
    const motoPlates: string[] = [];
    const carTaxiPlates: string[] = [];
    for (const v of allVehRows as Array<{
      plate: string;
      vehicle_type?: VehicleType | null;
      moto_brand?: string | null;
      moto_model?: string | null;
      moto_color?: string | null;
    }>) {
      const vt = resolveVehicleType({
        vehicleType: v.vehicle_type || vehiculoTypeFallbackMap.get(v.plate),
        motoBrand: v.moto_brand,
        motoModel: v.moto_model,
        motoColor: v.moto_color,
        plate: v.plate,
      });
      if (vt === 'carro' || vt === 'taxi') {
        carTaxiPlates.push(v.plate);
      } else {
        motoPlates.push(v.plate);
      }
    }

    const syncPromises: Array<PromiseLike<{ error: { message: string } | null }>> = [];
    if (motoPlates.length > 0) {
      syncPromises.push(
        sb
          .from('vehiculos_documentos')
          .update({
            base_fare: built.motoTariff.baseFare,
            rate_per_minute: built.motoTariff.ratePerMinute,
            updated_at: nowIso,
          })
          .in('plate', motoPlates)
      );
    }
    if (carTaxiPlates.length > 0) {
      syncPromises.push(
        sb
          .from('vehiculos_documentos')
          .update({
            base_fare: built.carTaxiTariff.baseFare,
            rate_per_minute: built.carTaxiTariff.ratePerMinute,
            updated_at: nowIso,
          })
          .in('plate', carTaxiPlates)
      );
    }
    const syncResults = await Promise.all(syncPromises);
    for (const res of syncResults) {
      if (res.error) {
        console.warn('[vehiculos.syncOfficialTariff]', res.error.message);
      }
    }
  } else {
    const { error: syncVehErr } = await sb
      .from('vehiculos_documentos')
      .update({
        base_fare: built.motoTariff.baseFare,
        rate_per_minute: built.motoTariff.ratePerMinute,
        updated_at: nowIso,
      })
      .neq('plate', '');
    if (syncVehErr) {
      console.warn('[vehiculos.syncOfficialTariff]', syncVehErr.message);
    }
  }

  // Immediately re-evaluate driver blocking status against the new Wompi cutoff
  if (built.wompiCutoffCop === 0) {
    const { error: unblockAllErr } = await sb
      .from('vehiculos_documentos')
      .update({
        is_blocked: false,
        updated_at: nowIso,
      })
      .eq('is_blocked', true);
    if (unblockAllErr) {
      console.warn('[vehiculos.syncCutoffUnblockAll]', unblockAllErr.message);
    }
  } else {
    const [{ error: unblockErr }, { error: blockErr }] = await Promise.all([
      sb
        .from('vehiculos_documentos')
        .update({
          is_blocked: false,
          updated_at: nowIso,
        })
        .lt('unsettled_gross', built.wompiCutoffCop)
        .eq('is_blocked', true),
      sb
        .from('vehiculos_documentos')
        .update({
          is_blocked: true,
          is_available: false,
          updated_at: nowIso,
        })
        .gte('unsettled_gross', built.wompiCutoffCop)
        .eq('is_blocked', false),
    ]);
    if (unblockErr) {
      console.warn('[vehiculos.syncCutoffUnblock]', unblockErr.message);
    }
    if (blockErr) {
      console.warn('[vehiculos.syncCutoffBlock]', blockErr.message);
    }
  }

  return built;
}

// ============================================================================
// Help Center & Support Tickets (soporte_tickets)
// ============================================================================
interface SoporteTicketRow {
  id: number | string;
  usuario_uid: string;
  nombre: string;
  telefono: string;
  rol: string;
  motivo: string;
  mensaje: string;
  estado: SupportTicketStatus;
  respuesta?: string;
  respuesta_admin?: string;
  respondido_por?: string;
  respondido_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

const soporteTicketsFallbackMap = new Map<string, SupportTicket>();

function isMissingSoporteTableError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst205') ||
    msg.includes('42p01') ||
    (msg.includes('soporte_tickets') && msg.includes('does not exist'))
  );
}

function isMissingSoporteColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = `${err.code || ''} ${err.message || ''}`.toLowerCase();
  return (
    msg.includes('pgrst204') ||
    msg.includes('42703') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

function mapSoporteRow(row: SoporteTicketRow): SupportTicket {
  const nowIso = new Date().toISOString();
  const resolvedRespuesta =
    typeof row.respuesta === 'string' && row.respuesta.trim()
      ? row.respuesta
      : row.respuesta_admin || row.respuesta || '';
  return {
    id: String(row.id),
    usuarioUid: row.usuario_uid,
    nombre: row.nombre || 'Usuario Moxi',
    telefono: row.telefono || '',
    rol: row.rol || 'Pasajero',
    motivo: row.motivo,
    mensaje: row.mensaje,
    estado: row.estado === 'RESUELTO' ? 'RESUELTO' : 'ABIERTO',
    respuestaAdmin: resolvedRespuesta,
    respondidoPor: row.respondido_por || '',
    respondidoAt: row.respondido_at || null,
    createdAt: row.created_at || nowIso,
    updatedAt: row.updated_at || row.created_at || nowIso,
  };
}

function formatRoleLabelEs(role?: string): string {
  const upper = String(role || '').trim().toUpperCase();
  if (upper === 'SUPER_ADMIN') return 'Administrador Principal';
  if (upper === 'ADMIN') return 'Administrador Supervisor';
  if (upper === 'SOPORTE') return 'Moderador';
  if (role === 'driver') return 'Conductor';
  if (role === 'both') return 'Conductor y Pasajero';
  return 'Pasajero';
}

export async function createSoporteTicket(params: {
  usuarioUid: string;
  fallbackName?: string;
  fallbackPhone?: string;
  motivo: string;
  mensaje: string;
}): Promise<SupportTicket> {
  const sb = getSupabaseAdmin();
  const profile = await getUsuarioByUid(params.usuarioUid);
  const nowIso = new Date().toISOString();

  const nombre = (profile?.full_name || params.fallbackName || 'Usuario Moxi').trim().slice(0, 80);
  const telefono = (profile?.phone || params.fallbackPhone || '').trim().slice(0, 20);
  const rol = formatRoleLabelEs(profile?.role);
  const motivo = params.motivo.trim().slice(0, 120);
  const mensaje = params.mensaje.trim().slice(0, 1200);

  const payload: Record<string, unknown> = {
    usuario_uid: params.usuarioUid,
    nombre,
    telefono,
    rol,
    motivo,
    mensaje,
    estado: 'ABIERTO' as SupportTicketStatus,
    respuesta: '',
    respuesta_admin: '',
    respondido_por: '',
    respondido_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  let { data, error } = await sb
    .from('soporte_tickets')
    .insert(payload)
    .select(getSoporteSelectCols())
    .single();

  if (error && isMissingSoporteColumnError(error)) {
    soporteExtendedSelectSupported = false;
    const errMsg = `${error.message || ''}`.toLowerCase();
    const mentionsRespuestaAdmin = errMsg.includes('respuesta_admin');
    const mentionsRespuesta = /(?:^|[^a-z0-9_])respuesta(?:$|[^a-z0-9_])/.test(errMsg);
    const retryVariants: Array<Record<string, unknown>> = [];
    if (mentionsRespuestaAdmin && !mentionsRespuesta) {
      const { respuesta_admin: _ra, ...onlyRespuesta } = payload;
      retryVariants.push(onlyRespuesta);
    } else if (mentionsRespuesta && !mentionsRespuestaAdmin) {
      const { respuesta: _r, ...onlyRespuestaAdmin } = payload;
      retryVariants.push(onlyRespuestaAdmin);
    } else {
      const { respuesta: _r, ...onlyRespuestaAdmin } = payload;
      const { respuesta_admin: _ra, ...onlyRespuesta } = payload;
      retryVariants.push(onlyRespuesta, onlyRespuestaAdmin);
    }
    for (const variant of retryVariants) {
      const retryRes = await sb
        .from('soporte_tickets')
        .insert(variant)
        .select(SOPORTE_CORE_COLS)
        .single();
      data = retryRes.data;
      error = retryRes.error;
      if (!error && data) break;
      if (error && !isMissingSoporteColumnError(error)) break;
    }
  }

  if (!error && data) {
    const mapped = mapSoporteRow(data as SoporteTicketRow);
    soporteTicketsFallbackMap.set(mapped.id, mapped);
    return mapped;
  }

  if (error && !isMissingSoporteTableError(error)) {
    throwIfError(error, 'soporte_tickets.create');
  }

  const fallbackId = `SUP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const fallbackTicket: SupportTicket = {
    id: fallbackId,
    usuarioUid: params.usuarioUid,
    nombre,
    telefono,
    rol,
    motivo,
    mensaje,
    estado: 'ABIERTO',
    respuestaAdmin: '',
    respondidoPor: '',
    respondidoAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  soporteTicketsFallbackMap.set(fallbackId, fallbackTicket);
  return fallbackTicket;
}

export async function listUserSoporteTickets(usuarioUid: string): Promise<SupportTicket[]> {
  const sb = getSupabaseAdmin();
  let { data, error } = await sb
    .from('soporte_tickets')
    .select(getSoporteSelectCols())
    .eq('usuario_uid', usuarioUid)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error && isMissingSoporteColumnError(error)) {
    soporteExtendedSelectSupported = false;
    ({ data, error } = await sb
      .from('soporte_tickets')
      .select(SOPORTE_CORE_COLS)
      .eq('usuario_uid', usuarioUid)
      .order('created_at', { ascending: false })
      .limit(50));
  }

  if (!error && Array.isArray(data)) {
    return (data as SoporteTicketRow[]).map(mapSoporteRow);
  }

  if (error && !isMissingSoporteTableError(error)) {
    throwIfError(error, 'soporte_tickets.listUser');
  }

  return Array.from(soporteTicketsFallbackMap.values())
    .filter((t) => t.usuarioUid === usuarioUid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listAdminSoporteTickets(): Promise<{
  tickets: SupportTicket[];
  openCount: number;
  resolvedCount: number;
  total: number;
}> {
  const sb = getSupabaseAdmin();
  let { data, error } = await sb
    .from('soporte_tickets')
    .select(getSoporteSelectCols())
    .order('created_at', { ascending: false })
    .limit(200);

  if (error && isMissingSoporteColumnError(error)) {
    soporteExtendedSelectSupported = false;
    ({ data, error } = await sb
      .from('soporte_tickets')
      .select(SOPORTE_CORE_COLS)
      .order('created_at', { ascending: false })
      .limit(200));
  }

  let tickets: SupportTicket[] = [];
  if (!error && Array.isArray(data)) {
    tickets = (data as SoporteTicketRow[]).map(mapSoporteRow);
  } else if (error && !isMissingSoporteTableError(error)) {
    throwIfError(error, 'soporte_tickets.listAdmin');
  } else {
    tickets = Array.from(soporteTicketsFallbackMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  // Keep ABIERTO first, then newest first
  tickets.sort((a, b) => {
    if (a.estado !== b.estado) return a.estado === 'ABIERTO' ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const openCount = tickets.filter((t) => t.estado === 'ABIERTO').length;
  const resolvedCount = tickets.filter((t) => t.estado === 'RESUELTO').length;

  return {
    tickets,
    openCount,
    resolvedCount,
    total: tickets.length,
  };
}

export async function updateAdminSoporteTicket(params: {
  ticketId: string;
  estado?: SupportTicketStatus;
  respuesta?: string;
  respuestaAdmin?: string;
  sendReply?: boolean;
  adminEmail: string;
}): Promise<SupportTicket | null> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const numericId = /^\d+$/.test(params.ticketId) ? Number(params.ticketId) : params.ticketId;

  const rawReply = params.respuesta !== undefined ? params.respuesta : params.respuestaAdmin;
  const hasReplyParam = rawReply !== undefined;

  let { data: existingData, error: findErr } = await sb
    .from('soporte_tickets')
    .select(getSoporteSelectCols())
    .eq('id', numericId)
    .maybeSingle();

  if (findErr && isMissingSoporteColumnError(findErr)) {
    soporteExtendedSelectSupported = false;
    ({ data: existingData, error: findErr } = await sb
      .from('soporte_tickets')
      .select(SOPORTE_CORE_COLS)
      .eq('id', numericId)
      .maybeSingle());
  }

  if (!findErr && existingData) {
    const current = mapSoporteRow(existingData as SoporteTicketRow);
    const nextRespuesta = hasReplyParam
      ? rawReply.trim().slice(0, 1200)
      : current.respuestaAdmin;
    const isSendingReply =
      Boolean(params.sendReply) ||
      (hasReplyParam && nextRespuesta.length > 0 && params.estado !== 'ABIERTO');
    const nextEstado: SupportTicketStatus = isSendingReply
      ? 'RESUELTO'
      : params.estado || current.estado;

    const updatePayload: Record<string, unknown> = {
      estado: nextEstado,
      updated_at: nowIso,
    };

    if (hasReplyParam || params.sendReply) {
      updatePayload.respuesta = nextRespuesta;
      updatePayload.respuesta_admin = nextRespuesta;
      if (nextRespuesta) {
        updatePayload.respondido_por = params.adminEmail.slice(0, 120);
        updatePayload.respondido_at = nowIso;
      }
    }

    let { data: updatedData, error: updErr } = await sb
      .from('soporte_tickets')
      .update(updatePayload)
      .eq('id', numericId)
      .select(getSoporteSelectCols())
      .single();

    if (updErr && isMissingSoporteColumnError(updErr)) {
      soporteExtendedSelectSupported = false;
      const errMsg = `${updErr.message || ''}`.toLowerCase();
      const mentionsRespuestaAdmin = errMsg.includes('respuesta_admin');
      const mentionsRespuesta = /(?:^|[^a-z0-9_])respuesta(?:$|[^a-z0-9_])/.test(errMsg);
      const retryPayloads: Array<Record<string, unknown>> = [];
      if (mentionsRespuestaAdmin && !mentionsRespuesta) {
        const { respuesta_admin: _ra, ...onlyRespuesta } = updatePayload;
        retryPayloads.push(onlyRespuesta);
      } else if (mentionsRespuesta && !mentionsRespuestaAdmin) {
        const { respuesta: _r, ...onlyRespuestaAdmin } = updatePayload;
        retryPayloads.push(onlyRespuestaAdmin);
      } else {
        const { respuesta_admin: _ra, ...onlyRespuesta } = updatePayload;
        const { respuesta: _r, ...onlyRespuestaAdmin } = updatePayload;
        retryPayloads.push(onlyRespuesta, onlyRespuestaAdmin);
      }

      for (const candidate of retryPayloads) {
        const retryRes = await sb
          .from('soporte_tickets')
          .update(candidate)
          .eq('id', numericId)
          .select(SOPORTE_CORE_COLS)
          .single();
        updatedData = retryRes.data;
        updErr = retryRes.error;
        if (!updErr && updatedData) break;
        if (updErr && !isMissingSoporteColumnError(updErr)) break;
      }
    }

    throwIfError(updErr, 'soporte_tickets.adminReply');
    return mapSoporteRow(updatedData as SoporteTicketRow);
  }

  if (findErr && !isMissingSoporteTableError(findErr)) {
    throwIfError(findErr, 'soporte_tickets.findById');
  }

  const cached = soporteTicketsFallbackMap.get(params.ticketId);
  if (!cached) {
    return null;
  }
  const nextRespuesta = hasReplyParam
    ? rawReply.trim().slice(0, 1200)
    : cached.respuestaAdmin;
  const isSendingReply =
    Boolean(params.sendReply) ||
    (hasReplyParam && nextRespuesta.length > 0 && params.estado !== 'ABIERTO');
  const updatedCached: SupportTicket = {
    ...cached,
    estado: isSendingReply ? 'RESUELTO' : params.estado || cached.estado,
    respuestaAdmin: nextRespuesta,
    respondidoPor:
      (isSendingReply || (nextRespuesta && nextRespuesta !== cached.respuestaAdmin)) && nextRespuesta
        ? params.adminEmail.slice(0, 120)
        : cached.respondidoPor,
    respondidoAt:
      (isSendingReply || (nextRespuesta && nextRespuesta !== cached.respuestaAdmin)) && nextRespuesta
        ? nowIso
        : cached.respondidoAt,
    updatedAt: nowIso,
  };
  soporteTicketsFallbackMap.set(params.ticketId, updatedCached);
  return updatedCached;
}

export type AuthorityRole = 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER';
export type TeamRole = 'ADMIN' | 'SOPORTE';

export interface AuthorityConfigSnapshot {
  explicitSuperAdminUids: Set<string>;
  configuredAdminPhone: string;
  configuredOwnerEmail: string;
  bootstrapOwnerUid: string | null;
}

function normalizePhoneDigitsRepo(raw?: string | null): string {
  return (raw || '').replace(/\D/g, '');
}

export function resolveAuthorityRoleSync(
  userRow: Pick<UsuarioRow, 'uid' | 'role' | 'phone' | 'phone_verified' | 'email'> | null | undefined,
  snapshot: AuthorityConfigSnapshot
): AuthorityRole {
  if (!userRow) return 'USER';
  const upper = String(userRow.role || '').trim().toUpperCase();
  if (upper === 'SUPER_ADMIN' || snapshot.explicitSuperAdminUids.has(userRow.uid)) {
    return 'SUPER_ADMIN';
  }
  if (
    snapshot.configuredAdminPhone.length >= 10 &&
    userRow.phone_verified === true &&
    normalizePhoneDigitsRepo(userRow.phone || '') === snapshot.configuredAdminPhone
  ) {
    return 'SUPER_ADMIN';
  }
  if (
    snapshot.configuredOwnerEmail &&
    String(userRow.email || '').trim().toLowerCase() === snapshot.configuredOwnerEmail
  ) {
    return 'SUPER_ADMIN';
  }
  if (snapshot.bootstrapOwnerUid && snapshot.bootstrapOwnerUid === userRow.uid) {
    return 'SUPER_ADMIN';
  }
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'SOPORTE' || upper === 'MODERADOR' || upper === 'COORDINADOR') return 'SOPORTE';
  return 'USER';
}

let authoritySnapshotCache: { value: AuthorityConfigSnapshot; atMs: number } | null = null;
const AUTHORITY_SNAPSHOT_TTL_MS = 30_000;

export function invalidateAuthorityConfigSnapshotCache(): void {
  authoritySnapshotCache = null;
}

export async function getAuthorityConfigSnapshot(): Promise<AuthorityConfigSnapshot> {
  if (
    authoritySnapshotCache &&
    Date.now() - authoritySnapshotCache.atMs < AUTHORITY_SNAPSHOT_TTL_MS
  ) {
    return authoritySnapshotCache.value;
  }
  const sb = getSupabaseAdmin();
  const configuredAdminPhone = normalizePhoneDigitsRepo(
    process.env.SUPER_ADMIN_PHONE || process.env.ADMIN_PHONE || ''
  );
  const configuredOwnerEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();

  const explicitSuperAdminUids = new Set<string>();
  let bootstrapOwnerUid: string | null = null;

  const { data: teamRows, error } = await sb
    .from('usuarios')
    .select('uid, email, phone, phone_verified, role, created_at')
    .in('role', ['SUPER_ADMIN', 'ADMIN', 'SOPORTE', 'MODERADOR', 'COORDINADOR'])
    .order('created_at', { ascending: true });

  const rows = !error && Array.isArray(teamRows)
    ? (teamRows as Array<Pick<UsuarioRow, 'uid' | 'email' | 'phone' | 'phone_verified' | 'role' | 'created_at'>>)
    : [];

  for (const r of rows) {
    const upper = String(r.role || '').trim().toUpperCase();
    if (upper === 'SUPER_ADMIN') {
      explicitSuperAdminUids.add(r.uid);
    } else if (
      configuredAdminPhone.length >= 10 &&
      r.phone_verified === true &&
      normalizePhoneDigitsRepo(r.phone || '') === configuredAdminPhone
    ) {
      explicitSuperAdminUids.add(r.uid);
    } else if (
      configuredOwnerEmail &&
      String(r.email || '').trim().toLowerCase() === configuredOwnerEmail
    ) {
      explicitSuperAdminUids.add(r.uid);
    }
  }

  // Also detect if configured owner phone/email belongs to a user whose DB role isn't in ['SUPER_ADMIN', 'ADMIN', 'SOPORTE']
  let ownerMatchExistsOutsideTeam = false;
  if (explicitSuperAdminUids.size === 0 && (configuredAdminPhone.length >= 10 || configuredOwnerEmail)) {
    if (configuredAdminPhone.length >= 10) {
      const { data: phoneUsers } = await sb
        .from('usuarios')
        .select('uid, phone, phone_verified')
        .eq('phone_verified', true)
        .limit(100);
      for (const pu of (phoneUsers as Array<Pick<UsuarioRow, 'uid' | 'phone' | 'phone_verified'>>) || []) {
        if (normalizePhoneDigitsRepo(pu.phone || '') === configuredAdminPhone) {
          explicitSuperAdminUids.add(pu.uid);
          ownerMatchExistsOutsideTeam = true;
        }
      }
    }
    if (configuredOwnerEmail) {
      const { data: emailUsers } = await sb
        .from('usuarios')
        .select('uid, email')
        .ilike('email', configuredOwnerEmail)
        .limit(10);
      for (const eu of (emailUsers as Array<Pick<UsuarioRow, 'uid' | 'email'>>) || []) {
        explicitSuperAdminUids.add(eu.uid);
        ownerMatchExistsOutsideTeam = true;
      }
    }
  }

  if (explicitSuperAdminUids.size === 0 && !ownerMatchExistsOutsideTeam) {
    const earliestAdmin = rows.find((r) => String(r.role || '').trim().toUpperCase() === 'ADMIN');
    if (earliestAdmin) {
      bootstrapOwnerUid = earliestAdmin.uid;
    }
  }

  const snapshot: AuthorityConfigSnapshot = {
    explicitSuperAdminUids,
    configuredAdminPhone,
    configuredOwnerEmail,
    bootstrapOwnerUid,
  };
  authoritySnapshotCache = { value: snapshot, atMs: Date.now() };
  return snapshot;
}

export async function getUserAuthorityRole(
  uid: string,
  preloadedUserRow?: UsuarioRow | null
): Promise<{ userRow: UsuarioRow | null; authorityRole: AuthorityRole; snapshot: AuthorityConfigSnapshot }> {
  const [userRow, snapshot] = await Promise.all([
    preloadedUserRow !== undefined ? Promise.resolve(preloadedUserRow) : getUsuarioByUid(uid),
    getAuthorityConfigSnapshot(),
  ]);
  const authorityRole = resolveAuthorityRoleSync(userRow, snapshot);
  return { userRow, authorityRole, snapshot };
}

export async function assertActorCanManageTarget(params: {
  actorUid: string;
  targetUid: string;
  action: 'edit' | 'kyc' | 'status' | 'block' | 'promote' | 'revoke';
  requestedRole?: TeamRole;
}): Promise<{ actorAuthority: AuthorityRole; targetAuthority: AuthorityRole; targetRow: UsuarioRow }> {
  const [snapshot, actorRow, targetRow] = await Promise.all([
    getAuthorityConfigSnapshot(),
    getUsuarioByUid(params.actorUid),
    getUsuarioByUid(params.targetUid),
  ]);

  if (!targetRow) {
    const err = new Error('Usuario destino no encontrado en Supabase.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const actorAuthority = resolveAuthorityRoleSync(actorRow, snapshot);
  const targetAuthority = resolveAuthorityRoleSync(targetRow, snapshot);

  if (actorAuthority !== 'SUPER_ADMIN' && actorAuthority !== 'ADMIN' && actorAuthority !== 'SOPORTE') {
    const err = new Error('Acceso denegado. No tienes permisos administrativos.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  // 1. SUPER_ADMIN account is armored against role revocation, demotion, deletion, or blocking,
  //    while allowing SUPER_ADMIN (or an authorized ADMIN) to update operational driver/passenger status.
  if (targetAuthority === 'SUPER_ADMIN') {
    if (params.action === 'revoke' || params.action === 'promote' || params.action === 'block') {
      const err = new Error(
        'Operación bloqueada: la cuenta del Administrador Principal (SUPER_ADMIN) está blindada y no puede ser bloqueada, eliminada ni revocada.'
      );
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    if (params.action === 'status') {
      if (actorAuthority !== 'SUPER_ADMIN' && actorAuthority !== 'ADMIN') {
        const err = new Error(
          'Operación bloqueada: solo el Administrador Principal (SUPER_ADMIN) o un Administrador autorizado (ADMIN) puede cambiar el estado operativo del SUPER_ADMIN.'
        );
        (err as Error & { statusCode?: number }).statusCode = 403;
        throw err;
      }
    } else if (actorAuthority !== 'SUPER_ADMIN' || params.actorUid !== params.targetUid) {
      const err = new Error(
        'Operación bloqueada: nadie (ni ADMIN ni SOPORTE) puede editar, bloquear o modificar al Administrador Principal (SUPER_ADMIN).'
      );
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  // 2. ADMIN accounts can ONLY be promoted/revoked/edited/blocked by SUPER_ADMIN (non-blocking operational status can be updated)
  if (targetAuthority === 'ADMIN' && actorAuthority !== 'SUPER_ADMIN' && params.action !== 'status') {
    const err = new Error(
      'Acceso denegado: un ADMIN o SOPORTE no puede editar, bloquear, cambiar el rol ni eliminar a otro Administrador (ADMIN). Exclusivo del SUPER_ADMIN.'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  // 3. Moderators (SOPORTE / MODERADOR / COORDINADOR) cannot promote/revoke team roles or block other moderators,
  //    but CAN approve or manage operational status ('status' / 'kyc') of users and drivers.
  if (actorAuthority === 'SOPORTE') {
    if (params.action === 'promote' || params.action === 'revoke') {
      const err = new Error('Acceso denegado: los moderadores no pueden gestionar roles del equipo.');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    if (
      targetAuthority === 'SOPORTE' &&
      params.actorUid !== params.targetUid &&
      params.action !== 'status' &&
      params.action !== 'kyc'
    ) {
      const err = new Error('Acceso denegado: un moderador no puede bloquear o editar a otro moderador.');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  // 4. Only SUPER_ADMIN can promote to ADMIN
  if (params.action === 'promote' && params.requestedRole === 'ADMIN' && actorAuthority !== 'SUPER_ADMIN') {
    const err = new Error(
      'Acceso denegado: solo el Administrador Principal (SUPER_ADMIN) puede crear o ascender Administradores (ADMIN).'
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  return { actorAuthority, targetAuthority, targetRow };
}

export async function listPlatformTeamMembers() {
  const sb = getSupabaseAdmin();
  let [snapshot, usersRes, vehsRes] = await Promise.all([
    getAuthorityConfigSnapshot(),
    sb
      .from('usuarios')
      .select(getUsuariosSelectCols(false))
      .order('full_name', { ascending: true })
      .limit(500),
    sb.from('vehiculos_documentos').select(getVehiculosSelectCols()).limit(500),
  ]);
  if (usersRes.error && isMissingColumnSelectError(usersRes.error)) {
    usuariosExtendedSelectSupported = false;
    usersRes = await sb
      .from('usuarios')
      .select(USUARIOS_CORE_COLS)
      .order('full_name', { ascending: true })
      .limit(500);
  }
  if (vehsRes.error && isMissingColumnSelectError(vehsRes.error)) {
    vehiculosExtendedSelectSupported = false;
    vehsRes = await sb.from('vehiculos_documentos').select(VEHICULOS_CORE_COLS).limit(500);
  }

  if (usersRes.error) {
    console.warn('listPlatformTeamMembers error:', usersRes.error.message);
    return [];
  }

  const usuarios = (usersRes.data as UsuarioRow[]) || [];
  const vehiculos = (vehsRes.data as VehiculoRow[]) || [];
  const vehByPlate = new Map<string, VehiculoRow>();
  const vehByDriver = new Map<string, VehiculoRow>();
  for (const v of vehiculos) {
    vehByPlate.set(v.plate.toUpperCase(), v);
    if (!vehByDriver.has(v.driver_uid)) {
      vehByDriver.set(v.driver_uid, v);
    }
  }

  const rankOrder: Record<AuthorityRole, number> = {
    SUPER_ADMIN: 0,
    ADMIN: 1,
    SOPORTE: 2,
    USER: 3,
  };

  const teamViews = usuarios
    .map((u) => {
      const authRole = resolveAuthorityRoleSync(u, snapshot);
      if (authRole === 'USER') return null;
      const matchedVeh =
        (u.active_plate ? vehByPlate.get(u.active_plate.toUpperCase()) : undefined) ||
        vehByDriver.get(u.uid) ||
        null;
      const view = buildKycApplicationView(u, matchedVeh, authRole);
      return {
        ...view,
        role: authRole as UserRole,
        authority_role: authRole,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  teamViews.sort((a, b) => {
    const rankDiff = rankOrder[a.authority_role] - rankOrder[b.authority_role];
    if (rankDiff !== 0) return rankDiff;
    return (a.full_name || '').localeCompare(b.full_name || '', 'es', { sensitivity: 'base' });
  });

  return teamViews;
}

export async function listPlatformModerators() {
  return listPlatformTeamMembers();
}

export async function searchUsersForAdmin(query: string) {
  const sb = getSupabaseAdmin();
  const cleanSearch = normalizeSearchText(query);

  let [snapshot, usersRes, vehsRes] = await Promise.all([
    getAuthorityConfigSnapshot(),
    sb
      .from('usuarios')
      .select(getUsuariosSelectCols(false))
      .order('full_name', { ascending: true })
      .limit(500),
    sb.from('vehiculos_documentos').select(getVehiculosSelectCols()).limit(500),
  ]);
  if (usersRes.error && isMissingColumnSelectError(usersRes.error)) {
    usuariosExtendedSelectSupported = false;
    usersRes = await sb
      .from('usuarios')
      .select(USUARIOS_CORE_COLS)
      .order('full_name', { ascending: true })
      .limit(500);
  }
  if (vehsRes.error && isMissingColumnSelectError(vehsRes.error)) {
    vehiculosExtendedSelectSupported = false;
    vehsRes = await sb.from('vehiculos_documentos').select(VEHICULOS_CORE_COLS).limit(500);
  }

  if (usersRes.error) {
    console.warn('searchUsersForAdmin error:', usersRes.error.message);
    return [];
  }

  const usuarios = (usersRes.data as UsuarioRow[]) || [];
  const vehiculos = (vehsRes.data as VehiculoRow[]) || [];

  const vehByPlate = new Map<string, VehiculoRow>();
  const vehByDriver = new Map<string, VehiculoRow>();
  for (const v of vehiculos) {
    vehByPlate.set(v.plate.toUpperCase(), v);
    if (!vehByDriver.has(v.driver_uid)) {
      vehByDriver.set(v.driver_uid, v);
    }
  }

  const views = usuarios.map((u) => {
    const matchedVeh =
      (u.active_plate ? vehByPlate.get(u.active_plate.toUpperCase()) : undefined) ||
      vehByDriver.get(u.uid) ||
      null;
    const authRole = resolveAuthorityRoleSync(u, snapshot);
    return buildKycApplicationView(u, matchedVeh, authRole);
  });

  views.sort((a, b) =>
    (a.full_name || '').localeCompare(b.full_name || '', 'es', { sensitivity: 'base' })
  );

  if (!cleanSearch) {
    return views;
  }

  return views.filter((u) => {
    return (
      normalizeSearchText(u.full_name).includes(cleanSearch) ||
      normalizeSearchText(u.document_number).includes(cleanSearch) ||
      normalizeSearchText(u.phone).includes(cleanSearch) ||
      normalizeSearchText(u.email).includes(cleanSearch) ||
      normalizeSearchText(u.plate).includes(cleanSearch)
    );
  });
}

export async function promoteUserToTeamRole(params: {
  actorUid: string;
  targetUid: string;
  targetRole: TeamRole;
}): Promise<ReturnType<typeof buildKycApplicationView>> {
  const sb = getSupabaseAdmin();
  const nextRole: TeamRole = params.targetRole === 'ADMIN' ? 'ADMIN' : 'SOPORTE';

  await assertActorCanManageTarget({
    actorUid: params.actorUid,
    targetUid: params.targetUid,
    action: 'promote',
    requestedRole: nextRole,
  });

  const { data, error } = await sb
    .from('usuarios')
    .update({ role: nextRole, updated_at: new Date().toISOString() })
    .eq('uid', params.targetUid)
    .select(USUARIOS_CORE_COLS)
    .single();
  if (error || !data) {
    throw new Error(
      error?.message ||
        (nextRole === 'ADMIN'
          ? 'No se pudo ascender al usuario a Administrador Supervisor (ADMIN).'
          : 'No se pudo ascender al usuario a Moderador de Plataforma (SOPORTE).')
    );
  }
  const updatedRow = data as UsuarioRow;
  invalidateAuthorityConfigSnapshotCache();
  const [veh, authInfo] = await Promise.all([
    getVehiculoByDriverUid(params.targetUid, updatedRow.active_plate),
    getUserAuthorityRole(params.targetUid, updatedRow),
  ]);
  return buildKycApplicationView(updatedRow, veh, authInfo.authorityRole);
}

export async function promoteUserToSupportRole(
  targetUid: string,
  actorUid?: string
): Promise<ReturnType<typeof buildKycApplicationView>> {
  return promoteUserToTeamRole({
    actorUid: actorUid || targetUid,
    targetUid,
    targetRole: 'SOPORTE',
  });
}

export async function revokeTeamRole(params: {
  actorUid: string;
  targetUid: string;
}): Promise<ReturnType<typeof buildKycApplicationView>> {
  const sb = getSupabaseAdmin();
  const { targetRow } = await assertActorCanManageTarget({
    actorUid: params.actorUid,
    targetUid: params.targetUid,
    action: 'revoke',
  });

  const veh = await getVehiculoByDriverUid(params.targetUid, targetRow.active_plate);
  const nextRole: UserRole = veh ? 'both' : 'passenger';
  const { data, error } = await sb
    .from('usuarios')
    .update({ role: nextRole, updated_at: new Date().toISOString() })
    .eq('uid', params.targetUid)
    .select(USUARIOS_CORE_COLS)
    .single();
  if (error || !data) {
    throw new Error(error?.message || 'No se pudo revocar el rol administrativo.');
  }
  const updatedRow = data as UsuarioRow;
  invalidateAuthorityConfigSnapshotCache();
  return buildKycApplicationView(updatedRow, veh, 'USER');
}

export async function revokeSupportRole(targetUid: string, actorUid?: string) {
  return revokeTeamRole({ actorUid: actorUid || targetUid, targetUid });
}

export async function createDirectChatTicket(
  adminUid: string,
  adminName: string,
  targetUid: string,
  motivo: string,
  mensaje: string
): Promise<SupportTicket> {
  const sb = getSupabaseAdmin();
  const targetUser = await getUsuarioByUid(targetUid);
  if (!targetUser) {
    throw new Error('Usuario destino no encontrado.');
  }
  const insertPayload: Record<string, unknown> = {
    usuario_uid: targetUid,
    nombre: targetUser.full_name || 'Usuario',
    telefono: targetUser.phone || '',
    rol: targetUser.role || 'passenger',
    motivo: motivo || 'Chat directo con Moderador / Soporte',
    mensaje: mensaje,
    estado: 'ABIERTO',
    respuesta: mensaje,
    respuesta_admin: mensaje,
    respondido_por: adminName || adminUid,
    respondido_at: new Date().toISOString(),
  };

  let { data, error } = await sb
    .from('soporte_tickets')
    .insert(insertPayload)
    .select(getSoporteSelectCols())
    .single();

  if (error && isMissingSoporteColumnError(error)) {
    soporteExtendedSelectSupported = false;
    const { respuesta_admin: _ra, ...onlyRespuesta } = insertPayload;
    const { respuesta: _r, ...onlyRespuestaAdmin } = insertPayload;
    for (const variant of [onlyRespuesta, onlyRespuestaAdmin]) {
      const retryRes = await sb
        .from('soporte_tickets')
        .insert(variant)
        .select(SOPORTE_CORE_COLS)
        .single();
      data = retryRes.data;
      error = retryRes.error;
      if (!error && data) break;
      if (error && !isMissingSoporteColumnError(error)) break;
    }
  }

  if (error) {
    throw new Error(error.message || 'No se pudo enviar el mensaje de chat directo.');
  }

  return mapSoporteRow(data as SoporteTicketRow);
}

export interface NotificacionRow {
  id: number;
  destinatario_uid: string | null;
  remitente_uid: string;
  remitente_rol: string;
  titulo: string;
  mensaje: string;
  leida: boolean;
  created_at: string;
  updated_at: string;
}

const notificationsFallbackMap = new Map<string, MotoyaNotification>();
const notificationsReadFallbackMap = new Map<string, Set<string>>();

function markFallbackReadForUser(uid: string, notificationId: string): void {
  let set = notificationsReadFallbackMap.get(uid);
  if (!set) {
    set = new Set<string>();
    notificationsReadFallbackMap.set(uid, set);
  }
  set.add(notificationId);
}

function mapNotificacionRow(row: NotificacionRow, readGeneralIds?: Set<string>): MotoyaNotification {
  const id = String(row.id);
  const isGeneral = !row.destinatario_uid;
  const isRead = isGeneral
    ? Boolean(readGeneralIds?.has(id))
    : Boolean(row.leida) || Boolean(readGeneralIds?.has(id));
  return {
    id,
    destinatarioUid: row.destinatario_uid,
    remitenteUid: row.remitente_uid,
    remitenteRol: row.remitente_rol,
    titulo: row.titulo,
    mensaje: row.mensaje,
    leida: isRead,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isMissingNotificacionesTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as Record<string, unknown>).message || '').toLowerCase();
  const code = String((err as Record<string, unknown>).code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('notificaciones_leidas') ||
    msg.includes('notificaciones_ocultas') ||
    msg.includes('relation "public.notificaciones"')
  );
}

const notificationsHiddenFallbackMap = new Map<string, Set<string>>();

export async function listUserNotifications(uid: string): Promise<MotoyaNotification[]> {
  const sb = getSupabaseAdmin();
  const [notifRes, readRes, ocultasRes] = await Promise.all([
    sb
      .from('notificaciones')
      .select(NOTIFICACIONES_COLS)
      .or(`destinatario_uid.is.null,destinatario_uid.eq.${uid}`)
      .order('created_at', { ascending: false })
      .limit(50),
    sb
      .from('notificaciones_leidas')
      .select('notificacion_id')
      .eq('usuario_uid', uid),
    sb
      .from('notificaciones_ocultas')
      .select('notificacion_id')
      .eq('usuario_uid', uid),
  ]);

  const readIds = new Set<string>(notificationsReadFallbackMap.get(uid) || []);
  if (!readRes.error && Array.isArray(readRes.data)) {
    for (const r of readRes.data as Array<{ notificacion_id: number | string }>) {
      readIds.add(String(r.notificacion_id));
    }
  } else if (readRes.error && !isMissingNotificacionesTableError(readRes.error)) {
    console.warn('listUserNotifications read lookup error:', readRes.error.message);
  }

  const hiddenIds = new Set<string>(notificationsHiddenFallbackMap.get(uid) || []);
  if (!ocultasRes.error && Array.isArray(ocultasRes.data)) {
    for (const r of ocultasRes.data as Array<{ notificacion_id: number | string }>) {
      hiddenIds.add(String(r.notificacion_id));
    }
  }

  if (notifRes.error) {
    if (isMissingNotificacionesTableError(notifRes.error)) {
      const fallbackList: MotoyaNotification[] = [];
      for (const notif of notificationsFallbackMap.values()) {
        if ((!notif.destinatarioUid || notif.destinatarioUid === uid) && !hiddenIds.has(notif.id)) {
          fallbackList.push({
            ...notif,
            leida: notif.destinatarioUid
              ? Boolean(notif.leida) || readIds.has(notif.id)
              : readIds.has(notif.id),
          });
        }
      }
      return fallbackList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    console.warn('listUserNotifications error:', notifRes.error.message);
    return [];
  }

  const dbList = (notifRes.data || [])
    .map((row) => mapNotificacionRow(row as NotificacionRow, readIds))
    .filter((n) => !hiddenIds.has(n.id));

  for (const notif of notificationsFallbackMap.values()) {
    if (
      (!notif.destinatarioUid || notif.destinatarioUid === uid) &&
      !dbList.some((n) => n.id === notif.id) &&
      !hiddenIds.has(notif.id)
    ) {
      dbList.push({
        ...notif,
        leida: notif.destinatarioUid
          ? Boolean(notif.leida) || readIds.has(notif.id)
          : readIds.has(notif.id),
      });
    }
  }
  return dbList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function deleteNotification(notificationId: string, uid: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const numericId = Number(notificationId);
  if (Number.isFinite(numericId)) {
    const { data: existing } = await sb
      .from('notificaciones')
      .select('id, destinatario_uid')
      .eq('id', numericId)
      .maybeSingle();

    if (existing && (existing as { destinatario_uid?: string | null }).destinatario_uid) {
      if ((existing as { destinatario_uid: string }).destinatario_uid === uid) {
        await sb.from('notificaciones').delete().eq('id', numericId);
        return true;
      }
    } else {
      try {
        await sb
          .from('notificaciones_ocultas')
          .upsert(
            { notificacion_id: numericId, usuario_uid: uid, oculto_at: new Date().toISOString() },
            { onConflict: 'notificacion_id,usuario_uid', ignoreDuplicates: true }
          );
      } catch {
        // Fallback cache still hides it
      }
      let hiddenSet = notificationsHiddenFallbackMap.get(uid);
      if (!hiddenSet) {
        hiddenSet = new Set();
        notificationsHiddenFallbackMap.set(uid, hiddenSet);
      }
      hiddenSet.add(notificationId);
      return true;
    }
  }
  let hiddenSet = notificationsHiddenFallbackMap.get(uid);
  if (!hiddenSet) {
    hiddenSet = new Set();
    notificationsHiddenFallbackMap.set(uid, hiddenSet);
  }
  hiddenSet.add(notificationId);
  return true;
}

export async function deleteAllNotifications(uid: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  try {
    await sb.from('notificaciones').delete().eq('destinatario_uid', uid);
  } catch {
    // Continue hiding general announcements
  }

  const { data: generalRows } = await sb
    .from('notificaciones')
    .select('id')
    .is('destinatario_uid', null)
    .limit(200);

  let hiddenSet = notificationsHiddenFallbackMap.get(uid);
  if (!hiddenSet) {
    hiddenSet = new Set();
    notificationsHiddenFallbackMap.set(uid, hiddenSet);
  }

  for (const [id, notif] of notificationsFallbackMap.entries()) {
    if (notif.destinatarioUid === uid) {
      notificationsFallbackMap.delete(id);
    } else if (!notif.destinatarioUid) {
      hiddenSet.add(id);
    }
  }

  if (Array.isArray(generalRows) && generalRows.length > 0) {
    const upsertRows = generalRows.map((row) => {
      const idStr = String((row as { id: number }).id);
      hiddenSet!.add(idStr);
      return {
        notificacion_id: (row as { id: number }).id,
        usuario_uid: uid,
        oculto_at: new Date().toISOString(),
      };
    });
    try {
      await sb
        .from('notificaciones_ocultas')
        .upsert(upsertRows, { onConflict: 'notificacion_id,usuario_uid', ignoreDuplicates: true });
    } catch {
      // Fallback cache still hides them
    }
  }
  return true;
}

export async function markNotificationRead(notificationId: string, uid?: string): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const numericId = Number(notificationId);
  const nowIso = new Date().toISOString();

  if (Number.isFinite(numericId)) {
    const { data: existing } = await sb
      .from('notificaciones')
      .select('id, destinatario_uid')
      .eq('id', numericId)
      .maybeSingle();

    if (existing && (existing as { destinatario_uid?: string | null }).destinatario_uid) {
      const ownerUid = (existing as { destinatario_uid: string }).destinatario_uid;
      if (!uid || ownerUid === uid) {
        const { error } = await sb
          .from('notificaciones')
          .update({ leida: true, updated_at: nowIso })
          .eq('id', numericId);
        if (!error) return true;
        if (!isMissingNotificacionesTableError(error)) {
          console.warn('markNotificationRead error:', error.message);
        }
      }
    } else if (uid) {
      const { error } = await sb
        .from('notificaciones_leidas')
        .upsert(
          { notificacion_id: numericId, usuario_uid: uid, leida_at: nowIso },
          { onConflict: 'notificacion_id,usuario_uid', ignoreDuplicates: true }
        );
      if (!error) return true;
      if (isMissingNotificacionesTableError(error)) {
        markFallbackReadForUser(uid, notificationId);
        return true;
      }
      console.warn('markNotificationRead general error:', error.message);
    }
  }

  const cached = notificationsFallbackMap.get(notificationId);
  if (cached) {
    if (cached.destinatarioUid) {
      notificationsFallbackMap.set(notificationId, {
        ...cached,
        leida: true,
        updatedAt: nowIso,
      });
    } else if (uid) {
      markFallbackReadForUser(uid, notificationId);
    }
    return true;
  }
  return false;
}

export async function markAllNotificationsReadForUser(uid: string): Promise<void> {
  const sb = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  // 1. Mark all personal notifications (destinatario_uid === uid) as leida = true
  const { error: personalErr } = await sb
    .from('notificaciones')
    .update({ leida: true, updated_at: nowIso })
    .eq('destinatario_uid', uid)
    .eq('leida', false);

  if (personalErr && !isMissingNotificacionesTableError(personalErr)) {
    console.warn('markAllNotificationsReadForUser personal error:', personalErr.message);
  }

  // 2. Mark all general announcements (destinatario_uid IS NULL) as read in notificaciones_leidas
  const { data: generalRows, error: generalFetchErr } = await sb
    .from('notificaciones')
    .select('id')
    .is('destinatario_uid', null)
    .order('created_at', { ascending: false })
    .limit(100);

  if (!generalFetchErr && Array.isArray(generalRows) && generalRows.length > 0) {
    const upsertRows = generalRows.map((row) => ({
      notificacion_id: (row as { id: number }).id,
      usuario_uid: uid,
      leida_at: nowIso,
    }));

    const { error: upsertErr } = await sb
      .from('notificaciones_leidas')
      .upsert(upsertRows, { onConflict: 'notificacion_id,usuario_uid', ignoreDuplicates: true });

    if (upsertErr) {
      if (isMissingNotificacionesTableError(upsertErr)) {
        for (const row of generalRows) {
          markFallbackReadForUser(uid, String((row as { id: number }).id));
        }
      } else {
        console.warn('markAllNotificationsReadForUser general upsert error:', upsertErr.message);
      }
    }
  }

  // 3. Sync in-memory fallback notifications if present
  for (const [id, notif] of notificationsFallbackMap.entries()) {
    if (notif.destinatarioUid === uid && !notif.leida) {
      notificationsFallbackMap.set(id, { ...notif, leida: true, updatedAt: nowIso });
    } else if (!notif.destinatarioUid) {
      markFallbackReadForUser(uid, id);
    }
  }
}

export async function createNotification(payload: {
  destinatarioUid?: string | null;
  remitenteUid: string;
  remitenteRol: string;
  titulo: string;
  mensaje: string;
}): Promise<MotoyaNotification> {
  const sb = getSupabaseAdmin();
  const insertPayload = {
    destinatario_uid: payload.destinatarioUid || null,
    remitente_uid: payload.remitenteUid,
    remitente_rol: payload.remitenteRol,
    titulo: payload.titulo.trim(),
    mensaje: payload.mensaje.trim(),
    leida: false,
  };

  const { data, error } = await sb
    .from('notificaciones')
    .insert(insertPayload)
    .select(NOTIFICACIONES_COLS)
    .single();

  if (error) {
    if (isMissingNotificacionesTableError(error)) {
      const fallbackId = `local-notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fallbackObj: MotoyaNotification = {
        id: fallbackId,
        destinatarioUid: payload.destinatarioUid || null,
        remitenteUid: payload.remitenteUid,
        remitenteRol: payload.remitenteRol,
        titulo: payload.titulo.trim(),
        mensaje: payload.mensaje.trim(),
        leida: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      notificationsFallbackMap.set(fallbackId, fallbackObj);
      return fallbackObj;
    }
    throw new Error(error.message || 'No se pudo crear la notificación.');
  }

  return mapNotificacionRow(data as NotificacionRow);
}

// ============================================================================
// Lightning Goals & Challenges (metas_retos + conductor_retos_progreso)
// ============================================================================
export async function createAdminReto(params: {
  adminUid: string;
  adminRole: string;
  tipo: 'general' | 'individual';
  destinatarioUid?: string | null;
  premioTipo: string;
  premioDescripcion: string;
  plazoDias: number;
  metaViajes?: number;
}): Promise<any> {
  const sb = getSupabaseAdmin();
  const metaViajes = params.metaViajes ?? 100;
  const plazoDias = Math.max(1, Math.min(365, Math.round(params.plazoDias || 7)));

  const { data, error } = await sb
    .from('metas_retos')
    .insert({
      tipo: params.tipo,
      destinatario_uid: params.tipo === 'individual' ? params.destinatarioUid || null : null,
      premio_tipo: params.premioTipo,
      premio_descripcion: params.premioDescripcion,
      meta_viajes: metaViajes,
      plazo_dias: plazoDias,
      estado: 'ACTIVA',
      creado_por: params.adminUid,
    })
    .select(METAS_RETOS_COLS)
    .single();

  throwIfError(error, 'metas_retos.create');

  const nowMs = Date.now();
  const expiresMs = nowMs + plazoDias * 86400000;
  const inicioFormat = new Date(nowMs).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  const caducaFormat = new Date(expiresMs).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });

  const notifTitle = params.tipo === 'general' ? '🏆 ¡Nuevo Reto Relámpago Moxi (100 Viajes)!' : '🎯 ¡Nuevo Reto Individual Asignado!';
  const notifMsg = `Premio: ${params.premioDescripcion}. Inició: ${inicioFormat} · Caduca: ${caducaFormat}. Tienes ${plazoDias} días para completar 100 viajes. ¡Mucho éxito!`;

  await createNotification({
    destinatarioUid: params.tipo === 'individual' ? params.destinatarioUid : null,
    remitenteUid: params.adminUid,
    remitenteRol: params.adminRole,
    titulo: notifTitle,
    mensaje: notifMsg,
  });

  return data;
}

export async function listAdminRetos(): Promise<any[]> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('metas_retos')
    .select(METAS_RETOS_COLS)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    console.warn('listAdminRetos error:', error.message);
    return [];
  }
  return data || [];
}

function formatTimeRemaining(remainingMs: number): string {
  const totalSecs = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const minutes = Math.floor((totalSecs % 3600) / 60);

  if (days > 0) {
    return `Quedan ${days} ${days === 1 ? 'día' : 'días'} y ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
  }
  if (hours > 0) {
    return `Quedan ${hours} ${hours === 1 ? 'hora' : 'horas'} y ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
  }
  return `Quedan ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
}

export async function listActiveRetosForDriver(driverUid: string): Promise<any[]> {
  const sb = getSupabaseAdmin();
  const nowMs = Date.now();

  const { data: retos, error } = await sb
    .from('metas_retos')
    .select(METAS_RETOS_COLS)
    .eq('estado', 'ACTIVA')
    .or(`tipo.eq.general,and(tipo.eq.individual,destinatario_uid.eq.${driverUid})`)
    .order('created_at', { ascending: false });

  if (error || !retos) {
    return [];
  }

  const results = [];
  for (const reto of retos) {
    const createdMs = Date.parse(reto.created_at);
    const totalDurationMs = reto.plazo_dias * 86400000;
    const expiresMs = createdMs + totalDurationMs;
    const remainingMs = expiresMs - nowMs;
    const daysRemaining = Math.max(0, Math.ceil(remainingMs / 86400000));

    if (remainingMs <= 0) {
      await sb.from('metas_retos').update({ estado: 'EXPIRADA' }).eq('id', reto.id);
      continue;
    }

    const timeProgressPercent = Math.max(0, Math.min(100, Math.round((remainingMs / totalDurationMs) * 100)));
    const inicioFormat = new Date(createdMs).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
    const caducaFormat = new Date(expiresMs).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
    const timeRemainingText = formatTimeRemaining(remainingMs);

    let { data: prog } = await sb
      .from('conductor_retos_progreso')
      .select(RETOS_PROGRESO_COLS)
      .eq('reto_id', reto.id)
      .eq('conductor_uid', driverUid)
      .maybeSingle();

    if (!prog) {
      const { data: inserted } = await sb
        .from('conductor_retos_progreso')
        .insert({
          reto_id: reto.id,
          conductor_uid: driverUid,
          viajes_completados: 0,
          completado: false,
        })
        .select(RETOS_PROGRESO_COLS)
        .single();
      prog = inserted;
    }

    results.push({
      ...reto,
      diasRestantes: daysRemaining,
      inicio_format: inicioFormat,
      caduca_format: caducaFormat,
      time_progress_percent: timeProgressPercent,
      time_remaining_text: timeRemainingText,
      progresoConductor: {
        viajesCompletados: prog?.viajes_completados ?? 0,
        completado: Boolean(prog?.completado),
      },
    });
  }

  return results;
}

export async function incrementDriverRetoProgressOnCompletedRide(
  driverUid: string,
  driverName: string
): Promise<void> {
  const sb = getSupabaseAdmin();
  const activeRetos = await listActiveRetosForDriver(driverUid);

  for (const reto of activeRetos) {
    if (reto.estado !== 'ACTIVA') continue;
    if (reto.tipo === 'individual' && reto.destinatario_uid !== driverUid) continue;

    const { data: prog } = await sb
      .from('conductor_retos_progreso')
      .select(RETOS_PROGRESO_COLS)
      .eq('reto_id', reto.id)
      .eq('conductor_uid', driverUid)
      .maybeSingle();

    const currentViajes = (prog?.viajes_completados ?? 0) + 1;
    const isCompleted = currentViajes >= reto.meta_viajes;

    await sb.from('conductor_retos_progreso').upsert(
      {
        reto_id: reto.id,
        conductor_uid: driverUid,
        viajes_completados: currentViajes,
        completado: isCompleted,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'reto_id,conductor_uid' }
    );

    if (isCompleted && reto.tipo === 'general') {
      const { data: freshReto } = await sb
        .from('metas_retos')
        .select('estado, ganador_uid')
        .eq('id', reto.id)
        .single();

      if (freshReto && freshReto.estado === 'ACTIVA' && !freshReto.ganador_uid) {
        const nowIso = new Date().toISOString();
        await sb
          .from('metas_retos')
          .update({
            estado: 'GANADA',
            ganador_uid: driverUid,
            ganador_nombre: driverName,
            ganador_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', reto.id);

        await createNotification({
          destinatarioUid: null,
          remitenteUid: driverUid,
          remitenteRol: 'driver',
          titulo: `🏆 ¡Reto Relámpago Conquistado!`,
          mensaje: `¡El conductor ${driverName} ha ganado el reto "${reto.premio_descripcion}" completando los 100 viajes primero!`,
        });

        await applyPrizeCommissionDiscount(driverUid, reto.premio_tipo);
      }
    } else if (isCompleted && reto.tipo === 'individual') {
      const nowIso = new Date().toISOString();
      await sb
        .from('metas_retos')
        .update({
          estado: 'GANADA',
          ganador_uid: driverUid,
          ganador_nombre: driverName,
          ganador_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', reto.id);

      await applyPrizeCommissionDiscount(driverUid, reto.premio_tipo);
    }
  }
}

async function applyPrizeCommissionDiscount(driverUid: string, premioTipo: string): Promise<void> {
  const sb = getSupabaseAdmin();
  let discountPct: number | null = null;
  let daysValid = 0;

  if (premioTipo === '5_comision_3_dias' || premioTipo === '5_comision_2_dias') {
    discountPct = 5;
    daysValid = premioTipo === '5_comision_3_dias' ? 3 : 2;
  } else if (premioTipo === '0_comision_3_dias') {
    discountPct = 0;
    daysValid = 3;
  }

  if (discountPct !== null && daysValid > 0) {
    const untilDate = new Date(Date.now() + daysValid * 86400000).toISOString();
    await Promise.all([
      sb.from('usuarios').update({
        comision_especial_porcentaje: discountPct,
        comision_especial_hasta: untilDate,
      }).eq('uid', driverUid),
      sb.from('vehiculos_documentos').update({
        comision_especial_porcentaje: discountPct,
        comision_especial_hasta: untilDate,
      }).eq('driver_uid', driverUid),
    ]);
  }
}

export async function calculateCommissionForDriver(driverUid: string, totalFare: number): Promise<number> {
  const sb = getSupabaseAdmin();
  const { data } = await sb
    .from('usuarios')
    .select('comision_especial_porcentaje, comision_especial_hasta')
    .eq('uid', driverUid)
    .maybeSingle();

  if (data && data.comision_especial_porcentaje !== null && data.comision_especial_hasta) {
    const untilMs = Date.parse(data.comision_especial_hasta);
    if (Number.isFinite(untilMs) && untilMs > Date.now()) {
      const pct = Number(data.comision_especial_porcentaje);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        return Math.max(0, Math.round(totalFare * (pct / 100)));
      }
    }
  }

  return Math.max(0, Math.round(totalFare * 0.1));
}

export interface ViajeChatMessageRow {
  id: number;
  viaje_id: string;
  sender_uid: string;
  sender_role: 'passenger' | 'driver';
  sender_name: string;
  message: string;
  created_at: string;
}

export async function getViajeChatMessages(rideId: string): Promise<ViajeChatMessageRow[]> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from('viaje_chat')
    .select(VIAJE_CHAT_COLS)
    .eq('viaje_id', rideId)
    .order('created_at', { ascending: true });
  if (error) {
    throw new Error(`Error al consultar chat del viaje: ${error.message}`);
  }
  return (data || []) as ViajeChatMessageRow[];
}

export async function sendViajeChatMessage(
  rideId: string,
  senderUid: string,
  senderRole: 'passenger' | 'driver',
  senderName: string,
  message: string
): Promise<ViajeChatMessageRow> {
  const admin = getSupabaseAdmin();
  const cleanMsg = (message || '').trim().slice(0, 300);
  if (!cleanMsg) {
    throw new Error('El mensaje no puede estar vacío.');
  }

  const { data: rideRow, error: rideErr } = await admin
    .from('viajes')
    .select('ride_id, status, passenger_uid, driver_uid, passenger_name, driver_name')
    .eq('ride_id', rideId)
    .single();

  if (rideErr || !rideRow) {
    throw new Error('Viaje no encontrado.');
  }
  if (rideRow.passenger_uid !== senderUid && rideRow.driver_uid !== senderUid) {
    throw new Error('No perteneces a este viaje.');
  }
  if (senderRole === 'driver' && rideRow.driver_uid !== senderUid) {
    throw new Error('No tienes rol de conductor en este viaje.');
  }
  if (senderRole === 'passenger' && rideRow.passenger_uid !== senderUid) {
    throw new Error('No tienes rol de pasajero en este viaje.');
  }
  if (rideRow.status !== 'active') {
    throw new Error('El chat está cerrado porque el viaje ha finalizado o fue cancelado.');
  }

  const resolvedSenderName =
    (senderRole === 'driver' ? rideRow.driver_name : rideRow.passenger_name) ||
    senderName ||
    (senderRole === 'driver' ? 'Conductor' : 'Pasajero');

  const { data, error } = await admin
    .from('viaje_chat')
    .insert({
      viaje_id: rideId,
      sender_uid: senderUid,
      sender_role: senderRole,
      sender_name: resolvedSenderName.slice(0, 80),
      message: cleanMsg,
    })
    .select(VIAJE_CHAT_COLS)
    .single();

  if (error || !data) {
    throw new Error(`No se pudo enviar el mensaje: ${error?.message || 'Error desconocido'}`);
  }

  const recipientUid =
    senderRole === 'driver' ? rideRow.passenger_uid : rideRow.driver_uid;
  if (recipientUid) {
    const senderLabel =
      senderRole === 'driver' ? 'Mensaje de tu conductor' : 'Mensaje de tu pasajero';
    void createNotification({
      destinatarioUid: recipientUid,
      remitenteUid: senderUid,
      remitenteRol: senderRole === 'driver' ? 'CONDUCTOR' : 'PASAJERO',
      titulo: `${senderLabel} · ${resolvedSenderName.slice(0, 40)}`,
      mensaje: cleanMsg,
    }).catch(() => undefined);
  }

  return data as ViajeChatMessageRow;
}

export interface DeleteUsuarioCompletoResult {
  deletedUid: string;
  removedFilesCount: number;
}

export async function deleteUsuarioCompletoAdmin(
  targetUid: string
): Promise<DeleteUsuarioCompletoResult> {
  const cleanUid = (targetUid || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    const err = new Error('UID de usuario inválido.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const sb = getSupabaseAdmin();
  const pathsToRemove = new Set<string>();

  const addIfSafePath = (rawPath?: string | null) => {
    const p = typeof rawPath === 'string' ? rawPath.trim().replace(/^\/+/, '') : '';
    if (!p || p.includes('..') || p.includes('\\')) return;
    const isScopedUserFile =
      p.startsWith(`${cleanUid}/`) ||
      p.startsWith(`kyc/${cleanUid}/`) ||
      p === `_status/${cleanUid}.json` ||
      p === `_auth/${cleanUid}.json`;
    if (isScopedUserFile) {
      pathsToRemove.add(p);
    }
  };

  // 1. Collect paths from usuarios row + fallback map
  try {
    const userRow = await getUsuarioByUid(cleanUid);
    if (userRow) {
      const r = userRow as unknown as Record<string, unknown>;
      addIfSafePath(r.foto_perfil_path as string | null);
      addIfSafePath(r.cedula_frente_path as string | null);
      addIfSafePath(r.selfie_con_cedula_path as string | null);
    }
  } catch {
    // Proceed with prefix listing and RPC deletion
  }

  const extraFallback = userExtraPathFallbackMap.get(cleanUid);
  if (extraFallback) {
    addIfSafePath(extraFallback.cedulaFrentePath);
    addIfSafePath(extraFallback.selfieWithIdPath);
    addIfSafePath(extraFallback.platePhotoPath);
  }

  // 2. Collect paths from vehiculos_documentos rows for this driver
  try {
    const { data: vehRows } = await sb
      .from('vehiculos_documentos')
      .select(
        'cedula_frente_path, cedula_reverso_path, licencia_path, soat_path, tarjeta_propiedad_path, selfie_con_cedula_path, plate_photo_path'
      )
      .eq('driver_uid', cleanUid);
    if (Array.isArray(vehRows)) {
      for (const row of vehRows as Array<Record<string, unknown>>) {
        addIfSafePath(row.cedula_frente_path as string | null);
        addIfSafePath(row.cedula_reverso_path as string | null);
        addIfSafePath(row.licencia_path as string | null);
        addIfSafePath(row.soat_path as string | null);
        addIfSafePath(row.tarjeta_propiedad_path as string | null);
        addIfSafePath(row.selfie_con_cedula_path as string | null);
        addIfSafePath(row.plate_photo_path as string | null);
      }
    }
  } catch {
    // Continue gracefully if vehicle lookup fails
  }

  // 3. List any files stored under user prefixes in kyc-documentos bucket
  for (const prefix of [cleanUid, `kyc/${cleanUid}`]) {
    try {
      const { data: files } = await sb.storage.from(KYC_BUCKET_NAME).list(prefix, { limit: 200 });
      if (Array.isArray(files)) {
        for (const f of files) {
          if (f?.name && f.id !== null) {
            addIfSafePath(`${prefix}/${f.name}`);
          }
        }
      }
    } catch {
      // Ignore missing folder errors
    }
  }

  // Also remove fallback JSON files if present
  addIfSafePath(`_status/${cleanUid}.json`);
  addIfSafePath(`_auth/${cleanUid}.json`);

  // 4. Delete files from Storage (in chunks of 100) before/alongside RPC
  let removedFilesCount = 0;
  const allPaths = Array.from(pathsToRemove);
  for (let i = 0; i < allPaths.length; i += 100) {
    const chunk = allPaths.slice(i, i + 100);
    if (chunk.length === 0) continue;
    try {
      const { data: removed, error: storageErr } = await sb.storage
        .from(KYC_BUCKET_NAME)
        .remove(chunk);
      if (!storageErr && Array.isArray(removed)) {
        removedFilesCount += removed.length;
      } else if (storageErr) {
        console.warn('Storage cleanup warning for deleted user:', storageErr.message);
      }
    } catch (err) {
      console.warn('Storage cleanup exception for deleted user:', err);
    }
  }

  // 5. Call Supabase RPC eliminar_usuario_completo
  const { error: rpcError } = await sb.rpc('eliminar_usuario_completo', {
    usuario_id_objetivo: cleanUid,
  });
  if (rpcError) {
    throw new Error(
      rpcError.message || 'No se pudo ejecutar eliminar_usuario_completo en Supabase.'
    );
  }

  // 6. Clear per-user in-memory fallback maps
  provisionalPermissionFallbackMap.delete(cleanUid);
  actualizadoParaRevisionFallbackMap.delete(cleanUid);
  pendingReviewDocsFallbackMap.delete(cleanUid);
  userStorageDocFallbackMap.delete(cleanUid);
  userExtraPathFallbackMap.delete(cleanUid);
  splitStatusFallbackMap.delete(cleanUid);
  vehiculoRuntimeMap.delete(cleanUid);

  return {
    deletedUid: cleanUid,
    removedFilesCount,
  };
}

export async function admitirUsuarioAdmin(params: {
  targetUid: string;
  reviewerEmail: string;
}) {
  const cleanUid = (params.targetUid || '').trim();
  const sb = getSupabaseAdmin();
  const existing = await getUsuarioByUid(cleanUid);
  if (!existing) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const basePayload: Record<string, unknown> = {
    verificado_admin: true,
    estado_documentos: 'aprobado',
    account_status: 'APROBADO',
    rejection_reason: '',
    reviewed_by: params.reviewerEmail,
    reviewed_at: nowIso,
    updated_at: nowIso,
  };

  let includeSplitStatusCols = true;
  let includeProvCol = true;
  let includeReviewFlagCol = true;
  let includePendingReviewCol = true;
  let includeUsuarioAliasCols = usuariosAliasColsSupported;
  const computedEsConductor = resolveEsConductorFlag(
    { ...existing, estado_conductor: 'APROBADO' },
    false
  );

  const attemptUpdate = async () => {
    const payload: Record<string, unknown> = { ...basePayload };
    if (includeSplitStatusCols) {
      payload.estado_pasajero = 'ACTIVO';
      payload.estado_conductor = 'APROBADO';
    }
    if (includeProvCol) {
      payload.permiso_provisional_hasta = null;
    }
    if (includeReviewFlagCol) {
      payload.actualizado_para_revision = false;
    }
    if (includePendingReviewCol) {
      payload.documentos_en_revision = [];
    }
    if (includeUsuarioAliasCols) {
      payload.estado_verificacion = 'APROBADO';
      payload.es_conductor = computedEsConductor;
    }
    return sb.from('usuarios').update(payload).eq('uid', cleanUid).select(USUARIOS_CORE_COLS).single();
  };

  let res = await attemptUpdate();
  for (let retry = 0; retry < 6 && res.error; retry += 1) {
    let handled = false;
    if (isMissingUsuarioAliasColError(res.error) && includeUsuarioAliasCols) {
      includeUsuarioAliasCols = false;
      usuariosAliasColsSupported = false;
      handled = true;
    }
    if (isMissingSplitStatusColumnError(res.error) && includeSplitStatusCols) {
      includeSplitStatusCols = false;
      handled = true;
    }
    if (isMissingProvisionalColumnError(res.error) && includeProvCol) {
      includeProvCol = false;
      handled = true;
    }
    if (isMissingKycExtraColumnError(res.error) && includeReviewFlagCol) {
      includeReviewFlagCol = false;
      handled = true;
    }
    if (isMissingPendingReviewColError(res.error) && includePendingReviewCol) {
      includePendingReviewCol = false;
      handled = true;
    }
    if (!handled) break;
    res = await attemptUpdate();
  }

  throwIfError(res.error, 'admin.admitirUsuario');

  provisionalPermissionFallbackMap.set(cleanUid, null);
  actualizadoParaRevisionFallbackMap.set(cleanUid, false);
  pendingReviewDocsFallbackMap.set(cleanUid, []);
  await saveSplitStatusFallback(cleanUid, 'ACTIVO', 'APROBADO');

  // Keep vehicle verification status synced if user has a vehicle
  await sb
    .from('vehiculos_documentos')
    .update({ verification_status: 'APROBADO', updated_at: nowIso })
    .eq('driver_uid', cleanUid);

  const refreshedUser = await getUsuarioByUid(cleanUid);
  const refreshedVeh = await getVehiculoByDriverUid(cleanUid, refreshedUser?.active_plate);
  const finalUser: UsuarioRow = {
    ...(refreshedUser || sanitizeUsuarioRow(res.data as UsuarioRow)),
    verificado_admin: true,
    estado_documentos: 'aprobado',
    account_status: 'APROBADO',
    estado_verificacion: 'APROBADO',
    es_conductor: resolveEsConductorFlag(
      { ...(refreshedUser || existing), estado_conductor: 'APROBADO' },
      Boolean(refreshedVeh)
    ),
    estado_pasajero: 'ACTIVO',
    estado_conductor: 'APROBADO',
  };
  const authSnapshot = await getAuthorityConfigSnapshot();
  const authRole = resolveAuthorityRoleSync(finalUser, authSnapshot);
  return buildKycApplicationView(finalUser, refreshedVeh, authRole);
}

export async function desbloquearYRestaurarUsuarioAdmin(params: {
  targetUid: string;
  reviewerEmail: string;
}) {
  const cleanUid = (params.targetUid || '').trim();
  const sb = getSupabaseAdmin();
  const existing = await getUsuarioByUid(cleanUid);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const unblockReason = 'Desbloqueado y reiniciado a 2.0 estrellas por el administrador';
  const candidates: Array<Record<string, unknown>> = [
    {
      bloqueado: false,
      is_blocked: false,
      account_status: 'APROBADO',
      estado_pasajero: 'ACTIVO',
      estado_conductor:
        existing.role === 'driver' || existing.role === 'both' ? 'APROBADO' : existing.estado_conductor,
      rating_avg: 2.0,
      calificacion_promedio: 2.0,
      rejection_reason: unblockReason,
      reviewed_by: params.reviewerEmail,
      reviewed_at: nowIso,
      updated_at: nowIso,
    },
    {
      bloqueado: false,
      account_status: 'APROBADO',
      estado_pasajero: 'ACTIVO',
      estado_conductor:
        existing.role === 'driver' || existing.role === 'both' ? 'APROBADO' : existing.estado_conductor,
      rating_avg: 2.0,
      calificacion_promedio: 2.0,
      rejection_reason: unblockReason,
      reviewed_by: params.reviewerEmail,
      reviewed_at: nowIso,
      updated_at: nowIso,
    },
    {
      is_blocked: false,
      account_status: 'APROBADO',
      estado_pasajero: 'ACTIVO',
      estado_conductor:
        existing.role === 'driver' || existing.role === 'both' ? 'APROBADO' : existing.estado_conductor,
      rating_avg: 2.0,
      calificacion_promedio: 2.0,
      rejection_reason: unblockReason,
      reviewed_by: params.reviewerEmail,
      reviewed_at: nowIso,
      updated_at: nowIso,
    },
    {
      account_status: 'APROBADO',
      rating_avg: 2.0,
      calificacion_promedio: 2.0,
      rejection_reason: unblockReason,
      reviewed_by: params.reviewerEmail,
      reviewed_at: nowIso,
      updated_at: nowIso,
    },
    {
      account_status: 'APROBADO',
      rating_avg: 2.0,
      rejection_reason: unblockReason,
      reviewed_by: params.reviewerEmail,
      reviewed_at: nowIso,
      updated_at: nowIso,
    },
  ];

  let updatedUser: UsuarioRow | null = null;
  let lastErrorMsg = '';
  for (const candidate of candidates) {
    const { data, error } = await sb
      .from('usuarios')
      .update(candidate)
      .eq('uid', cleanUid)
      .select(USUARIOS_CORE_COLS)
      .single();
    if (!error && data) {
      updatedUser = data as UsuarioRow;
      break;
    }
    lastErrorMsg = error?.message || lastErrorMsg;
    if (error && !isMissingColumnSelectError(error) && !isMissingUsuarioRatingColError(error)) {
      throw new Error(error.message || 'No se pudo desbloquear el usuario.');
    }
  }

  if (!updatedUser) {
    throw new Error(lastErrorMsg || 'No se pudo desbloquear el usuario.');
  }

  await sb
    .from('vehiculos_documentos')
    .update({
      is_blocked: false,
      verification_status: 'APROBADO',
      rating_avg: 2.0,
      updated_at: nowIso,
    })
    .eq('driver_uid', cleanUid);

  try {
    await createNotification({
      destinatarioUid: cleanUid,
      remitenteUid: 'system',
      remitenteRol: 'ADMIN',
      titulo: 'Cuenta desbloqueada por el Administrador',
      mensaje:
        'Tu cuenta fue desbloqueada y tu calificación promedio quedó en 2.0 estrellas (semáforo rojo). Cuida tus calificaciones: si vuelves a bajar a 1 estrella, el sistema volverá a suspenderte automáticamente.',
    });
  } catch {
    // Ignore non-critical notification write failure
  }

  const veh = await getVehiculoByDriverUid(cleanUid, existing.active_plate);
  const authInfo = await getUserAuthorityRole(cleanUid);
  return buildKycApplicationView(updatedUser, veh, authInfo.authorityRole);
}






