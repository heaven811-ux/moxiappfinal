import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Flag, MapPin, Navigation, Users } from 'lucide-react';
import {
  resolveVehicleType,
  VEHICLE_TYPE_META,
  type DemandRadarSummary,
  type MotorcyclePlate,
  type RideSession,
  type VehicleType,
} from '../types/motoya';
import { fetchOsrmStreetRoute, resolveCityDefaultCenter } from '../lib/osmRoutingService';

export interface MapLatLng {
  lat: number;
  lng: number;
}

interface CityMapBackdropProps {
  availablePlates?: MotorcyclePlate[];
  selectedVehicleType?: VehicleType | null;
  selectedPlate?: string;
  onSelectPlate?: (plate: string) => void;
  activeRide?: RideSession | null;
  cityLabel?: string;
  mode?: 'passenger' | 'driver';
  driverOnline?: boolean;
  driverPlate?: string;
  driverStatusLabel?: string;
  destinationLabel?: string;
  estimatedFareLabel?: string;
  gpsActive?: boolean;
  userCoords?: (MapLatLng & { headingDegrees?: number | null }) | null;
  demandRadar?: DemandRadarSummary | null;
  selectedDemandZoneId?: string | null;
  onSelectDemandZone?: (zoneId: string) => void;
  // Interactive OpenStreetMap + Nominatim + OSRM Route Props
  interactiveRouteMode?: boolean;
  originCoords?: MapLatLng | null;
  originLabel?: string;
  destinationCoords?: MapLatLng | null;
  routeCoordinates?: Array<[number, number]>;
  routeSummaryLabel?: string;
  activePinTarget?: 'origin' | 'destination';
  onChangeActivePinTarget?: (target: 'origin' | 'destination') => void;
  onOriginPinMoved?: (coords: MapLatLng) => void;
  onDestinationPinMoved?: (coords: MapLatLng) => void;
  onCenterOnGps?: () => void;
  isNightMode?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDistanceBadge(meters?: number | null): string | null {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return null;
  if (meters < 1000) return `${Math.max(10, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function CityMapBackdrop({
  availablePlates = [],
  selectedVehicleType = null,
  selectedPlate,
  onSelectPlate,
  activeRide,
  cityLabel = 'Colombia',
  mode = 'passenger',
  driverOnline = false,
  driverPlate,
  driverStatusLabel,
  destinationLabel,
  estimatedFareLabel,
  gpsActive = false,
  userCoords,
  demandRadar,
  selectedDemandZoneId,
  onSelectDemandZone,
  interactiveRouteMode = false,
  originCoords,
  originLabel,
  destinationCoords,
  routeCoordinates,
  routeSummaryLabel,
  activePinTarget = 'destination',
  onChangeActivePinTarget,
  onOriginPinMoved,
  onDestinationPinMoved,
  onCenterOnGps,
  isNightMode = false,
}: CityMapBackdropProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const pinsLayerRef = useRef<L.LayerGroup | null>(null);
  const vehiclesLayerRef = useRef<L.LayerGroup | null>(null);
  const vehicleMarkersMapRef = useRef<Map<string, L.Marker>>(new Map());
  const vehicleMarkerMetaRef = useRef<Map<string, string>>(new Map());
  const demandLayerRef = useRef<L.LayerGroup | null>(null);
  const hasCenteredOnUserRef = useRef<boolean>(false);
  const lastFittedRouteKeyRef = useRef<string>('');
  const [mapZoom, setMapZoom] = useState<number>(14);

  // Keep latest callbacks/mode in refs so map click handlers never stale-close
  const interactiveRef = useRef(interactiveRouteMode);
  const activePinTargetRef = useRef(activePinTarget);
  const onOriginPinMovedRef = useRef(onOriginPinMoved);
  const onDestinationPinMovedRef = useRef(onDestinationPinMoved);
  const onSelectPlateRef = useRef(onSelectPlate);
  const onSelectDemandZoneRef = useRef(onSelectDemandZone);

  interactiveRef.current = interactiveRouteMode;
  activePinTargetRef.current = activePinTarget;
  onOriginPinMovedRef.current = onOriginPinMoved;
  onDestinationPinMovedRef.current = onDestinationPinMoved;
  onSelectPlateRef.current = onSelectPlate;
  onSelectDemandZoneRef.current = onSelectDemandZone;

  const defaultCenter = useMemo(() => resolveCityDefaultCenter(cityLabel), [cityLabel]);
  const liveVehicleCoords = useMemo<MapLatLng | null>(() => {
    if (activeRide?.status === 'active') {
      if (mode === 'driver' && userCoords && Number.isFinite(userCoords.lat) && Number.isFinite(userCoords.lng)) {
        return { lat: userCoords.lat, lng: userCoords.lng };
      }
      if (
        typeof activeRide.gpsLock?.driverLat === 'number' &&
        Number.isFinite(activeRide.gpsLock.driverLat) &&
        typeof activeRide.gpsLock?.driverLng === 'number' &&
        Number.isFinite(activeRide.gpsLock.driverLng)
      ) {
        return { lat: activeRide.gpsLock.driverLat, lng: activeRide.gpsLock.driverLng };
      }
    }
    return userCoords ? { lat: userCoords.lat, lng: userCoords.lng } : null;
  }, [
    activeRide?.status,
    activeRide?.gpsLock?.driverLat,
    activeRide?.gpsLock?.driverLng,
    mode,
    userCoords,
  ]);

  const baseCenter = useMemo(
    () => originCoords ?? liveVehicleCoords ?? defaultCenter,
    [originCoords, liveVehicleCoords, defaultCenter]
  );

  const prevBearingPosRef = useRef<MapLatLng | null>(null);
  const [computedHeadingDeg, setComputedHeadingDeg] = useState<number>(0);

  useEffect(() => {
    const incomingHeading = userCoords?.headingDegrees;
    if (typeof incomingHeading === 'number' && Number.isFinite(incomingHeading)) {
      setComputedHeadingDeg(Math.round(((incomingHeading % 360) + 360) % 360));
    }
    const pos = liveVehicleCoords;
    if (!pos) return;
    const prev = prevBearingPosRef.current;
    if (!prev) {
      prevBearingPosRef.current = pos;
      return;
    }
    const approxMeters = Math.hypot((pos.lat - prev.lat) * 111320, (pos.lng - prev.lng) * 111320);
    if (approxMeters >= 4) {
      if (typeof incomingHeading !== 'number' || !Number.isFinite(incomingHeading)) {
        const toRad = (d: number) => (d * Math.PI) / 180;
        const toDeg = (r: number) => (r * 180) / Math.PI;
        const phi1 = toRad(prev.lat);
        const phi2 = toRad(pos.lat);
        const dLambda = toRad(pos.lng - prev.lng);
        const y = Math.sin(dLambda) * Math.cos(phi2);
        const x =
          Math.cos(phi1) * Math.sin(phi2) -
          Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
        setComputedHeadingDeg(Math.round((toDeg(Math.atan2(y, x)) + 360) % 360));
      }
      prevBearingPosRef.current = pos;
    }
  }, [userCoords?.headingDegrees, liveVehicleCoords]);

  const [activeRideRouteCoords, setActiveRideRouteCoords] = useState<Array<[number, number]>>([]);

  useEffect(() => {
    if (routeCoordinates && routeCoordinates.length >= 2) {
      setActiveRideRouteCoords([]);
      return;
    }
    if (
      !activeRide ||
      typeof activeRide.pickupLat !== 'number' ||
      typeof activeRide.pickupLng !== 'number' ||
      typeof activeRide.destinationLat !== 'number' ||
      typeof activeRide.destinationLng !== 'number'
    ) {
      setActiveRideRouteCoords([]);
      return;
    }

    const controller = new AbortController();
    void fetchOsrmStreetRoute(
      { lat: activeRide.pickupLat, lng: activeRide.pickupLng },
      { lat: activeRide.destinationLat, lng: activeRide.destinationLng },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted && res.coordinates.length >= 2) {
          setActiveRideRouteCoords(res.coordinates);
        }
      })
      .catch(() => {
        // Fallback dashed line handles unavailable route
      });

    return () => controller.abort();
  }, [
    routeCoordinates,
    activeRide?.rideId,
    activeRide?.pickupLat,
    activeRide?.pickupLng,
    activeRide?.destinationLat,
    activeRide?.destinationLng,
  ]);

  const effectiveRouteCoords =
    routeCoordinates && routeCoordinates.length >= 2
      ? routeCoordinates
      : activeRideRouteCoords.length >= 2
      ? activeRideRouteCoords
      : undefined;

  // Initialize real OpenStreetMap Leaflet instance once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapInstanceRef.current) return;

    const map = L.map(el, {
      center: [baseCenter.lat, baseCenter.lng],
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    demandLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    vehiclesLayerRef.current = L.layerGroup().addTo(map);
    pinsLayerRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!interactiveRef.current) return;
      const next = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      if (activePinTargetRef.current === 'origin') {
        onOriginPinMovedRef.current?.(next);
      } else {
        onDestinationPinMovedRef.current?.(next);
      }
    });

    mapInstanceRef.current = map;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      resizeObserver.observe(el);
    }

    return () => {
      resizeObserver?.disconnect();
      vehicleMarkersMapRef.current.clear();
      vehicleMarkerMetaRef.current.clear();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      demandLayerRef.current = null;
      routeLayerRef.current = null;
      vehiclesLayerRef.current = null;
      pinsLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  // Re-center once when real GPS first resolves and no route bounds are active
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !userCoords) return;
    if (!hasCenteredOnUserRef.current && (!effectiveRouteCoords || effectiveRouteCoords.length < 2)) {
      hasCenteredOnUserRef.current = true;
      map.setView([userCoords.lat, userCoords.lng], 15, { animate: true });
    }
  }, [userCoords, effectiveRouteCoords]);

  // Draw OSRM street route (double black casing + yellow road line)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const drawStreetPolylineAndFit = (coords: Array<[number, number]>) => {
      L.polyline(coords, {
        color: '#111827',
        weight: 8,
        opacity: 0.92,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layer);

      const yellowLine = L.polyline(coords, {
        color: '#FACC15',
        weight: 4.5,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layer);

      const routeKey =
        activeRide?.status === 'active'
          ? `ride:${activeRide.rideId}`
          : `${coords.length}:${coords[0][0].toFixed(4)},${coords[0][1].toFixed(
              4
            )}->${coords[coords.length - 1][0].toFixed(4)},${coords[coords.length - 1][1].toFixed(4)}`;

      if (lastFittedRouteKeyRef.current !== routeKey) {
        lastFittedRouteKeyRef.current = routeKey;
        const bounds = yellowLine.getBounds();
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [48, 48], maxZoom: 16 });
        }
      }
    };

    let coordsToDraw = effectiveRouteCoords;
    const trimRouteBehindVehicle = (
      route: Array<[number, number]>,
      pos: MapLatLng
    ): Array<[number, number]> => {
      if (!route || route.length < 2) return route;
      let closestIdx = 0;
      let minDist = Infinity;
      for (let i = 0; i < route.length; i++) {
        const [lat, lng] = route[i];
        const dist = Math.hypot(lat - pos.lat, lng - pos.lng);
        if (dist < minDist) {
          minDist = dist;
          closestIdx = i;
        }
      }
      // Advance past closestIdx if the vehicle is already closer to the next vertex along the route
      let nextStartIdx = closestIdx + 1;
      if (nextStartIdx >= route.length) {
        return [[pos.lat, pos.lng], route[route.length - 1]];
      }
      const remaining = route.slice(nextStartIdx);
      if (remaining.length === 0) {
        return [[pos.lat, pos.lng], route[route.length - 1]];
      }
      return [[pos.lat, pos.lng], ...remaining];
    };

    const activeVehiclePos = liveVehicleCoords;
    if (
      activeRide?.status === 'active' &&
      activeRide?.driverAcknowledged &&
      activeVehiclePos &&
      coordsToDraw &&
      coordsToDraw.length >= 2
    ) {
      coordsToDraw = trimRouteBehindVehicle(coordsToDraw, activeVehiclePos);
    }

    if (coordsToDraw && coordsToDraw.length >= 2) {
      drawStreetPolylineAndFit(coordsToDraw);
      return;
    }

    if (originCoords && destinationCoords) {
      const controller = new AbortController();
      void fetchOsrmStreetRoute(originCoords, destinationCoords, controller.signal)
        .then((res) => {
          if (controller.signal.aborted || res.coordinates.length < 2) return;
          layer.clearLayers();
          drawStreetPolylineAndFit(res.coordinates);
        })
        .catch(() => {
          // Keep clean fallback if OSRM is temporarily unreachable
        });
      return () => controller.abort();
    }

    lastFittedRouteKeyRef.current = '';

    // Preview dashed line if activeRide has both pickup & destination coords without full polyline
    if (
      activeRide &&
      typeof activeRide.pickupLat === 'number' &&
      typeof activeRide.pickupLng === 'number' &&
      typeof activeRide.destinationLat === 'number' &&
      typeof activeRide.destinationLng === 'number'
    ) {
      const pts: Array<[number, number]> = [
        [activeRide.pickupLat, activeRide.pickupLng],
        [activeRide.destinationLat, activeRide.destinationLng],
      ];
      L.polyline(pts, {
        color: '#111827',
        weight: 6,
        opacity: 0.85,
        dashArray: '8 8',
      }).addTo(layer);
      L.polyline(pts, {
        color: '#FACC15',
        weight: 3,
        opacity: 1,
        dashArray: '8 8',
      }).addTo(layer);
    }
  }, [
    effectiveRouteCoords,
    originCoords,
    destinationCoords,
    activeRide,
    liveVehicleCoords?.lat,
    liveVehicleCoords?.lng,
  ]);

  // Draw Origin, Destination, User GPS & Active Ride Pins
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = pinsLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    if (interactiveRouteMode) {
      if (originCoords) {
        const cleanOriginLabel = escapeHtml((originLabel || 'Origen').slice(0, 28));
        const originIcon = L.divIcon({
          className: '',
          iconSize: [140, 56],
          iconAnchor: [70, 44],
          html: `
            <div style="display:flex;flex-direction:column;align-items:center;cursor:grab;">
              <div style="background:#111827;color:#FACC15;border:2px solid #FFFFFF;border-radius:10px;padding:3px 8px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,0.28);">
                Origen · ${cleanOriginLabel}
              </div>
              <div style="margin-top:3px;width:18px;height:18px;border-radius:9999px;background:#111827;border:3px solid #FACC15;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></div>
            </div>
          `,
        });
        const marker = L.marker([originCoords.lat, originCoords.lng], {
          icon: originIcon,
          draggable: true,
          zIndexOffset: 500,
        }).addTo(layer);
        marker.on('dragend', () => {
          const p = marker.getLatLng();
          onOriginPinMovedRef.current?.({
            lat: Number(p.lat.toFixed(6)),
            lng: Number(p.lng.toFixed(6)),
          });
        });
      }

      if (destinationCoords) {
        const cleanDestLabel = escapeHtml((destinationLabel || 'Destino').slice(0, 28));
        const destIcon = L.divIcon({
          className: '',
          iconSize: [148, 58],
          iconAnchor: [74, 46],
          html: `
            <div style="display:flex;flex-direction:column;align-items:center;cursor:grab;">
              <div style="background:#FACC15;color:#111827;border:2px solid #111827;border-radius:10px;padding:3px 8px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,0.26);">
                Destino · ${cleanDestLabel}
              </div>
              <div style="margin-top:3px;width:18px;height:18px;border-radius:6px;background:#FACC15;border:3px solid #111827;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>
            </div>
          `,
        });
        const marker = L.marker([destinationCoords.lat, destinationCoords.lng], {
          icon: destIcon,
          draggable: true,
          zIndexOffset: 520,
        }).addTo(layer);
        marker.on('dragend', () => {
          const p = marker.getLatLng();
          onDestinationPinMovedRef.current?.({
            lat: Number(p.lat.toFixed(6)),
            lng: Number(p.lng.toFixed(6)),
          });
        });
      }

      // If only one pin moved and no route yet, smoothly pan to the moved pin
      if (!routeCoordinates || routeCoordinates.length < 2) {
        const focus = destinationCoords || originCoords;
        if (focus) {
          map.panTo([focus.lat, focus.lng], { animate: true });
        }
      }
      return;
    }

    // Active ride mode pins
    if (activeRide) {
      if (typeof activeRide.pickupLat === 'number' && typeof activeRide.pickupLng === 'number') {
        const pickupIcon = L.divIcon({
          className: '',
          iconSize: [120, 46],
          iconAnchor: [60, 38],
          html: `
            <div style="display:flex;flex-direction:column;align-items:center;">
              <div style="background:#111827;color:#FACC15;border:2px solid #FFFFFF;border-radius:8px;padding:2px 7px;font-size:10px;font-weight:700;white-space:nowrap;">
                Recogida
              </div>
              <div style="margin-top:2px;width:14px;height:14px;border-radius:9999px;background:#111827;border:3px solid #FACC15;"></div>
            </div>
          `,
        });
        L.marker([activeRide.pickupLat, activeRide.pickupLng], { icon: pickupIcon }).addTo(layer);
      }

      if (
        typeof activeRide.destinationLat === 'number' &&
        typeof activeRide.destinationLng === 'number'
      ) {
        const destIcon = L.divIcon({
          className: '',
          iconSize: [130, 46],
          iconAnchor: [65, 38],
          html: `
            <div style="display:flex;flex-direction:column;align-items:center;">
              <div style="background:#FACC15;color:#111827;border:2px solid #111827;border-radius:8px;padding:2px 7px;font-size:10px;font-weight:800;white-space:nowrap;">
                ${escapeHtml((activeRide.destinationLabel || 'Destino').slice(0, 22))}
              </div>
              <div style="margin-top:2px;width:14px;height:14px;border-radius:4px;background:#FACC15;border:3px solid #111827;"></div>
            </div>
          `,
        });
        L.marker([activeRide.destinationLat, activeRide.destinationLng], { icon: destIcon }).addTo(
          layer
        );
      }

      const motoPoint = liveVehicleCoords ?? (
        typeof activeRide.pickupLat === 'number' && typeof activeRide.pickupLng === 'number'
          ? { lat: activeRide.pickupLat, lng: activeRide.pickupLng }
          : defaultCenter
      );
      const activeEmoji = VEHICLE_TYPE_META[resolveVehicleType(activeRide)].emoji;
      const motoIcon = L.divIcon({
        className: '',
        iconSize: [120, 40],
        iconAnchor: [60, 20],
        html: `
          <div style="display:inline-flex;align-items:center;gap:5px;background:#111827;color:#FFFFFF;border:2px solid #FACC15;border-radius:10px;padding:4px 9px;font-size:11px;font-weight:800;box-shadow:0 4px 10px rgba(0,0,0,0.3);white-space:nowrap;">
            <span>${activeEmoji}</span>
            <span>${escapeHtml(activeRide.plate)}</span>
          </div>
        `,
      });
      L.marker([motoPoint.lat, motoPoint.lng], { icon: motoIcon, zIndexOffset: 550 }).addTo(layer);
      return;
    }

    // Idle Passenger / Driver pin
    const labelText =
      mode === 'driver'
        ? driverOnline
          ? 'Tu moto · DISPONIBLE'
          : 'Tu moto'
        : gpsActive
        ? 'Tu GPS actual'
        : 'Tu punto';
    const userIcon = L.divIcon({
      className: '',
      iconSize: [140, 48],
      iconAnchor: [70, 38],
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;">
          <div style="background:#111827;color:#FACC15;border:2px solid #FFFFFF;border-radius:10px;padding:3px 9px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,0.25);">
            ${escapeHtml(labelText)}
          </div>
          <div style="margin-top:3px;width:16px;height:16px;border-radius:9999px;background:#111827;border:3px solid #FACC15;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>
        </div>
      `,
    });
    L.marker([baseCenter.lat, baseCenter.lng], { icon: userIcon, zIndexOffset: 400 }).addTo(layer);
  }, [
    interactiveRouteMode,
    originCoords,
    originLabel,
    destinationCoords,
    destinationLabel,
    routeCoordinates,
    activeRide,
    mode,
    driverOnline,
    gpsActive,
    baseCenter,
    userCoords,
    defaultCenter,
  ]);

  // Draw Nearby Available Vehicles (in-place marker updates by ID + zoom-based clustering)
  useEffect(() => {
    const layer = vehiclesLayerRef.current;
    const map = mapInstanceRef.current;
    const markersMap = vehicleMarkersMapRef.current;
    const metaMap = vehicleMarkerMetaRef.current;
    if (!layer) return;

    if (mode !== 'passenger' || activeRide) {
      if (markersMap.size > 0) {
        layer.clearLayers();
        markersMap.clear();
        metaMap.clear();
      }
      return;
    }

    const items = availablePlates.slice(0, 40).map((item, idx) => {
      const hasCoords =
        typeof item.currentLat === 'number' &&
        Number.isFinite(item.currentLat) &&
        typeof item.currentLng === 'number' &&
        Number.isFinite(item.currentLng);
      const lat = hasCoords
        ? item.currentLat!
        : baseCenter.lat + Math.sin(idx * 1.4) * 0.0045;
      const lng = hasCoords
        ? item.currentLng!
        : baseCenter.lng + Math.cos(idx * 1.4) * 0.0045;
      return { item, lat, lng, vType: resolveVehicleType(item) };
    });

    const shouldCluster = mapZoom < 15 && items.length > 1;
    const activeKeys = new Set<string>();

    const upsertMarker = (
      key: string,
      lat: number,
      lng: number,
      signature: string,
      zIndexOffset: number,
      buildIcon: () => L.DivIcon,
      onClick: () => void
    ) => {
      activeKeys.add(key);
      const existing = markersMap.get(key);
      if (existing) {
        const cur = existing.getLatLng();
        if (Math.abs(cur.lat - lat) > 1e-6 || Math.abs(cur.lng - lng) > 1e-6) {
          existing.setLatLng([lat, lng]);
        }
        if (metaMap.get(key) !== signature) {
          existing.setIcon(buildIcon());
          existing.setZIndexOffset(zIndexOffset);
          existing.off('click');
          existing.on('click', onClick);
          metaMap.set(key, signature);
        }
        return;
      }
      const marker = L.marker([lat, lng], {
        icon: buildIcon(),
        zIndexOffset,
      });
      marker.on('click', onClick);
      marker.addTo(layer);
      markersMap.set(key, marker);
      metaMap.set(key, signature);
    };

    const renderSingleVehicle = (entry: (typeof items)[number]) => {
      const { item, lat, lng, vType } = entry;
      const meta = VEHICLE_TYPE_META[vType];
      const isSelected = selectedPlate === item.plate;
      const isMatchesFilter = !selectedVehicleType || vType === selectedVehicleType;
      const distLabel = formatDistanceBadge(item.distanceMeters);
      const signature = `v|${vType}|${isSelected ? 1 : 0}|${isMatchesFilter ? 1 : 0}|${distLabel}`;
      const zIndexOffset = isSelected ? 500 : isMatchesFilter ? 360 : 220;

      upsertMarker(
        `veh:${item.plate}`,
        lat,
        lng,
        signature,
        zIndexOffset,
        () => {
          const bgColor = isSelected
            ? '#111827'
            : vType === 'taxi'
            ? '#FEF08A'
            : vType === 'carro'
            ? '#EFF6FF'
            : '#FFFFFF';
          const borderColor = isSelected
            ? '#FACC15'
            : vType === 'taxi'
            ? '#CA8A04'
            : vType === 'carro'
            ? '#2563EB'
            : '#111827';
          const textColor = isSelected ? '#FACC15' : vType === 'carro' ? '#1E3A8A' : '#111827';
          const tagLabel = vType === 'taxi' ? 'TAXI' : vType === 'carro' ? 'CARRO' : 'MOTO';

          return L.divIcon({
            className: '',
            iconSize: [148, 36],
            iconAnchor: [74, 18],
            html: `
              <div style="display:inline-flex;align-items:center;gap:5px;border-radius:10px;padding:4px 8px;font-size:11px;font-weight:800;white-space:nowrap;cursor:pointer;opacity:${
                isMatchesFilter ? '1' : '0.52'
              };box-shadow:0 3px 8px rgba(0,0,0,0.22);border:2px solid ${borderColor};background:${bgColor};color:${textColor};">
                <span>${meta.emoji}</span>
                <span style="font-size:9px;letter-spacing:0.03em;padding:1px 4px;border-radius:4px;background:${
                  isSelected ? '#FACC15' : borderColor
                };color:${isSelected ? '#111827' : '#FFFFFF'};">${tagLabel}</span>
                <span style="font-family:monospace;">${escapeHtml(item.plate)}</span>
                ${
                  distLabel
                    ? `<span style="font-size:10px;color:${
                        isSelected ? '#FFFFFF' : '#047857'
                      };font-weight:700;">${escapeHtml(distLabel)}</span>`
                    : ''
                }
              </div>
            `,
          });
        },
        () => {
          onSelectPlateRef.current?.(item.plate);
        }
      );
    };

    if (shouldCluster) {
      // Zoom-scaled degree grid (~68px screen cell) prevents panning jitter
      const cellLng = (360 / (256 * Math.pow(2, mapZoom))) * 68;
      const cosLat = Math.max(0.2, Math.cos((baseCenter.lat * Math.PI) / 180));
      const cellLat = cellLng * cosLat;
      const groups = new Map<string, typeof items>();

      for (const entry of items) {
        if (selectedPlate === entry.item.plate) {
          renderSingleVehicle(entry);
          continue;
        }
        const gx = Math.floor(entry.lng / cellLng);
        const gy = Math.floor(entry.lat / cellLat);
        const groupKey = `${gx}:${gy}`;
        const list = groups.get(groupKey);
        if (list) {
          list.push(entry);
        } else {
          groups.set(groupKey, [entry]);
        }
      }

      groups.forEach((group, groupKey) => {
        if (group.length === 1) {
          renderSingleVehicle(group[0]);
          return;
        }
        const avgLat = group.reduce((acc, g) => acc + g.lat, 0) / group.length;
        const avgLng = group.reduce((acc, g) => acc + g.lng, 0) / group.length;
        const hasMatch = !selectedVehicleType || group.some((g) => g.vType === selectedVehicleType);
        const count = group.length;
        const signature = `c|${count}|${hasMatch ? 1 : 0}|${mapZoom}|${avgLat.toFixed(4)}|${avgLng.toFixed(4)}`;

        upsertMarker(
          `cluster:${groupKey}`,
          avgLat,
          avgLng,
          signature,
          hasMatch ? 420 : 250,
          () =>
            L.divIcon({
              className: '',
              iconSize: [56, 38],
              iconAnchor: [28, 19],
              html: `
                <div style="display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:48px;height:36px;padding:0 10px;border-radius:9999px;background:#111827;color:#FACC15;border:2.5px solid #FACC15;font-size:12px;font-weight:900;box-shadow:0 4px 12px rgba(0,0,0,0.35);cursor:pointer;opacity:${
                  hasMatch ? '1' : '0.6'
                };">
                  <span>🏍️</span>
                  <span>${count}</span>
                </div>
              `,
            }),
          () => {
            if (map) {
              map.setView([avgLat, avgLng], Math.min(17, map.getZoom() + 2), { animate: true });
            }
          }
        );
      });
    } else {
      for (const entry of items) {
        renderSingleVehicle(entry);
      }
    }

    // Remove only stale markers no longer present
    Array.from(markersMap.keys()).forEach((key) => {
      if (!activeKeys.has(key)) {
        const marker = markersMap.get(key);
        if (marker) {
          layer.removeLayer(marker);
        }
        markersMap.delete(key);
        metaMap.delete(key);
      }
    });
  }, [availablePlates, selectedVehicleType, selectedPlate, mode, activeRide, baseCenter, mapZoom]);

  // Draw Demand Radar Zones (Driver Mode)
  useEffect(() => {
    const layer = demandLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (mode !== 'driver' || activeRide) return;

    const zones = demandRadar?.zones || [];
    zones.slice(0, 12).forEach((zone) => {
      if (typeof zone.approxLat !== 'number' || typeof zone.approxLng !== 'number') return;
      const isSelected = selectedDemandZoneId === zone.zoneId;
      const isHighDemand = zone.waitingCount >= 3;

      L.circle([zone.approxLat, zone.approxLng], {
        radius: zone.radiusMeters || 150,
        color: isSelected ? '#EA580C' : '#D97706',
        weight: isSelected ? 2.5 : 1.5,
        dashArray: '6 5',
        fillColor: isHighDemand ? '#F97316' : '#FACC15',
        fillOpacity: isSelected ? 0.28 : 0.18,
      }).addTo(layer);

      const zoneIcon = L.divIcon({
        className: '',
        iconSize: [48, 32],
        iconAnchor: [24, 16],
        html: `
          <div style="display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:34px;height:30px;padding:0 8px;border-radius:10px;font-size:11px;font-weight:800;cursor:pointer;box-shadow:0 3px 8px rgba(0,0,0,0.22);border:2px solid ${
            isSelected ? '#FFFFFF' : '#111827'
          };background:${
            isSelected ? '#111827' : isHighDemand ? '#EA580C' : '#FACC15'
          };color:${isSelected ? '#FACC15' : isHighDemand ? '#FFFFFF' : '#111827'};">
            <span>👥</span>
            <span>${zone.waitingCount}</span>
          </div>
        `,
      });
      const marker = L.marker([zone.approxLat, zone.approxLng], { icon: zoneIcon });
      marker.on('click', () => {
        onSelectDemandZoneRef.current?.(zone.zoneId);
      });
      marker.addTo(layer);
    });
  }, [demandRadar, selectedDemandZoneId, mode, activeRide]);

  const demandZones = mode === 'driver' && !activeRide ? demandRadar?.zones || [] : [];
  const selectedDemandZone =
    demandZones.find((z) => z.zoneId === selectedDemandZoneId) || null;

  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const target = userCoords ?? originCoords ?? defaultCenter;
    map.setView([target.lat, target.lng], 15, { animate: true });
    onCenterOnGps?.();
  };

  return (
    <div
      className={`relative isolate z-0 w-full ${
        interactiveRouteMode
          ? 'h-80 sm:h-96 lg:h-[620px]'
          : 'h-64 sm:h-80 lg:h-[620px]'
      } rounded-b-none sm:rounded-3xl overflow-hidden bg-[#EAECEF] border border-[#FEF08A] select-none`}
    >
      {/* Real OpenStreetMap Leaflet Canvas */}
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* Compass & Cardinal Coordinates (N, S, E, O) Widget */}
      {(() => {
        const cardinalDirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
        const cardinalLabel = cardinalDirs[Math.round(((computedHeadingDeg % 360) + 360) % 360 / 45) % 8];
        const coordSource = liveVehicleCoords ?? baseCenter;
        const hasBottomBar =
          (interactiveRouteMode && !activeRide) ||
          (mode === 'driver' && !activeRide && Boolean(selectedDemandZone));
        return (
          <div
            className={`absolute ${
              hasBottomBar ? 'bottom-16' : 'bottom-4'
            } left-3 z-[900] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md rounded-2xl px-2.5 py-2 shadow-lg border border-[#FEF08A] text-xs font-mono flex items-center gap-2.5 pointer-events-auto`}
          >
            {/* Cardinal Rose N / S / E / O */}
            <div
              className="relative w-11 h-11 rounded-full bg-[#111827] border-2 border-[#FACC15] text-white shrink-0 flex items-center justify-center shadow-inner"
              aria-label={`Brújula rumbo ${cardinalLabel} ${computedHeadingDeg} grados`}
            >
              <span className="absolute top-0.5 left-1/2 -translate-x-1/2 text-[8px] font-black text-[#FACC15] leading-none">
                N
              </span>
              <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] font-bold text-slate-300 leading-none">
                S
              </span>
              <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[8px] font-bold text-slate-300 leading-none">
                E
              </span>
              <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[8px] font-bold text-slate-300 leading-none">
                O
              </span>
              <div
                className="w-4 h-4 flex items-center justify-center transition-transform duration-300"
                style={{ transform: `rotate(${computedHeadingDeg}deg)` }}
              >
                <div className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[11px] border-b-red-500 -translate-y-0.5" />
              </div>
            </div>

            <div className="leading-tight">
              <div className="font-extrabold text-[#111827] dark:text-white flex items-center gap-1.5 text-[11px]">
                <span>
                  Rumbo: {cardinalLabel} ({computedHeadingDeg}°)
                </span>
                <span className={gpsActive ? 'text-emerald-600 font-bold' : 'text-amber-600 font-bold'}>
                  {gpsActive ? '● GPS' : '● Est.'}
                </span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-300 font-medium mt-0.5">
                Lat: {coordSource.lat.toFixed(5)} · Lng: {coordSource.lng.toFixed(5)}
              </div>
              <div className="text-[9px] text-slate-400 font-semibold tracking-wider">
                N · S · E · O
              </div>
            </div>
          </div>
        );
      })()}

      {/* Top Floating Location Bar */}
      <div className="absolute top-3 left-3 right-14 flex flex-wrap items-center justify-between gap-2 pointer-events-none z-[900]">
        <div className="bg-white/95 backdrop-blur-sm border border-[#FEF08A] rounded-xl px-3 py-1.5 shadow-sm flex items-center gap-2 text-xs font-medium text-[#111827]">
          <MapPin className="w-3.5 h-3.5 text-[#111827] shrink-0" />
          <span className="truncate max-w-[110px] sm:max-w-none">{cityLabel}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="text-slate-600 font-semibold truncate">
            {activeRide
              ? `Trayecto (${activeRide.plate})`
              : mode === 'driver'
              ? driverStatusLabel ||
                (driverOnline ? `DISPONIBLE (${driverPlate || 'Vehículo'})` : 'DESCONECTADO')
              : selectedVehicleType
              ? `${
                  availablePlates.filter((p) => resolveVehicleType(p) === selectedVehicleType)
                    .length
                } ${VEHICLE_TYPE_META[selectedVehicleType].pluralLabel.toLowerCase()} DISPONIBLE`
              : `${availablePlates.length} vehículos DISPONIBLE`}
          </span>
        </div>

        {(estimatedFareLabel || routeSummaryLabel) && !activeRide && (
          <div className="bg-[#111827] text-[#FACC15] border border-black/15 rounded-xl px-3 py-1.5 shadow-sm text-xs font-mono-tabular font-bold flex items-center gap-2">
            {routeSummaryLabel && <span className="text-white">{routeSummaryLabel}</span>}
            {routeSummaryLabel && estimatedFareLabel && <span className="text-slate-500">·</span>}
            {estimatedFareLabel && <span>{estimatedFareLabel}</span>}
          </div>
        )}

        {mode === 'driver' && !activeRide && demandRadar && (
          <div className="bg-[#111827]/95 text-white border border-[#FACC15]/50 rounded-xl px-3 py-1.5 shadow-sm text-xs font-mono-tabular font-bold flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#FACC15]" />
            <span>
              {demandRadar.totalWaitingNearby > 0
                ? `${demandRadar.totalWaitingNearby} esperando (< ${demandRadar.radiusKm} km)`
                : `Radar < ${demandRadar.radiusKm} km activo`}
            </span>
          </div>
        )}
      </div>

      {/* Interactive Pin Placement Bar (Pedir moto en el mapa) */}
      {interactiveRouteMode && !activeRide && (
        <div className="absolute bottom-3 left-3 right-28 sm:right-auto flex flex-wrap items-center gap-1.5 z-[900]">
          <div className="bg-white/95 backdrop-blur-sm border border-[#FEF08A] rounded-xl p-1 shadow-md flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeActivePinTarget?.('origin')}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                activePinTarget === 'origin'
                  ? 'bg-[#111827] text-[#FACC15]'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Navigation className="w-3 h-3" />
              <span>Mover Origen</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeActivePinTarget?.('destination')}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                activePinTarget === 'destination'
                  ? 'bg-[#FACC15] text-[#111827] border border-[#111827]'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Flag className="w-3 h-3" />
              <span>Mover Destino</span>
            </button>
          </div>
        </div>
      )}

      {/* Selected Demand Zone Callout (Driver Mode) */}
      {mode === 'driver' && !activeRide && selectedDemandZone && (
        <div className="absolute bottom-3 left-3 right-28 sm:right-auto sm:max-w-sm bg-[#111827]/95 text-white rounded-2xl px-3.5 py-2.5 shadow-lg border border-[#FACC15]/40 z-[900] pointer-events-none">
          <div className="text-xs font-bold text-[#FACC15]">{selectedDemandZone.label}</div>
          <div className="text-[11px] text-slate-300 mt-0.5 font-mono-tabular">
            {selectedDemandZone.distanceMeters !== null
              ? `A ~${formatDistanceBadge(selectedDemandZone.distanceMeters)} · `
              : ''}
            Radio aprox. {selectedDemandZone.radiusMeters} m · Ubicación anónima
          </div>
        </div>
      )}

      {/* Floating "Mi GPS" recenter button */}
      <button
        type="button"
        onClick={handleRecenter}
        title="Centrar mapa en mi ubicación"
        aria-label="Mi GPS"
        className="absolute bottom-4 right-3 z-[500] min-h-[42px] px-3 py-2 rounded-xl bg-white/95 hover:bg-white border border-[#FEF08A] shadow-md text-xs font-bold text-[#111827] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <Crosshair className="w-4 h-4 shrink-0" />
        <span>Mi GPS</span>
      </button>
    </div>
  );
}
