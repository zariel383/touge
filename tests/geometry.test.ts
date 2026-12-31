import { describe, expect, it } from 'vitest';
import {
  analyzeWays,
  calcSignedCurvature,
  catmullRomSpline,
  computeWindowRepresentativeRadius,
  latLngToLocalMeters,
  resamplePolyline,
  smoothPoints,
  stitchRawWays,
} from '../src/engine/geometry';
import type { LocalPoint } from '../src/engine/geometry';
import { DEFAULT_ALGO_PARAMS, SAMPLE_WINDING_WAY } from '../src/engine/presets';
import type { RawWay } from '../src/engine/types';

const BASE_LAT = 34.9;
const BASE_LNG = 137.3;
const M_PER_DEG_LAT = (Math.PI / 180) * 6378137;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((BASE_LAT * Math.PI) / 180);

function xyToLatLng(x: number, y: number): [number, number] {
  return [BASE_LAT + y / M_PER_DEG_LAT, BASE_LNG + x / M_PER_DEG_LNG];
}

function buildStraightArcStraightCoords(
  radiusM: number,
  arcAngleDeg: number,
  straightLenM = 60,
  direction: 'left' | 'right' = 'left',
  stepM = 4,
): [number, number][] {
  const coords: [number, number][] = [];
  const sign = direction === 'left' ? 1 : -1;

  // Entry straight moving North along x=0, y from -straightLenM to 0
  const nStraight = Math.max(2, Math.round(straightLenM / stepM));
  for (let i = 0; i < nStraight; i++) {
    const y = -straightLenM + (straightLenM * i) / nStraight;
    coords.push(xyToLatLng(0, y));
  }

  // Arc center at (-sign * radiusM, 0), starting at angle theta0
  const cx = -sign * radiusM;
  const cy = 0;
  const arcRad = (arcAngleDeg * Math.PI) / 180;
  const nArc = Math.max(4, Math.round((radiusM * arcRad) / stepM));
  for (let i = 0; i <= nArc; i++) {
    const frac = i / nArc;
    const theta = sign === 1 ? frac * arcRad : Math.PI - frac * arcRad;
    const x = cx + radiusM * Math.cos(theta);
    const y = cy + radiusM * Math.sin(theta);
    coords.push(xyToLatLng(x, y));
  }

  // Exit tangent straight
  const endTheta = sign === 1 ? arcRad : Math.PI - arcRad;
  const ex = cx + radiusM * Math.cos(endTheta);
  const ey = cy + radiusM * Math.sin(endTheta);
  const tx = sign === 1 ? -Math.sin(endTheta) : Math.sin(endTheta);
  const ty = sign === 1 ? Math.cos(endTheta) : -Math.cos(endTheta);
  for (let i = 1; i <= nStraight; i++) {
    const d = (straightLenM * i) / nStraight;
    coords.push(xyToLatLng(ex + tx * d, ey + ty * d));
  }

  return coords;
}

describe('geometry engine', () => {
  describe('latLngToLocalMeters & calcSignedCurvature', () => {
    it('projects lat/lng accurately into local meters', () => {
      expect(latLngToLocalMeters([])).toEqual([]);
      const pts = latLngToLocalMeters([
        [BASE_LAT, BASE_LNG],
        [BASE_LAT + 0.001, BASE_LNG],
      ]);
      expect(pts[0].x).toBe(0);
      expect(pts[0].y).toBe(0);
      expect(pts[1].x).toBeCloseTo(0, 4);
      expect(pts[1].y).toBeCloseTo(111.32, 1);
    });

    it('computes exact signed Menger curvature for straight, left, and right arcs', () => {
      const straight: LocalPoint[] = [
        { x: 0, y: 0, lat: 0, lng: 0 },
        { x: 10, y: 0, lat: 0, lng: 0 },
        { x: 20, y: 0, lat: 0, lng: 0 },
      ];
      expect(calcSignedCurvature(straight[0], straight[1], straight[2])).toBeCloseTo(0, 8);

      const r = 40;
      const ccw: LocalPoint[] = [0, 0.25, 0.5].map((a) => ({
        x: r * Math.cos(a),
        y: r * Math.sin(a),
        lat: 0,
        lng: 0,
      }));
      expect(calcSignedCurvature(ccw[0], ccw[1], ccw[2])).toBeCloseTo(1 / r, 6);

      const cw: LocalPoint[] = [0.5, 0.25, 0].map((a) => ({
        x: r * Math.cos(a),
        y: r * Math.sin(a),
        lat: 0,
        lng: 0,
      }));
      expect(calcSignedCurvature(cw[0], cw[1], cw[2])).toBeCloseTo(-1 / r, 6);
    });
  });

  describe('stitchRawWays', () => {
    it('merges tail-head, tail-tail, and head-head chains sharing nodeIds without duplicating junction vertices', () => {
      const w1: RawWay = {
        id: 1,
        name: '県道A',
        highway: 'secondary',
        coords: [xyToLatLng(0, 0), xyToLatLng(0, 50)],
        nodeIds: [10, 20],
      };
      const w2Reversed: RawWay = {
        id: 2,
        name: '名称なし道路',
        highway: 'secondary',
        // Reversed: tail connects to w1 tail (node 20)
        coords: [xyToLatLng(0, 100), xyToLatLng(0, 50)],
        nodeIds: [30, 20],
      };
      const w3: RawWay = {
        id: 3,
        name: '県道A',
        highway: 'secondary',
        // Head connects to w2 head (node 30)
        coords: [xyToLatLng(0, 100), xyToLatLng(0, 150)],
        nodeIds: [30, 40],
      };

      const stitched = stitchRawWays([w1, w2Reversed, w3]);
      expect(stitched).toHaveLength(1);
      expect(stitched[0].coords).toHaveLength(4);
      expect(stitched[0].nodeIds).toEqual([10, 20, 30, 40]);
      expect(stitched[0].name).toBe('県道A');

      // Original ways not mutated
      expect(w2Reversed.nodeIds).toEqual([30, 20]);
    });

    it('merges ways within <1.5m without nodeIds, but respects highway class and degree-3 junctions', () => {
      const a: RawWay = {
        id: 'a',
        name: 'A',
        highway: 'secondary',
        coords: [xyToLatLng(0, 0), xyToLatLng(0, 50)],
      };
      const b: RawWay = {
        id: 'b',
        name: 'B',
        highway: 'secondary',
        coords: [xyToLatLng(0.8, 50), xyToLatLng(0, 100)], // 0.8m gap
      };
      const diffClass: RawWay = {
        id: 'c',
        name: 'C',
        highway: 'residential',
        coords: [xyToLatLng(0, 100), xyToLatLng(0, 150)],
      };
      const merged = stitchRawWays([a, b, diffClass]);
      expect(merged).toHaveLength(2);
      const sec = merged.find((w) => w.highway === 'secondary');
      expect(sec?.coords).toHaveLength(3);

      // Degree-3 T-junction must NOT stitch
      const t1: RawWay = { id: 't1', name: 'T1', highway: 'secondary', coords: [xyToLatLng(0, 0), xyToLatLng(0, 50)], nodeIds: [1, 100] };
      const t2: RawWay = { id: 't2', name: 'T2', highway: 'secondary', coords: [xyToLatLng(0, 50), xyToLatLng(0, 100)], nodeIds: [100, 2] };
      const t3: RawWay = { id: 't3', name: 'T3', highway: 'secondary', coords: [xyToLatLng(0, 50), xyToLatLng(50, 50)], nodeIds: [100, 3] };
      expect(stitchRawWays([t1, t2, t3])).toHaveLength(3);
    });
  });

  describe('catmullRomSpline, resamplePolyline, smoothPoints', () => {
    it('interpolates smoothly through all control points without NaN on duplicates', () => {
      const ctrl: LocalPoint[] = [
        { x: 0, y: 0, lat: 0, lng: 0 },
        { x: 0, y: 40, lat: 0, lng: 0 },
        { x: 0, y: 40, lat: 0, lng: 0 }, // duplicate vertex
        { x: 40, y: 80, lat: 0, lng: 0 },
        { x: 80, y: 80, lat: 0, lng: 0 },
      ];
      const splined = catmullRomSpline(ctrl, 5);
      expect(splined.length).toBeGreaterThan(ctrl.length * 3);
      for (const p of splined) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
      }
      // Every unique control point lies on the spline
      for (const cp of [ctrl[0], ctrl[1], ctrl[3], ctrl[4]]) {
        const minDist = Math.min(...splined.map((p) => Math.hypot(p.x - cp.x, p.y - cp.y)));
        expect(minDist).toBeLessThan(0.01);
      }
      // Max turning angle per step is much smoother than raw 45 deg kink
      let maxTurnDeg = 0;
      for (let i = 1; i < splined.length - 1; i++) {
        const dx1 = splined[i].x - splined[i - 1].x;
        const dy1 = splined[i].y - splined[i - 1].y;
        const dx2 = splined[i + 1].x - splined[i].x;
        const dy2 = splined[i + 1].y - splined[i].y;
        const ang = Math.abs(Math.atan2(dx1 * dy2 - dy1 * dx2, dx1 * dx2 + dy1 * dy2));
        maxTurnDeg = Math.max(maxTurnDeg, (ang * 180) / Math.PI);
      }
      expect(maxTurnDeg).toBeLessThan(15);
    });

    it('resamples to uniform spacing while preserving endpoints', () => {
      const line: LocalPoint[] = [
        { x: 0, y: 0, lat: 34.9, lng: 137.3 },
        { x: 100, y: 0, lat: 34.9, lng: 137.301 },
      ];
      const resampled = resamplePolyline(line, 10);
      expect(resampled[0]).toEqual(line[0]);
      expect(resampled[resampled.length - 1]).toEqual(line[1]);
      for (let i = 1; i < resampled.length; i++) {
        expect(Math.hypot(resampled[i].x - resampled[i - 1].x, resampled[i].y - resampled[i - 1].y)).toBeCloseTo(10, 4);
      }
    });

    it('applies shrink-free Taubin smoothing preserving endpoints and circular arc radius', () => {
      const r = 40;
      const arc: LocalPoint[] = [];
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * Math.PI;
        arc.push({ x: r * Math.cos(a), y: r * Math.sin(a), lat: 0, lng: 0 });
      }
      const smoothed = smoothPoints(arc, 5);
      expect(smoothed[0]).toEqual(arc[0]);
      expect(smoothed[smoothed.length - 1]).toEqual(arc[arc.length - 1]);

      // Midpoint radius stays within 1% of 40m
      const mid = smoothed[10];
      expect(Math.hypot(mid.x, mid.y)).toBeCloseTo(r, 0);

      // windowSize < 3 returns unsmoothed copy
      expect(smoothPoints(arc, 2)).toEqual(arc);
    });
  });

  describe('analyzeWays', () => {
    it('computes exact arcSpanM ≈ pi * R on a 180-deg hairpin (never chord length)', () => {
      const r = 25;
      const way: RawWay = {
        id: 'hairpin',
        name: 'テストヘアピン',
        highway: 'secondary',
        coords: buildStraightArcStraightCoords(r, 180, 60, 'left', 4),
        osmAttrs: { lanes: 2, surface: 'asphalt', estimatedLaneWidthM: 3.0 },
      };

      const { corners, segments } = analyzeWays([way], { ...DEFAULT_ALGO_PARAMS, resampleStepM: 5, smoothWindow: 3 });
      expect(segments.length).toBeGreaterThan(10);
      expect(corners).toHaveLength(1);

      const c = corners[0];
      expect(c.direction).toBe('左');
      expect(c.arcSpanM).toBeCloseTo(Math.PI * r, -1); // within ~5m of 78.5m
      expect(c.arcSpanM).toBeGreaterThan(c.lengthM * 1.25); // much larger than chord ~50m
      expect(c.totalAngleDeg).toBeGreaterThan(155);
      expect(c.osmAttrs).toEqual(way.osmAttrs);
      expect(c.rRep).toBeGreaterThanOrEqual(c.rMin);
      expect(c.rRep).toBeLessThanOrEqual(c.rAvg);
      expect(c.rRep).toBeGreaterThan(22);
      expect(c.rRep).toBeLessThan(30);
    });

    it('detects known circular arc R=40m within ±5%', () => {
      const way: RawWay = {
        id: 'arc40',
        name: 'R40カーブ',
        highway: 'secondary',
        coords: buildStraightArcStraightCoords(40, 90, 60, 'right', 3),
      };

      const { corners } = analyzeWays([way], { ...DEFAULT_ALGO_PARAMS, resampleStepM: 5, smoothWindow: 3 });
      expect(corners).toHaveLength(1);
      expect(corners[0].direction).toBe('右');
      expect(corners[0].rMin).toBeGreaterThanOrEqual(40 * 0.95);
      expect(corners[0].rMin).toBeLessThanOrEqual(40 * 1.05);
      expect(corners[0].rRep).toBeGreaterThanOrEqual(corners[0].rMin);
      expect(corners[0].rRep).toBeLessThanOrEqual(corners[0].rAvg);
      expect(corners[0].rRep).toBeGreaterThanOrEqual(40 * 0.95);
      expect(corners[0].rRep).toBeLessThanOrEqual(40 * 1.1);
    });

    it('keeps rRep safe near 25m on compound decreasing corner (100m -> 25m)', () => {
      const coords: [number, number][] = [];
      let x = 0;
      let y = 0;
      let heading = Math.PI / 2;
      const ds = 3;
      const pushSegment = (radiusM: number, arcDeg: number) => {
        const len = radiusM === 0 ? arcDeg : (radiusM * arcDeg * Math.PI) / 180;
        const n = Math.max(2, Math.round(len / ds));
        const dStep = len / n;
        const dHeading = radiusM === 0 ? 0 : dStep / radiusM;
        for (let i = 0; i < n; i++) {
          coords.push(xyToLatLng(x, y));
          heading += dHeading;
          x += dStep * Math.cos(heading);
          y += dStep * Math.sin(heading);
        }
      };
      pushSegment(0, 45);
      pushSegment(100, 35);
      pushSegment(25, 65);
      pushSegment(0, 45);

      const { corners } = analyzeWays(
        [{ id: 'compound', name: '複合減少', highway: 'secondary', coords }],
        { ...DEFAULT_ALGO_PARAMS, resampleStepM: 5, smoothWindow: 3, maxCornerR: 180 },
      );
      expect(corners).toHaveLength(1);
      const c = corners[0];
      expect(c.profileForward).toBe('decreasing');
      expect(c.rMin).toBeLessThan(28);
      expect(c.rRep).toBeGreaterThanOrEqual(c.rMin);
      expect(c.rRep).toBeLessThanOrEqual(c.rAvg);
      // Window representative radius stays close to the tight 25m apex rather than averaging out to rAvg
      expect(c.rRep).toBeLessThan(31);
      expect(c.rAvg).toBeGreaterThan(c.rRep + 5);
    });

    it('produces rMin < rRep <= rAvg on a Jinno-Futo-like 90-deg tight corner trace', () => {
      // Simulates an urban/port 90-degree right turn with slight entry/exit rounding
      const coords: [number, number][] = [
        xyToLatLng(0, 0),
        xyToLatLng(0, 40),
        xyToLatLng(0, 75),
        xyToLatLng(2, 87),
        xyToLatLng(8, 94),
        xyToLatLng(18, 98),
        xyToLatLng(55, 98),
        xyToLatLng(95, 98),
      ];
      const { corners } = analyzeWays(
        [{ id: 'jinno-like', name: '港湾直角', highway: 'unclassified', coords }],
        DEFAULT_ALGO_PARAMS,
      );
      expect(corners.length).toBeGreaterThanOrEqual(1);
      const c = corners[0];
      expect(c.rMin).toBeLessThan(c.rRep);
      expect(c.rRep).toBeLessThanOrEqual(c.rAvg);
    });

    it('returns Infinity from computeWindowRepresentativeRadius on collinear points', () => {
      const straight: LocalPoint[] = [
        { x: 0, y: 0, lat: 0, lng: 0 },
        { x: 10, y: 0, lat: 0, lng: 0 },
        { x: 20, y: 0, lat: 0, lng: 0 },
        { x: 30, y: 0, lat: 0, lng: 0 },
      ];
      expect(computeWindowRepresentativeRadius(straight, [0, 10, 20, 30], 0, 3)).toBe(
        Number.POSITIVE_INFINITY,
      );
    });

    it('flips decreasing <-> opening profiles when way direction is reversed', () => {
      // Gentle R=100m entry transitioning directly into sharp R=25m exit
      const coords: [number, number][] = [];
      let x = 0;
      let y = 0;
      let heading = Math.PI / 2; // North
      const ds = 3;

      const pushSegment = (radiusM: number, arcDeg: number) => {
        const len = radiusM === 0 ? arcDeg : (radiusM * arcDeg * Math.PI) / 180;
        const n = Math.max(2, Math.round(len / ds));
        const dStep = len / n;
        const dHeading = radiusM === 0 ? 0 : dStep / radiusM;
        for (let i = 0; i < n; i++) {
          coords.push(xyToLatLng(x, y));
          heading += dHeading;
          x += dStep * Math.cos(heading);
          y += dStep * Math.sin(heading);
        }
      };

      pushSegment(0, 45);
      pushSegment(100, 35);
      pushSegment(25, 65);
      pushSegment(0, 45);

      const forwardWay: RawWay = { id: 'dec', name: '複合', highway: 'secondary', coords };
      const reverseWay: RawWay = { id: 'inc', name: '複合逆', highway: 'secondary', coords: [...coords].reverse() };

      const algo = { ...DEFAULT_ALGO_PARAMS, resampleStepM: 5, smoothWindow: 3, maxCornerR: 180 };
      const fwd = analyzeWays([forwardWay], algo);
      const rev = analyzeWays([reverseWay], algo);

      expect(fwd.corners).toHaveLength(1);
      expect(rev.corners).toHaveLength(1);
      expect(fwd.corners[0].profileForward).toBe('decreasing');
      expect(fwd.corners[0].profileReverse).toBe('opening');
      expect(rev.corners[0].profileForward).toBe('opening');
      expect(rev.corners[0].profileReverse).toBe('decreasing');
    });

    it('rescues a gentle single curve in manual trace mode and restores overrides', () => {
      // Gentle R=260m arc (> maxCornerR=180m, < 400m rescue threshold)
      const gentleWay: RawWay = {
        id: 'gentle',
        name: '緩いカーブ',
        highway: 'unclassified',
        coords: buildStraightArcStraightCoords(260, 22, 40, 'left', 25),
      };

      const nonManual = analyzeWays([gentleWay], DEFAULT_ALGO_PARAMS, false);
      expect(nonManual.corners).toHaveLength(0);

      const manual = analyzeWays([gentleWay], DEFAULT_ALGO_PARAMS, true, { 1: { cantDeg: 3 } });
      expect(manual.corners).toHaveLength(1);
      expect(manual.corners[0].override).toEqual({ cantDeg: 3 });
      expect(manual.corners[0].rMin).toBeLessThan(400);
    });

    it('analyzes SAMPLE_WINDING_WAY into multiple valid corners', () => {
      const result = analyzeWays([SAMPLE_WINDING_WAY], DEFAULT_ALGO_PARAMS);
      expect(result.corners.length).toBeGreaterThanOrEqual(2);
      expect(result.segments.length).toBeGreaterThan(20);
      for (const c of result.corners) {
        expect(Number.isFinite(c.rMin)).toBe(true);
        expect(Number.isFinite(c.rAvg)).toBe(true);
        expect(Number.isFinite(c.rRep)).toBe(true);
        expect(c.rMin).toBeGreaterThan(0);
        expect(c.rRep).toBeGreaterThanOrEqual(c.rMin);
        expect(c.rRep).toBeLessThanOrEqual(c.rAvg);
        expect(c.arcSpanM).toBeGreaterThan(0);
      }
    });
  });
});
