import {
  getActiveAuthHeaders,
  type PhoneAuthSession,
  setPhoneAuthSession,
} from './authSession';
import type {
  AccountStatus,
  DriverAccountStatus,
  KycDocType,
  KycStorageFileEntry,
  OfficialTariffConfig,
  PassengerAccountStatus,
  RideSession,
  SupportTicket,
  SupportTicketStatus,
  MotoyaNotification,
  UserRole,
  VehicleDossierRecord,
  VehicleType,
} from '../types/motoya';
import { type ViajeDto, mapViajeDto } from './supabaseService';

export interface SendOtpResponse {
  sent: boolean;
  phone: string;
  deliveryMode: 'sms' | 'preview';
  expiresInSeconds: number;
  previewCode?: string;
}

export interface VerifyOtpResponse {
  verified: boolean;
  phone: string;
  verifiedAt: string;
}

export interface KycApplicationRecord {
  uid: string;
  email: string;
  full_name: string;
  phone: string;
  phone_verified: number;
  document_number: string;
  city: string;
  role: UserRole;
  authority_role?: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER';
  emergency_contact_name: string;
  emergency_contact_phone: string;
  plate: string;
  vehicle_type?: VehicleType;
  moto_brand: string;
  moto_model: string;
  moto_color: string;
  base_fare: number;
  rate_per_minute: number;
  account_status: AccountStatus;
  estado_verificacion?: AccountStatus | string | null;
  es_conductor?: boolean;
  verificado_admin?: boolean | null;
  estado_documentos?: string | null;
  estado_pasajero?: PassengerAccountStatus;
  estado_conductor?: DriverAccountStatus;
  permiso_provisional_hasta?: string | null;
  actualizado_para_revision?: boolean;
  is_blocked?: boolean;
  bloqueado?: boolean;
  rating_avg?: number;
  rejection_reason: string;
  reviewed_by: string;
  reviewed_at: string;
  created_at: string;
  updated_at: string;
  photoDocTypes: KycDocType[];
  missingDocTypes?: KycDocType[];
  pending_review_docs?: KycDocType[];
  licencia_conduccion_url?: string | null;
  licencia_vencimiento?: string | null;
  soat_vencimiento?: string | null;
  tecnomecanica_vencimiento?: string | null;
  foto_vehiculo_path?: string;
  vehicles?: VehicleDossierRecord[];
  acepto_terminos?: boolean;
  fecha_aceptacion_terminos?: string | null;
}

export type AdminKycFilter =
  | 'all'
  | 'pending'
  | 'pending_provisional'
  | 'approved'
  | 'drivers'
  | 'passengers';

export interface KycPhotoResponse {
  docType: KycDocType;
  imageDataUrl: string;
  capturedAt: string;
}

export interface AdminSolicitudesPage {
  applications: KycApplicationRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: {
    all: number;
    pending: number;
    pendingProvisional: number;
    approved: number;
    drivers: number;
    passengers: number;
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
    throw new Error(`Error de conexión con el servidor (${detail}). Verifica que el backend /api esté activo e intenta de nuevo.`);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function sendRegistrationOtp(phone: string): Promise<SendOtpResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/registro/otp/enviar', {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone }),
  });
  const data = await parseJsonSafely<SendOtpResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo enviar el código de verificación OTP.');
  }
  return data;
}

export async function verifyRegistrationOtp(phone: string, code: string): Promise<VerifyOtpResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/registro/otp/verificar', {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone, code }),
  });
  const data = await parseJsonSafely<VerifyOtpResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'Código OTP incorrecto o vencido.');
  }
  return data;
}

export interface PhoneAuthResponse {
  token: string;
  expiresInSeconds: number;
  uid: string;
  phone: string;
  role: UserRole;
  displayName: string;
  isAdmin?: boolean;
  isSupport?: boolean;
  application?: KycApplicationRecord;
}

export async function loginWithPhonePassword(params: {
  phone: string;
  password: string;
}): Promise<PhoneAuthSession> {
  const res = await fetchWithTimeout(
    '/api/auth/login-celular',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    18_000,
    'El inicio de sesión tardó demasiado. Intenta nuevamente.'
  );
  const data = await parseJsonSafely<PhoneAuthResponse & { error?: string }>(res);
  if (!res.ok || !data?.token || !data.uid) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No pudimos iniciar sesión con tu celular y contraseña.'
      )
    );
  }
  const session: PhoneAuthSession = {
    uid: data.uid,
    token: data.token,
    phone: data.phone,
    email: '',
    displayName: data.displayName || 'Usuario Moxi',
    role: data.role || 'passenger',
    expiresAtMs: Date.now() + Math.max(60, Number(data.expiresInSeconds || 86400)) * 1000,
  };
  setPhoneAuthSession(session);
  return session;
}

export interface AdditionalVehiclePayload {
  plate: string;
  vehicleType: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  soatVencimiento?: string;
  tecnomecanicaVencimiento?: string;
  photos?: Partial<Record<KycDocType, string>>;
}

export async function registerWithPhonePassword(payload: {
  role: 'passenger' | 'driver';
  fullName: string;
  phone: string;
  password: string;
  city: string;
  documentNumber?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  plate?: string;
  vehicleType?: VehicleType;
  motoBrand?: string;
  motoModel?: string;
  motoColor?: string;
  soatVencimiento?: string;
  tecnomecanicaVencimiento?: string;
  photos?: Partial<Record<KycDocType, string>>;
  licenseExpiry?: string;
  secondVehicle?: AdditionalVehiclePayload | null;
  aceptoTerminos: boolean;
  fechaAceptacionTerminos: string;
}): Promise<{ session: PhoneAuthSession; application: KycApplicationRecord }> {
  const res = await fetchWithTimeout(
    '/api/auth/registro-celular',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        ...(payload.soatVencimiento ? { soat_vencimiento: payload.soatVencimiento } : {}),
        ...(payload.tecnomecanicaVencimiento
          ? { tecno_vencimiento: payload.tecnomecanicaVencimiento }
          : {}),
        ...(payload.licenseExpiry ? { licencia_vencimiento: payload.licenseExpiry } : {}),
      }),
    },
    25_000,
    'El registro tardó demasiado en completarse. Intenta de nuevo.'
  );
  const data = await parseJsonSafely<PhoneAuthResponse & { error?: string }>(res);
  if (!res.ok || !data?.token || !data.uid || !data.application) {
    throw new Error(
      describeFailedResponse(res, data?.error, 'No se pudo crear tu cuenta en Moxi.')
    );
  }
  const session: PhoneAuthSession = {
    uid: data.uid,
    token: data.token,
    phone: data.phone,
    email: '',
    displayName: data.displayName || payload.fullName.trim(),
    role: data.role || payload.role,
    expiresAtMs: Date.now() + Math.max(60, Number(data.expiresInSeconds || 86400)) * 1000,
  };
  setPhoneAuthSession(session);
  return { session, application: data.application };
}

export async function submitKycRegistration(payload: {
  fullName: string;
  phone: string;
  documentNumber: string;
  city: string;
  role: UserRole;
  emergencyContactName: string;
  emergencyContactPhone: string;
  photoUrl?: string;
  plate: string;
  vehicleType?: VehicleType;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  baseFare?: number;
  ratePerMinute?: number;
  photos: Partial<Record<KycDocType, string>>;
  licenseExpiry?: string;
  soatVencimiento?: string;
  tecnomecanicaVencimiento?: string;
  secondVehicle?: AdditionalVehiclePayload | null;
  aceptoTerminos: boolean;
  fechaAceptacionTerminos: string;
}): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/registro/solicitud', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...payload,
      ...(payload.soatVencimiento ? { soat_vencimiento: payload.soatVencimiento } : {}),
      ...(payload.tecnomecanicaVencimiento
        ? { tecno_vencimiento: payload.tecnomecanicaVencimiento }
        : {}),
      ...(payload.licenseExpiry ? { licencia_vencimiento: payload.licenseExpiry } : {}),
    }),
  });
  const data = await parseJsonSafely<KycApplicationRecord & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No se pudo enviar la solicitud de verificación.'
      )
    );
  }
  return data;
}

export async function syncKycApplication(payload: {
  fullName?: string;
  phone?: string;
  documentNumber?: string;
  city?: string;
  role?: UserRole;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  photoUrl?: string;
  plate?: string;
  vehicleType?: VehicleType;
  motoBrand?: string;
  motoModel?: string;
  motoColor?: string;
  baseFare?: number;
  ratePerMinute?: number;
  photos?: Partial<Record<KycDocType, string>>;
  licenseExpiry?: string;
  soatVencimiento?: string;
  tecnomecanicaVencimiento?: string;
  aceptoTerminos?: boolean;
  fechaAceptacionTerminos?: string;
}): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const bodyPayload: Record<string, unknown> = {
    ...payload,
    ...(payload.plate ? { placa: payload.plate } : {}),
    ...(payload.vehicleType ? { tipo_vehiculo: payload.vehicleType } : {}),
    ...(payload.motoBrand ? { marca: payload.motoBrand } : {}),
    ...(payload.motoModel ? { modelo: payload.motoModel } : {}),
    ...(payload.motoColor ? { color: payload.motoColor } : {}),
    ...(payload.soatVencimiento ? { soat_vencimiento: payload.soatVencimiento } : {}),
    ...(payload.tecnomecanicaVencimiento
      ? { tecno_vencimiento: payload.tecnomecanicaVencimiento }
      : {}),
    ...(payload.licenseExpiry ? { licencia_vencimiento: payload.licenseExpiry } : {}),
  };
  const res = await fetch('/api/registro/sincronizar', {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyPayload),
  });
  const data = await parseJsonSafely<
    (KycApplicationRecord | { application?: KycApplicationRecord }) & {
      error?: string;
      message?: string;
    }
  >(res);
  if (!res.ok || !data) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error || data?.message,
        'No se pudo guardar el vehículo y tus datos en Supabase'
      )
    );
  }
  return 'application' in data && data.application ? data.application : (data as KycApplicationRecord);
}

export async function fetchMyKycApplication(): Promise<KycApplicationRecord | null> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/registro/mi-solicitud', { headers });
  const data = await parseJsonSafely<{ application: KycApplicationRecord | null; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar el estado de tu verificación.');
  }
  return data.application;
}

export async function checkIsAdminServer(): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/status', { headers });
  const data = await parseJsonSafely<{ isAdmin: boolean }>(res);
  return Boolean(res.ok && data?.isAdmin);
}

export async function fetchAdminKycApplications(params?: {
  filter?: AdminKycFilter;
  search?: string;
  letter?: string;
  page?: number;
  pageSize?: number;
}): Promise<AdminSolicitudesPage> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams();
  if (params?.filter) qs.set('filter', params.filter);
  if (params?.search) qs.set('search', params.search);
  if (params?.letter) qs.set('letter', params.letter);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));

  const res = await fetch(`/api/admin/solicitudes?${qs.toString()}`, { headers });
  const data = await parseJsonSafely<AdminSolicitudesPage & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar las solicitudes de registro.');
  }
  return data;
}

export interface AdminDirectUsuariosResponse {
  users: KycApplicationRecord[];
  total: number;
  counts: {
    all: number;
    pending: number;
    pendingProvisional: number;
    approved: number;
    blocked: number;
  };
}

export async function fetchAdminDirectUsuarios(): Promise<AdminDirectUsuariosResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/usuarios', { headers });
  const data = await parseJsonSafely<AdminDirectUsuariosResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo cargar el listado completo de usuarios desde Supabase.');
  }
  return data;
}

export interface AdminKycPhotosFullResponse {
  photos: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
  vehicles: VehicleDossierRecord[];
}

export async function fetchAllKycPhotosFull(uid: string): Promise<AdminKycPhotosFullResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/solicitudes/${encodeURIComponent(uid)}/fotos`, {
    headers,
    cache: 'no-store',
  });
  const data = await parseJsonSafely<{
    photos?: Partial<Record<KycDocType, string>>;
    storageFiles?: KycStorageFileEntry[];
    vehicles?: VehicleDossierRecord[];
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar las fotografías.');
  }
  return {
    photos: data.photos || {},
    storageFiles: data.storageFiles || [],
    vehicles: data.vehicles || [],
  };
}

export async function fetchAllKycPhotos(
  uid: string
): Promise<Partial<Record<KycDocType, string>>> {
  const full = await fetchAllKycPhotosFull(uid);
  return full.photos;
}

export interface ReplaceMyKycPhotoResponse {
  docType: KycDocType;
  signedUrl: string;
  photos: Partial<Record<KycDocType, string>>;
  reviewUpdatedFlag: boolean;
  pendingReviewDocs: KycDocType[];
  application: KycApplicationRecord;
}

export async function replaceMyKycPhoto(
  docType: KycDocType,
  imageDataUrl: string,
  licenseExpiry?: string,
  options?: {
    vehicleType?: VehicleType | null;
    plate?: string | null;
    soatVencimiento?: string | null;
    tecnomecanicaVencimiento?: string | null;
  }
): Promise<ReplaceMyKycPhotoResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/usuario/kyc-doc/reemplazar', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      docType,
      imageDataUrl,
      ...(licenseExpiry ? { licenseExpiry } : {}),
      ...(options?.vehicleType ? { vehicleType: options.vehicleType } : {}),
      ...(options?.plate ? { plate: options.plate } : {}),
      ...(options?.soatVencimiento ? { soatVencimiento: options.soatVencimiento } : {}),
      ...(options?.tecnomecanicaVencimiento
        ? { tecnomecanicaVencimiento: options.tecnomecanicaVencimiento }
        : {}),
    }),
  });
  const data = await parseJsonSafely<ReplaceMyKycPhotoResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo reemplazar la fotografía en Supabase Storage.');
  }
  return data;
}

export async function updateMyLicenseExpiry(licenseExpiry: string): Promise<{
  ok: boolean;
  licenciaVencimiento: string;
  licenciaConduccionUrl?: string | null;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/usuario/licencia-vencimiento', {
    method: 'POST',
    headers,
    body: JSON.stringify({ licenseExpiry }),
  });
  const data = await parseJsonSafely<{
    ok: boolean;
    licenciaVencimiento: string;
    licenciaConduccionUrl?: string | null;
    error?: string;
  }>(res);
  if (!res.ok || !data?.ok) {
    throw new Error(
      data?.error || 'No se pudo guardar la fecha de vencimiento de la licencia de conducción.'
    );
  }
  return data;
}

export async function fetchKycPhoto(uid: string, docType: KycDocType): Promise<KycPhotoResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/admin/solicitudes/${encodeURIComponent(uid)}/foto/${encodeURIComponent(docType)}`,
    { headers }
  );
  const data = await parseJsonSafely<KycPhotoResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo cargar la fotografía.');
  }
  return data;
}

export interface AdminApproveKycPhotoResponse {
  docType: KycDocType | null;
  photos: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
  vehicles?: VehicleDossierRecord[];
  pendingReviewDocs: KycDocType[];
  application: KycApplicationRecord;
}

export async function adminApproveUserKycPhoto(params: {
  uid: string;
  docType?: KycDocType | null;
  storagePath?: string | null;
  vehicleType?: VehicleType | null;
  plate?: string | null;
}): Promise<AdminApproveKycPhotoResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/admin/solicitudes/${encodeURIComponent(params.uid)}/fotos/aprobar`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        docType: params.docType || null,
        storagePath: params.storagePath || null,
        ...(params.vehicleType ? { vehicleType: params.vehicleType } : {}),
        ...(params.plate ? { plate: params.plate } : {}),
      }),
    }
  );
  const data = await parseJsonSafely<AdminApproveKycPhotoResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo aprobar la nueva fotografía.');
  }
  return data;
}

export interface AdminDeleteKycPhotoResponse {
  docType: KycDocType | null;
  photos: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
  vehicles?: VehicleDossierRecord[];
  pendingReviewDocs: KycDocType[];
  application: KycApplicationRecord;
}

export async function adminDeleteUserKycPhoto(params: {
  uid: string;
  docType?: KycDocType | null;
  storagePath?: string | null;
  vehicleType?: VehicleType | null;
  plate?: string | null;
  reason?: string;
}): Promise<AdminDeleteKycPhotoResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/admin/solicitudes/${encodeURIComponent(params.uid)}/fotos/eliminar`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        docType: params.docType || null,
        storagePath: params.storagePath || null,
        ...(params.vehicleType ? { vehicleType: params.vehicleType } : {}),
        ...(params.plate ? { plate: params.plate } : {}),
        reason: params.reason || '',
      }),
    }
  );
  const data = await parseJsonSafely<AdminDeleteKycPhotoResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo rechazar y eliminar la fotografía.');
  }
  return data;
}

export interface AdminUpdateUserAndPhotosResponse {
  photos: Partial<Record<KycDocType, string>>;
  storageFiles: KycStorageFileEntry[];
  vehicles?: VehicleDossierRecord[];
  application: KycApplicationRecord;
}

export async function adminUpdateUserAndPhotos(
  uid: string,
  payload: {
    fullName?: string;
    phone?: string;
    documentNumber?: string;
    city?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    plate?: string;
    motoBrand?: string;
    motoModel?: string;
    motoColor?: string;
    soatVencimiento?: string | null;
    tecnomecanicaVencimiento?: string | null;
    licenciaVencimiento?: string | null;
    photos?: Partial<Record<KycDocType, string>>;
    deleteDocTypes?: KycDocType[];
  }
): Promise<AdminUpdateUserAndPhotosResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}/editar`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<AdminUpdateUserAndPhotosResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron guardar los datos y documentos del usuario.');
  }
  return data;
}

export async function adminUpdateVehicleDossierApi(
  uid: string,
  payload: {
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
  }
): Promise<AdminUpdateUserAndPhotosResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}/vehiculo/editar`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<AdminUpdateUserAndPhotosResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo actualizar el expediente del vehículo en Supabase.');
  }
  return data;
}

export async function updateAdminKycDecision(
  uid: string,
  status: AccountStatus,
  reason = '',
  permisoProvisionalHasta: string | null = null
): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/solicitudes/${encodeURIComponent(uid)}/estado`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ status, reason, permisoProvisionalHasta }),
  });
  const data = await parseJsonSafely<{ application: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo actualizar la decisión de verificación.');
  }
  return data.application;
}

export async function updateAdminSplitUserStatusApi(
  uid: string,
  payload: {
    passengerStatus?: PassengerAccountStatus;
    driverStatus?: DriverAccountStatus;
    reason?: string;
    permisoProvisionalHasta?: string | null;
  }
): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}/estado-separado`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ application: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(
      data?.error || 'No se pudo actualizar el estado independiente del usuario.'
    );
  }
  return data.application;
}

export interface DeleteUsuarioCompletoResponse {
  ok: boolean;
  deletedUid: string;
  removedFilesCount: number;
}

export async function deleteUsuarioCompletoApi(
  uid: string
): Promise<DeleteUsuarioCompletoResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}`, {
    method: 'DELETE',
    headers,
  });
  const data = await parseJsonSafely<DeleteUsuarioCompletoResponse & { error?: string }>(res);
  if (!res.ok || !data?.ok) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No se pudo eliminar el usuario por completo en Supabase.'
      )
    );
  }
  return data;
}

export async function admitirUsuarioApi(uid: string): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}/admitir`, {
    method: 'POST',
    headers,
  });
  const data = await parseJsonSafely<{ application: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data?.application) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No se pudo admitir al usuario en Supabase.'
      )
    );
  }
  return data.application;
}

export async function desbloquearUsuarioApi(uid: string): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/${encodeURIComponent(uid)}/desbloquear`, {
    method: 'POST',
    headers,
  });
  const data = await parseJsonSafely<{ application: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data?.application) {
    throw new Error(
      describeFailedResponse(
        res,
        data?.error,
        'No se pudo desbloquear al usuario en Supabase.'
      )
    );
  }
  return data.application;
}

export interface TestingResetResponse {
  ok: boolean;
  deletedRides: number;
  deletedRatings: number;
  deletedPayments: number;
  resetDrivers: number;
  resetUsers: number;
  executedAt: string;
  warnings?: string[];
}

export async function executeAdminTestingReset(): Promise<TestingResetResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/limpieza-pruebas', {
    method: 'POST',
    headers,
    body: JSON.stringify({ confirm: 'LIMPIAR_PRUEBAS' }),
  });
  const data = await parseJsonSafely<TestingResetResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo ejecutar la limpieza de pruebas en Supabase.');
  }
  return data;
}

export async function updateAdminOfficialTariff(payload: {
  motoTariff?: {
    minimumFare: number;
    baseFare: number;
    ratePerKm: number;
    ratePerMinute: number;
    nightSurcharge: number;
  };
  carTaxiTariff?: {
    minimumFare: number;
    baseFare: number;
    ratePerKm: number;
    ratePerMinute: number;
    nightSurcharge: number;
  };
  baseFare?: number;
  ratePerMinute?: number;
  ratePerKm?: number;
  minimumFare?: number;
  nightSurcharge?: number;
  wompiCutoffCop?: number;
}): Promise<OfficialTariffConfig> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/tarifas', {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ tariff?: OfficialTariffConfig; error?: string }>(res);
  if (!res.ok || !data?.tariff) {
    throw new Error(data?.error || 'No se pudieron actualizar las tarifas oficiales.');
  }
  return data.tariff;
}

export interface AdminSupportTicketsPage {
  tickets: SupportTicket[];
  openCount: number;
  resolvedCount: number;
  total: number;
}

export async function fetchAdminSupportTickets(): Promise<AdminSupportTicketsPage> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/soporte/tickets', { headers });
  const data = await parseJsonSafely<AdminSupportTicketsPage & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar los mensajes de ayuda.');
  }
  return {
    tickets: data.tickets || [],
    openCount: Number(data.openCount ?? 0),
    resolvedCount: Number(data.resolvedCount ?? 0),
    total: Number(data.total ?? 0),
  };
}

export async function replyAdminSupportTicket(
  ticketId: string,
  payload: {
    respuesta?: string;
    respuestaAdmin?: string;
    estado?: SupportTicketStatus;
    sendReply?: boolean;
  }
): Promise<SupportTicket> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/soporte/tickets/${encodeURIComponent(ticketId)}/responder`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ ticket?: SupportTicket; error?: string }>(res);
  if (!res.ok || !data?.ticket) {
    throw new Error(data?.error || 'No se pudo actualizar el ticket de soporte.');
  }
  return data.ticket;
}

export interface AdminStatusInfo {
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isSupport: boolean;
  authorityRole: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER';
  role: string;
}

export async function fetchAdminStatusInfo(): Promise<AdminStatusInfo> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/status', { headers, cache: 'no-store' });
  const data = await parseJsonSafely<Partial<AdminStatusInfo> & { error?: string }>(res);
  if (!res.ok || !data) {
    return {
      isSuperAdmin: false,
      isAdmin: false,
      isSupport: false,
      authorityRole: 'USER',
      role: 'passenger',
    };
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
    isSuperAdmin: Boolean(data.isSuperAdmin),
    isAdmin: Boolean(data.isAdmin),
    isSupport: Boolean(data.isSupport),
    authorityRole,
    role: data.role || 'passenger',
  };
}

export async function fetchPlatformTeamMembers(): Promise<KycApplicationRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/equipo', { headers, cache: 'no-store' });
  const data = await parseJsonSafely<{
    team?: KycApplicationRecord[];
    moderators?: KycApplicationRecord[];
    error?: string;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo cargar el equipo administrativo.');
  }
  return data.team || data.moderators || [];
}

export async function fetchPlatformModerators(): Promise<KycApplicationRecord[]> {
  return fetchPlatformTeamMembers();
}

export async function promoteUserToTeamRole(
  targetUid: string,
  targetRole: 'ADMIN' | 'SOPORTE'
): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/equipo/promover', {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetUid, targetRole }),
  });
  const data = await parseJsonSafely<{ user?: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data?.user) {
    throw new Error(data?.error || 'No se pudo ascender al usuario.');
  }
  return data.user;
}

export async function promoteUserToSupportRole(targetUid: string): Promise<KycApplicationRecord> {
  return promoteUserToTeamRole(targetUid, 'SOPORTE');
}

export async function revokeTeamRole(targetUid: string): Promise<KycApplicationRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/equipo/revocar', {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetUid }),
  });
  const data = await parseJsonSafely<{ user?: KycApplicationRecord; error?: string }>(res);
  if (!res.ok || !data?.user) {
    throw new Error(data?.error || 'No se pudo revocar el rol del miembro.');
  }
  return data.user;
}

export async function revokeSupportRole(targetUid: string): Promise<KycApplicationRecord> {
  return revokeTeamRole(targetUid);
}

export async function searchUsersForAdmin(query = ''): Promise<KycApplicationRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/usuarios/buscar?q=${encodeURIComponent(query)}`, { headers });
  const data = await parseJsonSafely<{ users?: KycApplicationRecord[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo buscar usuarios.');
  }
  return data.users || [];
}

export async function startAdminDirectChat(payload: {
  targetUid: string;
  motivo?: string;
  mensaje: string;
}): Promise<SupportTicket> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/soporte/iniciar-chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ ticket?: SupportTicket; error?: string }>(res);
  if (!res.ok || !data?.ticket) {
    throw new Error(data?.error || 'No se pudo iniciar el chat directo.');
  }
  return data.ticket;
}

export interface UserNotificationsPage {
  notifications: MotoyaNotification[];
  unreadCount: number;
}

export async function fetchUserNotifications(): Promise<UserNotificationsPage> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetchWithTimeout('/api/notificaciones', { headers, cache: 'no-store' }, 8_000);
    const data = await parseJsonSafely<UserNotificationsPage & { error?: string }>(res);
    if (!res.ok || !data) {
      return { notifications: [], unreadCount: 0 };
    }
    return {
      notifications: data.notifications || [],
      unreadCount: Number(data.unreadCount ?? 0),
    };
  } catch {
    return { notifications: [], unreadCount: 0 };
  }
}

export async function markNotificationAsRead(id: string): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/notificaciones/${encodeURIComponent(id)}/leida`, {
    method: 'POST',
    headers,
  });
  const data = await parseJsonSafely<{ success?: boolean }>(res);
  return Boolean(data?.success);
}

export async function markAllNotificationsAsRead(): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/notificaciones/leer-todas', {
    method: 'POST',
    headers,
  });
  const data = await parseJsonSafely<{ success?: boolean }>(res);
  return Boolean(res.ok && data?.success);
}

export async function deleteNotificationApi(id: string): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/notificaciones/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
  const data = await parseJsonSafely<{ success?: boolean; error?: string }>(res);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'No se pudo borrar la notificación.');
  }
  return true;
}

export async function deleteAllNotificationsApi(): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/notificaciones/borrar-todas', {
    method: 'DELETE',
    headers,
  });
  const data = await parseJsonSafely<{ success?: boolean; error?: string }>(res);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'No se pudo borrar todas las notificaciones.');
  }
  return true;
}

export async function sendAdminNotification(payload: {
  destinatarioUid?: string | null;
  titulo: string;
  mensaje: string;
}): Promise<MotoyaNotification> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/notificaciones/enviar', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ notification?: MotoyaNotification; error?: string }>(res);
  if (!res.ok || !data?.notification) {
    throw new Error(data?.error || 'No se pudo enviar la notificación.');
  }
  return data.notification;
}

export async function fetchAdminRetos(): Promise<any[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/metas', { headers });
  const data = await parseJsonSafely<{ retos?: any[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar las metas y retos.');
  }
  return data.retos || [];
}

export async function createAdminReto(payload: {
  tipo: 'general' | 'individual';
  destinatarioUid?: string | null;
  premioTipo: string;
  premioDescripcion: string;
  plazoDias: number;
}): Promise<any> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/metas/crear', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafely<{ reto?: any; error?: string }>(res);
  if (!res.ok || !data?.reto) {
    throw new Error(data?.error || 'No se pudo crear el reto.');
  }
  return data.reto;
}

export async function fetchConductorRetos(): Promise<any[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/conductor/metas', { headers });
  const data = await parseJsonSafely<{ retos?: any[]; error?: string }>(res);
  if (!res.ok || !data) {
    return [];
  }
  return data.retos || [];
}

export async function fetchAdminRideHistory(maxRows = 50): Promise<RideSession[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/viajes/historial?limit=${maxRows}`, {
    headers,
    cache: 'no-store',
  });
  const data = await parseJsonSafely<{ rides?: ViajeDto[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo cargar el historial de viajes del administrador.');
  }
  return (data.rides || []).map(mapViajeDto);
}

export interface ViajeChatMessage {
  id: number;
  viaje_id: string;
  sender_uid: string;
  sender_role: 'passenger' | 'driver';
  sender_name: string;
  message: string;
  created_at: string;
}

export async function getViajeChatMessagesApi(rideId: string): Promise<ViajeChatMessage[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}/chat`, {
    headers,
    cache: 'no-store',
  });
  const data = await parseJsonSafely<{ messages?: ViajeChatMessage[]; error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudieron cargar los mensajes del chat.');
  }
  return data.messages || [];
}

export async function sendViajeChatMessageApi(
  rideId: string,
  message: string,
  senderRole: 'passenger' | 'driver',
  senderName: string
): Promise<ViajeChatMessage> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/viajes/${encodeURIComponent(rideId)}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message, senderRole, senderName }),
  });
  const data = await parseJsonSafely<{ message?: ViajeChatMessage; error?: string }>(res);
  if (!res.ok || !data?.message) {
    throw new Error(data?.error || 'No se pudo enviar el mensaje.');
  }
  return data.message;
}




