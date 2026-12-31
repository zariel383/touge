import type {
  CornerPhysicsInput,
  CornerPhysicsResult,
  CornerProfile,
  CornerTactics,
  RiderPosture,
} from './types';

export const GRAVITY = 9.80665;

const POSTURE_CG_FACTOR: Record<RiderPosture, number> = {
  upright: 0.25,
  sport: 0.21,
  tuck: 0.16,
};

const MAX_FINITE_SPEED_MS = 250;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Computes effective cornering radius when using an out-in-out racing line
 * inside a single lane width.
 */
export function computeEffectiveRadius(
  centerRadiusM: number,
  totalAngleDeg: number,
  laneWidthM: number,
  useOutInOutLine: boolean,
): number {
  if (!useOutInOutLine) return centerRadiusM;
  const phiDeg = clamp(totalAngleDeg, 15, 180);
  const phiRad = degToRad(phiDeg);
  const dw = Math.max(0, laneWidthM - 0.8);
  if (dw <= 0) return centerRadiusM;
  const denom = Math.max(0.05, 1 - Math.cos(phiRad / 2));
  const geomDelta = Math.max(0, dw / denom - 0.5 * dw);
  const cap = Math.min(25, Math.max(0.85 * centerRadiusM, 3.0 * dw));
  return centerRadiusM + Math.min(geomDelta, cap);
}

/**
 * Returns the combined CG angle relative to the road normal for a given bike
 * lean angle relative to the road, accounting for rear tire crown radius and
 * rider hang-off lateral CG offset.
 */
export function cgRoadAngleFromBikeRoadRad(
  thetaRad: number,
  hCg: number,
  t: number,
  dyCg: number,
): number {
  const effectiveArm = hCg - t;
  const xIn = effectiveArm * Math.sin(thetaRad) + dyCg * Math.cos(thetaRad);
  const zNorm = t + effectiveArm * Math.cos(thetaRad) - dyCg * Math.sin(thetaRad);
  return Math.atan2(xIn, Math.max(0.02, zNorm));
}

/**
 * Numerically inverts cgRoadAngleFromBikeRoadRad using bisection on
 * [-30 deg, 78 deg] to achieve accuracy well under 0.001 deg.
 */
export function solveBikeRoadAngleRad(
  targetPhiRoadRad: number,
  hCg: number,
  t: number,
  dyCg: number,
): number {
  let lo = degToRad(-30);
  let hi = degToRad(78);

  if (cgRoadAngleFromBikeRoadRad(lo, hCg, t, dyCg) >= targetPhiRoadRad) {
    return lo;
  }
  if (cgRoadAngleFromBikeRoadRad(hi, hCg, t, dyCg) <= targetPhiRoadRad) {
    return hi;
  }

  for (let i = 0; i < 20; i++) {
    const mid = 0.5 * (lo + hi);
    const phiMid = cgRoadAngleFromBikeRoadRad(mid, hCg, t, dyCg);
    if (phiMid < targetPhiRoadRad) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Solves the coupled friction-circle equilibrium inequality:
 *   (u*cosB - gEff*sinB)^2 + fLong^2 <= muEff^2 * (gEff*cosB + u*sinB)^2
 * subject to u = v^2 / Ruse >= 0 and normal acceleration fN(u) = gEff*cosB + u*sinB > 0.
 *
 * Returns the maximum physically valid speed vMuMs (0 when no valid equilibrium exists).
 */
function solveFrictionLimitSpeedMs(
  rUse: number,
  muEff: number,
  gEff: number,
  fLong: number,
  cosB: number,
  sinB: number,
): number {
  if (!Number.isFinite(rUse) || rUse <= 0 || !Number.isFinite(gEff) || gEff <= 0) {
    return 0;
  }

  // Domain of u >= 0 where fN(u) = fN0 + u * sinB > 0
  const fN0 = gEff * cosB;
  let uDomMin = 0;
  let uDomMax = Number.POSITIVE_INFINITY;

  if (Math.abs(sinB) < 1e-12) {
    if (fN0 <= 0) return 0;
  } else if (sinB > 0) {
    if (fN0 <= 0) {
      uDomMin = Math.max(0, -fN0 / sinB + 1e-9);
    }
  } else {
    // sinB < 0 (reverse bank / off-camber): fN(u) hits 0 at u = -fN0 / sinB
    if (fN0 <= 0) return 0;
    uDomMax = -fN0 / sinB;
    if (uDomMax <= 0) return 0;
  }

  const maxUCap = (MAX_FINITE_SPEED_MS * MAX_FINITE_SPEED_MS) / Math.max(0.5, rUse);
  const finiteDomMax = Math.min(uDomMax, maxUCap);

  const a = cosB * cosB - muEff * muEff * sinB * sinB;
  const b = -2 * gEff * sinB * cosB * (1 + muEff * muEff);
  const c = gEff * gEff * (sinB * sinB - muEff * muEff * cosB * cosB) + fLong * fLong;

  let uMaxValid = -1;

  if (Math.abs(a) < 1e-9) {
    // Linear degenerated case: b * u + c <= 0
    if (Math.abs(b) < 1e-12) {
      uMaxValid = c <= 0 ? finiteDomMax : -1;
    } else if (b > 0) {
      const uBound = -c / b;
      const hi = Math.min(finiteDomMax, uBound);
      uMaxValid = hi >= uDomMin ? hi : -1;
    } else {
      // b < 0: holds for u >= -c / b
      const uLower = Math.max(uDomMin, -c / b);
      uMaxValid = uLower <= finiteDomMax ? finiteDomMax : -1;
    }
  } else {
    const disc = b * b - 4 * a * c;
    if (a > 0) {
      // Upward parabola: Q(u) <= 0 on [u1, u2]
      if (disc < 0) {
        return 0;
      }
      const sqrtDisc = Math.sqrt(Math.max(0, disc));
      const u1 = (-b - sqrtDisc) / (2 * a);
      const u2 = (-b + sqrtDisc) / (2 * a);
      const lo = Math.max(u1, uDomMin);
      const hi = Math.min(u2, uDomMax);
      if (hi >= lo && hi >= 0) {
        // Ensure strictly inside fN > 0 when hitting uDomMax boundary
        uMaxValid = Math.min(hi, finiteDomMax);
      } else {
        return 0;
      }
    } else {
      // Downward parabola (a < 0, extreme banking |tan(beta)| > 1/mu):
      // Q(u) <= 0 outside (u1, u2).
      if (disc <= 0) {
        // Holds everywhere inside fN > 0 domain
        uMaxValid = finiteDomMax;
      } else {
        const sqrtDisc = Math.sqrt(disc);
        const rA = (-b - sqrtDisc) / (2 * a);
        const rB = (-b + sqrtDisc) / (2 * a);
        const u1 = Math.min(rA, rB);
        const u2 = Math.max(rA, rB);

        // Two valid rays: (-inf, u1] and [u2, +inf). Intersect with [uDomMin, finiteDomMax].
        if (u2 <= finiteDomMax && Number.isFinite(uDomMax) === false) {
          uMaxValid = finiteDomMax;
        } else if (u2 < uDomMax && u2 <= finiteDomMax) {
          uMaxValid = finiteDomMax;
        } else if (u1 >= uDomMin) {
          uMaxValid = Math.min(u1, finiteDomMax);
        } else {
          return 0;
        }
      }
    }
  }

  if (!Number.isFinite(uMaxValid) || uMaxValid <= 0) {
    return 0;
  }

  const vMuMs = Math.sqrt(uMaxValid * rUse);
  return Number.isFinite(vMuMs) ? Math.min(MAX_FINITE_SPEED_MS, vMuMs) : 0;
}

/**
 * Computes full steady-state cornering, coupled friction circle, lean geometry,
 * sight-distance cap, and braking start distance physics for a corner.
 */
export function calculateCornerPhysics(
  centerRadiusM: number,
  params: CornerPhysicsInput,
  totalAngleDeg = 60,
): CornerPhysicsResult {
  const riderTotalMassKg = Math.max(0, params.weightKg + params.gearWeightKg);
  const bikeWeightKg = Math.max(1, params.bikeWeightKg);
  const totalMassKg = bikeWeightKg + riderTotalMassKg;
  const riderMassRatio = riderTotalMassKg / totalMassKg;

  const postureK = POSTURE_CG_FACTOR[params.posture] ?? POSTURE_CG_FACTOR.sport;
  const hangOffM = params.hangOffCm / 100;
  const riderCgHeightM = Math.max(
    params.seatHeightM + 0.10,
    params.seatHeightM + postureK * (params.heightCm / 100) - 0.18 * hangOffM,
  );
  const combinedCgHeightM =
    (bikeWeightKg * params.bikeCgHeightM + riderTotalMassKg * riderCgHeightM) / totalMassKg;
  const cgLateralOffsetM = riderMassRatio * hangOffM;
  const hangOffEffectiveDeg = radToDeg(
    Math.atan(cgLateralOffsetM / Math.max(0.05, combinedCgHeightM)),
  );

  const tireCrownRadiusM = (0.48 * Math.max(0, params.rearTireWidthMm)) / 1000;
  const effectiveRadiusM = computeEffectiveRadius(
    centerRadiusM,
    totalAngleDeg,
    params.laneWidthM,
    params.useOutInOutLine,
  );
  const rUse = Math.max(0.5, effectiveRadiusM);

  const gradeRad = Math.atan(params.gradePct / 100);
  const gradeDeg = radToDeg(gradeRad);
  const cosG = Math.cos(gradeRad);
  const sinG = Math.sin(gradeRad);
  const gEff = GRAVITY * cosG;

  const betaRad = degToRad(params.cantDeg);
  const cosB = Math.cos(betaRad);
  const sinB = Math.sin(betaRad);

  // Bank limit speed
  const bankLimitRad = degToRad(params.bankLimitDeg);
  const phiCgRoadMax = cgRoadAngleFromBikeRoadRad(
    bankLimitRad,
    combinedCgHeightM,
    tireCrownRadiusM,
    cgLateralOffsetM,
  );
  const maxCgFromVertRad = clamp(phiCgRoadMax + betaRad, degToRad(1), degToRad(74));
  const vBankMs = Math.sqrt(Math.max(0, gEff * rUse * Math.tan(maxCgFromVertRad)));

  // Coupled friction circle limit speed
  const muEffective = clamp(params.mu * Math.pow(totalMassKg / 220, -0.06), 0.15, 1.35);
  const fLong = GRAVITY * sinG;
  const vMuMs = solveFrictionLimitSpeedMs(rUse, muEffective, gEff, fLong, cosB, sinB);

  // Sight distance & braking model
  const bFront = (1 - params.frontWeightRatio) * params.wheelbaseM;
  const stoppieLimitMs2 = gEff * (bFront / Math.max(0.05, combinedCgHeightM)) + GRAVITY * sinG;
  const tireBrakeMs2 = 0.85 * muEffective * gEff + GRAVITY * sinG;
  const maxBrakeDecelMs2 = Math.max(0.5, Math.min(tireBrakeMs2, stoppieLimitMs2));

  const reactionTimeSec = Math.max(0, params.reactionTimeSec);
  const sightDistanceM = Math.max(0, params.sightDistanceM);
  const reactTerm = maxBrakeDecelMs2 * reactionTimeSec;
  const vSightMs = Math.max(
    0,
    -reactTerm + Math.sqrt(reactTerm * reactTerm + 2 * maxBrakeDecelMs2 * sightDistanceM),
  );

  const vLimMs = Math.min(vMuMs, vBankMs);
  const physBottleneck = vMuMs <= vBankMs ? 'friction' : 'bank';
  const vRefPhysMs = vLimMs * Math.max(0, params.safetyFactor);
  const vRefMs = params.applySightCap ? Math.min(vRefPhysMs, vSightMs) : vRefPhysMs;
  const bottleneck = params.applySightCap && vSightMs < vRefPhysMs ? 'sight' : physBottleneck;

  const approachSpeedMs = Math.max(0, params.approachSpeedKmh / 3.6);
  const brakingStartDistM =
    approachSpeedMs > vRefMs
      ? (approachSpeedMs * approachSpeedMs - vRefMs * vRefMs) / (2 * 0.75 * maxBrakeDecelMs2)
      : 0;

  // Operating point at vRefMs
  const uRef = (vRefMs * vRefMs) / rUse;
  const cgAngleDeg = radToDeg(Math.atan2(uRef, Math.max(0.05, gEff)));
  const phiRoadRef = degToRad(cgAngleDeg - params.cantDeg);
  const bikeRoadRad = solveBikeRoadAngleRad(
    phiRoadRef,
    combinedCgHeightM,
    tireCrownRadiusM,
    cgLateralOffsetM,
  );
  const bikeRoadNoTireRad = solveBikeRoadAngleRad(
    phiRoadRef,
    combinedCgHeightM,
    0,
    cgLateralOffsetM,
  );

  const bikeRoadDeg = radToDeg(bikeRoadRad);
  const bikeGroundDeg = bikeRoadDeg + params.cantDeg;
  const tireLeanPenaltyDeg = radToDeg(bikeRoadRad - bikeRoadNoTireRad);
  const bankMarginDeg = params.bankLimitDeg - bikeRoadDeg;

  const lateralG = (uRef * cosB - gEff * sinB) / GRAVITY;
  const longitudinalG = fLong / GRAVITY;
  const normalG = (gEff * cosB + uRef * sinB) / GRAVITY;
  const gripUsagePct = clamp(
    (Math.hypot(lateralG, longitudinalG) / (muEffective * Math.max(0.05, normalG))) * 100,
    0,
    200,
  );

  return {
    totalMassKg,
    riderTotalMassKg,
    riderCgHeightM,
    combinedCgHeightM,
    riderMassRatio,
    cgLateralOffsetM,
    hangOffEffectiveDeg,
    tireCrownRadiusM,
    effectiveRadiusM,
    centerlineRadiusM: centerRadiusM,
    muEffective,
    vMuKmh: vMuMs * 3.6,
    vBankKmh: vBankMs * 3.6,
    vSightKmh: vSightMs * 3.6,
    vLimKmh: vLimMs * 3.6,
    vRefPhysKmh: vRefPhysMs * 3.6,
    vRefKmh: vRefMs * 3.6,
    bottleneck,
    physBottleneck,
    cgAngleDeg,
    bikeGroundDeg,
    bikeRoadDeg,
    tireLeanPenaltyDeg,
    bankMarginDeg,
    lateralG,
    longitudinalG,
    normalG,
    gripUsagePct,
    maxBrakeDecelMs2,
    stoppieLimitMs2,
    brakingStartDistM,
    gradeDeg,
  };
}

/**
 * Generates concise Japanese tactical guidance based on corner geometry,
 * road slope/cant, bottleneck source, and braking requirement.
 */
export function getCornerTactics(
  params: CornerPhysicsInput,
  result: CornerPhysicsResult,
  profile: CornerProfile,
  direction: '左' | '右',
): CornerTactics {
  const points: string[] = [];

  let tag = '標準旋回';
  let title = `${direction}コーナー 通過戦略`;
  let severity: CornerTactics['severity'] = 'info';

  // Bottleneck assessment
  if (result.vLimKmh <= 0) {
    severity = 'danger';
    tag = '限界超過';
    title = `${direction}コーナー 静止摩擦限界を超過`;
    points.push('急勾配または極端な逆バンクにより有効摩擦圏内で均衡速度が成立しません。進入回避または速度ゼロ水準での徐行が必要です。');
  } else if (result.bottleneck === 'sight') {
    severity = 'warn';
    tag = '見通し律速';
    title = `${direction}コーナー 見通し距離で速度制限`;
    points.push(`物理限界(${result.vRefPhysKmh.toFixed(0)}km/h)より視認限界(${result.vSightKmh.toFixed(0)}km/h)が低いため、停止可能速度(${result.vRefKmh.toFixed(0)}km/h)を上限に設定してください。`);
  } else if (result.bottleneck === 'bank') {
    tag = 'バンク律速';
    title = `${direction}コーナー バンク角マージン重視`;
    points.push(`接地限界が先に到達します。目標速度での残余バンク角は ${result.bankMarginDeg.toFixed(1)}deg です。ハングオフやライン取りで車体傾斜角を抑えてください。`);
  } else {
    tag = '摩擦律速';
    title = `${direction}コーナー グリップ円配分重視`;
    points.push(`タイヤ摩擦限界が先に到達します(グリップ使用率 ${result.gripUsagePct.toFixed(0)}%)。バンク中に急な加減速を重ねないでください。`);
  }

  if (
    result.vLimKmh > 0 &&
    result.bottleneck === 'friction' &&
    params.mu <= 0.78 &&
    result.bankMarginDeg >= 15
  ) {
    points.push(
      `摩擦設定(μ=${params.mu.toFixed(2)})が律速しており、残余バンク角(${result.bankMarginDeg.toFixed(1)}deg)には十分な余裕があります。乾燥した良質なアスファルト路面の目安は μ 0.88-0.95 です。`,
    );
  }

  // Profile guidance
  if (profile === 'decreasing') {
    if (severity === 'info') severity = 'warn';
    points.push('奥がキツくなる複合コーナーです。進入でインに寄りすぎず、旋回後半の最小Rに向けてクリップを奥に設定してください。');
  } else if (profile === 'opening') {
    points.push('出口側で開くコーナーです。旋回前半で向き替えを終え、視界と路面が開けた段階で段階的に開けていけます。');
  } else {
    points.push('ほぼ一定Rのコーナーです。目標速度を維持し、安定したリーンアングルと一定スロットルで通過してください。');
  }

  // Grade guidance
  if (params.gradePct <= -4) {
    if (severity === 'info') severity = 'warn';
    points.push(`下り勾配(${params.gradePct.toFixed(1)}%)では前荷重増と減速力低下(最大${result.maxBrakeDecelMs2.toFixed(2)}m/s^2)が重なるため、進入前に減速を完了させてください。`);
  } else if (params.gradePct >= 4) {
    points.push(`上り勾配(${params.gradePct.toFixed(1)}%)では重力が減速を補助しますが、立ち上がり過大入力によるフロントリフトと駆動スリップに注意してください。`);
  } else {
    points.push(`勾配はほぼ平坦(${params.gradePct.toFixed(1)}%)です。`);
  }

  // Cant / reverse bank guidance
  if (params.cantDeg < -1) {
    if (severity === 'info') severity = 'warn';
    points.push(`逆バンク(${params.cantDeg.toFixed(1)}deg)により法線荷重と旋回余裕が減少しています。速度とバンク角を控えめにしてください。`);
  } else if (params.cantDeg > 1) {
    points.push(`順カント(${params.cantDeg.toFixed(1)}deg)が旋回を補助します。出口の平坦復帰部での姿勢変化に注意してください。`);
  } else {
    points.push('横断勾配はほぼフラットです。');
  }

  // Braking distance guidance
  if (result.brakingStartDistM > 0) {
    points.push(`進入速度${params.approachSpeedKmh.toFixed(0)}km/hから目標速度${result.vRefKmh.toFixed(0)}km/hへ減速するため、進入点の手前 約${result.brakingStartDistM.toFixed(1)}m からブレーキングを開始してください。`);
  } else {
    points.push(`進入速度${params.approachSpeedKmh.toFixed(0)}km/hは目標速度(${result.vRefKmh.toFixed(0)}km/h)以下のため、進入前の強減速は不要です。`);
  }

  // Escalate severity when margin is tight
  if (result.vLimKmh > 0 && (result.bankMarginDeg < 3 || result.gripUsagePct > 90)) {
    severity = 'danger';
    tag = '要減速';
  } else if (severity === 'info' && (result.bankMarginDeg < 7 || result.gripUsagePct > 75)) {
    severity = 'warn';
  } else if (
    severity === 'info' &&
    result.bankMarginDeg >= 10 &&
    result.gripUsagePct <= 60 &&
    params.cantDeg >= 0
  ) {
    severity = 'good';
    tag = '余裕あり';
  }

  const summary = `推奨速度 ${result.vRefKmh.toFixed(1)}km/h / 物理限界 ${result.vLimKmh.toFixed(1)}km/h / グリップ使用率 ${result.gripUsagePct.toFixed(0)}% / 残バンク ${result.bankMarginDeg.toFixed(1)}deg`;

  return {
    title,
    tag,
    severity,
    summary,
    points,
  };
}

/**
 * Maps corner radius (meters) to heatmap hex color.
 */
export function getColorForRadius(r: number): string {
  if (r < 30) return '#EF4444';
  if (r < 60) return '#FF5A1F';
  if (r < 120) return '#F59E0B';
  return '#A3E635';
}
