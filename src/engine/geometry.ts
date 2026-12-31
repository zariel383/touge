import { getColorForRadius } from './physics';
import type {
  AlgoParams,
  AnalysisResult,
  CornerPhysicsInput,
  CornerProfile,
  DetectedCorner,
  HeatmapSegment,
  RawWay,
} from './types';

export interface LocalPoint {
  x: number;
  y: number;
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const STITCH_DISTANCE_TOLERANCE_M = 1.5;

function haversineDistanceM(a: [number, number], b: [number, number]): number {
  const lat1 = a[0] * DEG_TO_RAD;
  const lat2 = b[0] * DEG_TO_RAD;
  const dLat = (b[0] - a[0]) * DEG_TO_RAD;
  const dLng = (b[1] - a[1]) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Projects [lat, lng] coordinates into a local East/North meter plane anchored at coords[0].
 */
export function latLngToLocalMeters(coords: [number, number][]): LocalPoint[] {
  if (coords.length === 0) return [];
  const [lat0, lng0] = coords[0];
  const cosLat0 = Math.cos(lat0 * DEG_TO_RAD);

  return coords.map(([lat, lng]) => ({
    x: (lng - lng0) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat0,
    y: (lat - lat0) * DEG_TO_RAD * EARTH_RADIUS_M,
    lat,
    lng,
  }));
}

interface EndpointRef {
  wayIdx: number;
  end: 'head' | 'tail';
  coord: [number, number];
  nodeId: number | undefined;
}

function endpointsMatch(a: EndpointRef, b: EndpointRef): boolean {
  if (a.nodeId !== undefined && b.nodeId !== undefined && a.nodeId === b.nodeId) {
    return true;
  }
  return haversineDistanceM(a.coord, b.coord) < STITCH_DISTANCE_TOLERANCE_M;
}

function cloneWay(way: RawWay): RawWay {
  return {
    ...way,
    coords: way.coords.map((c) => [c[0], c[1]] as [number, number]),
    nodeIds: way.nodeIds ? [...way.nodeIds] : undefined,
    tags: way.tags ? { ...way.tags } : undefined,
    osmAttrs: way.osmAttrs ? { ...way.osmAttrs } : undefined,
  };
}

function pickMergedName(a: RawWay, b: RawWay): string {
  const isGeneric = (name: string) =>
    !name || name.trim() === '' || name === '名称なし道路' || name === 'Unnamed';
  if (!isGeneric(a.name)) return a.name;
  if (!isGeneric(b.name)) return b.name;
  return a.name || b.name;
}

function mergeTwoWays(
  a: RawWay,
  aEnd: 'head' | 'tail',
  b: RawWay,
  bEnd: 'head' | 'tail',
): RawWay {
  let coordsA = a.coords.map((c) => [c[0], c[1]] as [number, number]);
  let coordsB = b.coords.map((c) => [c[0], c[1]] as [number, number]);
  const hasNodes =
    a.nodeIds !== undefined &&
    b.nodeIds !== undefined &&
    a.nodeIds.length === a.coords.length &&
    b.nodeIds.length === b.coords.length;
  let nodesA = hasNodes ? [...(a.nodeIds as number[])] : undefined;
  let nodesB = hasNodes ? [...(b.nodeIds as number[])] : undefined;

  if (aEnd === 'tail' && bEnd === 'head') {
    // A -> B
  } else if (aEnd === 'tail' && bEnd === 'tail') {
    // A -> rev(B)
    coordsB.reverse();
    nodesB?.reverse();
  } else if (aEnd === 'head' && bEnd === 'tail') {
    // B -> A
    const tmpCoords = coordsA;
    coordsA = coordsB;
    coordsB = tmpCoords;
    const tmpNodes = nodesA;
    nodesA = nodesB;
    nodesB = tmpNodes;
  } else {
    // head-head: rev(B) -> A
    coordsB.reverse();
    nodesB?.reverse();
    const tmpCoords = coordsA;
    coordsA = coordsB;
    coordsB = tmpCoords;
    const tmpNodes = nodesA;
    nodesA = nodesB;
    nodesB = tmpNodes;
  }

  const mergedCoords = [...coordsA, ...coordsB.slice(1)];
  const mergedNodeIds = nodesA && nodesB ? [...nodesA, ...nodesB.slice(1)] : undefined;

  return {
    id: `${a.id}+${b.id}`,
    name: pickMergedName(a, b),
    highway: a.highway,
    coords: mergedCoords,
    ...(mergedNodeIds ? { nodeIds: mergedNodeIds } : {}),
    ...(a.tags || b.tags ? { tags: { ...(b.tags ?? {}), ...(a.tags ?? {}) } } : {}),
    ...(a.osmAttrs || b.osmAttrs ? { osmAttrs: a.osmAttrs ?? b.osmAttrs } : {}),
  };
}

/**
 * Stitches connected OSM ways that share the same highway class at degree-2
 * junctions (matching nodeId or within < 1.5m), reversing ways when needed and
 * avoiding duplicate junction vertices.
 */
export function stitchRawWays(ways: RawWay[]): RawWay[] {
  const result = ways.map(cloneWay);
  let mergedAny = true;

  while (mergedAny) {
    mergedAny = false;

    // Group active way indices by highway class
    const byHighway = new Map<string, number[]>();
    for (let i = 0; i < result.length; i++) {
      const w = result[i];
      if (w.coords.length < 2) continue;
      const list = byHighway.get(w.highway);
      if (list) list.push(i);
      else byHighway.set(w.highway, [i]);
    }

    for (const group of byHighway.values()) {
      if (group.length < 2) continue;

      const endpoints: EndpointRef[] = [];
      for (const wayIdx of group) {
        const w = result[wayIdx];
        const hasNodes = w.nodeIds !== undefined && w.nodeIds.length === w.coords.length;
        endpoints.push({
          wayIdx,
          end: 'head',
          coord: w.coords[0],
          nodeId: hasNodes ? w.nodeIds![0] : undefined,
        });
        endpoints.push({
          wayIdx,
          end: 'tail',
          coord: w.coords[w.coords.length - 1],
          nodeId: hasNodes ? w.nodeIds![w.coords.length - 1] : undefined,
        });
      }

      // Compute adjacency counts per endpoint (degree-2 junction check)
      const matches: number[][] = endpoints.map(() => []);
      for (let i = 0; i < endpoints.length; i++) {
        for (let j = i + 1; j < endpoints.length; j++) {
          if (endpointsMatch(endpoints[i], endpoints[j])) {
            matches[i].push(j);
            matches[j].push(i);
          }
        }
      }

      // Find first true degree-2 junction between two distinct ways
      let pairFound: [EndpointRef, EndpointRef] | null = null;
      for (let i = 0; i < endpoints.length; i++) {
        if (matches[i].length !== 1) continue;
        const j = matches[i][0];
        if (matches[j].length !== 1) continue;
        if (endpoints[i].wayIdx === endpoints[j].wayIdx) continue;
        pairFound = [endpoints[i], endpoints[j]];
        break;
      }

      if (pairFound) {
        const [epA, epB] = pairFound;
        const merged = mergeTwoWays(result[epA.wayIdx], epA.end, result[epB.wayIdx], epB.end);
        const keepIdx = Math.min(epA.wayIdx, epB.wayIdx);
        const dropIdx = Math.max(epA.wayIdx, epB.wayIdx);
        result[keepIdx] = merged;
        result.splice(dropIdx, 1);
        mergedAny = true;
        break;
      }
    }
  }

  return result;
}

function extrapolatePoint(a: LocalPoint, b: LocalPoint): LocalPoint {
  return {
    x: 2 * a.x - b.x,
    y: 2 * a.y - b.y,
    lat: 2 * a.lat - b.lat,
    lng: 2 * a.lng - b.lng,
  };
}

function lerpPoint(p0: LocalPoint, p1: LocalPoint, w0: number, w1: number): LocalPoint {
  return {
    x: p0.x * w0 + p1.x * w1,
    y: p0.y * w0 + p1.y * w1,
    lat: p0.lat * w0 + p1.lat * w1,
    lng: p0.lng * w0 + p1.lng * w1,
  };
}

/**
 * Centripetal (alpha = 0.5) Catmull-Rom spline interpolation through all input
 * points with segment spacing approximately stepM meters.
 */
export function catmullRomSpline(pts: LocalPoint[], stepM: number): LocalPoint[] {
  if (pts.length === 0) return [];
  if (pts.length === 1) return [{ ...pts[0] }];
  if (pts.length === 2) return resamplePolyline(pts, stepM);

  // Deduplicate virtually coincident consecutive vertices
  const deduped: LocalPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 1e-4) {
      deduped.push(pts[i]);
    }
  }
  if (deduped.length < 3) {
    return resamplePolyline(deduped, stepM);
  }

  const safeStep = Math.max(0.5, stepM);
  const out: LocalPoint[] = [];

  for (let i = 0; i < deduped.length - 1; i++) {
    const p0 = i === 0 ? extrapolatePoint(deduped[0], deduped[1]) : deduped[i - 1];
    const p1 = deduped[i];
    const p2 = deduped[i + 1];
    const p3 =
      i + 2 >= deduped.length
        ? extrapolatePoint(deduped[deduped.length - 1], deduped[deduped.length - 2])
        : deduped[i + 2];

    const d01 = Math.max(1e-4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
    const d12 = Math.max(1e-4, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const d23 = Math.max(1e-4, Math.hypot(p3.x - p2.x, p3.y - p2.y));

    const t0 = 0;
    const t1 = t0 + Math.sqrt(d01);
    const t2 = t1 + Math.sqrt(d12);
    const t3 = t2 + Math.sqrt(d23);

    const nSteps = Math.max(2, Math.ceil(d12 / safeStep));
    for (let s = 0; s < nSteps; s++) {
      const t = t1 + ((t2 - t1) * s) / nSteps;
      const a1 = lerpPoint(p0, p1, (t1 - t) / (t1 - t0), (t - t0) / (t1 - t0));
      const a2 = lerpPoint(p1, p2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1));
      const a3 = lerpPoint(p2, p3, (t3 - t) / (t3 - t2), (t - t2) / (t3 - t2));
      const b1 = lerpPoint(a1, a2, (t2 - t) / (t2 - t0), (t - t0) / (t2 - t0));
      const b2 = lerpPoint(a2, a3, (t3 - t) / (t3 - t1), (t - t1) / (t3 - t1));
      out.push(lerpPoint(b1, b2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1)));
    }
  }

  out.push({ ...deduped[deduped.length - 1] });
  return out;
}

/**
 * Resamples a polyline to uniform arc-length intervals of stepM meters while
 * preserving the start and end vertices.
 */
export function resamplePolyline(pts: LocalPoint[], stepM: number): LocalPoint[] {
  if (pts.length === 0) return [];
  if (pts.length === 1) return [{ ...pts[0] }];

  const step = Math.max(0.5, stepM);
  const cumLen: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen.push(cumLen[i - 1] + seg);
  }

  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < 1e-6) return [{ ...pts[0] }];

  const out: LocalPoint[] = [];
  let segIdx = 0;

  for (let d = 0; d < totalLen; d += step) {
    while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < d) {
      segIdx++;
    }
    const segStart = cumLen[segIdx];
    const segEnd = cumLen[segIdx + 1];
    const span = segEnd - segStart;
    const t = span > 1e-9 ? (d - segStart) / span : 0;
    out.push(lerpPoint(pts[segIdx], pts[segIdx + 1], 1 - t, t));
  }

  const lastInput = pts[pts.length - 1];
  const lastOut = out[out.length - 1];
  if (!lastOut || Math.hypot(lastInput.x - lastOut.x, lastInput.y - lastOut.y) > 0.05) {
    out.push({ ...lastInput });
  } else {
    out[out.length - 1] = { ...lastInput };
  }

  return out;
}

function laplacianPass(pts: LocalPoint[], factor: number): LocalPoint[] {
  const n = pts.length;
  const next: LocalPoint[] = pts.map((p) => ({ ...p }));
  for (let i = 1; i < n - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const succ = pts[i + 1];
    const avgX = 0.5 * (prev.x + succ.x);
    const avgY = 0.5 * (prev.y + succ.y);
    const avgLat = 0.5 * (prev.lat + succ.lat);
    const avgLng = 0.5 * (prev.lng + succ.lng);
    next[i] = {
      x: curr.x + factor * (avgX - curr.x),
      y: curr.y + factor * (avgY - curr.y),
      lat: curr.lat + factor * (avgLat - curr.lat),
      lng: curr.lng + factor * (avgLng - curr.lng),
    };
  }
  return next;
}

/**
 * Applies shrink-free Taubin (lambda/mu) smoothing when windowSize >= 3 while
 * preserving the polyline endpoints verbatim.
 */
export function smoothPoints(pts: LocalPoint[], windowSize: number): LocalPoint[] {
  if (pts.length < 3 || windowSize < 3) {
    return pts.map((p) => ({ ...p }));
  }

  const lambda = 0.5;
  const mu = -0.53;
  const pairs = Math.max(1, Math.floor((windowSize - 1) / 2));

  let curr = pts.map((p) => ({ ...p }));
  for (let p = 0; p < pairs; p++) {
    curr = laplacianPass(curr, lambda);
    curr = laplacianPass(curr, mu);
  }
  return curr;
}

/**
 * Signed Menger curvature through three consecutive points.
 * Positive values correspond to left (counter-clockwise) turns in an East/North frame.
 */
export function calcSignedCurvature(p0: LocalPoint, p1: LocalPoint, p2: LocalPoint): number {
  const ax = p1.x - p0.x;
  const ay = p1.y - p0.y;
  const bx = p2.x - p1.x;
  const by = p2.y - p1.y;
  const cx = p2.x - p0.x;
  const cy = p2.y - p0.y;

  const a = Math.hypot(ax, ay);
  const b = Math.hypot(bx, by);
  const c = Math.hypot(cx, cy);
  const denom = a * b * c;
  if (denom < 1e-9) return 0;

  const cross = ax * by - ay * bx;
  return (2 * cross) / denom;
}

function classifyProfiles(
  kArr: number[],
  startIdx: number,
  endIdx: number,
): { profileForward: CornerProfile; profileReverse: CornerProfile } {
  const clusterLen = endIdx - startIdx + 1;
  if (clusterLen < 4) {
    return { profileForward: 'constant', profileReverse: 'constant' };
  }

  const mid = startIdx + Math.floor(clusterLen / 2);
  let firstSum = 0;
  let firstMax = 0;
  let firstCount = 0;
  for (let i = startIdx; i < mid; i++) {
    const absK = Math.abs(kArr[i]);
    firstSum += absK;
    if (absK > firstMax) firstMax = absK;
    firstCount++;
  }

  let secondSum = 0;
  let secondMax = 0;
  let secondCount = 0;
  for (let i = mid; i <= endIdx; i++) {
    const absK = Math.abs(kArr[i]);
    secondSum += absK;
    if (absK > secondMax) secondMax = absK;
    secondCount++;
  }

  const firstMean = firstCount > 0 ? firstSum / firstCount : 0;
  const secondMean = secondCount > 0 ? secondSum / secondCount : 0;

  const incRatio = firstMean > 1e-6 ? secondMax / firstMean : 0;
  const decRatio = secondMean > 1e-6 ? firstMax / secondMean : 0;

  if (incRatio >= 1.4 && decRatio < 1.4) {
    return { profileForward: 'decreasing', profileReverse: 'opening' };
  }
  if (decRatio >= 1.4 && incRatio < 1.4) {
    return { profileForward: 'opening', profileReverse: 'decreasing' };
  }
  if (incRatio >= 1.4 && decRatio >= 1.4) {
    if (incRatio > decRatio * 1.1) {
      return { profileForward: 'decreasing', profileReverse: 'opening' };
    }
    if (decRatio > incRatio * 1.1) {
      return { profileForward: 'opening', profileReverse: 'decreasing' };
    }
  }

  return { profileForward: 'constant', profileReverse: 'constant' };
}

function computeTurnAngleDeg(pts: LocalPoint[], startIdx: number, endIdx: number): number {
  let sumRad = 0;
  const start = Math.max(1, startIdx);
  const end = Math.min(pts.length - 2, endIdx);
  for (let i = start; i <= end; i++) {
    const dx1 = pts[i].x - pts[i - 1].x;
    const dy1 = pts[i].y - pts[i - 1].y;
    const dx2 = pts[i + 1].x - pts[i].x;
    const dy2 = pts[i + 1].y - pts[i].y;
    if (Math.hypot(dx1, dy1) < 1e-6 || Math.hypot(dx2, dy2) < 1e-6) continue;
    const cross = dx1 * dy2 - dy1 * dx2;
    const dot = dx1 * dx2 + dy1 * dy2;
    sumRad += Math.atan2(cross, dot);
  }
  return Math.abs(sumRad) * RAD_TO_DEG;
}

/**
 * Computes the minimum arc-averaged turning radius over a sliding window of
 * windowM meters within [startIdx, endIdx], using half-step arc boundaries so
 * discrete uniform circular arcs reproduce their exact radius.
 */
export function computeWindowRepresentativeRadius(
  smoothed: LocalPoint[],
  cumArc: number[],
  startIdx: number,
  endIdx: number,
  windowM = 14,
): number {
  const n = smoothed.length;
  if (n < 3 || endIdx < startIdx) return Number.POSITIVE_INFINITY;

  const sIdx = Math.max(0, startIdx);
  const eIdx = Math.min(n - 1, endIdx);

  const dTheta = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const dx1 = smoothed[i].x - smoothed[i - 1].x;
    const dy1 = smoothed[i].y - smoothed[i - 1].y;
    const dx2 = smoothed[i + 1].x - smoothed[i].x;
    const dy2 = smoothed[i + 1].y - smoothed[i].y;
    if (Math.hypot(dx1, dy1) < 1e-6 || Math.hypot(dx2, dy2) < 1e-6) continue;
    const cross = dx1 * dy2 - dy1 * dx2;
    const dot = dx1 * dx2 + dy1 * dy2;
    dTheta[i] = Math.atan2(cross, dot);
  }

  const halfW = Math.max(0, windowM / 2);
  let maxAvgAbsK = 0;

  for (let i = sIdx; i <= eIdx; i++) {
    let lo = i;
    while (lo > sIdx && cumArc[i] - cumArc[lo] < halfW) {
      lo--;
    }
    let hi = i;
    while (hi < eIdx && cumArc[hi] - cumArc[i] < halfW) {
      hi++;
    }

    const sStart = lo > 0 ? 0.5 * (cumArc[lo - 1] + cumArc[lo]) : cumArc[0];
    const sEnd = hi < n - 1 ? 0.5 * (cumArc[hi] + cumArc[hi + 1]) : cumArc[n - 1];
    const span = Math.max(1e-3, sEnd - sStart);

    let sumTheta = 0;
    for (let j = lo; j <= hi; j++) {
      sumTheta += dTheta[j];
    }
    const avgAbsK = Math.abs(sumTheta) / span;
    if (avgAbsK > maxAvgAbsK) {
      maxAvgAbsK = avgAbsK;
    }
  }

  return maxAvgAbsK > 1e-6 ? 1 / maxAvgAbsK : Number.POSITIVE_INFINITY;
}

interface IndexCluster {
  startIdx: number;
  endIdx: number;
  isRescue: boolean;
}

/**
 * Analyzes raw road ways into curvature heatmap segments and detected corners
 * with exact cumulative arc lengths and bidirectional corner profiles.
 */
export function analyzeWays(
  rawWays: RawWay[],
  algo: AlgoParams,
  isManualTrace = false,
  restoredOverrides: Record<number, Partial<CornerPhysicsInput>> | null = null,
): AnalysisResult {
  const ways = isManualTrace ? rawWays : stitchRawWays(rawWays);
  const corners: DetectedCorner[] = [];
  const segments: HeatmapSegment[] = [];
  const kThresh = 1 / Math.max(10, algo.maxCornerR);
  let nextCornerId = 1;

  for (const way of ways) {
    if (!way.coords || way.coords.length < 2) continue;

    const local = latLngToLocalMeters(way.coords);
    const workingPts = isManualTrace
      ? resamplePolyline(
          catmullRomSpline(local, Math.min(algo.resampleStepM, 5)),
          Math.min(algo.resampleStepM, 5),
        )
      : resamplePolyline(local, algo.resampleStepM);

    if (workingPts.length < 3) continue;

    const smoothed = smoothPoints(workingPts, algo.smoothWindow);
    const n = smoothed.length;

    // Cumulative exact arc length along polyline
    const cumArc: number[] = [0];
    for (let i = 1; i < n; i++) {
      cumArc.push(
        cumArc[i - 1] + Math.hypot(smoothed[i].x - smoothed[i - 1].x, smoothed[i].y - smoothed[i - 1].y),
      );
    }

    // Signed curvature at each vertex
    const kArr = new Array<number>(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      kArr[i] = calcSignedCurvature(smoothed[i - 1], smoothed[i], smoothed[i + 1]);
    }
    kArr[0] = kArr[1];
    kArr[n - 1] = kArr[n - 2];

    // Build heatmap segments
    for (let i = 0; i < n - 1; i++) {
      const kSeg = 0.5 * (Math.abs(kArr[i]) + Math.abs(kArr[i + 1]));
      const rSeg = kSeg > 1e-4 ? Math.min(999, 1 / kSeg) : 999;
      segments.push({
        start: [smoothed[i].lat, smoothed[i].lng],
        end: [smoothed[i + 1].lat, smoothed[i + 1].lng],
        r: rSeg,
        color: getColorForRadius(rSeg),
      });
    }

    // Cluster consecutive curvature samples above threshold with matching sign
    const clusters: IndexCluster[] = [];
    let activeStart = -1;
    let activeSign = 0;

    for (let i = 1; i < n - 1; i++) {
      const k = kArr[i];
      const absK = Math.abs(k);
      const sign = k >= 0 ? 1 : -1;

      if (absK >= kThresh) {
        if (activeStart === -1) {
          activeStart = i;
          activeSign = sign;
        } else if (sign !== activeSign) {
          clusters.push({ startIdx: activeStart, endIdx: i - 1, isRescue: false });
          activeStart = i;
          activeSign = sign;
        }
      } else if (activeStart !== -1) {
        clusters.push({ startIdx: activeStart, endIdx: i - 1, isRescue: false });
        activeStart = -1;
        activeSign = 0;
      }
    }
    if (activeStart !== -1) {
      clusters.push({ startIdx: activeStart, endIdx: n - 2, isRescue: false });
    }

    // Manual trace single-curve rescue when no cluster exceeded threshold
    if (isManualTrace && clusters.length === 0) {
      let bestIdx = -1;
      let bestAbsK = 0;
      for (let i = 1; i < n - 1; i++) {
        const absK = Math.abs(kArr[i]);
        if (absK > bestAbsK) {
          bestAbsK = absK;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1 && bestAbsK > 1 / 400) {
        const bestSign = kArr[bestIdx] >= 0 ? 1 : -1;
        const floorK = bestAbsK * 0.25;
        let s = bestIdx;
        let e = bestIdx;
        while (s > 1 && Math.abs(kArr[s - 1]) >= floorK && (kArr[s - 1] >= 0 ? 1 : -1) === bestSign) {
          s--;
        }
        while (
          e < n - 2 &&
          Math.abs(kArr[e + 1]) >= floorK &&
          (kArr[e + 1] >= 0 ? 1 : -1) === bestSign
        ) {
          e++;
        }
        clusters.push({ startIdx: s, endIdx: e, isRescue: true });
      }
    }

    for (const cluster of clusters) {
      const { startIdx, endIdx, isRescue } = cluster;
      // Tangent-point vertices already capture curve entry/exit curvature;
      // pad only very short clusters so chord/arc remain well-defined.
      const padOuter = endIdx - startIdx < 3;
      const entryIdx = padOuter ? Math.max(0, startIdx - 1) : startIdx;
      const exitIdx = padOuter ? Math.min(n - 1, endIdx + 1) : endIdx;

      const arcSpanM = cumArc[exitIdx] - cumArc[entryIdx];
      const totalAngleDeg = computeTurnAngleDeg(smoothed, startIdx, endIdx);

      if (!isRescue && totalAngleDeg < 12 && arcSpanM < 15) continue;

      let apexIdx = startIdx;
      let maxAbsK = 0;
      for (let i = startIdx; i <= endIdx; i++) {
        const absK = Math.abs(kArr[i]);
        if (absK > maxAbsK) {
          maxAbsK = absK;
          apexIdx = i;
        }
      }
      if (maxAbsK < 1e-6) continue;

      const rMin = 1 / maxAbsK;
      const rAvg = arcSpanM / Math.max(0.05, totalAngleDeg * DEG_TO_RAD);
      const rWindowRaw = computeWindowRepresentativeRadius(smoothed, cumArc, startIdx, endIdx, 14);
      const rWindow = Number.isFinite(rWindowRaw) ? rWindowRaw : rAvg;
      const rRep = Math.max(rMin, Math.min(rAvg, rWindow));
      const direction: '左' | '右' = kArr[apexIdx] >= 0 ? '左' : '右';
      const { profileForward, profileReverse } = classifyProfiles(kArr, startIdx, endIdx);
      const chordLengthM = Math.hypot(
        smoothed[exitIdx].x - smoothed[entryIdx].x,
        smoothed[exitIdx].y - smoothed[entryIdx].y,
      );

      const id = nextCornerId++;
      const corner: DetectedCorner = {
        id,
        wayName: way.name,
        highway: way.highway,
        rMin,
        rAvg,
        rRep,
        totalAngleDeg,
        direction,
        profileForward,
        profileReverse,
        lengthM: chordLengthM,
        arcSpanM,
        apexLat: smoothed[apexIdx].lat,
        apexLng: smoothed[apexIdx].lng,
        entryLat: smoothed[entryIdx].lat,
        entryLng: smoothed[entryIdx].lng,
        exitLat: smoothed[exitIdx].lat,
        exitLng: smoothed[exitIdx].lng,
        elevationM: null,
        autoGradePct: null,
        demSource: null,
        ...(way.osmAttrs ? { osmAttrs: { ...way.osmAttrs } } : {}),
        override: restoredOverrides?.[id] ?? null,
      };
      corners.push(corner);
    }
  }

  return { corners, segments };
}
