import type { OsmRoadAttributes, RawWay } from '../engine/types';

export interface GeoBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

interface OverpassGeomPoint {
  lat: number;
  lon: number;
}

interface OverpassElement {
  type: string;
  id: number;
  nodes?: number[];
  tags?: Record<string, string>;
  geometry?: OverpassGeomPoint[];
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

const OVERPASS_MIRRORS: readonly { name: string; url: string }[] = [
  { name: 'overpass-api.de', url: 'https://overpass-api.de/api/interpreter' },
  { name: 'overpass.kumi.systems', url: 'https://overpass.kumi.systems/api/interpreter' },
  { name: 'maps.mail.ru', url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter' },
];

const MAX_LAT_SPAN = 0.032;
const MAX_LNG_SPAN = 0.042;
const MIRROR_TIMEOUT_MS = 16000;

const HIGHWAY_LANE_WIDTH_FALLBACK: Readonly<Record<string, number>> = {
  trunk: 3.25,
  trunk_link: 3.25,
  primary: 3.25,
  primary_link: 3.25,
  secondary: 3.0,
  secondary_link: 3.0,
  tertiary: 2.75,
  tertiary_link: 2.75,
  unclassified: 2.2,
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function parsePositiveFloat(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().replace(',', '.');
  const match = normalized.match(/^(\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = raw.trim().match(/^(\d+)/);
  if (!match) return undefined;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function parseMaxSpeedKmh(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'none' || cleaned === 'walk' || cleaned === 'signals') return undefined;
  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*(km\/h|kph|mph)?/);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  if (match[2] === 'mph') {
    return Math.round(value * 1.60934);
  }
  return value;
}

function estimateMuHint(surface: string | undefined): number | undefined {
  if (!surface) return undefined;
  const s = surface.trim().toLowerCase();
  if (s === 'gravel' || s === 'unpaved' || s === 'dirt' || s === 'sand' || s === 'grass') {
    return 0.5;
  }
  if (s === 'cobblestone' || s === 'sett') {
    return 0.62;
  }
  if (s === 'concrete') {
    return 0.78;
  }
  if (s === 'asphalt' || s === 'paved') {
    return undefined;
  }
  return undefined;
}

export function parseOsmAttributes(
  tags: Record<string, string> | undefined,
  highway: string,
): OsmRoadAttributes {
  const lanes = parsePositiveInt(tags?.lanes);
  const widthM = parsePositiveFloat(tags?.width);
  const rawSurface = tags?.surface?.trim().toLowerCase();
  const surface = rawSurface ? rawSurface : undefined;
  const maxspeedKmh = parseMaxSpeedKmh(tags?.maxspeed);
  const oneway = tags?.oneway === 'yes' ? true : undefined;

  let rawLaneWidth: number;
  if (widthM !== undefined && lanes !== undefined) {
    rawLaneWidth = widthM / lanes;
  } else if (widthM !== undefined && oneway) {
    rawLaneWidth = widthM;
  } else if (widthM !== undefined) {
    rawLaneWidth = widthM / 2;
  } else {
    rawLaneWidth = HIGHWAY_LANE_WIDTH_FALLBACK[highway] ?? 2.75;
  }

  const estimatedLaneWidthM = clamp(rawLaneWidth, 1.8, 4.5);
  const estimatedMuHint = estimateMuHint(surface);

  const attrs: OsmRoadAttributes = {
    estimatedLaneWidthM,
  };
  if (lanes !== undefined) attrs.lanes = lanes;
  if (widthM !== undefined) attrs.widthM = widthM;
  if (surface !== undefined) attrs.surface = surface;
  if (maxspeedKmh !== undefined) attrs.maxspeedKmh = maxspeedKmh;
  if (oneway !== undefined) attrs.oneway = oneway;
  if (estimatedMuHint !== undefined) attrs.estimatedMuHint = estimatedMuHint;

  return attrs;
}

function clampBounds(bounds: GeoBounds): GeoBounds {
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;
  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLng = (bounds.east + bounds.west) / 2;

  const halfLat = Math.min(Math.max(latSpan, 0), MAX_LAT_SPAN) / 2;
  const halfLng = Math.min(Math.max(lngSpan, 0), MAX_LNG_SPAN) / 2;

  return {
    south: centerLat - halfLat,
    north: centerLat + halfLat,
    west: centerLng - halfLng,
    east: centerLng + halfLng,
  };
}

function buildOverpassQuery(bounds: GeoBounds, roadFilters: string[]): string {
  const regex = roadFilters
    .map((f) => f.trim())
    .filter((f) => f.length > 0)
    .join('|');
  const bbox = `${bounds.south.toFixed(6)},${bounds.west.toFixed(6)},${bounds.north.toFixed(6)},${bounds.east.toFixed(6)}`;
  return `[out:json][timeout:15];way["highway"~"^(${regex})$"](${bbox});out body geom;`;
}

export async function fetchOverpassByBounds(
  bounds: GeoBounds,
  roadFilters: string[],
  onStatus?: (title: string, sub: string) => void,
): Promise<RawWay[]> {
  const validFilters = roadFilters.map((f) => f.trim()).filter((f) => f.length > 0);
  if (validFilters.length === 0) {
    throw new Error('道路種別フィルタを1つ以上選択してください。');
  }

  const clamped = clampBounds(bounds);
  const query = buildOverpassQuery(clamped, validFilters);
  const body = `data=${encodeURIComponent(query)}`;

  let lastError: Error | null = null;

  for (let i = 0; i < OVERPASS_MIRRORS.length; i++) {
    const mirror = OVERPASS_MIRRORS[i];
    const isRetry = i > 0;
    onStatus?.(
      isRetry ? '別ミラーへ切替中' : '道路データを取得中',
      `${mirror.name} (${i + 1}/${OVERPASS_MIRRORS.length})`,
    );

    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), MIRROR_TIMEOUT_MS);

    try {
      const response = await fetch(mirror.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} (${mirror.name})`);
      }

      const json = (await response.json()) as OverpassResponse;
      const elements = Array.isArray(json.elements) ? json.elements : [];

      const ways: RawWay[] = [];
      for (const el of elements) {
        if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) {
          continue;
        }
        const coords: [number, number][] = [];
        for (const pt of el.geometry) {
          if (Number.isFinite(pt.lat) && Number.isFinite(pt.lon)) {
            coords.push([pt.lat, pt.lon]);
          }
        }
        if (coords.length < 2) continue;

        const tags = el.tags;
        const highway = tags?.highway ?? 'unclassified';
        const name = tags?.name || tags?.ref || highway;
        const osmAttrs = parseOsmAttributes(tags, highway);

        const way: RawWay = {
          id: el.id,
          name,
          highway,
          coords,
          osmAttrs,
        };
        if (Array.isArray(el.nodes) && el.nodes.length > 0) {
          way.nodeIds = el.nodes;
        }
        if (tags) {
          way.tags = tags;
        }
        ways.push(way);
      }

      return ways;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = new Error(`タイムアウト: ${mirror.name} (${MIRROR_TIMEOUT_MS / 1000}s)`);
      } else if (err instanceof Error) {
        lastError = err;
      } else {
        lastError = new Error(`通信エラー: ${mirror.name}`);
      }
      if (i < OVERPASS_MIRRORS.length - 1) {
        onStatus?.(
          '応答エラーのため再試行中',
          `${mirror.name} 失敗 -> ${OVERPASS_MIRRORS[i + 1].name}`,
        );
      }
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  }

  throw lastError ?? new Error('すべてのOverpassミラーからの取得に失敗しました。');
}
