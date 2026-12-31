import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALGO_PARAMS, DEFAULT_GLOBAL_PARAMS, SAMPLE_WINDING_WAY } from '../src/engine/presets';
import type { SavedSession } from '../src/engine/types';
import {
  DRIVE_STORAGE_KEYS,
  buildDriveMultipartBody,
  downloadDriveSyncFile,
  findDriveSyncFileId,
  isValidGoogleClientId,
  loadDriveConfig,
  mergeSyncPayloads,
  parseSyncPayload,
  recordTombstone,
  saveDrivePendingSync,
  uploadDriveSyncFile,
  type DriveSyncPayload,
} from '../src/services/driveSync';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeSession(id: string, name: string, savedAt: string): SavedSession {
  return {
    version: 2,
    id,
    name,
    savedAt,
    sourceType: 'sample',
    wayCount: 1,
    cornerCount: 5,
    mapCenter: [34.9122, 137.2963],
    mapZoom: 15,
    globalParams: { ...DEFAULT_GLOBAL_PARAMS },
    algo: { ...DEFAULT_ALGO_PARAMS, roadFilters: [...DEFAULT_ALGO_PARAMS.roadFilters] },
    rawWays: [SAMPLE_WINDING_WAY],
    overridesMap: {},
  };
}

function makePayload(overrides: Partial<DriveSyncPayload> = {}): DriveSyncPayload {
  return {
    version: 2,
    updatedAt: '2026-12-30T10:00:00.000Z',
    deviceLabel: 'Windows',
    sessions: [],
    deletedSessions: [],
    pinnedPhysics: null,
    pinnedAlgo: null,
    ...overrides,
  };
}

describe('driveSync', () => {
  it('validates Google OAuth Web Client ID format', () => {
    expect(isValidGoogleClientId('1234567890-abcdefg123.apps.googleusercontent.com')).toBe(true);
    expect(isValidGoogleClientId('invalid-client-id')).toBe(false);
    expect(isValidGoogleClientId('')).toBe(false);
  });

  it('merges local and remote sessions with newer-wins and preserves unique entries', () => {
    const local = makePayload({
      updatedAt: '2026-12-30T10:00:00.000Z',
      sessions: [
        makeSession('shared', 'Old Local', '2026-12-30T08:00:00.000Z'),
        makeSession('local-only', 'Local Route', '2026-12-30T09:00:00.000Z'),
      ],
    });
    const remote = makePayload({
      updatedAt: '2026-12-30T11:00:00.000Z',
      deviceLabel: 'iPhone',
      sessions: [
        makeSession('shared', 'New Remote', '2026-12-30T10:30:00.000Z'),
        makeSession('remote-only', 'Remote Route', '2026-12-30T09:30:00.000Z'),
      ],
    });

    const { merged, addedFromRemote, updatedFromRemote, removedByTombstone } = mergeSyncPayloads(
      local,
      remote,
      '2026-12-30T12:00:00.000Z'
    );

    expect(merged.sessions).toHaveLength(3);
    expect(merged.sessions.find((s) => s.id === 'shared')?.name).toBe('New Remote');
    expect(merged.sessions.find((s) => s.id === 'local-only')?.name).toBe('Local Route');
    expect(merged.sessions.find((s) => s.id === 'remote-only')?.name).toBe('Remote Route');
    expect(addedFromRemote).toBe(1);
    expect(updatedFromRemote).toBe(1);
    expect(removedByTombstone).toBe(0);
  });

  it('respects tombstones so deleted sessions do not resurrect', () => {
    const local = makePayload({
      sessions: [makeSession('s1', 'Keep Me', '2026-12-30T08:00:00.000Z')],
    });
    const remote = makePayload({
      deletedSessions: recordTombstone([], 's1', '2026-12-30T09:00:00.000Z'),
    });

    const { merged, removedByTombstone } = mergeSyncPayloads(local, remote, '2026-12-30T10:00:00.000Z');
    expect(merged.sessions).toHaveLength(0);
    expect(removedByTombstone).toBe(1);
  });

  it('prefers newer pinned physics and algo settings from remote', () => {
    const local = makePayload({
      updatedAt: '2026-12-30T08:00:00.000Z',
      pinnedPhysics: { params: { ...DEFAULT_GLOBAL_PARAMS, weightKg: 65 }, locked: false },
    });
    const remote = makePayload({
      updatedAt: '2026-12-30T11:00:00.000Z',
      pinnedPhysics: { params: { ...DEFAULT_GLOBAL_PARAMS, weightKg: 78 }, locked: true },
    });

    const { merged } = mergeSyncPayloads(local, remote, '2026-12-30T12:00:00.000Z');
    expect(merged.pinnedPhysics?.params.weightKg).toBe(78);
    expect(merged.pinnedPhysics?.locked).toBe(true);
  });

  it('parses legacy or partial payloads cleanly', () => {
    const parsed = parseSyncPayload({
      version: 2,
      updatedAt: '2026-12-30T10:00:00.000Z',
      sessions: [makeSession('x', 'Synced', '2026-12-30T09:00:00.000Z')],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.sessions).toHaveLength(1);
    expect(parseSyncPayload(null)).toBeNull();
  });

  it('builds valid multipart upload body and handles mocked Drive REST calls', async () => {
    const payload = makePayload({ sessions: [makeSession('s1', 'Test', '2026-12-30T09:00:00.000Z')] });
    const mp = buildDriveMultipartBody({ name: 'cornerlab_sync_v2.json' }, payload, 'test-bnd');
    expect(mp.contentType).toBe('multipart/related; boundary=test-bnd');
    expect(mp.body).toContain('cornerlab_sync_v2.json');
    expect(mp.body).toContain('--test-bnd--');

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: 'file-123' }] }), { status: 200 })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'file-123' }), { status: 200 }));

    const foundId = await findDriveSyncFileId('tok', mockFetch);
    expect(foundId).toBe('file-123');

    const downloaded = await downloadDriveSyncFile('tok', 'file-123', mockFetch);
    expect(downloaded?.sessions[0].name).toBe('Test');

    const savedId = await uploadDriveSyncFile('tok', payload, 'file-123', mockFetch);
    expect(savedId).toBe('file-123');
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  describe('pendingSync persistence', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('uses expected storage key and defaults pendingSync to false', () => {
      expect(DRIVE_STORAGE_KEYS.PENDING_SYNC).toBe('cornerlab_v2_gdrive_pending_sync');

      const storage = createMemoryStorage();
      vi.stubGlobal('localStorage', storage);
      expect(loadDriveConfig().pendingSync).toBe(false);

      vi.stubGlobal('localStorage', undefined);
      expect(loadDriveConfig().pendingSync).toBe(false);
    });

    it('persists and loads pendingSync true/false as "1"/"0"', () => {
      const storage = createMemoryStorage();
      vi.stubGlobal('localStorage', storage);

      saveDrivePendingSync(true);
      expect(storage.getItem(DRIVE_STORAGE_KEYS.PENDING_SYNC)).toBe('1');
      expect(loadDriveConfig().pendingSync).toBe(true);

      saveDrivePendingSync(false);
      expect(storage.getItem(DRIVE_STORAGE_KEYS.PENDING_SYNC)).toBe('0');
      expect(loadDriveConfig().pendingSync).toBe(false);

      storage.setItem(DRIVE_STORAGE_KEYS.PENDING_SYNC, 'unexpected');
      expect(loadDriveConfig().pendingSync).toBe(false);
    });
  });
});
