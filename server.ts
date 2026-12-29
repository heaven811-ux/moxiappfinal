import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  BLUEPRINT_LIMITS,
  canDriverWorkWithSplitStatus,
  formatProvisionalDateEs,
  getTariffForVehicle,
  isProvisionalPermissionExpired,
  resolveDriverStatus,
  VEHICLE_TYPE_META,
  type DriverAccountStatus,
  type KycDocType,
  type PassengerAccountStatus,
  type TariffSchemeConfig,
  type UserRole,
  type VehicleType,
} from './src/types/motoya.ts';
import { getSupabaseAdmin, isSupabaseConfigured } from './src/server/supabaseAdmin.ts';
import {
  clearAllPlateScanVerifications,
  clearPlateScanVerification,
  hasRecentPlateScanVerification,
  markPlateScanVerified,
  scanColombianPlateFromImage,
} from './src/server/geminiPlateScanner.ts';
import {
  acknowledgeViaje,
  adminApproveUserKycPhoto,
  adminDeleteUserKycPhoto,
  adminUpdateUserAndPhotos,
  adminUpdateVehicleDossier,
  type AdminApplicationsFilter,
  activateViajeByPassengerPlateVerification,
  activateViajeOvertime,
  ALL_KYC_DOC_TYPES,
  applyApprovedPagoToWallet,
  buildKycApplicationView,
  computeDocLists,
  createSoporteTicket,
  DRIVER_REQUIRED_DOCS,
  findOtpVerification,
  findPagoByRef,
  findPagoByRefOrWompiId,
  finishViaje,
  getActiveViajesForUser,
  getDemandRadarForDriver,
  getOfficialTariff,
  getPendingUnratedRideForRole,
  getSingleKycSignedUrl,
  getUserReputationSummary,
  getUsuarioByUid,
  getVehiculoByDriverUid,
  getVehiculoByPlate,
  getViajeByIdForParticipant,
  hasUnacceptedActiveRideWithPassenger,
  incrementOtpAttempts,
  insertPendingWompiTx,
  insertVerifiedManualLinkPago,
  isValidLiveImageDataUrl,
  isWompiTxIdAlreadyUsed,
  listAdminApplications,
  listAdminSoporteTickets,
  listAdminViajeHistory,
  listApprovedPagosForDriver,
  listAvailableVehiculos,
  listDirectUsuariosDirectory,
  listUserKycSignedUrls,
  listUserKycSignedUrlsFull,
  listUserSoporteTickets,
  listVehiculosByDriverUid,
  listViajeHistory,
  markOtpVerified,
  normalizeLicenseExpiryDate,
  type PagoWompiRow,
  recordViajeGpsTelemetry,
  registerOrUpdateDriverVehicle,
  releaseMapRideForStreetBoarding,
  replaceUserKycDocument,
  requestMapRide,
  resetTestingDataAndBalances,
  saveRegistrationOrSync,
  settleZeroBalanceWithPrepaidCredit,
  setVehiculoAvailability,
  activateDriverVehiculo,
  startViajeByPlate,
  submitViajeReview,
  type TransactionStatus,
  updateAdminApplicationStatus,
  updateAdminSplitUserStatus,
  updateAdminSoporteTicket,
  updateCreatedWompiTx,
  updateDirectWompiStatus,
  updateDriverLicenseExpiry,
  updateDriverVehicleGpsLocation,
  updateOfficialTariff,
  updatePassengerPresenceInSupabase,
  updateWebhookWompiStatus,
  uploadKycPhotosToBucket,
  upsertOtpVerification,
  listPlatformTeamMembers,
  listPlatformModerators,
  promoteUserToTeamRole,
  promoteUserToSupportRole,
  revokeTeamRole,
  revokeSupportRole,
  getUserAuthorityRole,
  assertActorCanManageTarget,
  type AuthorityRole,
  searchUsersForAdmin,
  createDirectChatTicket,
  listUserNotifications,
  markAllNotificationsReadForUser,
  markNotificationRead,
  createNotification,
  deleteNotification,
  deleteAllNotifications,
  createAdminReto,
  listAdminRetos,
  listActiveRetosForDriver,
  getViajeChatMessages,
  sendViajeChatMessage,
  findUsuarioByPhoneForAuth,
  hashPasswordScrypt,
  normalizeColombianPhone10,
  verifyPasswordScrypt,
  deleteUsuarioCompletoAdmin,
  admitirUsuarioAdmin,
  desbloquearYRestaurarUsuarioAdmin,
  type UsuarioRow,
} from './src/server/supabaseRepo.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const WOMPI_SANDBOX_BASE = 'https://sandbox.wompi.co/v1';
const WOMPI_PRODUCTION_BASE = 'https://production.wompi.co/v1';
const DEFAULT_WOMPI_PAYMENT_LINK = 'https://checkout.wompi.co/l/VPOS_I7LJ4N';

// ============================================================================
// Firebase Auth Token Verification (no IAM required)
// ============================================================================
interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const parsed = JSON.parse(raw) as FirebaseAppletConfig;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('firebase-applet-config.json does not contain a valid projectId.');
  }
  return parsed.projectId;
}

const projectId = loadFirebaseProjectId();
const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
const adminAuth = getAuth(adminApp);

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
  authUsuarioRow?: UsuarioRow | null;
}

function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

const SESSION_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const SESSION_SIGNING_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

interface MoxiSessionPayload {
  uid: string;
  phone: string;
  role: string;
  iat: number;
  exp: number;
}

function signMoxiSessionToken(payload: { uid: string; phone: string; role: string }): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: MoxiSessionPayload = {
    uid: payload.uid,
    phone: payload.phone,
    role: payload.role,
    iat: nowSec,
    exp: nowSec + SESSION_TOKEN_TTL_SECONDS,
  };
  const bodyB64 = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(bodyB64)
    .digest('base64url');
  return `moxi_v1.${bodyB64}.${sigB64}`;
}

function verifyMoxiSessionToken(token: string): MoxiSessionPayload | null {
  if (!token || !token.startsWith('moxi_v1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'moxi_v1') return null;
  const [, bodyB64, sigB64] = parts;
  if (!bodyB64 || !sigB64) return null;
  const expectedSigB64 = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(bodyB64)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as MoxiSessionPayload;
    if (!parsed || typeof parsed.uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(parsed.uid)) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(parsed.exp) || parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function resolveDecodedAuthFromToken(idToken: string): Promise<{
  decoded?: DecodedIdToken;
  userRow?: UsuarioRow | null;
  unverifiedEmail?: boolean;
}> {
  if (idToken.startsWith('moxi_v1.')) {
    const session = verifyMoxiSessionToken(idToken);
    if (!session) return {};
    const userRow = await getUsuarioByUid(session.uid);
    if (!userRow) return {};
    const phone10 = normalizeColombianPhone10(userRow.phone || session.phone);
    const decoded = {
      uid: userRow.uid,
      email: userRow.email || '',
      email_verified: true,
      phone_number: phone10 ? `+57${phone10}` : userRow.phone || undefined,
      name: userRow.full_name || '',
    } as unknown as DecodedIdToken;
    return { decoded, userRow };
  }

  const decoded = await withPromiseTimeout(
    adminAuth.verifyIdToken(idToken),
    10_000,
    'Tiempo de espera agotado validando la sesión con Firebase.'
  );
  if (!decoded.email_verified) {
    return { unverifiedEmail: true };
  }
  return { decoded };
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Falta token de autenticación Bearer.' });
    return;
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token vacío.' });
    return;
  }

  try {
    const result = await resolveDecodedAuthFromToken(idToken);
    if (result.unverifiedEmail) {
      res.status(403).json({ error: 'La cuenta debe tener correo verificado.' });
      return;
    }
    if (!result.decoded) {
      res.status(401).json({ error: 'Sesión inválida o expirada.' });
      return;
    }
    req.authUser = result.decoded;
    if (result.userRow !== undefined) {
      req.authUsuarioRow = result.userRow;
    }
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isTransientDb =
      msg.includes('Supabase') ||
      msg.includes('Tiempo de espera') ||
      msg.includes('fetch failed') ||
      msg.includes('ETIMEDOUT') ||
      msg.includes('ECONNREFUSED');
    if (isTransientDb) {
      res.status(503).json({ error: 'No pudimos conectar con la base de datos. Reintenta en unos segundos.' });
      return;
    }
    res.status(401).json({ error: 'Sesión inválida o expirada.' });
  }
}

async function resolveUserAuthority(
  decoded?: DecodedIdToken,
  preloadedUserRow?: UsuarioRow | null
): Promise<AuthorityRole> {
  if (!decoded || !decoded.uid || !decoded.email_verified) return 'USER';
  try {
    const { authorityRole } = await getUserAuthorityRole(decoded.uid, preloadedUserRow);
    return authorityRole;
  } catch {
    return 'USER';
  }
}

async function isSuperAdminUser(decoded?: DecodedIdToken): Promise<boolean> {
  return (await resolveUserAuthority(decoded)) === 'SUPER_ADMIN';
}

async function isAdminUser(decoded?: DecodedIdToken): Promise<boolean> {
  const level = await resolveUserAuthority(decoded);
  return level === 'SUPER_ADMIN' || level === 'ADMIN';
}

async function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const allowed = await isSuperAdminUser(req.authUser);
    if (!allowed) {
      res.status(403).json({
        error: 'Acceso denegado. Esta operación es exclusiva del Administrador Principal (SUPER_ADMIN).',
      });
      return;
    }
    next();
  } catch {
    res.status(403).json({
      error: 'Acceso denegado. No se pudo validar el rol SUPER_ADMIN.',
    });
  }
}

async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const allowed = await isAdminUser(req.authUser);
    if (!allowed) {
      res.status(403).json({
        error: 'Acceso denegado. Esta operación requiere rol SUPER_ADMIN o ADMIN en Supabase.',
      });
      return;
    }
    next();
  } catch {
    res.status(403).json({
      error: 'Acceso denegado. No se pudo validar el rol ADMIN.',
    });
  }
}

async function isSupportUser(decoded?: DecodedIdToken): Promise<boolean> {
  const level = await resolveUserAuthority(decoded);
  return level === 'SUPER_ADMIN' || level === 'ADMIN' || level === 'SOPORTE';
}

async function requireSupportOrAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const allowed = await isSupportUser(req.authUser);
    if (!allowed) {
      res.status(403).json({
        error: 'Acceso denegado. Esta operación requiere rol SUPER_ADMIN, ADMIN o SOPORTE.',
      });
      return;
    }
    next();
  } catch {
    res.status(403).json({
      error: 'Acceso denegado. No se pudo validar el rol de moderación.',
    });
  }
}

function asyncHandler(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

// ============================================================================
// Validation & Cryptographic Helpers
// ============================================================================
function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

function isValidOtpPhoneDigits(digits: string): boolean {
  return /^\d{10,12}$/.test(digits);
}

function isValidColombianPhone(phone: string): boolean {
  return /^3\d{9}$/.test(phone);
}

function isValidPlate(plate: string): boolean {
  return /^[A-Z0-9]{5,8}$/.test(plate);
}

function isValidRef(ref: string): boolean {
  return /^[A-Za-z0-9_-]{4,64}$/.test(ref);
}

function isValidWompiTransactionId(txId: string): boolean {
  return /^[A-Za-z0-9_-]{4,80}$/.test(txId);
}

function validateAllowedTwilioUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'api.twilio.com') {
    throw new Error('URL de Twilio no permitida.');
  }
  return parsed;
}

function getWompiConfig() {
  const publicKey = (process.env.WOMPI_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.WOMPI_PRIVATE_KEY || '').trim();
  const eventsSecret = (process.env.WOMPI_EVENTS_SECRET || '').trim();
  const integritySecret = (process.env.WOMPI_INTEGRITY_SECRET || '').trim();
  const rawEnv = (process.env.WOMPI_ENV || '').trim().toLowerCase();
  const keySuggestsProd = privateKey.startsWith('prv_prod_') || publicKey.startsWith('pub_prod_');
  const keySuggestsTest = privateKey.startsWith('prv_test_') || publicKey.startsWith('pub_test_');
  const env: 'sandbox' | 'production' = keySuggestsProd
    ? 'production'
    : keySuggestsTest
    ? 'sandbox'
    : rawEnv === 'production'
    ? 'production'
    : 'sandbox';
  const baseUrl = env === 'production' ? WOMPI_PRODUCTION_BASE : WOMPI_SANDBOX_BASE;
  const configured = Boolean(publicKey && privateKey && eventsSecret && integritySecret);

  return {
    configured,
    publicKey,
    privateKey,
    eventsSecret,
    integritySecret,
    env,
    baseUrl,
  };
}

function validateAllowedWompiUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('La URL de Wompi debe usar HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'sandbox.wompi.co' && host !== 'production.wompi.co') {
    throw new Error('Dominio de Wompi no permitido.');
  }
  return parsed;
}

function computeWompiIntegritySignature(
  reference: string,
  amountInCents: number,
  currency: string,
  integritySecret: string
): string {
  const payload = `${reference}${amountInCents}${currency}${integritySecret}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function safeGetNestedProperty(root: unknown, dotPath: string): unknown {
  if (!dotPath || dotPath.length > 100) return undefined;
  const parts = dotPath.split('.');
  if (parts.length > 5) return undefined;

  let current: unknown = root;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') {
      return undefined;
    }
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex.toUpperCase(), 'utf8');
  const b = Buffer.from(bHex.toUpperCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyWompiWebhookSignature(
  body: Record<string, unknown>,
  headerChecksum: string,
  eventsSecret: string
): boolean {
  const sigObj = body.signature as Record<string, unknown> | undefined;
  const dataObj = body.data as Record<string, unknown> | undefined;
  const timestamp = body.timestamp;

  if (!sigObj || !dataObj || (typeof timestamp !== 'number' && typeof timestamp !== 'string')) {
    return false;
  }

  const properties = sigObj.properties;
  const bodyChecksum = typeof sigObj.checksum === 'string' ? sigObj.checksum.trim() : '';

  if (!Array.isArray(properties) || properties.length === 0 || properties.length > 10 || !bodyChecksum) {
    return false;
  }

  let concatenated = '';
  for (const prop of properties) {
    if (typeof prop !== 'string') return false;
    const val = safeGetNestedProperty(dataObj, prop);
    if (val === undefined || val === null || typeof val === 'object') {
      return false;
    }
    concatenated += String(val);
  }
  concatenated += String(timestamp);
  concatenated += eventsSecret;

  const expectedChecksum = crypto.createHash('sha256').update(concatenated).digest('hex').toUpperCase();
  if (!timingSafeHexEqual(expectedChecksum, bodyChecksum)) {
    return false;
  }
  if (headerChecksum && !timingSafeHexEqual(expectedChecksum, headerChecksum.trim())) {
    return false;
  }
  return true;
}

function mapWompiStatus(rawStatus: unknown): TransactionStatus {
  const upper = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (upper === 'APPROVED') return 'APPROVED';
  if (upper === 'DECLINED' || upper === 'VOIDED') return 'DECLINED';
  if (upper === 'ERROR') return 'ERROR';
  return 'PENDING';
}

// ============================================================================
// Direct Wompi GET /v1/transactions/{id} Sync & 3-Second Background Polling
// ============================================================================
const inFlightWompiSync = new Map<string, Promise<PagoWompiRow | null>>();
const lastWompiCheckAt = new Map<string, number>();
const activePollTimers = new Map<string, ReturnType<typeof setInterval>>();

async function syncTransactionStatusFromWompi(
  referenciaUnica: string
): Promise<PagoWompiRow | null> {
  const existingPromise = inFlightWompiSync.get(referenciaUnica);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<PagoWompiRow | null> => {
    const row = await findPagoByRef(referenciaUnica);
    const cfg = getWompiConfig();
    if (!row || row.estado !== 'PENDING' || !row.wompi_transaction_id || !cfg.configured) {
      return row;
    }

    lastWompiCheckAt.set(referenciaUnica, Date.now());
    const txLookupUrl = validateAllowedWompiUrl(
      `${cfg.baseUrl}/transactions/${encodeURIComponent(row.wompi_transaction_id)}`
    );

    const resp = await fetch(txLookupUrl.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.privateKey}`,
      },
    });
    if (!resp.ok) {
      return row;
    }

    const json = (await resp.json()) as {
      data?: {
        id?: string;
        status?: string;
        amount_in_cents?: number;
        currency?: string;
        reference?: string;
        finalized_at?: string;
      };
    };

    const tx = json?.data;
    if (!tx) return row;

    const mappedStatus = mapWompiStatus(tx.status);
    if (mappedStatus === 'PENDING') {
      return row;
    }

    const officialWompiId =
      typeof tx.id === 'string' && tx.id.trim() ? tx.id.trim() : row.wompi_transaction_id;
    const nowIso = new Date().toISOString();

    if (mappedStatus === 'APPROVED') {
      const currencyOk =
        typeof tx.currency === 'string' && tx.currency.trim().toUpperCase() === 'COP';
      const amountOk = Number(tx.amount_in_cents) === row.monto_en_centavos;
      const refOk = !tx.reference || tx.reference === row.referencia_unica;
      if (!officialWompiId || !currencyOk || !amountOk || !refOk) {
        return updateDirectWompiStatus({
          referenciaUnica: row.referencia_unica,
          estado: 'ERROR',
          wompiTransactionId: officialWompiId,
          fechaAprobacion: null,
        });
      }
    }

    const finalizedIso =
      typeof tx.finalized_at === 'string' && !Number.isNaN(Date.parse(tx.finalized_at))
        ? new Date(tx.finalized_at).toISOString()
        : nowIso;
    const fechaAprobacion = mappedStatus === 'APPROVED' ? finalizedIso : null;

    return updateDirectWompiStatus({
      referenciaUnica: row.referencia_unica,
      estado: mappedStatus,
      wompiTransactionId: officialWompiId,
      fechaAprobacion,
    });
  })()
    .catch(async () => findPagoByRef(referenciaUnica).catch(() => null))
    .finally(() => {
      inFlightWompiSync.delete(referenciaUnica);
    });

  inFlightWompiSync.set(referenciaUnica, task);
  return task;
}

function stopWompiBackgroundPolling(referenciaUnica: string) {
  const timer = activePollTimers.get(referenciaUnica);
  if (timer) {
    clearInterval(timer);
    activePollTimers.delete(referenciaUnica);
  }
}

function startWompiBackgroundPolling(referenciaUnica: string) {
  stopWompiBackgroundPolling(referenciaUnica);
  let attempts = 0;
  const maxAttempts = 100;

  const timer = setInterval(() => {
    attempts += 1;
    void syncTransactionStatusFromWompi(referenciaUnica).then((updated) => {
      if (!updated || updated.estado !== 'PENDING' || attempts >= maxAttempts) {
        stopWompiBackgroundPolling(referenciaUnica);
      }
    });
  }, 3000);

  activePollTimers.set(referenciaUnica, timer);
}

// ============================================================================
// Express App & Routes (All Data Persisted in Supabase)
// ============================================================================
const app = express();
app.set('trust proxy', 1);
app.use('/api/auth/registro-celular', express.json({ limit: '8mb' }));
app.use('/api/registro/solicitud', express.json({ limit: '6mb' }));
app.use('/api/registro/sincronizar', express.json({ limit: '6mb' }));
app.use('/api/usuario/kyc-doc/reemplazar', express.json({ limit: '4mb' }));
app.use('/api/admin/usuarios/:uid/editar', express.json({ limit: '10mb' }));
app.use('/api/admin/usuarios/:uid/vehiculo/editar', express.json({ limit: '10mb' }));
app.use('/api/vehiculos/leer-placa', express.json({ limit: '2mb' }));
app.use('/api/vehiculos/verificar-placa-conectar', express.json({ limit: '2mb' }));
app.use('/api/viajes/:rideId/validar-placa-pasajero', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ limit: '20mb', extended: true }));

// ============================================================================
// 1. User Profile & Private KYC Documents (usuarios + kyc-documentos)
// ============================================================================
app.get(
  '/api/usuario/perfil',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const targetUid = req.authUser!.uid;
    const profilePromise =
      req.authUsuarioRow !== undefined
        ? Promise.resolve(req.authUsuarioRow)
        : getUsuarioByUid(targetUid);
    const vehiclePromise = withPromiseTimeout(
      getVehiculoByDriverUid(targetUid, req.authUsuarioRow?.active_plate),
      6_000,
      'Tiempo agotado consultando vehículo.'
    );
    const [profileRes, initialVehicleRes] = await Promise.allSettled([
      profilePromise,
      vehiclePromise,
    ]);
    if (profileRes.status === 'rejected') {
      throw profileRes.reason;
    }
    const profile = profileRes.value;
    const authorityRole: AuthorityRole = await withPromiseTimeout(
      resolveUserAuthority(req.authUser, profile),
      5_000,
      'Tiempo agotado validando rol.'
    ).catch(() => {
      const upper = String(profile?.role || '').trim().toUpperCase();
      if (upper === 'SUPER_ADMIN' || upper === 'ADMIN' || upper === 'SOPORTE') {
        return upper as AuthorityRole;
      }
      if (upper === 'MODERADOR' || upper === 'COORDINADOR') {
        return 'SOPORTE';
      }
      return 'USER' as AuthorityRole;
    });
    let vehicle =
      profile && initialVehicleRes.status === 'fulfilled' ? initialVehicleRes.value : null;
    if (
      profile &&
      profile.active_plate &&
      initialVehicleRes.status === 'fulfilled' &&
      (!vehicle || vehicle.plate !== profile.active_plate)
    ) {
      try {
        vehicle = await withPromiseTimeout(
          getVehiculoByDriverUid(targetUid, profile.active_plate),
          5_000,
          'Tiempo agotado consultando placa activa.'
        );
      } catch {
        // Keep initial vehicle or null if secondary lookup fails
      }
    }
    if (profile) {
      const { submittedDocs, missingDocs } = computeDocLists(
        profile.role,
        profile.foto_perfil_path,
        vehicle,
        {
          uid: profile.uid,
          cedulaFrentePath: profile.cedula_frente_path,
          selfieWithIdPath: profile.selfie_con_cedula_path,
          platePhotoPath: profile.plate_photo_path,
          existingSubmitted: profile.documentos_subidos,
        }
      );
      profile.documentos_subidos = submittedDocs;
      profile.documentos_pendientes = missingDocs;
      if (vehicle) {
        vehicle.documentos_subidos = submittedDocs;
        vehicle.documentos_pendientes = missingDocs;
        const profAcctUpper = String(profile.account_status || '').trim().toUpperCase();
        const profEstVerUpper = String(profile.estado_verificacion || '').trim().toUpperCase();
        const profApprovedOrVerified =
          profAcctUpper === 'APROBADO' ||
          profEstVerUpper === 'VERIFICADO' ||
          profEstVerUpper === 'APROBADO';
        const profConPermiso =
          !profApprovedOrVerified &&
          (profAcctUpper === 'PENDIENTE_CON_PERMISO' ||
            profEstVerUpper === 'PENDIENTE_CON_PERMISO');
        const profSinPermiso =
          !profApprovedOrVerified &&
          !profConPermiso &&
          (profAcctUpper === 'PENDIENTE_SIN_PERMISO' ||
            profEstVerUpper === 'PENDIENTE_SIN_PERMISO');
        vehicle.verification_status = profApprovedOrVerified
          ? 'APROBADO'
          : profile.account_status === 'RECHAZADO' || vehicle.verification_status === 'RECHAZADO'
          ? 'RECHAZADO'
          : profConPermiso
          ? 'PENDIENTE_CON_PERMISO'
          : profSinPermiso
          ? 'PENDIENTE_SIN_PERMISO'
          : profile.account_status;
        vehicle.permiso_provisional_hasta = profApprovedOrVerified
          ? null
          : profile.permiso_provisional_hasta ?? vehicle.permiso_provisional_hasta ?? null;
      }
    }
    const isSuperAdmin = authorityRole === 'SUPER_ADMIN';
    const isAdmin = authorityRole === 'SUPER_ADMIN' || authorityRole === 'ADMIN';
    const isSupport =
      authorityRole === 'SUPER_ADMIN' ||
      authorityRole === 'ADMIN' ||
      authorityRole === 'SOPORTE';
    res.json({
      profile,
      vehicle,
      isSuperAdmin,
      isAdmin,
      isSupport,
      authorityRole,
      supabaseConfigured: isSupabaseConfigured(),
    });
  })
);

app.get(
  '/api/usuario/kyc-docs',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const full = await listUserKycSignedUrlsFull(req.authUser!.uid);
    res.json({ docs: full.photos, storageFiles: full.storageFiles });
  })
);

app.post(
  '/api/usuario/kyc-doc/reemplazar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const docType = typeof body.docType === 'string' ? (body.docType.trim() as KycDocType) : null;
    const imageDataUrl = body.imageDataUrl;

    if (!docType || !ALL_KYC_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Tipo de documento KYC inválido.' });
      return;
    }
    if (!isValidLiveImageDataUrl(imageDataUrl)) {
      res.status(400).json({
        error: 'La fotografía debe capturarse en vivo desde la cámara en formato JPEG/PNG/WebP válido.',
      });
      return;
    }

    const rawLicenseExpiry =
      body.licenseExpiry ?? body.licenciaVencimiento ?? body.licencia_vencimiento;
    const licenseExpiry =
      docType === 'driver_license' && typeof rawLicenseExpiry === 'string' && rawLicenseExpiry.trim()
        ? normalizeLicenseExpiryDate(rawLicenseExpiry)
        : null;
    if (
      docType === 'driver_license' &&
      typeof rawLicenseExpiry === 'string' &&
      rawLicenseExpiry.trim() &&
      !licenseExpiry
    ) {
      res.status(400).json({
        error: 'La fecha de vencimiento de la licencia de conducción debe tener formato YYYY-MM-DD válido.',
      });
      return;
    }

    const vehicleType = parseOptionalVehicleType(body.vehicleType) || undefined;
    const plate =
      typeof body.plate === 'string' && body.plate.trim()
        ? body.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : undefined;
    const rawSoatExpiry = body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry;
    const soatVencimiento =
      typeof rawSoatExpiry === 'string' && rawSoatExpiry.trim()
        ? normalizeLicenseExpiryDate(rawSoatExpiry)
        : undefined;
    const rawTecnoExpiry =
      body.tecnomecanicaVencimiento ??
      body.tecnoVencimiento ??
      body.tecno_vencimiento ??
      body.tecnomecanicaExpiry;
    const tecnomecanicaVencimiento =
      typeof rawTecnoExpiry === 'string' && rawTecnoExpiry.trim()
        ? normalizeLicenseExpiryDate(rawTecnoExpiry)
        : undefined;

    const result = await replaceUserKycDocument({
      uid: req.authUser!.uid,
      docType,
      imageDataUrl,
      licenseExpiry,
      soatVencimiento,
      tecnomecanicaVencimiento,
      vehicleType,
      plate,
    });

    res.json(result);
  })
);

app.post(
  '/api/usuario/licencia-vencimiento',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const raw = body.licenseExpiry ?? body.licenciaVencimiento ?? body.licencia_vencimiento;
    const licenseExpiry = normalizeLicenseExpiryDate(raw);
    if (!licenseExpiry) {
      res.status(400).json({
        error: 'Ingresa una fecha de vencimiento válida (formato YYYY-MM-DD) para tu licencia de conducción.',
      });
      return;
    }
    const result = await updateDriverLicenseExpiry(req.authUser!.uid, licenseExpiry);
    res.json({ ok: true, ...result });
  })
);

app.get(
  '/api/usuarios/:targetUid/reputacion',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid =
      typeof req.params.targetUid === 'string' ? req.params.targetUid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Identificador de usuario inválido.' });
      return;
    }
    const requestedAnonymous = req.query.anonymous === '1' || req.query.anonymous === 'true';
    const hasPendingRideWithTarget = await hasUnacceptedActiveRideWithPassenger(
      req.authUser!.uid,
      targetUid
    );
    const reputation = await getUserReputationSummary(targetUid, {
      anonymous: requestedAnonymous || hasPendingRideWithTarget,
    });
    if (!reputation) {
      res.status(404).json({ error: 'Usuario no encontrado en Moxi.' });
      return;
    }
    res.json({ reputation });
  })
);

// ============================================================================
// 2. Vehicles & Plates (vehiculos_documentos)
// ============================================================================
function parseOptionalVehicleType(raw: unknown): VehicleType | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  if (clean === 'moto' || clean === 'taxi' || clean === 'carro') {
    return clean;
  }
  return undefined;
}

app.get(
  '/api/vehiculos/disponibles',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 40);
    const maxRows = Number.isFinite(rawLimit) ? Math.max(1, Math.min(40, Math.round(rawLimit))) : 40;
    const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const rawLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
    const nearLat = Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90 ? rawLat : null;
    const nearLng = Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180 ? rawLng : null;
    const rawRadius = req.query.radiusMeters !== undefined ? Number(req.query.radiusMeters) : 4000;
    const maxRadiusMeters = Number.isFinite(rawRadius)
      ? Math.max(500, Math.min(10_000, Math.round(rawRadius)))
      : 4000;
    const vehicleType = parseOptionalVehicleType(req.query.vehicleType);
    const plates = await listAvailableVehiculos(
      maxRows,
      nearLat,
      nearLng,
      vehicleType ?? null,
      maxRadiusMeters
    );
    res.json({ plates });
  })
);

app.post(
  '/api/vehiculos/ubicacion',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const rawSpeed = body.speedKmh;
    const speedKmh =
      rawSpeed === null || rawSpeed === undefined
        ? null
        : Number.isFinite(Number(rawSpeed)) && Number(rawSpeed) >= 0
        ? Number(rawSpeed)
        : null;

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Coordenadas GPS inválidas.' });
      return;
    }

    const result = await updateDriverVehicleGpsLocation({
      driverUid: req.authUser!.uid,
      lat,
      lng,
      speedKmh,
    });
    res.json(result);
  })
);

app.post(
  '/api/pasajero/presencia',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const buscandoMoto = Boolean(body.buscandoMoto);

    if (!buscandoMoto) {
      const result = await updatePassengerPresenceInSupabase({
        uid: req.authUser!.uid,
        buscandoMoto: false,
      });
      res.json(result);
      return;
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Coordenadas GPS inválidas para radar de presencia.' });
      return;
    }

    const result = await updatePassengerPresenceInSupabase({
      uid: req.authUser!.uid,
      buscandoMoto: true,
      lat,
      lng,
    });
    res.json(result);
  })
);

app.get(
  '/api/conductor/radar-demanda',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const rawLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
    const driverLat =
      Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90 ? rawLat : null;
    const driverLng =
      Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180 ? rawLng : null;

    const radar = await getDemandRadarForDriver({
      driverUid: req.authUser!.uid,
      driverLat,
      driverLng,
    });
    res.json(radar);
  })
);

app.get(
  '/api/vehiculos/mi-moto',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const profile = await getUsuarioByUid(req.authUser!.uid);
    const vehicle = await getVehiculoByDriverUid(req.authUser!.uid, profile?.active_plate);
    if (profile && vehicle) {
      vehicle.verification_status =
        profile.account_status === 'RECHAZADO' || vehicle.verification_status === 'RECHAZADO'
          ? 'RECHAZADO'
          : profile.account_status;
      vehicle.permiso_provisional_hasta =
        profile.permiso_provisional_hasta ?? vehicle.permiso_provisional_hasta ?? null;
    }
    res.json({ vehicle });
  })
);

app.get(
  '/api/vehiculos/mis-vehiculos',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const profile = await getUsuarioByUid(req.authUser!.uid);
    const vehicles = await listVehiculosByDriverUid(req.authUser!.uid);
    res.json({
      vehicles,
      activePlate: profile?.active_plate || vehicles[0]?.plate || '',
    });
  })
);

app.post(
  '/api/vehiculos/activar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPlate = typeof body.plate === 'string' ? body.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!isValidPlate(cleanPlate)) {
      res.status(400).json({ error: 'Placa inválida para activar vehículo.' });
      return;
    }
    clearAllPlateScanVerifications(req.authUser!.uid);
    const result = await activateDriverVehiculo(req.authUser!.uid, cleanPlate);
    res.json(result);
  })
);

app.post(
  '/api/vehiculos/registrar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const vehicleType =
      parseOptionalVehicleType(body.vehicleType ?? body.tipo_vehiculo) || 'moto';
    const rawPlate =
      typeof body.plate === 'string'
        ? body.plate
        : typeof body.placa === 'string'
        ? body.placa
        : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const meta = VEHICLE_TYPE_META[vehicleType];
    const rawMotoBrand = body.motoBrand ?? body.marca;
    const motoBrand =
      typeof rawMotoBrand === 'string' ? rawMotoBrand.trim().slice(0, 40) : '';
    const rawMotoModel = body.motoModel ?? body.modelo;
    const motoModel =
      typeof rawMotoModel === 'string' && rawMotoModel.trim()
        ? rawMotoModel.trim().slice(0, 50)
        : meta.defaultModel;
    const rawMotoColor = body.motoColor ?? body.color;
    const motoColor =
      typeof rawMotoColor === 'string' ? rawMotoColor.trim().slice(0, 30) : '';
    const setAsActive = body.setAsActive !== false;
    const photos = (body.photos && typeof body.photos === 'object' ? body.photos : {}) as Partial<
      Record<KycDocType, unknown>
    >;

    if (!isValidPlate(cleanPlate) || cleanPlate.length !== 6) {
      res.status(400).json({
        error: `Ingresa una placa colombiana válida de 6 caracteres (${meta.plateHint}).`,
      });
      return;
    }
    if (motoBrand.length < 2 || motoColor.length < 2) {
      res.status(400).json({
        error: `Ingresa la marca y el color de tu ${meta.label.toLowerCase()}.`,
      });
      return;
    }
    for (const docType of ALL_KYC_DOC_TYPES) {
      const candidate = photos[docType];
      if (
        candidate !== undefined &&
        candidate !== null &&
        candidate !== '' &&
        !isValidLiveImageDataUrl(candidate)
      ) {
        res.status(400).json({
          error: `La fotografía adjunta (${docType}) no tiene un formato de imagen válido.`,
        });
        return;
      }
    }

    const soatVencimiento = normalizeLicenseExpiryDate(
      body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry
    );
    const tecnomecanicaVencimiento = normalizeLicenseExpiryDate(
      body.tecnomecanicaVencimiento ??
        body.tecnoVencimiento ??
        body.tecno_vencimiento ??
        body.tecnomecanicaExpiry
    );
    const licenciaVencimiento = normalizeLicenseExpiryDate(
      body.licenciaVencimiento ?? body.licencia_vencimiento ?? body.licenseExpiry
    );

    const existingVehForPlate = await getVehiculoByPlate(cleanPlate);
    if (!existingVehForPlate) {
      if (!isValidLiveImageDataUrl(photos.plate_photo)) {
        res.status(400).json({
          error: `Debes capturar la Foto de placa en vivo de tu ${meta.label.toLowerCase()}.`,
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.vehicle_photo)) {
        res.status(400).json({
          error: `Debes subir la Foto completa de tu ${meta.label.toLowerCase()}.`,
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.property_card)) {
        res.status(400).json({
          error: `Debes subir la Tarjeta de Propiedad de tu ${meta.label.toLowerCase()}.`,
        });
        return;
      }
    }
    if (!soatVencimiento) {
      res.status(400).json({
        error: `Ingresa la fecha de vencimiento del SOAT de tu ${meta.label.toLowerCase()}.`,
      });
      return;
    }
    if (!tecnomecanicaVencimiento) {
      res.status(400).json({
        error: `Ingresa la fecha de vencimiento de la Revisión Tecnomecánica de tu ${meta.label.toLowerCase()}.`,
      });
      return;
    }

    const result = await registerOrUpdateDriverVehicle({
      uid: req.authUser!.uid,
      plate: cleanPlate,
      vehicleType,
      motoBrand,
      motoModel,
      motoColor,
      photos,
      soatVencimiento,
      tecnomecanicaVencimiento,
      licenciaVencimiento,
      setAsActive,
    });
    res.status(201).json(result);
  })
);

app.get(
  '/api/vehiculos/:plate',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawPlate = typeof req.params.plate === 'string' ? req.params.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!isValidPlate(cleanPlate)) {
      res.json({ vehicle: null });
      return;
    }
    const vehicle = await getVehiculoByPlate(cleanPlate);
    if (!vehicle) {
      res.json({ vehicle: null });
      return;
    }
    const driverUser = await getUsuarioByUid(vehicle.driver_uid);
    const effectiveStatus =
      driverUser?.account_status === 'RECHAZADO' || vehicle.verification_status === 'RECHAZADO'
        ? 'RECHAZADO'
        : driverUser?.account_status ?? vehicle.verification_status;
    const provisionalUntil =
      driverUser?.permiso_provisional_hasta ?? vehicle.permiso_provisional_hasta ?? null;
    res.json({
      vehicle: {
        ...vehicle,
        driver_name: driverUser?.full_name || vehicle.driver_name,
        verification_status: effectiveStatus,
        permiso_provisional_hasta: provisionalUntil,
      },
    });
  })
);

app.post(
  '/api/vehiculos/leer-placa',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const imageDataUrl = body.imageDataUrl;
    if (!isValidLiveImageDataUrl(imageDataUrl)) {
      res.status(400).json({
        error: 'Captura una fotografía válida de la placa usando la cámara en vivo.',
      });
      return;
    }

    const scan = await scanColombianPlateFromImage(imageDataUrl);
    if (!scan.isPlateVisible || scan.isBlurryOrUnreadable || !isValidPlate(scan.plateText)) {
      res.status(422).json({
        error:
          'No pudimos leer la placa con claridad (foto borrosa o fuera de enfoque). Toma la foto nuevamente o usa la edición manual si la placa está muy sucia.',
        reason: scan.reason,
      });
      return;
    }

    let evidencePath: string | null = null;
    try {
      const header = req.headers.authorization || '';
      if (header.startsWith('Bearer ')) {
        const token = header.slice('Bearer '.length).trim();
        if (token) {
          const authRes = await resolveDecodedAuthFromToken(token).catch(() => null);
          if (authRes?.decoded?.uid) {
            const uploaded = await uploadKycPhotosToBucket(authRes.decoded.uid, {
              plate_photo: imageDataUrl,
            });
            evidencePath = uploaded.plate_photo || null;
          }
        }
      }
    } catch {
      // Evidence upload will also be persisted on registration submit
    }

    res.json({
      plateText: scan.plateText,
      reason: scan.reason,
      evidencePath,
    });
  })
);

app.post(
  '/api/vehiculos/verificar-placa-conectar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPlate = typeof body.plate === 'string' ? body.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const imageDataUrl = body.imageDataUrl;

    if (!isValidLiveImageDataUrl(imageDataUrl)) {
      res.status(400).json({
        error: 'Debes capturar la fotografía de la placa directamente desde la cámara en vivo.',
      });
      return;
    }

    const uid = req.authUser!.uid;
    const profile = await getUsuarioByUid(uid);
    const vehicle = await getVehiculoByDriverUid(uid, cleanPlate || profile?.active_plate);
    if (!vehicle || vehicle.driver_uid !== uid) {
      res.status(404).json({
        error: 'No tienes una motocicleta registrada y vinculada a tu cuenta.',
      });
      return;
    }
    const profAcctUpper = String(profile?.account_status || '').trim().toUpperCase();
    const profEstVerUpper = String(profile?.estado_verificacion || '').trim().toUpperCase();
    const profApprovedOrVerified =
      profAcctUpper === 'APROBADO' ||
      profEstVerUpper === 'VERIFICADO' ||
      profEstVerUpper === 'APROBADO';
    const effectiveDriverStatus = profApprovedOrVerified
      ? 'APROBADO'
      : vehicle.verification_status === 'RECHAZADO'
      ? 'BLOQUEADO_CONDUCTOR'
      : resolveDriverStatus({
          driverStatus: profile?.estado_conductor,
          accountStatus: profile?.account_status ?? vehicle.verification_status,
          estadoVerificacion: profile?.estado_verificacion,
          role: profile?.role,
        });
    const provisionalUntil =
      profile?.permiso_provisional_hasta ?? vehicle.permiso_provisional_hasta ?? null;

    if (vehicle.is_blocked) {
      res.status(403).json({
        error: 'Tu motocicleta tiene bloqueos pendientes y no puede conectarse.',
      });
      return;
    }
    if (
      !canDriverWorkWithSplitStatus(
        effectiveDriverStatus,
        provisionalUntil,
        undefined,
        profile?.account_status ?? vehicle.verification_status,
        profile?.estado_verificacion
      )
    ) {
      if (effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR') {
        res.status(403).json({
          error:
            'Tu perfil de Conductor está bloqueado o rechazado por el Administrador. Tu cuenta de Pasajero sigue independiente.',
        });
        return;
      }
      if (
        isProvisionalPermissionExpired(
          profile?.account_status ?? 'PENDIENTE_VERIFICACION',
          provisionalUntil
        )
      ) {
        const formatted = formatProvisionalDateEs(provisionalUntil);
        res.status(403).json({
          error: `Tu permiso provisional de Conductor venció${formatted ? ` el ${formatted}` : ''}. Sube tus documentos pendientes para poder conectarte nuevamente.`,
        });
        return;
      }
      res.status(403).json({
        error:
          'Tu modo Conductor está en revisión sin permiso provisional para trabajar. Completa los documentos de tu moto y espera la aprobación del Administrador.',
      });
      return;
    }

    const pendingDriverRating = await getPendingUnratedRideForRole(uid, 'driver');
    if (pendingDriverRating) {
      res.status(403).json({
        error:
          'Tienes un viaje finalizado pendiente por calificar. Envía tu calificación con estrellas y comentario antes de conectarte.',
      });
      return;
    }

    const scan = await scanColombianPlateFromImage(imageDataUrl);
    if (!scan.isPlateVisible || scan.isBlurryOrUnreadable || !isValidPlate(scan.plateText)) {
      res.status(422).json({
        error:
          'La fotografía está borrosa o no se distingue la placa. Enfoca bien la placa amarilla de tu moto y tómala de nuevo.',
        detectedPlate: scan.plateText,
      });
      return;
    }

    if (scan.plateText !== vehicle.plate) {
      res.status(422).json({
        error: `La placa leída (${scan.plateText}) no coincide con tu placa aprobada (${vehicle.plate}). Verifica que sea tu moto registrada y toma la foto de nuevo.`,
        detectedPlate: scan.plateText,
        expectedPlate: vehicle.plate,
      });
      return;
    }

    markPlateScanVerified(uid, vehicle.plate);
    const updated = await setVehiculoAvailability(uid, vehicle.plate, true);
    res.json({
      verified: true,
      detectedPlate: scan.plateText,
      vehicle: updated,
    });
  })
);

app.post(
  '/api/vehiculos/disponibilidad',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPlate = typeof body.plate === 'string' ? body.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const isAvailable = Boolean(body.isAvailable);

    if (!isValidPlate(cleanPlate)) {
      res.status(400).json({ error: 'Placa inválida.' });
      return;
    }

    const uid = req.authUser!.uid;
    if (isAvailable) {
      if (!hasRecentPlateScanVerification(uid, cleanPlate)) {
        res.status(403).json({
          error:
            'Debes tomar una foto en vivo de la placa de tu moto con la cámara antes de conectarte en vía.',
        });
        return;
      }
    } else {
      clearPlateScanVerification(uid, cleanPlate);
    }

    const updated = await setVehiculoAvailability(uid, cleanPlate, isAvailable);
    res.json({ vehicle: updated });
  })
);

// ============================================================================
// 3. Rides & Taximeter Sessions (viajes) + Real-time SSE Stream
// ============================================================================
const rideStreamSubscribers = new Map<string, Set<Response>>();

function notifyRideParticipants(
  passengerUid?: string | null,
  driverUid?: string | null,
  rideId?: string | null
) {
  const uids = Array.from(new Set([passengerUid, driverUid].filter((v): v is string => Boolean(v))));
  if (uids.length === 0) return;
  const payload = `event: ride_sync\ndata: ${JSON.stringify({ rideId: rideId || '', ts: Date.now() })}\n\n`;
  for (const uid of uids) {
    const subs = rideStreamSubscribers.get(uid);
    if (!subs) continue;
    for (const res of subs) {
      try {
        res.write(payload);
      } catch {
        // Closed socket will be cleaned up on 'close'
      }
    }
  }
}

let supabaseRealtimeStarted = false;
function initSupabaseViajesRealtime() {
  if (supabaseRealtimeStarted || !isSupabaseConfigured()) return;
  supabaseRealtimeStarted = true;
  try {
    const sb = getSupabaseAdmin();
    sb.channel('viajes-live-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'viajes' },
        (payload) => {
          const rowNew = (payload.new || {}) as {
            ride_id?: string;
            passenger_uid?: string;
            driver_uid?: string;
            conductor_uid?: string;
          };
          const rowOld = (payload.old || {}) as {
            ride_id?: string;
            passenger_uid?: string;
            driver_uid?: string;
            conductor_uid?: string;
          };
          notifyRideParticipants(
            rowNew.passenger_uid || rowOld.passenger_uid,
            rowNew.driver_uid || rowNew.conductor_uid || rowOld.driver_uid || rowOld.conductor_uid,
            rowNew.ride_id || rowOld.ride_id
          );
        }
      )
      .subscribe();
  } catch (err) {
    console.warn(
      '[Realtime:viajes] No se pudo iniciar suscripción directa; usando eventos del servidor + sondeo.',
      err instanceof Error ? err.message : ''
    );
  }
}

app.get(
  '/api/viajes/stream',
  requireFirebaseAuth,
  (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

    let subs = rideStreamSubscribers.get(uid);
    if (!subs) {
      subs = new Set();
      rideStreamSubscribers.set(uid, subs);
    }
    subs.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(`: ping\n\n`);
      } catch {
        // Ignore
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const current = rideStreamSubscribers.get(uid);
      if (current) {
        current.delete(res);
        if (current.size === 0) {
          rideStreamSubscribers.delete(uid);
        }
      }
    });
  }
);

app.get('/api/config/supabase-public', (_req: Request, res: Response) => {
  const url = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  res.json({
    url: url || null,
    anonKey: anonKey || null,
  });
});

app.get(
  '/api/viajes/pendiente-calificacion',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const uid = req.authUser!.uid;
    const [pendingDriverRide, pendingPassengerRide] = await Promise.all([
      getPendingUnratedRideForRole(uid, 'driver'),
      getPendingUnratedRideForRole(uid, 'passenger'),
    ]);
    res.json({
      pendingDriverRide,
      pendingPassengerRide,
    });
  })
);

app.get(
  '/api/viajes/activo',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const active = await getActiveViajesForUser(req.authUser!.uid);
    res.json(active);
  })
);

app.get(
  '/api/viajes/historial',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const roleParam = req.query.role === 'driver' ? 'driver_uid' : 'passenger_uid';
    const rawLimit = Number(req.query.limit ?? 25);
    const maxRows = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 25;
    const rides = await listViajeHistory(req.authUser!.uid, roleParam, maxRows);
    res.json({ rides });
  })
);

app.get(
  '/api/viajes/:rideId',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }
    const ride = await getViajeByIdForParticipant(req.authUser!.uid, rideId);
    res.json({ ride });
  })
);

app.get(
  '/api/viajes/:rideId/chat',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const ride = await getViajeByIdForParticipant(req.authUser!.uid, rideId);
    if (!ride) {
      res.status(403).json({ error: 'No autorizado o viaje no encontrado.' });
      return;
    }
    const messages = await getViajeChatMessages(rideId);
    res.json({ messages });
  })
);

app.post(
  '/api/viajes/:rideId/chat',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const uid = req.authUser!.uid;
    const ride = await getViajeByIdForParticipant(uid, rideId);
    if (!ride) {
      res.status(403).json({ error: 'No autorizado o viaje no encontrado.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message : '';
    const senderRole = body.senderRole === 'driver' ? 'driver' : 'passenger';
    const senderName = typeof body.senderName === 'string' ? body.senderName : '';

    const newMsg = await sendViajeChatMessage(rideId, uid, senderRole, senderName, message);
    res.status(201).json({ message: newMsg });
  })
);

app.post(
  '/api/viajes/iniciar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPlate = typeof body.plate === 'string' ? body.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const pickupNote = typeof body.pickupNote === 'string' ? body.pickupNote.trim().slice(0, 140) : '';

    if (!isValidPlate(cleanPlate)) {
      res.status(400).json({ error: 'Placa inválida.' });
      return;
    }

    const ride = await startViajeByPlate({
      passengerUid: req.authUser!.uid,
      plate: cleanPlate,
      pickupNote,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.status(201).json({ ride });
  })
);

app.post(
  '/api/viajes/pedir-mapa',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const originLabel =
      typeof body.originLabel === 'string' ? body.originLabel.trim().slice(0, 120) : '';
    const destinationLabel =
      typeof body.destinationLabel === 'string' ? body.destinationLabel.trim().slice(0, 120) : '';
    const pickupNote =
      typeof body.pickupNote === 'string' ? body.pickupNote.trim().slice(0, 140) : '';
    const rawPlate = typeof body.preferredPlate === 'string' ? body.preferredPlate : '';
    const preferredPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const rawLat = body.pickupLat !== undefined && body.pickupLat !== null ? Number(body.pickupLat) : NaN;
    const rawLng = body.pickupLng !== undefined && body.pickupLng !== null ? Number(body.pickupLng) : NaN;
    const pickupLat =
      Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90 ? rawLat : null;
    const pickupLng =
      Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180 ? rawLng : null;
    const rawDestLat =
      body.destinationLat !== undefined && body.destinationLat !== null
        ? Number(body.destinationLat)
        : NaN;
    const rawDestLng =
      body.destinationLng !== undefined && body.destinationLng !== null
        ? Number(body.destinationLng)
        : NaN;
    const destinationLat =
      Number.isFinite(rawDestLat) && rawDestLat >= -90 && rawDestLat <= 90 ? rawDestLat : null;
    const destinationLng =
      Number.isFinite(rawDestLng) && rawDestLng >= -180 && rawDestLng <= 180 ? rawDestLng : null;
    const rawDistKm =
      body.routeDistanceKm !== undefined && body.routeDistanceKm !== null
        ? Number(body.routeDistanceKm)
        : NaN;
    const routeDistanceKm =
      Number.isFinite(rawDistKm) && rawDistKm >= 0 && rawDistKm <= 500
        ? Number(rawDistKm.toFixed(2))
        : null;
    const rawDurMin =
      body.routeDurationMinutes !== undefined && body.routeDurationMinutes !== null
        ? Number(body.routeDurationMinutes)
        : NaN;
    const routeDurationMinutes =
      Number.isFinite(rawDurMin) && rawDurMin >= 0 && rawDurMin <= 1440
        ? Math.round(rawDurMin)
        : null;
    const rawEst = Number(body.estimatedFare ?? 0);
    const estimatedFare =
      Number.isFinite(rawEst) && rawEst >= 0 ? Math.min(500000, Math.round(rawEst)) : 0;
    const vehicleType = parseOptionalVehicleType(body.vehicleType);

    if (destinationLabel.length < 2) {
      res.status(400).json({ error: 'Ingresa tu destino para calcular tarifa y pedir viaje en el mapa.' });
      return;
    }

    const ride = await requestMapRide({
      passengerUid: req.authUser!.uid,
      originLabel,
      destinationLabel,
      pickupNote,
      pickupLat,
      pickupLng,
      destinationLat,
      destinationLng,
      routeDistanceKm,
      routeDurationMinutes,
      estimatedFare,
      preferredPlate: isValidPlate(preferredPlate) ? preferredPlate : undefined,
      vehicleType,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.status(201).json({ ride });
  })
);

// Free OpenStreetMap Nominatim (Colombia countrycodes=co) + OSRM street routing proxy
const osmProxyCache = new Map<string, { expiresAt: number; payload: unknown }>();
const OSM_PROXY_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'MoxiColombiaApp/1.0 (https://moxi.app; soporte@moxi.app)',
};

app.get(
  '/api/osm/search',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const viewbox = typeof req.query.viewbox === 'string' ? req.query.viewbox.trim() : '';
    if (q.length < 2) {
      res.json([]);
      return;
    }

    const cacheKey = `search:${q.toLowerCase()}:${viewbox}`;
    const cached = osmProxyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('q', q);
    url.searchParams.set('countrycodes', 'co');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '6');
    url.searchParams.set('accept-language', 'es');
    if (viewbox && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(viewbox)) {
      url.searchParams.set('viewbox', viewbox);
    }

    const upstream = await fetch(url.toString(), { headers: OSM_PROXY_HEADERS });
    if (!upstream.ok) {
      res.status(502).json({ error: `Nominatim respondió ${upstream.status}` });
      return;
    }
    const data = await upstream.json();
    osmProxyCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, payload: data });
    res.json(data);
  })
);

app.get(
  '/api/osm/reverse',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Coordenadas inválidas.' });
      return;
    }

    const cacheKey = `reverse:${lat.toFixed(5)},${lon.toFixed(5)}`;
    const cached = osmProxyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lon));
    url.searchParams.set('zoom', '18');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('accept-language', 'es');

    const upstream = await fetch(url.toString(), { headers: OSM_PROXY_HEADERS });
    if (!upstream.ok) {
      res.status(502).json({ error: `Nominatim reverse respondió ${upstream.status}` });
      return;
    }
    const data = await upstream.json();
    osmProxyCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60_000, payload: data });
    res.json(data);
  })
);

app.get(
  '/api/osm/route',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);
    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLng) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLng)
    ) {
      res.status(400).json({ error: 'Coordenadas de ruta inválidas.' });
      return;
    }

    const cacheKey = `route:${fromLat.toFixed(5)},${fromLng.toFixed(5)}->${toLat.toFixed(5)},${toLng.toFixed(5)}`;
    const cached = osmProxyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromLng.toFixed(
      6
    )},${fromLat.toFixed(6)};${toLng.toFixed(6)},${toLat.toFixed(
      6
    )}?overview=full&geometries=geojson&steps=false`;

    const upstream = await fetch(osrmUrl, { headers: OSM_PROXY_HEADERS });
    if (!upstream.ok) {
      res.status(502).json({ error: `OSRM respondió ${upstream.status}` });
      return;
    }
    const data = await upstream.json();
    osmProxyCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, payload: data });
    res.json(data);
  })
);

app.post(
  '/api/viajes/:rideId/liberar-abordaje-calle',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }
    const result = await releaseMapRideForStreetBoarding({
      driverUid: req.authUser!.uid,
      rideId,
    });
    notifyRideParticipants(null, req.authUser!.uid, rideId);
    res.json(result);
  })
);

app.post(
  '/api/viajes/:rideId/confirmar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    const driverNote = typeof body.driverNote === 'string' ? body.driverNote.trim().slice(0, 140) : '';
    const rawLat = body.lat !== undefined && body.lat !== null ? Number(body.lat) : NaN;
    const rawLng = body.lng !== undefined && body.lng !== null ? Number(body.lng) : NaN;
    const startLat = Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90 ? rawLat : null;
    const startLng = Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180 ? rawLng : null;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }

    const ride = await acknowledgeViaje(req.authUser!.uid, rideId, pin, driverNote, {
      lat: startLat,
      lng: startLng,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.json({ ride });
  })
);

app.post(
  '/api/viajes/:rideId/validar-placa-pasajero',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const imageDataUrl = body.imageDataUrl;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }
    if (!isValidLiveImageDataUrl(imageDataUrl)) {
      res.status(400).json({
        error: 'Captura una fotografía válida de la placa usando la cámara en vivo.',
      });
      return;
    }

    const scan = await scanColombianPlateFromImage(imageDataUrl);
    if (!scan.isPlateVisible || scan.isBlurryOrUnreadable || !isValidPlate(scan.plateText)) {
      res.status(422).json({
        matched: false,
        blurry: true,
        error:
          'No pudimos leer la placa con claridad (foto borrosa o poca luz). Toma la foto nuevamente o usa el PIN de 4 dígitos.',
        reason: scan.reason,
      });
      return;
    }

    const result = await activateViajeByPassengerPlateVerification(
      req.authUser!.uid,
      rideId,
      scan.plateText
    );

    if (!result.matched) {
      res.status(422).json({
        matched: false,
        mismatch: true,
        detectedPlate: result.detectedPlate,
        expectedPlate: result.expectedPlate,
        error: '¡ALERTA! Esta placa no corresponde a tu conductor asignado. No te subas',
      });
      return;
    }

    notifyRideParticipants(result.ride?.passenger_uid, result.ride?.driver_uid, rideId);
    res.json({
      matched: true,
      detectedPlate: result.detectedPlate,
      expectedPlate: result.expectedPlate,
      message: '¡Moto verificada! Conductor seguro',
      ride: result.ride,
    });
  })
);

app.post(
  '/api/viajes/:rideId/gps',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const rawSpeed = body.speedKmh;
    const speedKmh =
      rawSpeed === null || rawSpeed === undefined
        ? null
        : Number.isFinite(Number(rawSpeed)) && Number(rawSpeed) >= 0
        ? Number(rawSpeed)
        : null;
    const preferredRole =
      body.role === 'driver' ? 'driver' : body.role === 'passenger' ? 'passenger' : undefined;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Coordenadas GPS inválidas.' });
      return;
    }

    const ride = await recordViajeGpsTelemetry({
      actorUid: req.authUser!.uid,
      rideId,
      lat,
      lng,
      speedKmh,
      preferredRole,
    });
    res.json({ ride });
  })
);

app.post(
  '/api/viajes/:rideId/tiempo-extra',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const rawStartedAtMs = body.startedAtMs;
    const startedAtMs =
      rawStartedAtMs !== undefined && rawStartedAtMs !== null && Number.isFinite(Number(rawStartedAtMs))
        ? Number(rawStartedAtMs)
        : undefined;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }

    const ride = await activateViajeOvertime({
      driverUid: req.authUser!.uid,
      rideId,
      startedAtMs,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.json({ ride });
  })
);

app.post(
  '/api/viajes/:rideId/finalizar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const status = body.status === 'cancelled' ? 'cancelled' : 'completed';
    const endedBy = body.endedBy === 'driver' ? 'driver' : 'passenger';
    const durationSeconds = Number(body.durationSeconds ?? 0);
    const totalFare = Number(body.totalFare ?? 0);
    const rawEndLat = body.endLat !== undefined && body.endLat !== null ? Number(body.endLat) : NaN;
    const rawEndLng = body.endLng !== undefined && body.endLng !== null ? Number(body.endLng) : NaN;
    const endLat = Number.isFinite(rawEndLat) && rawEndLat >= -90 && rawEndLat <= 90 ? rawEndLat : null;
    const endLng = Number.isFinite(rawEndLng) && rawEndLng >= -180 && rawEndLng <= 180 ? rawEndLng : null;
    const endedAtIso =
      typeof body.endedAtIso === 'string' && !Number.isNaN(Date.parse(body.endedAtIso))
        ? body.endedAtIso
        : null;
    const rawOtStart =
      body.overtimeStartedAtMs !== undefined && body.overtimeStartedAtMs !== null
        ? Number(body.overtimeStartedAtMs)
        : NaN;
    const overtimeStartedAtMs =
      Number.isFinite(rawOtStart) && rawOtStart > 0 ? Math.floor(rawOtStart) : null;
    const rawDistanceKm =
      body.distanceKm !== undefined && body.distanceKm !== null ? Number(body.distanceKm) : NaN;
    const distanceKm =
      Number.isFinite(rawDistanceKm) && rawDistanceKm >= 0 && rawDistanceKm <= 500
        ? Number(rawDistanceKm.toFixed(2))
        : null;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }

    const ride = await finishViaje({
      actorUid: req.authUser!.uid,
      rideId,
      status,
      durationSeconds,
      totalFare,
      endedBy,
      endLat,
      endLng,
      endedAtIso,
      overtimeStartedAtMs,
      distanceKm,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.json({ ride });
  })
);

app.post(
  '/api/viajes/:rideId/resena',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rideId = typeof req.params.rideId === 'string' ? req.params.rideId.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const rating = Number(body.rating ?? 5);
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((t): t is string => typeof t === 'string')
      : [];
    const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 240) : '';
    const reviewerRole =
      body.reviewerRole === 'driver' || body.reviewerRole === 'CONDUCTOR'
        ? 'driver'
        : body.reviewerRole === 'passenger' || body.reviewerRole === 'PASAJERO'
        ? 'passenger'
        : undefined;

    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(rideId)) {
      res.status(400).json({ error: 'ID de viaje inválido.' });
      return;
    }

    const ride = await submitViajeReview({
      actorUid: req.authUser!.uid,
      rideId,
      rating,
      tags,
      comment,
      reviewerRole,
    });
    notifyRideParticipants(ride.passenger_uid, ride.driver_uid, ride.ride_id);
    res.json({ ride });
  })
);

// ============================================================================
// 4. Wompi Nequi Payments & Ledger (pagos_wompi)
// ============================================================================
app.get('/api/pagos/nequi/config', requireFirebaseAuth, (_req: AuthenticatedRequest, res: Response) => {
  const cfg = getWompiConfig();
  res.json({
    configured: cfg.configured,
    env: cfg.env,
    paymentLinkUrl: DEFAULT_WOMPI_PAYMENT_LINK,
  });
});

app.get(
  '/api/pagos/historial',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 15);
    const maxRows = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 15;
    const payments = await listApprovedPagosForDriver(req.authUser!.uid, maxRows);
    res.json({ payments });
  })
);

app.post(
  '/api/pagos/nequi',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const cfg = getWompiConfig();
    const body = (req.body || {}) as Record<string, unknown>;

    const celularNequi = typeof body.celularNequi === 'string' ? body.celularNequi.trim() : '';
    const placa = typeof body.placa === 'string' ? body.placa.trim().toUpperCase() : '';
    const tipoPago: 'prepayment' | 'settlement' =
      body.tipoPago === 'prepayment' ? 'prepayment' : 'settlement';
    const montoCop =
      typeof body.montoCop === 'number' ? Math.round(body.montoCop) : Math.round(Number(body.montoCop));

    if (!isValidColombianPhone(celularNequi)) {
      res.status(400).json({
        error: 'Número de celular Nequi inválido. Debe tener 10 dígitos e iniciar en 3.',
      });
      return;
    }
    if (!isValidPlate(placa)) {
      res.status(400).json({ error: 'Placa inválida.' });
      return;
    }
    if (!Number.isInteger(montoCop) || montoCop < 1500 || montoCop > 100_000_000) {
      res.status(400).json({
        error: 'El monto para cobro con pasarela Wompi Nequi debe ser mínimo $1.500 COP.',
      });
      return;
    }

    if (!cfg.configured) {
      res.status(503).json({
        configured: false,
        env: cfg.env,
        error:
          'Faltan variables de entorno de Wompi (WOMPI_PUBLIC_KEY, WOMPI_PRIVATE_KEY, WOMPI_EVENTS_SECRET, WOMPI_INTEGRITY_SECRET).',
      });
      return;
    }

    const montoEnCentavos = montoCop * 100;
    const referenciaUnica = `MY-${placa}-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const integritySignature = computeWompiIntegritySignature(
      referenciaUnica,
      montoEnCentavos,
      'COP',
      cfg.integritySecret
    );

    await insertPendingWompiTx({
      referenciaUnica,
      usuarioId: req.authUser!.uid,
      placa,
      tipoPago,
      montoEnCentavos,
      celularNequi,
    });

    try {
      const merchantUrl = validateAllowedWompiUrl(
        `${cfg.baseUrl}/merchants/${encodeURIComponent(cfg.publicKey)}`
      );
      const merchantResp = await fetch(merchantUrl.toString(), { method: 'GET' });
      const merchantJson = (await merchantResp.json()) as {
        data?: {
          presigned_acceptance?: { acceptance_token?: string };
          presigned_personal_data_auth?: { acceptance_token?: string };
        };
        error?: { reason?: string; type?: string };
      };

      const acceptanceToken = merchantJson?.data?.presigned_acceptance?.acceptance_token;
      const personalAuthToken = merchantJson?.data?.presigned_personal_data_auth?.acceptance_token;

      if (!merchantResp.ok || !acceptanceToken) {
        await updateCreatedWompiTx(referenciaUnica, '', 'ERROR');
        res.status(502).json({
          error:
            merchantJson?.error?.reason ||
            'No se pudo obtener el token de aceptación de Wompi. Verifica WOMPI_PUBLIC_KEY y WOMPI_ENV.',
        });
        return;
      }

      const txUrl = validateAllowedWompiUrl(`${cfg.baseUrl}/transactions`);
      const txPayload: Record<string, unknown> = {
        acceptance_token: acceptanceToken,
        amount_in_cents: montoEnCentavos,
        currency: 'COP',
        customer_email: req.authUser!.email || 'conductor@moxi.co',
        reference: referenciaUnica,
        signature: integritySignature,
        payment_method: {
          type: 'NEQUI',
          phone_number: celularNequi,
        },
      };
      if (personalAuthToken) {
        txPayload.accept_personal_auth = personalAuthToken;
      }

      const txResp = await fetch(txUrl.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.privateKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(txPayload),
      });

      const txJson = (await txResp.json()) as {
        data?: { id?: string; status?: string };
        error?: { type?: string; reason?: string; messages?: Record<string, string[]> };
      };

      if (!txResp.ok || !txJson?.data?.id) {
        await updateCreatedWompiTx(referenciaUnica, '', 'ERROR');
        const detail =
          txJson?.error?.reason ||
          (txJson?.error?.messages ? JSON.stringify(txJson.error.messages) : '') ||
          'Wompi rechazó la creación de la transacción Nequi.';
        res.status(502).json({ error: detail });
        return;
      }

      const wompiTxId = String(txJson.data.id);
      const syncStatus = mapWompiStatus(txJson.data.status);
      const initialPersistedStatus: TransactionStatus =
        syncStatus === 'DECLINED' || syncStatus === 'ERROR' ? syncStatus : 'PENDING';

      const created = await updateCreatedWompiTx(referenciaUnica, wompiTxId, initialPersistedStatus);
      if (initialPersistedStatus === 'PENDING') {
        startWompiBackgroundPolling(referenciaUnica);
      }

      res.status(201).json(created);
    } catch (error) {
      await updateCreatedWompiTx(referenciaUnica, '', 'ERROR');
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Error comunicando con la pasarela Wompi.',
      });
    }
  })
);

app.get(
  '/api/pagos/nequi/:referencia',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const referencia = typeof req.params.referencia === 'string' ? req.params.referencia.trim() : '';
    if (!isValidRef(referencia)) {
      res.status(400).json({ error: 'Referencia inválida.' });
      return;
    }

    let row = await findPagoByRef(referencia);
    if (!row) {
      res.status(404).json({ error: 'Transacción no encontrada.' });
      return;
    }
    if (row.usuario_id !== req.authUser!.uid) {
      res.status(403).json({ error: 'No autorizado para consultar esta transacción.' });
      return;
    }

    if (row.estado === 'PENDING' && row.wompi_transaction_id) {
      const lastCheck = lastWompiCheckAt.get(referencia) ?? 0;
      if (Date.now() - lastCheck >= 2500) {
        row = (await syncTransactionStatusFromWompi(referencia)) ?? row;
      }
      if (row.estado !== 'PENDING') {
        stopWompiBackgroundPolling(referencia);
      }
    }

    res.json(row);
  })
);

app.post(
  '/api/pagos/nequi/:referencia/confirm-applied',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const referencia = typeof req.params.referencia === 'string' ? req.params.referencia.trim() : '';
    if (!isValidRef(referencia)) {
      res.status(400).json({ error: 'Referencia inválida.' });
      return;
    }

    const updated = await applyApprovedPagoToWallet(referencia, req.authUser!.uid);
    res.json(updated);
  })
);

app.post(
  '/api/pagos/saldo-inicial/liquidar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPlate = typeof body.plate === 'string' ? body.plate : '';
    const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!isValidPlate(cleanPlate)) {
      res.status(400).json({ error: 'Placa inválida.' });
      return;
    }
    const payment = await settleZeroBalanceWithPrepaidCredit(req.authUser!.uid, cleanPlate);
    res.json(payment);
  })
);

app.post(
  '/api/pagos/wompi/verificar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const INVALID_RECEIPT_MSG = 'Comprobante inválido o no aprobado por Wompi';
    const cfg = getWompiConfig();
    const body = (req.body || {}) as Record<string, unknown>;

    const wompiTransactionId =
      typeof body.wompiTransactionId === 'string' ? body.wompiTransactionId.trim() : '';
    const placa = typeof body.placa === 'string' ? body.placa.trim().toUpperCase() : '';
    const tipoPago: 'prepayment' | 'settlement' =
      body.tipoPago === 'prepayment' ? 'prepayment' : 'settlement';
    const montoCop =
      typeof body.montoCop === 'number'
        ? Math.round(body.montoCop)
        : Math.round(Number(body.montoCop));

    if (!isValidWompiTransactionId(wompiTransactionId)) {
      res.status(400).json({
        error: 'El formato del comprobante de Wompi no es válido. Verifica el código e inténtalo de nuevo.',
      });
      return;
    }

    if (
      !isValidPlate(placa) ||
      !Number.isInteger(montoCop) ||
      montoCop < 100 ||
      montoCop > 100_000_000
    ) {
      res.status(400).json({ error: INVALID_RECEIPT_MSG });
      return;
    }

    if (!cfg.privateKey) {
      res.status(503).json({
        error: `${INVALID_RECEIPT_MSG} (falta configurar WOMPI_PRIVATE_KEY en el servidor).`,
      });
      return;
    }

    const montoEnCentavos = montoCop * 100;
    if (await isWompiTxIdAlreadyUsed(wompiTransactionId)) {
      res.status(409).json({ error: INVALID_RECEIPT_MSG });
      return;
    }

    try {
      const txLookupUrl = validateAllowedWompiUrl(
        `${cfg.baseUrl}/transactions/${encodeURIComponent(wompiTransactionId)}`
      );
      const wompiResp = await fetch(txLookupUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cfg.privateKey}`,
        },
      });

      if (!wompiResp.ok) {
        res.status(400).json({ error: INVALID_RECEIPT_MSG });
        return;
      }

      const wompiJson = (await wompiResp.json()) as {
        data?: {
          id?: string;
          status?: string;
          amount_in_cents?: number;
          currency?: string;
          finalized_at?: string;
          created_at?: string;
        };
      };

      const tx = wompiJson?.data;
      const officialId = typeof tx?.id === 'string' ? tx.id.trim() : '';
      const realStatus = typeof tx?.status === 'string' ? tx.status.trim().toUpperCase() : '';
      const currency = typeof tx?.currency === 'string' ? tx.currency.trim().toUpperCase() : '';
      const realAmountInCents = Number(tx?.amount_in_cents);

      if (
        !tx ||
        !officialId ||
        officialId !== wompiTransactionId ||
        realStatus !== 'APPROVED' ||
        currency !== 'COP' ||
        !Number.isFinite(realAmountInCents) ||
        realAmountInCents !== montoEnCentavos
      ) {
        res.status(400).json({ error: INVALID_RECEIPT_MSG });
        return;
      }

      const nowIso = new Date().toISOString();
      const finalizedIso =
        typeof tx.finalized_at === 'string' && !Number.isNaN(Date.parse(tx.finalized_at))
          ? new Date(tx.finalized_at).toISOString()
          : typeof tx.created_at === 'string' && !Number.isNaN(Date.parse(tx.created_at))
          ? new Date(tx.created_at).toISOString()
          : nowIso;

      const referenciaUnica = `WL-${placa}-${Date.now().toString(36).toUpperCase()}-${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;

      if (await isWompiTxIdAlreadyUsed(officialId)) {
        res.status(409).json({ error: INVALID_RECEIPT_MSG });
        return;
      }

      const verifiedRow = await insertVerifiedManualLinkPago({
        referenciaUnica,
        usuarioId: req.authUser!.uid,
        placa,
        tipoPago,
        montoEnCentavos,
        wompiTransactionId: officialId,
        fechaAprobacion: finalizedIso,
      });

      res.status(200).json(verifiedRow);
    } catch {
      res.status(400).json({ error: INVALID_RECEIPT_MSG });
    }
  })
);

app.post(
  '/api/webhooks/wompi',
  asyncHandler(async (req: Request, res: Response) => {
    const cfg = getWompiConfig();
    if (!cfg.eventsSecret) {
      res.status(503).json({ error: 'WOMPI_EVENTS_SECRET no configurado en el servidor.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const headerChecksum = String(req.headers['x-event-checksum'] || '');

    if (!verifyWompiWebhookSignature(body, headerChecksum, cfg.eventsSecret)) {
      res.status(401).json({ error: 'Firma criptográfica del Webhook inválida.' });
      return;
    }

    const eventName = typeof body.event === 'string' ? body.event : '';
    if (eventName !== 'transaction.updated') {
      res.json({ received: true, ignored: true });
      return;
    }

    const dataNode = body.data as Record<string, unknown> | undefined;
    const tx = (dataNode?.transaction || {}) as Record<string, unknown>;
    const wompiTxId = typeof tx.id === 'string' ? tx.id.trim() : '';
    const reference = typeof tx.reference === 'string' ? tx.reference.trim() : '';
    const currency = typeof tx.currency === 'string' ? tx.currency.trim().toUpperCase() : '';
    const amountInCents = Number(tx.amount_in_cents);

    if (!reference && !wompiTxId) {
      res.status(400).json({ error: 'Evento sin referencia ni id de transacción.' });
      return;
    }

    const existing = await findPagoByRefOrWompiId(reference, wompiTxId);
    if (!existing) {
      res.status(404).json({ error: 'Transacción no encontrada en base de datos.' });
      return;
    }

    const mappedStatus = mapWompiStatus(tx.status);
    const officialWompiTxId = wompiTxId || existing.wompi_transaction_id;
    const nowIso = new Date().toISOString();

    if (mappedStatus === 'APPROVED') {
      if (!officialWompiTxId) {
        res.status(400).json({ error: 'Evento APPROVED sin ID oficial de transacción de Wompi.' });
        return;
      }
      if (currency !== 'COP' || amountInCents !== existing.monto_en_centavos) {
        await updateWebhookWompiStatus({
          referenciaUnica: existing.referencia_unica,
          estado: 'ERROR',
          wompiTransactionId: officialWompiTxId,
          fechaAprobacion: null,
        });
        res.status(400).json({ error: 'Monto o moneda no coincide con la transacción registrada.' });
        return;
      }
    }

    const rawFinalized =
      typeof tx.finalized_at === 'string' && !Number.isNaN(Date.parse(tx.finalized_at))
        ? new Date(tx.finalized_at).toISOString()
        : typeof body.sent_at === 'string' && !Number.isNaN(Date.parse(body.sent_at))
        ? new Date(body.sent_at).toISOString()
        : nowIso;
    const fechaAprobacion = mappedStatus === 'APPROVED' ? rawFinalized : existing.fecha_aprobacion;

    await updateWebhookWompiStatus({
      referenciaUnica: existing.referencia_unica,
      estado: mappedStatus,
      wompiTransactionId: officialWompiTxId,
      fechaAprobacion,
    });

    if (mappedStatus !== 'PENDING') {
      stopWompiBackgroundPolling(existing.referencia_unica);
    }

    res.json({
      received: true,
      referencia_unica: existing.referencia_unica,
      wompi_transaction_id: officialWompiTxId,
      estado: mappedStatus,
      fecha_aprobacion: fechaAprobacion,
    });
  })
);

// ============================================================================
// 5. Registration Phone OTP, Live-Camera KYC & Admin Panel Routes
// ============================================================================
app.post(
  '/api/auth/registro-celular',
  asyncHandler(async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const role = body.role === 'passenger' || body.role === 'driver' ? body.role : null;
    if (!role) {
      res.status(400).json({ error: 'Selecciona si te registras como Pasajero o Conductor.' });
      return;
    }

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Ingresa tu nombre completo.' });
      return;
    }

    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone10 = normalizeColombianPhone10(rawPhone);
    if (!phone10) {
      res.status(400).json({
        error: 'Ingresa un número celular colombiano válido (+57, 10 dígitos iniciando en 3).',
      });
      return;
    }

    const password = typeof body.password === 'string' ? body.password.trim() : '';
    if (role === 'passenger') {
      if (!/^\d{6}$/.test(password)) {
        res.status(400).json({
          error: 'Tu contraseña de pasajero debe tener exactamente 6 dígitos numéricos.',
        });
        return;
      }
    } else if (password.length < 6 || password.length > 64) {
      res.status(400).json({
        error: 'Tu contraseña debe tener mínimo 6 caracteres.',
      });
      return;
    }

    if (body.aceptoTerminos !== true) {
      res.status(400).json({
        error:
          'Debes aceptar los Términos y Condiciones y la Política de Privacidad para crear tu cuenta.',
      });
      return;
    }

    const city =
      typeof body.city === 'string' && body.city.trim().length >= 2
        ? body.city.trim().slice(0, 50)
        : 'Bogotá';

    const existingPhoneUser = await findUsuarioByPhoneForAuth(phone10);
    const deterministicUid = `tel_57_${phone10}`;
    const uidUser = await getUsuarioByUid(deterministicUid);
    if (existingPhoneUser || uidUser) {
      res.status(409).json({
        error:
          'Este número celular ya está registrado en Moxi. Ve a "Iniciar Sesión" para entrar con tu contraseña.',
      });
      return;
    }

    const photos = (body.photos && typeof body.photos === 'object' ? body.photos : {}) as Partial<
      Record<KycDocType, unknown>
    >;

    let documentNumber = '';
    let emergencyContactName = '';
    let emergencyContactPhone = '';
    let plate = '';
    let vehicleType: VehicleType = 'moto';
    let motoBrand = '';
    let motoModel = '';
    let motoColor = '';
    let secondVehicle: {
      plate: string;
      vehicleType: VehicleType;
      motoBrand: string;
      motoModel: string;
      motoColor: string;
      photos?: Partial<Record<KycDocType, unknown>>;
      soatVencimiento?: string | null;
      tecnomecanicaVencimiento?: string | null;
    } | null = null;
    let driverSoatExpiry: string | null = null;
    let driverTecnoExpiry: string | null = null;

    if (role === 'driver') {
      documentNumber =
        typeof body.documentNumber === 'string'
          ? body.documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 25)
          : '';
      emergencyContactName =
        typeof body.emergencyContactName === 'string'
          ? body.emergencyContactName.trim().slice(0, 80)
          : '';
      emergencyContactPhone =
        typeof body.emergencyContactPhone === 'string'
          ? body.emergencyContactPhone.trim().slice(0, 20)
          : '';
      plate =
        typeof body.plate === 'string'
          ? body.plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
          : '';
      vehicleType = parseOptionalVehicleType(body.vehicleType ?? body.tipo_vehiculo) || 'moto';
      const vMeta = VEHICLE_TYPE_META[vehicleType];
      motoBrand = typeof body.motoBrand === 'string' ? body.motoBrand.trim().slice(0, 40) : '';
      motoModel =
        typeof body.motoModel === 'string' && body.motoModel.trim()
          ? body.motoModel.trim().slice(0, 50)
          : vMeta.defaultModel;
      const rawColor = body.motoColor ?? body.color;
      motoColor = typeof rawColor === 'string' ? rawColor.trim().slice(0, 30) : '';

      if (documentNumber.length < 5) {
        res.status(400).json({ error: 'Ingresa tu número de Cédula de Ciudadanía.' });
        return;
      }
      if (emergencyContactName.length < 2 || !/^[0-9+\-()\s]{7,20}$/.test(emergencyContactPhone)) {
        res.status(400).json({ error: 'Ingresa un contacto de emergencia válido.' });
        return;
      }
      if (!isValidPlate(plate)) {
        res.status(400).json({
          error: `Ingresa o escanea una placa válida de ${vMeta.label.toLowerCase()} (${vMeta.plateHint}).`,
        });
        return;
      }
      if (motoBrand.length < 2 || motoColor.length < 2) {
        res.status(400).json({
          error: `Ingresa la marca y el color de tu ${vMeta.label.toLowerCase()}.`,
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.profile_live)) {
        res.status(400).json({
          error: 'Debes tomarte tu foto selfie en vivo directamente con la cámara.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.plate_photo)) {
        res.status(400).json({
          error: 'Debes capturar la Foto de placa en vivo de tu vehículo.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.vehicle_photo)) {
        res.status(400).json({
          error: 'Debes subir la Foto completa del vehículo / moto.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.property_card)) {
        res.status(400).json({
          error: 'Debes subir la foto de la Tarjeta de Propiedad de tu vehículo.',
        });
        return;
      }
      driverSoatExpiry = normalizeLicenseExpiryDate(
        body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry
      );
      if (!driverSoatExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento del SOAT de tu vehículo.',
        });
        return;
      }
      driverTecnoExpiry = normalizeLicenseExpiryDate(
        body.tecnomecanicaVencimiento ??
          body.tecnoVencimiento ??
          body.tecno_vencimiento ??
          body.tecnomecanicaExpiry
      );
      if (!driverTecnoExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento de la Revisión Tecnomecánica de tu vehículo.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.driver_license)) {
        res.status(400).json({
          error: 'Debes subir la foto en vivo de tu Licencia de Conducción (Pase).',
        });
        return;
      }
      const driverLicenseExpiry = normalizeLicenseExpiryDate(
        body.licenseExpiry ?? body.licenciaVencimiento
      );
      if (!driverLicenseExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento válida de tu Licencia de Conducción (Pase).',
        });
        return;
      }
      for (const docType of ALL_KYC_DOC_TYPES) {
        const candidate = photos[docType];
        if (
          candidate !== undefined &&
          candidate !== null &&
          candidate !== '' &&
          !isValidLiveImageDataUrl(candidate)
        ) {
          res.status(400).json({
            error: `La fotografía adjunta (${docType}) no tiene un formato de imagen válido.`,
          });
          return;
        }
      }

      if (body.secondVehicle && typeof body.secondVehicle === 'object') {
        const sv = body.secondVehicle as Record<string, unknown>;
        const svPlate =
          typeof sv.plate === 'string'
            ? sv.plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
            : '';
        if (svPlate.length > 0) {
          const svType = parseOptionalVehicleType(sv.vehicleType ?? sv.tipo_vehiculo) || 'carro';
          const svMeta = VEHICLE_TYPE_META[svType];
          const svBrand = typeof sv.motoBrand === 'string' ? sv.motoBrand.trim().slice(0, 40) : '';
          const svModel =
            typeof sv.motoModel === 'string' && sv.motoModel.trim()
              ? sv.motoModel.trim().slice(0, 50)
              : svMeta.defaultModel;
          const rawSvColor = sv.motoColor ?? sv.color;
          const svColor = typeof rawSvColor === 'string' ? rawSvColor.trim().slice(0, 30) : '';
          const svPhotos = (sv.photos && typeof sv.photos === 'object' ? sv.photos : {}) as Partial<
            Record<KycDocType, unknown>
          >;
          const svSoat = normalizeLicenseExpiryDate(
            sv.soatVencimiento ?? sv.soat_vencimiento ?? sv.soatExpiry
          );
          const svTecno = normalizeLicenseExpiryDate(
            sv.tecnomecanicaVencimiento ??
              sv.tecnoVencimiento ??
              sv.tecno_vencimiento ??
              sv.tecnomecanicaExpiry
          );
          if (!isValidPlate(svPlate) || svPlate === plate) {
            res.status(400).json({
              error:
                svPlate === plate
                  ? 'La placa del segundo vehículo debe ser diferente a la del vehículo principal.'
                  : `La placa del segundo vehículo (${svMeta.label.toLowerCase()}) no es válida.`,
            });
            return;
          }
          if (svBrand.length < 2 || svColor.length < 2) {
            res.status(400).json({
              error: `Ingresa marca y color para tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          for (const docType of ALL_KYC_DOC_TYPES) {
            const candidate = svPhotos[docType];
            if (
              candidate !== undefined &&
              candidate !== null &&
              candidate !== '' &&
              !isValidLiveImageDataUrl(candidate)
            ) {
              res.status(400).json({
                error: `La fotografía del segundo vehículo (${docType}) no tiene un formato válido.`,
              });
              return;
            }
          }
          if (!isValidLiveImageDataUrl(svPhotos.plate_photo)) {
            res.status(400).json({
              error: `Captura la Foto de placa en vivo de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!isValidLiveImageDataUrl(svPhotos.vehicle_photo)) {
            res.status(400).json({
              error: `Sube la Foto completa de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!isValidLiveImageDataUrl(svPhotos.property_card)) {
            res.status(400).json({
              error: `Sube la Tarjeta de Propiedad de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!svSoat) {
            res.status(400).json({
              error: `Ingresa la fecha de vencimiento del SOAT de tu segundo vehículo.`,
            });
            return;
          }
          if (!svTecno) {
            res.status(400).json({
              error: `Ingresa la fecha de vencimiento de la Tecnomecánica de tu segundo vehículo.`,
            });
            return;
          }
          secondVehicle = {
            plate: svPlate,
            vehicleType: svType,
            motoBrand: svBrand,
            motoModel: svModel,
            motoColor: svColor,
            photos: svPhotos,
            soatVencimiento: svSoat,
            tecnomecanicaVencimiento: svTecno,
          };
        }
      }
    } else {
      documentNumber =
        typeof body.documentNumber === 'string'
          ? body.documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 25)
          : '';
      emergencyContactName =
        typeof body.emergencyContactName === 'string'
          ? body.emergencyContactName.trim().slice(0, 80)
          : '';
      emergencyContactPhone =
        typeof body.emergencyContactPhone === 'string'
          ? body.emergencyContactPhone.trim().slice(0, 20)
          : '';

      if (documentNumber.length < 5) {
        res.status(400).json({ error: 'Ingresa tu número de Cédula de Ciudadanía.' });
        return;
      }
      if (emergencyContactName.length < 2 || !/^[0-9+\-()\s]{7,20}$/.test(emergencyContactPhone)) {
        res.status(400).json({ error: 'Ingresa un contacto de emergencia válido.' });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.profile_live)) {
        res.status(400).json({
          error: 'Debes tomar tu foto de perfil en vivo directamente con la cámara.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.cedula_front)) {
        res.status(400).json({
          error: 'Debes tomar la foto frontal de tu Cédula de Ciudadanía con la cámara.',
        });
        return;
      }
    }

    const rawAcceptedAt =
      typeof body.fechaAceptacionTerminos === 'string' ? body.fechaAceptacionTerminos.trim() : '';
    const parsedAcceptedMs = rawAcceptedAt ? Date.parse(rawAcceptedAt) : NaN;
    const fechaAceptacionTerminos =
      Number.isFinite(parsedAcceptedMs) && Math.abs(Date.now() - parsedAcceptedMs) < 1000 * 60 * 60 * 24
        ? new Date(parsedAcceptedMs).toISOString()
        : new Date().toISOString();

    const officialTariff = await getOfficialTariff();
    const vehicleScheme = getTariffForVehicle(officialTariff, role === 'driver' ? vehicleType : 'moto');
    const passwordHash = hashPasswordScrypt(password);

    const passengerPhotos: Partial<Record<KycDocType, unknown>> = {
      profile_live: photos.profile_live,
      cedula_front: photos.cedula_front,
    };

    const saved = await saveRegistrationOrSync({
      uid: deterministicUid,
      email: '',
      fullName,
      phone: phone10,
      phoneVerified: true,
      documentNumber,
      city,
      role,
      emergencyContactName,
      emergencyContactPhone,
      photoUrl: '',
      plate: role === 'driver' ? plate : '',
      vehicleType: role === 'driver' ? vehicleType : undefined,
      motoBrand: role === 'driver' ? motoBrand : '',
      motoModel: role === 'driver' ? motoModel : '',
      motoColor: role === 'driver' ? motoColor : '',
      baseFare: vehicleScheme.baseFare,
      ratePerMinute: vehicleScheme.ratePerMinute,
      photos: role === 'driver' ? photos : passengerPhotos,
      licenseExpiry:
        role === 'driver'
          ? normalizeLicenseExpiryDate(
              body.licenseExpiry ?? body.licenciaVencimiento ?? body.licencia_vencimiento
            )
          : null,
      soatVencimiento: role === 'driver' ? driverSoatExpiry : null,
      tecnomecanicaVencimiento: role === 'driver' ? driverTecnoExpiry : null,
      secondVehicle,
      forceInitialSubmit: true,
      initialAccountStatus: 'PENDIENTE_VERIFICACION',
      passwordHash,
      aceptoTerminos: true,
      fechaAceptacionTerminos,
    });

    const token = signMoxiSessionToken({
      uid: saved.usuario.uid,
      phone: phone10,
      role: saved.usuario.role,
    });

    res.status(201).json({
      token,
      expiresInSeconds: SESSION_TOKEN_TTL_SECONDS,
      uid: saved.usuario.uid,
      phone: phone10,
      role: saved.usuario.role,
      displayName: saved.usuario.full_name,
      application: saved.application,
    });
  })
);

app.post(
  '/api/auth/login-celular',
  asyncHandler(async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone10 = normalizeColombianPhone10(rawPhone);
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!phone10 || password.length < 6 || password.length > 64) {
      res.status(401).json({ error: 'Celular o contraseña incorrectos.' });
      return;
    }

    const found = await findUsuarioByPhoneForAuth(phone10);
    if (!found || !found.passwordHash) {
      res.status(401).json({ error: 'Celular o contraseña incorrectos.' });
      return;
    }

    const passwordMatches = verifyPasswordScrypt(password, found.passwordHash);
    if (!passwordMatches) {
      res.status(401).json({ error: 'Celular o contraseña incorrectos.' });
      return;
    }

    let authorityRole: AuthorityRole = 'USER';
    try {
      const authMeta = await getUserAuthorityRole(found.usuario.uid);
      authorityRole = authMeta.authorityRole;
    } catch {
      authorityRole = 'USER';
    }
    const token = signMoxiSessionToken({
      uid: found.usuario.uid,
      phone: phone10,
      role: found.usuario.role,
    });

    res.json({
      token,
      expiresInSeconds: SESSION_TOKEN_TTL_SECONDS,
      uid: found.usuario.uid,
      phone: phone10,
      role: found.usuario.role,
      displayName: found.usuario.full_name,
      isSuperAdmin: authorityRole === 'SUPER_ADMIN',
      isAdmin: authorityRole === 'SUPER_ADMIN' || authorityRole === 'ADMIN',
      isSupport:
        authorityRole === 'SUPER_ADMIN' ||
        authorityRole === 'ADMIN' ||
        authorityRole === 'SOPORTE',
      authorityRole,
    });
  })
);

app.post(
  '/api/registro/otp/enviar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const digits = normalizePhoneDigits(rawPhone);

    if (!isValidOtpPhoneDigits(digits)) {
      res.status(400).json({
        error: 'Ingresa un número celular válido de 10 dígitos para enviar el código OTP.',
      });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(16).toString('hex');
    const codeHash = crypto.createHash('sha256').update(`${salt}:${otpCode}`).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    await upsertOtpVerification(req.authUser!.uid, digits, codeHash, salt, expiresAt);

    const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
    const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    const twilioFrom = (process.env.TWILIO_FROM_NUMBER || '').trim();

    if (twilioSid && twilioToken && twilioFrom) {
      try {
        const toE164 = digits.length === 10 && digits.startsWith('3') ? `+57${digits}` : `+${digits}`;
        const smsUrl = validateAllowedTwilioUrl(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`
        );
        const authBasic = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
        const formBody = new URLSearchParams({
          To: toE164,
          From: twilioFrom,
          Body: `Moxi: tu código de verificación de 6 dígitos es ${otpCode}. Válido por 10 minutos.`,
        });

        const smsResp = await fetch(smsUrl.toString(), {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authBasic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formBody.toString(),
        });

        if (!smsResp.ok) {
          res.status(502).json({ error: 'No se pudo enviar el SMS OTP. Verifica la configuración de Twilio.' });
          return;
        }

        res.json({
          sent: true,
          phone: digits,
          deliveryMode: 'sms',
          expiresInSeconds: 600,
        });
        return;
      } catch {
        res.status(502).json({ error: 'Error conectando con el servicio de envío SMS.' });
        return;
      }
    }

    res.json({
      sent: true,
      phone: digits,
      deliveryMode: 'preview',
      expiresInSeconds: 600,
      previewCode: otpCode,
    });
  })
);

app.post(
  '/api/registro/otp/verificar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const rawCode = typeof body.code === 'string' ? body.code.trim() : '';
    const digits = normalizePhoneDigits(rawPhone);

    if (!isValidOtpPhoneDigits(digits)) {
      res.status(400).json({ error: 'Número de celular inválido.' });
      return;
    }
    if (!/^\d{6}$/.test(rawCode)) {
      res.status(400).json({ error: 'El código de verificación debe tener exactamente 6 dígitos.' });
      return;
    }

    const row = await findOtpVerification(req.authUser!.uid, digits);
    if (!row) {
      res.status(404).json({ error: 'Primero solicita un código OTP para este número de celular.' });
      return;
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      res.status(400).json({ error: 'El código OTP venció. Solicita uno nuevo.' });
      return;
    }
    if (row.attempts >= 5) {
      res.status(429).json({ error: 'Demasiados intentos fallidos. Solicita un nuevo código OTP.' });
      return;
    }

    const candidateHash = crypto.createHash('sha256').update(`${row.salt}:${rawCode}`).digest('hex');
    if (!timingSafeHexEqual(candidateHash, row.code_hash)) {
      await incrementOtpAttempts(row.id, row.attempts);
      res.status(400).json({ error: 'Código OTP incorrecto. Verifica los 6 dígitos e inténtalo de nuevo.' });
      return;
    }

    const nowIso = new Date().toISOString();
    await markOtpVerified(row.id, nowIso);
    res.json({ verified: true, phone: digits, verifiedAt: nowIso });
  })
);

app.post(
  '/api/registro/solicitud',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uid = req.authUser!.uid;
    const email = (req.authUser!.email || '').trim().slice(0, 120);

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phoneDigits = normalizePhoneDigits(phone);
    const documentNumber =
      typeof body.documentNumber === 'string'
        ? body.documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 25)
        : '';
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 50) : '';
    const role = body.role === 'passenger' || body.role === 'driver' || body.role === 'both' ? body.role : null;
    const emergencyContactName =
      typeof body.emergencyContactName === 'string' ? body.emergencyContactName.trim().slice(0, 80) : '';
    const emergencyContactPhone =
      typeof body.emergencyContactPhone === 'string' ? body.emergencyContactPhone.trim().slice(0, 20) : '';

    const plate =
      typeof body.plate === 'string'
        ? body.plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : '';
    const vehicleType = parseOptionalVehicleType(body.vehicleType ?? body.tipo_vehiculo) || 'moto';
    const motoBrand = typeof body.motoBrand === 'string' ? body.motoBrand.trim().slice(0, 40) : '';
    const motoModel = typeof body.motoModel === 'string' ? body.motoModel.trim().slice(0, 50) : '';
    const rawColor = body.motoColor ?? body.color;
    const motoColor = typeof rawColor === 'string' ? rawColor.trim().slice(0, 30) : '';
    const photos = (body.photos && typeof body.photos === 'object' ? body.photos : {}) as Partial<
      Record<KycDocType, unknown>
    >;

    if (!role) {
      res.status(400).json({ error: 'Tipo de cuenta inválido.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Nombre completo inválido.' });
      return;
    }
    if (!isValidOtpPhoneDigits(phoneDigits)) {
      res.status(400).json({ error: 'Número de celular inválido.' });
      return;
    }
    if (documentNumber.length < 5) {
      res.status(400).json({ error: 'Número de cédula inválido.' });
      return;
    }
    if (city.length < 2) {
      res.status(400).json({ error: 'Ciudad inválida.' });
      return;
    }
    if (emergencyContactName.length < 2) {
      res.status(400).json({ error: 'Nombre del contacto de emergencia inválido.' });
      return;
    }
    if (!/^[0-9+\-()\s]{7,20}$/.test(emergencyContactPhone)) {
      res.status(400).json({ error: 'Teléfono del contacto de emergencia inválido.' });
      return;
    }

    const otpRow = await findOtpVerification(uid, phoneDigits);
    if (!otpRow || !otpRow.verified) {
      res.status(403).json({
        error: 'Debes verificar tu número de celular con el código OTP de 6 dígitos antes de registrarte.',
      });
      return;
    }

    const isDriverRole = role === 'driver' || role === 'both';
    let secondVehicle: {
      plate: string;
      vehicleType: VehicleType;
      motoBrand: string;
      motoModel: string;
      motoColor: string;
      photos?: Partial<Record<KycDocType, unknown>>;
      soatVencimiento?: string | null;
      tecnomecanicaVencimiento?: string | null;
    } | null = null;
    if (isDriverRole) {
      const vMeta = VEHICLE_TYPE_META[vehicleType];
      if (!isValidPlate(plate)) {
        res.status(400).json({ error: `Placa de ${vMeta.label.toLowerCase()} inválida.` });
        return;
      }
      if (motoBrand.length < 2 || motoColor.length < 2) {
        res.status(400).json({
          error: `Marca y color de tu ${vMeta.label.toLowerCase()} son obligatorios.`,
        });
        return;
      }
      if (body.secondVehicle && typeof body.secondVehicle === 'object') {
        const sv = body.secondVehicle as Record<string, unknown>;
        const svPlate =
          typeof sv.plate === 'string'
            ? sv.plate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
            : '';
        if (svPlate.length > 0) {
          const svType = parseOptionalVehicleType(sv.vehicleType ?? sv.tipo_vehiculo) || 'carro';
          const svMeta = VEHICLE_TYPE_META[svType];
          const svBrand = typeof sv.motoBrand === 'string' ? sv.motoBrand.trim().slice(0, 40) : '';
          const svModel =
            typeof sv.motoModel === 'string' && sv.motoModel.trim()
              ? sv.motoModel.trim().slice(0, 50)
              : svMeta.defaultModel;
          const rawSvColor = sv.motoColor ?? sv.color;
          const svColor = typeof rawSvColor === 'string' ? rawSvColor.trim().slice(0, 30) : '';
          const svPhotos = (sv.photos && typeof sv.photos === 'object' ? sv.photos : {}) as Partial<
            Record<KycDocType, unknown>
          >;
          const svSoat = normalizeLicenseExpiryDate(
            sv.soatVencimiento ?? sv.soat_vencimiento ?? sv.soatExpiry
          );
          const svTecno = normalizeLicenseExpiryDate(
            sv.tecnomecanicaVencimiento ??
              sv.tecnoVencimiento ??
              sv.tecno_vencimiento ??
              sv.tecnomecanicaExpiry
          );
          if (!isValidPlate(svPlate) || svPlate === plate) {
            res.status(400).json({
              error:
                svPlate === plate
                  ? 'La placa del segundo vehículo debe ser diferente a la del vehículo principal.'
                  : `La placa del segundo vehículo (${svMeta.label.toLowerCase()}) no es válida.`,
            });
            return;
          }
          if (svBrand.length < 2 || svColor.length < 2) {
            res.status(400).json({
              error: `Marca y color del segundo vehículo (${svMeta.label.toLowerCase()}) son obligatorios.`,
            });
            return;
          }
          for (const docType of ALL_KYC_DOC_TYPES) {
            const candidate = svPhotos[docType];
            if (
              candidate !== undefined &&
              candidate !== null &&
              candidate !== '' &&
              !isValidLiveImageDataUrl(candidate)
            ) {
              res.status(400).json({
                error: `La fotografía del segundo vehículo (${docType}) no tiene un formato válido.`,
              });
              return;
            }
          }
          if (!isValidLiveImageDataUrl(svPhotos.plate_photo)) {
            res.status(400).json({
              error: `Captura la Foto de placa en vivo de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!isValidLiveImageDataUrl(svPhotos.vehicle_photo)) {
            res.status(400).json({
              error: `Sube la Foto completa de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!isValidLiveImageDataUrl(svPhotos.property_card)) {
            res.status(400).json({
              error: `Sube la Tarjeta de Propiedad de tu segundo vehículo (${svMeta.label.toLowerCase()}).`,
            });
            return;
          }
          if (!svSoat) {
            res.status(400).json({
              error: 'Ingresa la fecha de vencimiento del SOAT de tu segundo vehículo.',
            });
            return;
          }
          if (!svTecno) {
            res.status(400).json({
              error: 'Ingresa la fecha de vencimiento de la Tecnomecánica de tu segundo vehículo.',
            });
            return;
          }
          secondVehicle = {
            plate: svPlate,
            vehicleType: svType,
            motoBrand: svBrand,
            motoModel: svModel,
            motoColor: svColor,
            photos: svPhotos,
            soatVencimiento: svSoat,
            tecnomecanicaVencimiento: svTecno,
          };
        }
      }
    }

    if (!isValidLiveImageDataUrl(photos.profile_live)) {
      res.status(400).json({
        error: 'Debes capturar tu foto de perfil en vivo directamente desde la cámara.',
      });
      return;
    }

    if (role === 'passenger') {
      if (!isValidLiveImageDataUrl(photos.cedula_front)) {
        res.status(400).json({
          error: 'Debes tomar en vivo la foto frontal de tu Cédula de Ciudadanía.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.selfie_with_id)) {
        res.status(400).json({
          error: 'Debes tomar en vivo la selfie sosteniendo tu cédula para validar tu identidad.',
        });
        return;
      }
    }

    let driverSoatExpiry: string | null = null;
    let driverTecnoExpiry: string | null = null;
    if (isDriverRole) {
      if (!isValidLiveImageDataUrl(photos.plate_photo)) {
        res.status(400).json({
          error: 'Debes capturar la Foto de placa en vivo de tu vehículo.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.vehicle_photo)) {
        res.status(400).json({
          error: 'Debes subir la Foto completa de tu vehículo / moto.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.property_card)) {
        res.status(400).json({
          error: 'Debes subir la foto de la Tarjeta de Propiedad de tu vehículo.',
        });
        return;
      }
      driverSoatExpiry = normalizeLicenseExpiryDate(
        body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry
      );
      if (!driverSoatExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento del SOAT de tu vehículo.',
        });
        return;
      }
      driverTecnoExpiry = normalizeLicenseExpiryDate(
        body.tecnomecanicaVencimiento ??
          body.tecnoVencimiento ??
          body.tecno_vencimiento ??
          body.tecnomecanicaExpiry
      );
      if (!driverTecnoExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento de la Revisión Tecnomecánica de tu vehículo.',
        });
        return;
      }
      if (!isValidLiveImageDataUrl(photos.driver_license)) {
        res.status(400).json({
          error: 'Debes subir la foto en vivo de tu Licencia de Conducción (Pase).',
        });
        return;
      }
      const driverLicenseExpiry = normalizeLicenseExpiryDate(
        body.licenseExpiry ?? body.licenciaVencimiento
      );
      if (!driverLicenseExpiry) {
        res.status(400).json({
          error: 'Ingresa la fecha de vencimiento válida de tu Licencia de Conducción (Pase).',
        });
        return;
      }
    }

    // Any document photo that IS attached must be a valid live camera image.
    for (const docType of ALL_KYC_DOC_TYPES) {
      const candidate = photos[docType];
      if (candidate !== undefined && candidate !== null && candidate !== '' && !isValidLiveImageDataUrl(candidate)) {
        res.status(400).json({
          error: `La fotografía adjunta (${docType}) no tiene un formato de imagen válido.`,
        });
        return;
      }
    }

    const aceptoTerminos = body.aceptoTerminos === true;
    if (!aceptoTerminos) {
      res.status(400).json({
        error:
          'Debes aceptar los Términos y Condiciones y la Política de Privacidad (Ley 1581 de 2012) para completar el registro.',
      });
      return;
    }

    const rawAcceptedAt =
      typeof body.fechaAceptacionTerminos === 'string' ? body.fechaAceptacionTerminos.trim() : '';
    const parsedAcceptedMs = rawAcceptedAt ? Date.parse(rawAcceptedAt) : NaN;
    const fechaAceptacionTerminos =
      Number.isFinite(parsedAcceptedMs) && Math.abs(Date.now() - parsedAcceptedMs) < 1000 * 60 * 60 * 24
        ? new Date(parsedAcceptedMs).toISOString()
        : new Date().toISOString();

    const officialTariff = await getOfficialTariff();
    const vehicleScheme = getTariffForVehicle(officialTariff, isDriverRole ? vehicleType : 'moto');
    const saved = await saveRegistrationOrSync({
      uid,
      email,
      fullName,
      phone: phoneDigits,
      phoneVerified: true,
      documentNumber,
      city,
      role,
      emergencyContactName,
      emergencyContactPhone,
      photoUrl: typeof body.photoUrl === 'string' ? body.photoUrl.trim().slice(0, 500) : '',
      plate: isDriverRole ? plate : '',
      vehicleType: isDriverRole ? vehicleType : undefined,
      motoBrand: isDriverRole ? motoBrand : '',
      motoModel: isDriverRole ? motoModel || VEHICLE_TYPE_META[vehicleType].defaultModel : '',
      motoColor: isDriverRole ? motoColor : '',
      baseFare: vehicleScheme.baseFare,
      ratePerMinute: vehicleScheme.ratePerMinute,
      photos,
      licenseExpiry: isDriverRole
        ? normalizeLicenseExpiryDate(
            body.licenseExpiry ?? body.licenciaVencimiento ?? body.licencia_vencimiento
          )
        : null,
      soatVencimiento: isDriverRole ? driverSoatExpiry : null,
      tecnomecanicaVencimiento: isDriverRole ? driverTecnoExpiry : null,
      secondVehicle,
      forceInitialSubmit: true,
      aceptoTerminos: true,
      fechaAceptacionTerminos,
    });

    res.status(201).json(saved.application);
  })
);

app.post(
  '/api/registro/sincronizar',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uid = req.authUser!.uid;
    const email = (req.authUser!.email || '').trim().slice(0, 120);

    const existing = await getUsuarioByUid(uid);
    const existingVeh = existing
      ? await getVehiculoByDriverUid(uid, existing.active_plate)
      : null;

    const fullName =
      typeof body.fullName === 'string' && body.fullName.trim().length >= 2
        ? body.fullName.trim().slice(0, 80)
        : existing?.full_name || 'Usuario Moxi';
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : existing?.phone || '';
    const phoneDigits = normalizePhoneDigits(rawPhone).slice(0, 20) || rawPhone.slice(0, 20);
    const documentNumber =
      typeof body.documentNumber === 'string'
        ? body.documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 25)
        : existing?.document_number || '';
    const city =
      typeof body.city === 'string' && body.city.trim().length >= 2
        ? body.city.trim().slice(0, 50)
        : existing?.city || 'Bogotá';
    const requestedRole: UserRole | null =
      body.role === 'passenger' || body.role === 'driver' || body.role === 'both'
        ? body.role
        : null;
    const existingUpperRole = String(existing?.role || '').trim().toUpperCase();
    const role: UserRole =
      existingUpperRole === 'SUPER_ADMIN' ||
      existingUpperRole === 'ADMIN' ||
      existingUpperRole === 'SOPORTE' ||
      existingUpperRole === 'MODERADOR' ||
      existingUpperRole === 'COORDINADOR'
        ? (existingUpperRole as UserRole)
        : requestedRole || (existing?.role as UserRole) || 'passenger';
    const emergencyContactName =
      typeof body.emergencyContactName === 'string'
        ? body.emergencyContactName.trim().slice(0, 80)
        : existing?.emergency_contact_name || '';
    const emergencyContactPhone =
      typeof body.emergencyContactPhone === 'string'
        ? body.emergencyContactPhone.trim().slice(0, 20)
        : existing?.emergency_contact_phone || '';

    const rawPlateSync =
      typeof body.plate === 'string'
        ? body.plate
        : typeof body.placa === 'string'
        ? body.placa
        : '';
    const plate = rawPlateSync
      ? rawPlateSync.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
      : existing?.active_plate || existingVeh?.plate || '';
    const isPrivilegedRole =
      role === 'SUPER_ADMIN' ||
      role === 'ADMIN' ||
      role === 'SOPORTE' ||
      role === 'MODERADOR' ||
      role === 'COORDINADOR';
    const isDriverRole =
      role === 'driver' ||
      role === 'both' ||
      (isPrivilegedRole && Boolean(plate || existingVeh || existing?.active_plate));
    const vehicleType =
      parseOptionalVehicleType(body.vehicleType ?? body.tipo_vehiculo) ||
      existingVeh?.vehicle_type ||
      'moto';
    const rawBrandSync = body.motoBrand ?? body.marca;
    const motoBrand =
      typeof rawBrandSync === 'string'
        ? rawBrandSync.trim().slice(0, 40)
        : existingVeh?.moto_brand || '';
    const rawModelSync = body.motoModel ?? body.modelo;
    const motoModel =
      typeof rawModelSync === 'string'
        ? rawModelSync.trim().slice(0, 50)
        : existingVeh?.moto_model || VEHICLE_TYPE_META[vehicleType].defaultModel;
    const rawColor = body.motoColor ?? body.color;
    const motoColor =
      typeof rawColor === 'string'
        ? rawColor.trim().slice(0, 30)
        : existingVeh?.moto_color || '';
    const photos = (body.photos && typeof body.photos === 'object' ? body.photos : {}) as Partial<
      Record<KycDocType, unknown>
    >;

    const officialTariff = await getOfficialTariff();
    const vehicleScheme = getTariffForVehicle(officialTariff, isDriverRole ? vehicleType : 'moto');
    const saved = await saveRegistrationOrSync({
      uid,
      email,
      fullName,
      phone: phoneDigits,
      phoneVerified: existing?.phone_verified ?? true,
      documentNumber,
      city,
      role,
      emergencyContactName,
      emergencyContactPhone,
      photoUrl: typeof body.photoUrl === 'string' ? body.photoUrl.trim().slice(0, 500) : existing?.photo_url || '',
      plate: isDriverRole ? plate : '',
      vehicleType: isDriverRole ? vehicleType : undefined,
      motoBrand: isDriverRole ? motoBrand : '',
      motoModel: isDriverRole ? motoModel : '',
      motoColor: isDriverRole ? motoColor : '',
      baseFare: vehicleScheme.baseFare,
      ratePerMinute: vehicleScheme.ratePerMinute,
      photos,
      licenseExpiry: isDriverRole
        ? normalizeLicenseExpiryDate(
            body.licenseExpiry ?? body.licenciaVencimiento ?? body.licencia_vencimiento
          )
        : null,
      soatVencimiento: isDriverRole
        ? normalizeLicenseExpiryDate(body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry)
        : null,
      tecnomecanicaVencimiento: isDriverRole
        ? normalizeLicenseExpiryDate(
            body.tecnomecanicaVencimiento ??
              body.tecnoVencimiento ??
              body.tecno_vencimiento ??
              body.tecnomecanicaExpiry
          )
        : null,
      aceptoTerminos: body.aceptoTerminos === true ? true : existing?.acepto_terminos,
      fechaAceptacionTerminos:
        typeof body.fechaAceptacionTerminos === 'string' && !Number.isNaN(Date.parse(body.fechaAceptacionTerminos))
          ? new Date(Date.parse(body.fechaAceptacionTerminos)).toISOString()
          : existing?.fecha_aceptacion_terminos || null,
    });

    res.json(saved);
  })
);

app.get(
  '/api/registro/mi-solicitud',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const user = await getUsuarioByUid(req.authUser!.uid);
    if (!user) {
      res.json({ application: null });
      return;
    }
    const isPass = String(user.role || '').trim().toLowerCase() === 'passenger';
    const [veh, allVehs] = isPass
      ? [null, []]
      : await Promise.all([
          getVehiculoByDriverUid(req.authUser!.uid, user.active_plate),
          listVehiculosByDriverUid(req.authUser!.uid).catch(() => []),
        ]);
    res.json({ application: buildKycApplicationView(user, veh, undefined, allVehs) });
  })
);

app.get(
  '/api/admin/status',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { userRow, authorityRole } = await getUserAuthorityRole(req.authUser!.uid);
    const isSuperAdmin = authorityRole === 'SUPER_ADMIN';
    const isAdmin = authorityRole === 'SUPER_ADMIN' || authorityRole === 'ADMIN';
    const isSupport =
      authorityRole === 'SUPER_ADMIN' ||
      authorityRole === 'ADMIN' ||
      authorityRole === 'SOPORTE';
    res.json({
      isSuperAdmin,
      isAdmin,
      isSupport,
      authorityRole,
      role: authorityRole !== 'USER' ? authorityRole : userRow?.role || 'passenger',
    });
  })
);

app.get(
  '/api/admin/equipo',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const team = await listPlatformTeamMembers();
    res.json({ team, moderators: team });
  })
);

app.post(
  '/api/admin/equipo/promover',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const rawTargetRole = typeof body.targetRole === 'string' ? body.targetRole.trim().toUpperCase() : 'SOPORTE';
    const targetRole = rawTargetRole === 'ADMIN' ? 'ADMIN' : 'SOPORTE';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    const updated = await promoteUserToTeamRole({
      actorUid: req.authUser!.uid,
      targetUid,
      targetRole,
    });
    res.json({ user: updated });
  })
);

app.post(
  '/api/admin/equipo/revocar',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    const updated = await revokeTeamRole({
      actorUid: req.authUser!.uid,
      targetUid,
    });
    res.json({ user: updated });
  })
);

app.get(
  '/api/admin/usuarios',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const result = await listDirectUsuariosDirectory();
    res.json(result);
  })
);

app.get(
  '/api/admin/usuarios/buscar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const users = await searchUsersForAdmin(query);
    res.json({ users });
  })
);

app.post(
  '/api/admin/soporte/iniciar-chat',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const motivo = typeof body.motivo === 'string' ? body.motivo.trim().slice(0, 150) : 'Chat directo con Moderador / Soporte';
    const mensaje = typeof body.mensaje === 'string' ? body.mensaje.trim().slice(0, 1500) : '';

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    if (!mensaje) {
      res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
      return;
    }

    const ticket = await createDirectChatTicket(
      req.authUser!.uid,
      req.authUser!.email || 'Moderador',
      targetUid,
      motivo,
      mensaje
    );

    res.json({ ticket });
  })
);

app.get(
  '/api/notificaciones',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const notifications = await listUserNotifications(uid);
    const unreadCount = notifications.filter((n) => !n.leida).length;
    res.json({ notifications, unreadCount });
  })
);

app.post(
  '/api/notificaciones/leer-todas',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await markAllNotificationsReadForUser(req.authUser!.uid);
    res.json({ success: true });
  })
);

app.post(
  '/api/notificaciones/:id/leida',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const notificationId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!notificationId) {
      res.status(400).json({ error: 'ID de notificación inválido.' });
      return;
    }
    const success = await markNotificationRead(notificationId, req.authUser!.uid);
    res.json({ success });
  })
);

app.delete(
  '/api/notificaciones/borrar-todas',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const success = await deleteAllNotifications(req.authUser!.uid);
    res.json({ success });
  })
);

app.delete(
  '/api/notificaciones/:id',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const notificationId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!notificationId) {
      res.status(400).json({ error: 'ID de notificación inválido.' });
      return;
    }
    const success = await deleteNotification(notificationId, req.authUser!.uid);
    res.json({ success });
  })
);

app.post(
  '/api/admin/notificaciones/enviar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const destinatarioUid = typeof body.destinatarioUid === 'string' && body.destinatarioUid.trim()
      ? body.destinatarioUid.trim()
      : null;
    const titulo = typeof body.titulo === 'string' ? body.titulo.trim().slice(0, 120) : '';
    const mensaje = typeof body.mensaje === 'string' ? body.mensaje.trim().slice(0, 1500) : '';

    if (!titulo || !mensaje) {
      res.status(400).json({ error: 'El título y el mensaje son obligatorios.' });
      return;
    }

    const authorityRole = await resolveUserAuthority(req.authUser);
    const isAdminGen = authorityRole === 'SUPER_ADMIN' || authorityRole === 'ADMIN';

    if (!isAdminGen && !destinatarioUid) {
      res.status(403).json({
        error: 'Acceso denegado. Los moderadores SOPORTE solo pueden enviar notificaciones a usuarios específicos.',
      });
      return;
    }

    const notification = await createNotification({
      destinatarioUid,
      remitenteUid: req.authUser!.uid,
      remitenteRol: authorityRole !== 'USER' ? authorityRole : 'SOPORTE',
      titulo,
      mensaje,
    });

    res.json({ notification });
  })
);

app.get(
  '/api/admin/solicitudes',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const allowedFilters: readonly AdminApplicationsFilter[] = [
      'all',
      'pending',
      'pending_provisional',
      'approved',
      'drivers',
      'passengers',
    ];
    const filter: AdminApplicationsFilter = allowedFilters.includes(rawFilter as AdminApplicationsFilter)
      ? (rawFilter as AdminApplicationsFilter)
      : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const letter = typeof req.query.letter === 'string' ? req.query.letter.trim() : '';
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 20);

    const result = await listAdminApplications({
      filter,
      search,
      letter,
      page: Number.isFinite(page) ? Math.max(1, Math.round(page)) : 1,
      pageSize: Number.isFinite(pageSize) ? Math.max(1, Math.min(100, Math.round(pageSize))) : 20,
    });

    res.json(result);
  })
);

app.get(
  '/api/admin/solicitudes/:uid/fotos',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID inválido.' });
      return;
    }
    const full = await listUserKycSignedUrlsFull(targetUid);
    res.json({ photos: full.photos, storageFiles: full.storageFiles, vehicles: full.vehicles });
  })
);

app.get(
  '/api/admin/solicitudes/:uid/foto/:docType',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    const docType = typeof req.params.docType === 'string' ? (req.params.docType.trim() as KycDocType) : null;

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid) || !docType || !ALL_KYC_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Parámetros de documento inválidos.' });
      return;
    }

    const signed = await getSingleKycSignedUrl(targetUid, docType);
    if (!signed) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }

    res.json(signed);
  })
);

app.post(
  '/api/admin/solicitudes/:uid/fotos/aprobar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const rawDocType = typeof body.docType === 'string' ? body.docType.trim() : '';
    const docType = rawDocType ? (rawDocType as KycDocType) : null;
    const storagePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';
    const vehicleType = parseOptionalVehicleType(body.vehicleType) || null;
    const plate =
      typeof body.plate === 'string' && body.plate.trim()
        ? body.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : null;

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    if (docType && !ALL_KYC_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Tipo de documento KYC inválido.' });
      return;
    }
    if (storagePath && (!storagePath.startsWith(`${targetUid}/`) || storagePath.includes('..'))) {
      res.status(400).json({ error: 'Ruta de archivo inválida.' });
      return;
    }
    if (!docType && !storagePath) {
      res.status(400).json({ error: 'Indica qué fotografía deseas aprobar.' });
      return;
    }

    const { actorAuthority } = await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'kyc',
    });
    const reviewerRole = actorAuthority !== 'USER' ? actorAuthority : 'SOPORTE';

    const result = await adminApproveUserKycPhoto({
      targetUid,
      docType,
      storagePath: storagePath || null,
      vehicleType,
      plate,
      reviewerUid: req.authUser!.uid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      reviewerRole,
    });

    res.json(result);
  })
);

app.post(
  '/api/admin/solicitudes/:uid/fotos/eliminar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const rawDocType = typeof body.docType === 'string' ? body.docType.trim() : '';
    const docType = rawDocType ? (rawDocType as KycDocType) : null;
    const storagePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    const vehicleType = parseOptionalVehicleType(body.vehicleType) || null;
    const plate =
      typeof body.plate === 'string' && body.plate.trim()
        ? body.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : null;

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    if (docType && !ALL_KYC_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Tipo de documento KYC inválido.' });
      return;
    }
    if (storagePath && (!storagePath.startsWith(`${targetUid}/`) || storagePath.includes('..'))) {
      res.status(400).json({ error: 'Ruta de archivo inválida.' });
      return;
    }
    if (!docType && !storagePath) {
      res.status(400).json({ error: 'Indica qué fotografía deseas rechazar y eliminar.' });
      return;
    }

    const { actorAuthority } = await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'kyc',
    });
    const reviewerRole = actorAuthority !== 'USER' ? actorAuthority : 'SOPORTE';

    const result = await adminDeleteUserKycPhoto({
      targetUid,
      docType,
      storagePath: storagePath || null,
      vehicleType,
      plate,
      reason,
      reviewerUid: req.authUser!.uid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      reviewerRole,
    });

    res.json(result);
  })
);

app.post(
  '/api/admin/usuarios/:uid/editar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 80) : undefined;
    const phone = typeof body.phone === 'string' ? body.phone.replace(/\D/g, '').slice(0, 15) : undefined;
    const documentNumber =
      typeof body.documentNumber === 'string' ? body.documentNumber.trim().slice(0, 24) : undefined;
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 60) : undefined;
    const emergencyContactName =
      typeof body.emergencyContactName === 'string'
        ? body.emergencyContactName.trim().slice(0, 80)
        : undefined;
    const emergencyContactPhone =
      typeof body.emergencyContactPhone === 'string'
        ? body.emergencyContactPhone.replace(/\D/g, '').slice(0, 15)
        : undefined;
    const originalPlate =
      typeof body.originalPlate === 'string'
        ? body.originalPlate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : undefined;
    const plate =
      typeof body.plate === 'string'
        ? body.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : undefined;
    const vehicleType = parseOptionalVehicleType(body.vehicleType) || undefined;
    const motoBrand =
      typeof body.motoBrand === 'string' ? body.motoBrand.trim().slice(0, 50) : undefined;
    const motoModel =
      typeof body.motoModel === 'string' ? body.motoModel.trim().slice(0, 50) : undefined;
    const motoColor =
      typeof body.motoColor === 'string' ? body.motoColor.trim().slice(0, 40) : undefined;

    const parseOptionalExpiry = (val: unknown): string | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      if (typeof val === 'string') return normalizeLicenseExpiryDate(val);
      return undefined;
    };
    const soatVencimiento = parseOptionalExpiry(body.soatVencimiento ?? body.soatExpiry);
    const tecnomecanicaVencimiento = parseOptionalExpiry(
      body.tecnomecanicaVencimiento ?? body.tecnomecanicaExpiry
    );
    const licenciaVencimiento = parseOptionalExpiry(body.licenciaVencimiento ?? body.licenseExpiry);

    if (fullName !== undefined && fullName.length < 2) {
      res.status(400).json({ error: 'El nombre completo debe tener al menos 2 caracteres.' });
      return;
    }
    if (plate !== undefined && plate.length > 0 && !isValidPlate(plate)) {
      res.status(400).json({ error: 'La placa ingresada no tiene un formato válido (5 a 8 caracteres).' });
      return;
    }

    const rawPhotos =
      body.photos && typeof body.photos === 'object' && !Array.isArray(body.photos)
        ? (body.photos as Record<string, unknown>)
        : {};
    const validatedPhotos: Partial<Record<KycDocType, string>> = {};
    for (const docType of ALL_KYC_DOC_TYPES) {
      const candidate = rawPhotos[docType];
      if (candidate !== undefined && candidate !== null && candidate !== '') {
        if (!isValidLiveImageDataUrl(candidate)) {
          res.status(400).json({
            error: `La fotografía "${docType}" no es una imagen JPEG/PNG/WebP válida o excede el tamaño máximo permitido.`,
          });
          return;
        }
        validatedPhotos[docType] = candidate;
      }
    }

    const rawDeletes = Array.isArray(body.deleteDocTypes) ? body.deleteDocTypes : [];
    const deleteDocTypes: KycDocType[] = rawDeletes.filter(
      (d): d is KycDocType => typeof d === 'string' && ALL_KYC_DOC_TYPES.includes(d as KycDocType)
    );

    const { actorAuthority } = await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'edit',
    });
    const reviewerRole = actorAuthority !== 'USER' ? actorAuthority : 'SOPORTE';

    const result = await adminUpdateUserAndPhotos({
      targetUid,
      fullName,
      phone,
      documentNumber,
      city,
      emergencyContactName,
      emergencyContactPhone,
      originalPlate,
      plate,
      vehicleType,
      motoBrand,
      motoModel,
      motoColor,
      soatVencimiento,
      tecnomecanicaVencimiento,
      licenciaVencimiento,
      photos: validatedPhotos,
      deleteDocTypes,
      reviewerUid: req.authUser!.uid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      reviewerRole,
    });

    res.json(result);
  })
);

app.post(
  '/api/admin/usuarios/:uid/vehiculo/editar',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const originalPlate =
      typeof body.originalPlate === 'string'
        ? body.originalPlate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : '';
    if (!originalPlate) {
      res.status(400).json({ error: 'Debes indicar la placa original del vehículo a actualizar.' });
      return;
    }

    const plate =
      typeof body.plate === 'string'
        ? body.plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : undefined;
    if (plate !== undefined && !isValidPlate(plate)) {
      res.status(400).json({ error: 'La placa ingresada no tiene un formato válido (5 a 8 caracteres).' });
      return;
    }

    const vehicleType = parseOptionalVehicleType(body.vehicleType ?? body.tipo_vehiculo) || undefined;
    const motoBrand =
      typeof body.motoBrand === 'string' ? body.motoBrand.trim().slice(0, 50) : undefined;
    const motoModel =
      typeof body.motoModel === 'string' ? body.motoModel.trim().slice(0, 50) : undefined;
    const rawColor = body.motoColor ?? body.color;
    const motoColor =
      typeof rawColor === 'string' ? rawColor.trim().slice(0, 40) : undefined;

    const parseOptionalExpiry = (val: unknown, label: string): { valid: boolean; value: string | null | undefined } => {
      if (val === undefined) return { valid: true, value: undefined };
      if (val === null || val === '') return { valid: true, value: null };
      if (typeof val === 'string') {
        const clean = normalizeLicenseExpiryDate(val);
        if (!clean) {
          res.status(400).json({
            error: `La fecha de vencimiento de ${label} debe tener formato YYYY-MM-DD válido.`,
          });
          return { valid: false, value: undefined };
        }
        return { valid: true, value: clean };
      }
      return { valid: true, value: undefined };
    };

    const soatParsed = parseOptionalExpiry(
      body.soatVencimiento ?? body.soat_vencimiento ?? body.soatExpiry,
      'SOAT'
    );
    if (!soatParsed.valid) return;
    const tecnoParsed = parseOptionalExpiry(
      body.tecnomecanicaVencimiento ??
        body.tecnoVencimiento ??
        body.tecno_vencimiento ??
        body.tecnomecanicaExpiry,
      'Tecnomecánica'
    );
    if (!tecnoParsed.valid) return;
    const licParsed = parseOptionalExpiry(
      body.licenciaVencimiento ?? body.licencia_vencimiento ?? body.licenseExpiry,
      'Licencia de Conducción'
    );
    if (!licParsed.valid) return;

    const rawPhotos =
      body.photos && typeof body.photos === 'object' && !Array.isArray(body.photos)
        ? (body.photos as Record<string, unknown>)
        : {};
    const validatedPhotos: Partial<Record<KycDocType, string>> = {};
    for (const docType of ALL_KYC_DOC_TYPES) {
      const candidate = rawPhotos[docType];
      if (candidate !== undefined && candidate !== null && candidate !== '') {
        if (!isValidLiveImageDataUrl(candidate)) {
          res.status(400).json({
            error: `La fotografía "${docType}" no es una imagen JPEG/PNG/WebP válida o excede el tamaño máximo permitido.`,
          });
          return;
        }
        validatedPhotos[docType] = candidate;
      }
    }

    const rawDeletes = Array.isArray(body.deleteDocTypes) ? body.deleteDocTypes : [];
    const deleteDocTypes: KycDocType[] = rawDeletes.filter(
      (d): d is KycDocType => typeof d === 'string' && ALL_KYC_DOC_TYPES.includes(d as KycDocType)
    );

    const { actorAuthority } = await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'edit',
    });
    const reviewerRole = actorAuthority !== 'USER' ? actorAuthority : 'SOPORTE';

    const result = await adminUpdateVehicleDossier({
      targetUid,
      originalPlate,
      plate,
      vehicleType,
      motoBrand,
      motoModel,
      motoColor,
      soatVencimiento: soatParsed.value,
      tecnomecanicaVencimiento: tecnoParsed.value,
      licenciaVencimiento: licParsed.value,
      photos: validatedPhotos,
      deleteDocTypes,
      reviewerUid: req.authUser!.uid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      reviewerRole,
    });

    res.json(result);
  })
);

app.delete(
  '/api/admin/usuarios/:uid',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }
    if (targetUid === req.authUser!.uid) {
      res.status(400).json({
        error: 'No puedes eliminar tu propia cuenta de Administrador mientras tienes sesión activa.',
      });
      return;
    }

    await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'block',
    });

    const result = await deleteUsuarioCompletoAdmin(targetUid);
    res.json({
      ok: true,
      ...result,
    });
  })
);

app.post(
  '/api/admin/usuarios/:uid/admitir',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }

    await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'status',
    });

    const application = await admitirUsuarioAdmin({
      targetUid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
    });
    if (!application) {
      res.status(404).json({ error: 'Usuario no encontrado en Supabase.' });
      return;
    }

    res.json({ application });
  })
);

app.post(
  '/api/admin/usuarios/:uid/desbloquear',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID de usuario inválido.' });
      return;
    }

    await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: 'status',
    });

    const application = await desbloquearYRestaurarUsuarioAdmin({
      targetUid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
    });
    if (!application) {
      res.status(404).json({ error: 'Usuario no encontrado en Supabase.' });
      return;
    }

    res.json({ application });
  })
);

app.post(
  '/api/admin/solicitudes/:uid/estado',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const status = body.status;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
    const permisoProvisionalHasta =
      typeof body.permisoProvisionalHasta === 'string' && body.permisoProvisionalHasta.trim()
        ? body.permisoProvisionalHasta.trim()
        : null;

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID inválido.' });
      return;
    }
    if (
      status !== 'APROBADO' &&
      status !== 'RECHAZADO' &&
      status !== 'PENDIENTE_VERIFICACION' &&
      status !== 'PENDIENTE_CON_PERMISO' &&
      status !== 'PENDIENTE_SIN_PERMISO'
    ) {
      res.status(400).json({ error: 'Estado de verificación inválido.' });
      return;
    }

    if (
      (status === 'PENDIENTE_VERIFICACION' || status === 'PENDIENTE_CON_PERMISO') &&
      permisoProvisionalHasta
    ) {
      const checkMs = /^\d{4}-\d{2}-\d{2}$/.test(permisoProvisionalHasta)
        ? Date.parse(`${permisoProvisionalHasta}T23:59:59-05:00`)
        : Date.parse(permisoProvisionalHasta);
      if (!Number.isFinite(checkMs) || checkMs <= Date.now()) {
        res.status(400).json({
          error: 'La fecha límite del permiso provisional debe ser hoy o una fecha futura.',
        });
        return;
      }
    }

    await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action: status === 'RECHAZADO' ? 'block' : 'status',
    });

    const updated = await updateAdminApplicationStatus({
      targetUid,
      status,
      reason,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      permisoProvisionalHasta,
    });

    if (!updated) {
      res.status(404).json({ error: 'Solicitud de registro no encontrada en Supabase.' });
      return;
    }

    res.json({ application: updated });
  })
);

app.post(
  '/api/admin/usuarios/:uid/estado-separado',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    const body = (req.body || {}) as Record<string, unknown>;
    const rawPassengerStatus = body.passengerStatus;
    const rawDriverStatus = body.driverStatus;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
    const permisoProvisionalHasta =
      typeof body.permisoProvisionalHasta === 'string' && body.permisoProvisionalHasta.trim()
        ? body.permisoProvisionalHasta.trim()
        : body.permisoProvisionalHasta === null
        ? null
        : undefined;

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'UID inválido.' });
      return;
    }

    const passengerStatus: PassengerAccountStatus | undefined =
      rawPassengerStatus === 'ACTIVO' || rawPassengerStatus === 'BLOQUEADO'
        ? rawPassengerStatus
        : undefined;
    const driverStatus: DriverAccountStatus | undefined =
      rawDriverStatus === 'APROBADO' ||
      rawDriverStatus === 'PENDIENTE_DOCUMENTOS' ||
      rawDriverStatus === 'BLOQUEADO_CONDUCTOR'
        ? rawDriverStatus
        : undefined;

    if (rawPassengerStatus !== undefined && !passengerStatus) {
      res.status(400).json({ error: 'Estado de Pasajero inválido.' });
      return;
    }
    if (rawDriverStatus !== undefined && !driverStatus) {
      res.status(400).json({ error: 'Estado de Conductor inválido.' });
      return;
    }
    if (!passengerStatus && !driverStatus) {
      res.status(400).json({ error: 'Indica el nuevo estado de Pasajero o Conductor.' });
      return;
    }

    if (driverStatus === 'PENDIENTE_DOCUMENTOS' && permisoProvisionalHasta) {
      const checkMs = /^\d{4}-\d{2}-\d{2}$/.test(permisoProvisionalHasta)
        ? Date.parse(`${permisoProvisionalHasta}T23:59:59-05:00`)
        : Date.parse(permisoProvisionalHasta);
      if (!Number.isFinite(checkMs) || checkMs <= Date.now()) {
        res.status(400).json({
          error: 'La fecha límite del permiso provisional debe ser hoy o una fecha futura.',
        });
        return;
      }
    }

    const { actorAuthority } = await assertActorCanManageTarget({
      actorUid: req.authUser!.uid,
      targetUid,
      action:
        passengerStatus === 'BLOQUEADO' || driverStatus === 'BLOQUEADO_CONDUCTOR'
          ? 'block'
          : 'status',
    });

    const updated = await updateAdminSplitUserStatus({
      targetUid,
      passengerStatus,
      driverStatus,
      reason,
      reviewerUid: req.authUser!.uid,
      reviewerEmail: req.authUser!.email || req.authUser!.uid,
      reviewerRole: actorAuthority !== 'USER' ? actorAuthority : 'SOPORTE',
      permisoProvisionalHasta,
    });

    if (!updated) {
      res.status(404).json({ error: 'Usuario no encontrado en Supabase.' });
      return;
    }

    res.json({ application: updated });
  })
);

app.post(
  '/api/admin/limpieza-pruebas',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.confirm !== 'LIMPIAR_PRUEBAS') {
      res.status(400).json({ error: 'Confirmación explícita requerida para ejecutar la limpieza de pruebas.' });
      return;
    }

    for (const timer of activePollTimers.values()) {
      clearInterval(timer);
    }
    activePollTimers.clear();
    lastWompiCheckAt.clear();
    inFlightWompiSync.clear();
    clearAllPlateScanVerifications();

    const summary = await resetTestingDataAndBalances();
    res.json({
      ok: true,
      ...summary,
    });
  })
);

app.get(
  '/api/pagos/tope-corte',
  asyncHandler(async (_req: Request, res: Response) => {
    const tariff = await getOfficialTariff();
    res.json({ wompiCutoffCop: tariff.wompiCutoffCop });
  })
);

app.get(
  '/api/tarifas/oficial',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const tariff = await getOfficialTariff();
    res.json({ tariff });
  })
);

function validateTariffSchemeInput(
  raw: Record<string, unknown>,
  label: string,
  fallback: TariffSchemeConfig
): { ok: true; scheme: TariffSchemeConfig } | { ok: false; error: string } {
  const minimumFare =
    raw.minimumFare !== undefined && raw.minimumFare !== null && raw.minimumFare !== ''
      ? Math.round(Number(raw.minimumFare))
      : fallback.minimumFare;
  const baseFare =
    raw.baseFare !== undefined && raw.baseFare !== null && raw.baseFare !== ''
      ? Math.round(Number(raw.baseFare))
      : fallback.baseFare;
  const ratePerKm =
    raw.ratePerKm !== undefined && raw.ratePerKm !== null && raw.ratePerKm !== ''
      ? Math.round(Number(raw.ratePerKm))
      : fallback.ratePerKm;
  const ratePerMinute =
    raw.ratePerMinute !== undefined && raw.ratePerMinute !== null && raw.ratePerMinute !== ''
      ? Math.round(Number(raw.ratePerMinute))
      : fallback.ratePerMinute;
  const nightSurcharge =
    raw.nightSurcharge !== undefined && raw.nightSurcharge !== null && raw.nightSurcharge !== ''
      ? Math.round(Number(raw.nightSurcharge))
      : fallback.nightSurcharge;

  if (
    !Number.isFinite(minimumFare) ||
    minimumFare < BLUEPRINT_LIMITS.MIN_FARE_MIN ||
    minimumFare > BLUEPRINT_LIMITS.MIN_FARE_MAX
  ) {
    return {
      ok: false,
      error: `${label}: la tarifa mínima debe estar entre $${BLUEPRINT_LIMITS.MIN_FARE_MIN.toLocaleString('es-CO')} y $${BLUEPRINT_LIMITS.MIN_FARE_MAX.toLocaleString('es-CO')} COP.`,
    };
  }
  if (
    !Number.isFinite(baseFare) ||
    baseFare < BLUEPRINT_LIMITS.BASE_FARE_MIN ||
    baseFare > BLUEPRINT_LIMITS.BASE_FARE_MAX
  ) {
    return {
      ok: false,
      error: `${label}: el arranque/base debe estar entre $${BLUEPRINT_LIMITS.BASE_FARE_MIN.toLocaleString('es-CO')} y $${BLUEPRINT_LIMITS.BASE_FARE_MAX.toLocaleString('es-CO')} COP.`,
    };
  }
  if (
    !Number.isFinite(ratePerKm) ||
    ratePerKm < BLUEPRINT_LIMITS.RATE_PER_KM_MIN ||
    ratePerKm > BLUEPRINT_LIMITS.RATE_PER_KM_MAX
  ) {
    return {
      ok: false,
      error: `${label}: el valor por kilómetro debe estar entre $${BLUEPRINT_LIMITS.RATE_PER_KM_MIN.toLocaleString('es-CO')} y $${BLUEPRINT_LIMITS.RATE_PER_KM_MAX.toLocaleString('es-CO')} COP.`,
    };
  }
  if (
    !Number.isFinite(ratePerMinute) ||
    ratePerMinute < BLUEPRINT_LIMITS.RATE_PER_MIN_MIN ||
    ratePerMinute > BLUEPRINT_LIMITS.RATE_PER_MIN_MAX
  ) {
    return {
      ok: false,
      error: `${label}: el valor por minuto debe estar entre $${BLUEPRINT_LIMITS.RATE_PER_MIN_MIN.toLocaleString('es-CO')} y $${BLUEPRINT_LIMITS.RATE_PER_MIN_MAX.toLocaleString('es-CO')} COP.`,
    };
  }
  if (
    !Number.isFinite(nightSurcharge) ||
    nightSurcharge < BLUEPRINT_LIMITS.SURCHARGE_MIN ||
    nightSurcharge > BLUEPRINT_LIMITS.SURCHARGE_MAX
  ) {
    return {
      ok: false,
      error: `${label}: el recargo nocturno/dominical/festivo debe estar entre $0 y $${BLUEPRINT_LIMITS.SURCHARGE_MAX.toLocaleString('es-CO')} COP.`,
    };
  }

  return {
    ok: true,
    scheme: {
      minimumFare,
      baseFare,
      ratePerKm,
      ratePerMinute,
      nightSurcharge,
    },
  };
}

const handleAdminUpdateTariff = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const current = await getOfficialTariff();

  const rawMotoObj =
    body.motoTariff && typeof body.motoTariff === 'object'
      ? (body.motoTariff as Record<string, unknown>)
      : {
          minimumFare: body.minimumFare,
          baseFare: body.baseFare,
          ratePerKm: body.ratePerKm,
          ratePerMinute: body.ratePerMinute,
          nightSurcharge: body.nightSurcharge,
        };
  const motoValidation = validateTariffSchemeInput(rawMotoObj, 'Esquema Moto', current.motoTariff);
  if (motoValidation.ok === false) {
    res.status(400).json({ error: motoValidation.error });
    return;
  }

  const rawCarObj =
    body.carTaxiTariff && typeof body.carTaxiTariff === 'object'
      ? (body.carTaxiTariff as Record<string, unknown>)
      : {};
  const carValidation = validateTariffSchemeInput(
    rawCarObj,
    'Esquema Carro / Taxi',
    current.carTaxiTariff
  );
  if (carValidation.ok === false) {
    res.status(400).json({ error: carValidation.error });
    return;
  }

  const hasCutoff = body.wompiCutoffCop !== undefined && body.wompiCutoffCop !== null && body.wompiCutoffCop !== '';
  const wompiCutoffCop = hasCutoff ? Math.round(Number(body.wompiCutoffCop)) : undefined;

  if (
    wompiCutoffCop !== undefined &&
    (!Number.isFinite(wompiCutoffCop) || wompiCutoffCop < 0 || wompiCutoffCop > 5000000)
  ) {
    res.status(400).json({ error: 'El tope de corte Wompi debe ser $0 o mayor (hasta $5.000.000 COP).' });
    return;
  }

  const tariff = await updateOfficialTariff({
    motoTariff: motoValidation.scheme,
    carTaxiTariff: carValidation.scheme,
    wompiCutoffCop,
    updatedBy: req.authUser?.email || req.authUser?.uid || 'Administrador',
  });
  res.json({ tariff });
});

app.put('/api/admin/tarifas', requireFirebaseAuth, requireAdmin, handleAdminUpdateTariff);
app.post('/api/admin/tarifas', requireFirebaseAuth, requireAdmin, handleAdminUpdateTariff);

// ============================================================================
// Help Center & Support Tickets (soporte_tickets)
// ============================================================================
app.get(
  '/api/soporte/tickets',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const tickets = await listUserSoporteTickets(req.authUser!.uid);
    res.json({ tickets });
  })
);

app.post(
  '/api/soporte/tickets',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const motivo = typeof body.motivo === 'string' ? body.motivo.trim().slice(0, 120) : '';
    const mensaje = typeof body.mensaje === 'string' ? body.mensaje.trim().slice(0, 1200) : '';
    const fallbackName =
      typeof body.nombre === 'string'
        ? body.nombre.trim().slice(0, 80)
        : req.authUser?.name || req.authUser?.email || 'Usuario Moxi';
    const fallbackPhone = typeof body.telefono === 'string' ? body.telefono.trim().slice(0, 20) : '';

    if (motivo.length < 3) {
      res.status(400).json({ error: 'Selecciona el motivo de tu solicitud.' });
      return;
    }
    if (mensaje.length < 5) {
      res.status(400).json({
        error: 'Escribe un mensaje de al menos 5 caracteres explicando tu caso.',
      });
      return;
    }

    const ticket = await createSoporteTicket({
      usuarioUid: req.authUser!.uid,
      fallbackName,
      fallbackPhone,
      motivo,
      mensaje,
    });
    res.status(201).json({ ticket });
  })
);

app.get(
  '/api/admin/soporte/tickets',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const summary = await listAdminSoporteTickets();
    res.json(summary);
  })
);

const handleAdminReplyTicket = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const ticketId = typeof req.params.ticketId === 'string' ? req.params.ticketId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ticketId)) {
    res.status(400).json({ error: 'ID de ticket inválido.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const rawRespuesta =
    typeof body.respuesta === 'string'
      ? body.respuesta
      : typeof body.respuestaAdmin === 'string'
        ? body.respuestaAdmin
        : undefined;
  const respuestaText = rawRespuesta !== undefined ? rawRespuesta.trim().slice(0, 1200) : undefined;
  const rawEstado = body.estado;
  const explicitEstado =
    rawEstado === 'ABIERTO' || rawEstado === 'RESUELTO' ? rawEstado : undefined;
  const explicitSendReply = body.sendReply === true;

  if (explicitSendReply && (!respuestaText || respuestaText.length === 0)) {
    res.status(400).json({ error: 'Escribe una respuesta para el usuario antes de enviarla.' });
    return;
  }

  if (respuestaText === undefined && explicitEstado === undefined) {
    res.status(400).json({ error: 'Envía una respuesta o un nuevo estado para actualizar el ticket.' });
    return;
  }

  const isSendingReply =
    explicitSendReply ||
    (respuestaText !== undefined && respuestaText.length > 0 && explicitEstado !== 'ABIERTO');
  const nextEstado = isSendingReply ? 'RESUELTO' : explicitEstado;

  const updated = await updateAdminSoporteTicket({
    ticketId,
    estado: nextEstado,
    respuesta: respuestaText,
    respuestaAdmin: respuestaText,
    sendReply: isSendingReply,
    adminEmail: req.authUser?.email || req.authUser?.uid || 'Administrador',
  });
  if (!updated) {
    res.status(404).json({ error: 'Ticket de soporte no encontrado.' });
    return;
  }

  let notification = null;
  const replyMessage = (respuestaText || updated.respuestaAdmin || '').trim();
  if (isSendingReply && updated.usuarioUid && replyMessage) {
    notification = await createNotification({
      destinatarioUid: updated.usuarioUid,
      remitenteUid: req.authUser!.uid,
      remitenteRol: 'ADMIN',
      titulo: 'Respuesta de Soporte Moxi',
      mensaje: replyMessage,
    });
  }

  res.json({ ticket: updated, notification });
});

app.post(
  '/api/admin/soporte/tickets/:ticketId/responder',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  handleAdminReplyTicket
);
app.put(
  '/api/admin/soporte/tickets/:ticketId',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  handleAdminReplyTicket
);

app.get(
  '/api/admin/viajes/historial',
  requireFirebaseAuth,
  requireSupportOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const maxRows = Number.isFinite(rawLimit) ? Math.max(1, Math.min(150, Math.round(rawLimit))) : 50;
    const rides = await listAdminViajeHistory(maxRows);
    res.json({ rides });
  })
);

// ============================================================================
// Lightning Goals & Challenges (Metas y Retos)
// ============================================================================
app.get(
  '/api/admin/metas',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
    const retos = await listAdminRetos();
    res.json({ retos });
  })
);

app.post(
  '/api/admin/metas/crear',
  requireFirebaseAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const tipo = body.tipo === 'individual' ? 'individual' : 'general';
    const destinatarioUid = typeof body.destinatarioUid === 'string' ? body.destinatarioUid.trim() : null;
    const premioTipo = typeof body.premioTipo === 'string' ? body.premioTipo.trim() : '5_comision_3_dias';
    const premioDescripcion = typeof body.premioDescripcion === 'string' ? body.premioDescripcion.trim() : 'Premio Relámpago';
    const plazoDias = Number(body.plazoDias ?? 7);

    if (!premioDescripcion) {
      res.status(400).json({ error: 'La descripción del premio es obligatoria.' });
      return;
    }

    const actorAuthority = await resolveUserAuthority(req.authUser);
    const reto = await createAdminReto({
      adminUid: req.authUser!.uid,
      adminRole: actorAuthority === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN',
      tipo,
      destinatarioUid,
      premioTipo,
      premioDescripcion,
      plazoDias,
    });

    res.status(201).json({ reto });
  })
);

app.get(
  '/api/conductor/metas',
  requireFirebaseAuth,
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const retos = await listActiveRetosForDriver(req.authUser!.uid);
    res.json({ retos });
  })
);

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    supabaseConfigured: isSupabaseConfigured(),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
  });
});

app.all('/api/*', (req: Request, res: Response) => {
  res.status(404).json({
    error: `Endpoint no encontrado: ${req.method} ${req.originalUrl}`,
  });
});

// Centralized Express error middleware (never leaks secrets or raw stack traces)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const statusCode =
    err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 500;
  const message =
    err instanceof Error && err.message
      ? err.message
      : 'Error interno al procesar la solicitud.';
  res.status(statusCode).json({ error: message });
});

// ============================================================================
// Server Boot (Vite middleware in dev with HMR disabled, static dist in prod)
// ============================================================================
const NO_HMR_VITE_CLIENT_ESM = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay extends (typeof HTMLElement !== "undefined" ? HTMLElement : class {}) {
  close() {}
}
const hotDataMap = new Map();
export function createHotContext(ownerPath) {
  if (!hotDataMap.has(ownerPath)) hotDataMap.set(ownerPath, {});
  return {
    get data() { return hotDataMap.get(ownerPath); },
    accept() {},
    acceptDeps() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
`;

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NO_HMR_VITE_CLIENT_ESM);
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const setNoCacheHeaders = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.get('/sw.js', (_req, res) => {
      setNoCacheHeaders(res);
      res.sendFile(path.join(distDir, 'sw.js'));
    });
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
            setNoCacheHeaders(res);
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      setNoCacheHeaders(res);
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  initSupabaseViajesRealtime();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Moxi server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
