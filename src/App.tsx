import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, type User as FirebaseUser } from 'firebase/auth';
import { AlertCircle, Bell, CheckCircle2, Clock, LogOut, RefreshCw, Trash2, X } from 'lucide-react';
import {
  auth,
  BROWSER_RESET_FLAG_KEY,
  googleProvider,
  resetBrowserSessionAndStorage,
} from './lib/firebase';
import {
  clearPhoneAuthSession,
  getActiveAuthToken,
  getPhoneAuthSession,
  type PhoneAuthSession,
  subscribePhoneAuthSession,
} from './lib/authSession';
import {
  acknowledgeRide,
  clearActiveRideLocalStorage,
  finishRide,
  getActiveRides,
  getBrowserSupabaseClient,
  getMyPlate,
  getPendingRatingRides,
  getRideById,
  getUserKycDocsFull,
  getUserProfile,
  startRideByPlate,
  submitRideReview,
} from './lib/supabaseService';
import {
  attachOfflineRating,
  buildOptimisticCompletedRide,
  enqueueOfflineFinish,
  flushOfflineRideQueue,
  getOfflineQueueForUser,
  getPendingOfflineRecord,
  hasPendingOfflineFinish,
  isDeviceOffline,
  isNetworkOrOfflineError,
  discardOfflineRecord,
  subscribeOfflineQueue,
  type OfflineRideClosureRecord,
  type RideFinishMeta,
} from './lib/offlineRideQueue';
import {
  fetchUserNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  deleteNotificationApi,
  deleteAllNotificationsApi,
} from './lib/kycClient';
import {
  APP_VERSION,
  getRequiredKycDocsForRole,
  KYC_DOC_LABELS,
  type KycDocType,
  type MotorcyclePlate,
  type MotoyaNotification,
  type OfficialPaymentReceipt,
  resolveDriverStatus,
  resolvePassengerStatus,
  type RideSession,
  type UserProfile,
} from './types/motoya';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useNightMode } from './lib/useNightMode';
import { type AppSection, TopBar } from './components/TopBar';
import { AuthGate, type OnboardingSubmitPayload, RegistrationForm } from './components/AuthOnboarding';
import { PassengerConsole } from './components/PassengerConsole';
import { DriverConsole } from './components/DriverConsole';
import { CompletedReceipt } from './components/LiveTaximeter';
import { HistoryView, TariffsView } from './components/TariffAndHistory';
import { ProfileModal } from './components/ProfileModal';
import { PaymentConfirmationCard, PlatformLockScreen } from './components/NequiLockPanel';
import { AdminPanel } from './components/AdminPanel';
import { HelpCenter } from './components/HelpCenter';
import { SplashScreen } from './components/SplashScreen';

function MoxiApp() {
  const [cleanResetReady, setCleanResetReady] = useState(() => {
    if (typeof window === 'undefined') return true;
    const forceReset =
      window.location.search.includes('reset=1') || window.location.hash === '#reset';
    if (forceReset) return false;
    try {
      return window.localStorage.getItem(BROWSER_RESET_FLAG_KEY) === '1';
    } catch {
      return true;
    }
  });
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [phoneSession, setPhoneSession] = useState<PhoneAuthSession | null>(() =>
    getPhoneAuthSession()
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSupport, setIsSupport] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(
    () =>
      typeof window !== 'undefined' &&
      (window.location.search.includes('admin=1') || window.location.hash === '#admin')
  );
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [driverPlate, setDriverPlate] = useState<MotorcyclePlate | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingOnboarding, setSubmittingOnboarding] = useState(false);
  const isNightMode = useNightMode();

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isNightMode);
    }
  }, [isNightMode]);

  const [activeSection, setActiveSection] = useState<AppSection>('passenger');
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileDocsInitiallyOpen, setProfileDocsInitiallyOpen] = useState(false);
  const [unlockedReceipt, setUnlockedReceipt] = useState<OfficialPaymentReceipt | null>(null);

  const [notifications, setNotifications] = useState<MotoyaNotification[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const notificationsReadEpochRef = useRef(0);

  const [kycDocsCheck, setKycDocsCheck] = useState<{
    uid: string;
    docs: Partial<Record<KycDocType, string>>;
  } | null>(null);

  const activeUserUidForKyc = userProfile?.uid || '';
  const activeUserRoleForKyc = userProfile?.role || '';
  const activeUserUpdatedAtForKyc = userProfile?.updatedAt?.toMillis?.() ?? 0;

  useEffect(() => {
    if (!activeUserUidForKyc) {
      setKycDocsCheck(null);
      return;
    }
    const rawRole = String(activeUserRoleForKyc || '').trim().toUpperCase();
    if (
      rawRole === 'ADMIN' ||
      rawRole === 'SUPER_ADMIN' ||
      rawRole === 'SOPORTE' ||
      rawRole === 'MODERADOR' ||
      rawRole === 'COORDINADOR'
    ) {
      setKycDocsCheck(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await getUserKycDocsFull();
        if (!cancelled) {
          setKycDocsCheck({ uid: activeUserUidForKyc, docs: res.docs || {} });
        }
      } catch {
        // Keep null-safe fallback from userProfile on transient errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeUserUidForKyc, activeUserRoleForKyc, activeUserUpdatedAtForKyc]);

  const missingDocsNotification = useMemo<MotoyaNotification | null>(() => {
    if (!userProfile) return null;
    const rawRole = String(userProfile.role || '').trim().toUpperCase();
    if (
      rawRole === 'ADMIN' ||
      rawRole === 'SUPER_ADMIN' ||
      rawRole === 'SOPORTE' ||
      rawRole === 'MODERADOR' ||
      rawRole === 'COORDINADOR'
    ) {
      return null;
    }

    const normalizedRole = String(userProfile.role || 'passenger').trim().toLowerCase();
    const isDriverRole = normalizedRole === 'driver' || normalizedRole === 'both';
    const requiredDocs = getRequiredKycDocsForRole(userProfile.role);

    let missingForRole: KycDocType[];
    if (kycDocsCheck && kycDocsCheck.uid === userProfile.uid) {
      missingForRole = requiredDocs.filter((d) => !kycDocsCheck.docs[d]);
    } else {
      const hasMissingArr = Array.isArray(userProfile.missingDocs);
      const hasSubmittedArr = Array.isArray(userProfile.submittedDocs);
      const missingSet = new Set<KycDocType>();
      if (hasMissingArr) {
        for (const d of userProfile.missingDocs!) {
          if (requiredDocs.includes(d)) missingSet.add(d);
        }
      }
      if (hasSubmittedArr) {
        for (const d of requiredDocs) {
          if (!userProfile.submittedDocs!.includes(d)) missingSet.add(d);
        }
      }
      if (!hasMissingArr && !hasSubmittedArr) {
        for (const d of requiredDocs) {
          if (d === 'profile_live' && String(userProfile.photoUrl || '').trim().length > 0) {
            continue;
          }
          missingSet.add(d);
        }
      } else if (
        requiredDocs.includes('profile_live') &&
        !String(userProfile.photoUrl || '').trim() &&
        !(hasSubmittedArr && userProfile.submittedDocs!.includes('profile_live'))
      ) {
        missingSet.add('profile_live');
      }
      missingForRole = requiredDocs.filter((d) => missingSet.has(d));
    }

    const passengerStatus = resolvePassengerStatus({
      passengerStatus: userProfile.passengerStatus,
      accountStatus: userProfile.accountStatus,
      role: userProfile.role,
    });
    const driverStatus = resolveDriverStatus({
      driverStatus: userProfile.driverStatus,
      accountStatus: userProfile.accountStatus,
      estadoVerificacion: userProfile.estadoVerificacion,
      role: userProfile.role,
    });

    const isRejected =
      Boolean(userProfile.bloqueado || userProfile.isBlocked) ||
      userProfile.accountStatus === 'RECHAZADO' ||
      passengerStatus === 'BLOQUEADO' ||
      (isDriverRole &&
        (driverStatus === 'BLOQUEADO_CONDUCTOR' ||
          driverPlate?.verificationStatus === 'RECHAZADO'));

    const acctUpper = String(userProfile.accountStatus || '').trim().toUpperCase();
    const estVerUpper = String(userProfile.estadoVerificacion || '').trim().toUpperCase();
    const isApprovedOrVerified =
      !isRejected &&
      (acctUpper === 'APROBADO' ||
        estVerUpper === 'VERIFICADO' ||
        estVerUpper === 'APROBADO');
    const hasProvisionalWorkPermit =
      !isRejected &&
      (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO');

    const pendingReviewForRole = Array.isArray(userProfile.pendingReviewDocs)
      ? userProfile.pendingReviewDocs.filter((d) => requiredDocs.includes(d))
      : [];
    const hasPendingReview =
      !isApprovedOrVerified &&
      !hasProvisionalWorkPermit &&
      (pendingReviewForRole.length > 0 || Boolean(userProfile.actualizadoParaRevision));

    const isFullyApprovedByAdmin =
      (isApprovedOrVerified || missingForRole.length === 0) &&
      !isRejected &&
      !hasPendingReview &&
      (isApprovedOrVerified || userProfile.accountStatus === 'APROBADO') &&
      (!isDriverRole || driverStatus === 'APROBADO');

    if (isFullyApprovedByAdmin) {
      return null;
    }

    const nowIso = new Date().toISOString();

    // State 1: Admin rejected one or more documents
    if (isRejected) {
      const missingDetail =
        missingForRole.length > 0
          ? ` Faltan por subir: ${missingForRole.map((d) => KYC_DOC_LABELS[d]).join(', ')}.`
          : '';
      const reasonDetail = userProfile.rejectionReason
        ? ` Motivo: ${userProfile.rejectionReason}.`
        : '';
      return {
        id: 'system_missing_kyc_docs',
        destinatarioUid: userProfile.uid,
        remitenteUid: 'system',
        remitenteRol: 'SISTEMA',
        titulo: 'Tienes documentos rechazados que debes volver a subir',
        mensaje: `Tienes documentos rechazados que debes volver a subir.${reasonDetail}${missingDetail} Toca aquí para actualizarlos.`,
        leida: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    // State 2: Missing one or more required documents for user's role
    if (missingForRole.length > 0) {
      const missingNames = missingForRole.map((d) => KYC_DOC_LABELS[d]).join(', ');
      return {
        id: 'system_missing_kyc_docs',
        destinatarioUid: userProfile.uid,
        remitenteUid: 'system',
        remitenteRol: 'SISTEMA',
        titulo: `Documentos pendientes por subir (${missingForRole.length})`,
        mensaje: `Te faltan por subir las siguientes fotos obligatorias de tu perfil (${
          isDriverRole ? 'Conductor' : 'Pasajero'
        }): ${missingNames}. Toca aquí para subirlas directamente.`,
        leida: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    // State 3: All required documents uploaded, awaiting admin approval
    return {
      id: 'system_missing_kyc_docs',
      destinatarioUid: userProfile.uid,
      remitenteUid: 'system',
      remitenteRol: 'SISTEMA',
      titulo: 'Pendiente de aprobación',
      mensaje: 'Tus documentos están pendientes de aprobación por el administrador',
      leida: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }, [userProfile, kycDocsCheck, driverPlate?.verificationStatus]);

  const displayedNotifications = useMemo(
    () =>
      missingDocsNotification
        ? [missingDocsNotification, ...notifications]
        : notifications,
    [missingDocsNotification, notifications]
  );

  const displayedUnreadCount =
    unreadNotificationCount + (missingDocsNotification ? 1 : 0);

  const getNotifCacheSet = useCallback((storageKey: string): Set<string> => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
      return new Set();
    }
  }, []);

  const addNotifCacheIds = useCallback(
    (storageKey: string, ids: string[]) => {
      if (ids.length === 0) return;
      try {
        const current = getNotifCacheSet(storageKey);
        for (const id of ids) current.add(String(id));
        window.localStorage.setItem(storageKey, JSON.stringify(Array.from(current).slice(-300)));
      } catch {
        // Ignore storage quota errors
      }
    },
    [getNotifCacheSet]
  );

  const activeAuthUid = firebaseUser?.uid || phoneSession?.uid || '';

  const loadNotifications = useCallback(async () => {
    if (!activeAuthUid) {
      setNotifications([]);
      setUnreadNotificationCount(0);
      return;
    }
    const currentUid = activeAuthUid;
    const epochAtStart = notificationsReadEpochRef.current;
    try {
      const data = await fetchUserNotifications();
      if (epochAtStart !== notificationsReadEpochRef.current) {
        return;
      }
      const localReadIds = getNotifCacheSet(`moxi_notif_read_${currentUid}`);
      const localHiddenIds = getNotifCacheSet(`moxi_notif_hidden_${currentUid}`);
      const visible = data.notifications
        .filter((n) => !localHiddenIds.has(n.id))
        .map((n) => ({
          ...n,
          leida: Boolean(n.leida) || localReadIds.has(n.id),
        }));
      setNotifications(visible);
      setUnreadNotificationCount(visible.filter((n) => !n.leida).length);
    } catch {
      // Silent fail
    }
  }, [activeAuthUid, getNotifCacheSet]);

  const loadNotificationsRef = useRef(loadNotifications);
  loadNotificationsRef.current = loadNotifications;

  const notificationsReadyUid = userProfile?.uid ? activeAuthUid : '';

  useEffect(() => {
    if (!notificationsReadyUid) {
      if (!activeAuthUid) {
        setNotifications([]);
        setUnreadNotificationCount(0);
      }
      return;
    }
    let disposed = false;
    let activeChannel: any = null;
    let activeSb: any = null;

    void loadNotificationsRef.current();

    const interval = window.setInterval(() => {
      void loadNotificationsRef.current();
    }, 15000);
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadNotificationsRef.current();
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    void getBrowserSupabaseClient().then((sb) => {
      if (disposed || !sb) return;
      activeSb = sb;
      const channel = sb
        .channel(`moxi-notificaciones-${notificationsReadyUid}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'notificaciones' },
          (payload) => {
            const rowNew = (payload.new || {}) as { destinatario_uid?: string | null };
            if (!rowNew.destinatario_uid || rowNew.destinatario_uid === notificationsReadyUid) {
              void loadNotificationsRef.current();
            }
          }
        )
        .subscribe();
      activeChannel = channel;
    });

    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      if (activeChannel && activeSb) {
        void activeSb.removeChannel(activeChannel);
      }
    };
  }, [activeAuthUid, notificationsReadyUid]);

  const handleOpenNotificationsModal = useCallback(async () => {
    notificationsReadEpochRef.current += 1;
    setShowNotificationsModal(true);
    setUnreadNotificationCount(0);
    setNotifications((prev) => {
      if (activeAuthUid) {
        addNotifCacheIds(
          `moxi_notif_read_${activeAuthUid}`,
          prev.map((n) => n.id)
        );
      }
      return prev.map((n) => (n.leida ? n : { ...n, leida: true }));
    });

    if (!activeAuthUid) return;
    try {
      await markAllNotificationsAsRead();
      const data = await fetchUserNotifications();
      const localHiddenIds = getNotifCacheSet(`moxi_notif_hidden_${activeAuthUid}`);
      addNotifCacheIds(
        `moxi_notif_read_${activeAuthUid}`,
        data.notifications.map((n) => n.id)
      );
      setNotifications(
        data.notifications
          .filter((n) => !localHiddenIds.has(n.id))
          .map((n) => ({ ...n, leida: true }))
      );
      setUnreadNotificationCount(0);
    } catch {
      // Keep optimistic + localStorage read state on transient network error
    }
  }, [activeAuthUid, addNotifCacheIds, getNotifCacheSet]);

  const handleOpenNotificationItem = async (notif: MotoyaNotification) => {
    if (notif.id === 'system_missing_kyc_docs') {
      setShowNotificationsModal(false);
      setProfileDocsInitiallyOpen(true);
      setShowProfileModal(true);
      return;
    }
    if (!notif.leida) {
      if (activeAuthUid) {
        addNotifCacheIds(`moxi_notif_read_${activeAuthUid}`, [notif.id]);
      }
      setNotifications((prev) =>
        prev.map((item) => (item.id === notif.id ? { ...item, leida: true } : item))
      );
      setUnreadNotificationCount((prev) => Math.max(0, prev - 1));
      try {
        await markNotificationAsRead(notif.id);
      } catch {
        // Ignore
      }
    }
    const lowerText = `${notif.titulo} ${notif.mensaje}`.toLowerCase();
    if (
      lowerText.includes('documento') ||
      lowerText.includes('foto') ||
      lowerText.includes('cédula') ||
      lowerText.includes('cedula') ||
      lowerText.includes('soat') ||
      lowerText.includes('licencia')
    ) {
      setShowNotificationsModal(false);
      setProfileDocsInitiallyOpen(true);
      setShowProfileModal(true);
    }
  };

  const handleDeleteNotification = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeAuthUid) {
      addNotifCacheIds(`moxi_notif_hidden_${activeAuthUid}`, [id]);
    }
    setNotifications((prev) => {
      const remaining = prev.filter((n) => n.id !== id);
      setUnreadNotificationCount(remaining.filter((n) => !n.leida).length);
      return remaining;
    });
    try {
      await deleteNotificationApi(id);
      void loadNotifications();
    } catch {
      // Ignore
    }
  };

  const handleClearAllNotifications = async () => {
    if (activeAuthUid) {
      addNotifCacheIds(
        `moxi_notif_hidden_${activeAuthUid}`,
        notifications.map((n) => n.id)
      );
    }
    setNotifications([]);
    setUnreadNotificationCount(0);
    try {
      await deleteAllNotificationsApi();
      void loadNotifications();
    } catch {
      // Ignore
    }
  };

  // Live active rides synchronized with Supabase
  const [passengerActiveRide, setPassengerActiveRide] = useState<RideSession | null>(null);
  const [driverActiveRide, setDriverActiveRide] = useState<RideSession | null>(null);

  // Recently completed ride receipts (shown when a ride ends by either party)
  const [passengerReceipt, setPassengerReceipt] = useState<RideSession | null>(null);
  const [driverReceipt, setDriverReceipt] = useState<RideSession | null>(null);
  const [passengerReceiptRated, setPassengerReceiptRated] = useState<boolean>(false);
  const [driverReceiptRated, setDriverReceiptRated] = useState<boolean>(false);
  // Global Supabase-authoritative blocking unrated rides (cannot be dismissed until rated in DB)
  const [blockingDriverRatingRide, setBlockingDriverRatingRide] = useState<RideSession | null>(null);
  const [blockingPassengerRatingRide, setBlockingPassengerRatingRide] = useState<RideSession | null>(null);
  const [ratingFeedbackNotice, setRatingFeedbackNotice] = useState<{
    type: 'success' | 'error' | 'warning';
    message: string;
  } | null>(null);
  const [pendingOfflineRecords, setPendingOfflineRecords] = useState<OfflineRideClosureRecord[]>([]);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);

  const lastPassengerRideIdRef = useRef<string | null>(null);
  const lastDriverRideIdRef = useRef<string | null>(null);
  const ratingInFlightKeysRef = useRef<Set<string>>(new Set());
  const dismissedRideIdsRef = useRef<Set<string>>(
    (() => {
      const set = new Set<string>();
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const raw = window.localStorage.getItem('moxi_dismissed_rated_rides_v1');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              for (const k of parsed) {
                if (typeof k === 'string' && k) set.add(k);
              }
            }
          }
        }
      } catch {
        // Ignore storage read error
      }
      return set;
    })()
  );

  const markRideRoleDismissed = useCallback((rideId: string, role: 'passenger' | 'driver') => {
    if (!rideId) return;
    const key = `${role}:${rideId}`;
    dismissedRideIdsRef.current.add(key);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const latest = Array.from(dismissedRideIdsRef.current).slice(-60);
        window.localStorage.setItem('moxi_dismissed_rated_rides_v1', JSON.stringify(latest));
      }
    } catch {
      // Ignore storage write error
    }
  }, []);

  const isTerminalRideStatus = useCallback((status?: string | null, estado?: string | null): boolean => {
    const s = String(status || '').trim().toUpperCase();
    const e = String(estado || '').trim().toUpperCase();
    return (
      s === 'COMPLETED' ||
      s === 'FINALIZADO' ||
      s === 'CANCELLED' ||
      s === 'CANCELADO' ||
      e === 'FINALIZADO' ||
      e === 'COMPLETED' ||
      e === 'CANCELADO' ||
      e === 'CANCELLED'
    );
  }, []);

  const isCancelledRideStatus = useCallback((status?: string | null, estado?: string | null): boolean => {
    const s = String(status || '').trim().toUpperCase();
    const e = String(estado || '').trim().toUpperCase();
    return s === 'CANCELLED' || s === 'CANCELADO' || e === 'CANCELADO' || e === 'CANCELLED';
  }, []);

  const isRideRoleDismissedOrRated = useCallback(
    (ride: RideSession | null | undefined, role: 'passenger' | 'driver'): boolean => {
      if (!ride?.rideId) return true;
      const key = `${role}:${ride.rideId}`;
      if (dismissedRideIdsRef.current.has(key) || ratingInFlightKeysRef.current.has(key)) {
        return true;
      }
      return role === 'passenger'
        ? Boolean(ride.passengerRated || ride.calificadoPorPasajero)
        : Boolean(ride.driverRated || ride.calificadoPorConductor);
    },
    []
  );

  const refreshProfile = useCallback(async (options?: { silent?: boolean }) => {
    const isSilent = Boolean(options?.silent);
    if (!isSilent) {
      setAuthError(null);
      setLoadingProfile(true);
    }
    try {
      const { profile, vehicle, isAdmin: serverIsAdmin, isSupport: serverIsSupport } = await getUserProfile();
      setUserProfile(profile);
      setDriverPlate(vehicle);
      setIsAdmin(Boolean(serverIsAdmin));
      setIsSupport(Boolean(serverIsSupport));
      setAuthError(null);
      const rawRole = String(profile?.role || '').trim().toUpperCase();
      if (
        profile?.uid &&
        rawRole !== 'ADMIN' &&
        rawRole !== 'SUPER_ADMIN' &&
        rawRole !== 'SOPORTE' &&
        rawRole !== 'MODERADOR' &&
        rawRole !== 'COORDINADOR'
      ) {
        void getUserKycDocsFull()
          .then((res) => setKycDocsCheck({ uid: profile.uid, docs: res.docs || {} }))
          .catch(() => undefined);
      }
    } catch (err) {
      if (!isSilent) {
        setIsAdmin(false);
        setIsSupport(false);
        const status = (err as { status?: number })?.status;
        if (status === 401 && !auth.currentUser) {
          clearPhoneAuthSession();
          setPhoneSession(null);
          setAuthError('Tu sesión expiró o es inválida. Inicia sesión nuevamente.');
        } else {
          setAuthError(
            err instanceof Error ? err.message : 'No se pudo cargar tu perfil desde Supabase.'
          );
        }
      }
    } finally {
      if (!isSilent) {
        setLoadingProfile(false);
      }
    }
  }, []);

  const refreshDriverPlate = useCallback(async () => {
    if (!userProfile?.activePlate) {
      setDriverPlate(null);
      return;
    }
    try {
      const p = await getMyPlate();
      setDriverPlate(p);
    } catch {
      // Keep current plate snapshot on transient fetch error
    }
  }, [userProfile?.activePlate]);

  useEffect(() => {
    if (cleanResetReady) return;
    let cancelled = false;
    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) {
        setCleanResetReady(true);
      }
    }, 3500);

    void (async () => {
      try {
        await resetBrowserSessionAndStorage();
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          url.searchParams.delete('reset');
          if (url.hash === '#reset') url.hash = '';
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        }
      } catch {
        // Never block app startup on storage cleanup failure
      } finally {
        window.clearTimeout(safetyTimer);
        if (!cancelled) {
          setUserProfile(null);
          setDriverPlate(null);
          setPassengerActiveRide(null);
          setDriverActiveRide(null);
          setPassengerReceipt(null);
          setDriverReceipt(null);
          setCleanResetReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, [cleanResetReady]);

  useEffect(() => {
    if (!cleanResetReady) return;
    let settled = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setAuthReady(true);
      }
    }, 4000);
    const unsubPhone = subscribePhoneAuthSession(() => {
      setPhoneSession(getPhoneAuthSession());
    });
    const unsubFirebase = onAuthStateChanged(
      auth,
      (user) => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setFirebaseUser(user);
        setAuthReady(true);
      },
      () => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setAuthReady(true);
      }
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      unsubPhone();
      unsubFirebase();
    };
  }, [cleanResetReady]);

  const uid = firebaseUser?.uid || phoneSession?.uid || '';
  const authEmail = firebaseUser?.email || phoneSession?.email || '';
  const authDisplayName =
    firebaseUser?.displayName ||
    phoneSession?.displayName ||
    (phoneSession?.phone ? `+57 ${phoneSession.phone}` : '');
  const isAuthenticated = Boolean(uid);

  const isRegistered = Boolean(userProfile);
  const activePlateCode = userProfile?.activePlate || '';
  const userProfileStatusRef = useRef<{
    accountStatus?: UserProfile['accountStatus'];
    permisoProvisionalHasta?: string | null;
  }>({});
  userProfileStatusRef.current = {
    accountStatus: userProfile?.accountStatus,
    permisoProvisionalHasta: userProfile?.permisoProvisionalHasta,
  };

  const applyActiveRidesSnapshot = useCallback(
    async (ridesSnapshot: Awaited<ReturnType<typeof getActiveRides>>) => {
      const {
        passengerActiveRide: rawPRide,
        driverActiveRide: rawDRide,
        pendingRatingPassengerRide: rawPendingPRide,
        pendingRatingDriverRide: rawPendingDRide,
      } = ridesSnapshot;

      const pRide =
        rawPRide &&
        !isTerminalRideStatus(rawPRide.status) &&
        !dismissedRideIdsRef.current.has(`passenger:${rawPRide.rideId}`) &&
        !ratingInFlightKeysRef.current.has(`passenger:${rawPRide.rideId}`)
          ? rawPRide
          : null;
      const dRide =
        rawDRide &&
        !isTerminalRideStatus(rawDRide.status) &&
        !dismissedRideIdsRef.current.has(`driver:${rawDRide.rideId}`) &&
        !ratingInFlightKeysRef.current.has(`driver:${rawDRide.rideId}`)
          ? rawDRide
          : null;

      const offlinePassengerPending = pRide ? getPendingOfflineRecord(pRide.rideId, 'passenger') : null;
      const offlineDriverPending = dRide ? getPendingOfflineRecord(dRide.rideId, 'driver') : null;
      const offlinePassengerRatingPending = rawPendingPRide
        ? getPendingOfflineRecord(rawPendingPRide.rideId, 'passenger')
        : null;
      const offlineDriverRatingPending = rawPendingDRide
        ? getPendingOfflineRecord(rawPendingDRide.rideId, 'driver')
        : null;

      const pRatedOffline = Boolean(offlinePassengerRatingPending?.rating);
      const dRatedOffline = Boolean(offlineDriverRatingPending?.rating);

      const pendingRatingPassengerRide =
        rawPendingPRide &&
        !pRatedOffline &&
        !isCancelledRideStatus(rawPendingPRide.status) &&
        !isRideRoleDismissedOrRated(rawPendingPRide, 'passenger')
          ? rawPendingPRide
          : null;
      const pendingRatingDriverRide =
        rawPendingDRide &&
        !dRatedOffline &&
        !isCancelledRideStatus(rawPendingDRide.status) &&
        !isRideRoleDismissedOrRated(rawPendingDRide, 'driver')
          ? rawPendingDRide
          : null;

      if (pendingRatingPassengerRide) {
        clearActiveRideLocalStorage();
        setBlockingPassengerRatingRide(pendingRatingPassengerRide);
        setPassengerReceiptRated(false);
        setPassengerReceipt(pendingRatingPassengerRide);
      } else {
        setBlockingPassengerRatingRide((prev) =>
          prev &&
          !isRideRoleDismissedOrRated(prev, 'passenger') &&
          getPendingOfflineRecord(prev.rideId, 'passenger') &&
          !getPendingOfflineRecord(prev.rideId, 'passenger')?.rating
            ? prev
            : null
        );
      }

      if (pendingRatingDriverRide) {
        clearActiveRideLocalStorage();
        lastDriverRideIdRef.current = null;
        setDriverActiveRide(null);
        setBlockingDriverRatingRide(pendingRatingDriverRide);
        setDriverReceiptRated(false);
        setDriverReceipt(pendingRatingDriverRide);
        setShowNotificationsModal(false);
        setShowProfileModal(false);
        setShowAdminPanel(false);
      } else {
        setBlockingDriverRatingRide((prev) =>
          prev &&
          !isRideRoleDismissedOrRated(prev, 'driver') &&
          getPendingOfflineRecord(prev.rideId, 'driver') &&
          !getPendingOfflineRecord(prev.rideId, 'driver')?.rating
            ? prev
            : null
        );
      }

      if (pRide && !offlinePassengerPending) {
        lastPassengerRideIdRef.current = pRide.rideId;
        setPassengerActiveRide(pRide);
        if (!pendingRatingPassengerRide) {
          setPassengerReceipt(null);
        }
      } else if (pRide && offlinePassengerPending) {
        setPassengerActiveRide(null);
        if (!offlinePassengerPending.rating && !dismissedRideIdsRef.current.has(`passenger:${pRide.rideId}`)) {
          const opt = buildOptimisticCompletedRide(offlinePassengerPending);
          setPassengerReceiptRated(false);
          setPassengerReceipt(opt);
          setBlockingPassengerRatingRide(opt);
        }
      } else {
        setPassengerActiveRide(null);
        const prevId = lastPassengerRideIdRef.current;
        let handledPrev = false;
        if (prevId) {
          lastPassengerRideIdRef.current = null;
          const prevOffline = getPendingOfflineRecord(prevId, 'passenger');
          if (prevOffline) {
            if (!prevOffline.rating && !dismissedRideIdsRef.current.has(`passenger:${prevId}`)) {
              const opt = buildOptimisticCompletedRide(prevOffline);
              setPassengerReceiptRated(false);
              setPassengerReceipt(opt);
              setBlockingPassengerRatingRide(opt);
            }
            handledPrev = true;
          } else if (
            !dismissedRideIdsRef.current.has(`passenger:${prevId}`) &&
            !ratingInFlightKeysRef.current.has(`passenger:${prevId}`)
          ) {
            const finished = await getRideById(prevId);
            if (
              finished.ride &&
              isTerminalRideStatus(finished.ride.status) &&
              !isRideRoleDismissedOrRated(finished.ride, 'passenger')
            ) {
              const cancelled = isCancelledRideStatus(finished.ride.status);
              setPassengerReceiptRated(cancelled || finished.passengerRated);
              setPassengerReceipt(cancelled ? null : finished.ride);
              if (!cancelled && !finished.passengerRated) {
                clearActiveRideLocalStorage();
                setBlockingPassengerRatingRide(finished.ride);
              }
              handledPrev = true;
            }
          }
        }
        if (!handledPrev && pendingRatingPassengerRide) {
          setPassengerReceiptRated(false);
          setPassengerReceipt(pendingRatingPassengerRide);
        }
      }

      if (dRide && !offlineDriverPending && !pendingRatingDriverRide) {
        lastDriverRideIdRef.current = dRide.rideId;
        setDriverActiveRide(dRide);
        setDriverReceipt(null);
      } else if (dRide && offlineDriverPending) {
        setDriverActiveRide(null);
        if (!offlineDriverPending.rating && !dismissedRideIdsRef.current.has(`driver:${dRide.rideId}`)) {
          const opt = buildOptimisticCompletedRide(offlineDriverPending);
          setDriverReceiptRated(false);
          setDriverReceipt(opt);
          setBlockingDriverRatingRide(opt);
        }
      } else if (!dRide) {
        setDriverActiveRide(null);
        const prevId = lastDriverRideIdRef.current;
        let handledPrev = false;
        if (prevId) {
          lastDriverRideIdRef.current = null;
          const prevOffline = getPendingOfflineRecord(prevId, 'driver');
          if (prevOffline) {
            if (!prevOffline.rating && !dismissedRideIdsRef.current.has(`driver:${prevId}`)) {
              const opt = buildOptimisticCompletedRide(prevOffline);
              setDriverReceiptRated(false);
              setDriverReceipt(opt);
              setBlockingDriverRatingRide(opt);
            }
            handledPrev = true;
          } else if (
            !dismissedRideIdsRef.current.has(`driver:${prevId}`) &&
            !ratingInFlightKeysRef.current.has(`driver:${prevId}`)
          ) {
            const finished = await getRideById(prevId);
            if (
              finished.ride &&
              isTerminalRideStatus(finished.ride.status) &&
              !isRideRoleDismissedOrRated(finished.ride, 'driver')
            ) {
              const cancelled = isCancelledRideStatus(finished.ride.status);
              setDriverReceiptRated(cancelled || finished.driverRated);
              setDriverReceipt(cancelled ? null : finished.ride);
              if (!cancelled && !finished.driverRated) {
                clearActiveRideLocalStorage();
                setBlockingDriverRatingRide(finished.ride);
                setShowNotificationsModal(false);
                setShowProfileModal(false);
                setShowAdminPanel(false);
              }
              handledPrev = true;
            }
          }
        }
        if (!handledPrev && pendingRatingDriverRide) {
          setDriverReceiptRated(false);
          setDriverReceipt(pendingRatingDriverRide);
        }
      }
    },
    [isTerminalRideStatus, isCancelledRideStatus, isRideRoleDismissedOrRated]
  );

  // Parallel initial session load: fire profile, active rides, and notifications in parallel,
  // but NEVER let secondary queries (active rides, notifications) block login or UI unlock.
  useEffect(() => {
    if (!cleanResetReady || !authReady) return;
    if (!uid) {
      setIsAdmin(false);
      setIsSupport(false);
      setShowAdminPanel(false);
      setUserProfile(null);
      setDriverPlate(null);
      setPassengerActiveRide(null);
      setDriverActiveRide(null);
      setPassengerReceipt(null);
      setDriverReceipt(null);
      setBlockingDriverRatingRide(null);
      setBlockingPassengerRatingRide(null);
      setLoadingProfile(false);
      return;
    }

    let cancelled = false;
    setAuthError(null);
    setLoadingProfile(true);

    const profilePromise = getUserProfile();

    void (async () => {
      try {
        const profileRes = await profilePromise;
        if (cancelled) return;
        setUserProfile(profileRes.profile);
        setDriverPlate(profileRes.vehicle);
        setIsAdmin(Boolean(profileRes.isAdmin));
        setIsSupport(Boolean(profileRes.isSupport));
        setAuthError(null);

        if (profileRes.profile) {
          void getActiveRides()
            .then((ridesRes) => {
              if (!cancelled && ridesRes) {
                return applyActiveRidesSnapshot(ridesRes);
              }
              return undefined;
            })
            .catch(() => {
              // Secondary active-ride hydration failure never blocks login
            });
        }
      } catch (err) {
        if (!cancelled) {
          setIsAdmin(false);
          setIsSupport(false);
          const status = (err as { status?: number })?.status;
          if (status === 401 && !auth.currentUser) {
            clearPhoneAuthSession();
            setPhoneSession(null);
            setAuthError('Tu sesión expiró o es inválida. Inicia sesión nuevamente.');
          } else {
            setAuthError(
              err instanceof Error ? err.message : 'No se pudo cargar tu perfil desde Supabase.'
            );
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingProfile(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cleanResetReady, authReady, uid, applyActiveRidesSnapshot]);

  const syncLiveRidesAndPlate = useCallback(async () => {
    if (!authReady || !uid || !isRegistered) return;
    try {
      const [ridesSnapshot, plateData] = await Promise.all([
        getActiveRides(),
        activePlateCode ? getMyPlate() : Promise.resolve(null),
      ]);

      if (activePlateCode) {
        setDriverPlate(plateData);
        const statusSnap = userProfileStatusRef.current;
        if (
          plateData &&
          (plateData.verificationStatus !== statusSnap.accountStatus ||
            (plateData.permisoProvisionalHasta ?? null) !==
              (statusSnap.permisoProvisionalHasta ?? null))
        ) {
          void refreshProfile({ silent: true });
        }
      } else {
        setDriverPlate(null);
      }

      await applyActiveRidesSnapshot(ridesSnapshot);
    } catch {
      // Ignore transient polling errors
    }
  }, [authReady, uid, isRegistered, activePlateCode, refreshProfile, applyActiveRidesSnapshot]);

  const checkPendingDriverRatingGlobal = useCallback(async () => {
    if (!authReady || !uid || !isRegistered) return;
    try {
      const { pendingDriverRide: rawDriver, pendingPassengerRide: rawPassenger } =
        await getPendingRatingRides();

      const driverOffline = rawDriver
        ? getPendingOfflineRecord(rawDriver.rideId, 'driver')
        : null;
      const passengerOffline = rawPassenger
        ? getPendingOfflineRecord(rawPassenger.rideId, 'passenger')
        : null;

      const pendingDriverRide =
        rawDriver &&
        !driverOffline?.rating &&
        !isCancelledRideStatus(rawDriver.status) &&
        !isRideRoleDismissedOrRated(rawDriver, 'driver')
          ? rawDriver
          : null;

      const pendingPassengerRide =
        rawPassenger &&
        !passengerOffline?.rating &&
        !isCancelledRideStatus(rawPassenger.status) &&
        !isRideRoleDismissedOrRated(rawPassenger, 'passenger')
          ? rawPassenger
          : null;

      if (pendingDriverRide) {
        clearActiveRideLocalStorage();
        lastDriverRideIdRef.current = null;
        setDriverActiveRide(null);
        setBlockingDriverRatingRide(pendingDriverRide);
        setDriverReceiptRated(false);
        setDriverReceipt(pendingDriverRide);
        setShowNotificationsModal(false);
        setShowProfileModal(false);
        setShowAdminPanel(false);
      } else {
        setBlockingDriverRatingRide((prev) =>
          prev &&
          !isRideRoleDismissedOrRated(prev, 'driver') &&
          getPendingOfflineRecord(prev.rideId, 'driver') &&
          !getPendingOfflineRecord(prev.rideId, 'driver')?.rating
            ? prev
            : null
        );
      }

      if (pendingPassengerRide) {
        clearActiveRideLocalStorage();
        lastPassengerRideIdRef.current = null;
        setPassengerActiveRide(null);
        setBlockingPassengerRatingRide(pendingPassengerRide);
        setPassengerReceiptRated(false);
        setPassengerReceipt(pendingPassengerRide);
        setShowNotificationsModal(false);
        setShowProfileModal(false);
        setShowAdminPanel(false);
      } else {
        setBlockingPassengerRatingRide((prev) =>
          prev &&
          !isRideRoleDismissedOrRated(prev, 'passenger') &&
          getPendingOfflineRecord(prev.rideId, 'passenger') &&
          !getPendingOfflineRecord(prev.rideId, 'passenger')?.rating
            ? prev
            : null
        );
      }
    } catch {
      // Silent fail on transient network blip; next tick or Realtime event retries
    }
  }, [authReady, uid, isRegistered, isCancelledRideStatus, isRideRoleDismissedOrRated]);

  const flushOfflineQueueNow = useCallback(
    async (options?: { manual?: boolean }) => {
      if (!authReady || !uid || isDeviceOffline()) return;
      const queuedForUser = getOfflineQueueForUser(uid);
      if (queuedForUser.length === 0) return;

      setSyncingOfflineQueue(true);
      try {
        const result = await flushOfflineRideQueue(uid, {
          sendFinish: async (record) => {
            await finishRide({
              rideId: record.rideId,
              status: 'completed',
              durationSeconds: record.durationSeconds,
              totalFare: record.totalFare,
              endedBy: record.role,
              endLat: record.endLat,
              endLng: record.endLng,
              endedAtIso: record.endedAtIso,
              overtimeStartedAtMs: record.overtimeStartedAtMs,
            });
          },
          sendRating: async (record) => {
            if (!record.rating) return;
            await submitRideReview({
              rideId: record.rideId,
              rating: record.rating.rating,
              tags: record.rating.tags,
              comment: record.rating.comment,
              reviewerRole: record.rating.reviewerRole,
            });
          },
        });

        if (result.syncedFinishes > 0 || result.syncedRatings > 0) {
          setRatingFeedbackNotice({
            type: 'success',
            message:
              result.syncedRatings > 0
                ? '¡Conexión restaurada! Tu cierre de viaje y calificación pendientes se sincronizaron con Supabase.'
                : '¡Conexión restaurada! El cierre pendiente del viaje se sincronizó con Supabase.',
          });
          void refreshProfile({ silent: true });
          void refreshDriverPlate();
          void syncLiveRidesAndPlate();
          void checkPendingDriverRatingGlobal();
        } else if (options?.manual && result.remaining > 0) {
          setRatingFeedbackNotice({
            type: 'warning',
            message: 'Aún hay datos pendientes por sincronizar. Reintentaremos automáticamente al estabilizarse la red.',
          });
        }
      } finally {
        setSyncingOfflineQueue(false);
      }
    },
    [authReady, uid, refreshProfile, refreshDriverPlate, syncLiveRidesAndPlate, checkPendingDriverRatingGlobal]
  );

  // Track offline queue changes and restore any unrated offline receipt on reload
  useEffect(() => {
    if (!uid) {
      setPendingOfflineRecords([]);
      return;
    }
    return subscribeOfflineQueue(() => {
      const userRecords = getOfflineQueueForUser(uid);
      setPendingOfflineRecords(userRecords);
      for (const rec of userRecords) {
        if (!rec.rating) {
          const opt = buildOptimisticCompletedRide(rec);
          if (rec.role === 'driver') {
            setDriverActiveRide((prev) => (prev?.rideId === rec.rideId ? null : prev));
            setDriverReceipt((prev) => prev ?? opt);
            setDriverReceiptRated(false);
            setBlockingDriverRatingRide((prev) => prev ?? opt);
          } else {
            setPassengerActiveRide((prev) => (prev?.rideId === rec.rideId ? null : prev));
            setPassengerReceipt((prev) => prev ?? opt);
            setPassengerReceiptRated(false);
            setBlockingPassengerRatingRide((prev) => prev ?? opt);
          }
        }
      }
    });
  }, [uid]);

  const syncLiveRef = useRef(syncLiveRidesAndPlate);
  syncLiveRef.current = syncLiveRidesAndPlate;
  const checkPendingRatingRef = useRef(checkPendingDriverRatingGlobal);
  checkPendingRatingRef.current = checkPendingDriverRatingGlobal;
  const refreshProfileRef = useRef(refreshProfile);
  refreshProfileRef.current = refreshProfile;
  const flushQueueRef = useRef(flushOfflineQueueNow);
  flushQueueRef.current = flushOfflineQueueNow;

  // Global watcher: Supabase Realtime subscription on public.viajes + fallback polling
  // Depends strictly on primitive session values so channels never tear down/recreate in loops
  useEffect(() => {
    if (!cleanResetReady || !authReady || !uid || !isRegistered) return;
    let disposed = false;
    let activeChannel: any = null;
    let activeSb: any = null;

    const pollTimer = window.setInterval(() => {
      void checkPendingRatingRef.current();
    }, 5000);

    void getBrowserSupabaseClient().then((sb) => {
      if (disposed || !sb) return;
      activeSb = sb;
      const channel = sb
        .channel(`moxi-viajes-driver-lock-${uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'viajes' },
          (payload) => {
            const rowNew = (payload.new || {}) as {
              ride_id?: string;
              status?: string;
              estado?: string;
              driver_uid?: string;
              conductor_uid?: string;
              passenger_uid?: string;
              calificado_por_pasajero?: boolean | null;
              calificado_por_conductor?: boolean | null;
            };
            const rowOld = (payload.old || {}) as {
              ride_id?: string;
              driver_uid?: string;
              conductor_uid?: string;
              passenger_uid?: string;
            };
            const touchesCurrentUser =
              rowNew.driver_uid === uid ||
              rowNew.conductor_uid === uid ||
              rowNew.passenger_uid === uid ||
              rowOld.driver_uid === uid ||
              rowOld.conductor_uid === uid ||
              rowOld.passenger_uid === uid ||
              (!rowNew.driver_uid && !rowNew.conductor_uid && !rowNew.passenger_uid);
            if (!touchesCurrentUser) return;

            const rideId = rowNew.ride_id || rowOld.ride_id || '';
            const terminalStatus = isTerminalRideStatus(rowNew.status, rowNew.estado);
            if (terminalStatus) {
              const isOurCurrentActive =
                Boolean(rideId) &&
                (lastPassengerRideIdRef.current === rideId || lastDriverRideIdRef.current === rideId);
              const cancelledStatus = isCancelledRideStatus(rowNew.status, rowNew.estado);
              const passengerDone =
                rowNew.passenger_uid !== uid ||
                rowNew.calificado_por_pasajero === true ||
                dismissedRideIdsRef.current.has(`passenger:${rideId}`);
              const driverDone =
                (rowNew.driver_uid !== uid && rowNew.conductor_uid !== uid) ||
                rowNew.calificado_por_conductor === true ||
                dismissedRideIdsRef.current.has(`driver:${rideId}`);
              // Ignore any Realtime event for rides already FINALIZADO / CANCELADO when not awaiting rating
              if (!isOurCurrentActive && (cancelledStatus || (passengerDone && driverDone))) {
                return;
              }
            }

            void flushQueueRef.current();
            void checkPendingRatingRef.current();
            void syncLiveRef.current();
          }
        )
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            void flushQueueRef.current();
            void checkPendingRatingRef.current();
            void syncLiveRef.current();
          }
        });
      activeChannel = channel;
    });

    return () => {
      disposed = true;
      window.clearInterval(pollTimer);
      if (activeSb && activeChannel) {
        void activeSb.removeChannel(activeChannel);
      }
    };
  }, [cleanResetReady, authReady, uid, isRegistered]);

  // Refresh profile & rides when switching screens (strictly primitive dependencies)
  const initialSectionMountedRef = useRef(false);
  useEffect(() => {
    if (!authReady || !uid || !isRegistered) {
      initialSectionMountedRef.current = false;
      return;
    }
    if (!initialSectionMountedRef.current) {
      initialSectionMountedRef.current = true;
      return;
    }
    void Promise.all([
      syncLiveRef.current(),
      activeSection === 'driver' ? refreshProfileRef.current({ silent: true }) : Promise.resolve(),
    ]);
  }, [authReady, uid, isRegistered, activeSection]);

  // Real-time SSE listener + polling + visibility/focus sync (strictly primitive dependencies)
  useEffect(() => {
    if (!authReady || !uid || !isRegistered) return;
    let disposed = false;
    let activeAbort: AbortController | null = null;
    let reconnectTimer: number | null = null;

    const timer = window.setInterval(() => {
      void syncLiveRef.current();
    }, 3000);

    const offlineRetryTimer = window.setInterval(() => {
      if (!isDeviceOffline()) {
        void flushQueueRef.current();
      }
    }, 10000);

    const handleImmediateSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void flushQueueRef.current();
      void syncLiveRef.current();
      void checkPendingRatingRef.current();
    };
    const handleOnlineRestore = () => {
      void flushQueueRef.current();
      void syncLiveRef.current();
      void checkPendingRatingRef.current();
    };
    window.addEventListener('focus', handleImmediateSync);
    window.addEventListener('pageshow', handleImmediateSync);
    window.addEventListener('online', handleOnlineRestore);
    document.addEventListener('visibilitychange', handleImmediateSync);
    // Try flushing any pending offline items from previous session right away
    void flushQueueRef.current();

    const connectRideStream = async () => {
      if (disposed) return;
      try {
        const token = await getActiveAuthToken();
        if (!token || disposed) return;
        const controller = new AbortController();
        activeAbort = controller;
        const resp = await fetch('/api/viajes/stream', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!resp.ok || !resp.body) {
          throw new Error('SSE unavailable');
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.includes('event: ride_sync')) {
              void syncLiveRef.current();
              void checkPendingRatingRef.current();
            }
          }
        }
      } catch {
        // Reconnect silently on transient network interruption
      }
      if (!disposed) {
        reconnectTimer = window.setTimeout(() => {
          void connectRideStream();
        }, 4000);
      }
    };

    void connectRideStream();

    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.clearInterval(offlineRetryTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      activeAbort?.abort();
      window.removeEventListener('focus', handleImmediateSync);
      window.removeEventListener('pageshow', handleImmediateSync);
      window.removeEventListener('online', handleOnlineRestore);
      document.removeEventListener('visibilitychange', handleImmediateSync);
    };
  }, [authReady, uid, isRegistered]);

  const handleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        setAuthError('Se cerró la ventana de inicio de sesión antes de completar el ingreso.');
      } else if (msg.includes('popup-blocked')) {
        setAuthError('Tu navegador bloqueó la ventana de Google. Permite ventanas emergentes o ingresa con tu celular.');
      } else if (msg.includes('network-request-failed')) {
        setAuthError('Sin conexión a internet para validar con Google. Verifica tu red e intenta de nuevo.');
      } else if (msg.includes('unauthorized-domain')) {
        setAuthError('Este dominio no está autorizado en Google Sign-In. Ingresa usando tu celular y contraseña.');
      } else {
        setAuthError(
          msg ? `No pudimos iniciar sesión con Google: ${msg}` : 'No pudimos iniciar sesión con Google. Intenta de nuevo.'
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleOnboardingSubmit = async (data: OnboardingSubmitPayload) => {
    if (!firebaseUser) return;
    setAuthError(null);
    setSubmittingOnboarding(true);
    try {
      await refreshProfile();
      if (data.role === 'driver') {
        setActiveSection('driver');
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No pudimos completar el ingreso tras el registro.'
      );
    } finally {
      setSubmittingOnboarding(false);
    }
  };

  const isFinishedStatusValue = (r: RideSession | null) =>
    Boolean(r && (r.status === 'completed' || (r.status as string) === 'FINALIZADO'));

  const activeBlockingDriverRide =
    blockingDriverRatingRide ||
    (isFinishedStatusValue(driverReceipt) && !driverReceiptRated ? driverReceipt : null);
  const activeBlockingPassengerRide =
    blockingPassengerRatingRide ||
    (isFinishedStatusValue(passengerReceipt) && !passengerReceiptRated ? passengerReceipt : null);
  const isDriverBlockingForCurrentView = Boolean(
    activeBlockingDriverRide &&
      (activeBlockingDriverRide.passengerUid !== activeBlockingDriverRide.driverUid ||
        activeSection !== 'passenger')
  );
  const isPassengerBlockingForCurrentView = Boolean(
    activeBlockingPassengerRide &&
      (activeBlockingPassengerRide.passengerUid !== activeBlockingPassengerRide.driverUid ||
        activeSection !== 'driver')
  );
  const hasAnyPendingRating = Boolean(activeBlockingDriverRide || activeBlockingPassengerRide);
  const isRatingModalBlocking = Boolean(
    cleanResetReady &&
      authReady &&
      isAuthenticated &&
      userProfile &&
      (isDriverBlockingForCurrentView || isPassengerBlockingForCurrentView)
  );

  const handleStartRide = async (plateDoc: MotorcyclePlate, pickupNote: string) => {
    if (!userProfile) return;
    if (isRatingModalBlocking || hasAnyPendingRating) {
      throw new Error(
        'Tienes un viaje finalizado pendiente por calificar. Envía tu calificación (como Pasajero y Conductor) antes de pedir otro viaje.'
      );
    }
    setRatingFeedbackNotice(null);
    setPassengerReceipt(null);
    const createdRide = await startRideByPlate({
      plate: plateDoc.plate,
      pickupNote,
    });
    lastPassengerRideIdRef.current = createdRide.rideId;
    setPassengerActiveRide(createdRide);
  };

  const handleFinishRide = async (
    ride: RideSession,
    durationSeconds: number,
    totalFare: number,
    endedBy: 'passenger' | 'driver',
    gpsCoords?: { lat: number; lng: number } | null,
    finishMeta?: RideFinishMeta
  ) => {
    const applyCompletedUi = (updated: RideSession) => {
      clearActiveRideLocalStorage();
      if (endedBy === 'passenger') {
        lastPassengerRideIdRef.current = null;
        setPassengerActiveRide(null);
        setPassengerReceiptRated(false);
        setPassengerReceipt(updated);
        setBlockingPassengerRatingRide(updated);
        if (uid && updated.driverUid === uid) {
          lastDriverRideIdRef.current = null;
          setDriverActiveRide(null);
          setDriverReceiptRated(false);
          setDriverReceipt(updated);
          setBlockingDriverRatingRide(updated);
        }
      } else {
        lastDriverRideIdRef.current = null;
        setDriverActiveRide(null);
        setDriverReceiptRated(false);
        setDriverReceipt(updated);
        setBlockingDriverRatingRide(updated);
        if (uid && updated.passengerUid === uid) {
          lastPassengerRideIdRef.current = null;
          setPassengerActiveRide(null);
          setPassengerReceiptRated(false);
          setPassengerReceipt(updated);
          setBlockingPassengerRatingRide(updated);
        }
      }
    };

    const queueAndAdvanceOffline = (errMessage?: string | null) => {
      const record = enqueueOfflineFinish({
        ride,
        role: endedBy,
        actorUid: uid || (endedBy === 'driver' ? ride.driverUid : ride.passengerUid),
        durationSeconds,
        totalFare,
        endLat: gpsCoords?.lat ?? null,
        endLng: gpsCoords?.lng ?? null,
        endedAtIso: finishMeta?.endedAtIso,
        endedAtMs: finishMeta?.endedAtMs,
        overtimeStartedAtMs: finishMeta?.overtimeStartedAtMs,
        overtimeCharge: finishMeta?.overtimeCharge,
        errorMessage: errMessage,
      });
      const optimisticRide = buildOptimisticCompletedRide(record);
      applyCompletedUi(optimisticRide);
      setRatingFeedbackNotice({
        type: 'warning',
        message:
          'Sin conexión: el cierre del viaje quedó guardado en tu teléfono. Califica ahora y todo se sincronizará automáticamente al volver internet.',
      });
    };

    if (isDeviceOffline()) {
      queueAndAdvanceOffline('Sin conexión a internet.');
      return;
    }

    try {
      const updated = await finishRide({
        rideId: ride.rideId,
        status: 'completed',
        durationSeconds,
        totalFare,
        endedBy,
        endLat: gpsCoords?.lat ?? null,
        endLng: gpsCoords?.lng ?? null,
        endedAtIso: finishMeta?.endedAtIso ?? null,
        overtimeStartedAtMs: finishMeta?.overtimeStartedAtMs ?? null,
        distanceKm: finishMeta?.distanceKm ?? null,
      });
      applyCompletedUi(updated);
      void refreshDriverPlate();
    } catch (err) {
      if (isNetworkOrOfflineError(err)) {
        queueAndAdvanceOffline(err instanceof Error ? err.message : 'Fallo de red');
        return;
      }
      throw err;
    }
  };

  const handleRideUpdatedForRole = useCallback(
    (updatedRide: RideSession, role: 'passenger' | 'driver') => {
      if (!isTerminalRideStatus(updatedRide.status)) {
        if (dismissedRideIdsRef.current.has(`${role}:${updatedRide.rideId}`)) {
          return;
        }
        if (role === 'passenger') {
          setPassengerActiveRide(updatedRide);
        } else {
          setDriverActiveRide(updatedRide);
        }
        return;
      }

      clearActiveRideLocalStorage();
      const isCancelled = isCancelledRideStatus(updatedRide.status);

      if (role === 'passenger' || (uid && updatedRide.passengerUid === uid)) {
        lastPassengerRideIdRef.current = null;
        setPassengerActiveRide(null);
        if (!isCancelled && !isRideRoleDismissedOrRated(updatedRide, 'passenger')) {
          setPassengerReceiptRated(false);
          setPassengerReceipt(updatedRide);
          setBlockingPassengerRatingRide(updatedRide);
        } else {
          setPassengerReceiptRated(true);
          setPassengerReceipt(null);
          setBlockingPassengerRatingRide(null);
        }
      }

      if (role === 'driver' || (uid && updatedRide.driverUid === uid)) {
        lastDriverRideIdRef.current = null;
        setDriverActiveRide(null);
        if (!isCancelled && !isRideRoleDismissedOrRated(updatedRide, 'driver')) {
          setDriverReceiptRated(false);
          setDriverReceipt(updatedRide);
          setBlockingDriverRatingRide(updatedRide);
        } else {
          setDriverReceiptRated(true);
          setDriverReceipt(null);
          setBlockingDriverRatingRide(null);
        }
        void refreshDriverPlate();
      }
    },
    [uid, refreshDriverPlate, isTerminalRideStatus, isCancelledRideStatus, isRideRoleDismissedOrRated]
  );

  const handleCancelRide = async (
    ride: RideSession,
    durationSeconds: number,
    endedBy: 'passenger' | 'driver',
    gpsCoords?: { lat: number; lng: number } | null
  ) => {
    const updated = await finishRide({
      rideId: ride.rideId,
      status: 'cancelled',
      durationSeconds,
      totalFare: 0,
      endedBy,
      endLat: gpsCoords?.lat ?? null,
      endLng: gpsCoords?.lng ?? null,
    });
    if (endedBy === 'passenger') {
      lastPassengerRideIdRef.current = null;
      setPassengerActiveRide(null);
      setPassengerReceiptRated(true);
      setPassengerReceipt(updated);
    } else {
      lastDriverRideIdRef.current = null;
      setDriverActiveRide(null);
      setDriverReceiptRated(true);
      setDriverReceipt(updated);
    }
  };

  const closeCompletedReceipt = useCallback(
    (ride: RideSession | null, role: 'passenger' | 'driver') => {
      if (ride?.rideId) {
        markRideRoleDismissed(ride.rideId, role);
      }

      if (role === 'passenger') {
        lastPassengerRideIdRef.current = null;
        setPassengerActiveRide(null);
        setPassengerReceipt(null);
        setPassengerReceiptRated(true);
        setBlockingPassengerRatingRide(null);
      }
      if (role === 'driver') {
        lastDriverRideIdRef.current = null;
        setDriverActiveRide(null);
        setDriverReceipt(null);
        setDriverReceiptRated(true);
        setBlockingDriverRatingRide(null);
      }
    },
    [markRideRoleDismissed]
  );

  const handleSubmitRating = async (
    ride: RideSession,
    rating: number,
    tags: string[],
    comment: string,
    role: 'passenger' | 'driver'
  ) => {
    const lockKey = `${role}:${ride.rideId}`;
    ratingInFlightKeysRef.current.add(lockKey);
    markRideRoleDismissed(ride.rideId, role);

    const saveRatingOfflineAndNotify = () => {
      attachOfflineRating({
        ride,
        role,
        actorUid: uid || (role === 'driver' ? ride.driverUid : ride.passengerUid),
        rating,
        tags,
        comment,
        finishAlreadySynced: !hasPendingOfflineFinish(ride.rideId),
      });
      setRatingFeedbackNotice({
        type: 'warning',
        message:
          'Sin conexión: tu calificación quedó guardada en cola y se enviará automáticamente a Supabase al recuperar tus datos.',
      });
    };

    try {
      if (isDeviceOffline() || hasPendingOfflineFinish(ride.rideId)) {
        saveRatingOfflineAndNotify();
        return;
      }

      await Promise.race([
        submitRideReview({
          rideId: ride.rideId,
          rating,
          tags,
          comment,
          reviewerRole: role,
        }),
        new Promise<never>((_, reject) => {
          window.setTimeout(
            () => reject(new Error('Tiempo de espera agotado al guardar la calificación.')),
            10_000
          );
        }),
      ]);

      setRatingFeedbackNotice({
        type: 'success',
        message: '¡Calificación guardada en Supabase! Gracias por compartir tu experiencia.',
      });
    } catch (err) {
      if (isNetworkOrOfflineError(err)) {
        saveRatingOfflineAndNotify();
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Error de red o rechazo de Supabase al guardar la calificación.';
        setRatingFeedbackNotice({
          type: 'error',
          message: `No se pudo guardar tu calificación en Supabase: ${msg}`,
        });
      }
    } finally {
      ratingInFlightKeysRef.current.delete(lockKey);
      markRideRoleDismissed(ride.rideId, role);
      clearActiveRideLocalStorage();
      closeCompletedReceipt(ride, role);
      setShowNotificationsModal(false);
      setShowProfileModal(false);
      setShowAdminPanel(false);
      void refreshProfile({ silent: true });
      void refreshDriverPlate();
    }
  };

  const handleTestResetCompleted = useCallback(async () => {
    clearActiveRideLocalStorage();
    lastPassengerRideIdRef.current = null;
    lastDriverRideIdRef.current = null;
    setPassengerActiveRide(null);
    setDriverActiveRide(null);
    setPassengerReceipt(null);
    setDriverReceipt(null);
    setPassengerReceiptRated(false);
    setDriverReceiptRated(false);
    setBlockingDriverRatingRide(null);
    setBlockingPassengerRatingRide(null);
    setUnlockedReceipt(null);
    await refreshProfile();
  }, [refreshProfile]);

  const handleSignOut = async () => {
    clearPhoneAuthSession();
    setPhoneSession(null);
    setShowProfileModal(false);
    setShowAdminPanel(false);
    setIsAdmin(false);
    setIsSupport(false);
    setUserProfile(null);
    setDriverPlate(null);
    setPassengerActiveRide(null);
    setDriverActiveRide(null);
    setPassengerReceipt(null);
    setDriverReceipt(null);
    setBlockingDriverRatingRide(null);
    setBlockingPassengerRatingRide(null);
    await resetBrowserSessionAndStorage();
  };

  const isPlatformBlocked =
    Boolean(driverPlate?.isBlocked) &&
    !passengerActiveRide &&
    !driverActiveRide &&
    !passengerReceipt &&
    !driverReceipt &&
    !blockingDriverRatingRide &&
    !blockingPassengerRatingRide;

  useEffect(() => {
    if (activeSection === 'tariffs' && (!isAuthenticated || !isAdmin)) {
      setActiveSection('passenger');
    }
  }, [activeSection, isAuthenticated, isAdmin]);

  const [checkingAdmission, setCheckingAdmission] = useState(false);
  const [admissionCheckNotice, setAdmissionCheckNotice] = useState<string | null>(null);

  const isAdminOrSupportAccount =
    isAdmin ||
    isSupport ||
    ['ADMIN', 'SUPER_ADMIN', 'SOPORTE', 'MODERADOR', 'COORDINADOR'].includes(
      String(userProfile?.role || '').trim().toUpperCase()
    );

  const isAdmittedByStatus =
    userProfile?.verificadoAdmin === true ||
    ['APROBADO', 'PENDIENTE_CON_PERMISO'].includes(
      String(userProfile?.accountStatus || '').trim().toUpperCase()
    ) ||
    ['VERIFICADO', 'APROBADO', 'PENDIENTE_CON_PERMISO'].includes(
      String(userProfile?.estadoVerificacion || '').trim().toUpperCase()
    );

  const isPendingAdminAdmission =
    cleanResetReady &&
    authReady &&
    !loadingProfile &&
    isAuthenticated &&
    Boolean(userProfile) &&
    !isAdminOrSupportAccount &&
    !isAdmittedByStatus;

  const handleCheckAdmissionStatus = async () => {
    if (checkingAdmission) return;
    setCheckingAdmission(true);
    setAdmissionCheckNotice(null);
    try {
      const { profile, vehicle, isAdmin: serverIsAdmin, isSupport: serverIsSupport } =
        await getUserProfile();
      setUserProfile(profile);
      setDriverPlate(vehicle);
      setIsAdmin(Boolean(serverIsAdmin));
      setIsSupport(Boolean(serverIsSupport));
      const profileAdmittedByStatus =
        profile?.verificadoAdmin === true ||
        ['APROBADO', 'PENDIENTE_CON_PERMISO'].includes(
          String(profile?.accountStatus || '').trim().toUpperCase()
        ) ||
        ['VERIFICADO', 'APROBADO', 'PENDIENTE_CON_PERMISO'].includes(
          String(profile?.estadoVerificacion || '').trim().toUpperCase()
        );
      const stillPending =
        Boolean(profile) &&
        !serverIsAdmin &&
        !serverIsSupport &&
        !['ADMIN', 'SUPER_ADMIN', 'SOPORTE', 'MODERADOR', 'COORDINADOR'].includes(
          String(profile?.role || '').trim().toUpperCase()
        ) &&
        !profileAdmittedByStatus;
      if (stillPending) {
        setAdmissionCheckNotice(
          'Tu cuenta aún está pendiente de admisión. Vuelve a comprobar en unos minutos.'
        );
      }
    } catch (err) {
      setAdmissionCheckNotice(
        err instanceof Error
          ? err.message
          : 'No pudimos comprobar el estado de tu cuenta en este momento.'
      );
    } finally {
      setCheckingAdmission(false);
    }
  };

  if (isPendingAdminAdmission && userProfile) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-4 sm:p-6 transition-colors ${
          isNightMode ? 'bg-slate-950 text-slate-100 dark' : 'bg-[#FEFCE8] text-slate-900'
        }`}
      >
        <div className="w-full max-w-md bg-white border-2 border-[#FEF08A] rounded-3xl p-6 sm:p-8 shadow-xl text-center space-y-5">
          <div className="flex flex-col items-center gap-3">
            <img
              src="/logo-moxi.png"
              alt="Logo oficial Moxi"
              className="w-16 h-16 rounded-2xl bg-white border-2 border-[#FACC15] object-contain p-1 shadow-sm"
            />
            <div className="w-14 h-14 rounded-2xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
              <Clock className="w-7 h-7" />
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#111827]">
              Cuenta pendiente de admisión
            </h1>
            <p className="text-sm text-slate-700 leading-relaxed font-medium">
              Tu cuenta está pendiente de admisión. El administrador está revisando tus fotos y documentos para habilitar tu ingreso
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] px-4 py-3 text-xs text-slate-700 space-y-1">
            <div className="font-bold text-[#111827]">{userProfile.fullName}</div>
            {userProfile.phone && (
              <div className="font-mono-tabular">Celular: {userProfile.phone}</div>
            )}
            {userProfile.email && (
              <div className="truncate">Correo: {userProfile.email}</div>
            )}
          </div>

          {admissionCheckNotice && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              {admissionCheckNotice}
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              disabled={checkingAdmission}
              onClick={() => void handleCheckAdmissionStatus()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer shadow-sm"
            >
              <RefreshCw className={`w-4 h-4 ${checkingAdmission ? 'animate-spin' : ''}`} />
              <span>{checkingAdmission ? 'Comprobando...' : 'Comprobar estado'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar sesión</span>
            </button>
          </div>
          <div className="pt-2 text-[11px] font-mono-tabular font-semibold text-slate-400">
            Moxi · {APP_VERSION}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen flex flex-col pb-20 lg:pb-0 transition-colors ${isNightMode ? 'bg-slate-950 text-slate-100 dark' : 'bg-[#FEFCE8] text-slate-900'}`}>
      <TopBar
        activeSection={activeSection}
        navigationLocked={isRatingModalBlocking}
        isNightMode={isNightMode}
        onSelectSection={(sec) => {
          if (isRatingModalBlocking) return;
          if (sec === 'tariffs' && !(isAdmin && isAuthenticated)) {
            setShowAdminPanel(false);
            setActiveSection('passenger');
            return;
          }
          setShowAdminPanel(false);
          setActiveSection(sec);
        }}
        isSignedIn={isAuthenticated}
        isAdmin={isAdmin && isAuthenticated}
        userName={userProfile?.fullName || authDisplayName || undefined}
        unreadCount={displayedUnreadCount}
        onOpenNotifications={() => {
          if (isRatingModalBlocking) return;
          void handleOpenNotificationsModal();
        }}
        onPrimaryAction={() => {
          if (isRatingModalBlocking) return;
          if (!isAuthenticated) {
            setShowAdminPanel(false);
            setActiveSection('passenger');
          } else if (userProfile) {
            setProfileDocsInitiallyOpen(false);
            setShowProfileModal(true);
          } else if (isAdmin || isSupport) {
            setShowAdminPanel(true);
          } else {
            void handleSignOut();
          }
        }}
        onSecretAdminTrigger={() => {
          if (isRatingModalBlocking) return;
          if (isAdmin || isSupport) {
            setShowAdminPanel((prev) => !prev);
          }
        }}
      />

      {showNotificationsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowNotificationsModal(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-[#FEF08A] flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-[#111827] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-[#FACC15] text-[#111827]">
                  <Bell className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="font-display text-lg font-bold">Mis Notificaciones</h3>
                  <p className="text-xs text-slate-300">Avisos generales y mensajes directos</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNotificationsModal(false)}
                className="w-10 h-10 rounded-xl hover:bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3.5 flex-1 bg-[#FEFCE8]/40">
              {notifications.length > 0 && (
                <div className="flex items-center justify-between pb-2">
                  <span className="text-xs text-slate-500 font-semibold">
                    {displayedNotifications.length} notificaciones
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleClearAllNotifications()}
                    className="px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold hover:bg-red-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Limpiar bandeja / Borrar todas</span>
                  </button>
                </div>
              )}

              {displayedNotifications.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-sm">
                  No tienes notificaciones en este momento.
                </div>
              ) : (
                displayedNotifications.map((n) => {
                  const isSystemMissingDocs = n.id === 'system_missing_kyc_docs';
                  return (
                    <div
                      key={n.id}
                      onClick={() => void handleOpenNotificationItem(n)}
                      className={`rounded-2xl p-4 border transition-all cursor-pointer space-y-1.5 ${
                        isSystemMissingDocs
                          ? 'bg-amber-50 border-amber-400 shadow-md ring-2 ring-amber-400/25'
                          : !n.leida
                          ? 'bg-white border-[#FACC15] shadow-md ring-2 ring-[#FACC15]/20'
                          : 'bg-white/80 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`text-sm font-bold flex items-center gap-2 ${
                            isSystemMissingDocs ? 'text-amber-950' : 'text-[#111827]'
                          }`}
                        >
                          {!n.leida && <span className="w-2.5 h-2.5 rounded-full bg-red-600 shrink-0" />}
                          {n.titulo}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!isSystemMissingDocs && (
                            <>
                              <span className="text-[10px] font-mono-tabular text-slate-500">
                                {new Date(n.createdAt).toLocaleString('es-CO', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => void handleDeleteNotification(n.id, e)}
                                title="Borrar notificación"
                                className="w-7 h-7 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <p
                        className={`text-xs leading-relaxed whitespace-pre-wrap ${
                          isSystemMissingDocs ? 'text-amber-900 font-medium' : 'text-slate-700'
                        }`}
                      >
                        {n.mensaje}
                      </p>
                      <div className="pt-1 flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          {isSystemMissingDocs
                            ? 'Toca aquí para subir tus documentos →'
                            : n.destinatarioUid
                            ? 'Mensaje individual'
                            : 'Anuncio general'}
                        </span>
                        <span className="font-semibold text-slate-600">Remitente: {n.remitenteRol}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <main className="flex-1">
        {pendingOfflineRecords.length > 0 && (
          <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
            <div
              role="status"
              className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-amber-950 shadow-sm"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  {pendingOfflineRecords.length === 1
                    ? '1 cierre de viaje guardado en modo offline — se sincronizará automáticamente al volver internet.'
                    : `${pendingOfflineRecords.length} cierres de viaje guardados en modo offline — se sincronizarán automáticamente al volver internet.`}
                </span>
              </div>
              {!isDeviceOffline() && (
                <button
                  type="button"
                  disabled={syncingOfflineQueue}
                  onClick={() => void flushOfflineQueueNow({ manual: true })}
                  className="px-3 py-1.5 rounded-lg bg-[#111827] text-[#FACC15] text-xs font-bold hover:bg-black disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  {syncingOfflineQueue ? 'Sincronizando...' : 'Sincronizar ahora'}
                </button>
              )}
            </div>
          </div>
        )}
        {ratingFeedbackNotice && (
          <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
            <div
              role={ratingFeedbackNotice.type === 'error' ? 'alert' : 'status'}
              className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm font-semibold shadow-sm ${
                ratingFeedbackNotice.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : ratingFeedbackNotice.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {ratingFeedbackNotice.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                ) : ratingFeedbackNotice.type === 'warning' ? (
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                )}
                <span>{ratingFeedbackNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setRatingFeedbackNotice(null)}
                aria-label="Cerrar aviso"
                className="p-1 rounded-lg hover:bg-black/5 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        {!cleanResetReady || !authReady || loadingProfile ? (
          <div className={`max-w-4xl mx-auto px-4 py-16 text-center text-sm ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
            Cargando Moxi...
          </div>
        ) : !isAuthenticated ? (
          activeSection === 'help' ? (
            <HelpCenter
              isSignedIn={false}
              userProfile={null}
              onRequestSignIn={() => setActiveSection('passenger')}
              isNightMode={isNightMode}
            />
          ) : (
            <AuthGate
              onSignIn={handleSignIn}
              onPhoneAuthSuccess={(session, createdRole) => {
                setPhoneSession(session);
                setAuthError(null);
                if (createdRole === 'driver') {
                  setActiveSection('driver');
                }
              }}
              loading={signingIn}
              errorMsg={authError}
            />
          )
        ) : (isAdmin || isSupport) && showAdminPanel ? (
          <AdminPanel
            adminEmail={authEmail}
            currentUserUid={uid || ''}
            onBackToApp={() => {
              setShowAdminPanel(false);
              void refreshProfile({ silent: true });
            }}
            onTestResetCompleted={handleTestResetCompleted}
            onTariffUpdated={() => refreshProfile({ silent: true })}
          />
        ) : !userProfile ? (
          activeSection === 'help' ? (
            <HelpCenter
              isSignedIn={true}
              userProfile={null}
              fallbackName={authDisplayName || authEmail || 'Usuario Moxi'}
              onBackFromHelp={() => setActiveSection('passenger')}
              isNightMode={isNightMode}
            />
          ) : authError ? (
            <section className="max-w-lg mx-auto px-4 py-12">
              <div className="bg-white border-2 border-red-200 rounded-3xl p-6 shadow-sm space-y-4">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-2xl bg-red-50 text-red-600 shrink-0">
                    <AlertCircle className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-lg font-bold text-[#111827]">
                      No pudimos cargar tu cuenta
                    </h2>
                    <p className="text-sm text-red-700 font-medium">{authError}</p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void refreshProfile()}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] transition-colors cursor-pointer"
                  >
                    Reintentar ingreso
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-100 text-slate-800 font-semibold text-sm hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    Cerrar sesión
                  </button>
                </div>
              </div>
            </section>
          ) : firebaseUser ? (
            <RegistrationForm
              firebaseUser={firebaseUser}
              onSubmit={handleOnboardingSubmit}
              submitting={submittingOnboarding}
              isAdmin={isAdmin || isSupport}
              onOpenAdminShortcut={() => {
                if (isAdmin || isSupport) setShowAdminPanel(true);
              }}
              onSignOut={handleSignOut}
            />
          ) : (
            <AuthGate
              onSignIn={handleSignIn}
              onPhoneAuthSuccess={(session, createdRole) => {
                setPhoneSession(session);
                setAuthError(null);
                if (createdRole === 'driver') {
                  setActiveSection('driver');
                }
              }}
              loading={signingIn}
              errorMsg={authError}
            />
          )
        ) : isPlatformBlocked && driverPlate && (activeSection === 'passenger' || activeSection === 'driver') ? (
          <PlatformLockScreen
            driverUid={userProfile.uid}
            plateDoc={driverPlate}
            onUnlocked={async (receipt) => {
              if (receipt) setUnlockedReceipt(receipt);
              await refreshDriverPlate();
            }}
          />
        ) : unlockedReceipt ? (
          <section className="max-w-xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
            <PaymentConfirmationCard
              receipt={unlockedReceipt}
              onDismiss={() => setUnlockedReceipt(null)}
            />
          </section>
        ) : (
          <>
            {activeSection === 'passenger' && (
              <PassengerConsole
                userProfile={userProfile}
                activeRide={passengerActiveRide}
                recentCompletedRide={activeBlockingPassengerRide || passengerReceipt}
                alreadyRated={activeBlockingPassengerRide ? false : passengerReceiptRated}
                hasBlockingRating={isRatingModalBlocking || hasAnyPendingRating}
                onRefreshProfile={() => refreshProfile({ silent: true })}
                onOpenProfile={() => {
                  if (isRatingModalBlocking) return;
                  setProfileDocsInitiallyOpen(true);
                  setShowProfileModal(true);
                }}
                onStartRide={handleStartRide}
                onMapRideCreated={(createdRide) => {
                  if (isRatingModalBlocking || hasAnyPendingRating) return;
                  setRatingFeedbackNotice(null);
                  setPassengerReceipt(null);
                  lastPassengerRideIdRef.current = createdRide.rideId;
                  setPassengerActiveRide(createdRide);
                }}
                onFinishRide={(ride, dur, fare, gpsCoords, finishMeta) =>
                  handleFinishRide(ride, dur, fare, 'passenger', gpsCoords, finishMeta)
                }
                onCancelRide={(ride, dur, gpsCoords) =>
                  handleCancelRide(ride, dur, 'passenger', gpsCoords)
                }
                onSubmitRating={(ride, rating, tags, comment) =>
                  handleSubmitRating(ride, rating, tags, comment, 'passenger')
                }
                onDismissReceipt={() => closeCompletedReceipt(passengerReceipt, 'passenger')}
                onRideUpdated={(updatedRide) => handleRideUpdatedForRole(updatedRide, 'passenger')}
                isNightMode={isNightMode}
              />
            )}

            {activeSection === 'driver' && (
              <DriverConsole
                userProfile={userProfile}
                driverPlate={driverPlate}
                onProfileUpdated={() => refreshProfile({ silent: true })}
                onPlateUpdated={refreshDriverPlate}
                activeRide={driverActiveRide}
                recentCompletedRide={activeBlockingDriverRide || driverReceipt}
                alreadyRated={activeBlockingDriverRide ? false : driverReceiptRated}
                hasBlockingRating={isRatingModalBlocking || hasAnyPendingRating}
                onAcknowledgeRide={async (rideId, pin, note, gpsCoords) => {
                  if (isRatingModalBlocking || hasAnyPendingRating) {
                    throw new Error(
                      'Califica primero tu viaje finalizado pendiente antes de aceptar otro viaje.'
                    );
                  }
                  const updated = await acknowledgeRide(rideId, pin, note, gpsCoords);
                  setDriverActiveRide(updated);
                }}
                onFinishRide={(ride, dur, fare, gpsCoords, finishMeta) =>
                  handleFinishRide(ride, dur, fare, 'driver', gpsCoords, finishMeta)
                }
                onCancelRide={(ride, dur, gpsCoords) =>
                  handleCancelRide(ride, dur, 'driver', gpsCoords)
                }
                onSubmitRating={(ride, rating, tags, comment) =>
                  handleSubmitRating(ride, rating, tags, comment, 'driver')
                }
                onDismissReceipt={() => closeCompletedReceipt(driverReceipt, 'driver')}
                onRideUpdated={(updatedRide) => handleRideUpdatedForRole(updatedRide, 'driver')}
                onMapRequestReleased={async () => {
                  lastDriverRideIdRef.current = null;
                  setDriverActiveRide(null);
                  setDriverReceipt(null);
                  await refreshDriverPlate();
                }}
                isNightMode={isNightMode}
              />
            )}

            {activeSection === 'tariffs' && isAdmin && isAuthenticated && (
              <TariffsView
                isAdmin={true}
                onTariffUpdated={refreshProfile}
                isNightMode={isNightMode}
              />
            )}

            {activeSection === 'history' && <HistoryView uid={userProfile.uid} isNightMode={isNightMode} />}

            {activeSection === 'help' && (
              <HelpCenter
                isSignedIn={isAuthenticated}
                userProfile={userProfile}
                fallbackName={authDisplayName || authEmail || 'Usuario Moxi'}
                isNightMode={isNightMode}
              />
            )}
          </>
        )}
      </main>

      {cleanResetReady &&
        authReady &&
        isAuthenticated &&
        userProfile &&
        (() => {
          const driverModal =
            isDriverBlockingForCurrentView && activeBlockingDriverRide ? (
              <CompletedReceipt
                key={`${activeBlockingDriverRide.rideId}-driver`}
                portalOnly
                unclosable
                ride={activeBlockingDriverRide}
                alreadyRated={false}
                viewerRole="driver"
                onSubmitRating={(rating, tags, comment) =>
                  handleSubmitRating(activeBlockingDriverRide, rating, tags, comment, 'driver')
                }
                onDismiss={() => closeCompletedReceipt(activeBlockingDriverRide, 'driver')}
              />
            ) : null;

          const passengerModal =
            isPassengerBlockingForCurrentView && activeBlockingPassengerRide && !showAdminPanel ? (
              <CompletedReceipt
                key={`${activeBlockingPassengerRide.rideId}-passenger`}
                portalOnly
                unclosable
                ride={activeBlockingPassengerRide}
                alreadyRated={false}
                viewerRole="passenger"
                onSubmitRating={(rating, tags, comment) =>
                  handleSubmitRating(activeBlockingPassengerRide, rating, tags, comment, 'passenger')
                }
                onDismiss={() => closeCompletedReceipt(activeBlockingPassengerRide, 'passenger')}
              />
            ) : null;

          if (activeSection === 'driver') {
            return driverModal || passengerModal;
          }
          return passengerModal || driverModal;
        })()}

      {showProfileModal && userProfile && (
        <ProfileModal
          userProfile={userProfile}
          isAdmin={isAdmin || isSupport}
          initialExpandDocs={profileDocsInitiallyOpen}
          onOpenAdmin={() => setShowAdminPanel(true)}
          onClose={() => {
            setShowProfileModal(false);
            setProfileDocsInitiallyOpen(false);
          }}
          onSaved={() => refreshProfile()}
          onPhotoReplaced={() => refreshProfile({ silent: true })}
          onClearLocalTestStorage={() => {
            void handleTestResetCompleted();
          }}
          onSignOut={handleSignOut}
        />
      )}

      <footer className="py-3 px-4 text-center text-[11px] font-mono-tabular font-semibold text-slate-400 select-none">
        Moxi · {APP_VERSION}
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SplashScreen />
      <MoxiApp />
    </ErrorBoundary>
  );
}
