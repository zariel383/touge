import { describe, expect, it } from 'vitest';
import {
  GRAVITY,
  calculateCornerPhysics,
  cgRoadAngleFromBikeRoadRad,
  computeEffectiveRadius,
  getColorForRadius,
  getCornerTactics,
  solveBikeRoadAngleRad,
} from '../src/engine/physics';
import {
  DEFAULT_GLOBAL_PARAMS,
  SURFACE_MU_PRESETS,
  VEHICLE_PRESETS,
  VEHICLE_PRESET_ORDER,
} from '../src/engine/presets';
import type { CornerPhysicsInput } from '../src/engine/types';

function makeParams(overrides: Partial<CornerPhysicsInput> = {}): CornerPhysicsInput {
  return {
    ...DEFAULT_GLOBAL_PARAMS,
    ...overrides,
  };
}

describe('physics engine', () => {
  it('exports standard gravity constant', () => {
    expect(GRAVITY).toBeCloseTo(9.80665, 6);
  });

  describe('computeEffectiveRadius', () => {
    it('returns centerline radius when out-in-out is disabled', () => {
      expect(computeEffectiveRadius(40, 90, 3.5, false)).toBe(40);
    });

    it('increases effective radius using tangent-arc geometry and respects caps', () => {
      const rEff = computeEffectiveRadius(40, 90, 3.5, true);
      expect(rEff).toBeGreaterThan(40);
      // Expected: dw = 2.7, denom = 1 - cos(45deg) = 0.292893, geomDelta = dw/denom - 0.5*dw = 7.86838
      expect(rEff).toBeCloseTo(47.868, 2);

      // Tight 90-deg turn is no longer capped at 0.45 * R
      // dw = 2.7, geomDelta = 7.86838, cap = min(25, max(8.5, 8.1)) = 8.5 -> 17.86838
      expect(computeEffectiveRadius(10, 90, 3.5, true)).toBeCloseTo(17.868, 2);

      // Small-angle tiny radius uses 3.0 * dw cap (12.6m) instead of 0.45 * R (4.5m)
      expect(computeEffectiveRadius(10, 30, 5.0, true)).toBeCloseTo(22.6, 5);

      // 25m absolute cap on huge radius with small angle
      expect(computeEffectiveRadius(200, 15, 6.0, true)).toBeCloseTo(225, 5);
    });

    it('gives zero gain when lane width <= 0.8m', () => {
      expect(computeEffectiveRadius(40, 90, 0.8, true)).toBe(40);
      expect(computeEffectiveRadius(40, 90, 0.5, true)).toBe(40);
    });
  });

  describe('cgRoadAngleFromBikeRoadRad & solveBikeRoadAngleRad', () => {
    it('inverts cgRoadAngleFromBikeRoadRad within 0.001 deg across realistic range', () => {
      const cases = [
        { hCg: 0.62, t: 0.072, dyCg: 0.05 },
        { hCg: 0.68, t: 0.091, dyCg: 0.0 },
        { hCg: 0.58, t: 0.067, dyCg: 0.12 },
      ];
      for (const { hCg, t, dyCg } of cases) {
        for (const deg of [-20, 0, 15, 30, 45, 60]) {
          const theta = (deg * Math.PI) / 180;
          const phi = cgRoadAngleFromBikeRoadRad(theta, hCg, t, dyCg);
          const solved = solveBikeRoadAngleRad(phi, hCg, t, dyCg);
          const errDeg = Math.abs(((solved - theta) * 180) / Math.PI);
          expect(errDeg).toBeLessThan(0.001);
        }
      }
    });
  });

  describe('coupled friction circle limit', () => {
    it('matches exact flat knife-edge limit sqrt(mu * g * R) at 220kg total mass', () => {
      const params = makeParams({
        bikeWeightKg: 147,
        weightKg: 65,
        gearWeightKg: 8, // total = 220 kg -> mass load exponent term = 1.0
        mu: 0.85,
        cantDeg: 0,
        gradePct: 0,
        useOutInOutLine: false,
        bankLimitDeg: 70,
        applySightCap: false,
        safetyFactor: 1.0,
      });
      const r = 40;
      const res = calculateCornerPhysics(r, params, 90);
      const expectedKmh = Math.sqrt(0.85 * GRAVITY * r) * 3.6;

      expect(res.totalMassKg).toBe(220);
      expect(res.muEffective).toBeCloseTo(0.85, 6);
      expect(res.vMuKmh).toBeCloseTo(expectedKmh, 4);
      expect(res.physBottleneck).toBe('friction');
    });

    it('matches exact analytical banked and reverse-banked friction limits', () => {
      const r = 50;
      const mu = 0.9;
      for (const cantDeg of [12, -10]) {
        const params = makeParams({
          bikeWeightKg: 150,
          weightKg: 62,
          gearWeightKg: 8, // 220 kg
          mu,
          cantDeg,
          gradePct: 0,
          useOutInOutLine: false,
          bankLimitDeg: 70,
          applySightCap: false,
        });
        const res = calculateCornerPhysics(r, params, 60);
        const betaRad = (cantDeg * Math.PI) / 180;
        const expectedMs = Math.sqrt(GRAVITY * r * Math.tan(betaRad + Math.atan(mu)));
        expect(res.vMuKmh).toBeCloseTo(expectedMs * 3.6, 3);
        expect(res.normalG).toBeGreaterThan(0);
      }

      const pos = calculateCornerPhysics(
        r,
        makeParams({ cantDeg: 10, gradePct: 0, useOutInOutLine: false }),
      );
      const neg = calculateCornerPhysics(
        r,
        makeParams({ cantDeg: -10, gradePct: 0, useOutInOutLine: false }),
      );
      expect(pos.vMuKmh).toBeGreaterThan(neg.vMuKmh);
    });

    it('returns vMuKmh = 0 on impossible steep slope exceeding mu with no NaN/Infinity', () => {
      const params = makeParams({
        gradePct: 120, // ~50.2 deg slope, sinG = 0.768 > mu * cosG (~0.50)
        mu: 0.7,
        cantDeg: 0,
        useOutInOutLine: false,
      });
      const res = calculateCornerPhysics(35, params, 90);
      expect(res.vMuKmh).toBe(0);
      expect(res.vLimKmh).toBe(0);
      expect(Number.isFinite(res.vRefKmh)).toBe(true);
      expect(Number.isFinite(res.gripUsagePct)).toBe(true);
      expect(Number.isNaN(res.bikeRoadDeg)).toBe(false);
    });

    it('handles extreme cant near linear degenerate case (|A| ~ 0) and A < 0 safely', () => {
      // mu = 1.0 -> tan(45deg) = 1.0 -> A = cos^2(45) - mu^2*sin^2(45) = 0
      for (const cantDeg of [45, -45, 55, -55]) {
        const res = calculateCornerPhysics(
          50,
          makeParams({
            bikeWeightKg: 147,
            weightKg: 65,
            gearWeightKg: 8,
            mu: 1.0,
            cantDeg,
            gradePct: 0,
            useOutInOutLine: false,
          }),
        );
        expect(Number.isFinite(res.vMuKmh)).toBe(true);
        expect(Number.isFinite(res.vBankKmh)).toBe(true);
        expect(Number.isFinite(res.vRefKmh)).toBe(true);
        expect(Number.isFinite(res.gripUsagePct)).toBe(true);
        expect(res.vMuKmh).toBeGreaterThanOrEqual(0);
      }
    });
  });

  describe('rider geometry, posture, hang-off, and tire width effects', () => {
    it('shows expected monotonicity for rider height and weight', () => {
      const shortRider = calculateCornerPhysics(
        40,
        makeParams({ heightCm: 155, useOutInOutLine: false, bankLimitDeg: 35, mu: 1.1 }),
      );
      const tallRider = calculateCornerPhysics(
        40,
        makeParams({ heightCm: 190, useOutInOutLine: false, bankLimitDeg: 35, mu: 1.1 }),
      );
      expect(tallRider.riderCgHeightM).toBeGreaterThan(shortRider.riderCgHeightM);
      expect(tallRider.combinedCgHeightM).toBeGreaterThan(shortRider.combinedCgHeightM);

      const lightRider = calculateCornerPhysics(
        40,
        makeParams({ weightKg: 52, useOutInOutLine: false }),
      );
      const heavyRider = calculateCornerPhysics(
        40,
        makeParams({ weightKg: 95, useOutInOutLine: false }),
      );
      expect(heavyRider.totalMassKg).toBeGreaterThan(lightRider.totalMassKg);
      expect(heavyRider.riderMassRatio).toBeGreaterThan(lightRider.riderMassRatio);
      expect(heavyRider.cgLateralOffsetM).toBeGreaterThan(lightRider.cgLateralOffsetM);
      expect(heavyRider.muEffective).toBeLessThan(lightRider.muEffective);
    });

    it('orders posture CG heights upright > sport > tuck', () => {
      const upright = calculateCornerPhysics(40, makeParams({ posture: 'upright' }));
      const sport = calculateCornerPhysics(40, makeParams({ posture: 'sport' }));
      const tuck = calculateCornerPhysics(40, makeParams({ posture: 'tuck' }));
      expect(upright.riderCgHeightM).toBeGreaterThan(sport.riderCgHeightM);
      expect(sport.riderCgHeightM).toBeGreaterThan(tuck.riderCgHeightM);
    });

    it('increases tire lean penalty for wider rear tire (190mm vs 140mm)', () => {
      const narrow = calculateCornerPhysics(
        40,
        makeParams({ rearTireWidthMm: 140, applySightCap: false }),
      );
      const wide = calculateCornerPhysics(
        40,
        makeParams({ rearTireWidthMm: 190, applySightCap: false }),
      );
      expect(narrow.tireLeanPenaltyDeg).toBeGreaterThan(0);
      expect(wide.tireLeanPenaltyDeg).toBeGreaterThan(narrow.tireLeanPenaltyDeg);
      expect(wide.vBankKmh).toBeLessThan(narrow.vBankKmh);
    });

    it('reduces bike road lean angle with increased hang-off at same reference speed', () => {
      const zeroHang = calculateCornerPhysics(
        40,
        makeParams({ hangOffCm: 0, applySightCap: true, sightDistanceM: 25 }),
      );
      const deepHang = calculateCornerPhysics(
        40,
        makeParams({ hangOffCm: 25, applySightCap: true, sightDistanceM: 25 }),
      );
      expect(deepHang.vRefKmh).toBeCloseTo(zeroHang.vRefKmh, 2);
      expect(deepHang.hangOffEffectiveDeg).toBeGreaterThan(zeroHang.hangOffEffectiveDeg);
      expect(deepHang.bikeRoadDeg).toBeLessThan(zeroHang.bikeRoadDeg);
    });
  });

  describe('sight cap & braking model', () => {
    it('caps vRefKmh to sight speed when applySightCap is true', () => {
      const params = makeParams({
        sightDistanceM: 18,
        reactionTimeSec: 0.8,
        applySightCap: true,
        approachSpeedKmh: 90,
      });
      const capped = calculateCornerPhysics(80, params, 45);
      expect(capped.bottleneck).toBe('sight');
      expect(capped.vRefKmh).toBeCloseTo(capped.vSightKmh, 4);
      expect(capped.vRefKmh).toBeLessThan(capped.vRefPhysKmh);
      expect(capped.brakingStartDistM).toBeGreaterThan(0);

      const expectedBraking =
        ((90 / 3.6) ** 2 - (capped.vRefKmh / 3.6) ** 2) / (2 * 0.75 * capped.maxBrakeDecelMs2);
      expect(capped.brakingStartDistM).toBeCloseTo(expectedBraking, 3);

      const uncapped = calculateCornerPhysics(80, { ...params, applySightCap: false }, 45);
      expect(uncapped.vRefKmh).toBeCloseTo(uncapped.vRefPhysKmh, 4);
      expect(uncapped.bottleneck).not.toBe('sight');
    });

    it('returns zero braking distance when approach speed <= target speed', () => {
      const res = calculateCornerPhysics(
        100,
        makeParams({ approachSpeedKmh: 20, applySightCap: false }),
      );
      expect(res.brakingStartDistM).toBe(0);
    });

    it('reduces braking deceleration downhill vs uphill', () => {
      const down = calculateCornerPhysics(50, makeParams({ gradePct: -8 }));
      const flat = calculateCornerPhysics(50, makeParams({ gradePct: 0 }));
      const up = calculateCornerPhysics(50, makeParams({ gradePct: 8 }));
      expect(down.maxBrakeDecelMs2).toBeLessThan(flat.maxBrakeDecelMs2);
      expect(up.maxBrakeDecelMs2).toBeGreaterThan(flat.maxBrakeDecelMs2);
    });
  });

  describe('getCornerTactics & getColorForRadius', () => {
    it('generates Japanese tactical advice without emojis covering road attributes', () => {
      const params = makeParams({
        gradePct: -6,
        cantDeg: -3,
        sightDistanceM: 12,
        approachSpeedKmh: 85,
        applySightCap: true,
      });
      const result = calculateCornerPhysics(30, params, 120);
      const tactics = getCornerTactics(params, result, 'decreasing', '左');
      const allText = [tactics.title, tactics.tag, tactics.summary, ...tactics.points].join('\n');

      expect(allText).toContain('左');
      expect(allText).toContain('下り');
      expect(allText).toContain('逆バンク');
      expect(allText).toContain('複合');
      expect(allText).toContain('見通し');
      expect(allText).toContain('ブレーキング');
      // Zero emojis check (Extended_Pictographic)
      expect(/\p{Extended_Pictographic}/u.test(allText)).toBe(false);
    });

    it('appends dry asphalt mu hint without emojis when friction bottlenecks with low mu and high bank margin', () => {
      const lowMuParams = makeParams({
        mu: 0.74,
        bankLimitDeg: 45,
        applySightCap: false,
        safetyFactor: 0.75,
        gradePct: 0,
        cantDeg: 0,
      });
      const lowMuRes = calculateCornerPhysics(25, lowMuParams, 90);
      expect(lowMuRes.bottleneck).toBe('friction');
      expect(lowMuRes.bankMarginDeg).toBeGreaterThanOrEqual(15);

      const lowMuTactics = getCornerTactics(lowMuParams, lowMuRes, 'constant', '右');
      const lowMuText = [lowMuTactics.title, lowMuTactics.tag, lowMuTactics.summary, ...lowMuTactics.points].join('\n');
      expect(lowMuText).toContain('0.88');
      expect(lowMuText).toContain('0.95');
      expect(/\p{Extended_Pictographic}/u.test(lowMuText)).toBe(false);

      const highMuParams = makeParams({
        mu: 0.88,
        bankLimitDeg: 45,
        applySightCap: false,
        safetyFactor: 0.75,
      });
      const highMuRes = calculateCornerPhysics(25, highMuParams, 90);
      const highMuTactics = getCornerTactics(highMuParams, highMuRes, 'constant', '右');
      expect(highMuTactics.points.join('\n')).not.toContain('0.88-0.95');
    });

    it('exposes cub_aa01 vehicle preset and SURFACE_MU_PRESETS with valid physics', () => {
      expect(VEHICLE_PRESET_ORDER).toContain('cub_aa01');
      const cub = VEHICLE_PRESETS.cub_aa01;
      expect(cub).toEqual({
        presetId: 'cub_aa01',
        label: 'プレスカブ / スーパーカブ50 (AA01)',
        bikeWeightKg: 93,
        bikeCgHeightM: 0.47,
        seatHeightM: 0.735,
        wheelbaseM: 1.185,
        frontWeightRatio: 0.44,
        rearTireWidthMm: 70,
        bankLimitDeg: 38,
        mu: 0.88,
      });

      const res = calculateCornerPhysics(20, makeParams({ ...cub, applySightCap: false }), 90);
      expect(Number.isFinite(res.vRefKmh)).toBe(true);
      expect(res.vRefKmh).toBeGreaterThan(20);
      expect(res.tireCrownRadiusM).toBeCloseTo((0.48 * 70) / 1000, 6);

      expect(SURFACE_MU_PRESETS.map((p) => p.id)).toEqual([
        'dry_good',
        'dry_std',
        'touge_bias',
        'rough_sand',
        'wet',
      ]);
      expect(SURFACE_MU_PRESETS.map((p) => p.mu)).toEqual([0.95, 0.88, 0.78, 0.65, 0.55]);
    });

    it('maps radii to exact heatmap colors', () => {
      expect(getColorForRadius(15)).toBe('#EF4444');
      expect(getColorForRadius(29.99)).toBe('#EF4444');
      expect(getColorForRadius(30)).toBe('#FF5A1F');
      expect(getColorForRadius(59.99)).toBe('#FF5A1F');
      expect(getColorForRadius(60)).toBe('#F59E0B');
      expect(getColorForRadius(119.99)).toBe('#F59E0B');
      expect(getColorForRadius(120)).toBe('#A3E635');
      expect(getColorForRadius(300)).toBe('#A3E635');
    });
  });
});
