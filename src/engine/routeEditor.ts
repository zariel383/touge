import { stitchRawWays } from './geometry';
import type { RawWay } from './types';

export interface VertexRef {
  wayIdx: number;
  ptIdx: number;
}

export interface GeoBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface NearestSegmentHit {
  wayIdx: number;
  segIdx: number;
  lat: number;
  lng: number;
  distM: number;
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;

export function cloneRawWays(ways: RawWay[]): RawWay[] {
  return ways.map((way) => ({
    ...way,
    coords: way.coords.map(([lat, lng]): [number, number] => [lat, lng]),
    nodeIds: way.nodeIds ? [...way.nodeIds] : undefined,
    tags: way.tags ? { ...way.tags } : undefined,
    osmAttrs: way.osmAttrs ? { ...way.osmAttrs } : undefined,
  }));
}

/**
 * Prepares ways for interactive editing by stitching connected OSM segments once
 * and stripping nodeIds so edited coordinates never trigger stale re-stitching.
 */
export function prepareEditableWays(rawWays: RawWay[], isManualTrace = false): RawWay[] {
  const base = isManualTrace ? rawWays : stitchRawWays(rawWays);
  return base
    .filter((w) => Array.isArray(w.coords) && w.coords.length >= 2)
    .map((way) => ({
      ...way,
      coords: way.coords.map(([lat, lng]): [number, number] => [lat, lng]),
      nodeIds: undefined,
      tags: way.tags ? { ...way.tags } : undefined,
      osmAttrs: way.osmAttrs ? { ...way.osmAttrs } : undefined,
    }));
}

export function vertexKey(ref: VertexRef): string {
  return `${ref.wayIdx}:${ref.ptIdx}`;
}

export function moveVertex(
  ways: RawWay[],
  ref: VertexRef,
  lat: number,
  lng: number
): RawWay[] {
  const next = cloneRawWays(ways);
  const way = next[ref.wayIdx];
  if (!way || ref.ptIdx < 0 || ref.ptIdx >= way.coords.length) {
    return next;
  }
  way.coords[ref.ptIdx] = [lat, lng];
  way.nodeIds = undefined;
  return next;
}

export function moveVerticesByDelta(
  ways: RawWay[],
  refs: VertexRef[],
  dLat: number,
  dLng: number
): RawWay[] {
  if (refs.length === 0) return cloneRawWays(ways);
  const next = cloneRawWays(ways);
  const seen = new Set<string>();
  for (const ref of refs) {
    const key = vertexKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const way = next[ref.wayIdx];
    if (!way || ref.ptIdx < 0 || ref.ptIdx >= way.coords.length) continue;
    const [lat, lng] = way.coords[ref.ptIdx];
    way.coords[ref.ptIdx] = [lat + dLat, lng + dLng];
    way.nodeIds = undefined;
  }
  return next;
}

/**
 * Deletes the referenced vertices safely in descending index order.
 * Any way that drops below 2 vertices is removed so analysis never sees degenerate lines.
 */
export function deleteVertices(ways: RawWay[], refs: VertexRef[]): RawWay[] {
  if (refs.length === 0) return cloneRawWays(ways);
  const next = cloneRawWays(ways);
  const byWay = new Map<number, Set<number>>();

  for (const ref of refs) {
    const way = next[ref.wayIdx];
    if (!way || ref.ptIdx < 0 || ref.ptIdx >= way.coords.length) continue;
    let set = byWay.get(ref.wayIdx);
    if (!set) {
      set = new Set<number>();
      byWay.set(ref.wayIdx, set);
    }
    set.add(ref.ptIdx);
  }

  for (const [wayIdx, idxSet] of byWay.entries()) {
    const way = next[wayIdx];
    const sortedDesc = [...idxSet].sort((a, b) => b - a);
    for (const ptIdx of sortedDesc) {
      way.coords.splice(ptIdx, 1);
    }
    way.nodeIds = undefined;
  }

  return next.filter((way) => way.coords.length >= 2);
}

/**
 * Inserts a new vertex between segIdx and segIdx + 1 of the given way.
 */
export function insertVertexOnSegment(
  ways: RawWay[],
  wayIdx: number,
  segIdx: number,
  lat: number,
  lng: number
): RawWay[] {
  const next = cloneRawWays(ways);
  const way = next[wayIdx];
  if (!way || way.coords.length < 2) return next;
  const clampedInsertIdx = Math.max(1, Math.min(way.coords.length - 1, segIdx + 1));
  way.coords.splice(clampedInsertIdx, 0, [lat, lng]);
  way.nodeIds = undefined;
  return next;
}

/**
 * Finds the closest projected point on any segment across all ways in local meter space.
 */
export function findNearestPointOnWays(
  ways: RawWay[],
  lat: number,
  lng: number,
  maxDistM = Infinity
): NearestSegmentHit | null {
  const cosLat0 = Math.cos(lat * DEG_TO_RAD);
  const toXY = (pLat: number, pLng: number): [number, number] => [
    (pLng - lng) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat0,
    (pLat - lat) * DEG_TO_RAD * EARTH_RADIUS_M,
  ];

  let best: NearestSegmentHit | null = null;

  for (let wayIdx = 0; wayIdx < ways.length; wayIdx++) {
    const coords = ways[wayIdx].coords;
    if (!coords || coords.length < 2) continue;

    for (let segIdx = 0; segIdx < coords.length - 1; segIdx++) {
      const [aLat, aLng] = coords[segIdx];
      const [bLat, bLng] = coords[segIdx + 1];
      const [ax, ay] = toXY(aLat, aLng);
      const [bx, by] = toXY(bLat, bLng);

      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;
      let t = 0;
      if (abLenSq > 1e-9) {
        t = (-ax * abx - ay * aby) / abLenSq;
        t = Math.max(0, Math.min(1, t));
      }

      const px = ax + t * abx;
      const py = ay + t * aby;
      const distM = Math.hypot(px, py);

      if (distM <= maxDistM && (!best || distM < best.distM)) {
        best = {
          wayIdx,
          segIdx,
          lat: aLat + t * (bLat - aLat),
          lng: aLng + t * (bLng - aLng),
          distM,
        };
      }
    }
  }

  return best;
}

export function selectVerticesInBounds(ways: RawWay[], bounds: GeoBounds): VertexRef[] {
  const selected: VertexRef[] = [];
  for (let wayIdx = 0; wayIdx < ways.length; wayIdx++) {
    const coords = ways[wayIdx].coords;
    for (let ptIdx = 0; ptIdx < coords.length; ptIdx++) {
      const [lat, lng] = coords[ptIdx];
      if (
        lat >= bounds.south &&
        lat <= bounds.north &&
        lng >= bounds.west &&
        lng <= bounds.east
      ) {
        selected.push({ wayIdx, ptIdx });
      }
    }
  }
  return selected;
}

export function countTotalVertices(ways: RawWay[]): number {
  let total = 0;
  for (const w of ways) {
    total += w.coords.length;
  }
  return total;
}

export function getSelectionCentroid(
  ways: RawWay[],
  refs: VertexRef[]
): [number, number] | null {
  let sumLat = 0;
  let sumLng = 0;
  let count = 0;
  for (const ref of refs) {
    const pt = ways[ref.wayIdx]?.coords[ref.ptIdx];
    if (!pt) continue;
    sumLat += pt[0];
    sumLng += pt[1];
    count++;
  }
  if (count === 0) return null;
  return [sumLat / count, sumLng / count];
}
