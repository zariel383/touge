import {
  DEFAULT_ALGO_PARAMS,
  DEFAULT_GLOBAL_PARAMS,
  LOCATION_PRESETS,
} from '../engine/presets';
import type {
  AlgoParams,
  CornerPhysicsInput,
  OsmRoadAttributes,
  RawWay,
  RiderPosture,
  SavedSession,
} from '../engine/types';

export const STORAGE_KEYS = {
  PINNED_PHYSICS_V2: 'cornerlab_v2_pinned_physics',
  PINNED_ALGO_V2: 'cornerlab_v2_pinned_algo',
  SAVED_SESSIONS_V2: 'cornerlab_v2_saved_sessions',
  LEGACY_PHYSICS_V1: 'cornerlab_pinned_physics_v1',
  LEGACY_ALGO_V1: 'cornerlab_pinned_algo_v1',
  LEGACY_SESSIONS_V1: 'cornerlab_saved_sessions_v1',
} as const;

export interface PinnedPhysicsData {
  params: CornerPhysicsInput;
  locked: boolean;
}

export interface PinnedAlgoData {
  algo: AlgoParams;
  locked: boolean;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asFiniteNumber(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function asPosture(val: unknown): RiderPosture | undefined {
  if (val === 'upright' || val === 'sport' || val === 'tuck') return val;
  return undefined;
}

function toTimestamp(iso: string | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function migratePartialPhysics(raw: unknown): Partial<CornerPhysicsInput> {
  if (!isRecord(raw)) return {};
  const out: Partial<CornerPhysicsInput> = {};

  // Rider fields
  const heightCm = asFiniteNumber(raw.heightCm);
  if (heightCm !== undefined) out.heightCm = heightCm;

  const weightKg = asFiniteNumber(raw.weightKg);
  if (weightKg !== undefined) out.weightKg = weightKg;

  const gearWeightKg = asFiniteNumber(raw.gearWeightKg);
  if (gearWeightKg !== undefined) out.gearWeightKg = gearWeightKg;

  const posture = asPosture(raw.posture);
  if (posture !== undefined) out.posture = posture;

  const hangOffCm = asFiniteNumber(raw.hangOffCm);
  const legacyHangOffDeg = asFiniteNumber(raw.hangOff);
  if (hangOffCm !== undefined) {
    out.hangOffCm = clamp(hangOffCm, 0, 35);
  } else if (legacyHangOffDeg !== undefined) {
    out.hangOffCm = clamp(Math.round(legacyHangOffDeg * 5), 0, 35);
  }

  // Vehicle fields
  if (typeof raw.presetId === 'string' && raw.presetId.trim()) out.presetId = raw.presetId;
  if (typeof raw.label === 'string' && raw.label.trim()) out.label = raw.label;

  const bikeWeightKg = asFiniteNumber(raw.bikeWeightKg);
  if (bikeWeightKg !== undefined) out.bikeWeightKg = bikeWeightKg;

  const bikeCgHeightM = asFiniteNumber(raw.bikeCgHeightM);
  if (bikeCgHeightM !== undefined) out.bikeCgHeightM = bikeCgHeightM;

  const seatHeightM = asFiniteNumber(raw.seatHeightM);
  if (seatHeightM !== undefined) out.seatHeightM = seatHeightM;

  const wheelbaseM = asFiniteNumber(raw.wheelbaseM);
  if (wheelbaseM !== undefined) out.wheelbaseM = wheelbaseM;

  const frontWeightRatio = asFiniteNumber(raw.frontWeightRatio);
  if (frontWeightRatio !== undefined) out.frontWeightRatio = frontWeightRatio;

  const rearTireWidthMm = asFiniteNumber(raw.rearTireWidthMm);
  if (rearTireWidthMm !== undefined) out.rearTireWidthMm = rearTireWidthMm;

  const bankLimitDeg = asFiniteNumber(raw.bankLimitDeg);
  const legacyBankLimit = asFiniteNumber(raw.bankLimit);
  if (bankLimitDeg !== undefined) {
    out.bankLimitDeg = bankLimitDeg;
  } else if (legacyBankLimit !== undefined) {
    out.bankLimitDeg = legacyBankLimit;
  }

  const mu = asFiniteNumber(raw.mu);
  if (mu !== undefined) out.mu = mu;

  // Road and safety fields
  const cantDeg = asFiniteNumber(raw.cantDeg);
  if (cantDeg !== undefined) out.cantDeg = cantDeg;

  const gradePct = asFiniteNumber(raw.gradePct);
  if (gradePct !== undefined) out.gradePct = gradePct;

  const laneWidthM = asFiniteNumber(raw.laneWidthM);
  if (laneWidthM !== undefined) out.laneWidthM = laneWidthM;

  if (typeof raw.useOutInOutLine === 'boolean') out.useOutInOutLine = raw.useOutInOutLine;

  const sightDistanceM = asFiniteNumber(raw.sightDistanceM);
  if (sightDistanceM !== undefined) out.sightDistanceM = sightDistanceM;

  const reactionTimeSec = asFiniteNumber(raw.reactionTimeSec);
  if (reactionTimeSec !== undefined) out.reactionTimeSec = reactionTimeSec;

  const approachSpeedKmh = asFiniteNumber(raw.approachSpeedKmh);
  if (approachSpeedKmh !== undefined) out.approachSpeedKmh = approachSpeedKmh;

  const safetyFactor = asFiniteNumber(raw.safetyFactor);
  const legacySafety = asFiniteNumber(raw.safety);
  if (safetyFactor !== undefined) {
    out.safetyFactor = safetyFactor;
  } else if (legacySafety !== undefined) {
    out.safetyFactor = legacySafety;
  }

  if (typeof raw.applySightCap === 'boolean') out.applySightCap = raw.applySightCap;

  if (typeof raw.memo === 'string') out.memo = raw.memo;

  return out;
}

function migrateFullPhysics(raw: unknown): CornerPhysicsInput {
  return {
    ...DEFAULT_GLOBAL_PARAMS,
    ...migratePartialPhysics(raw),
  };
}

function migrateAlgo(raw: unknown): AlgoParams {
  const base: AlgoParams = {
    resampleStepM: DEFAULT_ALGO_PARAMS.resampleStepM,
    smoothWindow: DEFAULT_ALGO_PARAMS.smoothWindow,
    maxCornerR: DEFAULT_ALGO_PARAMS.maxCornerR,
    roadFilters: [...DEFAULT_ALGO_PARAMS.roadFilters],
  };
  if (!isRecord(raw)) return base;

  const resampleStepM = asFiniteNumber(raw.resampleStepM);
  if (resampleStepM !== undefined && resampleStepM > 0) base.resampleStepM = resampleStepM;

  const smoothWindow = asFiniteNumber(raw.smoothWindow);
  if (smoothWindow !== undefined && smoothWindow >= 1) base.smoothWindow = Math.round(smoothWindow);

  const maxCornerR = asFiniteNumber(raw.maxCornerR);
  if (maxCornerR !== undefined && maxCornerR > 0) base.maxCornerR = maxCornerR;

  if (Array.isArray(raw.roadFilters)) {
    const filters = raw.roadFilters.filter((f): f is string => typeof f === 'string' && f.trim().length > 0);
    if (filters.length > 0) {
      base.roadFilters = filters;
    }
  }

  return base;
}

function migrateRawWay(raw: unknown): RawWay | null {
  if (!isRecord(raw) || !Array.isArray(raw.coords)) return null;
  const coords: [number, number][] = [];
  for (const pt of raw.coords) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lat = asFiniteNumber(pt[0]);
      const lng = asFiniteNumber(pt[1]);
      if (lat !== undefined && lng !== undefined) {
        coords.push([lat, lng]);
      }
    }
  }
  if (coords.length < 2) return null;

  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? raw.id : `way-${coords.length}`;
  const highway = typeof raw.highway === 'string' ? raw.highway : 'unclassified';
  const name = typeof raw.name === 'string' ? raw.name : highway;

  const way: RawWay = { id, name, highway, coords };

  const nodeIdsSource = Array.isArray(raw.nodeIds)
    ? raw.nodeIds
    : Array.isArray(raw.nodes)
      ? raw.nodes
      : null;
  if (nodeIdsSource) {
    const nodeIds = nodeIdsSource.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    if (nodeIds.length > 0) way.nodeIds = nodeIds;
  }

  if (isRecord(raw.tags)) {
    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.tags)) {
      if (typeof v === 'string') tags[k] = v;
    }
    way.tags = tags;
  }

  if (isRecord(raw.osmAttrs)) {
    const a = raw.osmAttrs;
    const osmAttrs: OsmRoadAttributes = {};
    const lanes = asFiniteNumber(a.lanes);
    if (lanes !== undefined) osmAttrs.lanes = lanes;
    const widthM = asFiniteNumber(a.widthM);
    if (widthM !== undefined) osmAttrs.widthM = widthM;
    if (typeof a.surface === 'string') osmAttrs.surface = a.surface;
    const maxspeedKmh = asFiniteNumber(a.maxspeedKmh);
    if (maxspeedKmh !== undefined) osmAttrs.maxspeedKmh = maxspeedKmh;
    if (typeof a.oneway === 'boolean') osmAttrs.oneway = a.oneway;
    const estimatedLaneWidthM = asFiniteNumber(a.estimatedLaneWidthM);
    if (estimatedLaneWidthM !== undefined) osmAttrs.estimatedLaneWidthM = estimatedLaneWidthM;
    const estimatedMuHint = asFiniteNumber(a.estimatedMuHint);
    if (estimatedMuHint !== undefined) osmAttrs.estimatedMuHint = estimatedMuHint;
    way.osmAttrs = osmAttrs;
  }

  return way;
}

function migrateOverridesMap(raw: unknown): Record<number, Partial<CornerPhysicsInput>> {
  const out: Record<number, Partial<CornerPhysicsInput>> = {};
  if (!isRecord(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    const numKey = Number.parseInt(key, 10);
    if (!Number.isFinite(numKey)) continue;
    const partial = migratePartialPhysics(value);
    if (Object.keys(partial).length > 0) {
      out[numKey] = partial;
    }
  }
  return out;
}

function migrateSession(raw: unknown, fallbackIndex: number): SavedSession | null {
  if (!isRecord(raw) || !Array.isArray(raw.rawWays)) return null;

  const rawWays: RawWay[] = [];
  for (const w of raw.rawWays) {
    const migrated = migrateRawWay(w);
    if (migrated) rawWays.push(migrated);
  }
  if (rawWays.length === 0) return null;

  const sourceType =
    raw.sourceType === 'overpass' || raw.sourceType === 'trace' || raw.sourceType === 'sample'
      ? raw.sourceType
      : 'overpass';

  let mapCenter: [number, number] = [LOCATION_PRESETS.okazaki.lat, LOCATION_PRESETS.okazaki.lng];
  if (Array.isArray(raw.mapCenter) && raw.mapCenter.length >= 2) {
    const lat = asFiniteNumber(raw.mapCenter[0]);
    const lng = asFiniteNumber(raw.mapCenter[1]);
    if (lat !== undefined && lng !== undefined) {
      mapCenter = [lat, lng];
    }
  }

  const mapZoom = asFiniteNumber(raw.mapZoom) ?? 15;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id : `session-${Date.now()}-${fallbackIndex}`;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : `保存セッション ${fallbackIndex + 1}`;
  const savedAt = typeof raw.savedAt === 'string' && raw.savedAt.trim() ? raw.savedAt : new Date().toISOString();
  const wayCount = asFiniteNumber(raw.wayCount) ?? rawWays.length;
  const cornerCount = asFiniteNumber(raw.cornerCount) ?? 0;

  return {
    version: 2,
    id,
    name,
    savedAt,
    sourceType,
    wayCount,
    cornerCount,
    mapCenter,
    mapZoom,
    globalParams: migrateFullPhysics(raw.globalParams),
    algo: migrateAlgo(raw.algo),
    rawWays,
    overridesMap: migrateOverridesMap(raw.overridesMap),
  };
}

export function normalizeImportedBackup(raw: unknown): SavedSession[] {
  let candidates: unknown[] = [];

  if (Array.isArray(raw)) {
    candidates = raw;
  } else if (isRecord(raw) && Array.isArray(raw.sessions)) {
    candidates = raw.sessions;
  } else {
    return [];
  }

  const sessions: SavedSession[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const migrated = migrateSession(candidates[i], i);
    if (migrated) sessions.push(migrated);
  }
  return sessions;
}

function parsePinnedPhysics(rawText: string | null): PinnedPhysicsData | null {
  if (!rawText) return null;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) return null;
    if ('params' in parsed && isRecord(parsed.params)) {
      return {
        params: migrateFullPhysics(parsed.params),
        locked: Boolean(parsed.locked),
      };
    }
    return {
      params: migrateFullPhysics(parsed),
      locked: Boolean(parsed.locked),
    };
  } catch {
    return null;
  }
}

export function loadPinnedPhysics(): PinnedPhysicsData | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const v2 = parsePinnedPhysics(storage.getItem(STORAGE_KEYS.PINNED_PHYSICS_V2));
    if (v2) return v2;
    const v1 = parsePinnedPhysics(storage.getItem(STORAGE_KEYS.LEGACY_PHYSICS_V1));
    if (v1) return v1;
    return null;
  } catch {
    return null;
  }
}

export function savePinnedPhysics(params: CornerPhysicsInput, locked: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const payload: PinnedPhysicsData = { params, locked };
    storage.setItem(STORAGE_KEYS.PINNED_PHYSICS_V2, JSON.stringify(payload));
  } catch {
    // Ignore quota/storage errors on pin save
  }
}

export function clearPinnedPhysics(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.PINNED_PHYSICS_V2);
    storage.removeItem(STORAGE_KEYS.LEGACY_PHYSICS_V1);
  } catch {
    // Ignore storage errors
  }
}

function parsePinnedAlgo(rawText: string | null): PinnedAlgoData | null {
  if (!rawText) return null;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) return null;
    if ('algo' in parsed && isRecord(parsed.algo)) {
      return {
        algo: migrateAlgo(parsed.algo),
        locked: Boolean(parsed.locked),
      };
    }
    return {
      algo: migrateAlgo(parsed),
      locked: Boolean(parsed.locked),
    };
  } catch {
    return null;
  }
}

export function loadPinnedAlgo(): PinnedAlgoData | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const v2 = parsePinnedAlgo(storage.getItem(STORAGE_KEYS.PINNED_ALGO_V2));
    if (v2) return v2;
    const v1 = parsePinnedAlgo(storage.getItem(STORAGE_KEYS.LEGACY_ALGO_V1));
    if (v1) return v1;
    return null;
  } catch {
    return null;
  }
}

export function savePinnedAlgo(algo: AlgoParams, locked: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const payload: PinnedAlgoData = { algo, locked };
    storage.setItem(STORAGE_KEYS.PINNED_ALGO_V2, JSON.stringify(payload));
  } catch {
    // Ignore quota/storage errors on pin save
  }
}

export function clearPinnedAlgo(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.PINNED_ALGO_V2);
    storage.removeItem(STORAGE_KEYS.LEGACY_ALGO_V1);
  } catch {
    // Ignore storage errors
  }
}

export interface LoadedSessionsReport {
  sessions: SavedSession[];
  migratedFromV1Count: number;
}

function parseStoredSessions(rawText: string | null): SavedSession[] {
  if (!rawText) return [];
  try {
    const parsed: unknown = JSON.parse(rawText);
    return normalizeImportedBackup(parsed);
  } catch {
    return [];
  }
}

export function loadSavedSessionsWithReport(): LoadedSessionsReport {
  const storage = getStorage();
  if (!storage) return { sessions: [], migratedFromV1Count: 0 };

  let v2Sessions: SavedSession[] = [];
  let v1Sessions: SavedSession[] = [];
  try {
    v2Sessions = parseStoredSessions(storage.getItem(STORAGE_KEYS.SAVED_SESSIONS_V2));
  } catch {
    v2Sessions = [];
  }
  try {
    v1Sessions = parseStoredSessions(storage.getItem(STORAGE_KEYS.LEGACY_SESSIONS_V1));
  } catch {
    v1Sessions = [];
  }

  const byId = new Map<string, SavedSession>();
  for (const session of v2Sessions) {
    if (!byId.has(session.id)) {
      byId.set(session.id, session);
    }
  }

  let migratedFromV1Count = 0;
  for (const session of v1Sessions) {
    if (!byId.has(session.id)) {
      byId.set(session.id, session);
      migratedFromV1Count++;
    }
  }

  const sessions = [...byId.values()].sort(
    (a, b) => toTimestamp(b.savedAt) - toTimestamp(a.savedAt)
  );

  if (migratedFromV1Count > 0) {
    try {
      storage.setItem(STORAGE_KEYS.SAVED_SESSIONS_V2, JSON.stringify(sessions));
    } catch {
      // Ignore quota/storage errors during auto-migration persist
    }
  }

  return { sessions, migratedFromV1Count };
}

export function loadSavedSessions(): SavedSession[] {
  return loadSavedSessionsWithReport().sessions;
}

export function persistSavedSessions(sessions: SavedSession[]): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEYS.SAVED_SESSIONS_V2, JSON.stringify(sessions));
    return true;
  } catch {
    return false;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea fallback
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
