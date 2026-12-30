import React, { useCallback, useEffect, useRef, useState } from 'react';
import { compressDataUrlToJpeg } from '../lib/imageCompression';
import {
  Bike,
  Camera,
  Car,
  CarTaxiFront,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Lock,
  MapPin,
  Navigation,
  PlusCircle,
  Power,
  Radio,
  RefreshCw,
  ScanLine,
  Settings2,
  ShieldCheck,
  Star,
  User,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AccountStatus,
  BLUEPRINT_LIMITS,
  canDriverWorkWithSplitStatus,
  DEFAULT_WOMPI_CUTOFF_COP,
  type DemandRadarSummary,
  type DriverAccountStatus,
  DRIVER_KYC_DOC_ORDER,
  driverStatusToLegacyAccountStatus,
  evaluateDocumentExpiration,
  evaluateLicenseExpiration,
  formatCop,
  formatProvisionalDateEs,
  hasActiveProvisionalPermission,
  isDriverApprovedOrVerified,
  isLowRatingBlocked,
  getReliabilitySemaphore,
  isProvisionalPermissionExpired,
  KYC_DOC_LABELS,
  type KycDocType,
  type MotorcyclePlate,
  normalizePlate,
  type OfficialPaymentReceipt,
  resolveDriverStatus,
  resolveVehicleType,
  type RideSession,
  type UserProfile,
  VEHICLE_TYPE_META,
  type VehicleType,
} from '../types/motoya';
import {
  activateMyVehicle,
  fetchDriverDemandRadar,
  fetchWompiCutoffCop,
  getBrowserSupabaseClient,
  getMyVehicles,
  getPlateByCode,
  getUserKycDocs,
  registerAdditionalVehicle,
  releaseMapRideForStreetBoarding,
  togglePlateAvailability,
  updateDriverLocation,
} from '../lib/supabaseService';
import { syncKycApplication, fetchConductorRetos, replaceMyKycPhoto } from '../lib/kycClient';
import { useContinuousGps } from '../lib/useContinuousGps';
import { CityMapBackdrop } from './CityMapBackdrop';
import { GpsStatusIndicator } from './GpsStatusIndicator';
import { CompletedReceipt, LiveTaximeter } from './LiveTaximeter';
import { LiveCameraCapture } from './LiveCameraCapture';
import { LivePlateCameraModal } from './LivePlateCameraModal';
import { CommissionWalletCard, PaymentConfirmationCard, PlatformLockScreen } from './NequiLockPanel';
import { ReliabilityNameTag } from './ReliabilityBadge';
import {
  formatTrustBadgeText,
  type ReputationTargetPreview,
  UserReputationModal,
} from './UserReputationModal';

const FALLBACK_DRIVER_IMG = '/src/assets/images/driver_avatar_helmet_1796698232506.jpg';

interface DriverConsoleProps {
  userProfile: UserProfile;
  driverPlate: MotorcyclePlate | null;
  onProfileUpdated: () => Promise<void>;
  onPlateUpdated: () => Promise<void>;
  activeRide: RideSession | null;
  recentCompletedRide: RideSession | null;
  alreadyRated: boolean;
  onAcknowledgeRide: (
    rideId: string,
    pin: string,
    note: string,
    gpsCoords?: { lat: number; lng: number } | null
  ) => Promise<void>;
  onFinishRide: (
    ride: RideSession,
    durationSeconds: number,
    totalFare: number,
    gpsCoords?: { lat: number; lng: number } | null,
    finishMeta?: import('../lib/offlineRideQueue').RideFinishMeta
  ) => Promise<void>;
  onCancelRide: (
    ride: RideSession,
    durationSeconds: number,
    gpsCoords?: { lat: number; lng: number } | null
  ) => Promise<void>;
  onSubmitRating: (ride: RideSession, rating: number, tags: string[], comment: string) => Promise<void>;
  onDismissReceipt: () => void;
  onRideUpdated?: (ride: RideSession) => void;
  onMapRequestReleased?: () => Promise<void>;
  hasBlockingRating?: boolean;
  isNightMode?: boolean;
}

export function DriverConsole({
  userProfile,
  driverPlate,
  onProfileUpdated,
  onPlateUpdated,
  activeRide,
  recentCompletedRide,
  alreadyRated,
  onAcknowledgeRide,
  onFinishRide,
  onCancelRide,
  onSubmitRating,
  onDismissReceipt,
  onRideUpdated,
  onMapRequestReleased,
  hasBlockingRating = false,
  isNightMode = false,
}: DriverConsoleProps) {
  const [showVehicleDocsModal, setShowVehicleDocsModal] = useState<boolean>(false);
  const [editingVehicleInModal, setEditingVehicleInModal] = useState<boolean>(false);

  const [plate, setPlate] = useState(userProfile.activePlate || '');
  const [vehicleType, setVehicleType] = useState<VehicleType>(() => resolveVehicleType(driverPlate));
  const [motoBrand, setMotoBrand] = useState(driverPlate?.motoBrand || 'Yamaha');
  const [motoModel, setMotoModel] = useState(driverPlate?.motoModel || 'FZ 150');
  const [motoColor, setMotoColor] = useState(driverPlate?.motoColor || 'Negro');
  const [wompiCutoffCop, setWompiCutoffCop] = useState<number>(DEFAULT_WOMPI_CUTOFF_COP);
  const [emergencyContactName, setEmergencyContactName] = useState(
    userProfile.emergencyContactName || ''
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    userProfile.emergencyContactPhone || ''
  );
  const [photos, setPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [licenseExpiry, setLicenseExpiry] = useState(driverPlate?.licenciaVencimiento || '');
  const [soatVencimiento, setSoatVencimiento] = useState(driverPlate?.soatVencimiento || '');
  const [tecnomecanicaVencimiento, setTecnomecanicaVencimiento] = useState(
    driverPlate?.tecnomecanicaVencimiento || ''
  );
  const [loadingPhotos, setLoadingPhotos] = useState(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [toggling, setToggling] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [unlockedReceipt, setUnlockedReceipt] = useState<OfficialPaymentReceipt | null>(null);
  const [showVerifyPlateModal, setShowVerifyPlateModal] = useState<boolean>(false);
  const [showReadPlateModal, setShowReadPlateModal] = useState<boolean>(false);
  const [manualPlateMode, setManualPlateMode] = useState<boolean>(false);
  const [plateScanNotice, setPlateScanNotice] = useState<string | null>(null);
  const [verifiedOnlineOverride, setVerifiedOnlineOverride] = useState<boolean | null>(null);
  const [releasingMapRide, setReleasingMapRide] = useState<boolean>(false);
  const [mapReleaseError, setMapReleaseError] = useState<string | null>(null);
  const gps = useContinuousGps({ enabled: true });
  const driverCoords = gps.coords
    ? {
        lat: gps.coords.lat,
        lng: gps.coords.lng,
        headingDegrees: gps.coords.headingDegrees,
      }
    : null;
  const gpsCoordsRef = useRef(gps.coords);
  const lastLocationSyncMsRef = useRef<number>(0);
  const lastSentCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const [demandRadar, setDemandRadar] = useState<DemandRadarSummary | null>(null);
  const [selectedDemandZoneId, setSelectedDemandZoneId] = useState<string | null>(null);
  const [loadingRadar, setLoadingRadar] = useState<boolean>(false);
  const [reputationTarget, setReputationTarget] = useState<ReputationTargetPreview | null>(null);
  const [driverRetos, setDriverRetos] = useState<any[]>([]);
  const [checkingApproval, setCheckingApproval] = useState<boolean>(false);
  const [replacingDoc, setReplacingDoc] = useState<KycDocType | null>(null);
  const [pendingReviewDocs, setPendingReviewDocs] = useState<KycDocType[]>(() => userProfile.pendingReviewDocs || []);

  // Multi-vehicle (Moto, Taxi, Carro) shift selection & registration
  const [driverVehicles, setDriverVehicles] = useState<MotorcyclePlate[]>([]);
  const [loadingVehicles, setLoadingVehicles] = useState<boolean>(false);
  const [switchingPlate, setSwitchingPlate] = useState<string | null>(null);
  const [showAddVehicleModal, setShowAddVehicleModal] = useState<boolean>(false);
  const [newVehicleType, setNewVehicleType] = useState<VehicleType>('carro');
  const [newVehiclePlate, setNewVehiclePlate] = useState<string>('');
  const [newVehicleBrand, setNewVehicleBrand] = useState<string>(VEHICLE_TYPE_META.carro.defaultBrand);
  const [newVehicleModel, setNewVehicleModel] = useState<string>(VEHICLE_TYPE_META.carro.defaultModel);
  const [newVehicleColor, setNewVehicleColor] = useState<string>(VEHICLE_TYPE_META.carro.defaultColor);
  const [newVehiclePhotos, setNewVehiclePhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [newVehicleSoatExpiry, setNewVehicleSoatExpiry] = useState<string>('');
  const [newVehicleTecnoExpiry, setNewVehicleTecnoExpiry] = useState<string>('');
  const [newVehicleLicenseExpiry, setNewVehicleLicenseExpiry] = useState<string>('');
  const [newManualPlateMode, setNewManualPlateMode] = useState<boolean>(false);
  const [showNewPlateScanner, setShowNewPlateScanner] = useState<boolean>(false);
  const [savingNewVehicle, setSavingNewVehicle] = useState<boolean>(false);
  const [newVehicleError, setNewVehicleError] = useState<string | null>(null);

  const driverPlateRef = useRef(driverPlate);
  driverPlateRef.current = driverPlate;
  const activeRideRef = useRef(activeRide);
  activeRideRef.current = activeRide;
  const onRideUpdatedRef = useRef(onRideUpdated);
  onRideUpdatedRef.current = onRideUpdated;
  const vehicleDocsFormRef = useRef<HTMLFormElement | null>(null);
  const addVehicleFormRef = useRef<HTMLFormElement | null>(null);

  const scrollVehicleModalTop = (ref: { current: HTMLFormElement | null }) => {
    window.setTimeout(() => {
      ref.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }, 30);
  };

  useEffect(() => {
    let active = true;
    void fetchConductorRetos()
      .then((retos) => {
        if (active) setDriverRetos(retos);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userProfile.uid]);

  useEffect(() => {
    let active = true;
    void fetchWompiCutoffCop()
      .then((cutoff) => {
        if (active) setWompiCutoffCop(cutoff);
      })
      .catch(() => {
        // Keep default cutoff on transient fetch failure
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const resolvedLic =
      driverPlate?.licenciaVencimiento || userProfile.licenciaVencimiento || '';
    const resolvedSoat =
      driverPlate?.soatVencimiento || userProfile.soatVencimiento || '';
    const resolvedTecno =
      driverPlate?.tecnomecanicaVencimiento || userProfile.tecnoVencimiento || '';
    if (driverPlate) {
      setPlate(driverPlate.plate);
      setVehicleType(resolveVehicleType(driverPlate));
      setMotoBrand(driverPlate.motoBrand);
      setMotoModel(driverPlate.motoModel);
      setMotoColor(driverPlate.motoColor);
      setLicenseExpiry(resolvedLic ? resolvedLic.slice(0, 10) : '');
      setSoatVencimiento(resolvedSoat ? resolvedSoat.slice(0, 10) : '');
      setTecnomecanicaVencimiento(resolvedTecno ? resolvedTecno.slice(0, 10) : '');
    } else {
      if (resolvedLic) setLicenseExpiry((prev) => prev || resolvedLic.slice(0, 10));
      if (resolvedSoat) setSoatVencimiento((prev) => prev || resolvedSoat.slice(0, 10));
      if (resolvedTecno) setTecnomecanicaVencimiento((prev) => prev || resolvedTecno.slice(0, 10));
    }
  }, [
    driverPlate?.plate,
    driverPlate?.vehicleType,
    driverPlate?.motoBrand,
    driverPlate?.motoModel,
    driverPlate?.motoColor,
    driverPlate?.licenciaVencimiento,
    driverPlate?.soatVencimiento,
    driverPlate?.tecnomecanicaVencimiento,
    userProfile.licenciaVencimiento,
    userProfile.soatVencimiento,
    userProfile.tecnoVencimiento,
  ]);

  const refreshDriverVehicles = useCallback(async () => {
    setLoadingVehicles(true);
    try {
      const res = await getMyVehicles();
      setDriverVehicles(res.vehicles);
    } catch {
      if (driverPlateRef.current) {
        setDriverVehicles([driverPlateRef.current]);
      }
    } finally {
      setLoadingVehicles(false);
    }
  }, []);

  useEffect(() => {
    void refreshDriverVehicles();
  }, [userProfile.uid, userProfile.activePlate, driverPlate?.plate, refreshDriverVehicles]);

  const pendingReviewDocsKey = (userProfile.pendingReviewDocs || []).join(',');
  const approvedOrVerifiedInProfile = isDriverApprovedOrVerified({
    accountStatus: userProfile.accountStatus,
    estadoVerificacion: userProfile.estadoVerificacion,
    driverStatus: userProfile.driverStatus,
    role: userProfile.role,
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const docs = await getUserKycDocs();
        if (active) {
          setPhotos(docs);
          setPendingReviewDocs(
            approvedOrVerifiedInProfile
              ? []
              : pendingReviewDocsKey
              ? (pendingReviewDocsKey.split(',') as KycDocType[])
              : []
          );
        }
      } catch {
        // Ignore initial photo fetch error
      } finally {
        if (active) setLoadingPhotos(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [userProfile.uid, pendingReviewDocsKey, approvedOrVerifiedInProfile]);

  useEffect(() => {
    gpsCoordsRef.current = gps.coords;
  }, [gps.coords]);

  const syncDriverVehicleLocation = useCallback(
    async (
      coordsOverride?: { lat: number; lng: number; speedKmh: number | null } | null,
      force = false
    ) => {
      const current = coordsOverride ?? gpsCoordsRef.current;
      if (!current) return;
      const minIntervalMs = 9_000;
      const now = Date.now();
      if (!force && now - lastLocationSyncMsRef.current < minIntervalMs - 200) {
        return;
      }
      const lastSent = lastSentCoordsRef.current;
      if (lastSent) {
        const toRad = (deg: number) => (deg * Math.PI) / 180;
        const dLat = toRad(current.lat - lastSent.lat);
        const dLng = toRad(current.lng - lastSent.lng);
        const a =
          Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(toRad(lastSent.lat)) *
            Math.cos(toRad(current.lat)) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
        const movedMeters = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        if (movedMeters < 20) {
          return;
        }
      }
      lastLocationSyncMsRef.current = now;
      try {
        const res = await updateDriverLocation({
          lat: current.lat,
          lng: current.lng,
          speedKmh: current.speedKmh,
        });
        lastSentCoordsRef.current = { lat: current.lat, lng: current.lng };
        const currentRide = activeRideRef.current;
        if (res.approachMoved && currentRide && !currentRide.driverApproachMoved) {
          onRideUpdatedRef.current?.({
            ...currentRide,
            driverApproachMoved: true,
          });
        }
      } catch {
        // Transient vehicle GPS error; retried on next scheduled interval
      }
    },
    []
  );

  const shouldBroadcastLocation = Boolean(
    driverPlate?.isAvailable || activeRide?.status === 'active'
  );
  const hasActiveRide = Boolean(activeRide);

  useEffect(() => {
    if (!shouldBroadcastLocation || !gps.coords) return;
    void syncDriverVehicleLocation(gps.coords, false);
  }, [shouldBroadcastLocation, gps.coords?.lat, gps.coords?.lng, syncDriverVehicleLocation]);

  useEffect(() => {
    if (!shouldBroadcastLocation) {
      lastSentCoordsRef.current = null;
      return;
    }
    const intervalMs = 9_000;
    void syncDriverVehicleLocation(null, true);
    const timer = window.setInterval(() => {
      void syncDriverVehicleLocation(null, false);
    }, intervalMs);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void syncDriverVehicleLocation(null, false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [shouldBroadcastLocation, syncDriverVehicleLocation]);

  const loadDemandRadar = useCallback(async () => {
    if (activeRideRef.current) return;
    setLoadingRadar(true);
    try {
      const currentCoords = gpsCoordsRef.current;
      const summary = await fetchDriverDemandRadar(
        currentCoords?.lat ?? null,
        currentCoords?.lng ?? null
      );
      setDemandRadar(summary);
      setSelectedDemandZoneId((prev) =>
        prev && summary.zones.some((z) => z.zoneId === prev) ? prev : null
      );
    } catch {
      // Keep last radar snapshot on transient network errors
    } finally {
      setLoadingRadar(false);
    }
  }, []);

  useEffect(() => {
    if (hasActiveRide) return;
    let disposed = false;
    let activeChannel: any = null;
    let activeSb: any = null;
    let debounceTimer: number | null = null;

    void loadDemandRadar();

    const scheduleReload = () => {
      if (debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (document.visibilityState === 'visible') {
          void loadDemandRadar();
        }
      }, 3_000);
    };

    const handleResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void loadDemandRadar();
      }
    };
    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    void getBrowserSupabaseClient().then((sb) => {
      if (disposed || !sb) return;
      activeSb = sb;
      activeChannel = sb
        .channel(`moxi-radar-viajes-${userProfile.uid}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'viajes',
            filter: 'status=eq.active',
          },
          () => {
            scheduleReload();
          }
        )
        .subscribe();
    });

    return () => {
      disposed = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      if (activeSb && activeChannel) {
        void activeSb.removeChannel(activeChannel);
      }
    };
  }, [hasActiveRide, loadDemandRadar, userProfile.uid]);

  const setCapturedPhoto = (docType: KycDocType, dataUrl: string) => {
    setPhotos((prev) => ({ ...prev, [docType]: dataUrl }));
  };

  const handleImmediatePhotoReplace = async (docType: KycDocType, dataUrl: string) => {
    setErrorMsg(null);
    setSavedNotice(null);
    setPhotos((prev) => ({ ...prev, [docType]: dataUrl }));
    setReplacingDoc(docType);
    try {
      const targetVehType = driverPlate ? resolveVehicleType(driverPlate) : vehicleType;
      const targetPlate = driverPlate?.plate || normalizePlate(plate) || undefined;
      const res = await replaceMyKycPhoto(
        docType,
        dataUrl,
        docType === 'driver_license' && licenseExpiry ? licenseExpiry : undefined,
        {
          vehicleType: targetVehType,
          plate: targetPlate,
          ...(soatVencimiento ? { soatVencimiento } : {}),
          ...(tecnomecanicaVencimiento ? { tecnomecanicaVencimiento } : {}),
        }
      );
      setPhotos((prev) => ({
        ...prev,
        ...res.photos,
        [docType]: res.signedUrl || dataUrl,
      }));
      if (Array.isArray(res.pendingReviewDocs)) {
        setPendingReviewDocs(res.pendingReviewDocs);
      } else {
        setPendingReviewDocs((prev) => (prev.includes(docType) ? prev : [...prev, docType]));
      }
      await Promise.all([onProfileUpdated(), onPlateUpdated()]);
      setSavedNotice(
        `Fotografía de "${KYC_DOC_LABELS[docType]}" guardada en Supabase Storage. Quedó con etiqueta "Cambio en revisión por el administrador" hasta que el equipo valide el documento.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : `No se pudo reemplazar ${KYC_DOC_LABELS[docType]} en Supabase Storage.`
      );
    } finally {
      setReplacingDoc(null);
    }
  };

  const missingDocs = loadingPhotos
    ? (userProfile.missingDocs || []).filter((d) => DRIVER_KYC_DOC_ORDER.includes(d))
    : DRIVER_KYC_DOC_ORDER.filter((docType) => !photos[docType]);

  const acctUpper = String(userProfile.accountStatus || '').trim().toUpperCase();
  const estVerUpper = String(userProfile.estadoVerificacion || '').trim().toUpperCase();

  const isDriverBlockedInSupabase =
    Boolean(userProfile.bloqueado || userProfile.isBlocked) ||
    driverPlate?.verificationStatus === 'RECHAZADO' ||
    acctUpper === 'RECHAZADO' ||
    String(userProfile.driverStatus || '').trim().toUpperCase() === 'BLOQUEADO_CONDUCTOR';

  const isApprovedOrVerifiedInSupabase =
    !isDriverBlockedInSupabase && approvedOrVerifiedInProfile;

  const hasProvisionalWorkPermit =
    !isDriverBlockedInSupabase &&
    !isApprovedOrVerifiedInSupabase &&
    (acctUpper === 'PENDIENTE_CON_PERMISO' || estVerUpper === 'PENDIENTE_CON_PERMISO');

  const hasSubmittedVehicle = Boolean(
    driverPlate ||
      normalizePlate(userProfile.activePlate || '') ||
      userProfile.role === 'driver' ||
      userProfile.role === 'both' ||
      userProfile.esConductor ||
      isApprovedOrVerifiedInSupabase ||
      hasProvisionalWorkPermit ||
      photos.plate_photo ||
      photos.vehicle_photo ||
      photos.driver_license ||
      photos.property_card ||
      (userProfile.submittedDocs || []).some((d) =>
        ['plate_photo', 'vehicle_photo', 'driver_license', 'property_card'].includes(d)
      )
  );

  const effectiveDriverStatus: DriverAccountStatus =
    isDriverBlockedInSupabase
      ? 'BLOQUEADO_CONDUCTOR'
      : isApprovedOrVerifiedInSupabase
      ? 'APROBADO'
      : resolveDriverStatus({
          driverStatus: userProfile.driverStatus,
          accountStatus: userProfile.accountStatus,
          estadoVerificacion: userProfile.estadoVerificacion,
          role: userProfile.role,
        });

  const effectiveVerification: AccountStatus =
    isApprovedOrVerifiedInSupabase
      ? 'APROBADO'
      : isDriverBlockedInSupabase
      ? 'RECHAZADO'
      : hasProvisionalWorkPermit
      ? 'PENDIENTE_CON_PERMISO'
      : driverStatusToLegacyAccountStatus(effectiveDriverStatus);

  const provisionalDeadline = isApprovedOrVerifiedInSupabase
    ? null
    : userProfile.permisoProvisionalHasta || driverPlate?.permisoProvisionalHasta || null;
  const isProvisionalActive = hasActiveProvisionalPermission(
    effectiveVerification,
    provisionalDeadline
  );
  const isProvisionalExpired = isProvisionalPermissionExpired(
    effectiveVerification,
    provisionalDeadline
  );
  const isPhotoUnderReview =
    isApprovedOrVerifiedInSupabase || hasProvisionalWorkPermit
      ? false
      : (userProfile.pendingReviewDocs?.length ?? 0) > 0 ||
        pendingReviewDocs.length > 0 ||
        Boolean(userProfile.actualizadoParaRevision);

  const canWork =
    isApprovedOrVerifiedInSupabase || (hasProvisionalWorkPermit && !isProvisionalExpired)
      ? true
      : !isPhotoUnderReview &&
        canDriverWorkWithSplitStatus(
          effectiveDriverStatus,
          provisionalDeadline,
          undefined,
          userProfile.accountStatus,
          userProfile.estadoVerificacion
        );
  const provisionalFormattedDate = formatProvisionalDateEs(provisionalDeadline);

  const verificationLabel =
    isPhotoUnderReview
      ? 'FOTO EN REVISIÓN'
      : effectiveDriverStatus === 'APROBADO'
      ? 'APROBADO'
      : effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR'
      ? 'BLOQUEADO CONDUCTOR'
      : hasProvisionalWorkPermit
      ? 'PENDIENTE CON PERMISO'
      : isProvisionalActive
      ? 'PROVISIONAL'
      : 'PENDIENTE DOCUMENTOS';

  useEffect(() => {
    if (driverPlate?.isBlocked) {
      setVerifiedOnlineOverride(false);
    } else if (driverPlate?.isAvailable || driverPlate?.serviceStatus === 'DISPONIBLE') {
      setVerifiedOnlineOverride(null);
    }
  }, [driverPlate?.plate, driverPlate?.isAvailable, driverPlate?.serviceStatus, driverPlate?.isBlocked]);

  const isDriverOnline =
    canWork &&
    Boolean(driverPlate) &&
    !driverPlate?.isBlocked &&
    (verifiedOnlineOverride === true ||
      Boolean(driverPlate?.isAvailable) ||
      driverPlate?.serviceStatus === 'DISPONIBLE');

  const currentServiceStatus = activeRide
    ? 'OCUPADO_EN_VIAJE'
    : isDriverOnline
    ? 'DISPONIBLE'
    : 'DESCONECTADO';

  const handleReleaseMapForStreetBoarding = async () => {
    if (!activeRide || activeRide.driverAcknowledged || activeRide.driverApproachMoved) return;
    setMapReleaseError(null);
    setReleasingMapRide(true);
    try {
      const res = await releaseMapRideForStreetBoarding(activeRide.rideId);
      setPlateScanNotice(res.message);
      await onMapRequestReleased?.();
      await onPlateUpdated();
    } catch (err) {
      setMapReleaseError(
        err instanceof Error
          ? err.message
          : 'No pudimos liberar la solicitud en este momento.'
      );
    } finally {
      setReleasingMapRide(false);
    }
  };

  const handleSelectActiveVehicle = async (targetPlate: string) => {
    const cleanTarget = normalizePlate(targetPlate);
    if (!cleanTarget || cleanTarget === driverPlate?.plate) return;
    if (activeRide) {
      setErrorMsg('Finaliza o cancela tu viaje actual antes de cambiar de vehículo.');
      return;
    }
    if (driverPlate?.isAvailable) {
      setErrorMsg('Pausa tu conexión actual antes de cambiar el vehículo para el turno.');
      return;
    }

    setErrorMsg(null);
    setSavedNotice(null);
    setPlateScanNotice(null);
    setSwitchingPlate(cleanTarget);
    try {
      const res = await activateMyVehicle(cleanTarget);
      setDriverVehicles(res.vehicles);
      await Promise.all([onProfileUpdated(), onPlateUpdated()]);
      const meta = VEHICLE_TYPE_META[resolveVehicleType(res.vehicle)];
      setSavedNotice(
        `Vehículo para este turno: ${meta.label} (${res.vehicle.plate}). Escanea tu placa al conectarte para recibir solicitudes de ${meta.label.toLowerCase()}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cambiar el vehículo para este turno.'
      );
    } finally {
      setSwitchingPlate(null);
    }
  };

  const openAddVehicleModal = () => {
    const activeType = resolveVehicleType(driverPlate);
    const defaultAlt: VehicleType = activeType === 'moto' ? 'carro' : 'moto';
    const preset = VEHICLE_TYPE_META[defaultAlt];
    setNewVehicleType(defaultAlt);
    setNewVehiclePlate('');
    setNewVehicleBrand(preset.defaultBrand);
    setNewVehicleModel(preset.defaultModel);
    setNewVehicleColor(preset.defaultColor);
    setNewVehiclePhotos({});
    setNewVehicleSoatExpiry('');
    setNewVehicleTecnoExpiry('');
    setNewVehicleLicenseExpiry(
      licenseExpiry ||
        driverPlate?.licenciaVencimiento?.slice(0, 10) ||
        userProfile.licenciaVencimiento?.slice(0, 10) ||
        ''
    );
    setNewManualPlateMode(false);
    setNewVehicleError(null);
    setShowAddVehicleModal(true);
  };

  const compressVehiclePhoto = (dataUrl: string): Promise<string> => {
    return compressDataUrlToJpeg(dataUrl);
  };

  const handleRegisterNewVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewVehicleError(null);
    const cleanPlate = normalizePlate(newVehiclePlate);
    const meta = VEHICLE_TYPE_META[newVehicleType];
    if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanPlate) || cleanPlate.length !== 6) {
      setNewVehicleError(
        `Ingresa o escanea la placa de 6 caracteres de tu ${meta.label.toLowerCase()} (${meta.plateHint}).`
      );
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (newVehicleBrand.trim().length < 2 || newVehicleColor.trim().length < 2) {
      setNewVehicleError(`Ingresa la marca y el color de tu ${meta.label.toLowerCase()}.`);
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehiclePhotos.plate_photo) {
      setNewVehicleError('Debes tomar la Foto de placa en vivo de este vehículo.');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehiclePhotos.vehicle_photo) {
      setNewVehicleError('Debes subir la Foto del vehículo / moto.');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehiclePhotos.property_card) {
      setNewVehicleError('Debes subir la Tarjeta de Propiedad del vehículo.');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehicleSoatExpiry) {
      setNewVehicleError('Debes ingresar la fecha de vencimiento del SOAT.');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehicleTecnoExpiry) {
      setNewVehicleError('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica.');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }
    if (!newVehicleLicenseExpiry) {
      setNewVehicleError('Debes ingresar la fecha de vencimiento de tu Licencia de Conducción (Pase).');
      scrollVehicleModalTop(addVehicleFormRef);
      return;
    }

    setSavingNewVehicle(true);
    try {
      const compressedPhotos: Partial<Record<KycDocType, string>> = {};
      await Promise.all(
        (Object.entries(newVehiclePhotos) as [KycDocType, string | undefined][]).map(
          async ([docType, url]) => {
            if (url) {
              compressedPhotos[docType] = await compressVehiclePhoto(url);
            }
          }
        )
      );

      const res = await registerAdditionalVehicle({
        plate: cleanPlate,
        vehicleType: newVehicleType,
        motoBrand: newVehicleBrand.trim(),
        motoModel: newVehicleModel.trim() || meta.defaultModel,
        motoColor: newVehicleColor.trim(),
        photos: compressedPhotos,
        soatVencimiento: newVehicleSoatExpiry,
        tecnomecanicaVencimiento: newVehicleTecnoExpiry,
        licenciaVencimiento: newVehicleLicenseExpiry,
        setAsActive: true,
      });
      setLicenseExpiry(newVehicleLicenseExpiry);
      setDriverVehicles(res.vehicles);
      setShowAddVehicleModal(false);
      await Promise.all([onProfileUpdated(), onPlateUpdated()]);
      setSavedNotice(
        `${meta.label} placa ${res.vehicle.plate} registrado y seleccionado para tu próximo turno.`
      );
    } catch (err) {
      setNewVehicleError(
        err instanceof Error
          ? `Error al guardar en Supabase: ${err.message}`
          : 'Error al guardar en Supabase: No pudimos registrar el vehículo adicional.'
      );
      scrollVehicleModalTop(addVehicleFormRef);
    } finally {
      setSavingNewVehicle(false);
    }
  };

  const handleSaveMoto = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedNotice(null);
    const cleanPlate = normalizePlate(plate);
    const failValidation = (msg: string) => {
      setErrorMsg(msg);
      scrollVehicleModalTop(vehicleDocsFormRef);
    };
    if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanPlate)) {
      failValidation('Ingresa una placa válida de 5 a 8 caracteres (ej. ABC12D).');
      return;
    }
    if (motoBrand.trim().length < 2 || motoColor.trim().length < 2) {
      failValidation('Ingresa la marca y el color del vehículo.');
      return;
    }
    if (emergencyContactName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      failValidation('Ingresa el nombre de tu contacto de emergencia.');
      return;
    }
    if (
      !BLUEPRINT_LIMITS.PHONE_REGEX.test(emergencyContactPhone.trim()) ||
      emergencyContactPhone.trim().length < BLUEPRINT_LIMITS.PHONE_MIN
    ) {
      failValidation('Ingresa un teléfono válido para tu contacto de emergencia.');
      return;
    }
    if (!canWork) {
      if (!photos.plate_photo) {
        failValidation('Debes tomar la Foto de placa en vivo de tu vehículo.');
        return;
      }
      if (!photos.vehicle_photo) {
        failValidation('Debes subir la Foto del vehículo / moto.');
        return;
      }
      if (!photos.property_card) {
        failValidation('Debes subir la Tarjeta de Propiedad del vehículo.');
        return;
      }
      if (!soatVencimiento) {
        failValidation('Debes ingresar la fecha de vencimiento del SOAT.');
        return;
      }
      if (!tecnomecanicaVencimiento) {
        failValidation('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica.');
        return;
      }
      if (!photos.driver_license) {
        failValidation('Debes subir la Foto de la Licencia de Conducción (Pase).');
        return;
      }
      if (!licenseExpiry) {
        failValidation('Debes ingresar la fecha de vencimiento de tu Licencia de Conducción (Pase).');
        return;
      }
    }

    setSaving(true);
    try {
      const existing = await getPlateByCode(cleanPlate);
      if (existing && existing.driverUid !== userProfile.uid) {
        setErrorMsg(`La placa ${cleanPlate} ya está registrada por otro conductor.`);
        return;
      }

      const nextRole = userProfile.role === 'passenger' ? 'both' : userProfile.role;

      const compressedPhotos: Partial<Record<KycDocType, string>> = {};
      await Promise.all(
        (Object.entries(photos) as [KycDocType, string | undefined][]).map(
          async ([docType, url]) => {
            if (!url) return;
            compressedPhotos[docType] = url.startsWith('data:image/')
              ? await compressVehiclePhoto(url)
              : url;
          }
        )
      );

      await syncKycApplication({
        fullName: userProfile.fullName,
        phone: userProfile.phone,
        documentNumber: userProfile.documentNumber,
        city: userProfile.city,
        role: nextRole,
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        photoUrl: userProfile.photoUrl,
        plate: cleanPlate,
        vehicleType,
        motoBrand: motoBrand.trim(),
        motoModel: motoModel.trim() || VEHICLE_TYPE_META[vehicleType].defaultModel,
        motoColor: motoColor.trim(),
        photos: compressedPhotos,
        licenseExpiry,
        soatVencimiento,
        tecnomecanicaVencimiento,
      });

      setEditingVehicleInModal(false);
      setShowVehicleDocsModal(false);
      setSavedNotice('Datos y fotografías guardados en Supabase y enviados al Panel Administrador.');
      await Promise.all([onProfileUpdated(), onPlateUpdated(), refreshDriverVehicles()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Error al guardar en Supabase: ${err.message}`
          : 'Error al guardar en Supabase: No pudimos guardar tu vehículo y documentos de verificación.'
      );
      scrollVehicleModalTop(vehicleDocsFormRef);
    } finally {
      setSaving(false);
    }
  };

  const hasPendingUnratedRide =
    Boolean(hasBlockingRating) ||
    Boolean(
      recentCompletedRide &&
        !alreadyRated &&
        (recentCompletedRide.status === 'completed' ||
          (recentCompletedRide.status as string) === 'FINALIZADO')
    );

  const isSuspendedByLowRating =
    isLowRatingBlocked(userProfile) ||
    (typeof driverPlate?.ratingAvg === 'number' && driverPlate.ratingAvg <= 1.4);

  const handleToggleAvailability = async () => {
    if (isSuspendedByLowRating && !isDriverOnline) {
      setErrorMsg(
        'Cuenta suspendida por baja calificación (1 estrella o menos). Contacta al Administrador.'
      );
      return;
    }
    if (hasPendingUnratedRide) {
      setErrorMsg(
        'Tienes un viaje finalizado pendiente por calificar. Envía las estrellas y comentario al pasajero antes de conectarte.'
      );
      return;
    }
    if (!driverPlate || driverPlate.isBlocked || !canWork) return;

    if (!isDriverOnline) {
      if (hasPendingUnratedRide) {
        setErrorMsg(
          'Tienes un viaje finalizado pendiente por calificar. Envía las estrellas y comentario al pasajero antes de conectarte.'
        );
        return;
      }
      setPlateScanNotice(null);
      setShowVerifyPlateModal(true);
      return;
    }

    setToggling(true);
    setPlateScanNotice(null);
    try {
      await togglePlateAvailability(driverPlate.plate, false);
      setVerifiedOnlineOverride(false);
      await onPlateUpdated();
    } finally {
      setToggling(false);
    }
  };

  if (isSuspendedByLowRating && !activeRide && !hasPendingUnratedRide) {
    return (
      <section className="max-w-xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="bg-white border-2 border-red-400 rounded-3xl p-6 sm:p-8 shadow-md space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
              <XCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="inline-block px-2.5 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-bold">
                CUENTA SUSPENDIDA · 1⭐
              </span>
              <h2 className="font-display text-lg font-bold text-red-900">
                Cuenta suspendida por baja calificación
              </h2>
              <p className="text-xs text-red-800 leading-relaxed">
                {userProfile.rejectionReason ||
                  'Tu calificación promedio cayó a 1.4 estrellas o menos, por lo que tu cuenta quedó suspendida indefinidamente y no puedes aceptar viajes. Comunícate con el Administrador para revisión y desbloqueo.'}
              </p>
            </div>
          </div>
          <ReliabilityNameTag
            name={userProfile.fullName}
            ratingAvg={driverPlate?.ratingAvg ?? userProfile.ratingAvg}
          />
          <button
            type="button"
            disabled={checkingApproval}
            onClick={async () => {
              setCheckingApproval(true);
              try {
                await Promise.all([onProfileUpdated(), onPlateUpdated()]);
              } finally {
                setCheckingApproval(false);
              }
            }}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${checkingApproval ? 'animate-spin' : ''}`} />
            {checkingApproval ? 'Consultando estado...' : 'Verificar si ya fui desbloqueado'}
          </button>
        </div>
      </section>
    );
  }

  if (driverPlate?.isBlocked && !activeRide && !hasPendingUnratedRide) {
    return (
      <PlatformLockScreen
        driverUid={userProfile.uid}
        plateDoc={driverPlate}
        wompiCutoffCop={wompiCutoffCop}
        onUnlocked={async (receipt) => {
          if (receipt) setUnlockedReceipt(receipt);
          await onPlateUpdated();
        }}
      />
    );
  }

  if (unlockedReceipt) {
    return (
      <section className="max-w-xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <PaymentConfirmationCard
          receipt={unlockedReceipt}
          onDismiss={() => setUnlockedReceipt(null)}
        />
      </section>
    );
  }

  const mapDriverStatusLabel =
    currentServiceStatus === 'OCUPADO_EN_VIAJE'
      ? 'OCUPADO_EN_VIAJE'
      : canWork
      ? currentServiceStatus === 'DISPONIBLE'
        ? 'DISPONIBLE'
        : 'DESCONECTADO'
      : verificationLabel;

  return (
    <section className="max-w-7xl mx-auto sm:px-6 sm:py-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-6 items-start">
        <div className="lg:col-span-7">
          <CityMapBackdrop
            activeRide={activeRide}
            cityLabel={userProfile.city}
            mode="driver"
            driverOnline={Boolean(canWork && driverPlate?.isAvailable)}
            driverPlate={driverPlate?.plate}
            driverStatusLabel={mapDriverStatusLabel}
            selectedVehicleType={activeRide?.vehicleType || resolveVehicleType(driverPlate)}
            gpsActive={gps.status === 'active'}
            userCoords={driverCoords}
            demandRadar={demandRadar}
            selectedDemandZoneId={selectedDemandZoneId}
            onSelectDemandZone={(zoneId) =>
              setSelectedDemandZoneId((prev) => (prev === zoneId ? null : zoneId))
            }
            isNightMode={isNightMode}
          />
        </div>

        <div className="lg:col-span-5 -mt-6 lg:mt-0 relative z-10 space-y-5">
          {driverRetos.length > 0 && (
            <div className="rounded-3xl bg-[#FFFBEB] border-2 border-[#FEF08A] p-4 space-y-3.5 shadow-sm">
              <div className="text-xs font-bold text-[#111827] uppercase tracking-wide flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#EAB308]" />
                Retos Relámpago Activos
              </div>
              {driverRetos.map((reto) => {
                const prog = reto.progresoConductor?.viajesCompletados ?? 0;
                const meta = reto.meta_viajes ?? 100;
                const ridePct = Math.min(100, Math.round((prog / meta) * 100));
                const timePct = typeof reto.time_progress_percent === 'number' ? reto.time_progress_percent : 100;
                
                const getCountdownColor = (pct: number) => {
                  if (pct >= 80) return { barColor: 'bg-[#2563EB]', pulseClass: '' };
                  if (pct >= 60) return { barColor: 'bg-[#16A34A]', pulseClass: '' };
                  if (pct >= 40) return { barColor: 'bg-[#EAB308]', pulseClass: '' };
                  if (pct >= 20) return { barColor: 'bg-[#F97316]', pulseClass: '' };
                  return { barColor: 'bg-[#DC2626]', pulseClass: 'animate-pulse' };
                };
                const { barColor, pulseClass } = getCountdownColor(timePct);

                return (
                  <div key={reto.id} className="space-y-3 bg-white border border-[#FEF08A] rounded-2xl p-3.5 shadow-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#111827]">
                        Progreso: {prog} / {meta} viajes
                      </span>
                      <span className="text-xs font-bold font-mono-tabular text-[#111827]">{ridePct}%</span>
                    </div>

                    {/* Countdown Time Bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                        <span>{reto.time_remaining_text || `Quedan ${reto.diasRestantes} días`}</span>
                        <span className="font-mono-tabular text-slate-500">{timePct}% tiempo</span>
                      </div>
                      <div className={`w-full bg-slate-200 h-2.5 rounded-full overflow-hidden ${pulseClass}`}>
                        <div className={`h-full transition-all duration-500 ${barColor}`} style={{ width: `${timePct}%` }} />
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-600 space-y-0.5 pt-1 border-t border-slate-100">
                      <div><strong>Inició:</strong> {reto.inicio_format || 'N/A'}</div>
                      <div><strong>Caduca:</strong> {reto.caduca_format || 'N/A'}</div>
                      <div className="font-bold text-[#111827] pt-1">Premio: {reto.premio_descripcion}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeRide ? (
            <div className="space-y-4">
              {activeRide.rideMode === 'map_dispatch' && !activeRide.driverAcknowledged && (
                <div className="bg-white border-2 border-[#111827] rounded-3xl p-5 shadow-sm space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#111827]">
                      Solicitud desde el mapa · {currentServiceStatus}
                    </div>
                    {typeof activeRide.estimatedFare === 'number' && activeRide.estimatedFare > 0 && (
                      <div className="text-right shrink-0">
                        <span className="text-[10px] text-slate-500 mr-1">Est.</span>
                        <span className="font-mono-tabular text-sm font-bold text-[#111827]">
                          {formatCop(activeRide.estimatedFare)}
                        </span>
                        {typeof activeRide.estimatedFareMin === 'number' &&
                          typeof activeRide.estimatedFareMax === 'number' &&
                          activeRide.estimatedFareMax > 0 && (
                            <div className="text-[10px] font-mono-tabular text-slate-500">
                              {formatCop(activeRide.estimatedFareMin)} – {formatCop(activeRide.estimatedFareMax)}
                            </div>
                          )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setReputationTarget({
                        uid: activeRide.passengerUid,
                        name: 'Nuevo pasajero solicitando viaje',
                        roleLabel: 'Reseñas anónimas del pasajero',
                        ratingAvg: activeRide.passengerRatingAvg,
                        totalRides: activeRide.passengerTotalRides,
                        anonymous: true,
                      })
                    }
                    className="w-full text-left flex items-center gap-3.5 p-3 rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] hover:bg-[#FEFCE8] transition-colors cursor-pointer group"
                    aria-label="Ver calificación en estrellas y reseñas anónimas del pasajero"
                  >
                    <div
                      className={`w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0 ${
                        getReliabilitySemaphore(activeRide.passengerRatingAvg).avatarRingClass
                      }`}
                    >
                      <User className="w-7 h-7" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <ReliabilityNameTag
                          name="Nuevo pasajero solicitando viaje"
                          ratingAvg={activeRide.passengerRatingAvg}
                        />
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-xl bg-white border border-[#FEF08A] text-xs font-bold text-[#111827]">
                          <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                          {Number(activeRide.passengerRatingAvg ?? 5).toFixed(2)}
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          {Math.max(0, Math.round(Number(activeRide.passengerTotalRides ?? 0)))}{' '}
                          {Number(activeRide.passengerTotalRides ?? 0) === 1
                            ? 'viaje realizado'
                            : 'viajes realizados'}
                        </span>
                        <span className="text-[11px] font-bold text-[#111827] underline">
                          Leer reseñas anónimas
                        </span>
                      </div>
                    </div>
                  </button>

                  {(activeRide.originLabel || activeRide.destinationLabel) && (
                    <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] px-3 py-2 text-xs text-[#111827] space-y-1">
                      {activeRide.originLabel && (
                        <div className="flex items-start gap-2">
                          <Navigation className="w-3.5 h-3.5 text-[#111827] shrink-0 mt-0.5" />
                          <span>
                            <strong>Origen:</strong> {activeRide.originLabel}
                          </span>
                        </div>
                      )}
                      {activeRide.destinationLabel && (
                        <div className="flex items-start gap-2">
                          <MapPin className="w-3.5 h-3.5 text-[#111827] shrink-0 mt-0.5" />
                          <span>
                            <strong>Destino:</strong> {activeRide.destinationLabel}
                          </span>
                        </div>
                      )}
                      {typeof activeRide.routeDistanceKm === 'number' &&
                        activeRide.routeDistanceKm > 0 && (
                          <div className="text-[11px] font-mono-tabular font-semibold text-slate-700 pl-5">
                            Ruta por calles: {activeRide.routeDistanceKm.toFixed(2)} km
                            {typeof activeRide.routeDurationMinutes === 'number' &&
                            activeRide.routeDurationMinutes > 0
                              ? ` · ~${activeRide.routeDurationMinutes} min`
                              : ''}
                          </div>
                        )}
                    </div>
                  )}

                  <div className="text-xs text-slate-600 flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-[#111827] shrink-0" />
                    <span>
                      {activeRide.driverApproachMoved
                        ? 'Desplazamiento GPS iniciado hacia el pasajero del mapa.'
                        : 'Aún no inicias desplazamiento GPS hacia este pasajero.'}
                    </span>
                  </div>

                  {mapReleaseError && (
                    <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 font-medium">
                      {mapReleaseError}
                    </div>
                  )}

                  <div className="pt-1 space-y-1.5">
                    <button
                      type="button"
                      disabled={releasingMapRide || Boolean(activeRide.driverApproachMoved)}
                      onClick={() => void handleReleaseMapForStreetBoarding()}
                      className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-[#111827] font-bold text-xs sm:text-sm transition-colors cursor-pointer"
                    >
                      {releasingMapRide
                        ? 'Liberando y reasignando...'
                        : 'Cancelar solicitud por abordaje presencial en calle'}
                    </button>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      {activeRide.driverApproachMoved
                        ? 'Bloqueado porque ya iniciaste movimiento GPS hacia el pasajero del mapa.'
                        : 'Disponible sin penalización únicamente antes de iniciar tu movimiento GPS hacia este usuario. La solicitud pasará automáticamente a otro conductor DISPONIBLE.'}
                    </p>
                  </div>
                </div>
              )}

              {activeRide.rideMode === 'map_dispatch' &&
                activeRide.status === 'active' && (() => {
                  const isEnCurso = Boolean(activeRide.driverAcknowledged);
                  const targetLat = isEnCurso ? activeRide.destinationLat : activeRide.pickupLat;
                  const targetLng = isEnCurso ? activeRide.destinationLng : activeRide.pickupLng;
                  const hasCoords =
                    typeof targetLat === 'number' &&
                    Number.isFinite(targetLat) &&
                    typeof targetLng === 'number' &&
                    Number.isFinite(targetLng);
                  if (!hasCoords) return null;
                  const fromParam =
                    driverCoords &&
                    Number.isFinite(driverCoords.lat) &&
                    Number.isFinite(driverCoords.lng)
                      ? `&from=${driverCoords.lat},${driverCoords.lng}`
                      : '';
                  const wazeUrl = `https://waze.com/ul?ll=${targetLat},${targetLng}${fromParam}&navigate=yes`;
                  const label = isEnCurso ? 'Seguir ruta en Waze' : 'Ir al pasajero en Waze';
                  const subLabel = isEnCurso
                    ? activeRide.destinationLabel || 'Destino trazado en el mapa'
                    : activeRide.originLabel || 'Punto de recogida del pasajero';
                  return (
                    <a
                      href={wazeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void syncDriverVehicleLocation(null, true)}
                      className={`w-full min-h-[52px] px-4 py-3 rounded-2xl border-2 flex items-center justify-between gap-3 font-bold text-sm transition-colors shadow-sm ${
                        isNightMode
                          ? 'bg-[#0C2D48] border-[#33CCFF] text-white hover:bg-[#113D61]'
                          : 'bg-[#E0F7FF] border-[#0EA5E9] text-[#0C4A6E] hover:bg-[#BAE6FD]'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-[#33CCFF] text-[#0C2D48] flex items-center justify-center shrink-0">
                          <Navigation className="w-5 h-5" />
                        </span>
                        <span className="min-w-0 text-left">
                          <span className="block leading-tight">{label}</span>
                          <span
                            className={`block text-[11px] font-medium truncate ${
                              isNightMode ? 'text-sky-200' : 'text-sky-800'
                            }`}
                          >
                            {subLabel}
                          </span>
                        </span>
                      </span>
                      <ChevronRight className="w-5 h-5 shrink-0 opacity-80" />
                    </a>
                  );
                })()}

              <LiveTaximeter
                ride={activeRide}
                viewerRole="driver"
                fallbackGpsCoords={driverCoords}
                onAcknowledgeRide={(pin, note, gpsCoords) =>
                  onAcknowledgeRide(activeRide.rideId, pin, note, gpsCoords)
                }
                onFinishRide={(dur, fare, gpsCoords, finishMeta) =>
                  onFinishRide(activeRide, dur, fare, gpsCoords, finishMeta)
                }
                onCancelRide={(dur, gpsCoords) => onCancelRide(activeRide, dur, gpsCoords)}
                onRideUpdated={onRideUpdated}
                isNightMode={isNightMode}
              />
            </div>
          ) : recentCompletedRide ? (
            <CompletedReceipt
              ride={recentCompletedRide}
              alreadyRated={alreadyRated}
              viewerRole="driver"
              hideRatingModal={true}
              onSubmitRating={(rating, tags, comment) =>
                onSubmitRating(recentCompletedRide, rating, tags, comment)
              }
              onDismiss={onDismissReceipt}
            />
          ) : hasSubmittedVehicle ? (
            <>
              <div className={`border rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4 transition-colors ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A] text-slate-900'}`}>
                <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto lg:hidden" />

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={userProfile.photoUrl || FALLBACK_DRIVER_IMG}
                      alt={userProfile.fullName}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                      }}
                      className={`w-14 h-14 rounded-2xl object-cover bg-slate-100 shrink-0 ${
                        getReliabilitySemaphore(driverPlate?.ratingAvg ?? userProfile.ratingAvg)
                          .avatarRingClass
                      }`}
                    />
                    <div className="min-w-0">
                      <ReliabilityNameTag
                        name={userProfile.fullName}
                        ratingAvg={driverPlate?.ratingAvg ?? userProfile.ratingAvg}
                      />
                      <div className={`text-xs mt-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                        {driverPlate
                          ? `Piloto ${driverPlate.driverBadgeCode} · ${driverPlate.totalRides} viajes`
                          : userProfile.city}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-mono-tabular font-bold inline-flex items-center gap-1.5 border ${
                      isPhotoUnderReview
                        ? 'bg-orange-100 text-orange-950 border-orange-300'
                        : effectiveVerification === 'APROBADO'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : effectiveVerification === 'RECHAZADO'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {isPhotoUnderReview ? (
                      <Clock className="w-3.5 h-3.5 text-orange-700" />
                    ) : effectiveVerification === 'APROBADO' ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : effectiveVerification === 'RECHAZADO' ? (
                      <XCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>{verificationLabel}</span>
                  </div>
                </div>

                {savedNotice && (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 font-medium">
                    {savedNotice}
                  </div>
                )}

                {plateScanNotice && (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 font-medium flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{plateScanNotice}</span>
                  </div>
                )}

                {canWork && driverPlate ? (
                  <div className="space-y-3">
                    {(isProvisionalActive || hasProvisionalWorkPermit) && (
                      <div className="rounded-2xl bg-[#FEF08A] border border-[#EAB308] p-3.5 text-xs text-[#111827] space-y-1">
                        <div className="font-bold flex items-start gap-2">
                          <Clock className="w-4 h-4 text-[#111827] shrink-0 mt-0.5" />
                          <span>
                            {provisionalFormattedDate
                              ? `Cuenta provisional: tienes hasta el ${provisionalFormattedDate} para subir tus documentos pendientes`
                              : 'Cuenta habilitada con permiso provisional para trabajar aunque falten fotos.'}
                          </span>
                        </div>
                        {userProfile.rejectionReason && (
                          <p className="text-[11px] font-medium text-slate-800 pl-6">
                            {userProfile.rejectionReason}
                          </p>
                        )}
                      </div>
                    )}

                    <div className={`flex items-center justify-between text-xs rounded-2xl border px-3.5 py-2.5 ${isNightMode ? 'bg-[#1E293B] border-[#2A3550] text-slate-200' : 'bg-[#FFFBEB] border-[#FEF08A]'}`}>
                      <span className={isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}>Estado de servicio</span>
                      <span
                        className={`font-mono-tabular font-bold ${
                          currentServiceStatus === 'DISPONIBLE'
                            ? isNightMode ? 'text-emerald-400' : 'text-emerald-700'
                            : isNightMode ? 'text-amber-300' : 'text-[#111827]'
                        }`}
                      >
                        {currentServiceStatus === 'DISPONIBLE' ? 'EN LÍNEA / DISPONIBLE' : currentServiceStatus}
                      </span>
                    </div>

                    <GpsStatusIndicator
                      status={gps.status}
                      accuracyMeters={gps.accuracyMeters}
                      onRetry={gps.retry}
                      syncNote={
                        shouldBroadcastLocation
                          ? 'Sincronizado cada 9 s (>20 m)'
                          : undefined
                      }
                      compact
                    />

                    <p className={`text-xs leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                      {isDriverOnline
                        ? `Estás EN LÍNEA / DISPONIBLE${gps.status === 'active' ? ' · GPS activo en el mapa' : ''}. Listo para recibir solicitudes del mapa o abordajes presenciales en la calle.`
                        : 'Conéctate escaneando tu placa en vivo para quedar DISPONIBLE y recibir viajes en el mapa.'}
                    </p>

                    <button
                      type="button"
                      disabled={toggling || (hasPendingUnratedRide && !isDriverOnline)}
                      onClick={handleToggleAvailability}
                      className={`w-full min-h-[50px] px-5 py-3 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors ${
                        hasPendingUnratedRide && !isDriverOnline
                          ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          : isDriverOnline
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer'
                          : 'bg-[#FACC15] text-[#111827] hover:bg-[#EAB308] cursor-pointer'
                      }`}
                    >
                      {isDriverOnline ? (
                        <>
                          <Power className="w-4 h-4" />
                          Desconectarme
                        </>
                      ) : hasPendingUnratedRide ? (
                        <>
                          <Lock className="w-4 h-4" />
                          Califica tu último viaje para conectarte
                        </>
                      ) : (
                        <>
                          <ScanLine className="w-4 h-4" />
                          Conectarme para recibir viajes
                        </>
                      )}
                    </button>
                  </div>
                ) : canWork ? (
                  <div className="space-y-3">
                    <div
                      className={`rounded-2xl border p-3.5 text-xs leading-relaxed ${
                        isProvisionalActive || hasProvisionalWorkPermit
                          ? 'bg-[#FEF08A] border-[#EAB308] text-[#111827]'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      <p className="font-bold">
                        {isProvisionalActive || hasProvisionalWorkPermit
                          ? provisionalFormattedDate
                            ? `Cuenta provisional activa hasta el ${provisionalFormattedDate}`
                            : '¡Cuenta habilitada con permiso provisional para trabajar!'
                          : '¡Tu cuenta está aprobada para trabajar en Moxi!'}
                      </p>
                      <p className="mt-1">
                        Para conectarte al mapa, registra primero la placa y datos básicos de tu vehículo.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setEditingVehicleInModal(true);
                        setShowVehicleDocsModal(true);
                      }}
                      className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-[#FACC15] text-[#111827] hover:bg-[#EAB308] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <ScanLine className="w-4 h-4" />
                      Conectarme para recibir viajes
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {isPhotoUnderReview ? (
                      <div className="rounded-2xl border border-orange-300 bg-orange-50 p-4 text-xs leading-relaxed text-orange-950 space-y-1.5">
                        <div className="font-bold flex items-center gap-1.5 text-sm">
                          <Clock className="w-4 h-4 text-orange-700 shrink-0" />
                          <span>Cambio de fotografía en revisión por el administrador</span>
                        </div>
                        <p>
                          Has subido o reemplazado una fotografía en tus documentos. Mientras el Administrador General o un Moderador valida el nuevo documento, tu cuenta se encuentra en pausa preventiva sin permiso para conectarte a recibir viajes.
                        </p>
                        <p className="text-[11px] text-orange-800 font-semibold">
                          Apenas el equipo apruebe el documento, tu cuenta se reactivará de inmediato a APROBADO.
                        </p>
                      </div>
                    ) : (
                      <div
                        className={`rounded-2xl border p-3.5 text-xs leading-relaxed ${
                          effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR' || isProvisionalExpired
                            ? 'bg-red-50 border-red-200 text-red-800'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <p className="font-semibold">
                          {effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR'
                            ? 'Tu perfil de Conductor fue bloqueado o rechazado por el Administrador.'
                            : isProvisionalExpired
                            ? `Tu permiso provisional venció el ${provisionalFormattedDate}.`
                            : 'Tu modo Conductor está en PENDIENTE DE DOCUMENTOS / REVISIÓN.'}
                        </p>
                        <p className="mt-1">
                          {userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO'
                            ? userProfile.passengerStatus === 'ACTIVO'
                              ? 'Tu modo Pasajero ya está habilitado para pedir viajes, pero tu modo Conductor sigue pendiente hasta que un administrador o moderador apruebe tu vehículo.'
                              : 'Tu cuenta está en revisión por un administrador o moderador. Pronto te habilitaremos el servicio.'
                            : effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR'
                            ? 'Solo tu permiso para conducir está restringido; tu perfil de Pasajero sigue ACTIVO e independiente para pedir viajes. Revisa tus documentos abajo o comunícate con Soporte.'
                            : isProvisionalExpired
                            ? 'El sistema pausó tu conexión como conductor porque llegó la fecha límite sin completar tu documentación. Sube tu documento pendiente abajo para volver a conducir (tu modo Pasajero sigue activo).'
                            : 'Sube tus documentos de vehículo (licencia de conducción, tarjeta de propiedad, foto de placa y fechas de vencimiento de SOAT/Tecnomecánica) para la aprobación del Administrador. Mientras tanto, puedes seguir usando Moxi como Pasajero sin restricciones.'}
                        </p>
                        {userProfile.rejectionReason && (
                          <p className="mt-1.5 font-medium">
                            Nota: {userProfile.rejectionReason}
                          </p>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled
                      className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-slate-200 text-slate-500 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
                    >
                      <Lock className="w-4 h-4" />
                      Conectarme para recibir viajes
                    </button>

                    <button
                      type="button"
                      disabled={checkingApproval}
                      onClick={async () => {
                        setErrorMsg(null);
                        setSavedNotice(null);
                        setCheckingApproval(true);
                        try {
                          await onProfileUpdated();
                          await onPlateUpdated();
                        } catch (err) {
                          setErrorMsg(
                            err instanceof Error
                              ? err.message
                              : 'No se pudo consultar tu estado en Supabase.'
                          );
                        } finally {
                          setCheckingApproval(false);
                        }
                      }}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingApproval ? 'animate-spin' : ''}`} />
                      {checkingApproval ? 'Consultando estado en Supabase...' : 'Actualizar estado de aprobación'}
                    </button>
                  </div>
                )}

                <div className={`rounded-2xl border p-3.5 space-y-2.5 ${isNightMode ? 'bg-[#1E293B] border-[#2A3550] text-slate-200' : 'border-[#FEF08A] bg-[#FFFBEB]/75'}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className={`text-xs font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                      Vehículo para este turno ({driverVehicles.length > 0 ? driverVehicles.length : driverPlate ? 1 : 0})
                    </div>
                    <button
                      type="button"
                      onClick={openAddVehicleModal}
                      disabled={Boolean(driverPlate?.isAvailable)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#111827] text-[#FACC15] text-[11px] font-bold hover:bg-black disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Agregar Moto, Taxi o Carro</span>
                    </button>
                  </div>

                  {loadingVehicles && driverVehicles.length === 0 ? (
                    <div className="text-[11px] text-slate-500">Cargando tus vehículos...</div>
                  ) : (
                    <div className="space-y-2">
                      {(driverVehicles.length > 0
                        ? driverVehicles
                        : driverPlate
                        ? [driverPlate]
                        : []
                      ).map((v) => {
                        const vType = resolveVehicleType(v);
                        const meta = VEHICLE_TYPE_META[vType];
                        const isCurrentActive =
                          v.plate === (driverPlate?.plate || normalizePlate(userProfile.activePlate || ''));
                        const isSwitching = switchingPlate === v.plate;
                        return (
                          <div
                            key={v.plate}
                            className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5 ${
                              isCurrentActive
                                ? 'bg-white border-[#111827] shadow-xs'
                                : 'bg-white/70 border-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                                  isCurrentActive
                                    ? 'bg-[#FACC15] text-[#111827]'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {vType === 'moto' ? (
                                  <Bike className="w-4 h-4" />
                                ) : vType === 'taxi' ? (
                                  <CarTaxiFront className="w-4 h-4" />
                                ) : (
                                  <Car className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-extrabold text-[#111827]">
                                    {meta.label}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-[#111827] text-[#FACC15] font-mono-tabular text-[11px] font-bold tracking-wider">
                                    {v.plate}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-600 truncate">
                                  {v.motoBrand} {v.motoModel} · {v.motoColor}
                                </div>
                              </div>
                            </div>

                            {isCurrentActive ? (
                              <span className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                                En turno
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={Boolean(switchingPlate) || Boolean(driverPlate?.isAvailable)}
                                onClick={() => void handleSelectActiveVehicle(v.plate)}
                                className="shrink-0 min-h-[34px] px-3 py-1 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                              >
                                {isSwitching ? 'Cambiando...' : 'Usar hoy'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {driverPlate?.isAvailable && (
                    <p className="text-[11px] text-slate-500">
                      Pausa tu conexión en vía para cambiar de vehículo o agregar otro.
                    </p>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 font-medium">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setEditingVehicleInModal(false);
                    setShowVehicleDocsModal(true);
                  }}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isNightMode
                      ? 'border-[#334155] bg-[#1E293B] text-white hover:bg-[#334155]'
                      : 'border-[#FEF08A] bg-[#FFFBEB]/60 text-slate-700 hover:text-[#111827] hover:bg-[#FFFBEB]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <FileText className={`w-3.5 h-3.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`} />
                    <span>Ver mi vehículo y documentos</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    {missingDocs.length > 0 && (
                      <span className={`text-[11px] font-semibold ${isNightMode ? 'text-amber-300' : 'text-amber-700'}`}>
                        {missingDocs.length} pendiente(s)
                      </span>
                    )}
                    <ChevronRight className={`w-3.5 h-3.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-400'}`} />
                  </span>
                </button>
              </div>

              <div className={`border rounded-3xl p-5 shadow-sm space-y-3.5 transition-colors ${isNightMode ? 'bg-[#161D31] border-[#2A3550] text-slate-100' : 'bg-white border-[#FEF08A] text-slate-900'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className={`flex items-center gap-1.5 text-xs font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                      <span className="w-5 h-5 rounded-md bg-[#FACC15] text-[#111827] inline-flex items-center justify-center shrink-0">
                        <Radio className="w-3.5 h-3.5" />
                      </span>
                      <span>Radar de Demanda en Tiempo Real</span>
                    </div>
                    <h3 className={`text-sm font-bold mt-1 ${isNightMode ? 'text-amber-300' : 'text-[#111827]'}`}>
                      {demandRadar && demandRadar.totalWaitingNearby > 0
                        ? `${demandRadar.totalWaitingNearby} ${
                            demandRadar.totalWaitingNearby === 1 ? 'usuario esperando' : 'usuarios esperando'
                          } a menos de ${demandRadar.radiusKm} km`
                        : `Zonas con pasajeros activos (< ${demandRadar?.radiusKm ?? 3} km)`}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDemandRadar()}
                    disabled={loadingRadar}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                      isNightMode
                        ? 'bg-[#1E293B] border-[#2A3550] text-slate-200 hover:bg-slate-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingRadar ? 'animate-spin' : ''}`} />
                    Actualizar
                  </button>
                </div>

                {demandRadar && demandRadar.zones.length > 0 ? (
                  <div className="space-y-2">
                    {demandRadar.zones.slice(0, 6).map((zone) => {
                      const isSelected = selectedDemandZoneId === zone.zoneId;
                      const distanceText =
                        typeof zone.distanceMeters === 'number'
                          ? zone.distanceMeters < 1000
                            ? `A ~${zone.distanceMeters} m`
                            : `A ~${(zone.distanceMeters / 1000).toFixed(1)} km`
                          : 'En tu ciudad';
                      return (
                        <button
                          key={zone.zoneId}
                          type="button"
                          onClick={() =>
                            setSelectedDemandZoneId((prev) =>
                              prev === zone.zoneId ? null : zone.zoneId
                            )
                          }
                          className={`w-full text-left rounded-2xl border p-3 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                            isSelected
                              ? isNightMode
                                ? 'bg-[#FACC15]/25 border-[#FACC15] text-white'
                                : 'bg-[#FACC15]/20 border-[#111827]'
                              : isNightMode
                              ? 'bg-[#1E293B] border-[#2A3550] hover:border-[#FACC15] text-slate-100'
                              : 'bg-[#FFFBEB] border-[#FEF08A] hover:border-[#FACC15]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`text-xs font-bold truncate ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                              {zone.label}
                            </div>
                            <div className={`text-[11px] font-mono-tabular mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                              {distanceText} · Radio aprox. {zone.radiusMeters} m
                            </div>
                          </div>
                          <span className="shrink-0 min-w-[36px] h-8 px-2.5 rounded-xl bg-[#FACC15] text-[#111827] font-mono-tabular text-xs font-bold inline-flex items-center justify-center gap-1">
                            <Users className="w-3.5 h-3.5" />
                            {zone.waitingCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] px-3.5 py-3 text-xs text-slate-700">
                    No hay usuarios buscando Moxi en un radio de 3 km en este momento. Cuando un pasajero abra la pestaña <strong>Viajar</strong> con GPS activo, verás su zona iluminada aquí.
                  </div>
                )}

                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Privacidad protegida: cada punto muestra solo un radio aproximado de 150 m sin nombre, teléfono, foto ni ubicación exacta. Acércate a las zonas iluminadas para recibir solicitudes en el mapa o abordajes presenciales con escaneo de placa en la calle.
                </p>
              </div>

              {canWork && driverPlate && (
                <CommissionWalletCard
                  driverUid={userProfile.uid}
                  plateDoc={driverPlate}
                  wompiCutoffCop={wompiCutoffCop}
                  onSettled={onPlateUpdated}
                />
              )}
            </>
          ) : effectiveDriverStatus === 'BLOQUEADO_CONDUCTOR' ? (
            <div className="bg-white border border-red-200 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto lg:hidden" />
              <div className="rounded-2xl bg-red-50 border border-red-200 p-4 space-y-2">
                <div className="flex items-center gap-2 text-red-900 font-bold text-sm">
                  <XCircle className="w-5 h-5 text-red-600 shrink-0" />
                  <span>Acceso de Conductor bloqueado</span>
                </div>
                <p className="text-xs text-red-800 leading-relaxed">
                  {userProfile.rejectionReason ||
                    'El Administrador restringió tu acceso al modo Conductor. Tu perfil de Pasajero sigue ACTIVO e independiente para solicitar viajes.'}
                </p>
              </div>
              <button
                type="button"
                disabled={checkingApproval}
                onClick={async () => {
                  setCheckingApproval(true);
                  try {
                    await Promise.all([onProfileUpdated(), onPlateUpdated()]);
                  } finally {
                    setCheckingApproval(false);
                  }
                }}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingApproval ? 'animate-spin' : ''}`} />
                {checkingApproval ? 'Consultando...' : 'Actualizar estado de Conductor'}
              </button>
            </div>
          ) : (
            <div className="bg-white border border-[#FEF08A] rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto lg:hidden" />
              <div className="rounded-2xl bg-[#FFFBEB] border border-[#FACC15] p-3.5 text-xs text-[#111827] space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold">Modo Conductor: PENDIENTE DE DOCUMENTOS</span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 font-bold text-[11px]">
                    Pasajero: ACTIVO
                  </span>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Para activar el modo Conductor necesitas registrar tu moto y subir SOAT, Licencia de Conducción y Tarjeta de Propiedad. Tu cuenta de Pasajero sigue funcionando normalmente sin estos papeles.
                </p>
              </div>
              <div>
                <div className="text-xs font-bold text-[#111827] mb-1">
                  Registro y Documentos de Conductor (KYC)
                </div>
                <h2 className="font-display text-xl font-bold text-[#111827]">
                  {driverPlate ? 'Completar o actualizar moto y documentos' : 'Inscribe tu moto en Moxi'}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Tus datos y fotografías en vivo quedan visibles en el Panel Administrador para su aprobación.
                </p>
              </div>

              <form onSubmit={handleSaveMoto} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2 space-y-2">
                    <label className="block text-xs font-bold text-[#111827]">
                      Modalidad de vehículo
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                        const meta = VEHICLE_TYPE_META[typeKey];
                        const isSelected = vehicleType === typeKey;
                        return (
                          <button
                            key={typeKey}
                            type="button"
                            onClick={() => {
                              setVehicleType(typeKey);
                              setMotoBrand(meta.defaultBrand);
                              setMotoModel(meta.defaultModel);
                              setMotoColor(meta.defaultColor);
                            }}
                            className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                            }`}
                          >
                            {typeKey === 'moto' ? (
                              <Bike className="w-4 h-4 shrink-0" />
                            ) : typeKey === 'taxi' ? (
                              <CarTaxiFront className="w-4 h-4 shrink-0" />
                            ) : (
                              <Car className="w-4 h-4 shrink-0" />
                            )}
                            <span>{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="col-span-2 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="block text-xs font-bold text-[#111827]">
                        Placa del {VEHICLE_TYPE_META[vehicleType].label.toLowerCase()} (foto con reconocimiento automático)
                      </label>
                      {(!driverPlate || effectiveVerification !== 'APROBADO') && (
                        <button
                          type="button"
                          onClick={() => setManualPlateMode((prev) => !prev)}
                          className="text-[11px] font-semibold text-[#111827] underline hover:opacity-75 cursor-pointer"
                        >
                          {manualPlateMode
                            ? 'Bloquear edición manual'
                            : '¿Placa sucia o borrosa? Editar manualmente'}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setShowReadPlateModal(true);
                      }}
                      className="w-full min-h-[52px] px-4 py-3 rounded-2xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-5 h-5" />
                      {plate ? 'Volver a escanear placa con foto' : 'Escanear placa con foto'}
                    </button>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <input
                        type="text"
                        required
                        readOnly={
                          !manualPlateMode || (Boolean(driverPlate) && effectiveVerification === 'APROBADO')
                        }
                        maxLength={BLUEPRINT_LIMITS.PLATE_MAX}
                        value={plate}
                        onChange={(e) => setPlate(normalizePlate(e.target.value))}
                        placeholder={
                          manualPlateMode
                            ? 'Ej. ABC12D o ABC123'
                            : 'Se rellena al escanear la placa'
                        }
                        className={`flex-1 min-h-[44px] px-3 py-2 rounded-xl border font-mono-tabular uppercase font-bold tracking-wider text-sm text-[#111827] focus:outline-none ${
                          manualPlateMode
                            ? 'bg-white border-[#111827] focus:ring-2 focus:ring-[#FACC15]'
                            : 'bg-white border-slate-200'
                        }`}
                      />
                      {photos.plate_photo && (
                        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 shrink-0">
                          <img
                            src={photos.plate_photo}
                            alt="Evidencia de placa"
                            className="w-10 h-7 rounded object-cover border border-emerald-300"
                          />
                          <span className="text-[11px] font-semibold text-emerald-900">
                            Evidencia en kyc-documentos
                          </span>
                        </div>
                      )}
                    </div>

                    <LiveCameraCapture
                      label={`Foto de placa en vivo *${!photos.plate_photo ? ' (Falta subir)' : ''}`}
                      helperText={`Obligatoria. Guardada en kyc-documentos/{userId}/${vehicleType}/...`}
                      value={photos.plate_photo}
                      onCapture={(url) => setCapturedPhoto('plate_photo', url)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Marca *</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.BRAND_MAX}
                      value={motoBrand}
                      onChange={(e) => setMotoBrand(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Modelo *</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.MODEL_MAX}
                      value={motoModel}
                      onChange={(e) => setMotoModel(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Color *</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.COLOR_MAX}
                      value={motoColor}
                      onChange={(e) => setMotoColor(e.target.value)}
                      placeholder="Ej. Negro Mate"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div className="col-span-2 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] px-3 py-2.5 text-xs text-[#111827] flex items-center justify-between gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      Tarifa oficial ({vehicleType === 'moto' ? 'Moto' : 'Carro / Taxi'}):
                    </span>
                    <span className="font-semibold text-slate-700">
                      Administrada automáticamente por Moxi
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Contacto de emergencia
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                      value={emergencyContactName}
                      onChange={(e) => setEmergencyContactName(e.target.value)}
                      placeholder="Ej. María Mendoza"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Tel. emergencia
                    </label>
                    <input
                      type="tel"
                      required
                      maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value)}
                      placeholder="Ej. 3009876543"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 space-y-3">
                  <div className="text-xs font-bold text-[#111827]">
                    {loadingPhotos
                      ? 'Cargando capturas previas...'
                      : 'Documentos con cámara en vivo (sube los que tengas disponibles)'}
                  </div>

                  <LiveCameraCapture
                    label={`Foto de perfil en vivo${!photos.profile_live ? ' (Falta subir)' : ''}`}
                    helperText="Captúrala directamente con tu cámara."
                    defaultFacing="user"
                    value={photos.profile_live}
                    onCapture={(url) => setCapturedPhoto('profile_live', url)}
                  />
                  <LiveCameraCapture
                    label={`Cédula de Ciudadanía (Frente)${!photos.cedula_front ? ' (Falta subir)' : ''}`}
                    helperText="Cara frontal de tu cédula."
                    value={photos.cedula_front}
                    onCapture={(url) => setCapturedPhoto('cedula_front', url)}
                  />
                  <LiveCameraCapture
                    label={`Cédula de Ciudadanía (Reverso)${!photos.cedula_back ? ' (Falta subir)' : ''}`}
                    helperText="Respaldo de tu cédula."
                    value={photos.cedula_back}
                    onCapture={(url) => setCapturedPhoto('cedula_back', url)}
                  />
                  <div className="space-y-2">
                    <LiveCameraCapture
                      label={`Foto de la Licencia de Conducción (Pase) *${!photos.driver_license ? ' (Falta subir)' : ''}`}
                      helperText="Obligatoria. Categoría vigente y legible."
                      value={photos.driver_license}
                      onCapture={(url) => setCapturedPhoto('driver_license', url)}
                    />
                    <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#111827]">
                        Fecha de vencimiento de la licencia (Pase) *
                      </label>
                      <input
                        type="date"
                        required
                        value={licenseExpiry}
                        onChange={(e) => setLicenseExpiry(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                      {licenseExpiry && (() => {
                        const status = evaluateLicenseExpiration(licenseExpiry);
                        return (
                          <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                            {status.label}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                    <label className="block text-[11px] font-bold text-[#111827]">
                      Fecha de vencimiento del SOAT *
                    </label>
                    <input
                      type="date"
                      required
                      value={soatVencimiento}
                      onChange={(e) => setSoatVencimiento(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {soatVencimiento && (() => {
                      const status = evaluateDocumentExpiration(soatVencimiento, 'SOAT');
                      return (
                        <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                          {status.label}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                    <label className="block text-[11px] font-bold text-[#111827]">
                      Fecha de vencimiento Revisión Tecnomecánica *
                    </label>
                    <input
                      type="date"
                      required
                      value={tecnomecanicaVencimiento}
                      onChange={(e) => setTecnomecanicaVencimiento(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {tecnomecanicaVencimiento && (() => {
                      const status = evaluateDocumentExpiration(tecnomecanicaVencimiento, 'Tecnomecánica');
                      return (
                        <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                          {status.label}
                        </div>
                      );
                    })()}
                  </div>
                  <LiveCameraCapture
                    label={`Foto del vehículo / moto *${!photos.vehicle_photo ? ' (Falta subir)' : ''}`}
                    helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                    value={photos.vehicle_photo}
                    onCapture={(url) => setCapturedPhoto('vehicle_photo', url)}
                  />
                  <LiveCameraCapture
                    label={`Tarjeta de Propiedad *${!photos.property_card ? ' (Falta subir)' : ''}`}
                    helperText="Obligatoria. Licencia de tránsito del vehículo."
                    value={photos.property_card}
                    onCapture={(url) => setCapturedPhoto('property_card', url)}
                  />
                  <LiveCameraCapture
                    label={`Selfie sosteniendo cédula (Prueba de vida)${!photos.selfie_with_id ? ' (Falta subir)' : ''}`}
                    helperText="Rostro y cédula visibles en vivo."
                    defaultFacing="user"
                    value={photos.selfie_with_id}
                    onCapture={(url) => setCapturedPhoto('selfie_with_id', url)}
                  />
                </div>

                {errorMsg && <p className="text-xs text-red-600 font-medium">{errorMsg}</p>}

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 min-h-[48px] px-4 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {saving ? 'Guardando...' : 'Guardar y enviar a revisión'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      {showVehicleDocsModal && hasSubmittedVehicle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="vehicle-docs-modal-title"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
        >
          <div className="bg-white border border-[#FEF08A] rounded-3xl max-w-xl w-full max-h-[92vh] max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 sm:px-6 pt-5 pb-3.5 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0 bg-white">
              <div>
                <h2
                  id="vehicle-docs-modal-title"
                  className="font-display text-xl font-bold text-[#111827]"
                >
                  Mi vehículo y documentos
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Consulta tu placa registrada, documentos cargados o sube algún papel pendiente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowVehicleDocsModal(false);
                  setEditingVehicleInModal(false);
                  setErrorMsg(null);
                }}
                className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="Cerrar ventana"
              >
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>

            <form
              ref={vehicleDocsFormRef}
              onSubmit={handleSaveMoto}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 pb-10 space-y-4"
            >
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
                >
                  {errorMsg}
                </div>
              )}
              {!editingVehicleInModal ? (
                <div className="rounded-2xl bg-[#111827] text-white p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] text-slate-400 mb-1">Placa registrada</div>
                      <div className="inline-block px-3.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] font-mono-tabular text-xl font-bold tracking-[0.18em]">
                        {driverPlate?.plate || normalizePlate(userProfile.activePlate || '') || plate}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-400">Estado</div>
                      <div className="text-xs font-mono-tabular font-bold text-white mt-0.5">
                        {verificationLabel}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10 text-xs">
                    <div>
                      <span className="text-slate-400">
                        {VEHICLE_TYPE_META[resolveVehicleType(driverPlate)].label}:{' '}
                      </span>
                      <span className="font-medium text-white">
                        {driverPlate?.motoBrand || motoBrand} {driverPlate?.motoModel || motoModel} ({driverPlate?.motoColor || motoColor})
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400">Tarifa: </span>
                      <span className="font-semibold text-white">Protegida por Moxi</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(() => {
                      const soatStatus = evaluateDocumentExpiration(
                        soatVencimiento || driverPlate?.soatVencimiento,
                        'SOAT'
                      );
                      const tecStatus = evaluateDocumentExpiration(
                        tecnomecanicaVencimiento || driverPlate?.tecnomecanicaVencimiento,
                        'Tecnomecánica'
                      );
                      return (
                        <>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${soatStatus.badgeClass}`}>
                            {soatStatus.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${tecStatus.badgeClass}`}>
                            {tecStatus.label}
                          </span>
                        </>
                      );
                    })()}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingVehicleInModal(true)}
                      className="flex-1 min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      Editar datos del vehículo
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(driverPlate?.isAvailable)}
                      onClick={() => {
                        setShowVehicleDocsModal(false);
                        openAddVehicleModal();
                      }}
                      className="flex-1 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      Agregar Moto / Taxi / Carro
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#111827]">
                      Editar datos del vehículo
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingVehicleInModal(false)}
                      className="text-xs font-semibold text-[#111827] underline hover:opacity-75 cursor-pointer"
                    >
                      Ver resumen
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                      const meta = VEHICLE_TYPE_META[typeKey];
                      const isSelected = vehicleType === typeKey;
                      return (
                        <button
                          key={typeKey}
                          type="button"
                          onClick={() => setVehicleType(typeKey)}
                          className={`min-h-[38px] px-2 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                          }`}
                        >
                          {typeKey === 'moto' ? (
                            <Bike className="w-3.5 h-3.5 shrink-0" />
                          ) : typeKey === 'taxi' ? (
                            <CarTaxiFront className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Car className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{meta.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <label className="block text-xs font-bold text-[#111827]">
                          Placa del {VEHICLE_TYPE_META[vehicleType].label.toLowerCase()}
                        </label>
                        {effectiveVerification !== 'APROBADO' && (
                          <button
                            type="button"
                            onClick={() => setManualPlateMode((prev) => !prev)}
                            className="text-[11px] font-semibold text-[#111827] underline hover:opacity-75 cursor-pointer"
                          >
                            {manualPlateMode
                              ? 'Bloquear edición manual'
                              : '¿Placa sucia o borrosa? Editar manualmente'}
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setShowReadPlateModal(true);
                        }}
                        className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] text-xs sm:text-sm font-bold hover:bg-[#EAB308] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        Volver a escanear placa con foto
                      </button>

                      <input
                        type="text"
                        required
                        readOnly={!manualPlateMode || effectiveVerification === 'APROBADO'}
                        maxLength={BLUEPRINT_LIMITS.PLATE_MAX}
                        value={plate}
                        onChange={(e) => setPlate(normalizePlate(e.target.value))}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular uppercase font-bold tracking-wider text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Marca</label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.BRAND_MAX}
                        value={motoBrand}
                        onChange={(e) => setMotoBrand(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Modelo</label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.MODEL_MAX}
                        value={motoModel}
                        onChange={(e) => setMotoModel(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Color</label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.COLOR_MAX}
                        value={motoColor}
                        onChange={(e) => setMotoColor(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Tarifa oficial Moxi
                      </label>
                      <div className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#FEF08A] bg-white text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>Administrada por Moxi</span>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Contacto emergencia
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                        value={emergencyContactName}
                        onChange={(e) => setEmergencyContactName(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Tel. emergencia
                      </label>
                      <input
                        type="tel"
                        required
                        maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                        value={emergencyContactPhone}
                        onChange={(e) => setEmergencyContactPhone(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Documentos cargados y pendientes
                  </h3>
                  <span className="text-xs font-mono-tabular font-semibold text-slate-600">
                    {loadingPhotos
                      ? 'Cargando...'
                      : `${DRIVER_KYC_DOC_ORDER.length - missingDocs.length}/${DRIVER_KYC_DOC_ORDER.length} cargados`}
                  </span>
                </div>

                {missingDocs.length > 0 && (
                  <div className="rounded-2xl bg-orange-50 border border-orange-200 p-3 text-xs text-orange-900">
                    <strong>Pendientes: </strong>
                    {missingDocs.map((d) => KYC_DOC_LABELS[d]).join(', ')}. Captúralos abajo con la cámara en vivo y se actualizarán al instante.
                  </div>
                )}

                {savedNotice && (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-semibold text-emerald-900">
                    {savedNotice}
                  </div>
                )}

                <div className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 ${
                  pendingReviewDocs.includes('plate_photo')
                    ? 'border-orange-300 bg-orange-50/80 ring-1 ring-orange-200'
                    : 'border-emerald-200 bg-emerald-50/70'
                }`}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative shrink-0">
                      {photos.plate_photo ? (
                        <img
                          src={photos.plate_photo}
                          alt="Evidencia de placa"
                          className="w-12 h-9 rounded-lg object-cover border border-emerald-300"
                        />
                      ) : (
                        <div className="w-12 h-9 rounded-lg border border-dashed border-orange-300 bg-orange-50 flex items-center justify-center">
                          <Camera className="w-4 h-4 text-orange-600" />
                        </div>
                      )}
                      {pendingReviewDocs.includes('plate_photo') && (
                        <span className="absolute -top-1.5 -right-1.5 px-1 py-0.2 rounded bg-orange-500 text-white font-bold text-[8px] shadow-xs">
                          En revisión
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-emerald-950 truncate">
                        Foto de placa (kyc-documentos)
                      </div>
                      {pendingReviewDocs.includes('plate_photo') ? (
                        <div className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-900">
                          <Clock className="w-3 h-3 text-orange-700" />
                          <span>Cambio en revisión por el administrador</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-emerald-800">
                          {replacingDoc === 'plate_photo'
                            ? 'Actualizando en Supabase Storage...'
                            : photos.plate_photo
                            ? 'Cargado en Supabase Storage'
                            : 'Pendiente por capturar'}
                        </div>
                      )}
                    </div>
                  </div>
                  {(!photos.plate_photo || missingDocs.includes('plate_photo') || effectiveVerification === 'RECHAZADO') && (
                    <button
                      type="button"
                      disabled={replacingDoc === 'plate_photo'}
                      onClick={() => setShowReadPlateModal(true)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-[#FFFBEB] text-xs font-semibold text-[#111827] hover:bg-[#FEF08A] cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {photos.plate_photo ? 'Cambiar / Volver a tomar foto' : 'Tomar foto de placa'}
                    </button>
                  )}
                </div>

                <div className="space-y-3">
                  <LiveCameraCapture
                    label={`Foto de perfil en vivo${!photos.profile_live ? ' (Pendiente)' : ''}`}
                    helperText="Captúrala directamente con tu cámara."
                    defaultFacing="user"
                    value={photos.profile_live}
                    allowReplace={!photos.profile_live || missingDocs.includes('profile_live') || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'profile_live'}
                    underReview={pendingReviewDocs.includes('profile_live')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('profile_live') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('profile_live', url)}
                  />
                  <LiveCameraCapture
                    label={`Cédula de Ciudadanía (Frente)${!photos.cedula_front ? ' (Pendiente)' : ''}`}
                    helperText="Cara frontal de tu cédula."
                    value={photos.cedula_front}
                    allowReplace={!photos.cedula_front || missingDocs.includes('cedula_front') || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'cedula_front'}
                    underReview={pendingReviewDocs.includes('cedula_front')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('cedula_front') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('cedula_front', url)}
                  />
                  <LiveCameraCapture
                    label={`Cédula de Ciudadanía (Reverso)${!photos.cedula_back ? ' (Pendiente)' : ''}`}
                    helperText="Respaldo de tu cédula."
                    value={photos.cedula_back}
                    allowReplace={!photos.cedula_back || missingDocs.includes('cedula_back') || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'cedula_back'}
                    underReview={pendingReviewDocs.includes('cedula_back')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('cedula_back') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('cedula_back', url)}
                  />
                  <div className="space-y-2">
                    <LiveCameraCapture
                      label={`Foto de la Licencia de Conducción (Pase) *${!photos.driver_license ? ' (Pendiente)' : ''}`}
                      helperText="Obligatoria. Categoría vigente y legible."
                      value={photos.driver_license}
                      allowReplace={
                        !photos.driver_license ||
                        missingDocs.includes('driver_license') ||
                        effectiveVerification === 'RECHAZADO' ||
                        evaluateLicenseExpiration(licenseExpiry || driverPlate?.licenciaVencimiento).state !== 'active'
                      }
                      busy={replacingDoc === 'driver_license'}
                      underReview={pendingReviewDocs.includes('driver_license')}
                      reviewBadgeText="Cambio en revisión por el administrador"
                      statusText={pendingReviewDocs.includes('driver_license') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                      onCapture={(url) => void handleImmediatePhotoReplace('driver_license', url)}
                    />
                    <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#111827]">
                        Fecha de vencimiento de la licencia (Pase) *
                      </label>
                      <input
                        type="date"
                        required
                        value={licenseExpiry}
                        onChange={(e) => setLicenseExpiry(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                      {(() => {
                        const status = evaluateLicenseExpiration(licenseExpiry || driverPlate?.licenciaVencimiento);
                        return (
                          <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                            {status.label}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#111827]">
                        Vencimiento SOAT *
                      </label>
                      <input
                        type="date"
                        required
                        value={soatVencimiento}
                        onChange={(e) => setSoatVencimiento(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827]"
                      />
                      {(() => {
                        const s = evaluateDocumentExpiration(
                          soatVencimiento || driverPlate?.soatVencimiento,
                          'SOAT'
                        );
                        return (
                          <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${s.badgeClass}`}>
                            {s.label}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                      <label className="block text-[11px] font-bold text-[#111827]">
                        Vencimiento Tecnomecánica *
                      </label>
                      <input
                        type="date"
                        required
                        value={tecnomecanicaVencimiento}
                        onChange={(e) => setTecnomecanicaVencimiento(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827]"
                      />
                      {(() => {
                        const s = evaluateDocumentExpiration(
                          tecnomecanicaVencimiento || driverPlate?.tecnomecanicaVencimiento,
                          'Tecnomecánica'
                        );
                        return (
                          <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${s.badgeClass}`}>
                            {s.label}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  <LiveCameraCapture
                    label={`Foto del vehículo / moto *${!photos.vehicle_photo ? ' (Pendiente)' : ''}`}
                    helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                    value={photos.vehicle_photo}
                    allowReplace={!photos.vehicle_photo || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'vehicle_photo'}
                    underReview={pendingReviewDocs.includes('vehicle_photo')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('vehicle_photo') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('vehicle_photo', url)}
                  />
                  <LiveCameraCapture
                    label={`Tarjeta de Propiedad *${!photos.property_card ? ' (Pendiente)' : ''}`}
                    helperText="Obligatoria. Licencia de tránsito del vehículo."
                    value={photos.property_card}
                    allowReplace={!photos.property_card || missingDocs.includes('property_card') || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'property_card'}
                    underReview={pendingReviewDocs.includes('property_card')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('property_card') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('property_card', url)}
                  />
                  <LiveCameraCapture
                    label={`Selfie sosteniendo cédula${!photos.selfie_with_id ? ' (Pendiente)' : ''}`}
                    helperText="Rostro y cédula visibles en vivo."
                    defaultFacing="user"
                    value={photos.selfie_with_id}
                    allowReplace={!photos.selfie_with_id || missingDocs.includes('selfie_with_id') || effectiveVerification === 'RECHAZADO'}
                    busy={replacingDoc === 'selfie_with_id'}
                    underReview={pendingReviewDocs.includes('selfie_with_id')}
                    reviewBadgeText="Cambio en revisión por el administrador"
                    statusText={pendingReviewDocs.includes('selfie_with_id') ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                    onCapture={(url) => void handleImmediatePhotoReplace('selfie_with_id', url)}
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
                >
                  {errorMsg}
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 min-h-[48px] px-4 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving ? 'Guardando...' : 'Guardar cambios'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowVehicleDocsModal(false);
                    setEditingVehicleInModal(false);
                  }}
                  className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAddVehicleModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-vehicle-modal-title"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
        >
          <div className="bg-white border border-[#FEF08A] rounded-3xl max-w-lg w-full max-h-[92vh] max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 pt-5 pb-3.5 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0 bg-white">
              <div>
                <h2
                  id="add-vehicle-modal-title"
                  className="font-display text-lg font-bold text-[#111827]"
                >
                  Agregar Moto, Taxi o Carro
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Registra un vehículo adicional en tu cuenta para alternar según tu turno.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddVehicleModal(false)}
                className="min-w-[38px] min-h-[38px] rounded-xl hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="Cerrar ventana"
              >
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>

            <form
              ref={addVehicleFormRef}
              onSubmit={handleRegisterNewVehicle}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4"
            >
              {newVehicleError && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
                >
                  {newVehicleError}
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-[#111827] mb-2">
                  Tipo de vehículo
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                    const meta = VEHICLE_TYPE_META[typeKey];
                    const isSelected = newVehicleType === typeKey;
                    return (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => {
                          setNewVehicleType(typeKey);
                          setNewVehicleBrand(meta.defaultBrand);
                          setNewVehicleModel(meta.defaultModel);
                          setNewVehicleColor(meta.defaultColor);
                        }}
                        className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                        }`}
                      >
                        {typeKey === 'moto' ? (
                          <Bike className="w-4 h-4 shrink-0" />
                        ) : typeKey === 'taxi' ? (
                          <CarTaxiFront className="w-4 h-4 shrink-0" />
                        ) : (
                          <Car className="w-4 h-4 shrink-0" />
                        )}
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-bold text-[#111827]">
                    Placa del {VEHICLE_TYPE_META[newVehicleType].label.toLowerCase()} (6 caracteres)
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewManualPlateMode((prev) => !prev)}
                    className="text-[11px] font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                  >
                    {newManualPlateMode ? 'Bloquear manual' : '¿Escribir placa manualmente?'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setNewVehicleError(null);
                    setShowNewPlateScanner(true);
                  }}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  {newVehiclePlate ? 'Volver a escanear placa con foto' : 'Escanear placa con cámara'}
                </button>

                <input
                  type="text"
                  required
                  readOnly={!newManualPlateMode}
                  maxLength={6}
                  value={newVehiclePlate}
                  onChange={(e) => setNewVehiclePlate(normalizePlate(e.target.value))}
                  placeholder={
                    newManualPlateMode
                      ? VEHICLE_TYPE_META[newVehicleType].plateHint
                      : 'Se rellena al escanear o habilita escritura manual'
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular uppercase font-bold tracking-[0.16em] text-sm text-[#111827]"
                />

                <LiveCameraCapture
                  label="Foto de placa en vivo *"
                  helperText={`Obligatoria. Guardada en kyc-documentos/{userId}/${newVehicleType}/...`}
                  value={newVehiclePhotos.plate_photo}
                  onCapture={(url) =>
                    setNewVehiclePhotos((prev) => ({ ...prev, plate_photo: url }))
                  }
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Marca *</label>
                  <input
                    type="text"
                    required
                    value={newVehicleBrand}
                    onChange={(e) => setNewVehicleBrand(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Modelo *</label>
                  <input
                    type="text"
                    required
                    value={newVehicleModel}
                    onChange={(e) => setNewVehicleModel(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Color *</label>
                  <input
                    type="text"
                    required
                    value={newVehicleColor}
                    onChange={(e) => setNewVehicleColor(e.target.value)}
                    placeholder="Ej. Blanco"
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <LiveCameraCapture
                  label="Foto del vehículo / moto *"
                  helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                  value={newVehiclePhotos.vehicle_photo}
                  onCapture={(url) =>
                    setNewVehiclePhotos((prev) => ({ ...prev, vehicle_photo: url }))
                  }
                />
                <LiveCameraCapture
                  label="Tarjeta de Propiedad *"
                  helperText="Obligatoria. Licencia de tránsito del vehículo."
                  value={newVehiclePhotos.property_card}
                  onCapture={(url) =>
                    setNewVehiclePhotos((prev) => ({ ...prev, property_card: url }))
                  }
                />
                <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3 space-y-2">
                  <div>
                    <label className="block text-[11px] font-bold text-[#111827] mb-1">
                      Vencimiento SOAT *
                    </label>
                    <input
                      type="date"
                      required
                      value={newVehicleSoatExpiry}
                      onChange={(e) => setNewVehicleSoatExpiry(e.target.value)}
                      className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827]"
                    />
                    {newVehicleSoatExpiry && (() => {
                      const st = evaluateDocumentExpiration(newVehicleSoatExpiry, 'SOAT');
                      return (
                        <div className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                          {st.label}
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#111827] mb-1">
                      Vencimiento Tecnomecánica *
                    </label>
                    <input
                      type="date"
                      required
                      value={newVehicleTecnoExpiry}
                      onChange={(e) => setNewVehicleTecnoExpiry(e.target.value)}
                      className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827]"
                    />
                    {newVehicleTecnoExpiry && (() => {
                      const st = evaluateDocumentExpiration(newVehicleTecnoExpiry, 'Tecnomecánica');
                      return (
                        <div className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                          {st.label}
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#111827] mb-1">
                      Vencimiento Licencia (Pase) *
                    </label>
                    <input
                      type="date"
                      required
                      value={newVehicleLicenseExpiry}
                      onChange={(e) => setNewVehicleLicenseExpiry(e.target.value)}
                      className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827]"
                    />
                    {newVehicleLicenseExpiry && (() => {
                      const st = evaluateLicenseExpiration(newVehicleLicenseExpiry);
                      return (
                        <div className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                          {st.label}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {newVehicleError && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
                >
                  {newVehicleError}
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={savingNewVehicle}
                  className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {savingNewVehicle ? 'Guardando vehículo...' : 'Guardar y activar'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddVehicleModal(false)}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNewPlateScanner && (
        <LivePlateCameraModal
          mode="read-fill"
          onClose={() => setShowNewPlateScanner(false)}
          onPlateRead={(detectedPlate, imageDataUrl) => {
            setNewVehiclePlate(normalizePlate(detectedPlate));
            setNewVehiclePhotos((prev) => ({ ...prev, plate_photo: imageDataUrl }));
            setShowNewPlateScanner(false);
          }}
        />
      )}

      {showVerifyPlateModal && driverPlate && (
        <LivePlateCameraModal
          mode="verify-connect"
          expectedPlate={driverPlate.plate}
          onClose={() => setShowVerifyPlateModal(false)}
          onVerifiedConnect={async (_vehicle, detectedPlate) => {
            setShowVerifyPlateModal(false);
            setVerifiedOnlineOverride(true);
            setPlateScanNotice(
              `Placa ${detectedPlate} verificada con cámara en vivo. Estado actual: DISPONIBLE en el mapa.`
            );
            void syncDriverVehicleLocation(null, true);
            await onPlateUpdated();
          }}
        />
      )}

      {showReadPlateModal && (
        <LivePlateCameraModal
          mode="read-fill"
          onClose={() => setShowReadPlateModal(false)}
          onPlateRead={(detectedPlate, imageDataUrl) => {
            if (!driverPlate || effectiveVerification !== 'APROBADO') {
              setPlate(normalizePlate(detectedPlate));
            }
            setShowReadPlateModal(false);
            if (showVehicleDocsModal) {
              void handleImmediatePhotoReplace('plate_photo', imageDataUrl);
            } else {
              setCapturedPhoto('plate_photo', imageDataUrl);
            }
          }}
        />
      )}

      <UserReputationModal
        target={reputationTarget}
        onClose={() => setReputationTarget(null)}
      />
    </section>
  );
}
