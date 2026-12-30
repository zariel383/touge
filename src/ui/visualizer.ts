import type { CornerPhysicsInput, CornerPhysicsResult } from '../engine/types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function fmt(v: number, digits = 1): string {
  return Number.isFinite(v) ? v.toFixed(digits) : '--';
}

function arcPath(
  cx: number,
  cy: number,
  r: number,
  startDegFromUp: number,
  endDegFromUp: number
): string {
  const s = Math.min(startDegFromUp, endDegFromUp);
  const e = Math.max(startDegFromUp, endDegFromUp);
  const sr = degToRad(s);
  const er = degToRad(e);
  const x1 = cx + r * Math.sin(sr);
  const y1 = cy - r * Math.cos(sr);
  const x2 = cx + r * Math.sin(er);
  const y2 = cy - r * Math.cos(er);
  const largeArc = e - s > 180 ? 1 : 0;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/**
 * Renders the rear-view Lean Angle Cross-Section telemetry instrument.
 * Sign convention:
 * - Corner inside is +X (right side of SVG).
 * - Positive cantDeg (banking) rotates road clockwise so outside (left) is raised, inside (right) is lower.
 * - Positive bikeRoadDeg tilts bike clockwise into the corner relative to the road normal.
 */
export function renderLeanCrossSection(
  svgEl: SVGSVGElement,
  params: CornerPhysicsInput,
  result: CornerPhysicsResult
): void {
  const W = 230;
  const H = 196;
  const cx = 104;
  const cy = 148;
  const scale = 68; // pixels per meter for chassis/rider geometry

  const cantDeg = clamp(params.cantDeg, -18, 18);
  const cantRad = degToRad(cantDeg);
  const bikeRoadDeg = clamp(result.bikeRoadDeg, -25, 72);
  const bikeRoadRad = degToRad(bikeRoadDeg);
  const bankLimitDeg = clamp(params.bankLimitDeg, 10, 65);
  const bankMarginDeg = result.bankMarginDeg;

  const isOverBank = bankMarginDeg < 0;
  const isNearBank = bankMarginDeg >= 0 && bankMarginDeg < 6;
  const leanColor = isOverBank ? '#EF4444' : isNearBank ? '#F59E0B' : '#FF5A1F';
  const cantColor = cantDeg > 0.4 ? '#A3E635' : cantDeg < -0.4 ? '#EF4444' : '#646B78';

  // Rear tire cross-section scaled realistically from rearTireWidthMm (110..210mm)
  const tirePxHalfW = clamp((params.rearTireWidthMm / 1000) * 0.5 * scale * 1.45, 7.0, 14.5);
  const tireCrownPxR = clamp(result.tireCrownRadiusM * scale * 1.45, 7.0, 14.5);
  const tireCenterShiftX = tireCrownPxR * Math.sin(bikeRoadRad);

  // Bike geometry in bike-local coords (origin = tire center projected on road)
  const seatPx = clamp(params.seatHeightM * scale, 48, 62);
  const tankTopPx = seatPx + 14;
  const bikeCgPx = params.bikeCgHeightM * scale;

  // Rider silhouette scaled by heightCm & posture
  const heightNorm = clamp((params.heightCm - 145) / 55, 0, 1);
  const postureFactor = params.posture === 'upright' ? 1.0 : params.posture === 'sport' ? 0.8 : 0.6;
  const torsoLenPx = (24 + heightNorm * 11) * postureFactor;
  const headR = 5.4 + heightNorm * 1.2;
  const hangOffPx = clamp((params.hangOffCm / 100) * scale * 1.15, 0, 28);

  const hipX = hangOffPx * 0.92;
  const hipY = -(seatPx + 3);
  const shoulderX = hipX + (params.posture === 'tuck' ? 7 : params.posture === 'sport' ? 4 : 1) + hangOffPx * 0.12;
  const shoulderY = hipY - torsoLenPx * 0.78;
  const headX = shoulderX + (params.posture === 'tuck' ? 2.5 : params.posture === 'sport' ? 1.5 : 0.5);
  const headY = shoulderY - headR - 1.5;

  // Combined CG in road-local coordinates (accounting for tire crown shift t and hang-off offset dyCg)
  const tM = result.tireCrownRadiusM;
  const hCgM = result.combinedCgHeightM;
  const dyCgM = result.cgLateralOffsetM;
  const cgRoadLocalX = (tM * Math.sin(bikeRoadRad) + (hCgM - tM) * Math.sin(bikeRoadRad) + dyCgM * Math.cos(bikeRoadRad)) * scale;
  const cgRoadLocalY = -((tM + (hCgM - tM) * Math.cos(bikeRoadRad) - dyCgM * Math.sin(bikeRoadRad)) * scale);

  // Transform combined CG and contact patch into screen coordinates
  const cosC = Math.cos(cantRad);
  const sinC = Math.sin(cantRad);
  const contactX = cx + tireCenterShiftX * cosC;
  const contactY = cy + tireCenterShiftX * sinC;
  const cgScreenX = cx + cgRoadLocalX * cosC - cgRoadLocalY * sinC;
  const cgScreenY = cy + cgRoadLocalX * sinC + cgRoadLocalY * cosC;

  // Bank limit ghost line angle relative to road normal
  const arcR = 50;
  const limitArcEnd = clamp(cantDeg + bankLimitDeg, -15, 84);
  const currentArcEnd = clamp(cantDeg + bikeRoadDeg, -20, 84);
  const limitRadScreen = degToRad(limitArcEnd);
  const limLineX = cx + 63 * Math.sin(limitRadScreen);
  const limLineY = cy - 63 * Math.cos(limitRadScreen);
  const limLabelX = cx + 65 * Math.sin(limitRadScreen) - 18;
  const limLabelY = cy - 65 * Math.cos(limitRadScreen) - 4;

  // Road normal tick
  const normX = cx + 38 * Math.sin(cantRad);
  const normY = cy - 38 * Math.cos(cantRad);

  // Small horizontal cant indicator
  const cantLabel = cantDeg > 0.1 ? `BANK +${fmt(cantDeg, 1)}°` : cantDeg < -0.1 ? `REV ${fmt(cantDeg, 1)}°` : `FLAT 0.0°`;
  const marginText = isOverBank ? `OVER ${fmt(Math.abs(bankMarginDeg), 1)}°` : `MGN ${fmt(bankMarginDeg, 1)}°`;

  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.innerHTML = `
    <defs>
      <pattern id="cl-lean-grid" width="16" height="16" patternUnits="userSpaceOnUse">
        <path d="M 16 0 L 0 0 0 16" fill="none" stroke="#1E222B" stroke-width="0.6" />
      </pattern>
      <linearGradient id="cl-road-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#222630" />
        <stop offset="100%" stop-color="#0E1014" />
      </linearGradient>
    </defs>

    <rect x="0" y="0" width="${W}" height="${H}" fill="#0F1115" rx="6" />
    <rect x="0" y="0" width="${W}" height="166" fill="url(#cl-lean-grid)" opacity="0.65" />

    <!-- Header bar -->
    <text x="10" y="15" font-family="'Space Grotesk', sans-serif" font-size="9" font-weight="700" letter-spacing="0.08em" fill="#949BA8">LEAN CROSS-SECTION</text>
    <text x="${W - 10}" y="15" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="9" font-weight="600" fill="${cantColor}">${cantLabel}</text>

    <!-- Horizon & Vertical reference -->
    <line x1="10" y1="${cy}" x2="${W - 10}" y2="${cy}" stroke="#2A2F3A" stroke-width="0.75" stroke-dasharray="3 3" />
    <line x1="${cx}" y1="26" x2="${cx}" y2="${cy}" stroke="#3A4150" stroke-width="0.9" stroke-dasharray="3 3" />
    <text x="${cx + 3}" y="34" font-family="'JetBrains Mono', monospace" font-size="7.5" fill="#646B78">0° VERT</text>

    <!-- Lean arc gauge (from road normal to bank limit, and current bikeRoadDeg) -->
    <path d="${arcPath(cx, cy, arcR, cantDeg, limitArcEnd)}" fill="none" stroke="#2A2F3A" stroke-width="3" />
    <path d="${arcPath(cx, cy, arcR, cantDeg, currentArcEnd)}" fill="none" stroke="${leanColor}" stroke-width="3" stroke-linecap="round" />
    <line x1="${cx}" y1="${cy}" x2="${limLineX.toFixed(1)}" y2="${limLineY.toFixed(1)}" stroke="#F59E0B" stroke-width="0.9" stroke-dasharray="2 2" opacity="0.75" />
    <text x="${limLabelX.toFixed(1)}" y="${limLabelY.toFixed(1)}" text-anchor="middle" font-family="'JetBrains Mono', monospace" font-size="7.2" font-weight="600" fill="#F59E0B">LMT ${fmt(bankLimitDeg, 0)}°</text>

    <!-- Road normal line -->
    <line x1="${cx}" y1="${cy}" x2="${normX.toFixed(1)}" y2="${normY.toFixed(1)}" stroke="${cantColor}" stroke-width="1" stroke-dasharray="2 2" opacity="0.7" />

    <!-- Rotated Road Frame -->
    <g transform="translate(${cx}, ${cy}) rotate(${cantDeg.toFixed(2)})">
      <!-- Road deck -->
      <rect x="-135" y="0" width="270" height="30" fill="url(#cl-road-grad)" />
      <line x1="-135" y1="0" x2="135" y2="0" stroke="${cantColor}" stroke-width="1.6" />
      <line x1="-110" y1="5" x2="110" y2="5" stroke="#2A2F3A" stroke-width="0.8" stroke-dasharray="8 6" />
      <text x="-88" y="13" font-family="'JetBrains Mono', monospace" font-size="6.8" fill="#646B78">OUT</text>
      <text x="68" y="13" font-family="'JetBrains Mono', monospace" font-size="6.8" fill="#646B78">IN</text>

      <!-- Contact patch highlight shifted inward by tire crown t -->
      <ellipse cx="${tireCenterShiftX.toFixed(1)}" cy="0.5" rx="${clamp(tirePxHalfW * 0.48, 3.5, 7.5).toFixed(1)}" ry="2.2" fill="${leanColor}" opacity="0.9" />
      <line x1="0" y1="0" x2="${tireCenterShiftX.toFixed(1)}" y2="0" stroke="#949BA8" stroke-width="1.2" />

      <!-- Motorcycle + Rider Group (pivots about tire crown center at x = tireCenterShiftX, y = -tireCrownPxR) -->
      <g transform="translate(${tireCenterShiftX.toFixed(1)}, ${(-tireCrownPxR).toFixed(1)}) rotate(${bikeRoadDeg.toFixed(2)})">
        <!-- Rear tire rounded cross-section scaled by rearTireWidthMm -->
        <ellipse cx="0" cy="0" rx="${tirePxHalfW.toFixed(1)}" ry="${(tireCrownPxR + 3.5).toFixed(1)}" fill="#181B22" stroke="#646B78" stroke-width="1.6" />
        <ellipse cx="0" cy="0" rx="${(tirePxHalfW * 0.62).toFixed(1)}" ry="${(tireCrownPxR * 0.72).toFixed(1)}" fill="none" stroke="#2A2F3A" stroke-width="1" />

        <!-- Swingarm / lower chassis / exhaust -->
        <path d="M -8 -2 L 8 -2 L 10 -22 L -10 -22 Z" fill="#1F242E" stroke="#475166" stroke-width="1.1" />
        <!-- Bank limit peg feeler marker -->
        <line x1="11" y1="-15" x2="18" y2="-13" stroke="#F59E0B" stroke-width="1.2" />
        <line x1="-11" y1="-15" x2="-18" y2="-13" stroke="#475166" stroke-width="1.1" />

        <!-- Fairing / fuel tank / tail silhouette -->
        <path d="M -11 -22 L -13 -38 C -12 -49 -6 -55 0 -55 C 6 -55 12 -49 13 -38 L 11 -22 Z" fill="#272D38" stroke="#949BA8" stroke-width="1.15" />
        <!-- Signal stripe -->
        <path d="M -9 -37 L 9 -37" stroke="${leanColor}" stroke-width="1.8" />
        <!-- Seat pad -->
        <rect x="-8" y="${(-seatPx + tireCrownPxR - 2).toFixed(1)}" width="16" height="4" rx="1.5" fill="#13151A" stroke="#475166" stroke-width="0.9" />
        <!-- Clip-ons / mirrors -->
        <line x1="-16" y1="${(-tankTopPx + tireCrownPxR + 8).toFixed(1)}" x2="16" y2="${(-tankTopPx + tireCrownPxR + 8).toFixed(1)}" stroke="#949BA8" stroke-width="1.8" stroke-linecap="round" />

        <!-- Bike-only CG small crosshair -->
        <circle cx="0" cy="${(-bikeCgPx + tireCrownPxR).toFixed(1)}" r="2" fill="none" stroke="#646B78" stroke-width="1" />

        <!-- Rider silhouette (height-scaled, posture-adjusted, hang-off shifted toward inside +X) -->
        <!-- Thigh / knee toward inside apex -->
        <path d="M ${(-6 + hangOffPx * 0.45).toFixed(1)} ${(hipY + tireCrownPxR + 2).toFixed(1)} L ${(hipX + 8).toFixed(1)} ${(hipY + tireCrownPxR + 12).toFixed(1)}" stroke="#949BA8" stroke-width="3.6" stroke-linecap="round" />
        <!-- Torso -->
        <line x1="${hipX.toFixed(1)}" y1="${(hipY + tireCrownPxR).toFixed(1)}" x2="${shoulderX.toFixed(1)}" y2="${(shoulderY + tireCrownPxR).toFixed(1)}" stroke="#CBD5E1" stroke-width="6.5" stroke-linecap="round" />
        <!-- Racing suit accent -->
        <line x1="${(hipX + 1.5).toFixed(1)}" y1="${(hipY + tireCrownPxR).toFixed(1)}" x2="${(shoulderX + 1.5).toFixed(1)}" y2="${(shoulderY + tireCrownPxR).toFixed(1)}" stroke="${leanColor}" stroke-width="1.4" stroke-linecap="round" />
        <!-- Arms to handlebars -->
        <line x1="${shoulderX.toFixed(1)}" y1="${(shoulderY + tireCrownPxR + 1).toFixed(1)}" x2="12" y2="${(-tankTopPx + tireCrownPxR + 9).toFixed(1)}" stroke="#949BA8" stroke-width="2.6" stroke-linecap="round" />
        <!-- Helmet -->
        <circle cx="${headX.toFixed(1)}" cy="${(headY + tireCrownPxR).toFixed(1)}" r="${headR.toFixed(1)}" fill="#F4F5F7" stroke="${leanColor}" stroke-width="1.4" />
        <path d="M ${(headX - headR * 0.4).toFixed(1)} ${(headY + tireCrownPxR).toFixed(1)} L ${(headX + headR * 0.75).toFixed(1)} ${(headY + tireCrownPxR + 0.6).toFixed(1)}" stroke="#0B0C0E" stroke-width="2.1" stroke-linecap="round" />
      </g>
    </g>

    <!-- Combined CG vector line from contact patch to combined CG -->
    <line x1="${contactX.toFixed(1)}" y1="${contactY.toFixed(1)}" x2="${cgScreenX.toFixed(1)}" y2="${cgScreenY.toFixed(1)}" stroke="#A3E635" stroke-width="1.35" stroke-dasharray="3 2" />
    <circle cx="${cgScreenX.toFixed(1)}" cy="${cgScreenY.toFixed(1)}" r="4" fill="#0B0C0E" stroke="#A3E635" stroke-width="1.6" />
    <circle cx="${cgScreenX.toFixed(1)}" cy="${cgScreenY.toFixed(1)}" r="1.4" fill="#A3E635" />

    <!-- Right-side compact telemetry readout column -->
    <g transform="translate(${W - 64}, 32)">
      <text x="54" y="8" text-anchor="end" font-family="'Space Grotesk', sans-serif" font-size="7.5" fill="#646B78">ROAD LEAN</text>
      <text x="54" y="24" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="14" font-weight="700" fill="${leanColor}">${fmt(bikeRoadDeg, 1)}°</text>

      <text x="54" y="39" text-anchor="end" font-family="'Space Grotesk', sans-serif" font-size="7.5" fill="#646B78">GROUND</text>
      <text x="54" y="51" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="10.5" font-weight="600" fill="#F4F5F7">${fmt(result.bikeGroundDeg, 1)}°</text>

      <text x="54" y="65" text-anchor="end" font-family="'Space Grotesk', sans-serif" font-size="7.5" fill="#646B78">TIRE PEN</text>
      <text x="54" y="77" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="10" font-weight="600" fill="#949BA8">+${fmt(result.tireLeanPenaltyDeg, 1)}°</text>

      <text x="54" y="91" text-anchor="end" font-family="'Space Grotesk', sans-serif" font-size="7.5" fill="#646B78">HANG-OFF</text>
      <text x="54" y="103" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="10" font-weight="600" fill="#A3E635">-${fmt(result.hangOffEffectiveDeg, 1)}°</text>
    </g>

    <!-- Bottom telemetry strip -->
    <rect x="0" y="166" width="${W}" height="30" fill="#13151A" />
    <line x1="0" y1="166" x2="${W}" y2="166" stroke="#2A2F3A" stroke-width="1" />
    <text x="10" y="179" font-family="'JetBrains Mono', monospace" font-size="8" font-weight="600" fill="${isOverBank ? '#EF4444' : isNearBank ? '#F59E0B' : '#A3E635'}">${marginText}</text>
    <text x="84" y="179" font-family="'JetBrains Mono', monospace" font-size="8" fill="#949BA8">TIRE ${Math.round(params.rearTireWidthMm)}mm</text>
    <text x="160" y="179" font-family="'JetBrains Mono', monospace" font-size="8" fill="#949BA8">CG ${fmt(result.combinedCgHeightM, 2)}m</text>
    <text x="10" y="191" font-family="'JetBrains Mono', monospace" font-size="7.5" fill="#646B78">${Math.round(params.heightCm)}cm / ${Math.round(result.totalMassKg)}kg / ${params.posture.toUpperCase()} / HO ${Math.round(params.hangOffCm)}cm</text>
  `;
}

/**
 * Renders the circular G-G friction plot telemetry instrument.
 */
export function renderGCircle(
  svgEl: SVGSVGElement,
  params: CornerPhysicsInput,
  result: CornerPhysicsResult
): void {
  const W = 200;
  const H = 196;
  const cx = 100;
  const cy = 92;
  const maxPlotR = 62;

  const limitG = Math.max(0.05, result.muEffective * Math.max(0.05, result.normalG));
  const latG = Number.isFinite(result.lateralG) ? result.lateralG : 0;
  const longG = Number.isFinite(result.longitudinalG) ? result.longitudinalG : 0;
  const combinedG = Math.hypot(latG, longG);

  // Dynamic outer plot scale in G so the mu_eff ring is clearly framed
  const maxScaleG = Math.max(1.0, Math.ceil(Math.max(limitG, combinedG) * 4) / 4);
  const pxPerG = maxPlotR / maxScaleG;

  const muRingR = clamp(limitG * pxPerG, 8, maxPlotR);
  const sf = clamp(params.safetyFactor, 0.4, 1.0);
  const safetyRingR = muRingR * sf;

  const dotX = clamp(cx + latG * pxPerG, cx - maxPlotR, cx + maxPlotR);
  const dotY = clamp(cy - longG * pxPerG, cy - maxPlotR, cy + maxPlotR);

  const gripPct = Number.isFinite(result.gripUsagePct) ? result.gripUsagePct : 0;
  const dotColor = gripPct > 92 ? '#EF4444' : gripPct > 75 ? '#F59E0B' : '#A3E635';

  // Grid ticks at 0.5G intervals
  const ring05 = 0.5 * pxPerG;
  const ring10 = 1.0 * pxPerG;

  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.innerHTML = `
    <rect x="0" y="0" width="${W}" height="${H}" fill="#0F1115" rx="6" />

    <!-- Header bar -->
    <text x="10" y="15" font-family="'Space Grotesk', sans-serif" font-size="9" font-weight="700" letter-spacing="0.08em" fill="#949BA8">G-CIRCLE</text>
    <text x="${W - 10}" y="15" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="9" font-weight="600" fill="${dotColor}">${fmt(gripPct, 0)}% GRIP</text>

    <!-- Plot backdrop -->
    <circle cx="${cx}" cy="${cy}" r="${maxPlotR}" fill="#13151A" stroke="#222630" stroke-width="1" />
    ${ring05 < maxPlotR - 4 ? `<circle cx="${cx}" cy="${cy}" r="${ring05.toFixed(1)}" fill="none" stroke="#1E222B" stroke-width="0.75" />` : ''}
    ${ring10 < maxPlotR - 2 ? `<circle cx="${cx}" cy="${cy}" r="${ring10.toFixed(1)}" fill="none" stroke="#2A2F3A" stroke-width="0.75" />` : ''}

    <!-- Crosshairs -->
    <line x1="${cx - maxPlotR - 4}" y1="${cy}" x2="${cx + maxPlotR + 4}" y2="${cy}" stroke="#2A2F3A" stroke-width="0.9" />
    <line x1="${cx}" y1="${cy - maxPlotR - 4}" x2="${cx}" y2="${cy + maxPlotR + 4}" stroke="#2A2F3A" stroke-width="0.9" />

    <!-- Outer mu_eff * N friction limit circle -->
    <circle cx="${cx}" cy="${cy}" r="${muRingR.toFixed(1)}" fill="rgba(239, 68, 68, 0.06)" stroke="#EF4444" stroke-width="1.5" />
    <!-- Safety margin ring -->
    <circle cx="${cx}" cy="${cy}" r="${safetyRingR.toFixed(1)}" fill="rgba(163, 230, 53, 0.05)" stroke="#A3E635" stroke-width="1.1" stroke-dasharray="3 2.5" />

    <!-- Axis micro-labels -->
    <text x="${cx}" y="${cy - maxPlotR - 6}" text-anchor="middle" font-family="'JetBrains Mono', monospace" font-size="6.8" fill="#646B78">+G UP</text>
    <text x="${cx}" y="${cy + maxPlotR + 10}" text-anchor="middle" font-family="'JetBrains Mono', monospace" font-size="6.8" fill="#646B78">-G DN/BRK</text>
    <text x="${cx - maxPlotR - 2}" y="${cy - 3}" text-anchor="end" font-family="'JetBrains Mono', monospace" font-size="6.5" fill="#646B78">-LAT</text>
    <text x="${cx + maxPlotR + 2}" y="${cy - 3}" text-anchor="start" font-family="'JetBrains Mono', monospace" font-size="6.5" fill="#646B78">+LAT</text>

    <!-- Limit badge -->
    <text x="${(cx + muRingR * 0.7).toFixed(1)}" y="${(cy - muRingR * 0.72).toFixed(1)}" font-family="'JetBrains Mono', monospace" font-size="6.8" fill="#EF4444">${fmt(limitG, 2)}G</text>

    <!-- Vector from origin to operating point -->
    <line x1="${cx}" y1="${cy}" x2="${dotX.toFixed(1)}" y2="${dotY.toFixed(1)}" stroke="${dotColor}" stroke-width="1.8" />
    <circle cx="${cx}" cy="${cy}" r="2" fill="#646B78" />
    <circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="7.5" fill="${dotColor}" opacity="0.22" />
    <circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="3.8" fill="${dotColor}" stroke="#0B0C0E" stroke-width="1.2" />

    <!-- Bottom telemetry strip -->
    <rect x="0" y="166" width="${W}" height="30" fill="#13151A" />
    <line x1="0" y1="166" x2="${W}" y2="166" stroke="#2A2F3A" stroke-width="1" />
    <text x="10" y="179" font-family="'JetBrains Mono', monospace" font-size="8" font-weight="600" fill="#F4F5F7">LAT ${fmt(latG, 2)}G</text>
    <text x="78" y="179" font-family="'JetBrains Mono', monospace" font-size="8" font-weight="600" fill="${longG < -0.02 ? '#EF4444' : longG > 0.02 ? '#A3E635' : '#949BA8'}">LNG ${longG >= 0 ? '+' : ''}${fmt(longG, 2)}G</text>
    <text x="150" y="179" font-family="'JetBrains Mono', monospace" font-size="8" fill="#949BA8">N ${fmt(result.normalG, 2)}G</text>
    <text x="10" y="191" font-family="'JetBrains Mono', monospace" font-size="7.5" fill="#646B78">u_eff ${fmt(result.muEffective, 2)} / LMT ${fmt(limitG, 2)}G / SF ${Math.round(sf * 100)}%</text>
  `;
}
