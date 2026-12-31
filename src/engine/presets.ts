import type {
  AlgoParams,
  CornerPhysicsInput,
  LocationPreset,
  RawWay,
  RiderParams,
  RoadAndSafetyParams,
  VehicleParams,
} from './types';

export const DEFAULT_RIDER_PARAMS: RiderParams = {
  heightCm: 170,
  weightKg: 65,
  gearWeightKg: 8,
  posture: 'sport',
  hangOffCm: 15,
};

export const VEHICLE_PRESETS: Record<string, VehicleParams> = {
  mc16: {
    presetId: 'mc16',
    label: 'NSR250R (MC16) 80s バイアス',
    bikeWeightKg: 145,
    bikeCgHeightM: 0.51,
    seatHeightM: 0.77,
    wheelbaseM: 1.355,
    frontWeightRatio: 0.50,
    rearTireWidthMm: 140,
    bankLimitDeg: 38,
    mu: 0.78,
  },
  mc21: {
    presetId: 'mc21',
    label: 'NSR250R (MC21) 90s 初期ラジアル',
    bikeWeightKg: 152,
    bikeCgHeightM: 0.51,
    seatHeightM: 0.77,
    wheelbaseM: 1.340,
    frontWeightRatio: 0.51,
    rearTireWidthMm: 150,
    bankLimitDeg: 43,
    mu: 0.90,
  },
  modern_ss: {
    presetId: 'modern_ss',
    label: '現代600-1000cc スーパースポーツ',
    bikeWeightKg: 195,
    bikeCgHeightM: 0.55,
    seatHeightM: 0.825,
    wheelbaseM: 1.405,
    frontWeightRatio: 0.52,
    rearTireWidthMm: 190,
    bankLimitDeg: 48,
    mu: 1.02,
  },
  naked_400: {
    presetId: 'naked_400',
    label: '400cc ネイキッド / ツーリング',
    bikeWeightKg: 185,
    bikeCgHeightM: 0.54,
    seatHeightM: 0.79,
    wheelbaseM: 1.410,
    frontWeightRatio: 0.49,
    rearTireWidthMm: 160,
    bankLimitDeg: 40,
    mu: 0.88,
  },
  cub_aa01: {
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
  },
  wet_touge: {
    presetId: 'wet_touge',
    label: 'ウェット・荒れ峠道',
    bikeWeightKg: 165,
    bikeCgHeightM: 0.52,
    seatHeightM: 0.79,
    wheelbaseM: 1.380,
    frontWeightRatio: 0.50,
    rearTireWidthMm: 150,
    bankLimitDeg: 28,
    mu: 0.55,
  },
};

export const VEHICLE_PRESET_ORDER = ['mc16', 'mc21', 'modern_ss', 'naked_400', 'cub_aa01', 'wet_touge'] as const;

export interface SurfaceMuPreset {
  id: string;
  label: string;
  mu: number;
}

export const SURFACE_MU_PRESETS: readonly SurfaceMuPreset[] = [
  { id: 'dry_good', label: '乾燥良路', mu: 0.95 },
  { id: 'dry_std', label: '乾燥標準', mu: 0.88 },
  { id: 'touge_bias', label: '峠・バイアス', mu: 0.78 },
  { id: 'rough_sand', label: '荒れ・砂', mu: 0.65 },
  { id: 'wet', label: 'ウェット', mu: 0.55 },
];

export const DEFAULT_ROAD_SAFETY_PARAMS: RoadAndSafetyParams = {
  cantDeg: 0,
  gradePct: 0,
  laneWidthM: 3.0,
  useOutInOutLine: true,
  sightDistanceM: 45,
  reactionTimeSec: 0.75,
  approachSpeedKmh: 60,
  safetyFactor: 0.75,
  applySightCap: true,
};

export const DEFAULT_GLOBAL_PARAMS: CornerPhysicsInput = {
  ...DEFAULT_RIDER_PARAMS,
  ...VEHICLE_PRESETS.mc16,
  ...DEFAULT_ROAD_SAFETY_PARAMS,
};

export const DEFAULT_ALGO_PARAMS: AlgoParams = {
  resampleStepM: 10,
  smoothWindow: 3,
  maxCornerR: 180,
  roadFilters: [
    'trunk|trunk_link|primary|primary_link',
    'secondary|secondary_link|tertiary|tertiary_link',
    'unclassified',
  ],
};

export const LOCATION_PRESETS: Record<string, LocationPreset> = {
  toyohashi: {
    id: 'toyohashi',
    name: '愛知県豊橋市三弥町新大口 周辺',
    shortName: '豊橋',
    lat: 34.7127,
    lng: 137.4614,
    zoom: 16,
    originalUrl: 'https://maps.app.goo.gl/dicPXm6xXCUbhTci8',
    color: '#FF5A1F',
  },
  okazaki: {
    id: 'okazaki',
    name: '愛知県岡崎市鹿勝川町 周辺',
    shortName: '岡崎',
    lat: 34.9122,
    lng: 137.2963,
    zoom: 15,
    originalUrl: 'https://maps.app.goo.gl/SCnXLDwLdUUb8hSf6',
    color: '#A3E635',
  },
};

export const SAMPLE_WINDING_WAY: RawWay = {
  id: 'sample-nukata-01',
  name: 'テスト用峠道（岡崎・額田ワインディング模擬）',
  highway: 'secondary',
  coords: [
    [34.91620, 137.29100],
    [34.91560, 137.29160],
    [34.91510, 137.29230],
    [34.91480, 137.29290],
    [34.91445, 137.29320],
    [34.91395, 137.29300],
    [34.91350, 137.29245],
    [34.91305, 137.29230],
    [34.91265, 137.29275],
    [34.91240, 137.29355],
    [34.91225, 137.29450],
    [34.91195, 137.29530],
    [34.91145, 137.29575],
    [34.91085, 137.29580],
    [34.91035, 137.29535],
    [34.91005, 137.29470],
    [34.90965, 137.29435],
    [34.90915, 137.29460],
    [34.90875, 137.29540],
    [34.90855, 137.29640],
  ],
  osmAttrs: {
    lanes: 2,
    estimatedLaneWidthM: 3.0,
    surface: 'asphalt',
  },
};
