import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Bike,
  Camera,
  Car,
  CarTaxiFront,
  Check,
  ChevronRight,
  Clock,
  Compass,
  Crosshair,
  FileText,
  Flag,
  Keyboard,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  calculateRouteFareRange,
  calculateStreetPickupFare,
  DEFAULT_OFFICIAL_TARIFF,
  formatCop,
  getBogotaSurchargeStatus,
  getReliabilitySemaphore,
  getTariffForVehicle,
  isLowRatingBlocked,
  isPassengerAllowed,
  type MotorcyclePlate,
  normalizePlate,
  type OfficialTariffConfig,
  resolveVehicleType,
  type RideSession,
  STREET_PICKUP_TARIFF,
  type UserProfile,
  VEHICLE_TYPE_META,
  type VehicleType,
} from '../types/motoya';
import {
  fetchOfficialTariff,
  getBrowserSupabaseClient,
  getPlateByCode,
  listAvailablePlates,
  requestMapRide,
  updatePassengerPresence,
} from '../lib/supabaseService';
import {
  fetchOsrmStreetRoute,
  type OsmLatLng,
  type OsmPlaceSuggestion,
  type OsrmRouteResult,
  resolveCityDefaultCenter,
  reverseGeocodeColombia,
  searchColombiaAddresses,
} from '../lib/osmRoutingService';
import { useContinuousGps } from '../lib/useContinuousGps';
import { CityMapBackdrop } from './CityMapBackdrop';
import { GpsStatusIndicator } from './GpsStatusIndicator';
import { LicensePlateInput } from './LicensePlateInput';
import { LivePlateCameraModal } from './LivePlateCameraModal';
import { CompletedReceipt, LiveTaximeter } from './LiveTaximeter';
import { ReliabilityNameTag } from './ReliabilityBadge';
import {
  formatTrustBadgeText,
  type ReputationTargetPreview,
  UserReputationModal,
} from './UserReputationModal';

const FALLBACK_DRIVER_IMG = '/src/assets/images/driver_avatar_helmet_1796698232506.jpg';

type PassengerServiceMode = 'chooser' | 'street' | 'map';

interface PassengerConsoleProps {
  userProfile: UserProfile;
  activeRide: RideSession | null;
  recentCompletedRide: RideSession | null;
  alreadyRated: boolean;
  onRefreshProfile?: () => Promise<void>;
  onOpenProfile?: () => void;
  onStartRide: (plateDoc: MotorcyclePlate, pickupNote: string) => Promise<void>;
  onMapRideCreated?: (ride: RideSession) => void;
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
  hasBlockingRating?: boolean;
  isNightMode?: boolean;
}

function formatDistanceText(meters?: number | null): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return 'En tu zona';
  if (meters < 1000) return `A ${Math.max(10, Math.round(meters))} m`;
  return `A ${(meters / 1000).toFixed(1)} km`;
}

export function PassengerConsole({
  userProfile,
  activeRide,
  recentCompletedRide,
  alreadyRated,
  onRefreshProfile,
  onOpenProfile,
  onStartRide,
  onMapRideCreated,
  onFinishRide,
  onCancelRide,
  onSubmitRating,
  onDismissReceipt,
  onRideUpdated,
  hasBlockingRating = false,
  isNightMode = false,
}: PassengerConsoleProps) {
  const [serviceMode, setServiceMode] = useState<PassengerServiceMode>('chooser');
  const [checkingApproval, setCheckingApproval] = useState<boolean>(false);

  // Street Taxi state
  const [plateInput, setPlateInput] = useState<string>('');
  const [pickupNote, setPickupNote] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'efectivo' | 'digital'>('efectivo');
  const [lookupError, setLookupError] = useState<{ title: string; detail?: string } | null>(null);
  const [startingRide, setStartingRide] = useState<boolean>(false);
  const [showLiveCamera, setShowLiveCamera] = useState<boolean>(false);
  const [showManualInput, setShowManualInput] = useState<boolean>(false);

  // Map Dispatch state
  const gps = useContinuousGps({ enabled: true });
  const passengerCoords = useMemo(
    () =>
      gps.coords
        ? {
            lat: gps.coords.lat,
            lng: gps.coords.lng,
            headingDegrees: gps.coords.headingDegrees,
          }
        : null,
    [gps.coords?.lat, gps.coords?.lng, gps.coords?.headingDegrees]
  );
  const passengerCoordsRef = useRef<{ lat: number; lng: number } | null>(passengerCoords);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const shareFeedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shareFeedbackTimerRef.current) {
        window.clearTimeout(shareFeedbackTimerRef.current);
      }
    };
  }, []);

  const showShareToast = useCallback((message: string) => {
    setShareFeedback(message);
    if (shareFeedbackTimerRef.current) {
      window.clearTimeout(shareFeedbackTimerRef.current);
    }
    shareFeedbackTimerRef.current = window.setTimeout(() => {
      setShareFeedback(null);
    }, 3500);
  }, []);

  const handleShareActiveRide = useCallback(async () => {
    if (!activeRide) return;
    const destLat = activeRide.destinationLat;
    const destLng = activeRide.destinationLng;
    const hasDestCoords =
      typeof destLat === 'number' &&
      Number.isFinite(destLat) &&
      typeof destLng === 'number' &&
      Number.isFinite(destLng);
    const currentLat =
      passengerCoordsRef.current?.lat ??
      activeRide.gpsLock?.driverLat ??
      activeRide.gpsInicioLat ??
      activeRide.pickupLat ??
      null;
    const currentLng =
      passengerCoordsRef.current?.lng ??
      activeRide.gpsLock?.driverLng ??
      activeRide.gpsInicioLng ??
      activeRide.pickupLng ??
      null;
    const fromParam =
      typeof currentLat === 'number' &&
      Number.isFinite(currentLat) &&
      typeof currentLng === 'number' &&
      Number.isFinite(currentLng)
        ? `&from=${currentLat},${currentLng}`
        : '';
    const wazeUrl = hasDestCoords ? `https://waze.com/ul?ll=${destLat},${destLng}${fromParam}` : '';
    const hasCurrentCoords =
      typeof currentLat === 'number' &&
      Number.isFinite(currentLat) &&
      typeof currentLng === 'number' &&
      Number.isFinite(currentLng);

    const vehicleDesc = [activeRide.motoBrand, activeRide.motoModel, activeRide.motoColor]
      .filter(Boolean)
      .join(' ');
    const lines = [
      'Estoy en un viaje con Moxi:',
      `Conductor: ${activeRide.driverName}`,
      `Vehículo: ${vehicleDesc || 'Moxi'} · Placa ${activeRide.plate}`,
      `Destino: ${activeRide.destinationLabel || 'Destino trazado en el mapa'}`,
      hasCurrentCoords
        ? `Ubicación actual: ${currentLat!.toFixed(5)}, ${currentLng!.toFixed(5)}`
        : null,
      wazeUrl ? `Ver recorrido en Waze: ${wazeUrl}` : null,
    ].filter(Boolean);
    const shareText = lines.join('\n');

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Mi viaje Moxi · Placa ${activeRide.plate}`,
          text: shareText,
          ...(wazeUrl ? { url: wazeUrl } : {}),
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareText);
        showShareToast('Enlace y datos del viaje copiados al portapapeles.');
        return;
      } catch {
        // Fallback failed
      }
    }
    showShareToast('No se pudo compartir automáticamente en este navegador.');
  }, [activeRide, showShareToast]);
  const lastPresenceSyncMsRef = useRef<number>(0);
  const [availablePlates, setAvailablePlates] = useState<MotorcyclePlate[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [originInput, setOriginInput] = useState<string>('');
  const [originCoords, setOriginCoords] = useState<OsmLatLng | null>(null);
  const [originSuggestions, setOriginSuggestions] = useState<OsmPlaceSuggestion[]>([]);
  const [searchingOrigin, setSearchingOrigin] = useState<boolean>(false);
  const [originDropdownOpen, setOriginDropdownOpen] = useState<boolean>(false);
  const originUserEditedRef = useRef<boolean>(false);

  const [destinationInput, setDestinationInput] = useState<string>('');
  const [destinationCoords, setDestinationCoords] = useState<OsmLatLng | null>(null);
  const [destinationSuggestions, setDestinationSuggestions] = useState<OsmPlaceSuggestion[]>([]);
  const [searchingDestination, setSearchingDestination] = useState<boolean>(false);
  const [destinationDropdownOpen, setDestinationDropdownOpen] = useState<boolean>(false);

  const [activePinTarget, setActivePinTarget] = useState<'origin' | 'destination'>('destination');
  const [osrmRoute, setOsrmRoute] = useState<OsrmRouteResult | null>(null);
  const [loadingRoute, setLoadingRoute] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [selectedVehicleType, setSelectedVehicleType] = useState<VehicleType>('moto');
  const [selectedMapPlate, setSelectedMapPlate] = useState<string>('');
  const [mapError, setMapError] = useState<string | null>(null);
  const [requestingMapRide, setRequestingMapRide] = useState<boolean>(false);
  const [streetPreviewDriver, setStreetPreviewDriver] = useState<MotorcyclePlate | null>(null);
  const [reputationTarget, setReputationTarget] = useState<ReputationTargetPreview | null>(null);
  const [officialTariff, setOfficialTariff] = useState<OfficialTariffConfig>(DEFAULT_OFFICIAL_TARIFF);

  const isSuspendedByLowRating = isLowRatingBlocked(userProfile);
  const canPassengerRide =
    !isSuspendedByLowRating &&
    isPassengerAllowed({
      passengerStatus: userProfile.passengerStatus,
      accountStatus: userProfile.accountStatus,
      role: userProfile.role,
    });

  const handleRefreshApproval = async () => {
    if (!onRefreshProfile) return;
    setCheckingApproval(true);
    try {
      await onRefreshProfile();
    } finally {
      setCheckingApproval(false);
    }
  };

  useEffect(() => {
    let active = true;
    void fetchOfficialTariff()
      .then((t) => {
        if (active) setOfficialTariff(t);
      })
      .catch(() => {
        // Keep default fallback on transient fetch error
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const clean = normalizePlate(plateInput);
    if (serviceMode !== 'street' || clean.length < 6) {
      setStreetPreviewDriver(null);
      return;
    }
    let cancelled = false;
    void getPlateByCode(clean)
      .then((doc) => {
        if (!cancelled) {
          setStreetPreviewDriver(
            doc && doc.verificationStatus === 'APROBADO' ? doc : null
          );
        }
      })
      .catch(() => {
        if (!cancelled) setStreetPreviewDriver(null);
      });
    return () => {
      cancelled = true;
    };
  }, [serviceMode, plateInput]);

  useEffect(() => {
    passengerCoordsRef.current = passengerCoords;
  }, [passengerCoords]);

  const loadPlates = useCallback(async (coords?: { lat: number; lng: number } | null) => {
    setLoadingList(true);
    try {
      const targetCoords = coords ?? passengerCoordsRef.current;
      const list = await listAvailablePlates(
        40,
        targetCoords?.lat ?? null,
        targetCoords?.lng ?? null,
        null,
        4000
      );
      setAvailablePlates(list);
    } catch {
      // Keep last list on transient error
    } finally {
      setLoadingList(false);
    }
  }, []);

  const hasGpsFix = Boolean(passengerCoords);

  useEffect(() => {
    void loadPlates(passengerCoordsRef.current);
  }, [hasGpsFix, loadPlates]);

  // Subscribe via Supabase Realtime for nearby DISPONIBLE vehicles (replaces 6s polling)
  useEffect(() => {
    if (activeRide || serviceMode !== 'map') return;
    let disposed = false;
    let activeChannel: any = null;
    let activeSb: any = null;
    let debounceTimer: number | null = null;

    const scheduleReload = () => {
      if (debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void loadPlates(passengerCoordsRef.current);
      }, 2_000);
    };

    const handleResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void loadPlates(passengerCoordsRef.current);
      }
    };
    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    void getBrowserSupabaseClient().then((sb) => {
      if (disposed || !sb) return;
      activeSb = sb;
      activeChannel = sb
        .channel(`moxi-vehiculos-map-${userProfile.uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'vehiculos_documentos' },
          () => {
            if (document.visibilityState === 'visible') {
              scheduleReload();
            }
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
  }, [activeRide, serviceMode, loadPlates, userProfile.uid]);

  // Anonymous passenger presence heartbeat every 30s (buscando_moto = true while in 'Viajar' with GPS)
  const shouldBroadcastPassengerPresence =
    !activeRide &&
    canPassengerRide &&
    Boolean(passengerCoords) &&
    (userProfile.role === 'passenger' || userProfile.role === 'both');

  useEffect(() => {
    if (!shouldBroadcastPassengerPresence || !gps.coords) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const now = Date.now();
    if (now - lastPresenceSyncMsRef.current < 28_000) return;
    lastPresenceSyncMsRef.current = now;
    void updatePassengerPresence({
      buscandoMoto: true,
      lat: gps.coords.lat,
      lng: gps.coords.lng,
    });
  }, [shouldBroadcastPassengerPresence, gps.coords?.lat, gps.coords?.lng]);

  useEffect(() => {
    if (!shouldBroadcastPassengerPresence) {
      lastPresenceSyncMsRef.current = 0;
      void updatePassengerPresence({ buscandoMoto: false });
      return;
    }

    const sendActivePresence = (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const current = passengerCoordsRef.current;
      if (!current) return;
      const now = Date.now();
      if (!force && now - lastPresenceSyncMsRef.current < 28_000) return;
      lastPresenceSyncMsRef.current = now;
      void updatePassengerPresence({
        buscandoMoto: true,
        lat: current.lat,
        lng: current.lng,
      });
    };

    const sendInactiveKeepalive = () => {
      void updatePassengerPresence({ buscandoMoto: false, keepalive: true });
    };

    sendActivePresence(true);
    const heartbeat = window.setInterval(() => sendActivePresence(true), 30_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        sendInactiveKeepalive();
      } else {
        sendActivePresence(true);
      }
    };

    window.addEventListener('pagehide', sendInactiveKeepalive);
    window.addEventListener('beforeunload', sendInactiveKeepalive);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', sendInactiveKeepalive);
      window.removeEventListener('beforeunload', sendInactiveKeepalive);
      document.removeEventListener('visibilitychange', handleVisibility);
      sendInactiveKeepalive();
    };
  }, [shouldBroadcastPassengerPresence]);

  const cityFallbackCenter = useMemo(
    () => resolveCityDefaultCenter(userProfile.city),
    [userProfile.city]
  );

  // Auto-seed origin from live passenger GPS when opening map mode (unless user manually moved/typed origin)
  useEffect(() => {
    if (serviceMode !== 'map' || activeRide) return;
    if (originUserEditedRef.current) return;
    const base = passengerCoords ?? cityFallbackCenter;
    setOriginCoords(base);
    if (!passengerCoords) {
      if (!originInput.trim()) {
        setOriginInput(userProfile.city ? `Centro de ${userProfile.city}` : 'Punto de partida');
      }
      return;
    }
    let cancelled = false;
    void reverseGeocodeColombia(passengerCoords.lat, passengerCoords.lng).then((label) => {
      if (!cancelled && !originUserEditedRef.current) {
        setOriginInput(label);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceMode, activeRide, passengerCoords?.lat, passengerCoords?.lng, cityFallbackCenter]);

  // Debounced Nominatim Colombia (countrycodes=co) search for Origin
  useEffect(() => {
    if (serviceMode !== 'map' || !originDropdownOpen) {
      setSearchingOrigin(false);
      return;
    }
    const q = originInput.trim();
    if (q.length < 2) {
      setOriginSuggestions([]);
      setSearchingOrigin(false);
      return;
    }
    const controller = new AbortController();
    setSearchingOrigin(true);
    const timer = window.setTimeout(() => {
      void searchColombiaAddresses(q, {
        near: originCoords ?? passengerCoords ?? cityFallbackCenter,
        signal: controller.signal,
      })
        .then((items) => {
          if (!controller.signal.aborted) {
            setOriginSuggestions(items);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setOriginSuggestions([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearchingOrigin(false);
          }
        });
    }, 380);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    serviceMode,
    originInput,
    originDropdownOpen,
    originCoords?.lat,
    originCoords?.lng,
    passengerCoords?.lat,
    passengerCoords?.lng,
    cityFallbackCenter,
  ]);

  // Debounced Nominatim Colombia (countrycodes=co) search for Destination
  useEffect(() => {
    if (serviceMode !== 'map' || !destinationDropdownOpen) {
      setSearchingDestination(false);
      return;
    }
    const q = destinationInput.trim();
    if (q.length < 2) {
      setDestinationSuggestions([]);
      setSearchingDestination(false);
      return;
    }
    const controller = new AbortController();
    setSearchingDestination(true);
    const timer = window.setTimeout(() => {
      void searchColombiaAddresses(q, {
        near: originCoords ?? passengerCoords ?? cityFallbackCenter,
        signal: controller.signal,
      })
        .then((items) => {
          if (!controller.signal.aborted) {
            setDestinationSuggestions(items);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setDestinationSuggestions([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearchingDestination(false);
          }
        });
    }, 380);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    serviceMode,
    destinationInput,
    destinationDropdownOpen,
    originCoords?.lat,
    originCoords?.lng,
    passengerCoords?.lat,
    passengerCoords?.lng,
    cityFallbackCenter,
  ]);

  // Fetch OSRM street route whenever both Origin & Destination pins are set
  useEffect(() => {
    if (serviceMode !== 'map' || !originCoords || !destinationCoords) {
      setOsrmRoute(null);
      setLoadingRoute(false);
      setRouteError(null);
      return;
    }

    const controller = new AbortController();
    setLoadingRoute(true);
    setRouteError(null);

    void fetchOsrmStreetRoute(originCoords, destinationCoords, controller.signal)
      .then((route) => {
        if (!controller.signal.aborted) {
          setOsrmRoute(route);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !(err instanceof DOMException && err.name === 'AbortError')) {
          setRouteError('No pudimos trazar la ruta en este momento. Intenta mover el pin.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingRoute(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    serviceMode,
    originCoords?.lat,
    originCoords?.lng,
    destinationCoords?.lat,
    destinationCoords?.lng,
  ]);

  const handleOriginPinMoved = useCallback((coords: OsmLatLng) => {
    originUserEditedRef.current = true;
    setOriginCoords(coords);
    setOriginDropdownOpen(false);
    setMapError(null);
    setOriginInput(`Pin (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
    void loadPlates(coords);
    void reverseGeocodeColombia(coords.lat, coords.lng).then((label) => {
      setOriginInput(label);
    });
  }, [loadPlates]);

  const handleDestinationPinMoved = useCallback((coords: OsmLatLng) => {
    setDestinationCoords(coords);
    setDestinationDropdownOpen(false);
    setMapError(null);
    setDestinationInput(`Pin (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
    void reverseGeocodeColombia(coords.lat, coords.lng).then((label) => {
      setDestinationInput(label);
    });
  }, []);

  const handleUseMyGpsAsOrigin = useCallback(() => {
    if (!passengerCoords) {
      gps.retry();
      return;
    }
    originUserEditedRef.current = false;
    setOriginCoords(passengerCoords);
    setOriginDropdownOpen(false);
    setMapError(null);
    void loadPlates(passengerCoords);
    void reverseGeocodeColombia(passengerCoords.lat, passengerCoords.lng).then((label) => {
      if (!originUserEditedRef.current) {
        setOriginInput(label);
      }
    });
  }, [passengerCoords, gps, loadPlates]);

  const vehicleCounts = useMemo(() => {
    const counts: Record<VehicleType, number> = { moto: 0, taxi: 0, carro: 0 };
    for (const p of availablePlates) {
      counts[resolveVehicleType(p)] += 1;
    }
    return counts;
  }, [availablePlates]);

  const matchingPlates = useMemo(
    () => availablePlates.filter((p) => resolveVehicleType(p) === selectedVehicleType),
    [availablePlates, selectedVehicleType]
  );

  const selectedVehicleMeta = VEHICLE_TYPE_META[selectedVehicleType];

  const activeTariffScheme = useMemo(
    () => getTariffForVehicle(officialTariff, selectedVehicleType),
    [officialTariff, selectedVehicleType]
  );

  const estimatedFareRange = useMemo(() => {
    const base = activeTariffScheme.baseFare;
    const perMin = activeTariffScheme.ratePerMinute;
    const perKm = activeTariffScheme.ratePerKm;
    const surchargeStatus = getBogotaSurchargeStatus();
    if (osrmRoute) {
      return calculateRouteFareRange({
        baseFare: base,
        ratePerMinute: perMin,
        ratePerKm: perKm,
        distanceKm: osrmRoute.distanceKm,
        durationMinutes: osrmRoute.durationMinutes,
        minimumFare: activeTariffScheme.minimumFare,
        nightSurcharge: activeTariffScheme.nightSurcharge,
        isSurchargeActive: surchargeStatus.isSurchargeActive,
        applyTrafficFactor: true,
      });
    }
    const streetEstimate = calculateStreetPickupFare({
      distanceKm: 0,
      durationSeconds: 300,
      nightSurcharge: activeTariffScheme.nightSurcharge,
      isSurchargeActive: surchargeStatus.isSurchargeActive,
    });
    return {
      fare: streetEstimate.totalFare,
      minFare: streetEstimate.totalFare,
      maxFare: streetEstimate.totalFare,
      adjustedDurationMinutes: 5,
      minDurationMinutes: 5,
      maxDurationMinutes: 10,
    };
  }, [osrmRoute, activeTariffScheme]);

  const estimatedMapFare = estimatedFareRange.fare;

  const targetMapDriver = useMemo(() => {
    if (matchingPlates.length === 0) return null;
    if (selectedMapPlate) {
      const exact = matchingPlates.find((p) => p.plate === selectedMapPlate);
      if (exact) return exact;
    }
    return matchingPlates[0];
  }, [matchingPlates, selectedMapPlate]);

  // Option 1: Street Boarding validation & instant start
  const handleCheckAndStart = async (
    overridePlate?: string,
    source: 'photo' | 'manual' = 'manual'
  ) => {
    if (hasBlockingRating) {
      setLookupError({
        title: 'Tienes un viaje finalizado pendiente por calificar. Envía las estrellas y comentario antes de pedir otro viaje.',
      });
      return;
    }
    const target = normalizePlate(overridePlate ?? plateInput);
    if (overridePlate) {
      setPlateInput(target);
    }
    setLookupError(null);

    if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(target)) {
      setShowManualInput(true);
      setLookupError({
        title: 'Ingresa una placa válida de 5 a 8 caracteres (ej. ABC12D).',
      });
      return;
    }

    setStartingRide(true);
    try {
      const plateDoc = await getPlateByCode(target);
      if (!plateDoc || plateDoc.verificationStatus !== 'APROBADO') {
        if (source === 'photo') {
          setShowManualInput(true);
        }
        setLookupError({
          title: 'Esta moto no está registrada o no está verificada en Moxi',
          detail: `Placa consultada: ${target}. Por tu seguridad no abordes vehículos sin verificación aprobada.`,
        });
        return;
      }

      if (plateDoc.isBlocked) {
        setLookupError({
          title: `La motocicleta ${target} está bloqueada temporalmente por pago de comisión pendiente con la plataforma.`,
        });
        return;
      }

      const methodTag =
        paymentMethod === 'efectivo' ? 'Pago en efectivo' : 'Pago Nequi / Transferencia';
      const combinedNote = pickupNote.trim()
        ? `${pickupNote.trim()} · ${methodTag}`.slice(0, BLUEPRINT_LIMITS.NOTE_MAX)
        : methodTag;

      await onStartRide(plateDoc, combinedNote);
      setPlateInput('');
      setPickupNote('');
      setShowManualInput(false);
      setLookupError(null);
      setServiceMode('chooser');
    } catch (err) {
      if (source === 'photo') {
        setShowManualInput(true);
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Esta moto no está registrada o no está verificada en Moxi';
      setLookupError({
        title: msg,
        detail: `Placa consultada: ${target}`,
      });
    } finally {
      setStartingRide(false);
    }
  };

  // Option 2: Dispatch nearest DISPONIBLE motorcycle on the map using Nominatim + OSRM route
  const handleRequestMapRide = async (e: React.FormEvent) => {
    e.preventDefault();
    setMapError(null);

    if (hasBlockingRating) {
      setMapError(
        'Tienes un viaje finalizado pendiente por calificar. Envía las estrellas y comentario antes de pedir otro viaje.'
      );
      return;
    }

    if (destinationInput.trim().length < 2) {
      setMapError('Escribe tu destino o mueve el pin sobre el mapa para trazar tu recorrido.');
      return;
    }

    if (matchingPlates.length === 0) {
      setMapError(
        `No hay ${selectedVehicleMeta.pluralLabel.toLowerCase()} DISPONIBLE conectados en este momento. Cambia de vehículo abajo, espera unos segundos o aborda en la calle.`
      );
      return;
    }

    setRequestingMapRide(true);
    try {
      let finalOrigin = originCoords ?? passengerCoords ?? cityFallbackCenter;
      let finalOriginLabel = originInput.trim();
      if (!originCoords && originInput.trim().length >= 2) {
        const originMatches = await searchColombiaAddresses(originInput, {
          near: passengerCoords ?? cityFallbackCenter,
        });
        if (originMatches.length > 0) {
          finalOrigin = { lat: originMatches[0].lat, lng: originMatches[0].lng };
          finalOriginLabel = originMatches[0].shortLabel;
          setOriginCoords(finalOrigin);
          setOriginInput(finalOriginLabel);
        }
      }
      if (!finalOriginLabel) {
        finalOriginLabel = 'Mi ubicación actual';
      }

      let finalDest = destinationCoords;
      let finalDestLabel = destinationInput.trim();
      if (!finalDest) {
        const destMatches = await searchColombiaAddresses(finalDestLabel, {
          near: finalOrigin,
        });
        if (destMatches.length === 0) {
          setMapError(
            'No encontramos esa dirección de destino en Colombia. Elige una sugerencia de Nominatim o toca el mapa para fijar el pin.'
          );
          return;
        }
        finalDest = { lat: destMatches[0].lat, lng: destMatches[0].lng };
        finalDestLabel = `${destMatches[0].shortLabel}, ${destMatches[0].subtitle}`;
        setDestinationCoords(finalDest);
        setDestinationInput(finalDestLabel);
      }

      const routeSnapshot =
        osrmRoute ?? (await fetchOsrmStreetRoute(finalOrigin, finalDest));
      setOsrmRoute(routeSnapshot);

      const methodTag =
        paymentMethod === 'efectivo' ? 'Pago en efectivo' : 'Pago Nequi / Digital';
      const ride = await requestMapRide({
        originLabel: finalOriginLabel,
        destinationLabel: finalDestLabel,
        pickupNote: methodTag,
        pickupLat: finalOrigin.lat,
        pickupLng: finalOrigin.lng,
        destinationLat: finalDest.lat,
        destinationLng: finalDest.lng,
        routeDistanceKm: routeSnapshot.distanceKm,
        routeDurationMinutes: routeSnapshot.durationMinutes,
        estimatedFare: estimatedFareRange.fare,
        estimatedFareMin: estimatedFareRange.minFare,
        estimatedFareMax: estimatedFareRange.maxFare,
        preferredPlate: targetMapDriver?.plate,
        vehicleType: selectedVehicleType,
      });
      setDestinationInput('');
      setDestinationCoords(null);
      setOsrmRoute(null);
      setSelectedMapPlate('');
      setServiceMode('chooser');
      onMapRideCreated?.(ride);
    } catch (err) {
      setMapError(
        err instanceof Error ? err.message : 'No pudimos enviar tu solicitud al mapa.'
      );
    } finally {
      setRequestingMapRide(false);
    }
  };

  const renderVehicleTypeBottomBar = () => {
    const options: Array<{
      type: VehicleType;
      label: string;
      icon: typeof Bike;
      count: number;
    }> = [
      { type: 'moto', label: 'Moto', icon: Bike, count: vehicleCounts.moto },
      { type: 'taxi', label: 'Taxi', icon: CarTaxiFront, count: vehicleCounts.taxi },
      { type: 'carro', label: 'Carro', icon: Car, count: vehicleCounts.carro },
    ];
    return (
      <div className="pt-3 border-t border-slate-100">
        <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
          <span className="text-[11px] font-bold text-[#111827]">
            Tipo de vehículo que deseas pedir
          </span>
          <span className="text-[11px] text-slate-500 font-semibold">
            {matchingPlates.length} {selectedVehicleMeta.pluralLabel.toLowerCase()} cerca ·{' '}
            {selectedVehicleMeta.label}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tipo de vehículo">
          {options.map((opt) => {
            const Icon = opt.icon;
            const active = selectedVehicleType === opt.type;
            return (
              <button
                key={opt.type}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setSelectedVehicleType(opt.type);
                  setSelectedMapPlate('');
                  setMapError(null);
                }}
                className={`min-h-[58px] px-2.5 py-2 rounded-2xl border-2 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  active
                    ? 'border-[#111827] bg-[#FACC15] text-[#111827] shadow-sm'
                    : 'border-slate-200 bg-white hover:border-[#FEF08A] hover:bg-[#FFFBEB] text-slate-700'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-extrabold">{opt.label}</span>
                </div>
                <span
                  className={`text-[10px] font-mono-tabular font-bold px-1.5 py-0.5 rounded-md ${
                    active ? 'bg-[#111827] text-[#FACC15]' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {opt.count} disp.
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <section className="max-w-7xl mx-auto sm:px-6 sm:py-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-6 items-start">
        {/* Interactive Real OpenStreetMap Backdrop */}
        <div className="lg:col-span-7">
          <CityMapBackdrop
            availablePlates={availablePlates}
            selectedVehicleType={selectedVehicleType}
            selectedPlate={serviceMode === 'map' ? targetMapDriver?.plate || selectedMapPlate : plateInput}
            onSelectPlate={(p) => {
              const clickedVehicle = availablePlates.find((v) => v.plate === p);
              if (clickedVehicle) {
                setSelectedVehicleType(resolveVehicleType(clickedVehicle));
              }
              if (serviceMode === 'map') {
                setSelectedMapPlate(p);
                setMapError(null);
              } else {
                setServiceMode('street');
                setPlateInput(p);
                setShowManualInput(true);
                setLookupError(null);
              }
            }}
            activeRide={activeRide}
            cityLabel={userProfile.city}
            mode="passenger"
            destinationLabel={serviceMode === 'map' ? destinationInput : undefined}
            estimatedFareLabel={
              serviceMode === 'map' && osrmRoute
                ? formatCop(estimatedMapFare)
                : undefined
            }
            gpsActive={Boolean(passengerCoords)}
            userCoords={passengerCoords}
            interactiveRouteMode={serviceMode === 'map' && !activeRide}
            originCoords={originCoords}
            originLabel={originInput}
            destinationCoords={destinationCoords}
            routeCoordinates={osrmRoute?.coordinates}
            routeSummaryLabel={
              serviceMode === 'map' && osrmRoute
                ? `${osrmRoute.distanceKm.toFixed(1)} km · ~${osrmRoute.durationMinutes} min`
                : undefined
            }
            activePinTarget={activePinTarget}
            onChangeActivePinTarget={setActivePinTarget}
            onOriginPinMoved={handleOriginPinMoved}
            onDestinationPinMoved={handleDestinationPinMoved}
            onCenterOnGps={handleUseMyGpsAsOrigin}
            isNightMode={isNightMode}
          />
        </div>

        {/* Right / Bottom Action Sheet */}
        <div className="lg:col-span-5 -mt-6 lg:mt-0 relative z-10">
          {activeRide ? (
            <div className="space-y-3">
              {activeRide.rideMode === 'map_dispatch' &&
                activeRide.status === 'active' && (() => {
                  const destLat = activeRide.destinationLat;
                  const destLng = activeRide.destinationLng;
                  const hasDestCoords =
                    typeof destLat === 'number' &&
                    Number.isFinite(destLat) &&
                    typeof destLng === 'number' &&
                    Number.isFinite(destLng);
                  const fromLat =
                    passengerCoords?.lat ??
                    activeRide.gpsLock?.driverLat ??
                    activeRide.gpsInicioLat ??
                    activeRide.pickupLat ??
                    null;
                  const fromLng =
                    passengerCoords?.lng ??
                    activeRide.gpsLock?.driverLng ??
                    activeRide.gpsInicioLng ??
                    activeRide.pickupLng ??
                    null;
                  const fromParam =
                    typeof fromLat === 'number' &&
                    Number.isFinite(fromLat) &&
                    typeof fromLng === 'number' &&
                    Number.isFinite(fromLng)
                      ? `&from=${fromLat},${fromLng}`
                      : '';
                  const wazeViewUrl = hasDestCoords
                    ? `https://waze.com/ul?ll=${destLat},${destLng}${fromParam}&navigate=yes`
                    : null;
                  return (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2.5">
                        {wazeViewUrl && (
                          <a
                            href={wazeViewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`min-h-[44px] px-3 py-2.5 rounded-xl border font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors shadow-xs ${
                              isNightMode
                                ? 'bg-[#0C2D48] border-[#33CCFF] text-white hover:bg-[#113D61]'
                                : 'bg-[#E0F7FF] border-[#0EA5E9] text-[#0C4A6E] hover:bg-[#BAE6FD]'
                            }`}
                          >
                            <Navigation className="w-4 h-4 shrink-0" />
                            <span className="truncate">Ver en Waze</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleShareActiveRide()}
                          className={`${
                            wazeViewUrl ? '' : 'col-span-2'
                          } min-h-[44px] px-3 py-2.5 rounded-xl border font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer ${
                            isNightMode
                              ? 'bg-[#1E293B] border-[#FACC15]/70 text-[#FACC15] hover:bg-[#2A3550]'
                              : 'bg-[#FFFBEB] border-[#FACC15] text-[#111827] hover:bg-[#FEF08A]'
                          }`}
                        >
                          {shareFeedback ? (
                            <Check className="w-4 h-4 shrink-0 text-emerald-500" />
                          ) : (
                            <Share2 className="w-4 h-4 shrink-0" />
                          )}
                          <span className="truncate">Compartir viaje</span>
                        </button>
                      </div>
                      {shareFeedback && (
                        <div
                          role="status"
                          className={`rounded-xl px-3 py-2 text-xs font-semibold border ${
                            isNightMode
                              ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          }`}
                        >
                          {shareFeedback}
                        </div>
                      )}
                    </div>
                  );
                })()}

              <LiveTaximeter
                ride={activeRide}
                viewerRole="passenger"
                submitting={startingRide}
                onFinishRide={(dur, fare, gpsCoords, finishMeta) =>
                  onFinishRide(activeRide, dur, fare, gpsCoords, finishMeta)
                }
                onCancelRide={(dur, gpsCoords) => onCancelRide(activeRide, dur, gpsCoords)}
                onRideUpdated={onRideUpdated}
              />
            </div>
          ) : recentCompletedRide ? (
            <CompletedReceipt
              ride={recentCompletedRide}
              alreadyRated={alreadyRated}
              viewerRole="passenger"
              hideRatingModal={true}
              onSubmitRating={(rating, tags, comment) =>
                onSubmitRating(recentCompletedRide, rating, tags, comment)
              }
              onDismiss={onDismissReceipt}
            />
          ) : !canPassengerRide ? (
            <div className={`border rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-4 transition-colors ${isNightMode ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-[#FEF08A] text-slate-900'}`}>
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto lg:hidden" />

              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO' && !isSuspendedByLowRating
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-red-50 border-red-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  {userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO' && !isSuspendedByLowRating ? (
                    <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md font-mono-tabular text-[11px] font-bold ${
                          userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO' && !isSuspendedByLowRating
                            ? 'bg-amber-500 text-white'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        {isSuspendedByLowRating
                          ? 'CUENTA SUSPENDIDA · 1⭐'
                          : userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO'
                          ? 'PENDIENTE DE REVISIÓN'
                          : 'PASAJERO BLOQUEADO'}
                      </span>
                    </div>
                    <h2
                      className={`font-display text-base font-bold ${
                        userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO' && !isSuspendedByLowRating
                          ? 'text-amber-900'
                          : 'text-red-900'
                      }`}
                    >
                      {isSuspendedByLowRating
                        ? 'Cuenta suspendida por baja calificación'
                        : userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO'
                        ? 'Tu cuenta está en revisión'
                        : 'Tu perfil de Pasajero está bloqueado por el Administrador'}
                    </h2>
                    <ReliabilityNameTag
                      name={userProfile.fullName}
                      ratingAvg={userProfile.ratingAvg}
                      compact
                    />
                    <p
                      className={`text-xs leading-relaxed ${
                        userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO' && !isSuspendedByLowRating
                          ? 'text-amber-800'
                          : 'text-red-800'
                      }`}
                    >
                      {userProfile.accountStatus === 'PENDIENTE_SIN_PERMISO'
                        ? 'Tu cuenta está en revisión por un administrador o moderador. Pronto te habilitaremos el servicio.'
                        : userProfile.rejectionReason ||
                          (isSuspendedByLowRating
                            ? 'Tu calificación promedio bajó a 1.4 estrellas o menos, por lo que tu cuenta fue bloqueada indefinidamente para pedir viajes. Comunícate con el Administrador para revisión.'
                            : 'Tu acceso para solicitar motos como Pasajero fue suspendido temporalmente. Si necesitas aclararlo, comunícate con Soporte en la pestaña Ayuda.')}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {onRefreshProfile && (
                  <button
                    type="button"
                    disabled={checkingApproval}
                    onClick={() => void handleRefreshApproval()}
                    className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${checkingApproval ? 'animate-spin' : ''}`} />
                    {checkingApproval ? 'Consultando...' : 'Actualizar estado'}
                  </button>
                )}

                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={onOpenProfile}
                    className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[#111827] bg-white hover:bg-slate-50 text-[#111827] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    Ver Mi Perfil
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className={`border rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-sm space-y-5 transition-colors ${isNightMode ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-[#FEF08A] text-slate-900'}`}>
              {/* Mobile Drag Handle */}
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto lg:hidden" />

              {serviceMode === 'chooser' && (
                <>
                  <div>
                    <div className={`text-xs font-bold mb-1.5 flex items-center flex-wrap gap-2 ${isNightMode ? 'text-amber-300' : 'text-[#111827]'}`}>
                      <span>Moxi · Tu moto-taxi seguro</span>
                      <ReliabilityNameTag
                        name={userProfile.fullName}
                        ratingAvg={userProfile.ratingAvg}
                        compact
                      />
                    </div>
                    <h1 className={`font-display text-2xl font-bold text-balance ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                      ¿Cómo quieres viajar hoy?
                    </h1>
                    <p className={`text-xs mt-1 leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                      Elige si ya tienes una moto enfrente para abordar al instante o si deseas pedir una moto cercana en el mapa.
                    </p>
                  </div>

                  {/* Two Primary Service Options */}
                  <div className="space-y-3">
                    {/* Opción 1 */}
                    <button
                      type="button"
                      onClick={() => {
                        setLookupError(null);
                        setServiceMode('street');
                      }}
                      className={`w-full text-left p-4 rounded-2xl border-2 transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                        isNightMode
                          ? 'bg-[#161D31] border-[#2A3550] hover:border-[#FACC15]'
                          : 'border-[#111827] bg-[#FACC15]/15 hover:bg-[#FACC15]/30'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${isNightMode ? 'bg-[#FACC15] text-[#111827]' : 'bg-[#FACC15] text-[#111827] border border-[#111827]'}`}>
                          <Camera className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className={`font-display text-base font-bold leading-snug ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            Abordar {selectedVehicleMeta.label.toLowerCase()} en la calle (Tipo Taxi)
                          </div>
                          <p className={`text-xs mt-1 leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-700'}`}>
                            Ya tienes al conductor enfrente. Escanea o escribe su placa, verifica aprobación y arranca de inmediato.
                          </p>
                        </div>
                      </div>
                      <ChevronRight className={`w-5 h-5 shrink-0 mt-1 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`} />
                    </button>

                    {/* Opción 2 */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapError(null);
                        if (gps.status === 'denied' || gps.status === 'error') {
                          gps.retry();
                        }
                        void loadPlates(passengerCoords);
                        setServiceMode('map');
                      }}
                      className={`w-full text-left p-4 rounded-2xl border-2 transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                        isNightMode
                          ? 'bg-[#161D31] border-[#2A3550] hover:border-[#FACC15]'
                          : 'border-[#FEF08A] bg-white hover:border-[#111827] hover:bg-[#FEFCE8]/60'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0">
                          <Compass className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className={`font-display text-base font-bold leading-snug ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                            Pedir {selectedVehicleMeta.label.toLowerCase()} en el mapa
                          </div>
                          <p className={`text-xs mt-1 leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                            Mira {selectedVehicleMeta.pluralLabel.toLowerCase()} <strong className={isNightMode ? 'text-emerald-400' : 'text-emerald-700'}>DISPONIBLE</strong> cerca de tu GPS ({matchingPlates.length}), elige destino y solicita al conductor más cercano.
                          </p>
                        </div>
                      </div>
                      <ChevronRight className={`w-5 h-5 shrink-0 mt-1 ${isNightMode ? 'text-[#FACC15]' : 'text-slate-400'}`} />
                    </button>
                  </div>

                  <GpsStatusIndicator
                    status={gps.status}
                    accuracyMeters={gps.accuracyMeters}
                    onRetry={gps.retry}
                    syncNote={shouldBroadcastPassengerPresence ? 'Radar activo cada 6 s' : undefined}
                    compact
                  />

                  <p className={`text-[11px] leading-relaxed ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'}`}>
                    {passengerCoords
                      ? 'Presencia anónima activa en el radar de demanda (radio aproximado de 150 m). Tu nombre, teléfono y ubicación exacta nunca se muestran.'
                      : 'Activa tu GPS para avisar de forma anónima a conductores cercanos que estás buscando Moxi.'}
                  </p>

                  {renderVehicleTypeBottomBar()}
                </>
              )}

              {serviceMode === 'street' && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setLookupError(null);
                        setServiceMode('chooser');
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${isNightMode ? 'text-[#CBD5E1] hover:bg-slate-800 hover:text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Cambiar modalidad
                    </button>
                    <span className={`text-[11px] font-bold ${isNightMode ? 'text-amber-300' : 'text-[#111827]'}`}>
                      Abordaje presencial
                    </span>
                  </div>

                  <div>
                    <h2 className={`font-display text-xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                      Abordar moto en la calle (Tipo Taxi)
                    </h2>
                    <p className={`text-xs mt-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                      Toma una foto a la placa de la moto o escríbela para verificar al conductor aprobado en Moxi e iniciar tu viaje de inmediato.
                    </p>
                  </div>

                  <div
                    className={`rounded-2xl border p-3.5 space-y-1.5 ${
                      isNightMode
                        ? 'bg-[#161D31] border-amber-400/40 text-slate-100'
                        : 'bg-[#FFFBEB] border-[#FEF08A] text-[#111827]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-bold ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}>
                        Tarifa inicial estimada (por GPS + tiempo)
                      </span>
                      <span className={`font-mono-tabular text-sm font-extrabold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                        Mín. {formatCop(STREET_PICKUP_TARIFF.minimumFare)}
                      </span>
                    </div>
                    <p className={`text-[11px] leading-snug ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                      Base <strong className="font-mono-tabular">{formatCop(STREET_PICKUP_TARIFF.baseFare)}</strong> +{' '}
                      <strong className="font-mono-tabular">{formatCop(STREET_PICKUP_TARIFF.ratePerKm)}/km</strong> real recorrido (GPS) +{' '}
                      <strong className="font-mono-tabular">{formatCop(STREET_PICKUP_TARIFF.ratePerMinute)}/min</strong> transcurrido.
                    </p>
                  </div>

                  {/* Option A (Live Camera) + Option B (Manual Input) */}
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={startingRide}
                      onClick={() => {
                        setLookupError(null);
                        setShowLiveCamera(true);
                      }}
                      className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-60 text-[#111827] font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
                    >
                      <Camera className="w-5 h-5 shrink-0" />
                      <span>{startingRide ? 'Validando placa...' : 'Tomar foto a la placa'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={startingRide}
                      onClick={() => {
                        setLookupError(null);
                        setShowManualInput((prev) => !prev);
                      }}
                      aria-expanded={showManualInput}
                      className={`w-full min-h-[48px] px-5 py-3 rounded-2xl border-2 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                        showManualInput
                          ? 'border-[#111827] bg-[#FFFBEB] text-[#111827]'
                          : 'border-[#FEF08A] bg-white hover:bg-[#FEFCE8]/60 text-[#111827]'
                      }`}
                    >
                      <Keyboard className="w-4 h-4 shrink-0 text-[#111827]" />
                      <span>Escribir placa manualmente</span>
                    </button>
                  </div>

                  {showManualInput && (
                    <div className="space-y-3">
                      <LicensePlateInput
                        value={plateInput}
                        onChange={(val) => {
                          setPlateInput(val);
                          setLookupError(null);
                        }}
                        onSubmit={() => void handleCheckAndStart(undefined, 'manual')}
                        loading={startingRide}
                        submitLabel="Validar placa e iniciar viaje"
                        autoFocus
                      />

                      {streetPreviewDriver && (
                        <button
                          type="button"
                          onClick={() =>
                            setReputationTarget({
                              uid: streetPreviewDriver.driverUid,
                              name: streetPreviewDriver.driverName,
                              photoUrl: streetPreviewDriver.driverPhoto || FALLBACK_DRIVER_IMG,
                              roleLabel: 'Conductor Moxi',
                              plate: streetPreviewDriver.plate,
                              ratingAvg: streetPreviewDriver.ratingAvg,
                              totalRides: streetPreviewDriver.totalRides,
                            })
                          }
                          className="w-full text-left flex items-center gap-3 p-3 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] hover:bg-[#FEFCE8] transition-colors cursor-pointer"
                        >
                          <img
                            src={streetPreviewDriver.driverPhoto || FALLBACK_DRIVER_IMG}
                            alt={streetPreviewDriver.driverName}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                            }}
                            className={`w-12 h-12 rounded-xl object-cover shrink-0 ${
                              getReliabilitySemaphore(streetPreviewDriver.ratingAvg).avatarRingClass
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <ReliabilityNameTag
                                name={streetPreviewDriver.driverName}
                                ratingAvg={streetPreviewDriver.ratingAvg}
                                compact
                              />
                              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                            </div>
                            <div className="text-xs text-slate-600 flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1 font-bold text-[#111827]">
                                <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                                {formatTrustBadgeText(
                                  streetPreviewDriver.ratingAvg,
                                  streetPreviewDriver.totalRides
                                ).replace('★ ', '')}
                              </span>
                              <span>·</span>
                              <span className="underline font-semibold text-[#111827]">
                                Ver reseñas
                              </span>
                            </div>
                          </div>
                          <span className="px-2.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] border border-[#111827] font-mono-tabular text-xs font-bold shrink-0">
                            {streetPreviewDriver.plate}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {lookupError && (
                    <div
                      role="alert"
                      className="rounded-2xl bg-red-600 border-2 border-red-300 p-4 text-white flex items-start gap-3 shadow-sm"
                    >
                      <ShieldAlert className="w-6 h-6 text-white shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <div className="text-sm sm:text-base font-bold leading-snug">
                          {lookupError.title}
                        </div>
                        {lookupError.detail && (
                          <p className="text-xs text-red-50">{lookupError.detail}</p>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-100 space-y-3">
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                      <input
                        type="text"
                        maxLength={100}
                        value={pickupNote}
                        onChange={(e) => setPickupNote(e.target.value)}
                        placeholder="Destino o referencia opcional (ej. Hacia el Centro)"
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('efectivo')}
                        className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          paymentMethod === 'efectivo'
                            ? 'border-[#111827] bg-[#111827] text-[#FACC15]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Banknote className="w-4 h-4" />
                        Efectivo
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('digital')}
                        className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          paymentMethod === 'digital'
                            ? 'border-[#111827] bg-[#111827] text-[#FACC15]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Nequi / Digital
                      </button>
                    </div>
                  </div>
                </>
              )}

              {serviceMode === 'map' && (
                <form onSubmit={handleRequestMapRide} className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMapError(null);
                        setServiceMode('chooser');
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${isNightMode ? 'text-[#CBD5E1] hover:bg-slate-800 hover:text-white' : 'text-slate-700 hover:bg-slate-100'}`}
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Cambiar modalidad
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (gps.status === 'denied' || gps.status === 'error') {
                          gps.retry();
                        }
                        void loadPlates(passengerCoords);
                      }}
                      disabled={loadingList}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${isNightMode ? 'text-[#FACC15] hover:bg-slate-800' : 'text-[#111827] hover:bg-slate-100'}`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                      Actualizar mapa
                    </button>
                  </div>

                  <div>
                    <h2 className={`font-display text-xl font-bold ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                      Pedir {selectedVehicleMeta.label.toLowerCase()} en el mapa
                    </h2>
                    <p className={`text-xs mt-1 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                      Busca origen y destino en Colombia (OpenStreetMap) o mueve los pines directamente sobre el mapa real para calcular ruta y tarifa exacta.
                    </p>
                  </div>

                  <GpsStatusIndicator
                    status={gps.status}
                    accuracyMeters={gps.accuracyMeters}
                    onRetry={gps.retry}
                    syncNote={shouldBroadcastPassengerPresence ? 'Radar activo cada 6 s' : undefined}
                    compact
                  />

                  {/* Origin Address Search (Nominatim Colombia countrycodes=co) */}
                  <div className="relative">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="map-origin-input"
                        className={`text-xs font-semibold flex items-center gap-1.5 ${
                          isNightMode ? 'text-white' : 'text-[#111827]'
                        }`}
                      >
                        <Navigation
                          className={`w-3.5 h-3.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}
                        />
                        <span>Dirección de origen (recogida)</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleUseMyGpsAsOrigin}
                        className={`text-[11px] font-bold hover:underline inline-flex items-center gap-1 cursor-pointer ${
                          isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'
                        }`}
                      >
                        <Crosshair className="w-3 h-3" />
                        <span>Usar mi GPS</span>
                      </button>
                    </div>
                    <div className="relative">
                      <MapPin
                        className={`w-4 h-4 absolute left-3.5 top-3.5 ${
                          isNightMode ? 'text-[#94A3B8]' : 'text-[#111827]'
                        }`}
                      />
                      <input
                        id="map-origin-input"
                        type="text"
                        maxLength={120}
                        value={originInput}
                        onFocus={() => {
                          setActivePinTarget('origin');
                          setOriginDropdownOpen(true);
                          setDestinationDropdownOpen(false);
                        }}
                        onBlur={() => {
                          window.setTimeout(() => setOriginDropdownOpen(false), 160);
                        }}
                        onChange={(e) => {
                          originUserEditedRef.current = true;
                          setOriginInput(e.target.value);
                          setOriginCoords(null);
                          setOriginDropdownOpen(true);
                          setActivePinTarget('origin');
                          setMapError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (originSuggestions.length > 0) {
                              const first = originSuggestions[0];
                              originUserEditedRef.current = true;
                              const next = { lat: first.lat, lng: first.lng };
                              setOriginCoords(next);
                              setOriginInput(`${first.shortLabel}, ${first.subtitle}`);
                              setOriginDropdownOpen(false);
                              setActivePinTarget('destination');
                              void loadPlates(next);
                            } else if (originInput.trim().length >= 2) {
                              void searchColombiaAddresses(originInput, {
                                near: passengerCoords ?? cityFallbackCenter,
                              }).then((items) => {
                                if (items.length > 0) {
                                  const first = items[0];
                                  originUserEditedRef.current = true;
                                  const next = { lat: first.lat, lng: first.lng };
                                  setOriginCoords(next);
                                  setOriginInput(`${first.shortLabel}, ${first.subtitle}`);
                                  setOriginDropdownOpen(false);
                                  setActivePinTarget('destination');
                                  void loadPlates(next);
                                }
                              });
                            }
                          }
                        }}
                        placeholder="Ej. Portal Suba, Calle 85, Chapinero..."
                        className={`w-full min-h-[44px] pl-10 pr-9 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          isNightMode
                            ? `bg-[#161D31] text-white placeholder:text-[#94A3B8] focus:ring-[#FACC15] ${
                                activePinTarget === 'origin'
                                  ? 'border-[#FACC15]'
                                  : 'border-[#2A3550]'
                              }`
                            : `text-[#111827] placeholder:text-slate-400 focus:ring-[#111827] ${
                                activePinTarget === 'origin'
                                  ? 'border-[#111827] bg-[#FFFBEB]/40'
                                  : 'border-slate-200 bg-white'
                              }`
                        }`}
                      />
                      {originInput && (
                        <button
                          type="button"
                          onClick={() => {
                            originUserEditedRef.current = true;
                            setOriginInput('');
                            setOriginCoords(null);
                            setOriginSuggestions([]);
                            setOriginDropdownOpen(true);
                          }}
                          aria-label="Limpiar dirección de origen"
                          className={`absolute right-2.5 top-2.5 p-1 rounded-lg cursor-pointer ${
                            isNightMode
                              ? 'text-[#94A3B8] hover:text-white'
                              : 'text-slate-400 hover:text-[#111827]'
                          }`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {originDropdownOpen && (searchingOrigin || originSuggestions.length > 0) && (
                      <div
                        className={`absolute left-0 right-0 mt-1 rounded-2xl border shadow-xl z-30 max-h-52 overflow-y-auto divide-y ${
                          isNightMode
                            ? 'border-[#2A3550] bg-[#161D31] divide-[#2A3550]'
                            : 'border-[#FEF08A] bg-white divide-slate-100'
                        }`}
                      >
                        {searchingOrigin && originSuggestions.length === 0 ? (
                          <div
                            className={`px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                              isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'
                            }`}
                          >
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Buscando direcciones en Colombia...</span>
                          </div>
                        ) : (
                          originSuggestions.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                originUserEditedRef.current = true;
                                const next = { lat: item.lat, lng: item.lng };
                                setOriginCoords(next);
                                setOriginInput(`${item.shortLabel}, ${item.subtitle}`);
                                setOriginDropdownOpen(false);
                                setActivePinTarget('destination');
                                setMapError(null);
                                void loadPlates(next);
                              }}
                              className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer flex items-start gap-2.5 ${
                                isNightMode ? 'hover:bg-[#1E293B]' : 'hover:bg-[#FFFBEB]'
                              }`}
                            >
                              <MapPin
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'
                                }`}
                              />
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-bold truncate ${
                                    isNightMode ? 'text-white' : 'text-[#111827]'
                                  }`}
                                >
                                  {item.shortLabel}
                                </div>
                                <div
                                  className={`text-[11px] truncate ${
                                    isNightMode ? 'text-[#94A3B8]' : 'text-slate-500'
                                  }`}
                                >
                                  {item.subtitle}
                                </div>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {/* Destination Address Search (Nominatim Colombia countrycodes=co) */}
                  <div className="relative">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="map-destination-input"
                        className={`text-xs font-semibold flex items-center gap-1.5 ${
                          isNightMode ? 'text-white' : 'text-[#111827]'
                        }`}
                      >
                        <Flag
                          className={`w-3.5 h-3.5 ${isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'}`}
                        />
                        <span>Dirección de destino</span>
                      </label>
                      <span
                        className={`text-[11px] ${
                          isNightMode ? 'text-[#94A3B8]' : 'text-slate-500'
                        }`}
                      >
                        {activePinTarget === 'destination'
                          ? 'Toca el mapa para fijar destino'
                          : 'Toca el mapa para fijar origen'}
                      </span>
                    </div>
                    <div className="relative">
                      <Flag
                        className={`w-4 h-4 absolute left-3.5 top-3.5 ${
                          isNightMode ? 'text-[#94A3B8]' : 'text-[#111827]'
                        }`}
                      />
                      <input
                        id="map-destination-input"
                        type="text"
                        required
                        maxLength={120}
                        value={destinationInput}
                        onFocus={() => {
                          setActivePinTarget('destination');
                          setDestinationDropdownOpen(true);
                          setOriginDropdownOpen(false);
                        }}
                        onBlur={() => {
                          window.setTimeout(() => setDestinationDropdownOpen(false), 160);
                        }}
                        onChange={(e) => {
                          setDestinationInput(e.target.value);
                          setDestinationCoords(null);
                          setDestinationDropdownOpen(true);
                          setActivePinTarget('destination');
                          setMapError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (destinationSuggestions.length > 0) {
                              const first = destinationSuggestions[0];
                              setDestinationCoords({ lat: first.lat, lng: first.lng });
                              setDestinationInput(`${first.shortLabel}, ${first.subtitle}`);
                              setDestinationDropdownOpen(false);
                            } else if (destinationInput.trim().length >= 2) {
                              void searchColombiaAddresses(destinationInput, {
                                near: originCoords ?? passengerCoords ?? cityFallbackCenter,
                              }).then((items) => {
                                if (items.length > 0) {
                                  const first = items[0];
                                  setDestinationCoords({ lat: first.lat, lng: first.lng });
                                  setDestinationInput(`${first.shortLabel}, ${first.subtitle}`);
                                  setDestinationDropdownOpen(false);
                                }
                              });
                            }
                          }
                        }}
                        placeholder="Ej. Centro Comercial Andino, Aeropuerto El Dorado..."
                        className={`w-full min-h-[44px] pl-10 pr-9 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          isNightMode
                            ? `bg-[#161D31] text-white placeholder:text-[#94A3B8] focus:ring-[#FACC15] ${
                                activePinTarget === 'destination'
                                  ? 'border-[#FACC15]'
                                  : 'border-[#2A3550]'
                              }`
                            : `text-[#111827] placeholder:text-slate-400 focus:ring-[#111827] ${
                                activePinTarget === 'destination'
                                  ? 'border-[#111827] bg-[#FFFBEB]/40'
                                  : 'border-slate-200 bg-white'
                              }`
                        }`}
                      />
                      {destinationInput && (
                        <button
                          type="button"
                          onClick={() => {
                            setDestinationInput('');
                            setDestinationCoords(null);
                            setOsrmRoute(null);
                            setDestinationSuggestions([]);
                            setDestinationDropdownOpen(true);
                          }}
                          aria-label="Limpiar dirección de destino"
                          className={`absolute right-2.5 top-2.5 p-1 rounded-lg cursor-pointer ${
                            isNightMode
                              ? 'text-[#94A3B8] hover:text-white'
                              : 'text-slate-400 hover:text-[#111827]'
                          }`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {destinationDropdownOpen &&
                      (searchingDestination || destinationSuggestions.length > 0) && (
                        <div
                          className={`absolute left-0 right-0 mt-1 rounded-2xl border shadow-xl z-30 max-h-52 overflow-y-auto divide-y ${
                            isNightMode
                              ? 'border-[#2A3550] bg-[#161D31] divide-[#2A3550]'
                              : 'border-[#FEF08A] bg-white divide-slate-100'
                          }`}
                        >
                          {searchingDestination && destinationSuggestions.length === 0 ? (
                            <div
                              className={`px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                                isNightMode ? 'text-[#CBD5E1]' : 'text-slate-500'
                              }`}
                            >
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Buscando en OpenStreetMap Colombia...</span>
                            </div>
                          ) : (
                            destinationSuggestions.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setDestinationCoords({ lat: item.lat, lng: item.lng });
                                  setDestinationInput(`${item.shortLabel}, ${item.subtitle}`);
                                  setDestinationDropdownOpen(false);
                                  setMapError(null);
                                }}
                                className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer flex items-start gap-2.5 ${
                                  isNightMode ? 'hover:bg-[#1E293B]' : 'hover:bg-[#FFFBEB]'
                                }`}
                              >
                                <Flag
                                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                                    isNightMode ? 'text-[#FACC15]' : 'text-[#111827]'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div
                                    className={`text-xs font-bold truncate ${
                                      isNightMode ? 'text-white' : 'text-[#111827]'
                                    }`}
                                  >
                                    {item.shortLabel}
                                  </div>
                                  <div
                                    className={`text-[11px] truncate ${
                                      isNightMode ? 'text-[#94A3B8]' : 'text-slate-500'
                                    }`}
                                  >
                                    {item.subtitle}
                                  </div>
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                  </div>

                  {/* OSRM Real Route Telemetry (no prices until ride is confirmed) */}
                  <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#111827]">
                      <span className="inline-flex items-center gap-1.5">
                        <Route className="w-4 h-4 text-[#111827]" />
                        <span>Ruta real por calles (OSRM)</span>
                      </span>
                      {osrmRoute && (
                        <span className="font-mono-tabular px-2 py-0.5 rounded-lg bg-[#FACC15] text-[#111827] border border-[#111827]/20 text-[11px]">
                          {osrmRoute.distanceKm.toFixed(2)} km · ~{osrmRoute.durationMinutes} min
                        </span>
                      )}
                    </div>

                    {loadingRoute ? (
                      <div className="text-xs text-slate-600 flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Calculando kilómetros y tiempo estimado según tráfico...</span>
                      </div>
                    ) : osrmRoute ? (
                      <div className="text-[11px] text-slate-700 leading-relaxed">
                        <div className="font-semibold text-[#111827]">
                          Recorrido estimado de {osrmRoute.distanceKm.toFixed(2)} km · Duración ajustada por tráfico:{' '}
                          {Math.max(1, osrmRoute.durationMinutes - 5)}–{osrmRoute.durationMinutes + 5} min
                        </div>
                        {osrmRoute.isFallback && (
                          <div className="text-amber-800 mt-0.5">
                            Estimación directa temporal mientras responde el servidor de rutas.
                          </div>
                        )}
                      </div>
                    ) : routeError ? (
                      <div className="text-xs text-red-700 font-medium">{routeError}</div>
                    ) : (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Elige un destino en el buscador o arrastra el pin amarillo sobre el mapa para trazar la ruta por calles antes de confirmar tu {selectedVehicleMeta.label.toLowerCase()}.
                      </p>
                    )}
                  </div>

                  {/* Estimated Fare & Range Summary (shown only when route is traced) */}
                  <div className="rounded-2xl bg-[#111827] text-white p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] text-slate-400">
                        {osrmRoute
                          ? `Tarifa estimada del viaje · ${selectedVehicleMeta.label}`
                          : `Servicio · ${selectedVehicleMeta.label}`}
                      </div>
                      {osrmRoute ? (
                        <div className="font-mono-tabular text-xl sm:text-2xl font-bold text-[#FACC15] tracking-tight">
                          {formatCop(estimatedFareRange.minFare)} - {formatCop(estimatedFareRange.maxFare)}
                        </div>
                      ) : (
                        <div className="text-sm font-semibold text-amber-300 mt-1">
                          Selecciona origen y destino para ver el valor
                        </div>
                      )}
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {osrmRoute
                          ? `${osrmRoute.distanceKm.toFixed(2)} km · ~${osrmRoute.durationMinutes} min (tráfico Bogotá)`
                          : 'Elige tu destino en el mapa'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-400">Conductor asignado</div>
                      {targetMapDriver ? (
                        <button
                          type="button"
                          onClick={() =>
                            setReputationTarget({
                              uid: targetMapDriver.driverUid,
                              name: targetMapDriver.driverName,
                              photoUrl: targetMapDriver.driverPhoto || FALLBACK_DRIVER_IMG,
                              roleLabel: 'Conductor Moxi',
                              plate: targetMapDriver.plate,
                              ratingAvg: targetMapDriver.ratingAvg,
                              totalRides: targetMapDriver.totalRides,
                            })
                          }
                          className="mt-1 inline-flex items-center gap-2 text-right rounded-xl p-1.5 -mr-1.5 hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="inline-block px-2 py-0.5 rounded bg-[#FACC15] text-[#111827] font-mono-tabular text-xs font-bold">
                                {targetMapDriver.plate}
                              </span>
                            </div>
                            <div className="mt-1 flex justify-end">
                              <ReliabilityNameTag
                                name={targetMapDriver.driverName}
                                ratingAvg={targetMapDriver.ratingAvg}
                                compact
                              />
                            </div>
                            <div className="inline-flex items-center justify-end gap-1 text-[11px] font-bold text-[#FACC15] mt-0.5 underline">
                              <Star className="w-3 h-3 fill-[#FACC15] text-[#FACC15]" />
                              <span>
                                {formatTrustBadgeText(
                                  targetMapDriver.ratingAvg,
                                  targetMapDriver.totalRides
                                ).replace('★ ', '')}
                              </span>
                            </div>
                          </div>
                          <img
                            src={targetMapDriver.driverPhoto || FALLBACK_DRIVER_IMG}
                            alt={targetMapDriver.driverName}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                            }}
                            className={`w-12 h-12 rounded-xl object-cover shrink-0 ${
                              getReliabilitySemaphore(targetMapDriver.ratingAvg).avatarRingClass
                            }`}
                          />
                        </button>
                      ) : (
                        <div className="text-xs text-amber-300 font-medium mt-1">
                          Sin {selectedVehicleMeta.pluralLabel.toLowerCase()} cerca
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Nearby Available Vehicles List (filtered by selected vehicle type) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-medium">
                        {selectedVehicleMeta.pluralLabel} DISPONIBLE cerca ({matchingPlates.length})
                      </span>
                      {selectedMapPlate && (
                        <button
                          type="button"
                          onClick={() => setSelectedMapPlate('')}
                          className="text-[#111827] font-bold hover:underline cursor-pointer"
                        >
                          Usar más cercano
                        </button>
                      )}
                    </div>

                    {matchingPlates.length === 0 ? (
                      <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] p-3.5 text-xs text-slate-700">
                        No hay {selectedVehicleMeta.pluralLabel.toLowerCase()} en estado DISPONIBLE cerca en este momento. Cambia a otro vehículo abajo, espera unos segundos o usa <strong>Abordar en la calle</strong>.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#FEF08A]/70 max-h-48 overflow-y-auto border border-[#FEF08A] rounded-2xl bg-white">
                        {matchingPlates.map((item) => {
                          const isChosen = targetMapDriver?.plate === item.plate;
                          return (
                            <div
                              key={item.plate}
                              className={`py-2.5 px-3 flex items-center justify-between gap-2 transition-colors ${
                                isChosen ? 'bg-[#FACC15]/20' : 'hover:bg-slate-50'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setReputationTarget({
                                    uid: item.driverUid,
                                    name: item.driverName,
                                    photoUrl: item.driverPhoto || FALLBACK_DRIVER_IMG,
                                    roleLabel: 'Conductor Moxi',
                                    plate: item.plate,
                                    ratingAvg: item.ratingAvg,
                                    totalRides: item.totalRides,
                                  })
                                }
                                className="min-w-0 flex-1 flex items-center gap-2.5 text-left cursor-pointer group"
                                aria-label={`Ver estrellas y comentarios de ${item.driverName}`}
                              >
                                <img
                                  src={item.driverPhoto || FALLBACK_DRIVER_IMG}
                                  alt={item.driverName}
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).src = FALLBACK_DRIVER_IMG;
                                  }}
                                  className={`w-11 h-11 rounded-xl object-cover shrink-0 ${
                                    getReliabilitySemaphore(item.ratingAvg).avatarRingClass
                                  }`}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`font-mono-tabular font-bold text-[11px] px-1.5 py-0.5 rounded border shrink-0 ${
                                        isChosen
                                          ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                                          : 'bg-[#FACC15] text-[#111827] border-[#111827]'
                                      }`}
                                    >
                                      {selectedVehicleMeta.emoji} {item.plate}
                                    </span>
                                    <ReliabilityNameTag
                                      name={item.driverName}
                                      ratingAvg={item.ratingAvg}
                                      compact
                                    />
                                  </div>
                                  <div className="text-[11px] text-slate-600 flex items-center gap-1.5 flex-wrap mt-0.5">
                                    <span className="inline-flex items-center gap-0.5 font-bold text-[#111827] underline">
                                      <Star className="w-3 h-3 fill-[#FACC15] text-[#FACC15]" />
                                      {formatTrustBadgeText(item.ratingAvg, item.totalRides).replace(
                                        '★ ',
                                        ''
                                      )}
                                    </span>
                                    <span>·</span>
                                    <span className="truncate">{formatDistanceText(item.distanceMeters)}</span>
                                  </div>
                                </div>
                              </button>

                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedMapPlate(item.plate);
                                    setMapError(null);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                                    isChosen
                                      ? 'bg-[#111827] text-[#FACC15]'
                                      : 'bg-[#FFFBEB] border border-[#FEF08A] text-[#111827] hover:bg-[#FACC15]'
                                  }`}
                                >
                                  {isChosen ? 'Elegido ✓' : 'Elegir'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {mapError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                    >
                      {mapError}
                    </div>
                  )}

                  {renderVehicleTypeBottomBar()}

                  <button
                    type="submit"
                    disabled={requestingMapRide || matchingPlates.length === 0}
                    className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-500 text-[#111827] font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {selectedVehicleType === 'taxi' ? (
                      <CarTaxiFront className="w-5 h-5" />
                    ) : selectedVehicleType === 'carro' ? (
                      <Car className="w-5 h-5" />
                    ) : (
                      <Bike className="w-5 h-5" />
                    )}
                    {requestingMapRide
                      ? 'Enviando solicitud...'
                      : osrmRoute && targetMapDriver
                      ? `Solicitar ${selectedVehicleMeta.label.toLowerCase()} ${targetMapDriver.plate} (${formatCop(estimatedFareRange.minFare)} - ${formatCop(estimatedFareRange.maxFare)})`
                      : osrmRoute
                      ? `Solicitar ${selectedVehicleMeta.label.toLowerCase()} más cercano (${formatCop(estimatedFareRange.minFare)} - ${formatCop(estimatedFareRange.maxFare)})`
                      : `Solicitar ${selectedVehicleMeta.label.toLowerCase()}`}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Plate Scanner Modal for Street Boarding (Option 1) */}
      {showLiveCamera && (
        <LivePlateCameraModal
          mode="read-fill"
          title="Toma foto a la placa de la moto"
          subtitle="Enfoca la placa de la moto que tienes enfrente. Gemini leerá el código, validará al conductor en Supabase y activará tu viaje al instante."
          onClose={() => setShowLiveCamera(false)}
          onPlateRead={(plateText) => {
            setShowLiveCamera(false);
            void handleCheckAndStart(plateText, 'photo');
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
