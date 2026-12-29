export interface AppTimestamp {
  toDate: () => Date;
  toMillis: () => number;
}
type Timestamp = AppTimestamp;

export const APP_VERSION = 'v1.0.2';

export type UserRole =
  | 'passenger'
  | 'driver'
  | 'both'
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'SOPORTE'
  | 'MODERADOR'
  | 'COORDINADOR';
export type AccountStatus =
  | 'PENDIENTE_VERIFICACION'
  | 'PENDIENTE_CON_PERMISO'
  | 'PENDIENTE_SIN_PERMISO'
  | 'APROBADO'
  | 'RECHAZADO';
export type PassengerAccountStatus = 'ACTIVO' | 'BLOQUEADO';
export type DriverAccountStatus = 'APROBADO' | 'PENDIENTE_DOCUMENTOS' | 'BLOQUEADO_CONDUCTOR';
export type KycDocType =
  | 'profile_live'
  | 'cedula_front'
  | 'cedula_back'
  | 'driver_license'
  | 'soat'
  | 'property_card'
  | 'selfie_with_id'
  | 'plate_photo'
  | 'vehicle_photo';
export type RideStatus = 'active' | 'completed' | 'cancelled';
export type EndedBy = 'none' | 'passenger' | 'driver';
export type DriverServiceStatus = 'DESCONECTADO' | 'DISPONIBLE' | 'OCUPADO_EN_VIAJE';
export type RideOriginMode = 'street_taxi' | 'map_dispatch';
export type VehicleType = 'moto' | 'taxi' | 'carro';

export const VEHICLE_TYPE_META: Record<
  VehicleType,
  {
    type: VehicleType;
    label: string;
    pluralLabel: string;
    defaultBrand: string;
    defaultModel: string;
    defaultColor: string;
    plateHint: string;
    emoji: string;
  }
> = {
  moto: {
    type: 'moto',
    label: 'Moto',
    pluralLabel: 'Motos',
    defaultBrand: 'Yamaha',
    defaultModel: 'FZ 150',
    defaultColor: 'Negro',
    plateHint: 'Ej. ABC12D',
    emoji: '🏍️',
  },
  taxi: {
    type: 'taxi',
    label: 'Taxi',
    pluralLabel: 'Taxis',
    defaultBrand: 'Hyundai',
    defaultModel: 'Grand i10 Taxi',
    defaultColor: 'Amarillo',
    plateHint: 'Ej. ABC123',
    emoji: '🚕',
  },
  carro: {
    type: 'carro',
    label: 'Carro',
    pluralLabel: 'Carros',
    defaultBrand: 'Chevrolet',
    defaultModel: 'Spark GT',
    defaultColor: 'Gris',
    plateHint: 'Ej. ABC123',
    emoji: '🚗',
  },
};

export function resolveVehicleType(input?: {
  vehicleType?: unknown;
  motoBrand?: string | null;
  motoModel?: string | null;
  motoColor?: string | null;
  plate?: string | null;
} | null): VehicleType {
  if (!input) return 'moto';
  const rawType = typeof input.vehicleType === 'string' ? input.vehicleType.trim().toLowerCase() : '';
  if (rawType === 'moto' || rawType === 'taxi' || rawType === 'carro') {
    return rawType;
  }
  const combined = `${input.motoModel || ''} ${input.motoBrand || ''}`.toLowerCase();
  if (/\btaxi\b|zapatico|atento|grand i10 taxi|picanto taxi/.test(combined)) {
    return 'taxi';
  }
  if (
    /\b(carro|autom[oó]vil|sed[aá]n|camioneta|suv|spark|aveo|sail|onix|logan|sandero|kwid|march|versa|picanto|rio|mazda|renault|kia)\b/.test(
      combined
    )
  ) {
    return 'carro';
  }
  const cleanPlate = (input.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z]{3}[0-9]{2}[A-Z]$/.test(cleanPlate)) {
    return 'moto';
  }
  if (/^[A-Z]{3}[0-9]{3}$/.test(cleanPlate)) {
    const color = (input.motoColor || '').toLowerCase();
    return color.includes('amarillo') ? 'taxi' : 'carro';
  }
  return 'moto';
}

export const KYC_DOC_LABELS: Record<KycDocType, string> = {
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

export interface VehicleDossierRecord {
  plate: string;
  vehicleType: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  verificationStatus: AccountStatus;
  isAvailable: boolean;
  isBlocked: boolean;
  isActivePlate: boolean;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  licenciaVencimiento?: string | null;
  fotoVehiculoPath?: string;
  docs: {
    vehicle_photo?: string;
    plate_photo?: string;
    property_card?: string;
    soat?: string;
    driver_license?: string;
  };
  docPaths?: {
    vehicle_photo?: string;
    plate_photo?: string;
    property_card?: string;
    soat?: string;
    driver_license?: string;
  };
}

export const PASSENGER_KYC_DOC_ORDER: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
];

export interface KycStorageFileEntry {
  name: string;
  path: string;
  docType: KycDocType | null;
  label: string;
  signedUrl: string;
  updatedAt?: string | null;
}

export const DRIVER_KYC_DOC_ORDER: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
  'driver_license',
  'property_card',
  'selfie_with_id',
];

export function getRequiredKycDocsForRole(role?: UserRole | string | null): readonly KycDocType[] {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'driver' || normalized === 'both'
    ? DRIVER_KYC_DOC_ORDER
    : PASSENGER_KYC_DOC_ORDER;
}

export const PLATFORM_FEE_RATE = 0.1;
export const DEFAULT_WOMPI_CUTOFF_COP = 60000;
export const BLOCK_THRESHOLD_COP = DEFAULT_WOMPI_CUTOFF_COP;
export const PAYMENT_GATEWAY_CHANNEL = 'WOMPI-NEQUI';
export const WOMPI_PAYMENT_LINK_URL = 'https://checkout.wompi.co/l/VPOS_I7LJ4N';

export type TariffSchemeKey = 'moto' | 'carro_taxi';

export interface TariffSchemeConfig {
  minimumFare: number;
  baseFare: number;
  ratePerKm: number;
  ratePerMinute: number;
  nightSurcharge: number;
}

export const DEFAULT_MOTO_TARIFF: TariffSchemeConfig = {
  minimumFare: 5500,
  baseFare: 2500,
  ratePerKm: 450,
  ratePerMinute: 150,
  nightSurcharge: 1500,
};

export const DEFAULT_CAR_TAXI_TARIFF: TariffSchemeConfig = {
  minimumFare: 10000,
  baseFare: 4500,
  ratePerKm: 1100,
  ratePerMinute: 300,
  nightSurcharge: 3000,
};

export interface OfficialTariffConfig {
  baseFare: number;
  ratePerMinute: number;
  ratePerKm: number;
  minimumFare: number;
  nightSurcharge: number;
  motoTariff: TariffSchemeConfig;
  carTaxiTariff: TariffSchemeConfig;
  wompiCutoffCop: number;
  minimumFiveMinFare: number;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_OFFICIAL_TARIFF: OfficialTariffConfig = {
  baseFare: DEFAULT_MOTO_TARIFF.baseFare,
  ratePerMinute: DEFAULT_MOTO_TARIFF.ratePerMinute,
  ratePerKm: DEFAULT_MOTO_TARIFF.ratePerKm,
  minimumFare: DEFAULT_MOTO_TARIFF.minimumFare,
  nightSurcharge: DEFAULT_MOTO_TARIFF.nightSurcharge,
  motoTariff: { ...DEFAULT_MOTO_TARIFF },
  carTaxiTariff: { ...DEFAULT_CAR_TAXI_TARIFF },
  wompiCutoffCop: DEFAULT_WOMPI_CUTOFF_COP,
  minimumFiveMinFare: DEFAULT_MOTO_TARIFF.minimumFare,
  updatedAt: '',
  updatedBy: 'Moxi Oficial',
};

export function getTariffSchemeKey(vehicleType?: VehicleType | string | null): TariffSchemeKey {
  const clean = typeof vehicleType === 'string' ? vehicleType.trim().toLowerCase() : '';
  return clean === 'carro' || clean === 'taxi' ? 'carro_taxi' : 'moto';
}

export function getTariffForVehicle(
  tariff?: Partial<OfficialTariffConfig> | null,
  vehicleType?: VehicleType | string | null
): TariffSchemeConfig {
  const schemeKey = getTariffSchemeKey(vehicleType);
  if (schemeKey === 'carro_taxi') {
    const raw = tariff?.carTaxiTariff;
    return {
      minimumFare: Number.isFinite(Number(raw?.minimumFare))
        ? Number(raw!.minimumFare)
        : DEFAULT_CAR_TAXI_TARIFF.minimumFare,
      baseFare: Number.isFinite(Number(raw?.baseFare))
        ? Number(raw!.baseFare)
        : DEFAULT_CAR_TAXI_TARIFF.baseFare,
      ratePerKm: Number.isFinite(Number(raw?.ratePerKm))
        ? Number(raw!.ratePerKm)
        : DEFAULT_CAR_TAXI_TARIFF.ratePerKm,
      ratePerMinute: Number.isFinite(Number(raw?.ratePerMinute))
        ? Number(raw!.ratePerMinute)
        : DEFAULT_CAR_TAXI_TARIFF.ratePerMinute,
      nightSurcharge: Number.isFinite(Number(raw?.nightSurcharge))
        ? Number(raw!.nightSurcharge)
        : DEFAULT_CAR_TAXI_TARIFF.nightSurcharge,
    };
  }

  const rawMoto = tariff?.motoTariff;
  return {
    minimumFare: Number.isFinite(Number(rawMoto?.minimumFare ?? tariff?.minimumFare))
      ? Number(rawMoto?.minimumFare ?? tariff?.minimumFare)
      : DEFAULT_MOTO_TARIFF.minimumFare,
    baseFare: Number.isFinite(Number(rawMoto?.baseFare ?? tariff?.baseFare))
      ? Number(rawMoto?.baseFare ?? tariff?.baseFare)
      : DEFAULT_MOTO_TARIFF.baseFare,
    ratePerKm: Number.isFinite(Number(rawMoto?.ratePerKm ?? tariff?.ratePerKm))
      ? Number(rawMoto?.ratePerKm ?? tariff?.ratePerKm)
      : DEFAULT_MOTO_TARIFF.ratePerKm,
    ratePerMinute: Number.isFinite(Number(rawMoto?.ratePerMinute ?? tariff?.ratePerMinute))
      ? Number(rawMoto?.ratePerMinute ?? tariff?.ratePerMinute)
      : DEFAULT_MOTO_TARIFF.ratePerMinute,
    nightSurcharge: Number.isFinite(Number(rawMoto?.nightSurcharge ?? tariff?.nightSurcharge))
      ? Number(rawMoto?.nightSurcharge ?? tariff?.nightSurcharge)
      : DEFAULT_MOTO_TARIFF.nightSurcharge,
  };
}

// Synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  UID_REGEX: /^[a-zA-Z0-9_-]+$/,
  UID_MAX: 128,
  PLATE_REGEX: /^[A-Z0-9]{5,8}$/,
  ACTIVE_PLATE_REGEX: /^$|^[A-Z0-9]{5,8}$/,
  PLATE_MIN: 5,
  PLATE_MAX: 8,
  NAME_MIN: 2,
  NAME_MAX: 80,
  EMAIL_MAX: 120,
  PHONE_REGEX: /^[0-9+\-()\s]+$/,
  PHONE_MIN: 7,
  PHONE_MAX: 20,
  DOC_REGEX: /^[a-zA-Z0-9-]+$/,
  DOC_MIN: 5,
  DOC_MAX: 25,
  CITY_MIN: 2,
  CITY_MAX: 50,
  PHOTO_MAX: 500,
  BADGE_REGEX: /^[A-Z0-9-]+$/,
  BADGE_MIN: 4,
  BADGE_MAX: 20,
  BRAND_MIN: 2,
  BRAND_MAX: 40,
  MODEL_MIN: 2,
  MODEL_MAX: 50,
  COLOR_MIN: 2,
  COLOR_MAX: 30,
  NOTE_MAX: 140,
  COMMENT_MAX: 240,
  REF_CODE_REGEX: /^[a-zA-Z0-9-]+$/,
  REF_CODE_MIN: 4,
  REF_CODE_MAX: 40,
  MIN_FARE_MIN: 1000,
  MIN_FARE_MAX: 100000,
  BASE_FARE_MIN: 500,
  BASE_FARE_MAX: 50000,
  RATE_PER_MIN_MIN: 100,
  RATE_PER_MIN_MAX: 10000,
  RATE_PER_KM_MIN: 100,
  RATE_PER_KM_MAX: 20000,
  SURCHARGE_MIN: 0,
  SURCHARGE_MAX: 50000,
  WOMPI_CUTOFF_MIN: 0,
  WOMPI_CUTOFF_MAX: 5000000,
  REJECTION_REASON_MAX: 240,
} as const;

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  documentNumber: string;
  city: string;
  role: UserRole;
  activePlate: string;
  soatVencimiento?: string | null;
  tecnoVencimiento?: string | null;
  licenciaVencimiento?: string | null;
  photoUrl: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  phoneVerified: boolean;
  accountStatus: AccountStatus;
  estadoVerificacion?: AccountStatus | string | null;
  esConductor?: boolean;
  verificadoAdmin?: boolean | null;
  estadoDocumentos?: string | null;
  passengerStatus?: PassengerAccountStatus;
  driverStatus?: DriverAccountStatus;
  permisoProvisionalHasta?: string | null;
  rejectionReason: string;
  submittedDocs?: KycDocType[];
  missingDocs?: KycDocType[];
  pendingReviewDocs?: KycDocType[];
  actualizadoParaRevision?: boolean;
  aceptoTerminos?: boolean;
  fechaAceptacionTerminos?: string | null;
  ratingAvg?: number;
  totalReviews?: number;
  totalCompletedRides?: number;
  isBlocked?: boolean;
  bloqueado?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface MotorcyclePlate {
  plate: string;
  driverUid: string;
  driverName: string;
  driverPhoto: string;
  driverBadgeCode: string;
  vehicleType?: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  city: string;
  baseFare: number;
  ratePerMinute: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  isAvailable: boolean;
  serviceStatus?: DriverServiceStatus;
  currentLat?: number | null;
  currentLng?: number | null;
  distanceMeters?: number | null;
  gpsUpdatedAt?: string | null;
  ratingAvg: number;
  totalRides: number;
  unsettledGross: number;
  unsettledCommission: number;
  totalPaidCommission: number;
  prepaidCredit: number;
  isBlocked: boolean;
  verificationStatus: AccountStatus;
  permisoProvisionalHasta?: string | null;
  lastRideId: string;
  lastPaymentId: string;
  submittedDocs?: KycDocType[];
  missingDocs?: KycDocType[];
  licenciaConduccionUrl?: string | null;
  licenciaVencimiento?: string | null;
  soatVencimiento?: string | null;
  tecnomecanicaVencimiento?: string | null;
  fotoVehiculoPath?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type LicenseExpirationState = 'missing' | 'expired' | 'expiring_soon' | 'active';

export interface LicenseExpirationStatus {
  state: LicenseExpirationState;
  dateIso: string | null;
  daysRemaining: number | null;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

function getBogotaTodayIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC date string
  }
  return new Date().toISOString().slice(0, 10);
}

export function normalizeLicenseDateIso(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [yStr, mStr, dStr] = trimmed.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return trimmed;
}

export function evaluateLicenseExpiration(dateIso?: string | null): LicenseExpirationStatus {
  const clean = normalizeLicenseDateIso(dateIso);
  if (!clean) {
    return {
      state: 'missing',
      dateIso: null,
      daysRemaining: null,
      label: 'Sin fecha registrada',
      shortLabel: 'Sin fecha',
      badgeClass: 'bg-slate-100 border-slate-300 text-slate-700',
    };
  }
  const todayIso = getBogotaTodayIso();
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = clean.split('-').map(Number);
  const diffMs = Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td);
  const daysRemaining = Math.round(diffMs / 86_400_000);

  if (daysRemaining < 0) {
    return {
      state: 'expired',
      dateIso: clean,
      daysRemaining,
      label: `VENCIDA · Requiere renovación (${clean})`,
      shortLabel: 'VENCIDA',
      badgeClass: 'bg-red-100 border-red-400 text-red-900',
    };
  }
  if (daysRemaining <= 30) {
    return {
      state: 'expiring_soon',
      dateIso: clean,
      daysRemaining,
      label: `Próxima a vencer (${daysRemaining} d) · ${clean}`,
      shortLabel: `Vence en ${daysRemaining} d`,
      badgeClass: 'bg-amber-100 border-amber-400 text-amber-950',
    };
  }
  return {
    state: 'active',
    dateIso: clean,
    daysRemaining,
    label: `Activa · Vence ${clean}`,
    shortLabel: `Activa (${clean})`,
    badgeClass: 'bg-emerald-100 border-emerald-400 text-emerald-900',
  };
}

export function evaluateDocumentExpiration(
  dateIso?: string | null,
  docName = 'Documento'
): LicenseExpirationStatus {
  const clean = normalizeLicenseDateIso(dateIso);
  if (!clean) {
    return {
      state: 'missing',
      dateIso: null,
      daysRemaining: null,
      label: 'Sin fecha registrada',
      shortLabel: 'Sin fecha',
      badgeClass: 'bg-slate-100 border-slate-300 text-slate-700',
    };
  }
  const todayIso = getBogotaTodayIso();
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = clean.split('-').map(Number);
  const diffMs = Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td);
  const daysRemaining = Math.round(diffMs / 86_400_000);

  if (daysRemaining < 0) {
    return {
      state: 'expired',
      dateIso: clean,
      daysRemaining,
      label: `${docName} VENCIDO (${clean})`,
      shortLabel: `VENCIDO · ${clean}`,
      badgeClass: 'bg-red-100 border-red-400 text-red-900',
    };
  }
  return {
    state: 'active',
    dateIso: clean,
    daysRemaining,
    label: `${docName} Vigente · Vence ${clean}`,
    shortLabel: `Vigente · ${clean}`,
    badgeClass: 'bg-emerald-100 border-emerald-400 text-emerald-900',
  };
}

export interface MeetupSignalPreset {
  id: string;
  hex: string;
  label: string;
  textColor: string;
}

export const MEETUP_SIGNAL_COLORS: readonly MeetupSignalPreset[] = [
  { id: 'amarillo', hex: '#FACC15', label: 'Amarillo Moxi', textColor: '#111827' },
  { id: 'negro', hex: '#111827', label: 'Negro Carbón', textColor: '#FACC15' },
  { id: 'blanco', hex: '#FFFFFF', label: 'Blanco Puro', textColor: '#111827' },
  { id: 'verde', hex: '#00D084', label: 'Verde Señal', textColor: '#111827' },
  { id: 'naranja', hex: '#FF8A00', label: 'Naranja Vivo', textColor: '#111827' },
  { id: 'fucsia', hex: '#FF2E63', label: 'Fucsia Señal', textColor: '#FFFFFF' },
];

export function getMeetupSignalPreset(hex?: string): MeetupSignalPreset {
  const clean = (hex || '').trim().toUpperCase();
  return (
    MEETUP_SIGNAL_COLORS.find((preset) => preset.hex.toUpperCase() === clean) ||
    MEETUP_SIGNAL_COLORS[0]
  );
}

export type RideMovementState =
  | 'NORMAL'
  | 'EN_MOVIMIENTO_CONJUNTO'
  | 'DETENIDO_PERMITIDO';

export interface RideGpsSnapshot {
  movementState: RideMovementState;
  cancelBlockedByMovement: boolean;
  pairDistanceMeters: number | null;
  passengerSpeedKmh: number | null;
  driverSpeedKmh: number | null;
  passengerLastUpdateAt: string | null;
  driverLastUpdateAt: string | null;
  stationarySince: string | null;
  stationaryElapsedSeconds: number;
  stationaryRemainingSeconds: number;
  accumulatedDistanceMeters?: number;
  driverLat?: number | null;
  driverLng?: number | null;
}

export interface DemandHeatmapZone {
  zoneId: string;
  approxLat: number;
  approxLng: number;
  radiusMeters: number;
  waitingCount: number;
  distanceMeters: number | null;
  label: string;
  offsetAngleDeg: number;
  relativeRadiusRatio: number;
}

export interface DemandRadarSummary {
  totalWaitingNearby: number;
  radiusKm: number;
  privacyRadiusMeters: number;
  zones: DemandHeatmapZone[];
}

export interface RideSession {
  rideId: string;
  plate: string;
  passengerUid: string;
  driverUid: string;
  passengerName: string;
  passengerPhone: string;
  passengerPhoto: string;
  passengerCity: string;
  pickupNote: string;
  rideMode?: RideOriginMode;
  originLabel?: string;
  destinationLabel?: string;
  estimatedFare?: number;
  estimatedFareMin?: number;
  estimatedFareMax?: number;
  pickupLat?: number | null;
  pickupLng?: number | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  routeDistanceKm?: number | null;
  routeDurationMinutes?: number | null;
  driverApproachMoved?: boolean;
  driverName: string;
  driverPhoto: string;
  driverBadgeCode: string;
  vehicleType?: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  baseFare: number;
  ratePerMinute: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  nightSurchargeApplied?: number;
  status: RideStatus;
  driverAcknowledged: boolean;
  pickupPin?: string;
  signalColor?: string;
  driverNote: string;
  overtimeStartedAtMs?: number | null;
  durationSeconds: number;
  totalFare: number;
  platformCommission?: number;
  endedBy: EndedBy;
  startedAt: Timestamp;
  endedAt?: Timestamp;
  updatedAt: Timestamp;
  gpsLock?: RideGpsSnapshot;
  passengerRatingAvg?: number;
  passengerTotalRides?: number;
  driverRatingAvg?: number;
  driverTotalRides?: number;
  passengerRated?: boolean;
  driverRated?: boolean;
  calificadoPorPasajero?: boolean;
  calificadoPorConductor?: boolean;
  gpsInicioLat?: number | null;
  gpsInicioLng?: number | null;
  horaInicio?: string | null;
  gpsFinLat?: number | null;
  gpsFinLng?: number | null;
  horaFin?: string | null;
}

export const PASSENGER_RATING_TAGS = [
  'Excelente servicio',
  'Muy puntual',
  'Casco limpio',
  'Conducción prudente',
  'Amable',
  'Moto en buen estado',
] as const;

export const DRIVER_RATING_TAGS = [
  'Excelente servicio',
  'Muy puntual',
  'Buen pasajero',
  'Ubicación exacta',
  'Amable',
  'Respetuoso',
] as const;

export interface UserReputationReview {
  id: string;
  rideId: string;
  reviewerName: string;
  reviewerRole: 'passenger' | 'driver';
  rating: number;
  tags: string[];
  comment: string;
  createdAt: string;
}

export interface UserReputationSummary {
  uid: string;
  fullName: string;
  photoUrl: string;
  city: string;
  role: UserRole;
  ratingAvg: number;
  totalReviews: number;
  totalCompletedRides: number;
  verified: boolean;
  plate?: string;
  motoBrand?: string;
  motoModel?: string;
  motoColor?: string;
  breakdown: {
    5: number;
    4: number;
    3: number;
    2: number;
    1: number;
  };
  reviews: UserReputationReview[];
}

export interface RideReview {
  rideId: string;
  plate: string;
  passengerUid: string;
  driverUid: string;
  rating: number;
  comment: string;
  createdAt: Timestamp;
}

export interface CommissionPayment {
  paymentId: string;
  driverUid: string;
  plate: string;
  nequiKey: string;
  referenceCode: string;
  wompiTransactionId?: string;
  wompiStatus?: 'APPROVED';
  approvedAtIso?: string;
  grossSettled: number;
  commissionPaid: number;
  creditApplied: number;
  paymentType: 'prepayment' | 'settlement';
  status: 'verified';
  createdAt: Timestamp;
}

export interface OfficialPaymentReceipt {
  wompiTransactionId: string;
  referenceCode: string;
  estado: 'APPROVED';
  approvedAtIso: string;
  amountCop: number;
  paymentType: 'prepayment' | 'settlement';
  plate: string;
}

export type SupportTicketStatus = 'ABIERTO' | 'RESUELTO';

export const SUPPORT_TICKET_MOTIVOS = [
  'Problema con un pago / Nequi',
  'Incidente en un viaje',
  'Problema con mis documentos',
  'Problema con la app o GPS',
  'Otro',
] as const;

export interface SupportTicket {
  id: string;
  usuarioUid: string;
  nombre: string;
  telefono: string;
  rol: string;
  motivo: string;
  mensaje: string;
  estado: SupportTicketStatus;
  respuestaAdmin: string;
  respondidoPor: string;
  respondidoAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MotoyaNotification {
  id: string;
  destinatarioUid?: string | null;
  remitenteUid: string;
  remitenteRol: string;
  titulo: string;
  mensaje: string;
  leida: boolean;
  createdAt: string;
  updatedAt: string;
}

export type RetoTipo = 'general' | 'individual';
export type RetoEstado = 'ACTIVA' | 'GANADA' | 'EXPIRADA';
export type PremioTipo = '5_comision_3_dias' | '0_comision_3_dias' | '50_soat' | '100_soat' | 'bono_100k' | '5_comision_2_dias';

export interface MetaReto {
  id: string;
  tipo: RetoTipo;
  destinatarioUid?: string | null;
  premioTipo: PremioTipo;
  premioDescripcion: string;
  metaViajes: number;
  plazoDias: number;
  estado: RetoEstado;
  ganadorUid?: string | null;
  ganadorNombre?: string | null;
  ganadorAt?: string | null;
  creadoPor: string;
  createdAt: string;
  updatedAt: string;
  progresoConductor?: {
    viajesCompletados: number;
    completado: boolean;
    diasRestantes?: number;
  };
}

export function normalizePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, BLUEPRINT_LIMITS.PLATE_MAX);
}

export function formatCop(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeEasterUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysUtcIso(base: Date, days: number): string {
  const copy = new Date(base.getTime() + days * 86400_000);
  return copy.toISOString().slice(0, 10);
}

function toEmilianiMondayUtcIso(year: number, month1Based: number, day: number): string {
  const d = new Date(Date.UTC(year, month1Based - 1, day));
  const dow = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const offset = dow === 1 ? 0 : dow === 0 ? 1 : 8 - dow;
  return addDaysUtcIso(d, offset);
}

const colombianHolidayCache = new Map<number, Set<string>>();

function getColombianHolidaysForYear(year: number): Set<string> {
  const cached = colombianHolidayCache.get(year);
  if (cached) return cached;
  const easter = computeEasterUtc(year);
  const set = new Set<string>([
    `${year}-01-01`,
    `${year}-05-01`,
    `${year}-07-20`,
    `${year}-08-07`,
    `${year}-12-08`,
    `${year}-12-25`,
    toEmilianiMondayUtcIso(year, 1, 6),
    toEmilianiMondayUtcIso(year, 3, 19),
    toEmilianiMondayUtcIso(year, 6, 29),
    toEmilianiMondayUtcIso(year, 8, 15),
    toEmilianiMondayUtcIso(year, 10, 12),
    toEmilianiMondayUtcIso(year, 11, 1),
    toEmilianiMondayUtcIso(year, 11, 11),
    addDaysUtcIso(easter, -3),
    addDaysUtcIso(easter, -2),
    addDaysUtcIso(easter, 43),
    addDaysUtcIso(easter, 64),
    addDaysUtcIso(easter, 71),
  ]);
  colombianHolidayCache.set(year, set);
  return set;
}

export function getBogotaSurchargeStatus(
  dateInput?: Date | string | number | null
): {
  isSurchargeActive: boolean;
  reason: 'night' | 'sunday' | 'holiday' | null;
  label: string | null;
} {
  let date: Date;
  if (dateInput instanceof Date) {
    date = Number.isFinite(dateInput.getTime()) ? dateInput : new Date();
  } else if (typeof dateInput === 'number' && Number.isFinite(dateInput)) {
    date = new Date(dateInput);
  } else if (typeof dateInput === 'string' && dateInput.trim()) {
    const parsed = Date.parse(dateInput);
    date = Number.isFinite(parsed) ? new Date(parsed) : new Date();
  } else {
    date = new Date();
  }

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(date);

    const year = Number(parts.find((p) => p.type === 'year')?.value || date.getUTCFullYear());
    const month = parts.find((p) => p.type === 'month')?.value || '01';
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || '12');
    const hour = rawHour === 24 ? 0 : rawHour;
    const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
    const isoDate = `${year}-${month}-${day}`;

    if (getColombianHolidaysForYear(year).has(isoDate)) {
      return {
        isSurchargeActive: true,
        reason: 'holiday',
        label: 'Recargo festivo activo',
      };
    }
    if (weekday === 'Sun') {
      return {
        isSurchargeActive: true,
        reason: 'sunday',
        label: 'Recargo dominical activo',
      };
    }
    if (hour >= 19 || hour < 6) {
      return {
        isSurchargeActive: true,
        reason: 'night',
        label: 'Recargo nocturno (19:00–06:00)',
      };
    }
  } catch {
    const utcHour = (date.getUTCHours() + 19) % 24;
    if (utcHour >= 19 || utcHour < 6) {
      return {
        isSurchargeActive: true,
        reason: 'night',
        label: 'Recargo nocturno (19:00–06:00)',
      };
    }
  }

  return {
    isSurchargeActive: false,
    reason: null,
    label: null,
  };
}

export function roundToNearestHundred(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.max(0, Math.round(amount / 100) * 100);
}

export function calculateTimedFare(
  baseFare: number,
  ratePerMinute: number,
  durationSeconds: number,
  options?: {
    minimumFare?: number;
    nightSurcharge?: number;
    isSurchargeActive?: boolean;
  }
): number {
  const safeSeconds = Math.max(0, Math.floor(durationSeconds));
  const timeCharge = Math.round((safeSeconds / 60) * ratePerMinute);
  const rawTotal = Math.max(baseFare, baseFare + timeCharge);
  const minFloor =
    typeof options?.minimumFare === 'number' && Number.isFinite(options.minimumFare)
      ? Math.max(baseFare, Math.round(options.minimumFare))
      : baseFare;
  const activeSurcharge =
    options?.isSurchargeActive &&
    typeof options?.nightSurcharge === 'number' &&
    Number.isFinite(options.nightSurcharge)
      ? Math.max(0, Math.round(options.nightSurcharge))
      : 0;
  return roundToNearestHundred(Math.max(minFloor, rawTotal) + activeSurcharge);
}

export const STREET_PICKUP_TARIFF = {
  baseFare: 4500,
  ratePerKm: 1100,
  ratePerMinute: 220,
  minimumFare: 6000,
} as const;

export interface StreetPickupFareBreakdown {
  totalFare: number;
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  surchargeAmount: number;
  distanceKm: number;
  durationMinutes: number;
  minimumApplied: boolean;
}

export function calculateStreetPickupFare(params: {
  distanceKm: number;
  durationSeconds: number;
  baseFare?: number;
  ratePerKm?: number;
  ratePerMinute?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  isSurchargeActive?: boolean;
}): StreetPickupFareBreakdown {
  const baseFare =
    typeof params.baseFare === 'number' && Number.isFinite(params.baseFare) && params.baseFare > 0
      ? Math.round(params.baseFare)
      : STREET_PICKUP_TARIFF.baseFare;
  const ratePerKm =
    typeof params.ratePerKm === 'number' && Number.isFinite(params.ratePerKm) && params.ratePerKm >= 0
      ? Math.round(params.ratePerKm)
      : STREET_PICKUP_TARIFF.ratePerKm;
  const ratePerMinute =
    typeof params.ratePerMinute === 'number' &&
    Number.isFinite(params.ratePerMinute) &&
    params.ratePerMinute >= 0
      ? Math.round(params.ratePerMinute)
      : STREET_PICKUP_TARIFF.ratePerMinute;
  const minimumFare =
    typeof params.minimumFare === 'number' &&
    Number.isFinite(params.minimumFare) &&
    params.minimumFare > 0
      ? Math.round(params.minimumFare)
      : STREET_PICKUP_TARIFF.minimumFare;

  const safeKm = Math.max(0, Number.isFinite(params.distanceKm) ? params.distanceKm : 0);
  const safeSecs = Math.max(
    0,
    Math.floor(Number.isFinite(params.durationSeconds) ? params.durationSeconds : 0)
  );
  const durationMinutes = safeSecs / 60;

  const distanceCharge = Math.round(safeKm * ratePerKm);
  const timeCharge = Math.round(durationMinutes * ratePerMinute);
  const subtotal = baseFare + distanceCharge + timeCharge;
  const minimumApplied = subtotal < minimumFare;
  const surchargeAmount =
    params.isSurchargeActive &&
    typeof params.nightSurcharge === 'number' &&
    Number.isFinite(params.nightSurcharge)
      ? Math.max(0, Math.round(params.nightSurcharge))
      : 0;
  const totalFare = roundToNearestHundred(Math.max(minimumFare, subtotal) + surchargeAmount);

  return {
    totalFare,
    baseFare,
    distanceCharge,
    timeCharge,
    surchargeAmount,
    distanceKm: Number(safeKm.toFixed(2)),
    durationMinutes,
    minimumApplied,
  };
}

export function calculateRouteFare(params: {
  baseFare: number;
  ratePerMinute: number;
  ratePerKm: number;
  distanceKm: number;
  durationMinutes: number;
  minimumFare?: number;
  nightSurcharge?: number;
  isSurchargeActive?: boolean;
}): number {
  const safeKm = Math.max(0, Number.isFinite(params.distanceKm) ? params.distanceKm : 0);
  const safeMins = Math.max(0, Number.isFinite(params.durationMinutes) ? params.durationMinutes : 0);
  const raw = Math.round(
    params.baseFare + safeKm * params.ratePerKm + safeMins * params.ratePerMinute
  );
  const floor =
    typeof params.minimumFare === 'number' && Number.isFinite(params.minimumFare)
      ? Math.max(params.baseFare, Math.round(params.minimumFare))
      : calculateTimedFare(params.baseFare, params.ratePerMinute, 300);
  const activeSurcharge =
    params.isSurchargeActive &&
    typeof params.nightSurcharge === 'number' &&
    Number.isFinite(params.nightSurcharge)
      ? Math.max(0, Math.round(params.nightSurcharge))
      : 0;
  return roundToNearestHundred(Math.max(floor, raw) + activeSurcharge);
}

export const BOGOTA_TRAFFIC_TIME_MULTIPLIER = 1.25;

export function applyBogotaTrafficMinutes(
  rawMinutes: number,
  multiplier = BOGOTA_TRAFFIC_TIME_MULTIPLIER
): number {
  const safeMinutes = Math.max(1, Number.isFinite(rawMinutes) ? rawMinutes : 1);
  const safeMult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return Math.max(1, Math.round(safeMinutes * safeMult));
}

export interface RouteFareRangeResult {
  fare: number;
  minFare: number;
  maxFare: number;
  adjustedDurationMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
}

export function calculateRouteFareRange(params: {
  baseFare: number;
  ratePerMinute: number;
  ratePerKm: number;
  distanceKm: number;
  durationMinutes: number;
  minimumFare?: number;
  nightSurcharge?: number;
  isSurchargeActive?: boolean;
  applyTrafficFactor?: boolean;
}): RouteFareRangeResult {
  const baseDuration = Math.max(
    1,
    Math.round(Number.isFinite(params.durationMinutes) ? params.durationMinutes : 1)
  );
  const adjustedDurationMinutes = params.applyTrafficFactor
    ? applyBogotaTrafficMinutes(baseDuration)
    : baseDuration;
  const minDurationMinutes = Math.max(1, adjustedDurationMinutes - 5);
  const maxDurationMinutes = adjustedDurationMinutes + 5;

  const fare = calculateRouteFare({
    ...params,
    durationMinutes: adjustedDurationMinutes,
  });
  const minFare = calculateRouteFare({
    ...params,
    durationMinutes: minDurationMinutes,
  });
  const maxFare = calculateRouteFare({
    ...params,
    durationMinutes: maxDurationMinutes,
  });

  return {
    fare,
    minFare: Math.min(minFare, fare),
    maxFare: Math.max(maxFare, fare),
    adjustedDurationMinutes,
    minDurationMinutes,
    maxDurationMinutes,
  };
}

export function calculateCommission(totalFare: number): number {
  return Math.max(0, Math.round(totalFare * PLATFORM_FEE_RATE));
}

export function hasActiveProvisionalPermission(
  status?: AccountStatus | null,
  provisionalUntilIso?: string | null
): boolean {
  if (status === 'PENDIENTE_CON_PERMISO') {
    if (!provisionalUntilIso) return true;
    const ms = Date.parse(provisionalUntilIso);
    return Number.isFinite(ms) ? ms > Date.now() : true;
  }
  if (status !== 'PENDIENTE_VERIFICACION' || !provisionalUntilIso) return false;
  const ms = Date.parse(provisionalUntilIso);
  return Number.isFinite(ms) && ms > Date.now();
}

export function isProvisionalPermissionExpired(
  status?: AccountStatus | null,
  provisionalUntilIso?: string | null
): boolean {
  if (
    (status !== 'PENDIENTE_VERIFICACION' && status !== 'PENDIENTE_CON_PERMISO') ||
    !provisionalUntilIso
  ) {
    return false;
  }
  const ms = Date.parse(provisionalUntilIso);
  return Number.isFinite(ms) && ms <= Date.now();
}

export const CRITICAL_IDENTITY_DOCS: readonly KycDocType[] = [
  'cedula_front',
  'cedula_back',
  'selfie_with_id',
];

export const GRACE_PERIOD_DAYS = 2;
export const GRACE_PERIOD_HOURS = 48;

export const BLOCK_ALERT_CEDULA =
  'Acceso bloqueado: es obligatorio subir tu Cédula de Ciudadanía de inmediato para usar Moxi';

export const BLOCK_ALERT_MULTIPLE_DOCS =
  'Acceso bloqueado: tienes 3 o más documentos pendientes. Debes actualizarlos para volver a operar';

export type GracePeriodBlockType = 'CRITICAL_CEDULA' | 'MULTIPLE_DOCS' | null;

export interface GracePeriodEvaluation {
  eligibleForGracePeriod: boolean;
  blockType: GracePeriodBlockType;
  alertMessage: string | null;
  hasCriticalCedulaMissing: boolean;
  hasExcessivePendingDocs: boolean;
}

export function evaluateGracePeriodEligibility(
  missingOrRejectedDocs?: readonly (KycDocType | string)[] | null
): GracePeriodEvaluation {
  const docs = Array.isArray(missingOrRejectedDocs) ? missingOrRejectedDocs : [];
  const hasCriticalCedulaMissing = docs.some(
    (d) => d === 'cedula_front' || d === 'cedula_back' || d === 'selfie_with_id'
  );
  if (hasCriticalCedulaMissing) {
    return {
      eligibleForGracePeriod: false,
      blockType: 'CRITICAL_CEDULA',
      alertMessage: BLOCK_ALERT_CEDULA,
      hasCriticalCedulaMissing: true,
      hasExcessivePendingDocs: docs.length > 2,
    };
  }

  const hasExcessivePendingDocs = docs.length > 2;
  if (hasExcessivePendingDocs) {
    return {
      eligibleForGracePeriod: false,
      blockType: 'MULTIPLE_DOCS',
      alertMessage: BLOCK_ALERT_MULTIPLE_DOCS,
      hasCriticalCedulaMissing: false,
      hasExcessivePendingDocs: true,
    };
  }

  return {
    eligibleForGracePeriod: docs.length > 0 && docs.length <= 2,
    blockType: null,
    alertMessage: null,
    hasCriticalCedulaMissing: false,
    hasExcessivePendingDocs: false,
  };
}

export function canDriverWork(
  status?: AccountStatus | null,
  provisionalUntilIso?: string | null,
  _missingOrRejectedDocs?: readonly (KycDocType | string)[] | null
): boolean {
  if (status === 'APROBADO') return true;
  if (status === 'PENDIENTE_CON_PERMISO') {
    if (!provisionalUntilIso) return true;
    return !isProvisionalPermissionExpired(status, provisionalUntilIso);
  }
  if (status !== 'PENDIENTE_VERIFICACION' || !provisionalUntilIso) return false;
  return hasActiveProvisionalPermission(status, provisionalUntilIso);
}

export function isDriverRoleOrProfile(input?: {
  role?: UserRole | string | null;
  es_conductor?: boolean | null;
  esConductor?: boolean | null;
  vehicles?: ReadonlyArray<unknown> | null;
} | null): boolean {
  if (!input) return false;
  if (input.es_conductor === true || input.esConductor === true) return true;
  const roleNorm = String(input.role || '').trim().toLowerCase();
  if (roleNorm === 'driver' || roleNorm === 'both' || roleNorm === 'conductor') return true;
  if (Array.isArray(input.vehicles) && input.vehicles.length > 0) return true;
  return false;
}

export function resolvePassengerStatus(params: {
  passengerStatus?: PassengerAccountStatus | null;
  accountStatus?: AccountStatus | null;
  role?: UserRole | string | null;
}): PassengerAccountStatus {
  if (params.passengerStatus === 'BLOQUEADO') return 'BLOQUEADO';
  if (params.passengerStatus === 'ACTIVO') return 'ACTIVO';
  const acct = String(params.accountStatus || '').trim().toUpperCase();
  if (acct === 'PENDIENTE_SIN_PERMISO' || acct === 'RECHAZADO') {
    return 'BLOQUEADO';
  }
  return 'ACTIVO';
}

export function isDriverApprovedOrVerified(params?: {
  accountStatus?: AccountStatus | string | null;
  estadoVerificacion?: string | null;
  driverStatus?: DriverAccountStatus | string | null;
  role?: UserRole | string | null;
}): boolean {
  if (!params) return false;
  const acct = String(params.accountStatus || '').trim().toUpperCase();
  const estVer = String(params.estadoVerificacion || '').trim().toUpperCase();
  const drv = String(params.driverStatus || '').trim().toUpperCase();
  const roleNorm = String(params.role || '').trim().toLowerCase();
  if (drv === 'APROBADO') return true;
  if (acct === 'RECHAZADO') return false;
  if (acct === 'APROBADO' || estVer === 'VERIFICADO' || estVer === 'APROBADO') {
    return roleNorm !== 'passenger' || acct === 'APROBADO' || estVer === 'VERIFICADO';
  }
  return false;
}

export function isDriverPermittedToWork(params?: {
  accountStatus?: AccountStatus | string | null;
  estadoVerificacion?: string | null;
  driverStatus?: DriverAccountStatus | string | null;
  role?: UserRole | string | null;
  permisoProvisionalHasta?: string | null;
}): boolean {
  if (!params) return false;
  const acct = String(params.accountStatus || '').trim().toUpperCase();
  const estVer = String(params.estadoVerificacion || '').trim().toUpperCase();
  const drv = String(params.driverStatus || '').trim().toUpperCase();
  if (acct === 'RECHAZADO' || drv === 'BLOQUEADO_CONDUCTOR') return false;
  if (
    acct === 'APROBADO' ||
    estVer === 'VERIFICADO' ||
    estVer === 'APROBADO' ||
    drv === 'APROBADO'
  ) {
    return true;
  }
  if (acct === 'PENDIENTE_CON_PERMISO' || estVer === 'PENDIENTE_CON_PERMISO') {
    if (!params.permisoProvisionalHasta) return true;
    return !isProvisionalPermissionExpired('PENDIENTE_CON_PERMISO', params.permisoProvisionalHasta);
  }
  return hasActiveProvisionalPermission('PENDIENTE_VERIFICACION', params.permisoProvisionalHasta);
}

export function resolveDriverStatus(params: {
  driverStatus?: DriverAccountStatus | null;
  accountStatus?: AccountStatus | string | null;
  estadoVerificacion?: string | null;
  role?: UserRole | string | null;
}): DriverAccountStatus {
  const acctUpper = String(params.accountStatus || '').trim().toUpperCase();
  const estVerUpper = String(params.estadoVerificacion || '').trim().toUpperCase();
  const roleNorm = String(params.role || '').trim().toLowerCase();

  if (acctUpper === 'RECHAZADO') return 'BLOQUEADO_CONDUCTOR';
  if (
    acctUpper === 'APROBADO' ||
    estVerUpper === 'VERIFICADO' ||
    estVerUpper === 'APROBADO' ||
    acctUpper === 'PENDIENTE_CON_PERMISO' ||
    estVerUpper === 'PENDIENTE_CON_PERMISO' ||
    (roleNorm !== 'passenger' && (estVerUpper === 'APROBADO' || estVerUpper === 'VERIFICADO'))
  ) {
    return 'APROBADO';
  }
  if (
    acctUpper === 'PENDIENTE_SIN_PERMISO' ||
    estVerUpper === 'PENDIENTE_SIN_PERMISO'
  ) {
    return 'PENDIENTE_DOCUMENTOS';
  }
  if (
    params.driverStatus === 'APROBADO' ||
    params.driverStatus === 'PENDIENTE_DOCUMENTOS' ||
    params.driverStatus === 'BLOQUEADO_CONDUCTOR'
  ) {
    return params.driverStatus;
  }
  return 'PENDIENTE_DOCUMENTOS';
}

export function isPassengerAllowed(params: {
  passengerStatus?: PassengerAccountStatus | null;
  accountStatus?: AccountStatus | null;
  role?: UserRole | string | null;
}): boolean {
  const acct = String(params.accountStatus || '').trim().toUpperCase();
  if (acct === 'RECHAZADO') return false;
  if (params.passengerStatus === 'BLOQUEADO') return false;
  if (params.passengerStatus === 'ACTIVO') return true;
  if (acct === 'PENDIENTE_SIN_PERMISO') return false;
  return resolvePassengerStatus(params) === 'ACTIVO';
}

export function driverStatusToLegacyAccountStatus(status: DriverAccountStatus): AccountStatus {
  if (status === 'APROBADO') return 'APROBADO';
  if (status === 'BLOQUEADO_CONDUCTOR') return 'RECHAZADO';
  return 'PENDIENTE_VERIFICACION';
}

export function canDriverWorkWithSplitStatus(
  driverStatus?: DriverAccountStatus | null,
  provisionalUntilIso?: string | null,
  _missingOrRejectedDocs?: readonly (KycDocType | string)[] | null,
  accountStatus?: AccountStatus | string | null,
  estadoVerificacion?: string | null
): boolean {
  const acctUpper = String(accountStatus || '').trim().toUpperCase();
  const estVerUpper = String(estadoVerificacion || '').trim().toUpperCase();
  if (acctUpper === 'RECHAZADO' || driverStatus === 'BLOQUEADO_CONDUCTOR') return false;
  if (
    driverStatus === 'APROBADO' ||
    acctUpper === 'APROBADO' ||
    estVerUpper === 'VERIFICADO' ||
    estVerUpper === 'APROBADO'
  ) {
    return true;
  }
  if (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO') {
    if (!provisionalUntilIso) return true;
    return !isProvisionalPermissionExpired('PENDIENTE_CON_PERMISO', provisionalUntilIso);
  }
  if (acctUpper === 'PENDIENTE_SIN_PERMISO' || estVerUpper === 'PENDIENTE_SIN_PERMISO') {
    return false;
  }
  return canDriverWork('PENDIENTE_VERIFICACION', provisionalUntilIso);
}

export function formatProvisionalDateEs(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Bogota',
  });
}

export interface ReliabilitySemaphore {
  level: 'verde' | 'amarillo' | 'rojo' | 'suspendido';
  label: string;
  borderColor: string;
  bgColor: string;
  textColor: string;
  emoji: string;
  avatarRingClass: string;
  dotClass: string;
  glowClass: string;
  pillClass: string;
}

export function isLowRatingBlocked(input?: {
  ratingAvg?: number | null;
  isBlocked?: boolean | null;
  bloqueado?: boolean | null;
  rejectionReason?: string | null;
}): boolean {
  if (!input) return false;
  const avg = typeof input.ratingAvg === 'number' && Number.isFinite(input.ratingAvg) ? input.ratingAvg : null;
  if (avg !== null && avg <= 1.4) return true;
  if (
    (input.isBlocked || input.bloqueado) &&
    String(input.rejectionReason || '').toLowerCase().includes('baja calificación')
  ) {
    return true;
  }
  return false;
}

export function getReliabilitySemaphore(ratingAvg?: number | null): ReliabilitySemaphore {
  const avg = typeof ratingAvg === 'number' && Number.isFinite(ratingAvg) ? ratingAvg : 5.0;
  if (avg <= 1.4) {
    return {
      level: 'suspendido',
      label: 'SUSPENDIDO (1⭐)',
      borderColor: 'border-red-300',
      bgColor: 'bg-red-700',
      textColor: 'text-white',
      emoji: '🚨',
      avatarRingClass: 'border-[3px] border-red-600 ring-4 ring-red-500/70 shadow-lg shadow-red-600/35',
      dotClass: 'bg-red-200 ring-2 ring-white animate-pulse',
      glowClass: 'shadow-md shadow-red-700/45 ring-2 ring-red-400/80',
      pillClass: 'bg-red-950/60 text-white border border-red-200/70',
    };
  }
  if (avg >= 4.5) {
    return {
      level: 'verde',
      label: 'CONFIABLE',
      borderColor: 'border-emerald-300',
      bgColor: 'bg-emerald-600',
      textColor: 'text-white',
      emoji: '🟢',
      avatarRingClass: 'border-[3px] border-emerald-500 ring-4 ring-emerald-400/65 shadow-lg shadow-emerald-500/30',
      dotClass: 'bg-emerald-300 ring-2 ring-white shadow-xs',
      glowClass: 'shadow-md shadow-emerald-600/40 ring-2 ring-emerald-400/75',
      pillClass: 'bg-emerald-950/60 text-white border border-emerald-200/80',
    };
  }
  if (avg >= 3.5) {
    return {
      level: 'amarillo',
      label: 'MODERADO',
      borderColor: 'border-amber-200',
      bgColor: 'bg-amber-400',
      textColor: 'text-[#111827]',
      emoji: '🟡',
      avatarRingClass: 'border-[3px] border-amber-400 ring-4 ring-amber-300/75 shadow-lg shadow-amber-400/35',
      dotClass: 'bg-amber-100 ring-2 ring-[#111827] shadow-xs',
      glowClass: 'shadow-md shadow-amber-500/40 ring-2 ring-amber-300/80',
      pillClass: 'bg-[#111827] text-amber-300 border border-[#111827]',
    };
  }
  return {
    level: 'rojo',
    label: 'PRECAUCIÓN',
    borderColor: 'border-red-300',
    bgColor: 'bg-red-600',
    textColor: 'text-white',
    emoji: '🔴',
    avatarRingClass: 'border-[3px] border-red-500 ring-4 ring-red-400/70 shadow-lg shadow-red-600/35',
    dotClass: 'bg-red-200 ring-2 ring-white shadow-xs',
    glowClass: 'shadow-md shadow-red-600/45 ring-2 ring-red-400/80',
    pillClass: 'bg-red-950/60 text-white border border-red-200/80',
  };
}
