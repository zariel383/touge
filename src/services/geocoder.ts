export interface GeocoderResult {
  title: string;
  lat: number;
  lng: number;
  source: 'coord' | 'gsi' | 'nominatim';
}

interface GsiAddressFeature {
  geometry?: {
    coordinates?: unknown;
  };
  properties?: {
    title?: string;
  };
}

interface NominatimItem {
  display_name?: string;
  lat?: string;
  lon?: string;
}

const GEOCODER_TIMEOUT_MS = 8000;

function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function parseCoordinateOrGoogleMapsUrl(raw: string): { lat: number; lng: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }

  const patterns: readonly RegExp[] = [
    // Google Maps exact pin coordinate (!3dLAT!4dLNG) takes priority over viewport (@)
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    // Query parameters (q=, query=, ll=, destination=)
    /[?&](?:q|query|ll|destination)=\s*(-?\d+(?:\.\d+)?)\s*[,]\s*(-?\d+(?:\.\d+)?)/i,
    // Google Maps viewport (@lat,lng)
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    // Plain "lat, lng" or "lat lng"
    /^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/,
  ];

  for (const re of patterns) {
    const match = decoded.match(re);
    if (!match) continue;
    const lat = Number.parseFloat(match[1]);
    const lng = Number.parseFloat(match[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng };
    }
    return null;
  }

  return null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

export async function searchPlace(query: string): Promise<GeocoderResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const coord = parseCoordinateOrGoogleMapsUrl(trimmed);
  if (coord) {
    return [
      {
        title: `${coord.lat.toFixed(5)}, ${coord.lng.toFixed(5)}`,
        lat: coord.lat,
        lng: coord.lng,
        source: 'coord',
      },
    ];
  }

  // Primary: GSI AddressSearch API
  try {
    const gsiUrl = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(trimmed)}`;
    const features = await fetchJsonWithTimeout<GsiAddressFeature[]>(gsiUrl, GEOCODER_TIMEOUT_MS);
    if (Array.isArray(features) && features.length > 0) {
      const results: GeocoderResult[] = [];
      for (const f of features.slice(0, 6)) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        const title = f.properties?.title?.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        if (isValidLatLng(lat, lng)) {
          results.push({ title, lat, lng, source: 'gsi' });
        }
      }
      if (results.length > 0) {
        return results;
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  // Fallback: OpenStreetMap Nominatim (Japan)
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=jp&q=${encodeURIComponent(trimmed)}`;
    const items = await fetchJsonWithTimeout<NominatimItem[]>(nominatimUrl, GEOCODER_TIMEOUT_MS);
    if (Array.isArray(items) && items.length > 0) {
      const results: GeocoderResult[] = [];
      for (const item of items) {
        const lat = item.lat ? Number.parseFloat(item.lat) : Number.NaN;
        const lng = item.lon ? Number.parseFloat(item.lon) : Number.NaN;
        const title = item.display_name?.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        if (isValidLatLng(lat, lng)) {
          results.push({ title, lat, lng, source: 'nominatim' });
        }
      }
      return results;
    }
  } catch {
    return [];
  }

  return [];
}
