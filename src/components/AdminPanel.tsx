import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Bell,
  Bike,
  Calendar,
  Camera,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  DollarSign,
  ExternalLink,
  Eye,
  Headphones,
  History,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquare,
  Navigation,
  Pencil,
  Phone,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  Users,
  UserX,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AccountStatus,
  BLUEPRINT_LIMITS,
  DEFAULT_OFFICIAL_TARIFF,
  type DriverAccountStatus,
  DRIVER_KYC_DOC_ORDER,
  evaluateLicenseExpiration,
  formatCop,
  formatDuration,
  formatProvisionalDateEs,
  hasActiveProvisionalPermission,
  isProvisionalPermissionExpired,
  KYC_DOC_LABELS,
  type KycDocType,
  type KycStorageFileEntry,
  type PassengerAccountStatus,
  PASSENGER_KYC_DOC_ORDER,
  resolveDriverStatus,
  resolvePassengerStatus,
  type RideSession,
  type SupportTicket,
  type SupportTicketStatus,
} from '../types/motoya';
import {
  type AdminDirectUsuariosResponse,
  type AdminKycFilter,
  type AdminSolicitudesPage,
  adminApproveUserKycPhoto,
  adminDeleteUserKycPhoto,
  adminUpdateUserAndPhotos,
  admitirUsuarioApi,
  desbloquearUsuarioApi,
  executeAdminTestingReset,
  fetchAdminDirectUsuarios,
  fetchAdminKycApplications,
  fetchAdminRideHistory,
  fetchAdminStatusInfo,
  fetchAdminSupportTickets,
  fetchAllKycPhotosFull,
  fetchPlatformTeamMembers,
  type KycApplicationRecord,
  promoteUserToTeamRole,
  replyAdminSupportTicket,
  revokeTeamRole,
  searchUsersForAdmin,
  sendAdminNotification,
  startAdminDirectChat,
  updateAdminKycDecision,
  updateAdminOfficialTariff,
  updateAdminSplitUserStatusApi,
  fetchAdminRetos,
  createAdminReto,
} from '../lib/kycClient';
import { fetchOfficialTariff, getBrowserSupabaseClient } from '../lib/supabaseService';
import { clearBrowserTestStoragePreservingSession } from '../lib/firebase';
import { ReliabilityNameTag } from './ReliabilityBadge';

const ROLE_LABELS: Record<string, string> = {
  passenger: 'Pasajero',
  driver: 'Conductor',
  both: 'Conductor y Pasajero',
  SUPER_ADMIN: 'Administrador Principal',
  ADMIN: 'Administrador Supervisor',
  SOPORTE: 'Moderador',
};

function getEffectiveAuthority(
  u?: { role?: string; authority_role?: string } | null
): 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' | 'USER' {
  const a = String(u?.authority_role || '').trim().toUpperCase();
  if (a === 'SUPER_ADMIN' || a === 'ADMIN' || a === 'SOPORTE') return a;
  const r = String(u?.role || '').trim().toUpperCase();
  if (r === 'SUPER_ADMIN' || r === 'ADMIN' || r === 'SOPORTE') return r;
  return 'USER';
}

function AuthorityBadge({ authority }: { authority: 'SUPER_ADMIN' | 'ADMIN' | 'SOPORTE' }) {
  if (authority === 'SUPER_ADMIN') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#111827] text-[#FACC15] border border-[#FACC15] text-[11px] font-bold">
        <Crown className="w-3 h-3 shrink-0" />
        Administrador Principal
      </span>
    );
  }
  if (authority === 'ADMIN') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-950 text-indigo-100 border border-indigo-400/50 text-[11px] font-bold">
        <ShieldCheck className="w-3 h-3 shrink-0" />
        Administrador Supervisor
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-900 text-emerald-100 border border-emerald-400/50 text-[11px] font-bold">
      <Headphones className="w-3 h-3 shrink-0" />
      Moderador
    </span>
  );
}

const ALPHABET_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function getBogotaDateOffset(daysOffset = 0): string {
  const target = new Date(Date.now() + daysOffset * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(target);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function normalizeTextEs(raw: string): string {
  return (raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getInitialLetter(name: string): string {
  const first = normalizeTextEs(name).charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : '';
}

type AdminFilter = AdminKycFilter;
type DirectUsersFilter = 'all' | 'pending' | 'pending_provisional' | 'approved' | 'blocked';
type ChatDirectoryFilter = 'all' | 'pending' | 'pending_provisional' | 'approved';
type AdminPanelTab = 'kyc' | 'users' | 'rides' | 'support' | 'chat' | 'team' | 'notifications' | 'metas';
type SupportFilter = 'open' | 'resolved' | 'all';

function classifyDirectUserStatus(u: KycApplicationRecord): 'blocked' | 'pending_provisional' | 'pending' | 'approved' {
  const passengerState = resolvePassengerStatus({
    passengerStatus: u.estado_pasajero,
    accountStatus: u.account_status,
    role: u.role,
  });
  const driverState = resolveDriverStatus({
    driverStatus: u.estado_conductor,
    accountStatus: u.account_status,
    role: u.role,
  });
  if (passengerState === 'BLOQUEADO' || driverState === 'BLOQUEADO_CONDUCTOR' || Boolean(u.is_blocked)) {
    return 'blocked';
  }
  if (
    driverState === 'PENDIENTE_DOCUMENTOS' &&
    hasActiveProvisionalPermission('PENDIENTE_VERIFICACION', u.permiso_provisional_hasta)
  ) {
    return 'pending_provisional';
  }
  if (driverState === 'PENDIENTE_DOCUMENTOS') {
    return 'pending';
  }
  return 'approved';
}

const PAGE_SIZE = 20;

function buildWhatsAppSupportUrl(
  rawPhone: string,
  userName: string,
  motivo: string
): string | null {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (digits.length < 7) return null;
  const fullDigits = digits.length === 10 && digits.startsWith('3') ? `57${digits}` : digits;
  const greeting = `Hola ${userName || 'usuario'}, te escribimos desde Soporte Moxi respecto a tu solicitud "${motivo}".`;
  return `https://wa.me/${fullDigits}?text=${encodeURIComponent(greeting)}`;
}

async function compressAdminImageFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo seleccionado.'));
      }
    };
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('No se pudo procesar la fotografía en el navegador.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let compressed = canvas.toDataURL('image/jpeg', 0.82);
      if (compressed.length > 780_000) {
        compressed = canvas.toDataURL('image/jpeg', 0.65);
      }
      if (compressed.length > 880_000) {
        canvas.width = Math.max(1, Math.round(canvas.width * 0.75));
        canvas.height = Math.max(1, Math.round(canvas.height * 0.75));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        compressed = canvas.toDataURL('image/jpeg', 0.62);
      }
      resolve(compressed);
    };
    img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
    img.src = dataUrl;
  });
}

const ADMIN_EDIT_DOC_ORDER: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
  'cedula_back',
  'selfie_with_id',
  'driver_license',
  'soat',
  'property_card',
  'plate_photo',
];

interface AdminPanelProps {
  adminEmail: string;
  currentUserUid?: string;
  onBackToApp?: () => void;
  onTestResetCompleted?: () => Promise<void> | void;
  onTariffUpdated?: () => Promise<void> | void;
}

export function AdminPanel({
  adminEmail,
  currentUserUid,
  onBackToApp,
  onTestResetCompleted,
  onTariffUpdated,
}: AdminPanelProps) {
  const [applications, setApplications] = useState<KycApplicationRecord[]>([]);
  const [counts, setCounts] = useState<AdminSolicitudesPage['counts']>({
    all: 0,
    pending: 0,
    pendingProvisional: 0,
    approved: 0,
    drivers: 0,
    passengers: 0,
  });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [filter, setFilter] = useState<AdminFilter>('all');
  const [kycLetter, setKycLetter] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [photoCache, setPhotoCache] = useState<Record<string, Partial<Record<KycDocType, string>>>>({});
  const [storageFilesCache, setStorageFilesCache] = useState<Record<string, KycStorageFileEntry[]>>({});
  const [loadingPhotosUid, setLoadingPhotosUid] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [provisionalPickerUid, setProvisionalPickerUid] = useState<string | null>(null);
  const [provisionalDates, setProvisionalDates] = useState<Record<string, string>>({});
  const [processingUid, setProcessingUid] = useState<string | null>(null);
  const [approvingPhotoKey, setApprovingPhotoKey] = useState<string | null>(null);
  const [deletingPhotoKey, setDeletingPhotoKey] = useState<string | null>(null);
  const [confirmDeletePhoto, setConfirmDeletePhoto] = useState<{
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    label: string;
    reasonSource: 'kyc' | 'users';
    userName: string;
  } | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [confirmDeleteUserTarget, setConfirmDeleteUserTarget] = useState<{
    uid: string;
    fullName: string;
    email?: string;
    phone?: string;
  } | null>(null);
  const [deletingUserUid, setDeletingUserUid] = useState<string | null>(null);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);
  const [admittingUid, setAdmittingUid] = useState<string | null>(null);
  const [sendingUserMsgUid, setSendingUserMsgUid] = useState<string | null>(null);
  const [userMsgSentFeedback, setUserMsgSentFeedback] = useState<Record<string, string>>({});
  const [userMsgError, setUserMsgError] = useState<Record<string, string>>({});
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [broadcastFeedback, setBroadcastFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [runningReset, setRunningReset] = useState(false);

  const [motoMinFareInput, setMotoMinFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.minimumFare)
  );
  const [motoBaseFareInput, setMotoBaseFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.baseFare)
  );
  const [motoRatePerKmInput, setMotoRatePerKmInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerKm)
  );
  const [motoRatePerMinuteInput, setMotoRatePerMinuteInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.ratePerMinute)
  );
  const [motoNightSurchargeInput, setMotoNightSurchargeInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.motoTariff.nightSurcharge)
  );

  const [carMinFareInput, setCarMinFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.minimumFare)
  );
  const [carBaseFareInput, setCarBaseFareInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.baseFare)
  );
  const [carRatePerKmInput, setCarRatePerKmInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.ratePerKm)
  );
  const [carRatePerMinuteInput, setCarRatePerMinuteInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.ratePerMinute)
  );
  const [carNightSurchargeInput, setCarNightSurchargeInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.carTaxiTariff.nightSurcharge)
  );

  const [wompiCutoffInput, setWompiCutoffInput] = useState<string>(
    String(DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop)
  );
  const [savingTariff, setSavingTariff] = useState(false);

  const [adminTab, setAdminTab] = useState<AdminPanelTab>('kyc');

  // Direct Usuarios directory state (loads all users from Supabase public.usuarios)
  const [directUsers, setDirectUsers] = useState<KycApplicationRecord[]>([]);
  const [directUsersCounts, setDirectUsersCounts] = useState<AdminDirectUsuariosResponse['counts']>({
    all: 0,
    pending: 0,
    pendingProvisional: 0,
    approved: 0,
    blocked: 0,
  });
  const [loadingDirectUsers, setLoadingDirectUsers] = useState(false);
  const [usersFilter, setUsersFilter] = useState<DirectUsersFilter>('all');
  const [usersLetter, setUsersLetter] = useState<string>('');
  const [usersSearchQuery, setUsersSearchQuery] = useState<string>('');
  const [usersProvisionalPickerUid, setUsersProvisionalPickerUid] = useState<string | null>(null);
  const [usersProvisionalDates, setUsersProvisionalDates] = useState<Record<string, string>>({});
  const [usersAdminNotes, setUsersAdminNotes] = useState<Record<string, string>>({});

  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [openTicketCount, setOpenTicketCount] = useState(0);
  const [resolvedTicketCount, setResolvedTicketCount] = useState(0);
  const [loadingSupport, setLoadingSupport] = useState(false);
  const [supportFilter, setSupportFilter] = useState<SupportFilter>('open');
  const [supportReplies, setSupportReplies] = useState<Record<string, string>>({});
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null);

  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isAdminGeneral, setIsAdminGeneral] = useState(false);
  const [isSupportRole, setIsSupportRole] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);

  // Team / Moderators state
  const [moderators, setModerators] = useState<KycApplicationRecord[]>([]);
  const [modSearchQuery, setModSearchQuery] = useState('');
  const [modSearchResults, setModSearchResults] = useState<KycApplicationRecord[]>([]);
  const [loadingModerators, setLoadingModerators] = useState(false);
  const [promotingUid, setPromotingUid] = useState<string | null>(null);
  const [revokingUid, setRevokingUid] = useState<string | null>(null);

  // Direct chat alphabetical directory state
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatUsersDirectory, setChatUsersDirectory] = useState<KycApplicationRecord[]>([]);
  const [loadingChatDirectory, setLoadingChatDirectory] = useState(false);
  const [chatFilter, setChatFilter] = useState<ChatDirectoryFilter>('all');
  const [chatLetter, setChatLetter] = useState<string>('');
  const [selectedChatUser, setSelectedChatUser] = useState<KycApplicationRecord | null>(null);
  const [chatMotivo, setChatMotivo] = useState('Chat directo con Moderador / Soporte');
  const [chatMensaje, setChatMensaje] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  // Notifications sending state
  const [notifMode, setNotifMode] = useState<'general' | 'specific'>('specific');
  const [notifSearchQuery, setNotifSearchQuery] = useState('');
  const [notifSearchResults, setNotifSearchResults] = useState<KycApplicationRecord[]>([]);
  const [selectedNotifUser, setSelectedNotifUser] = useState<KycApplicationRecord | null>(null);
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [sendingNotif, setSendingNotif] = useState(false);

  // Metas y Retos state
  const [adminRetos, setAdminRetos] = useState<any[]>([]);
  const [loadingAdminRetos, setLoadingAdminRetos] = useState(false);
  const [plazoDiasInput, setPlazoDiasInput] = useState('7');
  const [creatingReto, setCreatingReto] = useState(false);
  const [driverSearchQueryForMeta, setDriverSearchQueryForMeta] = useState('');
  const [driverSearchResultsForMeta, setDriverSearchResultsForMeta] = useState<KycApplicationRecord[]>([]);
  const [selectedDriverForMeta, setSelectedDriverForMeta] = useState<KycApplicationRecord | null>(null);

  // Admin GPS Ride History state
  const [adminRides, setAdminRides] = useState<RideSession[]>([]);
  const [loadingAdminRides, setLoadingAdminRides] = useState(false);
  const [adminRidesSearch, setAdminRidesSearch] = useState('');

  // Full User & Photos Admin/Moderator Editor state
  const [editingUser, setEditingUser] = useState<KycApplicationRecord | null>(null);
  const [editForm, setEditForm] = useState<{
    fullName: string;
    phone: string;
    documentNumber: string;
    city: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    plate: string;
    motoBrand: string;
    motoModel: string;
    motoColor: string;
  }>({
    fullName: '',
    phone: '',
    documentNumber: '',
    city: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    plate: '',
    motoBrand: '',
    motoModel: '',
    motoColor: '',
  });
  const [editUploadPhotos, setEditUploadPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [editDeleteDocs, setEditDeleteDocs] = useState<KycDocType[]>([]);
  const [loadingEditPhotos, setLoadingEditPhotos] = useState(false);
  const [savingUserEdit, setSavingUserEdit] = useState(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);

  const loadAdminRetosList = useCallback(async () => {
    setLoadingAdminRetos(true);
    try {
      const list = await fetchAdminRetos();
      setAdminRetos(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando retos.');
    } finally {
      setLoadingAdminRetos(false);
    }
  }, []);

  const handleSearchDriverForMeta = async () => {
    const q = driverSearchQueryForMeta.trim();
    if (!q) {
      setDriverSearchResultsForMeta([]);
      return;
    }
    try {
      const found = await searchUsersForAdmin(q);
      setDriverSearchResultsForMeta(found.filter((u) => u.role === 'driver' || u.role === 'both'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error buscando conductores.');
    }
  };

  const handleCreateGeneralReto = async (premioTipo: string, premioDesc: string) => {
    const dias = Number(plazoDiasInput || 7);
    if (!Number.isFinite(dias) || dias < 1) {
      setErrorMsg('Ingresa un plazo en días válido.');
      return;
    }
    setErrorMsg(null);
    setActionSuccess(null);
    setCreatingReto(true);
    try {
      await createAdminReto({
        tipo: 'general',
        premioTipo,
        premioDescripcion: premioDesc,
        plazoDias: dias,
      });
      setActionSuccess(`¡Reto general "${premioDesc}" creado con éxito y notificado a todos los conductores!`);
      await loadAdminRetosList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear el reto.');
    } finally {
      setCreatingReto(false);
    }
  };

  const handleCreateIndividualReto = async (driverUid: string) => {
    const dias = Number(plazoDiasInput || 7);
    if (!Number.isFinite(dias) || dias < 1) {
      setErrorMsg('Ingresa un plazo en días válido.');
      return;
    }
    setErrorMsg(null);
    setActionSuccess(null);
    setCreatingReto(true);
    try {
      await createAdminReto({
        tipo: 'individual',
        destinatarioUid: driverUid,
        premioTipo: '5_comision_2_dias',
        premioDescripcion: '5% de comisión por 2 días (Meta Individual)',
        plazoDias: dias,
      });
      setActionSuccess('¡Meta individual creada y enviada al conductor seleccionado con éxito!');
      setSelectedDriverForMeta(null);
      setDriverSearchQueryForMeta('');
      setDriverSearchResultsForMeta([]);
      await loadAdminRetosList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo crear la meta individual.');
    } finally {
      setCreatingReto(false);
    }
  };

  const handleSearchNotifUser = async () => {
    const q = notifSearchQuery.trim();
    if (!q) {
      setNotifSearchResults([]);
      return;
    }
    try {
      const found = await searchUsersForAdmin(q);
      setNotifSearchResults(found);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error buscando usuarios.');
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (notifMode === 'specific' && !selectedNotifUser) {
      setErrorMsg('Selecciona un usuario específico destinatario.');
      return;
    }
    const title = notifTitle.trim();
    const msg = notifMessage.trim();
    if (!title || !msg) {
      setErrorMsg('El título y el mensaje son obligatorios.');
      return;
    }
    setErrorMsg(null);
    setActionSuccess(null);
    setSendingNotif(true);
    try {
      await sendAdminNotification({
        destinatarioUid: notifMode === 'specific' ? selectedNotifUser?.uid : null,
        titulo: title,
        mensaje: msg,
      });
      setActionSuccess(
        notifMode === 'general'
          ? '¡Notificación general enviada a TODOS los usuarios con éxito!'
          : `Notificación enviada con éxito a ${selectedNotifUser?.full_name}.`
      );
      setNotifTitle('');
      setNotifMessage('');
      setSelectedNotifUser(null);
      setNotifSearchQuery('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar la notificación.');
    } finally {
      setSendingNotif(false);
    }
  };

  const [lightbox, setLightbox] = useState<{
    uid?: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    label: string;
    src: string;
    reasonSource?: 'kyc' | 'users';
    userName?: string;
    canManage?: boolean;
  } | null>(null);

  const loadModerators = useCallback(async (forceAllow = false) => {
    if (!forceAllow && !isAdminGeneral) return;
    setLoadingModerators(true);
    try {
      const list = await fetchPlatformTeamMembers();
      setModerators(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el equipo administrativo.');
    } finally {
      setLoadingModerators(false);
    }
  }, [isAdminGeneral]);

  useEffect(() => {
    let active = true;
    void fetchAdminStatusInfo()
      .then((info) => {
        if (!active) return;
        setIsSuperAdmin(info.isSuperAdmin);
        setIsAdminGeneral(info.isAdmin);
        setIsSupportRole(info.isSupport);
        setNotifMode(info.isAdmin ? 'general' : 'specific');
        setCheckingStatus(false);
        if (info.isAdmin) {
          void loadModerators(true);
        }
      })
      .catch(() => {
        if (!active) return;
        setCheckingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [loadModerators]);

  useEffect(() => {
    if (!checkingStatus && !isAdminGeneral && (adminTab === 'metas' || adminTab === 'team')) {
      setAdminTab('kyc');
    }
  }, [checkingStatus, isAdminGeneral, adminTab]);

  const canEditTargetData = (target: KycApplicationRecord): boolean => {
    const targetAuth = getEffectiveAuthority(target);
    if (targetAuth === 'SUPER_ADMIN') {
      return isSuperAdmin && (!currentUserUid || currentUserUid === target.uid);
    }
    if (targetAuth === 'ADMIN') {
      return isSuperAdmin;
    }
    if (targetAuth === 'SOPORTE') {
      return isAdminGeneral;
    }
    return isAdminGeneral || isSupportRole;
  };

  const canChangeTargetStatus = (target: KycApplicationRecord): boolean => {
    const targetAuth = getEffectiveAuthority(target);
    if (targetAuth === 'SUPER_ADMIN') {
      return false;
    }
    if (targetAuth === 'ADMIN') {
      return isSuperAdmin;
    }
    if (targetAuth === 'SOPORTE') {
      return isAdminGeneral;
    }
    return isAdminGeneral || isSupportRole;
  };

  const canDeleteTargetUser = (target: KycApplicationRecord): boolean => {
    if (!isAdminGeneral) return false;
    if (currentUserUid && target.uid === currentUserUid) return false;
    const targetAuth = getEffectiveAuthority(target);
    if (targetAuth === 'SUPER_ADMIN') return false;
    if (targetAuth === 'ADMIN') return isSuperAdmin;
    return true;
  };

  const canAdmitTargetUser = (target: KycApplicationRecord): boolean => {
    if (!isAdminGeneral) return false;
    if (target.verificado_admin === true) return false;
    const targetAuth = getEffectiveAuthority(target);
    if (targetAuth === 'SUPER_ADMIN') return false;
    if (targetAuth === 'ADMIN') return isSuperAdmin;
    return true;
  };

  const loadChatDirectory = useCallback(async () => {
    setLoadingChatDirectory(true);
    try {
      const list = await searchUsersForAdmin('');
      setChatUsersDirectory(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando directorio de usuarios.');
    } finally {
      setLoadingChatDirectory(false);
    }
  }, []);

  useEffect(() => {
    if (adminTab === 'chat') {
      void loadChatDirectory();
    }
  }, [adminTab, loadChatDirectory]);

  const handleSearchModeratorCandidate = async () => {
    const q = modSearchQuery.trim();
    if (!q) {
      setModSearchResults([]);
      return;
    }
    try {
      const found = await searchUsersForAdmin(q);
      setModSearchResults(found);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error buscando usuarios.');
    }
  };

  const handlePromote = async (targetUid: string, name: string, targetRole: 'ADMIN' | 'SOPORTE') => {
    setErrorMsg(null);
    setActionSuccess(null);
    setPromotingUid(targetUid);
    try {
      await promoteUserToTeamRole(targetUid, targetRole);
      setActionSuccess(
        targetRole === 'ADMIN'
          ? `${name} ha sido ascendido a Administrador Supervisor (ADMIN).`
          : `${name} ha sido ascendido a Moderador de Plataforma (SOPORTE).`
      );
      await Promise.all([loadModerators(), loadDirectUsers()]);
      if (modSearchQuery.trim()) {
        const refreshed = await searchUsersForAdmin(modSearchQuery.trim());
        setModSearchResults(refreshed);
      } else {
        setModSearchResults([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo ascender al usuario.');
    } finally {
      setPromotingUid(null);
    }
  };

  const handleRevoke = async (targetUid: string, name: string) => {
    setErrorMsg(null);
    setActionSuccess(null);
    setRevokingUid(targetUid);
    try {
      await revokeTeamRole(targetUid);
      setActionSuccess(`Se revocó el acceso administrativo a ${name}.`);
      await Promise.all([loadModerators(), loadDirectUsers()]);
      if (modSearchQuery.trim()) {
        const refreshed = await searchUsersForAdmin(modSearchQuery.trim());
        setModSearchResults(refreshed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo revocar el rol.');
    } finally {
      setRevokingUid(null);
    }
  };

  const handleSendDirectChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChatUser) return;
    const msg = chatMensaje.trim();
    if (!msg) {
      setErrorMsg('Escribe un mensaje para enviar.');
      return;
    }
    setErrorMsg(null);
    setActionSuccess(null);
    setSendingChat(true);
    try {
      await startAdminDirectChat({
        targetUid: selectedChatUser.uid,
        motivo: chatMotivo,
        mensaje: msg,
      });
      setActionSuccess(`Mensaje enviado con éxito a ${selectedChatUser.full_name}. Lo verá en su pestaña Ayuda.`);
      setChatMensaje('');
      setSelectedChatUser(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el chat directo.');
    } finally {
      setSendingChat(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadApplications = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminKycApplications({
        filter,
        search: debouncedSearch,
        letter: kycLetter,
        page,
        pageSize: PAGE_SIZE,
      });
      setApplications(data.applications || []);
      setCounts(
        data.counts || {
          all: 0,
          pending: 0,
          pendingProvisional: 0,
          approved: 0,
          drivers: 0,
          passengers: 0,
        }
      );
      setTotal(data.total ?? 0);
      setTotalPages(Math.max(1, data.totalPages ?? 1));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar las solicitudes desde Supabase.'
      );
    } finally {
      setLoading(false);
    }
  }, [filter, kycLetter, debouncedSearch, page]);

  const loadSupportTickets = useCallback(async () => {
    setLoadingSupport(true);
    try {
      const data = await fetchAdminSupportTickets();
      setSupportTickets(data.tickets);
      setOpenTicketCount(data.openCount);
      setResolvedTicketCount(data.resolvedCount);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar los mensajes de ayuda.'
      );
    } finally {
      setLoadingSupport(false);
    }
  }, []);

  const loadDirectUsers = useCallback(async () => {
    setLoadingDirectUsers(true);
    try {
      const data = await fetchAdminDirectUsuarios();
      setDirectUsers(data.users || []);
      setDirectUsersCounts(
        data.counts || {
          all: (data.users || []).length,
          pending: 0,
          pendingProvisional: 0,
          approved: 0,
          blocked: 0,
        }
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar el listado completo de usuarios desde Supabase.'
      );
    } finally {
      setLoadingDirectUsers(false);
    }
  }, []);

  const loadAdminRideHistory = useCallback(async () => {
    setLoadingAdminRides(true);
    try {
      const list = await fetchAdminRideHistory(80);
      setAdminRides(list);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar el historial GPS de viajes.'
      );
    } finally {
      setLoadingAdminRides(false);
    }
  }, []);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    void loadDirectUsers();
  }, [loadDirectUsers]);

  useEffect(() => {
    if (adminTab === 'team' && isAdminGeneral) {
      void loadModerators();
      void loadDirectUsers();
    }
  }, [adminTab, isAdminGeneral, loadModerators, loadDirectUsers]);

  useEffect(() => {
    void loadSupportTickets();
  }, [loadSupportTickets]);

  useEffect(() => {
    let active = true;
    void fetchOfficialTariff()
      .then((tariff) => {
        if (!active) return;
        const moto = tariff.motoTariff ?? DEFAULT_OFFICIAL_TARIFF.motoTariff;
        const car = tariff.carTaxiTariff ?? DEFAULT_OFFICIAL_TARIFF.carTaxiTariff;
        setMotoMinFareInput(String(moto.minimumFare));
        setMotoBaseFareInput(String(moto.baseFare));
        setMotoRatePerKmInput(String(moto.ratePerKm));
        setMotoRatePerMinuteInput(String(moto.ratePerMinute));
        setMotoNightSurchargeInput(String(moto.nightSurcharge));
        setCarMinFareInput(String(car.minimumFare));
        setCarBaseFareInput(String(car.baseFare));
        setCarRatePerKmInput(String(car.ratePerKm));
        setCarRatePerMinuteInput(String(car.ratePerMinute));
        setCarNightSurchargeInput(String(car.nightSurcharge));
        setWompiCutoffInput(String(tariff.wompiCutoffCop ?? DEFAULT_OFFICIAL_TARIFF.wompiCutoffCop));
      })
      .catch(() => {
        // Keep defaults on transient fetch failure
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFilterChange = (nextFilter: AdminFilter) => {
    setFilter(nextFilter);
    setPage(1);
    setExpandedUid(null);
  };

  const handleLetterChange = (nextLetter: string) => {
    setKycLetter((prev) => (prev === nextLetter ? '' : nextLetter));
    setPage(1);
    setExpandedUid(null);
  };

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    setPage(1);
  };

  const handleLoadPhotos = async (app: KycApplicationRecord) => {
    if (expandedUid === app.uid) {
      setExpandedUid(null);
      return;
    }
    setExpandedUid(app.uid);
    setLoadingPhotosUid(app.uid);

    try {
      const full = await fetchAllKycPhotosFull(app.uid);
      setPhotoCache((prev) => ({
        ...prev,
        [app.uid]: full.photos,
      }));
      setStorageFilesCache((prev) => ({
        ...prev,
        [app.uid]: full.storageFiles,
      }));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron descargar las fotografías desde kyc-documentos.'
      );
    } finally {
      setLoadingPhotosUid(null);
    }
  };

  const handleDeleteUserPhoto = async (target: {
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    label: string;
    reasonSource: 'kyc' | 'users';
    userName: string;
  }) => {
    setErrorMsg(null);
    setActionSuccess(null);
    setDeletingPhotoKey(target.key);
    const reason = (
      target.reasonSource === 'users'
        ? usersAdminNotes[target.uid] || ''
        : adminNotes[target.uid] || ''
    ).trim();
    try {
      const res = await adminDeleteUserKycPhoto({
        uid: target.uid,
        docType: target.docType || null,
        storagePath: target.storagePath || null,
        reason,
      });
      setPhotoCache((prev) => ({
        ...prev,
        [target.uid]: res.photos,
      }));
      setStorageFilesCache((prev) => ({
        ...prev,
        [target.uid]: res.storageFiles,
      }));
      setApplications((prev) =>
        prev.map((item) => (item.uid === target.uid ? res.application : item))
      );
      setDirectUsers((prev) =>
        prev.map((item) => (item.uid === target.uid ? res.application : item))
      );
      setConfirmDeletePhoto(null);
      setLightbox((prev) =>
        prev &&
        prev.uid === target.uid &&
        ((target.docType && prev.docType === target.docType) ||
          (target.storagePath && prev.storagePath === target.storagePath))
          ? null
          : prev
      );
      setActionSuccess(
        `Fotografía "${target.label}" de ${target.userName} rechazada y eliminada de Supabase. Se notificó al usuario para que vuelva a subirla con la cámara en vivo.`
      );
      await Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo rechazar y eliminar la fotografía en Supabase.'
      );
    } finally {
      setDeletingPhotoKey(null);
    }
  };

  const handleApproveUserPhoto = async (target: {
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    label: string;
    userName: string;
  }) => {
    setErrorMsg(null);
    setActionSuccess(null);
    setApprovingPhotoKey(target.key);
    try {
      const res = await adminApproveUserKycPhoto({
        uid: target.uid,
        docType: target.docType || null,
        storagePath: target.storagePath || null,
      });
      setPhotoCache((prev) => ({
        ...prev,
        [target.uid]: res.photos,
      }));
      setStorageFilesCache((prev) => ({
        ...prev,
        [target.uid]: res.storageFiles,
      }));
      setApplications((prev) =>
        prev.map((item) => (item.uid === target.uid ? res.application : item))
      );
      setDirectUsers((prev) =>
        prev.map((item) => (item.uid === target.uid ? res.application : item))
      );
      if (confirmDeletePhoto?.key === target.key) {
        setConfirmDeletePhoto(null);
      }
      setActionSuccess(
        `Fotografía "${target.label}" de ${target.userName} aprobada con éxito. Se notificó al usuario que su documento fue validado.`
      );
      await Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo aprobar la fotografía en Supabase.'
      );
    } finally {
      setApprovingPhotoKey(null);
    }
  };

  const handleOpenEditModal = async (targetUser: KycApplicationRecord) => {
    setEditingUser(targetUser);
    setEditForm({
      fullName: targetUser.full_name || '',
      phone: targetUser.phone || '',
      documentNumber: targetUser.document_number || '',
      city: targetUser.city || '',
      emergencyContactName: targetUser.emergency_contact_name || '',
      emergencyContactPhone: targetUser.emergency_contact_phone || '',
      plate: targetUser.plate || '',
      motoBrand: targetUser.moto_brand || '',
      motoModel: targetUser.moto_model || '',
      motoColor: targetUser.moto_color || '',
    });
    setEditUploadPhotos({});
    setEditDeleteDocs([]);
    setEditModalError(null);

    if (!photoCache[targetUser.uid]) {
      setLoadingEditPhotos(true);
      try {
        const full = await fetchAllKycPhotosFull(targetUser.uid);
        setPhotoCache((prev) => ({
          ...prev,
          [targetUser.uid]: full.photos,
        }));
        setStorageFilesCache((prev) => ({
          ...prev,
          [targetUser.uid]: full.storageFiles,
        }));
      } catch (err) {
        setEditModalError(
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar todas las fotografías actuales.'
        );
      } finally {
        setLoadingEditPhotos(false);
      }
    }
  };

  const handleEditPhotoSelected = async (docType: KycDocType, file: File | null) => {
    if (!file) return;
    setEditModalError(null);
    try {
      const compressed = await compressAdminImageFile(file);
      setEditUploadPhotos((prev) => ({ ...prev, [docType]: compressed }));
      setEditDeleteDocs((prev) => prev.filter((d) => d !== docType));
    } catch (err) {
      setEditModalError(
        err instanceof Error ? err.message : 'Error procesando la imagen seleccionada.'
      );
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || savingUserEdit) return;
    if (editForm.fullName.trim().length < 2) {
      setEditModalError('El nombre completo es obligatorio.');
      return;
    }
    setEditModalError(null);
    setErrorMsg(null);
    setActionSuccess(null);
    setSavingUserEdit(true);

    try {
      const res = await adminUpdateUserAndPhotos(editingUser.uid, {
        fullName: editForm.fullName.trim(),
        phone: editForm.phone.trim(),
        documentNumber: editForm.documentNumber.trim(),
        city: editForm.city.trim(),
        emergencyContactName: editForm.emergencyContactName.trim(),
        emergencyContactPhone: editForm.emergencyContactPhone.trim(),
        plate: editForm.plate.trim().toUpperCase(),
        motoBrand: editForm.motoBrand.trim(),
        motoModel: editForm.motoModel.trim(),
        motoColor: editForm.motoColor.trim(),
        photos: editUploadPhotos,
        deleteDocTypes: editDeleteDocs,
      });

      setPhotoCache((prev) => ({
        ...prev,
        [editingUser.uid]: res.photos,
      }));
      setStorageFilesCache((prev) => ({
        ...prev,
        [editingUser.uid]: res.storageFiles,
      }));
      setApplications((prev) =>
        prev.map((item) => (item.uid === editingUser.uid ? res.application : item))
      );
      setDirectUsers((prev) =>
        prev.map((item) => (item.uid === editingUser.uid ? res.application : item))
      );
      setActionSuccess(
        `Información y documentos de ${res.application.full_name} actualizados en Supabase. Se envió notificación automática al usuario.`
      );
      setEditingUser(null);
      await Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setEditModalError(
        err instanceof Error ? err.message : 'No se pudieron guardar los cambios en Supabase.'
      );
    } finally {
      setSavingUserEdit(false);
    }
  };

  const handleDecision = async (
    app: KycApplicationRecord,
    nextStatus: AccountStatus,
    permisoProvisionalHasta: string | null = null,
    options?: { customNote?: string; sanctionBlock?: boolean }
  ) => {
    setErrorMsg(null);
    setActionSuccess(null);
    const noteText = (
      options?.customNote !== undefined ? options.customNote : adminNotes[app.uid] || ''
    ).trim();
    const effectiveReason =
      nextStatus === 'RECHAZADO'
        ? noteText ||
          (options?.sanctionBlock
            ? 'Cuenta bloqueada por sanción administrativa.'
            : 'Documentos o validación de identidad rechazados por el administrador.')
        : nextStatus === 'PENDIENTE_VERIFICACION'
        ? noteText
        : '';

    setProcessingUid(app.uid);
    try {
      await updateAdminKycDecision(app.uid, nextStatus, effectiveReason, permisoProvisionalHasta);
      setProvisionalPickerUid(null);
      setUsersProvisionalPickerUid(null);
      if (nextStatus === 'APROBADO') {
        setActionSuccess(
          `Aprobado completo guardado para ${app.full_name}. Ya puede trabajar sin restricciones en Moxi.`
        );
      } else if (nextStatus === 'PENDIENTE_VERIFICACION' && permisoProvisionalHasta) {
        const formatted = formatProvisionalDateEs(
          /^\d{4}-\d{2}-\d{2}$/.test(permisoProvisionalHasta)
            ? `${permisoProvisionalHasta}T23:59:59-05:00`
            : permisoProvisionalHasta
        );
        setActionSuccess(
          `${app.full_name} quedó "Pendiente CON permiso para trabajar" hasta el ${formatted || permisoProvisionalHasta}.`
        );
      } else if (nextStatus === 'PENDIENTE_VERIFICACION') {
        setActionSuccess(
          `${app.full_name} quedó "Pendiente SIN permiso para trabajar". Está bloqueado hasta completar sus documentos.`
        );
      } else if (options?.sanctionBlock) {
        setActionSuccess(`${app.full_name} quedó BLOQUEADO por sanción administrativa.`);
      } else {
        setActionSuccess(`Solicitud de ${app.full_name} marcada como RECHAZADO.`);
      }
      await Promise.all([loadApplications(), loadDirectUsers()]);
      if (adminTab === 'chat' || chatUsersDirectory.length > 0) {
        void loadChatDirectory();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la decisión de verificación en Supabase.'
      );
    } finally {
      setProcessingUid(null);
    }
  };

  const handleConfirmDeleteUser = async () => {
    const target = confirmDeleteUserTarget;
    if (!target || deletingUserUid) return;
    if (!isAdminGeneral) {
      const msg = 'Error al eliminar: Solo un administrador puede eliminar usuarios.';
      setDeleteUserError(msg);
      setErrorMsg(msg);
      return;
    }
    if (currentUserUid && target.uid === currentUserUid) {
      const msg = 'Error al eliminar: No puedes eliminar tu propia cuenta de administrador.';
      setDeleteUserError(msg);
      setErrorMsg(msg);
      return;
    }
    setErrorMsg(null);
    setDeleteUserError(null);
    setActionSuccess(null);
    setDeletingUserUid(target.uid);
    try {
      const supabase = await getBrowserSupabaseClient();
      if (!supabase) {
        const msg =
          'Error al eliminar: No se pudo conectar con el cliente de Supabase (verifica la configuración de Supabase).';
        setDeleteUserError(msg);
        setErrorMsg(msg);
        return;
      }

      const { error } = await supabase.rpc('eliminar_usuario_completo', {
        usuario_id_objetivo: String(target.uid),
      });

      if (error) {
        const errDetail = error.message || 'Error desconocido devuelto por Supabase.';
        const fullErrMsg = 'Error al eliminar: ' + errDetail;
        setDeleteUserError(fullErrMsg);
        setErrorMsg(fullErrMsg);
        return;
      }

      setConfirmDeleteUserTarget(null);
      setDeleteUserError(null);
      setExpandedUid((prev) => (prev === target.uid ? null : prev));
      setApplications((prev) => prev.filter((item) => item.uid !== target.uid));
      setDirectUsers((prev) => prev.filter((item) => item.uid !== target.uid));
      setChatUsersDirectory((prev) => prev.filter((item) => item.uid !== target.uid));
      setTotal((prev) => Math.max(0, prev - 1));
      setCounts((prev) => ({ ...prev, all: Math.max(0, prev.all - 1) }));
      setDirectUsersCounts((prev) => ({ ...prev, all: Math.max(0, prev.all - 1) }));
      setPhotoCache((prev) => {
        if (!(target.uid in prev)) return prev;
        const next = { ...prev };
        delete next[target.uid];
        return next;
      });
      setStorageFilesCache((prev) => {
        if (!(target.uid in prev)) return prev;
        const next = { ...prev };
        delete next[target.uid];
        return next;
      });
      setActionSuccess(
        `Usuario ${target.fullName} eliminado por completo. Ya puede volver a registrarse desde cero.`
      );
      await Promise.all([
        loadApplications(),
        loadDirectUsers(),
        ...(chatUsersDirectory.length > 0 ? [loadChatDirectory()] : []),
      ]);
    } catch (err) {
      const errDetail =
        err instanceof Error
          ? err.message
          : 'No se pudo eliminar el usuario por completo en Supabase.';
      const fullErrMsg = 'Error al eliminar: ' + errDetail;
      setDeleteUserError(fullErrMsg);
      setErrorMsg(fullErrMsg);
    } finally {
      setDeletingUserUid(null);
    }
  };

  const handleAdmitirUsuario = async (target: KycApplicationRecord) => {
    if (admittingUid) return;
    setErrorMsg(null);
    setActionSuccess(null);
    setAdmittingUid(target.uid);
    try {
      const updated = await admitirUsuarioApi(target.uid);
      setDirectUsers((prev) => prev.map((item) => (item.uid === target.uid ? updated : item)));
      setApplications((prev) => prev.map((item) => (item.uid === target.uid ? updated : item)));
      setActionSuccess(
        `Usuario ${target.full_name} admitido correctamente (verificado_admin = true, estado_documentos = 'aprobado'). Ya puede ingresar a Moxi.`
      );
      void Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo admitir al usuario en Supabase.'
      );
    } finally {
      setAdmittingUid(null);
    }
  };

  const [unlockingUid, setUnlockingUid] = useState<string | null>(null);

  const handleDesbloquearUsuario = async (target: KycApplicationRecord) => {
    if (unlockingUid) return;
    setErrorMsg(null);
    setActionSuccess(null);
    setUnlockingUid(target.uid);
    try {
      const updated = await desbloquearUsuarioApi(target.uid);
      setDirectUsers((prev) => prev.map((item) => (item.uid === target.uid ? updated : item)));
      setApplications((prev) => prev.map((item) => (item.uid === target.uid ? updated : item)));
      setActionSuccess(`Usuario ${target.full_name} desbloqueado y restaurado a 2.0 ⭐ correctamente.`);
      void Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo desbloquear el usuario.');
    } finally {
      setUnlockingUid(null);
    }
  };

  const handleSendDirectMessageToUser = async (
    target: KycApplicationRecord,
    source: 'kyc' | 'users'
  ) => {
    if (sendingUserMsgUid) return;
    const rawText = source === 'users' ? usersAdminNotes[target.uid] : adminNotes[target.uid];
    const messageText = (rawText || '').trim();
    if (!messageText) {
      const msg = `Escribe un mensaje para ${target.full_name} antes de presionar "Enviar mensaje".`;
      setUserMsgError((prev) => ({ ...prev, [target.uid]: msg }));
      setErrorMsg(msg);
      return;
    }

    setErrorMsg(null);
    setActionSuccess(null);
    setUserMsgError((prev) => {
      if (!prev[target.uid]) return prev;
      const next = { ...prev };
      delete next[target.uid];
      return next;
    });
    setSendingUserMsgUid(target.uid);
    try {
      await sendAdminNotification({
        destinatarioUid: target.uid,
        titulo: 'Mensaje del Administrador',
        mensaje: messageText,
      });
      if (source === 'users') {
        setUsersAdminNotes((prev) => ({ ...prev, [target.uid]: '' }));
      } else {
        setAdminNotes((prev) => ({ ...prev, [target.uid]: '' }));
      }
      setUserMsgSentFeedback((prev) => ({
        ...prev,
        [target.uid]: 'Mensaje enviado al usuario',
      }));
      setActionSuccess(
        `Mensaje enviado al usuario (${target.full_name}). Ya aparece en su campanita sin modificar su estado actual.`
      );
      window.setTimeout(() => {
        setUserMsgSentFeedback((prev) => {
          if (!prev[target.uid]) return prev;
          const next = { ...prev };
          delete next[target.uid];
          return next;
        });
      }, 6000);
    } catch (err) {
      const errText =
        err instanceof Error
          ? err.message
          : 'No se pudo enviar el mensaje en Supabase.';
      setUserMsgError((prev) => ({ ...prev, [target.uid]: errText }));
      setErrorMsg(errText);
    } finally {
      setSendingUserMsgUid(null);
    }
  };

  const handleSendBroadcastToAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminGeneral || sendingBroadcast) return;
    const messageText = broadcastText.trim();
    if (!messageText) {
      setBroadcastFeedback({
        type: 'error',
        text: 'Escribe el mensaje que deseas enviar a todos los usuarios.',
      });
      return;
    }

    setErrorMsg(null);
    setActionSuccess(null);
    setBroadcastFeedback(null);
    setSendingBroadcast(true);
    try {
      await sendAdminNotification({
        destinatarioUid: null,
        titulo: 'Aviso general de Moxi',
        mensaje: messageText,
      });
      setBroadcastText('');
      const okMsg =
        'Mensaje enviado a todos los usuarios registrados. Ya aparece en su campanita.';
      setBroadcastFeedback({ type: 'success', text: okMsg });
      setActionSuccess(okMsg);
    } catch (err) {
      const errText =
        err instanceof Error
          ? err.message
          : 'No se pudo enviar el mensaje masivo a todos los usuarios.';
      setBroadcastFeedback({ type: 'error', text: errText });
      setErrorMsg(errText);
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleSplitUserStatusChange = async (
    u: KycApplicationRecord,
    patch: {
      passengerStatus?: PassengerAccountStatus;
      driverStatus?: DriverAccountStatus;
      reason?: string;
      permisoProvisionalHasta?: string | null;
    }
  ) => {
    setErrorMsg(null);
    setActionSuccess(null);
    const noteText = (
      patch.reason !== undefined ? patch.reason : usersAdminNotes[u.uid] || ''
    ).trim();

    setProcessingUid(u.uid);
    try {
      const updated = await updateAdminSplitUserStatusApi(u.uid, {
        ...(patch.passengerStatus !== undefined ? { passengerStatus: patch.passengerStatus } : {}),
        ...(patch.driverStatus !== undefined ? { driverStatus: patch.driverStatus } : {}),
        ...(patch.permisoProvisionalHasta !== undefined
          ? { permisoProvisionalHasta: patch.permisoProvisionalHasta }
          : {}),
        reason: noteText,
      });
      setUsersProvisionalPickerUid(null);
      setDirectUsers((prev) => prev.map((item) => (item.uid === u.uid ? updated : item)));
      setApplications((prev) => prev.map((item) => (item.uid === u.uid ? updated : item)));

      const parts: string[] = [];
      if (patch.passengerStatus !== undefined) {
        parts.push(
          `Pasajero -> ${patch.passengerStatus === 'ACTIVO' ? 'ACTIVO' : 'BLOQUEADO'}`
        );
      }
      if (patch.driverStatus !== undefined) {
        parts.push(
          `Conductor -> ${
            patch.driverStatus === 'APROBADO'
              ? 'APROBADO'
              : patch.driverStatus === 'BLOQUEADO_CONDUCTOR'
              ? 'BLOQUEADO'
              : patch.permisoProvisionalHasta
              ? `PENDIENTE CON PLAZO (${patch.permisoProvisionalHasta})`
              : 'PENDIENTE PAPELES'
          }`
        );
      }
      setActionSuccess(
        `Estado independiente actualizado para ${u.full_name}: ${parts.join(' · ')}.`
      );
      await Promise.all([loadApplications(), loadDirectUsers()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado independiente en Supabase.'
      );
    } finally {
      setProcessingUid(null);
    }
  };

  const handleConfirmTestReset = async () => {
    setErrorMsg(null);
    setActionSuccess(null);
    setRunningReset(true);
    try {
      const result = await executeAdminTestingReset();
      const clearedLocal = clearBrowserTestStoragePreservingSession();
      setConfirmResetOpen(false);
      await onTestResetCompleted?.();
      await loadApplications();
      const warningSuffix =
        Array.isArray(result.warnings) && result.warnings.length > 0
          ? ` Nota: ${result.warnings.join(' ')}`
          : '';
      setActionSuccess(
        `Limpieza de pruebas completada: ${result.deletedRides} viajes borrados, ${result.deletedRatings} calificaciones eliminadas, ${result.deletedPayments} pagos limpiados, ${result.resetDrivers} conductor(es) reiniciados a $0 y 0 viajes, ${result.resetUsers} usuario(s) en 0 y ${clearedLocal} entrada(s) locales eliminadas.${warningSuffix}`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la limpieza de pruebas.'
      );
    } finally {
      setRunningReset(false);
    }
  };

  const handleSaveOfficialTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setActionSuccess(null);

    const motoScheme = {
      minimumFare: Math.round(Number(motoMinFareInput) || 0),
      baseFare: Math.round(Number(motoBaseFareInput) || 0),
      ratePerKm: Math.round(Number(motoRatePerKmInput) || 0),
      ratePerMinute: Math.round(Number(motoRatePerMinuteInput) || 0),
      nightSurcharge: Math.round(Number(motoNightSurchargeInput) || 0),
    };
    const carScheme = {
      minimumFare: Math.round(Number(carMinFareInput) || 0),
      baseFare: Math.round(Number(carBaseFareInput) || 0),
      ratePerKm: Math.round(Number(carRatePerKmInput) || 0),
      ratePerMinute: Math.round(Number(carRatePerMinuteInput) || 0),
      nightSurcharge: Math.round(Number(carNightSurchargeInput) || 0),
    };
    const wompiCutoffCop =
      wompiCutoffInput.trim() === '' ? NaN : Math.round(Number(wompiCutoffInput));

    for (const [label, scheme] of [
      ['Moto', motoScheme],
      ['Carro / Taxi', carScheme],
    ] as const) {
      if (
        scheme.minimumFare < BLUEPRINT_LIMITS.MIN_FARE_MIN ||
        scheme.minimumFare > BLUEPRINT_LIMITS.MIN_FARE_MAX
      ) {
        setErrorMsg(
          `${label}: la tarifa mínima debe estar entre ${formatCop(BLUEPRINT_LIMITS.MIN_FARE_MIN)} y ${formatCop(BLUEPRINT_LIMITS.MIN_FARE_MAX)}.`
        );
        return;
      }
      if (
        scheme.baseFare < BLUEPRINT_LIMITS.BASE_FARE_MIN ||
        scheme.baseFare > BLUEPRINT_LIMITS.BASE_FARE_MAX
      ) {
        setErrorMsg(
          `${label}: el arranque/base debe estar entre ${formatCop(BLUEPRINT_LIMITS.BASE_FARE_MIN)} y ${formatCop(BLUEPRINT_LIMITS.BASE_FARE_MAX)}.`
        );
        return;
      }
      if (
        scheme.ratePerKm < BLUEPRINT_LIMITS.RATE_PER_KM_MIN ||
        scheme.ratePerKm > BLUEPRINT_LIMITS.RATE_PER_KM_MAX
      ) {
        setErrorMsg(
          `${label}: el valor por kilómetro debe estar entre ${formatCop(BLUEPRINT_LIMITS.RATE_PER_KM_MIN)} y ${formatCop(BLUEPRINT_LIMITS.RATE_PER_KM_MAX)}.`
        );
        return;
      }
      if (
        scheme.ratePerMinute < BLUEPRINT_LIMITS.RATE_PER_MIN_MIN ||
        scheme.ratePerMinute > BLUEPRINT_LIMITS.RATE_PER_MIN_MAX
      ) {
        setErrorMsg(
          `${label}: el valor por minuto debe estar entre ${formatCop(BLUEPRINT_LIMITS.RATE_PER_MIN_MIN)} y ${formatCop(BLUEPRINT_LIMITS.RATE_PER_MIN_MAX)}.`
        );
        return;
      }
      if (
        scheme.nightSurcharge < BLUEPRINT_LIMITS.SURCHARGE_MIN ||
        scheme.nightSurcharge > BLUEPRINT_LIMITS.SURCHARGE_MAX
      ) {
        setErrorMsg(
          `${label}: el recargo nocturno/dominical/festivo debe estar entre $0 y ${formatCop(BLUEPRINT_LIMITS.SURCHARGE_MAX)}.`
        );
        return;
      }
    }

    if (
      !Number.isFinite(wompiCutoffCop) ||
      wompiCutoffCop < BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN ||
      wompiCutoffCop > BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX
    ) {
      setErrorMsg(
        `El tope de corte Wompi debe estar entre ${formatCop(BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN)} y ${formatCop(BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX)}.`
      );
      return;
    }

    setSavingTariff(true);
    try {
      const updated = await updateAdminOfficialTariff({
        motoTariff: motoScheme,
        carTaxiTariff: carScheme,
        wompiCutoffCop,
      });
      setMotoMinFareInput(String(updated.motoTariff.minimumFare));
      setMotoBaseFareInput(String(updated.motoTariff.baseFare));
      setMotoRatePerKmInput(String(updated.motoTariff.ratePerKm));
      setMotoRatePerMinuteInput(String(updated.motoTariff.ratePerMinute));
      setMotoNightSurchargeInput(String(updated.motoTariff.nightSurcharge));
      setCarMinFareInput(String(updated.carTaxiTariff.minimumFare));
      setCarBaseFareInput(String(updated.carTaxiTariff.baseFare));
      setCarRatePerKmInput(String(updated.carTaxiTariff.ratePerKm));
      setCarRatePerMinuteInput(String(updated.carTaxiTariff.ratePerMinute));
      setCarNightSurchargeInput(String(updated.carTaxiTariff.nightSurcharge));
      setWompiCutoffInput(String(updated.wompiCutoffCop));
      setActionSuccess(
        `Tarifas actualizadas: Moto (Mín. ${formatCop(updated.motoTariff.minimumFare)}, Base ${formatCop(updated.motoTariff.baseFare)}, ${formatCop(updated.motoTariff.ratePerKm)}/km, ${formatCop(updated.motoTariff.ratePerMinute)}/min, Recargo ${formatCop(updated.motoTariff.nightSurcharge)}) y Carro/Taxi (Mín. ${formatCop(updated.carTaxiTariff.minimumFare)}, Base ${formatCop(updated.carTaxiTariff.baseFare)}, ${formatCop(updated.carTaxiTariff.ratePerKm)}/km, ${formatCop(updated.carTaxiTariff.ratePerMinute)}/min, Recargo ${formatCop(updated.carTaxiTariff.nightSurcharge)}).`
      );
      await onTariffUpdated?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el tarifario oficial en Supabase.'
      );
    } finally {
      setSavingTariff(false);
    }
  };

  const handleSupportTicketAction = async (
    ticket: SupportTicket,
    options: { sendReply?: boolean; nextEstado?: SupportTicketStatus }
  ) => {
    setErrorMsg(null);
    setActionSuccess(null);

    const draftText = (supportReplies[ticket.id] ?? ticket.respuestaAdmin ?? '').trim();
    if (options.sendReply && !draftText) {
      setErrorMsg('Escribe una respuesta para el usuario antes de enviarla.');
      return;
    }

    const effectiveEstado: SupportTicketStatus | undefined = options.sendReply
      ? 'RESUELTO'
      : options.nextEstado;

    const editedReply = supportReplies[ticket.id];
    const hasNewOrEditedReply =
      editedReply !== undefined &&
      editedReply.trim().length > 0 &&
      editedReply.trim() !== (ticket.respuestaAdmin || '').trim();

    setSavingTicketId(ticket.id);
    try {
      const updated = await replyAdminSupportTicket(ticket.id, {
        ...(options.sendReply
          ? { respuesta: draftText, respuestaAdmin: draftText, sendReply: true }
          : options.nextEstado !== 'ABIERTO' && hasNewOrEditedReply
            ? { respuesta: draftText, respuestaAdmin: draftText }
            : {}),
        ...(effectiveEstado ? { estado: effectiveEstado } : {}),
      });

      setSupportReplies((prev) => ({
        ...prev,
        [ticket.id]: updated.respuestaAdmin || draftText,
      }));
      await loadSupportTickets();

      if (options.sendReply) {
        setActionSuccess(
          `Respuesta enviada a ${ticket.nombre}. Ticket marcado como RESUELTO y se envió aviso a su campanita (🔔).`
        );
      } else if (effectiveEstado === 'RESUELTO') {
        setActionSuccess(
          `Caso de ${ticket.nombre} marcado como Resuelto.${draftText ? ' Respuesta guardada para el usuario.' : ''}`
        );
      } else if (effectiveEstado === 'ABIERTO') {
        setActionSuccess(`Caso de ${ticket.nombre} reabierto.`);
      } else {
        setActionSuccess(`Respuesta enviada a ${ticket.nombre}. Ya puede verla en su pestaña Ayuda.`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo actualizar el ticket de ayuda.'
      );
    } finally {
      setSavingTicketId(null);
    }
  };

  const filteredSupportTickets = supportTickets.filter((ticket) => {
    if (supportFilter === 'open') return ticket.estado === 'ABIERTO';
    if (supportFilter === 'resolved') return ticket.estado === 'RESUELTO';
    return true;
  });

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      <div className="bg-[#111827] text-white rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <img
            src="/logo-moxi.png"
            alt="Logo Moxi"
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white border-2 border-[#FACC15] object-contain p-0.5 shrink-0"
          />
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#FACC15]">
              <span>Panel de seguridad · Moxi · {adminEmail}</span>
              {!checkingStatus && (
                <AuthorityBadge
                  authority={isSuperAdmin ? 'SUPER_ADMIN' : isAdminGeneral ? 'ADMIN' : 'SOPORTE'}
                />
              )}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              {isSupportRole && !isAdminGeneral
                ? 'Centro de Moderación y Soporte'
                : 'Control de Verificación, Equipo y Tarifas'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300">
              Revisa qué documentos entregó cada usuario, gestiona cuentas, responde tickets y supervisa la operación de Moxi.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadApplications();
              void loadDirectUsers();
              void loadSupportTickets();
            }}
            disabled={loading || loadingDirectUsers || loadingSupport}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading || loadingDirectUsers || loadingSupport ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FACC15] text-[#111827] hover:bg-[#EAB308] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Volver a Moxi
            </button>
          )}
        </div>
      </div>

      {/* Top Admin Section Switcher */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => setAdminTab('kyc')}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'kyc'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{isAdminGeneral ? 'KYC y Tarifas' : 'Solicitudes KYC'}</span>
          <span
            className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
              adminTab === 'kyc' ? 'bg-[#111827] text-[#FACC15]' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {counts.pending}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setAdminTab('users');
            void loadDirectUsers();
          }}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'users'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>Usuarios ({directUsersCounts.all || directUsers.length || counts.all})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setAdminTab('rides');
            void loadAdminRideHistory();
          }}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'rides'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span>Historial de Viajes</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setAdminTab('support');
            void loadSupportTickets();
          }}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'support'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <Headphones className="w-4 h-4 shrink-0" />
          <span>Mensajes de Ayuda</span>
          <span
            className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
              openTicketCount > 0
                ? 'bg-red-600 text-white'
                : adminTab === 'support'
                ? 'bg-[#111827] text-[#FACC15]'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {openTicketCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setAdminTab('chat')}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'chat'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span>Chat Directo</span>
        </button>

        <button
          type="button"
          onClick={() => setAdminTab('notifications')}
          className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            adminTab === 'notifications'
              ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
              : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
          }`}
        >
          <Bell className="w-4 h-4 shrink-0" />
          <span>Notificaciones</span>
        </button>

        {isAdminGeneral && (
          <button
            type="button"
            onClick={() => {
              setAdminTab('metas');
              void loadAdminRetosList();
            }}
            className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
              adminTab === 'metas'
                ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
                : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
            }`}
          >
            <Award className="w-4 h-4 shrink-0" />
            <span>Metas y Premios</span>
          </button>
        )}

        {isAdminGeneral && (
          <button
            type="button"
            onClick={() => {
              setAdminTab('team');
              void loadModerators();
            }}
            className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
              adminTab === 'team'
                ? 'bg-[#FACC15] border-[#111827] text-[#111827] shadow-sm'
                : 'bg-white border-[#FEF08A] text-slate-700 hover:bg-[#FFFBEB]'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Equipo y Roles</span>
            <span
              className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
                adminTab === 'team' ? 'bg-[#111827] text-[#FACC15]' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {moderators.length}
            </span>
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-start gap-2.5 text-sm text-red-700 font-medium">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-2.5 text-sm text-emerald-800 font-medium">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {adminTab === 'kyc' && (
        <div className="space-y-6">

      {isAdminGeneral && (
        <div className="bg-white border-2 border-[#FEF08A] rounded-2xl overflow-hidden shadow-sm">
          <button
            type="button"
            onClick={() => {
              setBroadcastOpen((prev) => !prev);
              setBroadcastFeedback(null);
            }}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 bg-[#FFFBEB] hover:bg-[#FEF08A]/60 transition-colors cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Bell className="w-5 h-5 text-[#111827] shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-[#111827]">
                  📢 Enviar mensaje a todos los usuarios
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Envía una notificación masiva a la campanita de todos los usuarios registrados.
                </p>
              </div>
            </div>
            <ChevronRight
              className={`w-5 h-5 text-[#111827] shrink-0 transition-transform ${
                broadcastOpen ? 'rotate-90' : ''
              }`}
            />
          </button>

          {broadcastOpen && (
            <form
              onSubmit={(e) => void handleSendBroadcastToAll(e)}
              className="p-4 sm:p-5 space-y-3 border-t border-[#FEF08A] bg-white"
            >
              <textarea
                rows={3}
                maxLength={1500}
                value={broadcastText}
                onChange={(e) => {
                  setBroadcastText(e.target.value);
                  if (broadcastFeedback) setBroadcastFeedback(null);
                }}
                placeholder="Escribe aquí el aviso general para todos los pasajeros y conductores..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827] resize-y"
              />
              {broadcastFeedback && (
                <div
                  role={broadcastFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                    broadcastFeedback.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border border-red-200 text-red-700'
                  }`}
                >
                  {broadcastFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span>{broadcastFeedback.text}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  {broadcastText.length}/1500
                </span>
                <button
                  type="submit"
                  disabled={sendingBroadcast || !broadcastText.trim()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                >
                  <Send className="w-4 h-4" />
                  <span>{sendingBroadcast ? 'Enviando...' : 'Enviar a todos'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {isAdminGeneral && (
        <>
          {/* Testing Reset Card */}
          <div className="bg-white border border-[#FEF08A] rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="text-sm font-bold text-[#111827] flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-[#111827]" />
                  Limpieza de pruebas (Reiniciar contadores y saldos a $0)
                </h2>
                <p className="text-xs text-slate-600">
                  Borra el historial de viajes, pagos y calificaciones de prueba, deja en $0 la comisión pendiente de todos los conductores, reinicia contadores en 0 y limpia el almacenamiento local del navegador sin borrar usuarios ni motos registradas.
                </p>
              </div>
              {!confirmResetOpen && (
                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(true)}
                  disabled={runningReset}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  Limpiar pruebas a $0
                </button>
              )}
            </div>

            {confirmResetOpen && (
              <div className="rounded-xl bg-[#FFFBEB] border border-[#FACC15] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs font-medium text-[#111827]">
                  ¿Confirmas reiniciar todos los saldos/comisiones a $0, borrar los viajes de prueba y dejar los contadores locales en 0?
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={runningReset}
                    onClick={() => setConfirmResetOpen(false)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={runningReset}
                    onClick={() => void handleConfirmTestReset()}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {runningReset ? 'Limpiando...' : 'Sí, reiniciar todo'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Official Dual Tariff & Wompi Cutoff Editor Card (ADMIN only) */}
          <form
            onSubmit={handleSaveOfficialTariff}
            className="bg-white border border-[#FEF08A] rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className="text-sm font-bold text-[#111827] flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-[#111827]" />
                  Tarifas Oficiales (Moto y Carro / Taxi) · Configuración Wompi
                </h2>
                <p className="text-xs text-slate-600">
                  Administra los dos esquemas de tarifas Bogotá 2026 (Moto y Carro/Taxi unificado) y el recargo nocturno/dominical/festivo (19:00 a 06:00).
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <span className="text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-xl bg-[#FFFBEB] border border-[#FEF08A] text-[#111827]">
                  Mín. Moto: {formatCop(Number(motoMinFareInput) || 0)}
                </span>
                <span className="text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-xl bg-[#111827] text-[#FACC15]">
                  Mín. Carro/Taxi: {formatCop(Number(carMinFareInput) || 0)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* Scheme 1: Moto */}
              <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB]/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#111827]">
                    <Bike className="w-4 h-4 text-[#111827]" />
                    Esquema 1 — Moto (MOTO)
                  </span>
                  <span className="text-[11px] font-semibold text-slate-600">
                    Noct./fest. +{formatCop(Number(motoNightSurchargeInput) || 0)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tarifa mínima (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.MIN_FARE_MIN}
                      max={BLUEPRINT_LIMITS.MIN_FARE_MAX}
                      step={100}
                      value={motoMinFareInput}
                      onChange={(e) => setMotoMinFareInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Arranque / base (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.BASE_FARE_MIN}
                      max={BLUEPRINT_LIMITS.BASE_FARE_MAX}
                      step={100}
                      value={motoBaseFareInput}
                      onChange={(e) => setMotoBaseFareInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Valor por km (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.RATE_PER_KM_MIN}
                      max={BLUEPRINT_LIMITS.RATE_PER_KM_MAX}
                      step={50}
                      value={motoRatePerKmInput}
                      onChange={(e) => setMotoRatePerKmInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Valor por min (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.RATE_PER_MIN_MIN}
                      max={BLUEPRINT_LIMITS.RATE_PER_MIN_MAX}
                      step={10}
                      value={motoRatePerMinuteInput}
                      onChange={(e) => setMotoRatePerMinuteInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Recargo noct. / dom. / festivo 19:00–06:00 (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.SURCHARGE_MIN}
                      max={BLUEPRINT_LIMITS.SURCHARGE_MAX}
                      step={100}
                      value={motoNightSurchargeInput}
                      onChange={(e) => setMotoNightSurchargeInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                </div>
              </div>

              {/* Scheme 2: Carro & Taxi */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#111827]">
                    <Car className="w-4 h-4 text-[#111827]" />
                    Esquema 2 — Carro y Taxi (Unificado)
                  </span>
                  <span className="text-[11px] font-semibold text-slate-600">
                    Noct./fest. +{formatCop(Number(carNightSurchargeInput) || 0)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tarifa mínima (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.MIN_FARE_MIN}
                      max={BLUEPRINT_LIMITS.MIN_FARE_MAX}
                      step={100}
                      value={carMinFareInput}
                      onChange={(e) => setCarMinFareInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Arranque / base (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.BASE_FARE_MIN}
                      max={BLUEPRINT_LIMITS.BASE_FARE_MAX}
                      step={100}
                      value={carBaseFareInput}
                      onChange={(e) => setCarBaseFareInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Valor por km (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.RATE_PER_KM_MIN}
                      max={BLUEPRINT_LIMITS.RATE_PER_KM_MAX}
                      step={50}
                      value={carRatePerKmInput}
                      onChange={(e) => setCarRatePerKmInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Valor por min (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.RATE_PER_MIN_MIN}
                      max={BLUEPRINT_LIMITS.RATE_PER_MIN_MAX}
                      step={10}
                      value={carRatePerMinuteInput}
                      onChange={(e) => setCarRatePerMinuteInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Recargo noct. / dom. / festivo 19:00–06:00 (COP)
                    </label>
                    <input
                      type="number"
                      required
                      min={BLUEPRINT_LIMITS.SURCHARGE_MIN}
                      max={BLUEPRINT_LIMITS.SURCHARGE_MAX}
                      step={100}
                      value={carNightSurchargeInput}
                      onChange={(e) => setCarNightSurchargeInput(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tope de corte para liquidación Wompi ($ COP)
                </label>
                <input
                  type="number"
                  required
                  min={BLUEPRINT_LIMITS.WOMPI_CUTOFF_MIN}
                  max={BLUEPRINT_LIMITS.WOMPI_CUTOFF_MAX}
                  step={500}
                  value={wompiCutoffInput}
                  onChange={(e) => setWompiCutoffInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
              </div>
              <button
                type="submit"
                disabled={savingTariff}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {savingTariff ? 'Guardando...' : 'Guardar tarifas y tope'}
              </button>
            </div>
            <p className="text-[11px] text-slate-600">
              {wompiCutoffInput.trim() !== '' && Math.round(Number(wompiCutoffInput)) === 0
                ? 'Modo campaña / lanzamiento ($0): los conductores pueden trabajar sin bloqueo por acumulado.'
                : `Bloquea nuevas solicitudes cuando el acumulado sin liquidar alcance o supere ${formatCop(Math.max(0, Math.round(Number(wompiCutoffInput) || 0)))}.`}
            </p>
          </form>
        </>
      )}

      {/* Search by Name, Cédula, Placa or Phone */}
      <div className="bg-white border border-[#FEF08A] rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Buscar por nombre, cédula, placa o celular..."
            aria-label="Buscar por nombre, cédula, placa o celular"
            className="w-full min-h-[44px] pl-10 pr-10 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => handleSearchChange('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="text-xs text-slate-500 font-medium font-mono-tabular px-1 shrink-0">
          {total} {total === 1 ? 'usuario encontrado' : 'usuarios (A-Z)'}
        </div>
      </div>

      {/* Quick Status & Role Filter Buttons */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleFilterChange('all')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
              filter === 'all'
                ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
            }`}
          >
            <span>Todos</span>
            <span className="font-mono-tabular text-xs opacity-80">({counts.all})</span>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('pending')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
              filter === 'pending'
                ? 'border-[#111827] bg-[#FACC15] text-[#111827] ring-2 ring-[#111827]/20'
                : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100'
            }`}
          >
            <span>Pendientes</span>
            <span
              className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
                counts.pending > 0 ? 'bg-red-600 text-white' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {counts.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('pending_provisional')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
              filter === 'pending_provisional'
                ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
            }`}
          >
            <span>Pendiente (Trabajando)</span>
            <span className="font-mono-tabular text-xs opacity-80">({counts.pendingProvisional})</span>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('approved')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
              filter === 'approved'
                ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
            }`}
          >
            <span>Aprobados</span>
            <span className="font-mono-tabular text-xs opacity-80">({counts.approved})</span>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('drivers')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              filter === 'drivers'
                ? 'border-[#111827] bg-[#111827] text-[#FACC15]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>Conductores</span>
            <span className="font-mono-tabular">({counts.drivers})</span>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange('passengers')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              filter === 'passengers'
                ? 'border-[#111827] bg-[#111827] text-[#FACC15]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>Pasajeros</span>
            <span className="font-mono-tabular">({counts.passengers})</span>
          </button>
        </div>

        {/* Horizontal A-Z Alphabet Bar */}
        <div className="bg-white border border-[#FEF08A] rounded-2xl p-2.5 shadow-xs">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => {
                setKycLetter('');
                setPage(1);
                setExpandedUid(null);
              }}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                kycLetter === ''
                  ? 'bg-[#111827] text-[#FACC15]'
                  : 'bg-[#FFFBEB] text-slate-700 hover:bg-[#FEF08A]'
              }`}
            >
              Todas
            </button>
            {ALPHABET_LETTERS.map((letter) => (
              <button
                key={letter}
                type="button"
                onClick={() => handleLetterChange(letter)}
                className={`min-w-[32px] min-h-[34px] px-1.5 rounded-lg text-xs font-mono-tabular font-bold shrink-0 cursor-pointer transition-colors ${
                  kycLetter === letter
                    ? 'bg-[#111827] text-[#FACC15]'
                    : 'bg-slate-50 text-slate-700 hover:bg-[#FFFBEB] hover:text-[#111827]'
                }`}
              >
                {letter}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center text-sm text-slate-500 shadow-sm">
          Cargando directorio alfabético de usuarios y documentos desde Supabase...
        </div>
      ) : applications.length === 0 ? (
        <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center space-y-2 shadow-sm">
          <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-[#121619]">
            No hay usuarios que coincidan con tu búsqueda o filtro.
          </p>
          <p className="text-xs text-slate-500">
            Prueba limpiar el buscador, elegir "Todas" en la barra A-Z o cambiar el filtro a "Todos".
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {applications.map((app) => {
            const isExpanded = expandedUid === app.uid;
            const photosMap = photoCache[app.uid] || {};
            const extraStorageFiles = storageFilesCache[app.uid] || [];
            const isDriver = app.role === 'driver' || app.role === 'both';
            const expectedOrder = isDriver ? DRIVER_KYC_DOC_ORDER : PASSENGER_KYC_DOC_ORDER;
            const allKnownDocOrder: readonly KycDocType[] = [...DRIVER_KYC_DOC_ORDER, 'cedula_back', 'plate_photo'];
            const loadedKeys: KycDocType[] = allKnownDocOrder.filter((k) => Boolean(photosMap[k]));
            const hasLoadedCache = Boolean(photoCache[app.uid]);
            const deliveredDocs = hasLoadedCache
              ? loadedKeys.filter((k) => expectedOrder.includes(k))
              : app.photoDocTypes || [];
            const missingDocs = hasLoadedCache
              ? expectedOrder.filter((d) => !deliveredDocs.includes(d))
              : app.missingDocTypes || expectedOrder.filter((d) => !deliveredDocs.includes(d));
            const unmappedStorageFiles = extraStorageFiles.filter(
              (sf) => !sf.docType || !loadedKeys.includes(sf.docType)
            );
            const hasPhotoUnderReview = Boolean(
              app.actualizado_para_revision ||
                (app.pending_review_docs && app.pending_review_docs.length > 0) ||
                (app.rejection_reason || '').includes('Cambio en revisión por el administrador')
            );
            const hasUpdatedForReview = Boolean(
              hasPhotoUnderReview ||
                (app.rejection_reason || '').includes('Actualizado - Listo para revisión')
            );

            const provisionalActive = hasActiveProvisionalPermission(
              app.account_status,
              app.permiso_provisional_hasta
            );
            const provisionalExpired = isProvisionalPermissionExpired(
              app.account_status,
              app.permiso_provisional_hasta
            );
            const provisionalFormatted = formatProvisionalDateEs(app.permiso_provisional_hasta);

            const statusLabel =
              app.account_status === 'APROBADO'
                ? 'Aprobado completo'
                : app.account_status === 'RECHAZADO'
                ? 'Rechazado'
                : provisionalActive
                ? `Pendiente CON permiso hasta ${provisionalFormatted}`
                : provisionalExpired
                ? `Pendiente SIN permiso (venció el ${provisionalFormatted})`
                : 'Pendiente SIN permiso para trabajar';

            const statusColor =
              app.account_status === 'APROBADO'
                ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                : app.account_status === 'RECHAZADO' || provisionalExpired
                ? 'text-red-700 bg-red-50 border-red-200'
                : provisionalActive
                ? 'text-[#111827] bg-[#FEF08A] border-[#EAB308]'
                : 'text-orange-800 bg-orange-50 border-orange-200';

            return (
              <div
                key={app.uid}
                className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <ReliabilityNameTag name={app.full_name} ratingAvg={app.rating_avg} />
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${statusColor}`}
                      >
                        {statusLabel}
                      </span>
                      {getEffectiveAuthority(app) === 'USER' && (
                        app.verificado_admin === true ? (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 inline-flex items-center gap-1">
                            <UserCheck className="w-3.5 h-3.5 shrink-0" />
                            Admitido
                          </span>
                        ) : (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-100 text-amber-900 inline-flex items-center gap-1">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            Pendiente de admisión
                          </span>
                        )
                      )}
                      {hasPhotoUnderReview ? (
                        <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-orange-300 bg-orange-100 text-orange-950 inline-flex items-center gap-1 shadow-sm">
                          <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                          Foto actualizada - Revisar
                        </span>
                      ) : hasUpdatedForReview ? (
                        <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-blue-300 bg-blue-100 text-blue-900">
                          Actualizado - Listo para revisión
                        </span>
                      ) : null}
                      {(() => {
                        const targetAuth = getEffectiveAuthority(app);
                        if (targetAuth !== 'USER') {
                          return <AuthorityBadge authority={targetAuth} />;
                        }
                        return (
                          <span className="text-xs font-medium text-slate-600">
                            {ROLE_LABELS[app.role] || app.role}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-xs text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-800">Cédula: </span>
                        <span className="font-mono-tabular">{app.document_number || 'Sin registrar'}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">Celular: </span>
                        <span className="font-mono-tabular">
                          {app.phone || 'Sin registrar'}{' '}
                          {app.phone_verified ? '(OTP OK)' : '(OTP pendiente)'}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">Correo: </span>
                        <span>{app.email || 'Sin correo'}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">Ciudad: </span>
                        <span>{app.city || 'Sin ciudad'}</span>
                      </div>
                      <div className="sm:col-span-2 flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-semibold text-slate-800">Emergencia: </span>
                        <span>{app.emergency_contact_name || 'Sin contacto'}</span>
                        {app.emergency_contact_phone && (
                          <span className="font-mono-tabular text-slate-700">
                            ({app.emergency_contact_phone})
                          </span>
                        )}
                      </div>
                      <div className="sm:col-span-3">
                        <span className="font-semibold text-slate-800">Términos y Ley 1581: </span>
                        {app.acepto_terminos ? (
                          <span className="text-emerald-700 font-medium">
                            Aceptado{' '}
                            {app.fecha_aceptacion_terminos
                              ? `el ${new Date(app.fecha_aceptacion_terminos).toLocaleString('es-CO')}`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-slate-500">Sin registro previo</span>
                        )}
                      </div>
                    </div>

                    {isDriver && app.plate && (
                      <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-mono-tabular font-bold px-2.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] border border-[#111827]">
                          {app.plate}
                        </span>
                        <span className="text-slate-700 font-medium">
                          {app.moto_brand} {app.moto_model} · Color {app.moto_color}
                        </span>
                        {(() => {
                          const lic = evaluateLicenseExpiration(app.licencia_vencimiento);
                          return (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${lic.badgeClass}`}
                            >
                              Pase: {lic.label}
                            </span>
                          );
                        })()}
                      </div>
                    )}

                    {/* Delivered vs Missing Documents Summary */}
                    <div className="pt-2 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-slate-700 mr-1">
                          Entregados ({deliveredDocs.length}/{expectedOrder.length}):
                        </span>
                        {deliveredDocs.length === 0 ? (
                          <span className="text-slate-500">Ninguno cargado aún</span>
                        ) : (
                          deliveredDocs.map((docType) => (
                            <span
                              key={docType}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium"
                            >
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              {KYC_DOC_LABELS[docType]}
                            </span>
                          ))
                        )}
                      </div>

                      {missingDocs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {missingDocs.map((docType) => (
                            <span
                              key={docType}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-orange-100 border border-orange-300 text-orange-900 text-[11px] font-semibold"
                            >
                              <Clock className="w-3 h-3 text-orange-700 shrink-0" />
                              Falta: {KYC_DOC_LABELS[docType]}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {app.rejection_reason && (
                      <p
                        className={`text-xs rounded-xl px-3 py-2 border ${
                          app.account_status === 'RECHAZADO'
                            ? 'text-red-700 bg-red-50 border-red-200'
                            : 'text-orange-900 bg-orange-50 border-orange-200'
                        }`}
                      >
                        Nota del Administrador: {app.rejection_reason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {canEditTargetData(app) ? (
                      <button
                        type="button"
                        onClick={() => void handleOpenEditModal(app)}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#111827] text-xs font-bold text-[#111827] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4 text-[#111827]" />
                        Editar datos y fotos
                      </button>
                    ) : (
                      <span className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" />
                        Cuenta protegida
                      </span>
                    )}
                    {(app.is_blocked ||
                      app.bloqueado ||
                      (typeof app.rating_avg === 'number' && app.rating_avg <= 1.4) ||
                      app.account_status === 'RECHAZADO') && (
                      <button
                        type="button"
                        disabled={unlockingUid === app.uid}
                        onClick={() => void handleDesbloquearUsuario(app)}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
                      >
                        <UserCheck className="w-4 h-4 shrink-0" />
                        {unlockingUid === app.uid
                          ? 'Desbloqueando...'
                          : 'Desbloquear usuario (2.0 ⭐)'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleLoadPhotos(app)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-[#111827] hover:bg-slate-50 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-[#111827]" />
                      {isExpanded
                        ? 'Ocultar fotos'
                        : `Ver fotos (${deliveredDocs.length}/${expectedOrder.length})`}
                    </button>
                  </div>
                </div>

                {/* Live camera photos inspector */}
                {isExpanded && (
                  <div className="pt-4 border-t border-slate-200 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#121619]">
                        Evidencia fotográfica y documentos pendientes
                      </h3>
                      <span className="text-xs text-slate-500">
                        Toca cualquier imagen entregada para ampliarla
                      </span>
                    </div>

                    {loadingPhotosUid === app.uid ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        Cargando fotografías privadas desde bucket kyc-documentos...
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                        {loadedKeys.map((docType) => {
                          const src = photosMap[docType]!;
                          const label = KYC_DOC_LABELS[docType] || docType;
                          const matchedStoragePath =
                            extraStorageFiles.find((sf) => sf.docType === docType)?.path || null;
                          const cardKey = `kyc:${app.uid}:${docType}`;
                          const isConfirming = confirmDeletePhoto?.key === cardKey;
                          const isDeleting = deletingPhotoKey === cardKey;
                          const isApproving = approvingPhotoKey === cardKey;
                          const isUnderReview = Boolean(app.pending_review_docs?.includes(docType));
                          return (
                            <div
                              key={docType}
                              className={`rounded-xl border overflow-hidden flex flex-col ${
                                isUnderReview
                                  ? 'border-orange-300 bg-orange-50/40 shadow-sm ring-1 ring-orange-200'
                                  : 'border-emerald-200 bg-[#F8F9FB]'
                              }`}
                            >
                              <div
                                className={`px-3 py-2 border-b text-[11px] font-semibold truncate flex items-center justify-between gap-1.5 ${
                                  isUnderReview
                                    ? 'border-orange-300 bg-orange-100 text-orange-950'
                                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 truncate">
                                  {isUnderReview ? (
                                    <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                  )}
                                  <span className="truncate">{label}</span>
                                </div>
                                {isUnderReview && (
                                  <span className="text-[10px] uppercase font-bold text-orange-900 bg-orange-200/80 px-1.5 py-0.5 rounded border border-orange-300 shrink-0">
                                    Revisar
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    uid: app.uid,
                                    docType,
                                    storagePath: matchedStoragePath,
                                    label,
                                    src,
                                    reasonSource: 'kyc',
                                    userName: app.full_name,
                                    canManage: canEditTargetData(app),
                                  })
                                }
                                className="relative group h-44 bg-black cursor-pointer overflow-hidden"
                              >
                                <img
                                  src={src}
                                  alt={label}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                                <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                                  <Eye className="w-3 h-3" />
                                  Ampliar
                                </span>
                              </button>
                              {docType === 'driver_license' && (() => {
                                const lic = evaluateLicenseExpiration(app.licencia_vencimiento);
                                return (
                                  <div className={`px-2.5 py-1.5 border-t text-[10px] font-bold leading-tight ${lic.badgeClass}`}>
                                    Pase: {lic.label}
                                  </div>
                                );
                              })()}
                              <div className="p-2 border-t border-slate-200 bg-white">
                                {!canEditTargetData(app) ? (
                                  <div className="py-1.5 text-center text-[11px] font-semibold text-slate-500">
                                    Solo lectura (cuenta protegida)
                                  </div>
                                ) : isConfirming ? (
                                  <div className="space-y-1.5">
                                    <p className="text-[11px] font-semibold text-red-800 leading-tight">
                                      ¿Negar y eliminar foto para re-subida en vivo?
                                    </p>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => setConfirmDeletePhoto(null)}
                                        className="flex-1 min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() =>
                                          void handleDeleteUserPhoto({
                                            key: cardKey,
                                            uid: app.uid,
                                            docType,
                                            storagePath: matchedStoragePath,
                                            label,
                                            reasonSource: 'kyc',
                                            userName: app.full_name,
                                          })
                                        }
                                        className="flex-1 min-h-[32px] px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                      >
                                        {isDeleting ? 'Borrando...' : 'Sí, negar foto'}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    <button
                                      type="button"
                                      disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                      onClick={() =>
                                        void handleApproveUserPhoto({
                                          key: cardKey,
                                          uid: app.uid,
                                          docType,
                                          label,
                                          userName: app.full_name,
                                        })
                                      }
                                      className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-lg text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                        isUnderReview
                                          ? 'bg-emerald-600 hover:bg-emerald-700 shadow-sm'
                                          : 'bg-emerald-600 hover:bg-emerald-700'
                                      }`}
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      {isApproving ? 'Aprobando...' : 'Aprobar nueva foto'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                      onClick={() =>
                                        setConfirmDeletePhoto({
                                          key: cardKey,
                                          uid: app.uid,
                                          docType,
                                          storagePath: matchedStoragePath,
                                          label,
                                          reasonSource: 'kyc',
                                          userName: app.full_name,
                                        })
                                      }
                                      className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                    >
                                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                                      Negar / Rechazar foto
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {unmappedStorageFiles.map((sf) => {
                          const cardKey = `kyc:${app.uid}:${sf.path}`;
                          const isConfirming = confirmDeletePhoto?.key === cardKey;
                          const isDeleting = deletingPhotoKey === cardKey;
                          const isApproving = approvingPhotoKey === cardKey;
                          return (
                            <div
                              key={sf.path}
                              className="rounded-xl border border-emerald-200 bg-[#F8F9FB] overflow-hidden flex flex-col"
                            >
                              <div className="px-3 py-2 border-b border-emerald-200 bg-emerald-50/70 text-[11px] font-semibold text-emerald-900 truncate flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span className="truncate">{sf.label}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    uid: app.uid,
                                    docType: sf.docType,
                                    storagePath: sf.path,
                                    label: sf.label,
                                    src: sf.signedUrl,
                                    reasonSource: 'kyc',
                                    userName: app.full_name,
                                    canManage: canEditTargetData(app),
                                  })
                                }
                                className="relative group h-44 bg-black cursor-pointer overflow-hidden"
                              >
                                <img
                                  src={sf.signedUrl}
                                  alt={sf.label}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                                <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                                  <Eye className="w-3 h-3" />
                                  Ampliar
                                </span>
                              </button>
                              <div className="p-2 border-t border-slate-200 bg-white">
                                {!canEditTargetData(app) ? (
                                  <div className="py-1.5 text-center text-[11px] font-semibold text-slate-500">
                                    Solo lectura (cuenta protegida)
                                  </div>
                                ) : isConfirming ? (
                                  <div className="space-y-1.5">
                                    <p className="text-[11px] font-semibold text-red-800 leading-tight">
                                      ¿Negar y eliminar foto para re-subida en vivo?
                                    </p>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => setConfirmDeletePhoto(null)}
                                        className="flex-1 min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() =>
                                          void handleDeleteUserPhoto({
                                            key: cardKey,
                                            uid: app.uid,
                                            docType: sf.docType,
                                            storagePath: sf.path,
                                            label: sf.label,
                                            reasonSource: 'kyc',
                                            userName: app.full_name,
                                          })
                                        }
                                        className="flex-1 min-h-[32px] px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                      >
                                        {isDeleting ? 'Borrando...' : 'Sí, negar foto'}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    {sf.docType && (
                                      <button
                                        type="button"
                                        disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                        onClick={() =>
                                          void handleApproveUserPhoto({
                                            key: cardKey,
                                            uid: app.uid,
                                            docType: sf.docType,
                                            storagePath: sf.path,
                                            label: sf.label,
                                            userName: app.full_name,
                                          })
                                        }
                                        className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                        {isApproving ? 'Aprobando...' : 'Aprobar nueva foto'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                      onClick={() =>
                                        setConfirmDeletePhoto({
                                          key: cardKey,
                                          uid: app.uid,
                                          docType: sf.docType,
                                          storagePath: sf.path,
                                          label: sf.label,
                                          reasonSource: 'kyc',
                                          userName: app.full_name,
                                        })
                                      }
                                      className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                    >
                                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                                      Negar / Rechazar foto
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {missingDocs.map((docType) => (
                          <div
                            key={docType}
                            className="rounded-xl border border-dashed border-orange-300 bg-orange-50/70 overflow-hidden flex flex-col justify-center items-center text-center p-4 min-h-[208px] space-y-2"
                          >
                            <Clock className="w-6 h-6 text-orange-600" />
                            <div className="text-xs font-bold text-orange-900">
                              Falta: {KYC_DOC_LABELS[docType]}
                            </div>
                            <p className="text-[11px] text-orange-800">
                              El usuario aún no sube este documento. Puedes aprobarlo o dejarlo pendiente por documentos.
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Admin & Support decision controls (3 modalities + optional Rechazar) */}
                {canChangeTargetStatus(app) ? (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.REJECTION_REASON_MAX}
                      value={adminNotes[app.uid] ?? ''}
                      onChange={(e) =>
                        setAdminNotes((prev) => ({ ...prev, [app.uid]: e.target.value }))
                      }
                      placeholder="Escribe un mensaje directo, motivo u observación (ej. Falta SOAT vigente)"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={
                          sendingUserMsgUid === app.uid || !(adminNotes[app.uid] || '').trim()
                        }
                        onClick={() => void handleSendDirectMessageToUser(app, 'kyc')}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {sendingUserMsgUid === app.uid
                            ? 'Enviando...'
                            : 'Enviar mensaje'}
                        </span>
                      </button>

                      {userMsgSentFeedback[app.uid] && (
                        <span
                          role="status"
                          className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {userMsgSentFeedback[app.uid]}
                        </span>
                      )}

                      {userMsgError[app.uid] && (
                        <span
                          role="alert"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          {userMsgError[app.uid]}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {canAdmitTargetUser(app) && (
                        <button
                          type="button"
                          disabled={admittingUid === app.uid || processingUid === app.uid}
                          onClick={() => void handleAdmitirUsuario(app)}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer ring-2 ring-emerald-200"
                        >
                          <UserCheck className="w-4 h-4" />
                          {admittingUid === app.uid ? 'Admitiendo...' : 'Admitir usuario'}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={processingUid === app.uid}
                        onClick={() => void handleDecision(app, 'APROBADO', null)}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {processingUid === app.uid ? 'Procesando...' : 'Aprobado completo'}
                      </button>

                      <button
                        type="button"
                        disabled={processingUid === app.uid}
                        onClick={() => {
                          setProvisionalPickerUid((prev) => (prev === app.uid ? null : app.uid));
                          setProvisionalDates((prev) => ({
                            ...prev,
                            [app.uid]: prev[app.uid] || getBogotaDateOffset(7),
                          }));
                        }}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#111827] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Calendar className="w-4 h-4" />
                        Pendiente CON permiso para trabajar
                      </button>

                      <button
                        type="button"
                        disabled={processingUid === app.uid}
                        onClick={() => void handleDecision(app, 'PENDIENTE_VERIFICACION', null)}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Clock className="w-4 h-4" />
                        Pendiente SIN permiso para trabajar
                      </button>

                      <button
                        type="button"
                        disabled={processingUid === app.uid}
                        onClick={() => void handleDecision(app, 'RECHAZADO', null)}
                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        Rechazar
                      </button>

                      {canDeleteTargetUser(app) && (
                        <button
                          type="button"
                          disabled={deletingUserUid === app.uid || processingUid === app.uid}
                          onClick={() => {
                            setDeleteUserError(null);
                            setConfirmDeleteUserTarget({
                              uid: app.uid,
                              fullName: app.full_name,
                              email: app.email,
                              phone: app.phone,
                            });
                          }}
                          className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-red-700 bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                          {deletingUserUid === app.uid
                            ? 'Eliminando...'
                            : 'Eliminar usuario por completo'}
                        </button>
                      )}
                    </div>
                  </div>

                  {provisionalPickerUid === app.uid && (
                    <div className="rounded-xl bg-[#FFFBEB] border border-[#FACC15] p-3.5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                      <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-1">
                        <div>
                          <label className="block text-[11px] font-bold text-[#111827] mb-1">
                            Fecha límite del permiso provisional
                          </label>
                          <input
                            type="date"
                            min={getBogotaDateOffset(0)}
                            value={provisionalDates[app.uid] || getBogotaDateOffset(7)}
                            onChange={(e) =>
                              setProvisionalDates((prev) => ({
                                ...prev,
                                [app.uid]: e.target.value,
                              }))
                            }
                            className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                        </div>
                        <p className="text-[11px] text-slate-700 leading-snug pb-1">
                          El conductor podrá conectarse y tomar viajes hasta las 11:59 PM de la fecha elegida. Si no sube sus documentos antes del plazo, se bloqueará automáticamente.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setProvisionalPickerUid(null)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={processingUid === app.uid}
                          onClick={() =>
                            void handleDecision(
                              app,
                              'PENDIENTE_VERIFICACION',
                              provisionalDates[app.uid] || getBogotaDateOffset(7)
                            )
                          }
                          className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Confirmar permiso provisional
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                ) : (
                  <div className="pt-3 border-t border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-600">
                    <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>
                      {getEffectiveAuthority(app) === 'SUPER_ADMIN'
                        ? 'Cuenta Principal Blindada (SUPER_ADMIN): nadie puede bloquearla ni modificar su estado.'
                        : 'Cuenta de Administrador Supervisor (ADMIN): solo el Administrador Principal (SUPER_ADMIN) puede modificar su estado.'}
                    </span>
                  </div>
                )}
              </div>
            );
          })}

          {/* Pagination bar */}
          {totalPages > 1 && (
            <div className="bg-white border border-[#FEF08A] rounded-2xl p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="text-xs text-slate-600">
                Página <strong className="font-mono-tabular text-[#121619]">{page}</strong> de{' '}
                <strong className="font-mono-tabular text-[#121619]">{totalPages}</strong> ·{' '}
                <span className="font-mono-tabular">{total}</span> registros
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  Siguiente
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
        </div>
      )}

      {adminTab === 'users' && (() => {
        const cleanUsersSearch = normalizeTextEs(usersSearchQuery);
        const filteredDirectUsers = directUsers.filter((u) => {
          const userBucket = classifyDirectUserStatus(u);
          if (usersFilter !== 'all' && userBucket !== usersFilter) return false;
          if (usersLetter && getInitialLetter(u.full_name) !== usersLetter) return false;
          if (cleanUsersSearch) {
            const match =
              normalizeTextEs(u.full_name).includes(cleanUsersSearch) ||
              normalizeTextEs(u.document_number).includes(cleanUsersSearch) ||
              normalizeTextEs(u.phone).includes(cleanUsersSearch) ||
              normalizeTextEs(u.plate).includes(cleanUsersSearch) ||
              normalizeTextEs(u.email).includes(cleanUsersSearch);
            if (!match) return false;
          }
          return true;
        });

        return (
          <div className="space-y-5">
            <div className="bg-white border border-[#FEF08A] rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                    <Users className="w-5 h-5 text-[#111827]" />
                    Directorio completo de Usuarios (Supabase · Orden A-Z)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Todos los usuarios registrados en <span className="font-mono-tabular font-semibold">public.usuarios</span> (Aprobados, Trabajando Provisional, Pendientes y Bloqueados). Cambia su estado al instante desde cada tarjeta.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void loadDirectUsers()}
                  disabled={loadingDirectUsers}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDirectUsers ? 'animate-spin' : ''}`} />
                  Recargar desde Supabase
                </button>
              </div>

              {/* Search by name, cédula, placa or celular */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={usersSearchQuery}
                    onChange={(e) => setUsersSearchQuery(e.target.value)}
                    placeholder="Buscar usuario por nombre, cédula, placa o celular..."
                    aria-label="Buscar usuario por nombre, cédula, placa o celular"
                    className="w-full min-h-[44px] pl-10 pr-10 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                  {usersSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setUsersSearchQuery('')}
                      aria-label="Limpiar búsqueda de usuarios"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="text-xs text-slate-600 font-medium font-mono-tabular px-1 shrink-0">
                  Mostrando {filteredDirectUsers.length} de {directUsers.length} usuarios
                </div>
              </div>

              {/* Quick Status Filter Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setUsersFilter('all')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    usersFilter === 'all'
                      ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                      : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                  }`}
                >
                  <span>Todos</span>
                  <span className="font-mono-tabular text-xs opacity-80">({directUsersCounts.all})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setUsersFilter('pending')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    usersFilter === 'pending'
                      ? 'border-[#111827] bg-[#FACC15] text-[#111827] ring-2 ring-[#111827]/20'
                      : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100'
                  }`}
                >
                  <span>Pendientes</span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
                      directUsersCounts.pending > 0 ? 'bg-red-600 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {directUsersCounts.pending}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setUsersFilter('pending_provisional')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    usersFilter === 'pending_provisional'
                      ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                      : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                  }`}
                >
                  <span>Trabajando Provisional</span>
                  <span className="font-mono-tabular text-xs opacity-80">
                    ({directUsersCounts.pendingProvisional})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setUsersFilter('approved')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    usersFilter === 'approved'
                      ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                      : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                  }`}
                >
                  <span>Aprobados</span>
                  <span className="font-mono-tabular text-xs opacity-80">({directUsersCounts.approved})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setUsersFilter('blocked')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                    usersFilter === 'blocked'
                      ? 'border-[#111827] bg-[#111827] text-red-400'
                      : 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                  }`}
                >
                  <span>Bloqueados</span>
                  <span className="font-mono-tabular text-xs opacity-90">({directUsersCounts.blocked})</span>
                </button>
              </div>

              {/* Horizontal A-Z Alphabet Bar */}
              <div className="bg-[#FFFBEB] border border-[#FEF08A] rounded-xl p-2">
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setUsersLetter('')}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                      usersLetter === ''
                        ? 'bg-[#111827] text-[#FACC15]'
                        : 'bg-white text-slate-700 hover:bg-[#FEF08A]'
                    }`}
                  >
                    Todas
                  </button>
                  {ALPHABET_LETTERS.map((letter) => (
                    <button
                      key={letter}
                      type="button"
                      onClick={() => setUsersLetter((prev) => (prev === letter ? '' : letter))}
                      className={`min-w-[32px] min-h-[34px] px-1.5 rounded-lg text-xs font-mono-tabular font-bold shrink-0 cursor-pointer transition-colors ${
                        usersLetter === letter
                          ? 'bg-[#111827] text-[#FACC15]'
                          : 'bg-white text-slate-700 hover:bg-[#FEF08A] hover:text-[#111827]'
                      }`}
                    >
                      {letter}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loadingDirectUsers && directUsers.length === 0 ? (
              <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center text-sm text-slate-500 shadow-sm">
                Cargando todos los usuarios directamente desde public.usuarios de Supabase...
              </div>
            ) : filteredDirectUsers.length === 0 ? (
              <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center space-y-2 shadow-sm">
                <Users className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-semibold text-[#111827]">
                  No hay usuarios que coincidan con este filtro o búsqueda.
                </p>
                <p className="text-xs text-slate-500">
                  Prueba elegir &quot;Todos&quot;, tocar &quot;Todas&quot; en la barra A-Z o limpiar el campo de búsqueda.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredDirectUsers.map((u) => {
                  const isExpanded = expandedUid === u.uid;
                  const photosMap = photoCache[u.uid] || {};
                  const extraStorageFiles = storageFilesCache[u.uid] || [];
                  const isDriver = u.role === 'driver' || u.role === 'both';
                  const expectedOrder = isDriver ? DRIVER_KYC_DOC_ORDER : PASSENGER_KYC_DOC_ORDER;
                  const allKnownDocOrder: readonly KycDocType[] = [...DRIVER_KYC_DOC_ORDER, 'cedula_back', 'plate_photo'];
                  const loadedKeys: KycDocType[] = allKnownDocOrder.filter((k) => Boolean(photosMap[k]));
                  const hasLoadedCache = Boolean(photoCache[u.uid]);
                  const deliveredDocs = hasLoadedCache
                    ? loadedKeys.filter((k) => expectedOrder.includes(k))
                    : u.photoDocTypes || [];
                  const missingDocs = hasLoadedCache
                    ? expectedOrder.filter((d) => !deliveredDocs.includes(d))
                    : u.missingDocTypes || expectedOrder.filter((d) => !deliveredDocs.includes(d));
                  const unmappedStorageFiles = extraStorageFiles.filter(
                    (sf) => !sf.docType || !loadedKeys.includes(sf.docType)
                  );
                  const hasPhotoUnderReview = Boolean(
                    u.actualizado_para_revision ||
                      (u.pending_review_docs && u.pending_review_docs.length > 0) ||
                      (u.rejection_reason || '').includes('Cambio en revisión por el administrador')
                  );
                  const hasUpdatedForReview = Boolean(
                    hasPhotoUnderReview ||
                      (u.rejection_reason || '').includes('Actualizado - Listo para revisión')
                  );

                  const bucket = classifyDirectUserStatus(u);
                  const passengerSplitStatus = resolvePassengerStatus({
                    passengerStatus: u.estado_pasajero,
                    accountStatus: u.account_status,
                    role: u.role,
                  });
                  const driverSplitStatus = resolveDriverStatus({
                    driverStatus: u.estado_conductor,
                    accountStatus: u.account_status,
                    role: u.role,
                  });
                  const provisionalExpired = isProvisionalPermissionExpired(
                    'PENDIENTE_VERIFICACION',
                    u.permiso_provisional_hasta
                  );
                  const hasProvisionalDriver =
                    driverSplitStatus === 'PENDIENTE_DOCUMENTOS' &&
                    hasActiveProvisionalPermission('PENDIENTE_VERIFICACION', u.permiso_provisional_hasta);
                  const provisionalFormatted = formatProvisionalDateEs(u.permiso_provisional_hasta);

                  const passengerBadgeStyle =
                    passengerSplitStatus === 'ACTIVO'
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-300'
                      : 'text-red-800 bg-red-50 border-red-300';

                  const driverBadgeLabel =
                    driverSplitStatus === 'APROBADO'
                      ? 'Conductor: APROBADO'
                      : driverSplitStatus === 'BLOQUEADO_CONDUCTOR'
                      ? 'Conductor: BLOQUEADO'
                      : hasProvisionalDriver
                      ? `Conductor: PROVISIONAL (hasta ${provisionalFormatted})`
                      : provisionalExpired
                      ? `Conductor: PENDIENTE PAPELES (venció ${provisionalFormatted})`
                      : 'Conductor: PENDIENTE PAPELES';

                  const driverBadgeStyle =
                    driverSplitStatus === 'APROBADO'
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-300'
                      : driverSplitStatus === 'BLOQUEADO_CONDUCTOR'
                      ? 'text-red-800 bg-red-50 border-red-300'
                      : hasProvisionalDriver
                      ? 'text-[#111827] bg-[#FEF08A] border-[#EAB308]'
                      : 'text-orange-800 bg-orange-50 border-orange-300';

                  return (
                    <div
                      key={u.uid}
                      className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-2.5 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <ReliabilityNameTag name={u.full_name} ratingAvg={u.rating_avg} />
                            <span
                              className={`text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-lg border ${passengerBadgeStyle}`}
                            >
                              Pasajero: {passengerSplitStatus}
                            </span>
                            <span
                              className={`text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-lg border ${driverBadgeStyle}`}
                            >
                              {driverBadgeLabel}
                            </span>
                            {getEffectiveAuthority(u) === 'USER' && (
                              u.verificado_admin === true ? (
                                <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 inline-flex items-center gap-1">
                                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                                  Admitido
                                </span>
                              ) : (
                                <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-100 text-amber-900 inline-flex items-center gap-1">
                                  <Lock className="w-3.5 h-3.5 shrink-0" />
                                  Pendiente de admisión
                                </span>
                              )
                            )}
                            {u.is_blocked && (
                              <span className="text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-lg border border-red-300 bg-red-50 text-red-800">
                                Comisión Wompi vencida
                              </span>
                            )}
                            {hasPhotoUnderReview ? (
                              <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-orange-300 bg-orange-100 text-orange-950 inline-flex items-center gap-1 shadow-sm">
                                <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                                Foto actualizada - Revisar
                              </span>
                            ) : hasUpdatedForReview ? (
                              <span className="text-xs font-bold px-2.5 py-1 rounded-lg border border-blue-300 bg-blue-100 text-blue-900">
                                Actualizado - Listo para revisión
                              </span>
                            ) : null}
                            {(() => {
                              const targetAuth = getEffectiveAuthority(u);
                              if (targetAuth !== 'USER') {
                                return <AuthorityBadge authority={targetAuth} />;
                              }
                              return (
                                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
                                  {ROLE_LABELS[u.role] || u.role}
                                </span>
                              );
                            })()}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-xs text-slate-600">
                            <div>
                              <span className="font-semibold text-slate-800">Cédula: </span>
                              <span className="font-mono-tabular">{u.document_number || 'Sin registrar'}</span>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-800">Celular: </span>
                              <span className="font-mono-tabular">
                                {u.phone || 'Sin registrar'} {u.phone_verified ? '(OTP OK)' : '(OTP pendiente)'}
                              </span>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-800">Correo: </span>
                              <span>{u.email || 'Sin correo'}</span>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-800">Ciudad: </span>
                              <span>{u.city || 'Sin ciudad'}</span>
                            </div>
                            <div className="sm:col-span-2">
                              <span className="font-semibold text-slate-800">Emergencia: </span>
                              <span>{u.emergency_contact_name || 'Sin contacto'}</span>
                              {u.emergency_contact_phone && (
                                <span className="font-mono-tabular text-slate-700">
                                  {' '}({u.emergency_contact_phone})
                                </span>
                              )}
                            </div>
                          </div>

                          {isDriver && u.plate && (
                            <div className="pt-0.5 flex flex-wrap items-center gap-3 text-xs">
                              <span className="font-mono-tabular font-bold px-2.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] border border-[#111827]">
                                {u.plate}
                              </span>
                              <span className="text-slate-700 font-medium">
                                {u.moto_brand} {u.moto_model} · Color {u.moto_color}
                              </span>
                            </div>
                          )}

                          {/* Documents summary */}
                          <div className="pt-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-semibold text-slate-700 mr-1">
                                Documentos cargados ({deliveredDocs.length}/{expectedOrder.length}):
                              </span>
                              {deliveredDocs.length === 0 ? (
                                <span className="text-slate-500">Ninguno cargado aún</span>
                              ) : (
                                deliveredDocs.map((docType) => (
                                  <span
                                    key={docType}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium"
                                  >
                                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                                    {KYC_DOC_LABELS[docType]}
                                  </span>
                                ))
                              )}
                            </div>

                            {missingDocs.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                {missingDocs.map((docType) => (
                                  <span
                                    key={docType}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-100 border border-orange-300 text-orange-900 text-[11px] font-semibold"
                                  >
                                    <Clock className="w-3 h-3 text-orange-700 shrink-0" />
                                    Falta: {KYC_DOC_LABELS[docType]}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {u.rejection_reason && (
                            <p
                              className={`text-xs rounded-xl px-3 py-2 border ${
                                u.account_status === 'RECHAZADO'
                                  ? 'text-red-700 bg-red-50 border-red-200'
                                  : 'text-orange-900 bg-orange-50 border-orange-200'
                              }`}
                            >
                              Observación actual: {u.rejection_reason}
                            </p>
                          )}
                        </div>

                        {/* Photo viewer & quick selector */}
                        <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 shrink-0">
                          {canEditTargetData(u) ? (
                            <button
                              type="button"
                              onClick={() => void handleOpenEditModal(u)}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#111827] text-xs font-bold text-[#111827] inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4 text-[#111827]" />
                              Editar datos y fotos
                            </button>
                          ) : (
                            <span className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5">
                              <Lock className="w-3.5 h-3.5" />
                              Cuenta protegida
                            </span>
                          )}

                          {(u.is_blocked ||
                            u.bloqueado ||
                            (u.rating_avg !== undefined && u.rating_avg <= 1.4) ||
                            u.account_status === 'RECHAZADO') && (
                            <button
                              type="button"
                              disabled={unlockingUid === u.uid}
                              onClick={() => void handleDesbloquearUsuario(u)}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
                            >
                              🔓 Desbloquear usuario (Restaurar 2.0 ⭐)
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleLoadPhotos(u)}
                            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-[#111827] hover:bg-slate-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Camera className="w-4 h-4 text-[#111827]" />
                            {isExpanded
                              ? 'Ocultar fotos'
                              : `Ver fotos (${deliveredDocs.length}/${expectedOrder.length})`}
                          </button>

                          {canChangeTargetStatus(u) && (
                            <div className="flex flex-col gap-2 lg:items-end w-full sm:w-auto">
                              <div className="space-y-1">
                                <div className="text-[11px] font-bold text-slate-600 lg:text-right">
                                  Estado Pasajero
                                </div>
                                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 gap-1">
                                  <button
                                    type="button"
                                    disabled={processingUid === u.uid}
                                    onClick={() =>
                                      void handleSplitUserStatusChange(u, {
                                        passengerStatus: 'ACTIVO',
                                      })
                                    }
                                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                      passengerSplitStatus === 'ACTIVO'
                                        ? 'bg-emerald-600 text-white shadow-sm'
                                        : 'text-slate-700 hover:bg-white'
                                    }`}
                                  >
                                    Activo
                                  </button>
                                  <button
                                    type="button"
                                    disabled={processingUid === u.uid}
                                    onClick={() =>
                                      void handleSplitUserStatusChange(u, {
                                        passengerStatus: 'BLOQUEADO',
                                      })
                                    }
                                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                      passengerSplitStatus === 'BLOQUEADO'
                                        ? 'bg-red-600 text-white shadow-sm'
                                        : 'text-slate-700 hover:bg-white'
                                    }`}
                                  >
                                    Bloqueado
                                  </button>
                                </div>
                              </div>

                              <div className="space-y-1">
                                <div className="text-[11px] font-bold text-slate-600 lg:text-right">
                                  Estado Conductor
                                </div>
                                <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-0.5 gap-1">
                                  <button
                                    type="button"
                                    disabled={processingUid === u.uid}
                                    onClick={() =>
                                      void handleSplitUserStatusChange(u, {
                                        driverStatus: 'APROBADO',
                                      })
                                    }
                                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                      driverSplitStatus === 'APROBADO'
                                        ? 'bg-emerald-600 text-white shadow-sm'
                                        : 'text-slate-700 hover:bg-white'
                                    }`}
                                  >
                                    Aprobado
                                  </button>
                                  <button
                                    type="button"
                                    disabled={processingUid === u.uid}
                                    onClick={() =>
                                      void handleSplitUserStatusChange(u, {
                                        driverStatus: 'PENDIENTE_DOCUMENTOS',
                                        permisoProvisionalHasta: null,
                                      })
                                    }
                                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                      driverSplitStatus === 'PENDIENTE_DOCUMENTOS'
                                        ? 'bg-orange-600 text-white shadow-sm'
                                        : 'text-slate-700 hover:bg-white'
                                    }`}
                                  >
                                    Pendiente papeles
                                  </button>
                                  <button
                                    type="button"
                                    disabled={processingUid === u.uid}
                                    onClick={() =>
                                      void handleSplitUserStatusChange(u, {
                                        driverStatus: 'BLOQUEADO_CONDUCTOR',
                                      })
                                    }
                                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                      driverSplitStatus === 'BLOQUEADO_CONDUCTOR'
                                        ? 'bg-red-600 text-white shadow-sm'
                                        : 'text-slate-700 hover:bg-white'
                                    }`}
                                  >
                                    Bloqueado
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Expanded KYC photos */}
                      {isExpanded && (
                        <div className="pt-4 border-t border-slate-200 space-y-4">
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold text-[#111827]">
                              Documentos y fotografías en Supabase
                            </h4>
                            <span className="text-xs text-slate-500">
                              Toca cualquier imagen entregada para ampliarla
                            </span>
                          </div>
                          {loadingPhotosUid === u.uid ? (
                            <div className="py-6 text-center text-xs text-slate-500">
                              Cargando fotografías privadas desde bucket kyc-documentos...
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                              {loadedKeys.map((docType) => {
                                const src = photosMap[docType]!;
                                const label = KYC_DOC_LABELS[docType] || docType;
                                const matchedStoragePath =
                                  extraStorageFiles.find((sf) => sf.docType === docType)?.path || null;
                                const cardKey = `users:${u.uid}:${docType}`;
                                const isConfirming = confirmDeletePhoto?.key === cardKey;
                                const isDeleting = deletingPhotoKey === cardKey;
                                const isApproving = approvingPhotoKey === cardKey;
                                const isUnderReview = Boolean(u.pending_review_docs?.includes(docType));
                                return (
                                  <div
                                    key={docType}
                                    className={`rounded-xl border overflow-hidden flex flex-col ${
                                      isUnderReview
                                        ? 'border-orange-300 bg-orange-50/40 shadow-sm ring-1 ring-orange-200'
                                        : 'border-emerald-200 bg-[#F8F9FB]'
                                    }`}
                                  >
                                    <div
                                      className={`px-3 py-2 border-b text-[11px] font-semibold truncate flex items-center justify-between gap-1.5 ${
                                        isUnderReview
                                          ? 'border-orange-300 bg-orange-100 text-orange-950'
                                          : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                      }`}
                                    >
                                      <div className="flex items-center gap-1.5 truncate">
                                        {isUnderReview ? (
                                          <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                                        ) : (
                                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        )}
                                        <span className="truncate">{label}</span>
                                      </div>
                                      {isUnderReview && (
                                        <span className="text-[10px] uppercase font-bold text-orange-900 bg-orange-200/80 px-1.5 py-0.5 rounded border border-orange-300 shrink-0">
                                          Revisar
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLightbox({
                                          uid: u.uid,
                                          docType,
                                          storagePath: matchedStoragePath,
                                          label,
                                          src,
                                          reasonSource: 'users',
                                          userName: u.full_name,
                                          canManage: canEditTargetData(u),
                                        })
                                      }
                                      className="relative group h-44 bg-black cursor-pointer overflow-hidden"
                                    >
                                      <img
                                        src={src}
                                        alt={label}
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                      <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                                        <Eye className="w-3 h-3" />
                                        Ampliar
                                      </span>
                                    </button>
                                    <div className="p-2 border-t border-slate-200 bg-white">
                                      {!canEditTargetData(u) ? (
                                        <div className="py-1.5 text-center text-[11px] font-semibold text-slate-500">
                                          Solo lectura (cuenta protegida)
                                        </div>
                                      ) : isConfirming ? (
                                        <div className="space-y-1.5">
                                          <p className="text-[11px] font-semibold text-red-800 leading-tight">
                                            ¿Negar y eliminar foto para re-subida en vivo?
                                          </p>
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={isDeleting}
                                              onClick={() => setConfirmDeletePhoto(null)}
                                              className="flex-1 min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                            >
                                              Cancelar
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isDeleting}
                                              onClick={() =>
                                                void handleDeleteUserPhoto({
                                                  key: cardKey,
                                                  uid: u.uid,
                                                  docType,
                                                  storagePath: matchedStoragePath,
                                                  label,
                                                  reasonSource: 'users',
                                                  userName: u.full_name,
                                                })
                                              }
                                              className="flex-1 min-h-[32px] px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                            >
                                              {isDeleting ? 'Borrando...' : 'Sí, negar foto'}
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="space-y-1.5">
                                          <button
                                            type="button"
                                            disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                            onClick={() =>
                                              void handleApproveUserPhoto({
                                                key: cardKey,
                                                uid: u.uid,
                                                docType,
                                                label,
                                                userName: u.full_name,
                                              })
                                            }
                                            className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-lg text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                              isUnderReview
                                                ? 'bg-emerald-600 hover:bg-emerald-700 shadow-sm'
                                                : 'bg-emerald-600 hover:bg-emerald-700'
                                            }`}
                                          >
                                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                            {isApproving ? 'Aprobando...' : 'Aprobar nueva foto'}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                            onClick={() =>
                                              setConfirmDeletePhoto({
                                                key: cardKey,
                                                uid: u.uid,
                                                docType,
                                                storagePath: matchedStoragePath,
                                                label,
                                                reasonSource: 'users',
                                                userName: u.full_name,
                                              })
                                            }
                                            className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                          >
                                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                                            Negar / Rechazar foto
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}

                              {unmappedStorageFiles.map((sf) => {
                                const cardKey = `users:${u.uid}:${sf.path}`;
                                const isConfirming = confirmDeletePhoto?.key === cardKey;
                                const isDeleting = deletingPhotoKey === cardKey;
                                const isApproving = approvingPhotoKey === cardKey;
                                return (
                                  <div
                                    key={sf.path}
                                    className="rounded-xl border border-emerald-200 bg-[#F8F9FB] overflow-hidden flex flex-col"
                                  >
                                    <div className="px-3 py-2 border-b border-emerald-200 bg-emerald-50/70 text-[11px] font-semibold text-emerald-900 truncate flex items-center gap-1.5">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                      <span className="truncate">{sf.label}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLightbox({
                                          uid: u.uid,
                                          docType: sf.docType,
                                          storagePath: sf.path,
                                          label: sf.label,
                                          src: sf.signedUrl,
                                          reasonSource: 'users',
                                          userName: u.full_name,
                                          canManage: canEditTargetData(u),
                                        })
                                      }
                                      className="relative group h-44 bg-black cursor-pointer overflow-hidden"
                                    >
                                      <img
                                        src={sf.signedUrl}
                                        alt={sf.label}
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                      <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                                        <Eye className="w-3 h-3" />
                                        Ampliar
                                      </span>
                                    </button>
                                    <div className="p-2 border-t border-slate-200 bg-white">
                                      {!canEditTargetData(u) ? (
                                        <div className="py-1.5 text-center text-[11px] font-semibold text-slate-500">
                                          Solo lectura (cuenta protegida)
                                        </div>
                                      ) : isConfirming ? (
                                        <div className="space-y-1.5">
                                          <p className="text-[11px] font-semibold text-red-800 leading-tight">
                                            ¿Negar y eliminar foto para re-subida en vivo?
                                          </p>
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={isDeleting}
                                              onClick={() => setConfirmDeletePhoto(null)}
                                              className="flex-1 min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                            >
                                              Cancelar
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isDeleting}
                                              onClick={() =>
                                                void handleDeleteUserPhoto({
                                                  key: cardKey,
                                                  uid: u.uid,
                                                  docType: sf.docType,
                                                  storagePath: sf.path,
                                                  label: sf.label,
                                                  reasonSource: 'users',
                                                  userName: u.full_name,
                                                })
                                              }
                                              className="flex-1 min-h-[32px] px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                            >
                                              {isDeleting ? 'Borrando...' : 'Sí, negar foto'}
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="space-y-1.5">
                                          {sf.docType && (
                                            <button
                                              type="button"
                                              disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                              onClick={() =>
                                                void handleApproveUserPhoto({
                                                  key: cardKey,
                                                  uid: u.uid,
                                                  docType: sf.docType,
                                                  storagePath: sf.path,
                                                  label: sf.label,
                                                  userName: u.full_name,
                                                })
                                              }
                                              className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                            >
                                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                              {isApproving ? 'Aprobando...' : 'Aprobar nueva foto'}
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                                            onClick={() =>
                                              setConfirmDeletePhoto({
                                                key: cardKey,
                                                uid: u.uid,
                                                docType: sf.docType,
                                                storagePath: sf.path,
                                                label: sf.label,
                                                reasonSource: 'users',
                                                userName: u.full_name,
                                              })
                                            }
                                            className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                          >
                                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                                            Negar / Rechazar foto
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}

                              {missingDocs.map((docType) => (
                                <div
                                  key={docType}
                                  className="rounded-xl border border-dashed border-orange-300 bg-orange-50/70 overflow-hidden flex flex-col justify-center items-center text-center p-4 min-h-[208px] space-y-2"
                                >
                                  <Clock className="w-6 h-6 text-orange-600" />
                                  <div className="text-xs font-bold text-orange-900">
                                    Falta: {KYC_DOC_LABELS[docType]}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Independent Pasajero / Conductor action controls */}
                      {canChangeTargetStatus(u) ? (
                      <div className="pt-3 border-t border-slate-200 space-y-3">
                        <div className="space-y-2">
                          <input
                            type="text"
                            maxLength={BLUEPRINT_LIMITS.REJECTION_REASON_MAX}
                            value={usersAdminNotes[u.uid] ?? ''}
                            onChange={(e) =>
                              setUsersAdminNotes((prev) => ({ ...prev, [u.uid]: e.target.value }))
                            }
                            placeholder="Escribe un mensaje directo, motivo o nota (ej. SOAT vencido o aviso)"
                            className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              disabled={
                                sendingUserMsgUid === u.uid || !(usersAdminNotes[u.uid] || '').trim()
                              }
                              onClick={() => void handleSendDirectMessageToUser(u, 'users')}
                              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>
                                {sendingUserMsgUid === u.uid
                                  ? 'Enviando...'
                                  : 'Enviar mensaje'}
                              </span>
                            </button>
                            {userMsgSentFeedback[u.uid] && (
                              <span
                                role="status"
                                className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {userMsgSentFeedback[u.uid]}
                              </span>
                            )}
                            {userMsgError[u.uid] && (
                              <span
                                role="alert"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                {userMsgError[u.uid]}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#111827]">
                                Estado Pasajero (Pedir motos)
                              </span>
                              <span
                                className={`text-[11px] font-mono-tabular font-bold px-2 py-0.5 rounded-md border ${passengerBadgeStyle}`}
                              >
                                {passengerSplitStatus}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    passengerStatus: 'ACTIVO',
                                  })
                                }
                                className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  passengerSplitStatus === 'ACTIVO'
                                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-200'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Activo
                              </button>
                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    passengerStatus: 'BLOQUEADO',
                                  })
                                }
                                className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  passengerSplitStatus === 'BLOQUEADO'
                                    ? 'bg-red-600 text-white ring-2 ring-red-200'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-red-50'
                                }`}
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Bloqueado
                              </button>
                            </div>
                          </div>

                          <div className="rounded-xl border border-slate-200 bg-[#FFFBEB]/60 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#111827]">
                                Estado Conductor (Recibir viajes)
                              </span>
                              <span
                                className={`text-[11px] font-mono-tabular font-bold px-2 py-0.5 rounded-md border ${driverBadgeStyle}`}
                              >
                                {driverSplitStatus === 'PENDIENTE_DOCUMENTOS'
                                  ? 'PENDIENTE PAPELES'
                                  : driverSplitStatus}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    driverStatus: 'APROBADO',
                                  })
                                }
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  driverSplitStatus === 'APROBADO'
                                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-200'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Aprobado
                              </button>

                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    driverStatus: 'PENDIENTE_DOCUMENTOS',
                                    permisoProvisionalHasta: null,
                                  })
                                }
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  driverSplitStatus === 'PENDIENTE_DOCUMENTOS' && !hasProvisionalDriver
                                    ? 'bg-orange-600 text-white ring-2 ring-orange-200'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-orange-50'
                                }`}
                              >
                                <Clock className="w-3.5 h-3.5" />
                                Pendiente papeles
                              </button>

                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() => {
                                  setUsersProvisionalPickerUid((prev) => (prev === u.uid ? null : u.uid));
                                  setUsersProvisionalDates((prev) => ({
                                    ...prev,
                                    [u.uid]: prev[u.uid] || getBogotaDateOffset(7),
                                  }));
                                }}
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#111827] text-[#111827] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  hasProvisionalDriver ? 'ring-2 ring-[#111827]/30' : ''
                                }`}
                              >
                                <Calendar className="w-3.5 h-3.5" />
                                Plazo provisional
                              </button>

                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    driverStatus: 'BLOQUEADO_CONDUCTOR',
                                  })
                                }
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                  driverSplitStatus === 'BLOQUEADO_CONDUCTOR'
                                    ? 'bg-red-600 text-white ring-2 ring-red-200'
                                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-red-50'
                                }`}
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Bloqueado
                              </button>
                            </div>
                          </div>
                        </div>

                        {usersProvisionalPickerUid === u.uid && (
                          <div className="rounded-xl bg-[#FFFBEB] border border-[#FACC15] p-3.5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                            <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-1">
                              <div>
                                <label className="block text-[11px] font-bold text-[#111827] mb-1">
                                  Fecha límite del permiso provisional (Conductor)
                                </label>
                                <input
                                  type="date"
                                  min={getBogotaDateOffset(0)}
                                  value={usersProvisionalDates[u.uid] || getBogotaDateOffset(7)}
                                  onChange={(e) =>
                                    setUsersProvisionalDates((prev) => ({
                                      ...prev,
                                      [u.uid]: e.target.value,
                                    }))
                                  }
                                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono-tabular text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                                />
                              </div>
                              <p className="text-[11px] text-slate-700 leading-snug pb-1">
                                El Conductor podrá trabajar hasta las 11:59 PM de esta fecha mientras completa sus papeles (su cuenta de Pasajero sigue independiente).
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setUsersProvisionalPickerUid(null)}
                                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={processingUid === u.uid}
                                onClick={() =>
                                  void handleSplitUserStatusChange(u, {
                                    driverStatus: 'PENDIENTE_DOCUMENTOS',
                                    permisoProvisionalHasta:
                                      usersProvisionalDates[u.uid] || getBogotaDateOffset(7),
                                  })
                                }
                                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Confirmar plazo
                              </button>
                            </div>
                          </div>
                        )}

                        {(canAdmitTargetUser(u) || canDeleteTargetUser(u)) && (
                          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                            {canAdmitTargetUser(u) && (
                              <button
                                type="button"
                                disabled={admittingUid === u.uid || processingUid === u.uid}
                                onClick={() => void handleAdmitirUsuario(u)}
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer ring-2 ring-emerald-200"
                              >
                                <UserCheck className="w-4 h-4" />
                                {admittingUid === u.uid ? 'Admitiendo...' : 'Admitir usuario'}
                              </button>
                            )}
                            {canDeleteTargetUser(u) && (
                              <button
                                type="button"
                                disabled={deletingUserUid === u.uid || processingUid === u.uid}
                                onClick={() => {
                                  setDeleteUserError(null);
                                  setConfirmDeleteUserTarget({
                                    uid: u.uid,
                                    fullName: u.full_name,
                                    email: u.email,
                                    phone: u.phone,
                                  });
                                }}
                                className="min-h-[40px] px-4 py-2 rounded-xl border border-red-700 bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                                {deletingUserUid === u.uid
                                  ? 'Eliminando...'
                                  : 'Eliminar usuario por completo'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      ) : (
                        <div className="pt-3 border-t border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-600">
                          <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                          <span>
                            {getEffectiveAuthority(u) === 'SUPER_ADMIN'
                              ? 'Cuenta Principal Blindada (SUPER_ADMIN): nadie puede bloquearla ni cambiarle el estado.'
                              : 'Cuenta de Administrador Supervisor (ADMIN): solo el Administrador Principal (SUPER_ADMIN) puede gestionarla.'}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {adminTab === 'support' && (
        <div className="space-y-5">
          {/* Support Filter Tabs */}
          <div className="bg-white border border-[#FEF08A] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSupportFilter('open')}
                className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                  supportFilter === 'open'
                    ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                    : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                }`}
              >
                <span>Abiertos ({openTicketCount})</span>
                {openTicketCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular">
                    {openTicketCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSupportFilter('resolved')}
                className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  supportFilter === 'resolved'
                    ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                    : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                }`}
              >
                Resueltos ({resolvedTicketCount})
              </button>

              <button
                type="button"
                onClick={() => setSupportFilter('all')}
                className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  supportFilter === 'all'
                    ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                    : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                }`}
              >
                Todos ({supportTickets.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadSupportTickets()}
              disabled={loadingSupport}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSupport ? 'animate-spin' : ''}`} />
              Actualizar mensajes
            </button>
          </div>

          {loadingSupport ? (
            <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center text-sm text-slate-500 shadow-sm">
              Cargando mensajes de ayuda y soporte desde Supabase...
            </div>
          ) : filteredSupportTickets.length === 0 ? (
            <div className="bg-white border border-[#FEF08A] rounded-2xl p-10 text-center space-y-2 shadow-sm">
              <MessageSquare className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-[#111827]">
                {supportFilter === 'open'
                  ? 'No hay mensajes de ayuda abiertos en este momento.'
                  : 'No hay tickets en esta vista.'}
              </p>
              <p className="text-xs text-slate-500">
                Cuando un pasajero o conductor envíe un reporte desde el botón Ayuda aparecerá aquí.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredSupportTickets.map((ticket) => {
                const isResolved = ticket.estado === 'RESUELTO';
                const isSaving = savingTicketId === ticket.id;
                const replyValue = supportReplies[ticket.id] ?? ticket.respuestaAdmin ?? '';
                const whatsappUrl = buildWhatsAppSupportUrl(
                  ticket.telefono,
                  ticket.nombre,
                  ticket.motivo
                );

                return (
                  <div
                    key={ticket.id}
                    className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-[#111827]">{ticket.nombre}</h3>
                          <span
                            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                              isResolved
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-red-50 border-red-200 text-red-700'
                            }`}
                          >
                            {isResolved ? 'RESUELTO' : 'ABIERTO'}
                          </span>
                          <span className="text-xs font-medium text-slate-600">
                            {ROLE_LABELS[ticket.rol] || ticket.rol}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1 font-mono-tabular">
                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                            {ticket.telefono || 'Sin teléfono'}
                          </span>
                          <span>
                            Motivo: <strong className="text-[#111827]">{ticket.motivo}</strong>
                          </span>
                          <span>
                            {new Date(ticket.createdAt).toLocaleString('es-CO')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#FEFCE8] border border-[#FEF08A] p-4 space-y-1">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Mensaje del usuario
                      </div>
                      <p className="text-sm text-[#111827] whitespace-pre-wrap leading-relaxed">
                        {ticket.mensaje}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-[#111827]">
                        Respuesta del Administrador (visible para el usuario en su sección Ayuda)
                      </label>
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={replyValue}
                        onChange={(e) =>
                          setSupportReplies((prev) => ({
                            ...prev,
                            [ticket.id]: e.target.value,
                          }))
                        }
                        placeholder="Escribe aquí la solución o respuesta oficial para el usuario..."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void handleSupportTicketAction(ticket, { sendReply: true })
                          }
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {isSaving ? 'Guardando...' : 'Enviar respuesta'}
                        </button>

                        {whatsappUrl ? (
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            <MessageCircle className="w-4 h-4" />
                            Contactar por WhatsApp
                          </a>
                        ) : (
                          <span className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-400 text-xs font-medium inline-flex items-center gap-1.5">
                            <MessageCircle className="w-4 h-4" />
                            Sin número para WhatsApp
                          </span>
                        )}
                      </div>

                      {!isResolved ? (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void handleSupportTicketAction(ticket, {
                              nextEstado: 'RESUELTO',
                            })
                          }
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Marcar como Resuelto
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void handleSupportTicketAction(ticket, {
                              nextEstado: 'ABIERTO',
                            })
                          }
                          className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Clock className="w-4 h-4" />
                          Reabrir caso
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {adminTab === 'chat' && (
        <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#111827]" />
                Chat Directo con Pasajeros y Conductores
              </h2>
              <p className="text-xs text-slate-600">
                Directorio completo ordenado alfabéticamente (A-Z). Toca cualquier usuario o fíltralo por estado, letra o búsqueda para iniciar un chat en su pestaña Ayuda.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadChatDirectory()}
              disabled={loadingChatDirectory}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingChatDirectory ? 'animate-spin' : ''}`} />
              Actualizar directorio
            </button>
          </div>

          {!selectedChatUser && (() => {
            const chatPendingCount = chatUsersDirectory.filter(
              (u) => u.account_status === 'PENDIENTE_VERIFICACION'
            ).length;
            const chatProvisionalCount = chatUsersDirectory.filter((u) =>
              hasActiveProvisionalPermission(u.account_status, u.permiso_provisional_hasta)
            ).length;
            const chatApprovedCount = chatUsersDirectory.filter(
              (u) => u.account_status === 'APROBADO'
            ).length;
            const cleanChatQuery = normalizeTextEs(chatSearchQuery);

            const filteredChatUsers = chatUsersDirectory.filter((u) => {
              if (chatFilter === 'pending' && u.account_status !== 'PENDIENTE_VERIFICACION') {
                return false;
              }
              if (
                chatFilter === 'pending_provisional' &&
                !hasActiveProvisionalPermission(u.account_status, u.permiso_provisional_hasta)
              ) {
                return false;
              }
              if (chatFilter === 'approved' && u.account_status !== 'APROBADO') {
                return false;
              }
              if (chatLetter && getInitialLetter(u.full_name) !== chatLetter) {
                return false;
              }
              if (cleanChatQuery) {
                const match =
                  normalizeTextEs(u.full_name).includes(cleanChatQuery) ||
                  normalizeTextEs(u.document_number).includes(cleanChatQuery) ||
                  normalizeTextEs(u.phone).includes(cleanChatQuery) ||
                  normalizeTextEs(u.plate).includes(cleanChatQuery) ||
                  normalizeTextEs(u.email).includes(cleanChatQuery);
                if (!match) return false;
              }
              return true;
            });

            return (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="relative flex-1 w-full">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={chatSearchQuery}
                      onChange={(e) => setChatSearchQuery(e.target.value)}
                      placeholder="Filtrar por nombre, cédula, placa o celular..."
                      className="w-full min-h-[44px] pl-10 pr-10 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {chatSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setChatSearchQuery('')}
                        aria-label="Limpiar filtro"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs font-mono-tabular font-semibold text-slate-500 shrink-0">
                    {filteredChatUsers.length} usuarios
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setChatFilter('all')}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      chatFilter === 'all'
                        ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                        : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                    }`}
                  >
                    Todos ({chatUsersDirectory.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatFilter('pending')}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      chatFilter === 'pending'
                        ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                        : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100'
                    }`}
                  >
                    <span>Pendientes</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold ${
                        chatPendingCount > 0 ? 'bg-red-600 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {chatPendingCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatFilter('pending_provisional')}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      chatFilter === 'pending_provisional'
                        ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                        : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                    }`}
                  >
                    Pendiente (Trabajando) ({chatProvisionalCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatFilter('approved')}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      chatFilter === 'approved'
                        ? 'border-[#111827] bg-[#FACC15] text-[#111827]'
                        : 'border-[#FEF08A] bg-white text-slate-700 hover:bg-[#FFFBEB]'
                    }`}
                  >
                    Aprobados ({chatApprovedCount})
                  </button>
                </div>

                {/* A-Z Alphabet Bar for Chat Directo */}
                <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB]/60 p-2">
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      onClick={() => setChatLetter('')}
                      className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                        chatLetter === ''
                          ? 'bg-[#111827] text-[#FACC15]'
                          : 'bg-white text-slate-700 hover:bg-[#FEF08A]'
                      }`}
                    >
                      Todas
                    </button>
                    {ALPHABET_LETTERS.map((letter) => (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => setChatLetter((prev) => (prev === letter ? '' : letter))}
                        className={`min-w-[30px] min-h-[32px] px-1.5 rounded-lg text-xs font-mono-tabular font-bold shrink-0 cursor-pointer transition-colors ${
                          chatLetter === letter
                            ? 'bg-[#111827] text-[#FACC15]'
                            : 'bg-white text-slate-700 hover:bg-[#FEF08A]'
                        }`}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingChatDirectory ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Cargando usuarios registrados (A-Z)...
                  </div>
                ) : filteredChatUsers.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    No hay usuarios que coincidan con este filtro.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[520px] overflow-y-auto pr-1">
                    {filteredChatUsers.map((u) => {
                      const provActive = hasActiveProvisionalPermission(
                        u.account_status,
                        u.permiso_provisional_hasta
                      );
                      const provLabel = provActive
                        ? `Provisional hasta ${formatProvisionalDateEs(u.permiso_provisional_hasta)}`
                        : u.account_status === 'APROBADO'
                        ? 'Aprobado'
                        : u.account_status === 'RECHAZADO'
                        ? 'Rechazado'
                        : 'Pendiente';

                      return (
                        <div
                          key={u.uid}
                          className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-4 flex items-center justify-between gap-3"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-sm font-bold text-[#111827] truncate">{u.full_name}</div>
                            <div className="text-xs text-slate-600 font-mono-tabular truncate">
                              CC: {u.document_number || 'Sin cédula'} · Tel: {u.phone || 'Sin tel'}
                              {u.plate ? ` · ${u.plate}` : ''}
                            </div>
                            <div className="text-[11px] font-semibold text-slate-600">
                              {ROLE_LABELS[u.role] || u.role} · {provLabel}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedChatUser(u)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold shrink-0 cursor-pointer"
                          >
                            Iniciar chat
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {selectedChatUser && (
            <form onSubmit={handleSendDirectChat} className="rounded-2xl border border-[#FACC15] bg-[#FEFCE8] p-5 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Nuevo mensaje directo para:</span>
                  <div className="text-base font-bold text-[#111827]">
                    {selectedChatUser.full_name} ({ROLE_LABELS[selectedChatUser.role] || selectedChatUser.role})
                  </div>
                  <div className="text-xs text-slate-600 font-mono-tabular">
                    Cédula: {selectedChatUser.document_number || 'N/A'} · Celular: {selectedChatUser.phone || 'N/A'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedChatUser(null)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cambiar usuario
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111827] mb-1">Motivo o Asunto</label>
                <input
                  type="text"
                  maxLength={150}
                  value={chatMotivo}
                  onChange={(e) => setChatMotivo(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111827] mb-1">Mensaje para el usuario</label>
                <textarea
                  rows={4}
                  required
                  maxLength={1500}
                  value={chatMensaje}
                  onChange={(e) => setChatMensaje(e.target.value)}
                  placeholder="Escribe el mensaje oficial del moderador..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedChatUser(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sendingChat}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {sendingChat ? 'Enviando...' : 'Enviar mensaje directo'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {adminTab === 'notifications' && (
        <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-6 shadow-sm">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#111827]" />
              Enviar Notificaciones Push / Campanita
            </h2>
            <p className="text-xs text-slate-600">
              Envía avisos generales o mensajes de seguimiento directo que los usuarios recibirán al instante en su campana de notificaciones.
            </p>
          </div>

          <form onSubmit={handleSendNotification} className="space-y-4">
            {isAdminGeneral ? (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#111827]">Destinatario</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setNotifMode('general')}
                    className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      notifMode === 'general'
                        ? 'bg-[#FACC15] border-[#111827] text-[#111827]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Enviar a TODOS los usuarios (General)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotifMode('specific')}
                    className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      notifMode === 'specific'
                        ? 'bg-[#FACC15] border-[#111827] text-[#111827]'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Enviar a un usuario específico
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[#FFFBEB] border border-[#FACC15] p-3.5 text-xs font-semibold text-[#111827]">
                Como moderador SOPORTE, puedes enviar notificaciones individuales de seguimiento a usuarios específicos. (El envío general a todos los usuarios está reservado para el Administrador General).
              </div>
            )}

            {notifMode === 'specific' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F8F9FB] p-4">
                <label className="block text-xs font-bold text-[#111827]">Buscar usuario destinatario</label>
                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <div className="relative flex-1 w-full">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={notifSearchQuery}
                      onChange={(e) => setNotifSearchQuery(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleSearchNotifUser(); }}
                      placeholder="Buscar por cédula, nombre o celular..."
                      className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSearchNotifUser()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#111827] text-[#FACC15] hover:bg-black text-xs font-bold shrink-0 cursor-pointer w-full sm:w-auto"
                  >
                    Buscar
                  </button>
                </div>

                {selectedNotifUser && (
                  <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs">
                    <div>
                      <strong>Destinatario seleccionado:</strong> {selectedNotifUser.full_name} (CC: {selectedNotifUser.document_number || 'N/A'}, Tel: {selectedNotifUser.phone || 'N/A'})
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedNotifUser(null)}
                      className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                    >
                      Cambiar
                    </button>
                  </div>
                )}

                {notifSearchResults.length > 0 && !selectedNotifUser && (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {notifSearchResults.map((u) => (
                      <div key={u.uid} className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-bold text-[#111827]">{u.full_name}</div>
                          <div className="text-[11px] text-slate-500 font-mono-tabular">
                            CC: {u.document_number || 'N/A'} · Tel: {u.phone || 'N/A'} · Rol: {ROLE_LABELS[u.role] || u.role}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedNotifUser(u)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold shrink-0 cursor-pointer"
                        >
                          Seleccionar
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-[#111827] mb-1">Título de la notificación</label>
              <input
                type="text"
                required
                maxLength={120}
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="Ej. Actualización de documentos aprobados"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#111827] mb-1">Mensaje</label>
              <textarea
                rows={4}
                required
                maxLength={1500}
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Escribe el contenido detallado de la notificación..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={sendingNotif || (notifMode === 'specific' && !selectedNotifUser)}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
              >
                <Send className="w-4 h-4" />
                {sendingNotif ? 'Enviando...' : 'Enviar Notificación'}
              </button>
            </div>
          </form>
        </div>
      )}

      {isAdminGeneral && adminTab === 'metas' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#FACC15]" />
                Sistema de Metas y Retos Relámpago (100 Viajes)
              </h2>
              <p className="text-xs text-slate-600">
                Crea retos generales o individuales para motivar a los conductores. El primero en completar la meta de 100 viajes dentro del plazo gana el reto automáticamente.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <label className="block text-xs font-bold text-slate-700">
                Plazo en días para los Retos Generales:
              </label>
              <input
                type="number"
                min="1"
                max="90"
                value={plazoDiasInput}
                onChange={(e) => setPlazoDiasInput(e.target.value)}
                className="w-full sm:w-48 px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#111827]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
              <button
                type="button"
                disabled={creatingReto}
                onClick={() => void handleCreateGeneralReto('5_comision_3_dias', '5% de comisión por 3 días')}
                className="p-4 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEF08A]/30 text-left space-y-1.5 cursor-pointer disabled:opacity-50"
              >
                <div className="text-xs font-bold text-[#111827]">Reto 1: 5% Comisión</div>
                <div className="text-[11px] text-slate-600">5% de comisión por 3 días al primero que haga 100 viajes en {plazoDiasInput || 7} días.</div>
              </button>

              <button
                type="button"
                disabled={creatingReto}
                onClick={() => void handleCreateGeneralReto('0_comision_3_dias', '0% de comisión por 3 días')}
                className="p-4 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEF08A]/30 text-left space-y-1.5 cursor-pointer disabled:opacity-50"
              >
                <div className="text-xs font-bold text-[#111827]">Reto 2: 0% Comisión</div>
                <div className="text-[11px] text-slate-600">0% de comisión por 3 días al primero que haga 100 viajes en {plazoDiasInput || 7} días.</div>
              </button>

              <button
                type="button"
                disabled={creatingReto}
                onClick={() => void handleCreateGeneralReto('50_soat', '50% del SOAT')}
                className="p-4 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEF08A]/30 text-left space-y-1.5 cursor-pointer disabled:opacity-50"
              >
                <div className="text-xs font-bold text-[#111827]">Reto 3: 50% SOAT</div>
                <div className="text-[11px] text-slate-600">50% del SOAT al primero que haga 100 viajes en {plazoDiasInput || 7} días.</div>
              </button>

              <button
                type="button"
                disabled={creatingReto}
                onClick={() => void handleCreateGeneralReto('100_soat', '100% del SOAT')}
                className="p-4 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEF08A]/30 text-left space-y-1.5 cursor-pointer disabled:opacity-50"
              >
                <div className="text-xs font-bold text-[#111827]">Reto 4: 100% SOAT</div>
                <div className="text-[11px] text-slate-600">100% del SOAT al primero que haga 100 viajes en {plazoDiasInput || 7} días.</div>
              </button>

              <button
                type="button"
                disabled={creatingReto}
                onClick={() => void handleCreateGeneralReto('bono_100k', 'Bono en efectivo de $100.000 COP')}
                className="p-4 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEF08A]/30 text-left space-y-1.5 cursor-pointer disabled:opacity-50 sm:col-span-2 lg:col-span-1"
              >
                <div className="text-xs font-bold text-[#111827]">Reto 5: Bono $100.000 COP</div>
                <div className="text-[11px] text-slate-600">Bono en efectivo de $100.000 COP al primero que haga 100 viajes en {plazoDiasInput || 7} días.</div>
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#111827]" />
                Meta Individual para Conductor Específico
              </h2>
              <p className="text-xs text-slate-600">
                Asigna una meta personalizada a un conductor (100 viajes, 5% comisión por 2 días).
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={driverSearchQueryForMeta}
                  onChange={(e) => setDriverSearchQueryForMeta(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleSearchDriverForMeta(); }}
                  placeholder="Buscar conductor por nombre, cédula o placa..."
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSearchDriverForMeta()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#111827] text-[#FACC15] hover:bg-black text-xs font-bold shrink-0 cursor-pointer w-full sm:w-auto"
              >
                Buscar
              </button>
            </div>

            {driverSearchResultsForMeta.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="text-xs font-bold text-slate-700">Conductores encontrados:</div>
                <div className="space-y-2.5">
                  {driverSearchResultsForMeta.map((u) => {
                    const isSelected = selectedDriverForMeta?.uid === u.uid;
                    return (
                      <div
                        key={u.uid}
                        onClick={() => setSelectedDriverForMeta(u)}
                        className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-colors ${
                          isSelected ? 'border-[#111827] bg-[#FFFBEB] ring-2 ring-[#FACC15]' : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="text-sm font-bold text-[#111827]">{u.full_name}</div>
                          <div className="text-xs text-slate-600 font-mono-tabular">
                            CC: {u.document_number || 'N/A'} · Tel: {u.phone || 'N/A'} · Placa: {u.plate || 'N/A'}
                          </div>
                        </div>
                        <span className={`text-xs font-bold px-3 py-1.5 rounded-xl ${isSelected ? 'bg-[#111827] text-[#FACC15]' : 'bg-slate-100 text-slate-700'}`}>
                          {isSelected ? 'Seleccionado' : 'Seleccionar'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {selectedDriverForMeta && (
              <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-4 space-y-3">
                <div className="text-xs font-bold text-[#111827]">
                  Conductor seleccionado: <span className="text-[#EAB308]">{selectedDriverForMeta.full_name}</span> (Placa: {selectedDriverForMeta.plate || 'N/A'})
                </div>
                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <div className="w-full sm:w-48">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Plazo en días:</label>
                    <input
                      type="number"
                      min="1"
                      max="90"
                      value={plazoDiasInput}
                      onChange={(e) => setPlazoDiasInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={creatingReto}
                    onClick={() => void handleCreateIndividualReto(selectedDriverForMeta.uid)}
                    className="w-full sm:w-auto mt-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold cursor-pointer disabled:opacity-50 shadow-sm"
                  >
                    {creatingReto ? 'Activando...' : 'Activar meta individual: 5% comisión por 2 días (100 viajes)'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <Award className="w-5 h-5 text-[#FACC15]" />
              Historial de Retos y Estado de Ganadores
            </h2>

            {loadingAdminRetos ? (
              <div className="py-8 text-center text-xs text-slate-500">Cargando retos...</div>
            ) : adminRetos.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 bg-[#FFFBEB] rounded-xl border border-[#FEF08A]">
                No hay retos creados todavía. Usa los botones superiores para activar un reto relámpago.
              </div>
            ) : (
              <div className="space-y-3">
                {adminRetos.map((reto: any) => {
                  const isWon = reto.estado === 'GANADA';
                  const isPendingPrize = (reto.premio_tipo.includes('soat') || reto.premio_tipo.includes('bono')) && isWon;
                  return (
                    <div key={reto.id} className="rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`px-2.5 py-1 rounded-md text-[10px] font-bold ${
                            reto.tipo === 'general' ? 'bg-[#111827] text-[#FACC15]' : 'bg-purple-600 text-white'
                          }`}>
                            {reto.tipo === 'general' ? 'GENERAL' : 'INDIVIDUAL'}
                          </span>
                          <span className="text-sm font-bold text-[#111827]">{reto.premio_descripcion}</span>
                        </div>
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          isWon ? 'bg-emerald-100 text-emerald-800' : reto.estado === 'ACTIVA' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700'
                        }`}>
                          {reto.estado}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                        <span>Meta: {reto.meta_viajes} viajes</span>
                        <span>Plazo: {reto.plazo_dias} días</span>
                        <span>Creado: {new Date(reto.created_at).toLocaleDateString()}</span>
                      </div>
                      {isWon && (
                        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 font-medium space-y-1">
                          <div>🏆 <strong>Ganador:</strong> {reto.ganador_nombre || reto.ganador_uid}</div>
                          {isPendingPrize && (
                            <div className="text-amber-700 font-bold">
                              ⚠️ Premio pendiente por entregar al ganador: {reto.premio_descripcion} (Gestionar entrega externa de SOAT o Bono).
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {isAdminGeneral && adminTab === 'team' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                <Users className="w-5 h-5 text-[#111827]" />
                Equipo y Roles de Administración
              </h2>
              <p className="text-xs text-slate-600">
                Jerarquía de 3 niveles: <strong className="text-[#111827]">Administrador Principal (SUPER_ADMIN)</strong> con control total inamovible y exclusivo para nombrar o retirar administradores; <strong className="text-[#111827]">Administrador Supervisor (ADMIN)</strong> con permisos operativos y gestión de moderadores; y <strong className="text-[#111827]">Moderador (SOPORTE)</strong> para KYC, tickets y chat directo.
              </p>
            </div>

            {loadingModerators ? (
              <div className="py-8 text-center text-xs text-slate-500">Cargando equipo administrativo...</div>
            ) : moderators.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 bg-[#FFFBEB] rounded-xl border border-[#FEF08A]">
                No hay miembros adicionales en el equipo administrativo actualmente. Usa el buscador de abajo para asignar roles.
              </div>
            ) : (
              <div className="space-y-3">
                {moderators.map((mod) => {
                  const memberAuth = getEffectiveAuthority(mod);
                  return (
                    <div key={mod.uid} className="rounded-xl border border-slate-200 bg-[#F8F9FB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-sm font-bold text-[#111827] flex flex-wrap items-center gap-2">
                          <ReliabilityNameTag name={mod.full_name} ratingAvg={mod.rating_avg} compact />
                          {memberAuth !== 'USER' && <AuthorityBadge authority={memberAuth} />}
                        </div>
                        <div className="text-xs text-slate-600 font-mono-tabular">
                          CC: {mod.document_number || 'N/A'} · Tel: {mod.phone || 'N/A'} · Email: {mod.email || 'N/A'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {memberAuth === 'SUPER_ADMIN' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-[#FACC15] border border-[#FACC15] text-xs font-bold">
                            <Lock className="w-3.5 h-3.5" />
                            Cuenta Principal Blindada
                          </span>
                        ) : memberAuth === 'ADMIN' ? (
                          isSuperAdmin ? (
                            <button
                              type="button"
                              disabled={revokingUid === mod.uid}
                              onClick={() => void handleRevoke(mod.uid, mod.full_name)}
                              className="min-h-[38px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <UserX className="w-4 h-4" />
                              {revokingUid === mod.uid ? 'Revocando...' : 'Eliminar / Revocar acceso'}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-xs font-semibold">
                              <Lock className="w-3.5 h-3.5" />
                              Exclusivo SUPER_ADMIN
                            </span>
                          )
                        ) : (
                          <>
                            {isSuperAdmin && (
                              <button
                                type="button"
                                disabled={promotingUid === mod.uid}
                                onClick={() => void handlePromote(mod.uid, mod.full_name, 'ADMIN')}
                                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <ShieldCheck className="w-4 h-4" />
                                {promotingUid === mod.uid ? 'Ascendiendo...' : 'Ascender a Administrador (ADMIN)'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={revokingUid === mod.uid}
                              onClick={() => void handleRevoke(mod.uid, mod.full_name)}
                              className="min-h-[38px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <UserX className="w-4 h-4" />
                              {revokingUid === mod.uid
                                ? 'Revocando...'
                                : isSuperAdmin
                                ? 'Eliminar / Revocar acceso'
                                : 'Eliminar Moderador'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Blocked Users & Low-Rating Suspension Management inside Equipo y Roles */}
          {(() => {
            const seenUids = new Set<string>();
            const combinedUsers = [...directUsers, ...applications].filter((item) => {
              if (!item.uid || seenUids.has(item.uid)) return false;
              seenUids.add(item.uid);
              return true;
            });
            const blockedUsers = combinedUsers.filter(
              (u) =>
                Boolean(u.bloqueado || u.is_blocked) ||
                (typeof u.rating_avg === 'number' && u.rating_avg <= 1.4) ||
                u.account_status === 'RECHAZADO' ||
                u.estado_pasajero === 'BLOQUEADO' ||
                u.estado_conductor === 'BLOQUEADO_CONDUCTOR'
            );
            return (
              <div className="bg-white border-2 border-red-200 rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-red-900 flex items-center gap-2">
                      <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
                      Usuarios bloqueados y Semáforo de Confiabilidad ({blockedUsers.length})
                    </h2>
                    <p className="text-xs text-slate-600">
                      Cuentas suspendidas por baja calificación (≤ 1.4 ⭐) o bloqueo administrativo. Al pulsar <strong>Desbloquear usuario</strong> se levanta el bloqueo y su calificación promedio se reinicia exactamente a <strong>2.0 ⭐ (Semáforo Rojo)</strong>; si vuelve a caer a 1 ⭐ en futuros viajes, se bloqueará automáticamente.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingDirectUsers}
                    onClick={() => void loadDirectUsers()}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-[#111827] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingDirectUsers ? 'animate-spin' : ''}`} />
                    Actualizar lista
                  </button>
                </div>

                {loadingDirectUsers && blockedUsers.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500">
                    Consultando usuarios bloqueados en Supabase...
                  </div>
                ) : blockedUsers.length === 0 ? (
                  <div className="py-6 px-4 text-center text-xs font-medium text-emerald-800 bg-emerald-50 rounded-xl border border-emerald-200">
                    No hay usuarios bloqueados por calificación o suspensión en este momento.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {blockedUsers.map((bu) => (
                      <div
                        key={`blocked-${bu.uid}`}
                        className="rounded-xl border border-red-200 bg-red-50/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <ReliabilityNameTag name={bu.full_name} ratingAvg={bu.rating_avg} compact />
                            <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-bold">
                              {ROLE_LABELS[bu.role] || bu.role}
                            </span>
                          </div>
                          <div className="text-xs text-slate-700 font-mono-tabular">
                            CC: {bu.document_number || 'N/A'} · Tel: {bu.phone || 'N/A'}
                            {bu.plate ? ` · Placa: ${bu.plate}` : ''}
                          </div>
                          {bu.rejection_reason && (
                            <p className="text-xs text-red-800 font-medium">
                              Motivo: {bu.rejection_reason}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={unlockingUid === bu.uid}
                          onClick={() => void handleDesbloquearUsuario(bu)}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-sm disabled:opacity-50"
                        >
                          <UserCheck className="w-4 h-4" />
                          {unlockingUid === bu.uid ? 'Desbloqueando...' : 'Desbloquear usuario'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#111827] flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-[#111827]" />
                {isSuperAdmin
                  ? 'Ascender usuario a Administrador (ADMIN) o Moderador (SOPORTE)'
                  : 'Ascender usuario a Moderador de Plataforma (SOPORTE)'}
              </h2>
              <p className="text-xs text-slate-600">
                {isSuperAdmin
                  ? 'Busca a la persona registrada por cédula, correo o celular para asignarle el rol de Administrador Supervisor o Moderador.'
                  : 'Busca a la persona registrada por cédula, correo o celular para convertirla en moderador de soporte. (Crear o retirar Administradores es exclusivo del Administrador Principal).'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={modSearchQuery}
                  onChange={(e) => setModSearchQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleSearchModeratorCandidate(); }}
                  placeholder="Buscar usuario por cédula, correo o celular..."
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSearchModeratorCandidate()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#111827] text-[#FACC15] hover:bg-black text-xs font-bold shrink-0 cursor-pointer w-full sm:w-auto"
              >
                Buscar
              </button>
            </div>

            {modSearchResults.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="text-xs font-bold text-slate-700">Candidatos encontrados:</div>
                <div className="space-y-2.5">
                  {modSearchResults.map((u) => {
                    const targetAuth = getEffectiveAuthority(u);
                    return (
                      <div key={u.uid} className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="text-sm font-bold text-[#111827] flex flex-wrap items-center gap-2">
                            <ReliabilityNameTag name={u.full_name} ratingAvg={u.rating_avg} compact />
                            {targetAuth !== 'USER' && <AuthorityBadge authority={targetAuth} />}
                          </div>
                          <div className="text-xs text-slate-600 font-mono-tabular">
                            CC: {u.document_number || 'N/A'} · Tel: {u.phone || 'N/A'} · Rol actual: {ROLE_LABELS[targetAuth !== 'USER' ? targetAuth : u.role] || u.role}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {targetAuth === 'SUPER_ADMIN' ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-[#FACC15] border border-[#FACC15] text-xs font-bold">
                              <Lock className="w-3.5 h-3.5" />
                              Cuenta Principal Blindada
                            </span>
                          ) : targetAuth === 'ADMIN' ? (
                            isSuperAdmin ? (
                              <button
                                type="button"
                                disabled={revokingUid === u.uid}
                                onClick={() => void handleRevoke(u.uid, u.full_name)}
                                className="min-h-[38px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <UserX className="w-4 h-4" />
                                {revokingUid === u.uid ? 'Revocando...' : 'Eliminar / Revocar acceso'}
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-xs font-semibold">
                                <Lock className="w-3.5 h-3.5" />
                                Solo lectura (Exclusivo SUPER_ADMIN)
                              </span>
                            )
                          ) : targetAuth === 'SOPORTE' ? (
                            <>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  disabled={promotingUid === u.uid}
                                  onClick={() => void handlePromote(u.uid, u.full_name, 'ADMIN')}
                                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldCheck className="w-4 h-4" />
                                  {promotingUid === u.uid ? 'Ascendiendo...' : 'Ascender a Administrador (ADMIN)'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={revokingUid === u.uid}
                                onClick={() => void handleRevoke(u.uid, u.full_name)}
                                className="min-h-[38px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <UserX className="w-4 h-4" />
                                {revokingUid === u.uid
                                  ? 'Revocando...'
                                  : isSuperAdmin
                                  ? 'Eliminar / Revocar acceso'
                                  : 'Eliminar Moderador'}
                              </button>
                            </>
                          ) : (
                            <>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  disabled={promotingUid === u.uid}
                                  onClick={() => void handlePromote(u.uid, u.full_name, 'ADMIN')}
                                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldCheck className="w-4 h-4" />
                                  {promotingUid === u.uid ? 'Ascendiendo...' : 'Ascender a Administrador (ADMIN)'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={promotingUid === u.uid}
                                onClick={() => void handlePromote(u.uid, u.full_name, 'SOPORTE')}
                                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <UserCheck className="w-4 h-4" />
                                {promotingUid === u.uid ? 'Ascendiendo...' : 'Ascender a Moderador (SOPORTE)'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {adminTab === 'rides' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#FEF08A] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#111827] flex items-center gap-2">
                  <History className="w-5 h-5 text-[#111827]" />
                  Historial de Viajes y Trazabilidad GPS
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Audita ubicaciones GPS y horas exactas de inicio y fin de cada trayecto registrado en Supabase.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingAdminRides}
                onClick={() => void loadAdminRideHistory()}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEFCE8] text-xs font-bold text-[#111827] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
              >
                <RefreshCw className={`w-4 h-4 ${loadingAdminRides ? 'animate-spin' : ''}`} />
                Actualizar historial
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={adminRidesSearch}
                onChange={(e) => setAdminRidesSearch(e.target.value)}
                placeholder="Buscar por placa, pasajero, conductor o ID de viaje..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
              />
            </div>

            {loadingAdminRides ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Cargando historial de viajes y coordenadas GPS desde Supabase...
              </div>
            ) : (() => {
              const q = normalizeTextEs(adminRidesSearch);
              const filteredRides = adminRides.filter((r) => {
                if (!q) return true;
                return (
                  normalizeTextEs(r.plate).includes(q) ||
                  normalizeTextEs(r.passengerName).includes(q) ||
                  normalizeTextEs(r.driverName).includes(q) ||
                  normalizeTextEs(r.rideId).includes(q)
                );
              });

              if (filteredRides.length === 0) {
                return (
                  <div className="py-10 text-center text-xs text-slate-500 bg-[#FFFBEB] rounded-xl border border-[#FEF08A]">
                    No hay viajes que coincidan con tu búsqueda en el historial.
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  {filteredRides.map((ride) => {
                    const hasStartGps =
                      typeof ride.gpsInicioLat === 'number' && typeof ride.gpsInicioLng === 'number';
                    const hasEndGps =
                      typeof ride.gpsFinLat === 'number' && typeof ride.gpsFinLng === 'number';
                    const startTimeStr = ride.horaInicio
                      ? new Date(ride.horaInicio).toLocaleString('es-CO', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : ride.startedAt?.toDate
                      ? ride.startedAt.toDate().toLocaleString('es-CO', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : 'N/A';
                    const endTimeStr = ride.horaFin
                      ? new Date(ride.horaFin).toLocaleString('es-CO', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : ride.endedAt?.toDate
                      ? ride.endedAt.toDate().toLocaleString('es-CO', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })
                      : ride.status === 'active'
                      ? 'En curso'
                      : 'N/A';

                    const startPointUrl = hasStartGps
                      ? `https://www.google.com/maps/search/?api=1&query=${ride.gpsInicioLat},${ride.gpsInicioLng}`
                      : null;
                    const endPointUrl = hasEndGps
                      ? `https://www.google.com/maps/search/?api=1&query=${ride.gpsFinLat},${ride.gpsFinLng}`
                      : null;
                    const routeMapsUrl =
                      hasStartGps && hasEndGps
                        ? `https://www.google.com/maps/dir/?api=1&origin=${ride.gpsInicioLat},${ride.gpsInicioLng}&destination=${ride.gpsFinLat},${ride.gpsFinLng}&travelmode=driving`
                        : null;

                    return (
                      <div
                        key={ride.rideId}
                        className="rounded-2xl border border-[#FEF08A] bg-[#F8F9FB] p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2.5 py-0.5 rounded-md bg-[#FACC15] border border-[#111827] text-[#111827] font-mono-tabular text-xs font-bold">
                              {ride.plate}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                ride.status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : ride.status === 'active'
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {ride.status === 'completed'
                                ? 'Finalizado'
                                : ride.status === 'active'
                                ? ride.driverAcknowledged
                                  ? 'EN_CURSO'
                                  : 'PENDIENTE_ACEPTACION'
                                : 'Cancelado'}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-slate-500">
                              {ride.rideId}
                            </span>
                          </div>
                          <div className="font-mono-tabular text-sm font-bold text-[#111827]">
                            {formatCop(ride.totalFare)} · {formatDuration(ride.durationSeconds)}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                          <div>
                            <strong className="text-[#111827]">Conductor:</strong> {ride.driverName}
                          </div>
                          <div>
                            <strong className="text-[#111827]">Pasajero:</strong> {ride.passengerName}
                          </div>
                        </div>

                        <div className="rounded-xl bg-white border border-[#FEF08A] p-3 text-xs space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="flex items-start gap-2 min-w-0">
                              <MapPin className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-bold text-[#111827]">
                                  Inicio GPS · {startTimeStr}
                                </div>
                                {hasStartGps ? (
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono-tabular text-[11px] text-slate-700">
                                      {ride.gpsInicioLat!.toFixed(5)}, {ride.gpsInicioLng!.toFixed(5)}
                                    </span>
                                    {startPointUrl && (
                                      <a
                                        href={startPointUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[11px] font-bold text-[#111827] underline inline-flex items-center gap-0.5"
                                      >
                                        Ver en mapa
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">
                                    Sin coordenadas de inicio
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-start gap-2 min-w-0">
                              <Navigation className="w-4 h-4 text-[#111827] shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-bold text-[#111827]">
                                  Fin GPS · {endTimeStr}
                                </div>
                                {hasEndGps ? (
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono-tabular text-[11px] text-slate-700">
                                      {ride.gpsFinLat!.toFixed(5)}, {ride.gpsFinLng!.toFixed(5)}
                                    </span>
                                    {endPointUrl && (
                                      <a
                                        href={endPointUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[11px] font-bold text-[#111827] underline inline-flex items-center gap-0.5"
                                      >
                                        Ver en mapa
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">
                                    Sin coordenadas de fin
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {routeMapsUrl && (
                            <div className="pt-1.5 border-t border-slate-100">
                              <a
                                href={routeMapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#111827] hover:underline"
                              >
                                <MapPin className="w-3.5 h-3.5 text-[#111827]" />
                                Ver recorrido completo en Google Maps
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Fullscreen Photo Inspector Modal */}
      {lightbox && (() => {
        const lbKey = lightbox.uid
          ? `lightbox:${lightbox.uid}:${lightbox.docType || lightbox.storagePath || lightbox.label}`
          : '';
        const isLbConfirming = Boolean(lbKey && confirmDeletePhoto?.key === lbKey);
        const isLbDeleting = Boolean(lbKey && deletingPhotoKey === lbKey);
        const isLbApproving = Boolean(lbKey && approvingPhotoKey === lbKey);
        return (
          <div
            className="fixed inset-0 z-[90] bg-black/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6"
            onClick={() => setLightbox(null)}
          >
            <div
              className="bg-white rounded-2xl max-w-5xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[94vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span className="text-sm sm:text-base font-bold text-[#121619]">
                  {lightbox.label}
                  {lightbox.userName ? ` · ${lightbox.userName}` : ''}
                </span>
                <div className="flex items-center gap-2">
                  {lightbox.uid && (lightbox.docType || lightbox.storagePath) && lightbox.canManage !== false ? (
                    isLbConfirming ? (
                      <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-xl px-2.5 py-1">
                        <span className="text-xs font-semibold text-red-800">
                          ¿Negar y eliminar foto para re-subida en vivo?
                        </span>
                        <button
                          type="button"
                          disabled={isLbDeleting}
                          onClick={() => setConfirmDeletePhoto(null)}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isLbDeleting}
                          onClick={() =>
                            void handleDeleteUserPhoto({
                              key: lbKey,
                              uid: lightbox.uid!,
                              docType: lightbox.docType || null,
                              storagePath: lightbox.storagePath || null,
                              label: lightbox.label,
                              reasonSource: lightbox.reasonSource || 'users',
                              userName: lightbox.userName || 'Usuario',
                            })
                          }
                          className="min-h-[32px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isLbDeleting ? 'Eliminando...' : 'Sí, negar foto'}
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        {lightbox.uid && (lightbox.docType || lightbox.storagePath) && (
                          <button
                            type="button"
                            disabled={isLbApproving || isLbDeleting || deletingPhotoKey !== null}
                            onClick={() =>
                              void handleApproveUserPhoto({
                                key: lbKey,
                                uid: lightbox.uid!,
                                docType: lightbox.docType || null,
                                storagePath: lightbox.storagePath || null,
                                label: lightbox.label,
                                userName: lightbox.userName || 'Usuario',
                              })
                            }
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {isLbApproving ? 'Aprobando...' : 'Aprobar nueva foto'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isLbApproving || isLbDeleting || deletingPhotoKey !== null}
                          onClick={() =>
                            setConfirmDeletePhoto({
                              key: lbKey,
                              uid: lightbox.uid!,
                              docType: lightbox.docType || null,
                              storagePath: lightbox.storagePath || null,
                              label: lightbox.label,
                              reasonSource: lightbox.reasonSource || 'users',
                              userName: lightbox.userName || 'Usuario',
                            })
                          }
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Negar / Rechazar foto
                        </button>
                      </div>
                    )
                  ) : lightbox.uid && lightbox.canManage === false ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-xs font-semibold">
                      <Lock className="w-3.5 h-3.5" />
                      Solo lectura (cuenta protegida)
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setLightbox(null)}
                    className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                    aria-label="Cerrar imagen"
                  >
                    <X className="w-5 h-5 text-slate-600" />
                  </button>
                </div>
              </div>
              <div className="bg-black flex-1 flex items-center justify-center overflow-auto p-2">
                <img
                  src={lightbox.src}
                  alt={lightbox.label}
                  className="max-h-[82vh] max-w-full w-auto object-contain"
                />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full Admin / Moderator User & Photos Editor Modal */}
      {editingUser && (() => {
        const cachedPhotos = photoCache[editingUser.uid] || {};
        return (
          <div
            className="fixed inset-0 z-[95] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
            onClick={() => {
              if (!savingUserEdit) setEditingUser(null);
            }}
          >
            <form
              onSubmit={(e) => void handleSaveUserEdit(e)}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-4xl w-full border border-[#FEF08A] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] my-auto"
            >
              {/* Dark Header */}
              <div className="px-5 py-4 sm:px-6 bg-[#111827] text-white flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="p-2 rounded-xl bg-[#FACC15] text-[#111827] shrink-0">
                    <Pencil className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-base sm:text-lg font-bold truncate">
                      Editar datos y fotos · {editingUser.full_name}
                    </h3>
                    <p className="text-xs text-slate-300 truncate">
                      UID: {editingUser.uid} · {ROLE_LABELS[editingUser.role] || editingUser.role}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingUserEdit}
                  onClick={() => setEditingUser(null)}
                  className="w-10 h-10 rounded-xl hover:bg-white/10 flex items-center justify-center text-white shrink-0 cursor-pointer disabled:opacity-50"
                  aria-label="Cerrar editor"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-6 bg-[#FEFCE8]/40">
                {editModalError && (
                  <div
                    role="alert"
                    className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-700 font-semibold flex items-center gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{editModalError}</span>
                  </div>
                )}

                {/* User Personal Info */}
                <div className="bg-white rounded-2xl border border-[#FEF08A] p-4 sm:p-5 space-y-4">
                  <h4 className="text-sm font-bold text-[#111827]">
                    Información personal del usuario
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Nombre completo *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={editForm.fullName}
                        onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Teléfono celular
                      </label>
                      <input
                        type="tel"
                        maxLength={15}
                        value={editForm.phone}
                        onChange={(e) =>
                          setEditForm((p) => ({ ...p, phone: e.target.value.replace(/\D/g, '') }))
                        }
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Cédula de ciudadanía
                      </label>
                      <input
                        type="text"
                        maxLength={24}
                        value={editForm.documentNumber}
                        onChange={(e) =>
                          setEditForm((p) => ({ ...p, documentNumber: e.target.value }))
                        }
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Ciudad
                      </label>
                      <input
                        type="text"
                        maxLength={60}
                        value={editForm.city}
                        onChange={(e) => setEditForm((p) => ({ ...p, city: e.target.value }))}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Contacto de emergencia
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={editForm.emergencyContactName}
                        onChange={(e) =>
                          setEditForm((p) => ({ ...p, emergencyContactName: e.target.value }))
                        }
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Tel. contacto emergencia
                      </label>
                      <input
                        type="tel"
                        maxLength={15}
                        value={editForm.emergencyContactPhone}
                        onChange={(e) =>
                          setEditForm((p) => ({
                            ...p,
                            emergencyContactPhone: e.target.value.replace(/\D/g, ''),
                          }))
                        }
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                  </div>
                </div>

                {/* Vehicle Info */}
                <div className="bg-white rounded-2xl border border-[#FEF08A] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-[#111827]">
                      Datos del vehículo / moto
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Deja la placa vacía si es únicamente pasajero sin moto
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Placa de moto
                      </label>
                      <input
                        type="text"
                        maxLength={8}
                        value={editForm.plate}
                        onChange={(e) =>
                          setEditForm((p) => ({
                            ...p,
                            plate: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                          }))
                        }
                        placeholder="Ej. ABC12D"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular font-bold text-sm uppercase focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Marca de moto
                      </label>
                      <input
                        type="text"
                        maxLength={50}
                        value={editForm.motoBrand}
                        onChange={(e) => setEditForm((p) => ({ ...p, motoBrand: e.target.value }))}
                        placeholder="Ej. Yamaha"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Modelo de moto
                      </label>
                      <input
                        type="text"
                        maxLength={50}
                        value={editForm.motoModel}
                        onChange={(e) => setEditForm((p) => ({ ...p, motoModel: e.target.value }))}
                        placeholder="Ej. NMAX 2024"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Color de moto
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={editForm.motoColor}
                        onChange={(e) => setEditForm((p) => ({ ...p, motoColor: e.target.value }))}
                        placeholder="Ej. Negro"
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                  </div>
                </div>

                {/* Full Photo Manager */}
                <div className="bg-white rounded-2xl border border-[#FEF08A] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-[#111827]">
                      Fotografías y documentos KYC en Supabase Storage
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Sube, reemplaza o elimina cualquiera de los documentos del usuario
                    </span>
                  </div>

                  {loadingEditPhotos ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      Cargando fotografías actuales del usuario...
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                      {ADMIN_EDIT_DOC_ORDER.map((docType) => {
                        const label = KYC_DOC_LABELS[docType];
                        const stagedUpload = editUploadPhotos[docType];
                        const markedForDelete = editDeleteDocs.includes(docType);
                        const existingUrl = cachedPhotos[docType];
                        const previewSrc = markedForDelete
                          ? null
                          : stagedUpload || existingUrl || null;

                        return (
                          <div
                            key={docType}
                            className={`rounded-xl border overflow-hidden flex flex-col ${
                              markedForDelete
                                ? 'border-red-300 bg-red-50/50'
                                : stagedUpload
                                ? 'border-blue-300 bg-blue-50/40'
                                : previewSrc
                                ? 'border-emerald-200 bg-[#F8F9FB]'
                                : 'border-slate-200 bg-slate-50'
                            }`}
                          >
                            <div className="px-3 py-2 border-b border-slate-200 bg-white flex items-center justify-between gap-1.5">
                              <span className="text-[11px] font-bold text-[#111827] truncate">
                                {label}
                              </span>
                              {markedForDelete ? (
                                <span className="text-[10px] font-bold text-red-700 bg-red-100 px-1.5 py-0.5 rounded shrink-0">
                                  Se borrará
                                </span>
                              ) : stagedUpload ? (
                                <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded shrink-0">
                                  Nueva
                                </span>
                              ) : previewSrc ? (
                                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded shrink-0">
                                  Cargada
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-slate-500 shrink-0">
                                  Sin foto
                                </span>
                              )}
                            </div>

                            <div className="h-36 bg-slate-900 flex items-center justify-center overflow-hidden">
                              {previewSrc ? (
                                <img
                                  src={previewSrc}
                                  alt={label}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="text-center px-3 space-y-1">
                                  <Camera className="w-6 h-6 text-slate-400 mx-auto" />
                                  <div className="text-[11px] text-slate-300">
                                    {markedForDelete ? 'Marcada para eliminar' : 'Sin archivo'}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="p-2 bg-white border-t border-slate-200 space-y-1.5">
                              <label className="w-full min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#111827] hover:bg-black text-[#FACC15] text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                                <Upload className="w-3.5 h-3.5 shrink-0" />
                                <span>{previewSrc ? 'Reemplazar foto' : 'Subir foto'}</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0] || null;
                                    void handleEditPhotoSelected(docType, file);
                                    e.currentTarget.value = '';
                                  }}
                                />
                              </label>

                              {markedForDelete ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditDeleteDocs((prev) => prev.filter((d) => d !== docType))
                                  }
                                  className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                >
                                  Deshacer eliminación
                                </button>
                              ) : (previewSrc || stagedUpload) ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (stagedUpload) {
                                      setEditUploadPhotos((prev) => {
                                        const next = { ...prev };
                                        delete next[docType];
                                        return next;
                                      });
                                    }
                                    if (existingUrl) {
                                      setEditDeleteDocs((prev) =>
                                        prev.includes(docType) ? prev : [...prev, docType]
                                      );
                                    }
                                  }}
                                  className="w-full min-h-[32px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3 shrink-0" />
                                  Eliminar foto
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-[#FFFBEB] border border-[#FACC15] px-4 py-3 text-xs text-[#111827] flex items-start gap-2">
                  <Bell className="w-4 h-4 text-[#111827] shrink-0 mt-0.5" />
                  <span>
                    Al guardar los cambios se actualizarán los registros en Supabase y se enviará una notificación automática a la campanita del usuario: <strong>&quot;Tu información o documentos han sido actualizados por administración&quot;</strong>.
                  </span>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="px-5 py-4 sm:px-6 border-t border-[#FEF08A] bg-white flex flex-wrap items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={savingUserEdit}
                  onClick={() => setEditingUser(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingUserEdit}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#111827] text-[#111827] text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingUserEdit ? 'Guardando cambios...' : 'Guardar cambios y notificar'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Delete User Permanently Confirmation Modal */}
      {confirmDeleteUserTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-user-title"
          className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!deletingUserUid) {
              setDeleteUserError(null);
              setConfirmDeleteUserTarget(null);
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full border border-red-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-red-700 text-white flex items-center gap-3">
              <span className="p-2 rounded-xl bg-white/15 shrink-0">
                <Trash2 className="w-5 h-5" />
              </span>
              <h3 id="confirm-delete-user-title" className="font-display text-base font-bold">
                Eliminar usuario por completo
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm font-semibold text-[#111827] leading-relaxed">
                ¿Seguro que deseas eliminar este usuario por completo? Podrá volver a registrarse desde cero
              </p>
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-900 space-y-0.5">
                <div className="font-bold">{confirmDeleteUserTarget.fullName}</div>
                {confirmDeleteUserTarget.phone && (
                  <div className="font-mono-tabular">Celular: {confirmDeleteUserTarget.phone}</div>
                )}
                {confirmDeleteUserTarget.email && (
                  <div className="truncate">Correo: {confirmDeleteUserTarget.email}</div>
                )}
              </div>
              {deleteUserError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-100 border border-red-400 px-3.5 py-3 text-xs text-red-900 font-semibold flex items-start gap-2 break-words"
                >
                  <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  <span>{deleteUserError}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(deletingUserUid)}
                  onClick={() => {
                    setDeleteUserError(null);
                    setConfirmDeleteUserTarget(null);
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={Boolean(deletingUserUid)}
                  onClick={() => void handleConfirmDeleteUser()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  {deletingUserUid === confirmDeleteUserTarget.uid
                    ? 'Eliminando...'
                    : 'Sí, eliminar por completo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
