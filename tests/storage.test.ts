import { describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_PARAMS } from '../src/engine/presets';
import type { SavedSession } from '../src/engine/types';
import { decodeGsiElevation } from '../src/services/elevation';
import { parseCoordinateOrGoogleMapsUrl } from '../src/services/geocoder';
import { parseOsmAttributes } from '../src/services/overpass';
import { normalizeImportedBackup } from '../src/services/storage';

describe('storage migration & backup normalization', () => {
  it('migrates v1 backup with hangOff degrees, fills defaults, and migrates overrides', () => {
    const v1Backup = {
      version: 1,
      sessions: [
        {
          id: 'legacy-1',
          name: '岡崎旧ログ',
          savedAt: '2026-01-01T00:00:00.000Z',
          sourceType: 'overpass',
          wayCount: 1,
          cornerCount: 2,
          mapCenter: [34.9122, 137.2963],
          mapZoom: 15,
          globalParams: {
            mu: 0.85,
            bankLimitDeg: 40,
            hangOff: 4,
            cantDeg: 2.5,
          },
          algo: {
            resampleStepM: 8,
            smoothWindow: 5,
            maxCornerR: 150,
            roadFilters: ['secondary'],
          },
          rawWays: [
            {
              id: 101,
              name: '県道テスト',
              highway: 'secondary',
              coords: [
                [34.91, 137.29],
                [34.92, 137.30],
              ],
              nodes: [1, 2],
            },
          ],
          overridesMap: {
            1: {
              hangOff: 9,
              mu: 0.65,
              memo: '砂浮き注意',
            },
          },
        },
      ],
    };

    const sessions = normalizeImportedBackup(v1Backup);
    expect(sessions).toHaveLength(1);
    const s = sessions[0];

    expect(s.version).toBe(2);
    expect(s.id).toBe('legacy-1');
    expect(s.globalParams.mu).toBe(0.85);
    expect(s.globalParams.bankLimitDeg).toBe(40);
    expect(s.globalParams.cantDeg).toBe(2.5);
    // Legacy hangOff 4 deg * 5 = 20 cm
    expect(s.globalParams.hangOffCm).toBe(20);
    // Missing Rider / Vehicle / Road fields filled with defaults
    expect(s.globalParams.heightCm).toBe(DEFAULT_GLOBAL_PARAMS.heightCm);
    expect(s.globalParams.weightKg).toBe(DEFAULT_GLOBAL_PARAMS.weightKg);
    expect(s.globalParams.gearWeightKg).toBe(DEFAULT_GLOBAL_PARAMS.gearWeightKg);
    expect(s.globalParams.posture).toBe(DEFAULT_GLOBAL_PARAMS.posture);
    expect(s.globalParams.bikeWeightKg).toBe(DEFAULT_GLOBAL_PARAMS.bikeWeightKg);
    expect(s.globalParams.rearTireWidthMm).toBe(DEFAULT_GLOBAL_PARAMS.rearTireWidthMm);
    expect(s.globalParams.sightDistanceM).toBe(DEFAULT_GLOBAL_PARAMS.sightDistanceM);

    // Override hangOff 9 deg * 5 = 45 -> clamped to 35 cm
    expect(s.overridesMap[1]).toEqual({
      hangOffCm: 35,
      mu: 0.65,
      memo: '砂浮き注意',
    });

    // Legacy `nodes` migrated to `nodeIds`
    expect(s.rawWays[0].nodeIds).toEqual([1, 2]);
  });

  it('round-trips v2 backup export and import cleanly', () => {
    const v2Session: SavedSession = {
      version: 2,
      id: 'v2-roundtrip',
      name: '豊橋テスト',
      savedAt: '2026-12-30T12:00:00.000Z',
      sourceType: 'trace',
      wayCount: 1,
      cornerCount: 3,
      mapCenter: [34.7127, 137.4614],
      mapZoom: 16,
      globalParams: {
        ...DEFAULT_GLOBAL_PARAMS,
        heightCm: 178,
        weightKg: 72,
        posture: 'tuck',
        hangOffCm: 25,
        rearTireWidthMm: 190,
      },
      algo: {
        resampleStepM: 5,
        smoothWindow: 3,
        maxCornerR: 180,
        roadFilters: ['primary', 'secondary'],
      },
      rawWays: [
        {
          id: 'trace-1',
          name: '手動トレース',
          highway: 'secondary',
          coords: [
            [34.712, 137.460],
            [34.713, 137.462],
          ],
          osmAttrs: {
            lanes: 2,
            widthM: 6.5,
            estimatedLaneWidthM: 3.25,
            surface: 'asphalt',
          },
        },
      ],
      overridesMap: {
        2: {
          gradePct: -6.5,
          cantDeg: -2,
          memo: '下り逆バンク',
        },
      },
    };

    const backupPayload = { version: 2, sessions: [v2Session] };
    const importedFromEnvelope = normalizeImportedBackup(backupPayload);
    expect(importedFromEnvelope).toEqual([v2Session]);

    const importedFromArray = normalizeImportedBackup([v2Session]);
    expect(importedFromArray).toEqual([v2Session]);
  });

  it('returns empty array for malformed backup payloads', () => {
    expect(normalizeImportedBackup(null)).toEqual([]);
    expect(normalizeImportedBackup('invalid')).toEqual([]);
    expect(normalizeImportedBackup({ foo: 'bar' })).toEqual([]);
    expect(normalizeImportedBackup([{ id: 'no-ways' }])).toEqual([]);
  });
});

describe('parseCoordinateOrGoogleMapsUrl', () => {
  it('parses plain lat/lng formats', () => {
    expect(parseCoordinateOrGoogleMapsUrl('34.9122, 137.2963')).toEqual({
      lat: 34.9122,
      lng: 137.2963,
    });
    expect(parseCoordinateOrGoogleMapsUrl('34.9122 137.2963')).toEqual({
      lat: 34.9122,
      lng: 137.2963,
    });
    expect(parseCoordinateOrGoogleMapsUrl('-33.8688, 151.2093')).toEqual({
      lat: -33.8688,
      lng: 151.2093,
    });
  });

  it('parses Google Maps URL formats (@, q=, !3d!4d)', () => {
    expect(
      parseCoordinateOrGoogleMapsUrl('https://www.google.com/maps/@34.9122,137.2963,15z'),
    ).toEqual({ lat: 34.9122, lng: 137.2963 });

    expect(
      parseCoordinateOrGoogleMapsUrl('https://maps.google.com/?q=34.7127,137.4614&hl=ja'),
    ).toEqual({ lat: 34.7127, lng: 137.4614 });

    expect(
      parseCoordinateOrGoogleMapsUrl('https://maps.google.com/?q=34.7127%2C137.4614'),
    ).toEqual({ lat: 34.7127, lng: 137.4614 });

    // !3d!4d pin coordinate takes priority over @ viewport center
    expect(
      parseCoordinateOrGoogleMapsUrl(
        'https://www.google.com/maps/place/Test/@34.9000,137.2000,14z/data=!3m1!4b1!4m5!3m4!1s0x0:0x0!8m2!3d34.9122!4d137.2963',
      ),
    ).toEqual({ lat: 34.9122, lng: 137.2963 });
  });

  it('rejects out-of-range and non-coordinate strings', () => {
    expect(parseCoordinateOrGoogleMapsUrl('95.0, 137.0')).toBeNull();
    expect(parseCoordinateOrGoogleMapsUrl('34.0, 185.0')).toBeNull();
    expect(parseCoordinateOrGoogleMapsUrl('岡崎市 鹿勝川町')).toBeNull();
    expect(parseCoordinateOrGoogleMapsUrl('')).toBeNull();
  });
});

describe('parseOsmAttributes', () => {
  it('computes estimatedLaneWidthM from width and lanes', () => {
    const attrs = parseOsmAttributes({ width: '6.5 m', lanes: '2', maxspeed: '50' }, 'secondary');
    expect(attrs.widthM).toBe(6.5);
    expect(attrs.lanes).toBe(2);
    expect(attrs.maxspeedKmh).toBe(50);
    expect(attrs.estimatedLaneWidthM).toBeCloseTo(3.25, 5);
  });

  it('handles oneway width and clamps lane width to [1.8, 4.5]', () => {
    const oneway = parseOsmAttributes({ width: '3.4', oneway: 'yes' }, 'tertiary');
    expect(oneway.oneway).toBe(true);
    expect(oneway.estimatedLaneWidthM).toBeCloseTo(3.4, 5);

    const wide = parseOsmAttributes({ width: '10', oneway: 'yes' }, 'primary');
    expect(wide.estimatedLaneWidthM).toBe(4.5);

    const narrow = parseOsmAttributes({ width: '2.4' }, 'unclassified');
    expect(narrow.estimatedLaneWidthM).toBe(1.8);
  });

  it('computes mu hints accurately by surface', () => {
    expect(parseOsmAttributes({ surface: 'gravel' }, 'unclassified').estimatedMuHint).toBe(0.5);
    expect(parseOsmAttributes({ surface: 'unpaved' }, 'unclassified').estimatedMuHint).toBe(0.5);
    expect(parseOsmAttributes({ surface: 'dirt' }, 'unclassified').estimatedMuHint).toBe(0.5);
    expect(parseOsmAttributes({ surface: 'cobblestone' }, 'tertiary').estimatedMuHint).toBe(0.62);
    expect(parseOsmAttributes({ surface: 'sett' }, 'tertiary').estimatedMuHint).toBe(0.62);
    expect(parseOsmAttributes({ surface: 'concrete' }, 'secondary').estimatedMuHint).toBe(0.78);
    expect(parseOsmAttributes({ surface: 'asphalt' }, 'primary').estimatedMuHint).toBeUndefined();
    expect(parseOsmAttributes({ surface: 'paved' }, 'primary').estimatedMuHint).toBeUndefined();
  });

  it('uses highway class fallbacks when width is absent', () => {
    expect(parseOsmAttributes(undefined, 'trunk').estimatedLaneWidthM).toBe(3.25);
    expect(parseOsmAttributes(undefined, 'primary').estimatedLaneWidthM).toBe(3.25);
    expect(parseOsmAttributes(undefined, 'secondary').estimatedLaneWidthM).toBe(3.0);
    expect(parseOsmAttributes(undefined, 'tertiary').estimatedLaneWidthM).toBe(2.75);
    expect(parseOsmAttributes(undefined, 'unclassified').estimatedLaneWidthM).toBe(2.2);
    expect(parseOsmAttributes(undefined, 'residential').estimatedLaneWidthM).toBe(2.75);
  });
});

describe('decodeGsiElevation', () => {
  it('decodes positive, zero, negative, and nodata values', () => {
    expect(decodeGsiElevation(0, 0, 0)).toBe(0);
    expect(decodeGsiElevation(0, 0, 100)).toBeCloseTo(1.0, 5);
    expect(decodeGsiElevation(0, 100, 0)).toBeCloseTo(256.0, 5);
    expect(decodeGsiElevation(1, 0, 0)).toBeCloseTo(655.36, 5);
    // -1.00 m => 2^24 - 100 = 16777116 = (255, 255, 156)
    expect(decodeGsiElevation(255, 255, 156)).toBeCloseTo(-1.0, 5);
    // 2^23 => (128, 0, 0) => nodata null
    expect(decodeGsiElevation(128, 0, 0)).toBeNull();
  });
});
