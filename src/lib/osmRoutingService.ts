import { applyBogotaTrafficMinutes } from '../types/motoya';

export interface OsmLatLng {
  lat: number;
  lng: number;
}

export interface OsmPlaceSuggestion {
  id: string;
  displayName: string;
  shortLabel: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export interface OsrmRouteResult {
  coordinates: Array<[number, number]>;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationMinutes: number;
  rawDurationMinutes?: number;
  isFallback: boolean;
}

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  footway?: string;
  house_number?: string;
  neighbourhood?: string;
  suburb?: string;
  city_district?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  state?: string;
  amenity?: string;
  shop?: string;
  building?: string;
  aeroway?: string;
  public_transport?: string;
  station?: string;
}

interface NominatimItem {
  place_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  address?: NominatimAddress;
}

const searchCache = new Map<string, OsmPlaceSuggestion[]>();
const reverseCache = new Map<string, string>();
const routeCache = new Map<string, OsrmRouteResult>();

function formatShortNominatimLabel(item: NominatimItem): { shortLabel: string; subtitle: string } {
  const addr = item.address || {};
  const primaryName = (item.name || '').trim();
  const road = (addr.road || addr.pedestrian || addr.footway || '').trim();
  const roadFull = road && addr.house_number ? `${road} # ${addr.house_number}` : road;

  const shortLabel =
    primaryName ||
    roadFull ||
    addr.amenity ||
    addr.shop ||
    addr.aeroway ||
    addr.station ||
    (item.display_name || '').split(',')[0]?.trim() ||
    'Ubicación en Colombia';

  const localityParts = [
    roadFull && primaryName && roadFull !== primaryName ? roadFull : '',
    addr.neighbourhood || addr.suburb || addr.city_district || '',
    addr.city || addr.town || addr.village || addr.municipality || '',
    addr.state || '',
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  const uniqueParts: string[] = [];
  for (const part of localityParts) {
    if (!uniqueParts.includes(part) && part.toLowerCase() !== shortLabel.toLowerCase()) {
      uniqueParts.push(part);
    }
  }

  const subtitle =
    uniqueParts.slice(0, 3).join(', ') ||
    (item.display_name || '').split(',').slice(1, 4).join(',').trim() ||
    'Colombia';

  return { shortLabel, subtitle };
}

export async function searchColombiaAddresses(
  rawQuery: string,
  options?: { near?: OsmLatLng | null; signal?: AbortSignal }
): Promise<OsmPlaceSuggestion[]> {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  const nearKey = options?.near
    ? `${options.near.lat.toFixed(2)},${options.near.lng.toFixed(2)}`
    : 'co';
  const cacheKey = `${query.toLowerCase()}|${nearKey}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const viewbox =
    options?.near &&
    Number.isFinite(options.near.lat) &&
    Number.isFinite(options.near.lng)
      ? `${(options.near.lng - 0.35).toFixed(4)},${(options.near.lat + 0.35).toFixed(4)},${(
          options.near.lng + 0.35
        ).toFixed(4)},${(options.near.lat - 0.35).toFixed(4)}`
      : '';

  const proxyUrl = new URL('/api/osm/search', window.location.origin);
  proxyUrl.searchParams.set('q', query);
  if (viewbox) proxyUrl.searchParams.set('viewbox', viewbox);

  let rawItems: NominatimItem[] | null = null;
  try {
    const proxyRes = await fetch(proxyUrl.toString(), {
      method: 'GET',
      signal: options?.signal,
      headers: { Accept: 'application/json' },
    });
    if (proxyRes.ok) {
      rawItems = (await proxyRes.json()) as NominatimItem[];
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
  }

  if (!rawItems) {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('q', query);
    url.searchParams.set('countrycodes', 'co');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '6');
    url.searchParams.set('accept-language', 'es');
    if (viewbox) {
      url.searchParams.set('viewbox', viewbox);
    }

    const res = await fetch(url.toString(), {
      method: 'GET',
      signal: options?.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      throw new Error(`Nominatim devolvió estado ${res.status}`);
    }
    rawItems = (await res.json()) as NominatimItem[];
  }
  const suggestions: OsmPlaceSuggestion[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const { shortLabel, subtitle } = formatShortNominatimLabel(item);
    suggestions.push({
      id: String(item.place_id ?? `${lat}_${lng}_${i}`),
      displayName: item.display_name || `${shortLabel}, ${subtitle}`,
      shortLabel,
      subtitle,
      lat,
      lng,
    });
  }

  searchCache.set(cacheKey, suggestions);
  return suggestions;
}

export async function reverseGeocodeColombia(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<string> {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = reverseCache.get(key);
  if (cached) return cached;

  const fallbackLabel = `Pin en mapa (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

  try {
    const proxyUrl = new URL('/api/osm/reverse', window.location.origin);
    proxyUrl.searchParams.set('lat', String(lat));
    proxyUrl.searchParams.set('lon', String(lng));

    let item: NominatimItem | null = null;
    try {
      const proxyRes = await fetch(proxyUrl.toString(), {
        method: 'GET',
        signal,
        headers: { Accept: 'application/json' },
      });
      if (proxyRes.ok) {
        item = (await proxyRes.json()) as NominatimItem;
      }
    } catch {
      // Fall back to direct Nominatim below
    }

    if (!item) {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lng));
      url.searchParams.set('zoom', '18');
      url.searchParams.set('addressdetails', '1');
      url.searchParams.set('accept-language', 'es');

      const res = await fetch(url.toString(), {
        method: 'GET',
        signal,
        headers: {
          Accept: 'application/json',
        },
      });
      if (!res.ok) return fallbackLabel;
      item = (await res.json()) as NominatimItem;
    }
    const { shortLabel, subtitle } = formatShortNominatimLabel(item);
    const cityPart = subtitle.split(',')[0]?.trim();
    const formatted =
      cityPart && cityPart.toLowerCase() !== shortLabel.toLowerCase() && cityPart !== 'Colombia'
        ? `${shortLabel}, ${cityPart}`
        : shortLabel;

    reverseCache.set(key, formatted);
    return formatted;
  } catch {
    return fallbackLabel;
  }
}

function haversineMetersLocal(a: OsmLatLng, b: OsmLatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * r * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export async function fetchOsrmStreetRoute(
  origin: OsmLatLng,
  destination: OsmLatLng,
  signal?: AbortSignal
): Promise<OsrmRouteResult> {
  const cacheKey = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}->${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
  const cached = routeCache.get(cacheKey);
  if (cached) return cached;

  try {
    type OsrmApiPayload = {
      code?: string;
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: {
          coordinates?: Array<[number, number]>;
        };
      }>;
    };

    let data: OsrmApiPayload | null = null;
    const proxyRouteUrl = new URL('/api/osm/route', window.location.origin);
    proxyRouteUrl.searchParams.set('fromLat', origin.lat.toFixed(6));
    proxyRouteUrl.searchParams.set('fromLng', origin.lng.toFixed(6));
    proxyRouteUrl.searchParams.set('toLat', destination.lat.toFixed(6));
    proxyRouteUrl.searchParams.set('toLng', destination.lng.toFixed(6));

    try {
      const proxyRes = await fetch(proxyRouteUrl.toString(), {
        method: 'GET',
        signal,
        headers: { Accept: 'application/json' },
      });
      if (proxyRes.ok) {
        data = (await proxyRes.json()) as OsrmApiPayload;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
    }

    if (!data) {
      const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(
        6
      )},${origin.lat.toFixed(6)};${destination.lng.toFixed(6)},${destination.lat.toFixed(
        6
      )}?overview=full&geometries=geojson&steps=false`;

      const res = await fetch(url, {
        method: 'GET',
        signal,
        headers: {
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        throw new Error(`OSRM error ${res.status}`);
      }

      data = (await res.json()) as OsrmApiPayload;
    }

    const route = data.routes?.[0];
    const rawCoords = route?.geometry?.coordinates || [];
    if (data.code !== 'Ok' || !route || rawCoords.length < 2) {
      throw new Error('OSRM no encontró una ruta vehicular.');
    }

    const coordinates: Array<[number, number]> = rawCoords
      .filter((pair) => Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
      .map(([lng, lat]) => [lat, lng]);

    const distanceMeters = Math.max(0, Math.round(Number(route.distance ?? 0)));
    const distanceKm = Number((distanceMeters / 1000).toFixed(2));
    const durationSeconds = Math.max(60, Math.round(Number(route.duration ?? 60)));
    const rawDurationMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const durationMinutes = applyBogotaTrafficMinutes(rawDurationMinutes);

    const result: OsrmRouteResult = {
      coordinates,
      distanceMeters,
      distanceKm,
      durationSeconds: durationMinutes * 60,
      durationMinutes,
      rawDurationMinutes,
      isFallback: false,
    };

    routeCache.set(cacheKey, result);
    return result;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }

    const straightMeters = haversineMetersLocal(origin, destination);
    const estRoadMeters = Math.max(200, Math.round(straightMeters * 1.3));
    const estKm = Number((estRoadMeters / 1000).toFixed(2));
    const rawEstMinutes = Math.max(2, Math.round((estKm / 24) * 60));
    const estMinutes = applyBogotaTrafficMinutes(rawEstMinutes);
    return {
      coordinates: [
        [origin.lat, origin.lng],
        [destination.lat, destination.lng],
      ],
      distanceMeters: estRoadMeters,
      distanceKm: estKm,
      durationSeconds: estMinutes * 60,
      durationMinutes: estMinutes,
      rawDurationMinutes: rawEstMinutes,
      isFallback: true,
    };
  }
}

export function resolveCityDefaultCenter(cityLabel?: string): OsmLatLng {
  const clean = (cityLabel || '').trim().toLowerCase();
  if (clean.includes('medell')) return { lat: 6.2442, lng: -75.5812 };
  if (clean.includes('cali')) return { lat: 3.4516, lng: -76.532 };
  if (clean.includes('barranquilla')) return { lat: 10.9685, lng: -74.7813 };
  if (clean.includes('cartagena')) return { lat: 10.391, lng: -75.4794 };
  if (clean.includes('bucaramanga')) return { lat: 7.1193, lng: -73.1227 };
  if (clean.includes('pereira')) return { lat: 4.8087, lng: -75.6906 };
  if (clean.includes('manizales')) return { lat: 5.0703, lng: -75.5138 };
  if (clean.includes('santa marta')) return { lat: 11.2408, lng: -74.199 };
  if (clean.includes('cúcuta') || clean.includes('cucuta')) return { lat: 7.8939, lng: -72.5078 };
  if (clean.includes('ibagu')) return { lat: 4.4389, lng: -75.2322 };
  if (clean.includes('villavicencio')) return { lat: 4.142, lng: -73.6266 };
  return { lat: 4.6533, lng: -74.0836 }; // Bogotá, Colombia
}
