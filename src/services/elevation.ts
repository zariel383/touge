import type { DetectedCorner } from '../engine/types';

export interface ElevationSample {
  elev: number;
  source: string;
}

interface DemSource {
  readonly id: string;
  readonly label: string;
  readonly z: number;
  readonly urlPrefix: string;
}

const DEM_SOURCES: readonly DemSource[] = [
  {
    id: 'dem5a_png',
    label: 'DEM5A',
    z: 15,
    urlPrefix: 'https://cyberjapandata.gsi.go.jp/xyz/dem5a_png',
  },
  {
    id: 'dem5b_png',
    label: 'DEM5B',
    z: 15,
    urlPrefix: 'https://cyberjapandata.gsi.go.jp/xyz/dem5b_png',
  },
  {
    id: 'dem_png',
    label: 'DEM10B',
    z: 14,
    urlPrefix: 'https://cyberjapandata.gsi.go.jp/xyz/dem_png',
  },
];

const TILE_SIZE = 256;
const NODATA_VALUE = 8388608; // 2^23
const TWO_POW_24 = 16777216; // 2^24

const tileDataCache = new Map<string, Promise<Uint8ClampedArray | null>>();
const coordCache = new Map<string, Promise<ElevationSample | null>>();

export function decodeGsiElevation(r: number, g: number, b: number): number | null {
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  const ri = Math.trunc(r);
  const gi = Math.trunc(g);
  const bi = Math.trunc(b);
  const x = ri * 65536 + gi * 256 + bi;
  if (x === NODATA_VALUE) {
    return null;
  }
  const h = x < NODATA_VALUE ? x : x - TWO_POW_24;
  return h * 0.01;
}

function latLngToTilePixel(
  lat: number,
  lng: number,
  z: number,
): { tx: number; ty: number; px: number; py: number } {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const xFloat = ((lng + 180) / 360) * n;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tx = Math.floor(xFloat);
  const ty = Math.floor(yFloat);
  const px = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor((xFloat - tx) * TILE_SIZE)));
  const py = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor((yFloat - ty) * TILE_SIZE)));

  return { tx, ty, px, py };
}

function loadTilePixels(url: string): Promise<Uint8ClampedArray | null> {
  const cached = tileDataCache.get(url);
  if (cached) return cached;

  const promise = new Promise<Uint8ClampedArray | null>((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      resolve(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';

    const timeoutId = globalThis.setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      resolve(null);
    }, 10000);

    img.onload = () => {
      globalThis.clearTimeout(timeoutId);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        const imageData = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
        resolve(imageData.data);
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      globalThis.clearTimeout(timeoutId);
      resolve(null);
    };

    img.src = url;
  });

  tileDataCache.set(url, promise);
  return promise;
}

export async function getElevationAt(lat: number, lng: number): Promise<ElevationSample | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  const cached = coordCache.get(key);
  if (cached) return cached;

  const promise = (async (): Promise<ElevationSample | null> => {
    for (const source of DEM_SOURCES) {
      const { tx, ty, px, py } = latLngToTilePixel(lat, lng, source.z);
      const url = `${source.urlPrefix}/${source.z}/${tx}/${ty}.png`;
      const pixels = await loadTilePixels(url);
      if (!pixels) continue;

      const idx = (py * TILE_SIZE + px) * 4;
      const a = pixels[idx + 3];
      if (a === 0) continue;

      const elev = decodeGsiElevation(pixels[idx], pixels[idx + 1], pixels[idx + 2]);
      if (elev !== null) {
        return { elev, source: source.label };
      }
    }
    return null;
  })();

  coordCache.set(key, promise);
  return promise;
}

export async function enrichCornersWithElevation(
  corners: DetectedCorner[],
  isCancelled?: () => boolean,
): Promise<number> {
  let validGradeCount = 0;
  const batchSize = 4;

  for (let i = 0; i < corners.length; i += batchSize) {
    if (isCancelled?.()) break;
    const batch = corners.slice(i, i + batchSize);

    const results = await Promise.all(
      batch.map(async (corner) => {
        const [entry, apex, exit] = await Promise.all([
          getElevationAt(corner.entryLat, corner.entryLng),
          getElevationAt(corner.apexLat, corner.apexLng),
          getElevationAt(corner.exitLat, corner.exitLng),
        ]);
        return { corner, entry, apex, exit };
      }),
    );

    if (isCancelled?.()) break;

    for (const { corner, entry, apex, exit } of results) {
      corner.elevationM = apex !== null ? Math.round(apex.elev * 10) / 10 : null;
      corner.demSource = apex?.source ?? entry?.source ?? exit?.source ?? null;

      if (entry !== null && exit !== null && Number.isFinite(corner.arcSpanM) && corner.arcSpanM > 0) {
        const rawPct = ((exit.elev - entry.elev) / corner.arcSpanM) * 100;
        const clampedPct = Math.max(-15, Math.min(15, rawPct));
        const roundedPct = Math.round(clampedPct * 2) / 2;
        corner.autoGradePct = Object.is(roundedPct, -0) ? 0 : roundedPct;
        validGradeCount += 1;
      } else {
        corner.autoGradePct = null;
      }
    }
  }

  return validGradeCount;
}
