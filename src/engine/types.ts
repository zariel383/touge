export type RiderPosture = 'upright' | 'sport' | 'tuck';

export interface RiderParams {
  heightCm: number;
  weightKg: number;
  gearWeightKg: number;
  posture: RiderPosture;
  hangOffCm: number;
}

export interface VehicleParams {
  presetId: string;
  label: string;
  bikeWeightKg: number;
  bikeCgHeightM: number;
  seatHeightM: number;
  wheelbaseM: number;
  frontWeightRatio: number;
  rearTireWidthMm: number;
  bankLimitDeg: number;
  mu: number;
}

export interface RoadAndSafetyParams {
  cantDeg: number;
  gradePct: number;
  laneWidthM: number;
  useOutInOutLine: boolean;
  sightDistanceM: number;
  reactionTimeSec: number;
  approachSpeedKmh: number;
  safetyFactor: number;
  applySightCap: boolean;
}

export interface CornerPhysicsInput extends RiderParams, VehicleParams, RoadAndSafetyParams {
  memo?: string;
}

export type BottleneckType = 'friction' | 'bank' | 'sight';
export type PhysBottleneckType = 'friction' | 'bank';

export interface CornerPhysicsResult {
  totalMassKg: number;
  riderTotalMassKg: number;
  riderCgHeightM: number;
  combinedCgHeightM: number;
  riderMassRatio: number;
  cgLateralOffsetM: number;
  hangOffEffectiveDeg: number;
  tireCrownRadiusM: number;
  effectiveRadiusM: number;
  centerlineRadiusM: number;
  muEffective: number;
  vMuKmh: number;
  vBankKmh: number;
  vSightKmh: number;
  vLimKmh: number;
  vRefPhysKmh: number;
  vRefKmh: number;
  bottleneck: BottleneckType;
  physBottleneck: PhysBottleneckType;
  cgAngleDeg: number;
  bikeGroundDeg: number;
  bikeRoadDeg: number;
  tireLeanPenaltyDeg: number;
  bankMarginDeg: number;
  lateralG: number;
  longitudinalG: number;
  normalG: number;
  gripUsagePct: number;
  maxBrakeDecelMs2: number;
  stoppieLimitMs2: number;
  brakingStartDistM: number;
  gradeDeg: number;
}

export interface CornerTactics {
  title: string;
  tag: string;
  severity: 'info' | 'warn' | 'danger' | 'good';
  summary: string;
  points: string[];
}

export interface OsmRoadAttributes {
  lanes?: number;
  widthM?: number;
  surface?: string;
  maxspeedKmh?: number;
  oneway?: boolean;
  estimatedLaneWidthM?: number;
  estimatedMuHint?: number;
}

export interface RawWay {
  id: string | number;
  name: string;
  highway: string;
  coords: [number, number][];
  nodeIds?: number[];
  tags?: Record<string, string>;
  osmAttrs?: OsmRoadAttributes;
}

export interface AlgoParams {
  resampleStepM: number;
  smoothWindow: number;
  maxCornerR: number;
  roadFilters: string[];
}

export type CornerProfile = 'constant' | 'decreasing' | 'opening';

export interface DetectedCorner {
  id: number;
  wayName: string;
  highway: string;
  rMin: number;
  rAvg: number;
  rRep: number;
  totalAngleDeg: number;
  direction: '左' | '右';
  profileForward: CornerProfile;
  profileReverse: CornerProfile;
  lengthM: number;
  arcSpanM: number;
  apexLat: number;
  apexLng: number;
  entryLat: number;
  entryLng: number;
  exitLat: number;
  exitLng: number;
  elevationM: number | null;
  autoGradePct: number | null;
  demSource: string | null;
  osmAttrs?: OsmRoadAttributes;
  override: Partial<CornerPhysicsInput> | null;
}

export interface SavedSession {
  version: 2;
  id: string;
  name: string;
  savedAt: string;
  sourceType: 'overpass' | 'trace' | 'sample';
  wayCount: number;
  cornerCount: number;
  mapCenter: [number, number];
  mapZoom: number;
  globalParams: CornerPhysicsInput;
  algo: AlgoParams;
  rawWays: RawWay[];
  overridesMap: Record<number, Partial<CornerPhysicsInput>>;
}

export interface HeatmapSegment {
  start: [number, number];
  end: [number, number];
  r: number;
  color: string;
}

export interface AnalysisResult {
  corners: DetectedCorner[];
  segments: HeatmapSegment[];
}

export interface LocationPreset {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lng: number;
  zoom: number;
  originalUrl: string;
  color: string;
}
