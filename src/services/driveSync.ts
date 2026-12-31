import type { SavedSession } from '../engine/types';
import {
  normalizeImportedBackup,
  type PinnedAlgoData,
  type PinnedPhysicsData,
} from './storage';

export const DRIVE_SYNC_FILE_NAME = 'cornerlab_sync_v2.json';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_STORAGE_KEYS = {
  CLIENT_ID: 'cornerlab_v2_gdrive_client_id',
  AUTO_SYNC: 'cornerlab_v2_gdrive_auto_sync',
  PENDING_SYNC: 'cornerlab_v2_gdrive_pending_sync',
  LAST_SYNCED_AT: 'cornerlab_v2_gdrive_last_synced_at',
  TOMBSTONES: 'cornerlab_v2_gdrive_tombstones',
  FILE_ID: 'cornerlab_v2_gdrive_file_id',
} as const;

const MAX_TOMBSTONES = 200;
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export type DriveSyncStatus =
  | 'disconnected'
  | 'signing_in'
  | 'syncing'
  | 'synced'
  | 'error';

export interface TombstoneEntry {
  id: string;
  deletedAt: string;
}

export interface DriveSyncPayload {
  version: 2;
  updatedAt: string;
  deviceLabel: string;
  sessions: SavedSession[];
  deletedSessions: TombstoneEntry[];
  pinnedPhysics: PinnedPhysicsData | null;
  pinnedAlgo: PinnedAlgoData | null;
}

export interface DriveConfig {
  clientId: string;
  autoSync: boolean;
  pendingSync: boolean;
  lastSyncedAt: string | null;
  fileId: string | null;
  tombstones: TombstoneEntry[];
}

export interface DriveMergeResult {
  merged: DriveSyncPayload;
  addedFromRemote: number;
  updatedFromRemote: number;
  removedByTombstone: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => GoogleTokenClient;
  revoke?: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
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

function toTimestamp(iso: string | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function isValidGoogleClientId(raw: string): boolean {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9\-_]+\.apps\.googleusercontent\.com$/.test(trimmed);
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'node';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh/i.test(ua)) return 'Mac';
  return 'Browser';
}

export function getEnvGoogleClientId(): string {
  try {
    const val = import.meta.env.VITE_GOOGLE_CLIENT_ID;
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

export function loadDriveConfig(): DriveConfig {
  const storage = getStorage();
  const envClientId = getEnvGoogleClientId();
  if (!storage) {
    return {
      clientId: envClientId,
      autoSync: true,
      pendingSync: false,
      lastSyncedAt: null,
      fileId: null,
      tombstones: [],
    };
  }

  let clientId = envClientId;
  let autoSync = true;
  let pendingSync = false;
  let lastSyncedAt: string | null = null;
  let fileId: string | null = null;
  let tombstones: TombstoneEntry[] = [];

  try {
    const storedId = storage.getItem(DRIVE_STORAGE_KEYS.CLIENT_ID);
    if (storedId && storedId.trim()) clientId = storedId.trim();
    const storedAuto = storage.getItem(DRIVE_STORAGE_KEYS.AUTO_SYNC);
    if (storedAuto !== null) autoSync = storedAuto === '1';
    pendingSync = storage.getItem(DRIVE_STORAGE_KEYS.PENDING_SYNC) === '1';
    lastSyncedAt = storage.getItem(DRIVE_STORAGE_KEYS.LAST_SYNCED_AT);
    fileId = storage.getItem(DRIVE_STORAGE_KEYS.FILE_ID);
    const rawTomb = storage.getItem(DRIVE_STORAGE_KEYS.TOMBSTONES);
    if (rawTomb) {
      tombstones = parseTombstones(JSON.parse(rawTomb));
    }
  } catch {
    // Ignore storage read errors
  }

  return { clientId, autoSync, pendingSync, lastSyncedAt, fileId, tombstones };
}

export function saveDriveClientId(clientId: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const trimmed = clientId.trim();
    if (trimmed) {
      storage.setItem(DRIVE_STORAGE_KEYS.CLIENT_ID, trimmed);
    } else {
      storage.removeItem(DRIVE_STORAGE_KEYS.CLIENT_ID);
    }
  } catch {
    // Ignore storage errors
  }
}

export function saveDriveAutoSync(enabled: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(DRIVE_STORAGE_KEYS.AUTO_SYNC, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function saveDrivePendingSync(pending: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(DRIVE_STORAGE_KEYS.PENDING_SYNC, pending ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function saveDriveSyncMeta(lastSyncedAt: string, fileId: string | null, tombstones: TombstoneEntry[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(DRIVE_STORAGE_KEYS.LAST_SYNCED_AT, lastSyncedAt);
    if (fileId) storage.setItem(DRIVE_STORAGE_KEYS.FILE_ID, fileId);
    storage.setItem(DRIVE_STORAGE_KEYS.TOMBSTONES, JSON.stringify(pruneTombstones(tombstones)));
  } catch {
    // Ignore storage errors
  }
}

export function clearDriveFileId(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(DRIVE_STORAGE_KEYS.FILE_ID);
  } catch {
    // Ignore storage errors
  }
}

export function recordTombstone(existing: TombstoneEntry[], id: string, nowIso = new Date().toISOString()): TombstoneEntry[] {
  const filtered = existing.filter((t) => t.id !== id);
  filtered.unshift({ id, deletedAt: nowIso });
  return pruneTombstones(filtered, Date.parse(nowIso));
}

export function pruneTombstones(entries: TombstoneEntry[], nowMs = Date.now()): TombstoneEntry[] {
  const byId = new Map<string, TombstoneEntry>();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) continue;
    const ms = toTimestamp(entry.deletedAt);
    if (ms > 0 && nowMs - ms > TOMBSTONE_TTL_MS) continue;
    const prev = byId.get(entry.id);
    if (!prev || ms > toTimestamp(prev.deletedAt)) {
      byId.set(entry.id, { id: entry.id, deletedAt: entry.deletedAt });
    }
  }
  return [...byId.values()]
    .sort((a, b) => toTimestamp(b.deletedAt) - toTimestamp(a.deletedAt))
    .slice(0, MAX_TOMBSTONES);
}

function parseTombstones(raw: unknown): TombstoneEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: TombstoneEntry[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      'id' in item &&
      typeof item.id === 'string' &&
      'deletedAt' in item &&
      typeof item.deletedAt === 'string'
    ) {
      out.push({ id: item.id, deletedAt: item.deletedAt });
    }
  }
  return pruneTombstones(out);
}

export function parseSyncPayload(raw: unknown): DriveSyncPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sessions = normalizeImportedBackup(obj.sessions ?? obj);
  const deletedSessions = parseTombstones(obj.deletedSessions);
  const updatedAt =
    typeof obj.updatedAt === 'string' && Number.isFinite(Date.parse(obj.updatedAt))
      ? obj.updatedAt
      : new Date(0).toISOString();
  const deviceLabel = typeof obj.deviceLabel === 'string' ? obj.deviceLabel : 'unknown';

  const pinnedPhysics =
    obj.pinnedPhysics && typeof obj.pinnedPhysics === 'object' && 'params' in obj.pinnedPhysics
      ? (obj.pinnedPhysics as PinnedPhysicsData)
      : null;
  const pinnedAlgo =
    obj.pinnedAlgo && typeof obj.pinnedAlgo === 'object' && 'algo' in obj.pinnedAlgo
      ? (obj.pinnedAlgo as PinnedAlgoData)
      : null;

  return {
    version: 2,
    updatedAt,
    deviceLabel,
    sessions,
    deletedSessions,
    pinnedPhysics,
    pinnedAlgo,
  };
}

/**
 * Deterministic conflict-free merge of local and remote CornerLab sync payloads.
 * - Newer tombstone wins over older session save (prevents deleted sessions resurrecting).
 * - Newer session savedAt wins when both sides have the same session id.
 * - Newer payload updatedAt wins for pinnedPhysics / pinnedAlgo when non-null.
 */
export function mergeSyncPayloads(
  local: DriveSyncPayload,
  remote: DriveSyncPayload | null,
  nowIso = new Date().toISOString()
): DriveMergeResult {
  if (!remote) {
    return {
      merged: {
        ...local,
        updatedAt: nowIso,
        deletedSessions: pruneTombstones(local.deletedSessions, Date.parse(nowIso)),
      },
      addedFromRemote: 0,
      updatedFromRemote: 0,
      removedByTombstone: 0,
    };
  }

  const nowMs = Date.parse(nowIso);
  const mergedTombstones = pruneTombstones(
    [...local.deletedSessions, ...remote.deletedSessions],
    Number.isFinite(nowMs) ? nowMs : Date.now()
  );
  const tombstoneMap = new Map<string, number>();
  for (const t of mergedTombstones) {
    tombstoneMap.set(t.id, toTimestamp(t.deletedAt));
  }

  const localMap = new Map<string, SavedSession>();
  for (const s of local.sessions) localMap.set(s.id, s);

  const remoteMap = new Map<string, SavedSession>();
  for (const s of remote.sessions) remoteMap.set(s.id, s);

  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const mergedSessions: SavedSession[] = [];
  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  let removedByTombstone = 0;

  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    const tombMs = tombstoneMap.get(id) ?? 0;

    let winner: SavedSession | undefined;
    let source: 'local' | 'remote' = 'local';

    if (l && !r) {
      winner = l;
      source = 'local';
    } else if (!l && r) {
      winner = r;
      source = 'remote';
    } else if (l && r) {
      if (toTimestamp(r.savedAt) > toTimestamp(l.savedAt)) {
        winner = r;
        source = 'remote';
      } else {
        winner = l;
        source = 'local';
      }
    }

    if (!winner) continue;
    const winnerMs = toTimestamp(winner.savedAt);
    if (tombMs > 0 && tombMs >= winnerMs) {
      if (l) removedByTombstone++;
      continue;
    }

    if (source === 'remote' && !l) addedFromRemote++;
    else if (source === 'remote' && l) updatedFromRemote++;

    mergedSessions.push(winner);
  }

  mergedSessions.sort((a, b) => toTimestamp(b.savedAt) - toTimestamp(a.savedAt));

  const remoteIsNewer = toTimestamp(remote.updatedAt) > toTimestamp(local.updatedAt);
  const pinnedPhysics = remoteIsNewer
    ? remote.pinnedPhysics ?? local.pinnedPhysics
    : local.pinnedPhysics ?? remote.pinnedPhysics;
  const pinnedAlgo = remoteIsNewer
    ? remote.pinnedAlgo ?? local.pinnedAlgo
    : local.pinnedAlgo ?? remote.pinnedAlgo;

  return {
    merged: {
      version: 2,
      updatedAt: nowIso,
      deviceLabel: local.deviceLabel,
      sessions: mergedSessions,
      deletedSessions: mergedTombstones,
      pinnedPhysics,
      pinnedAlgo,
    },
    addedFromRemote,
    updatedFromRemote,
    removedByTombstone,
  };
}

export function buildDriveMultipartBody(
  metadata: Record<string, unknown>,
  payload: DriveSyncPayload,
  boundary = 'cornerlab-sync-boundary'
): { contentType: string; body: string } {
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(payload),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body,
  };
}

export async function findDriveSyncFileId(
  accessToken: string,
  fetchFn: typeof fetch = fetch
): Promise<string | null> {
  const q = encodeURIComponent(`name='${DRIVE_SYNC_FILE_NAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=5`;
  const resp = await fetchFn(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Drive検索に失敗しました (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as { files?: { id?: string }[] };
  const firstId = data.files?.[0]?.id;
  return typeof firstId === 'string' && firstId.length > 0 ? firstId : null;
}

export async function downloadDriveSyncFile(
  accessToken: string,
  fileId: string,
  fetchFn: typeof fetch = fetch
): Promise<DriveSyncPayload | null> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const resp = await fetchFn(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Drive読込に失敗しました (HTTP ${resp.status})`);
  }
  const json: unknown = await resp.json();
  return parseSyncPayload(json);
}

export async function uploadDriveSyncFile(
  accessToken: string,
  payload: DriveSyncPayload,
  existingFileId: string | null,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const metadata: Record<string, unknown> = existingFileId
    ? { name: DRIVE_SYNC_FILE_NAME }
    : {
        name: DRIVE_SYNC_FILE_NAME,
        mimeType: 'application/json',
        appProperties: { cornerlab: 'sync-v2' },
      };
  const { contentType, body } = buildDriveMultipartBody(metadata, payload);
  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

  const resp = await fetchFn(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': contentType,
    },
    body,
  });
  if (!resp.ok) {
    throw new Error(`Drive保存に失敗しました (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as { id?: string };
  if (!data.id) {
    throw new Error('DriveからファイルIDが返却されませんでした');
  }
  return data.id;
}

let gisLoadPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        gisLoadPromise = null;
        reject(new Error('Google認証スクリプトの読み込みに失敗しました'));
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Google認証スクリプトの読み込みに失敗しました（ネットワークを確認）'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Browser-side Google Drive OAuth 2.0 + REST API v3 sync client.
 * Access token is kept strictly in memory (never persisted to localStorage).
 */
export class GoogleDriveSyncClient {
  private accessToken: string | null = null;
  private expiresAtMs = 0;

  public isConnected(): boolean {
    return this.accessToken !== null && Date.now() < this.expiresAtMs - 15_000;
  }

  public disconnect(): void {
    const token = this.accessToken;
    this.accessToken = null;
    this.expiresAtMs = 0;
    if (token && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(token);
      } catch {
        // Ignore revoke errors
      }
    }
  }

  public async connect(clientId: string, promptMode: 'consent' | '' = ''): Promise<string> {
    if (!isValidGoogleClientId(clientId)) {
      throw new Error('有効な Google OAuth Client ID (*.apps.googleusercontent.com) を入力してください');
    }
    await loadGisScript();
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('Google OAuth2 クライアントの初期化に失敗しました');
    }

    return new Promise<string>((resolve, reject) => {
      const tokenClient = oauth2.initTokenClient({
        client_id: clientId.trim(),
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Google認証がキャンセルされました'));
            return;
          }
          const expiresInSec = typeof resp.expires_in === 'number' ? resp.expires_in : 3600;
          this.accessToken = resp.access_token;
          this.expiresAtMs = Date.now() + expiresInSec * 1000;
          resolve(resp.access_token);
        },
        error_callback: (err) => {
          reject(new Error(err.message || `認証エラー (${err.type ?? 'unknown'})`));
        },
      });
      tokenClient.requestAccessToken({ prompt: promptMode });
    });
  }

  public async sync(
    localPayload: DriveSyncPayload,
    cachedFileId: string | null,
    clientId: string
  ): Promise<{ fileId: string; result: DriveMergeResult }> {
    const token = this.isConnected() && this.accessToken
      ? this.accessToken
      : await this.connect(clientId, '');

    let fileId = cachedFileId;
    let remotePayload: DriveSyncPayload | null = null;

    if (fileId) {
      remotePayload = await downloadDriveSyncFile(token, fileId);
      if (!remotePayload) {
        clearDriveFileId();
        fileId = null;
      }
    }

    if (!fileId) {
      fileId = await findDriveSyncFileId(token);
      if (fileId) {
        remotePayload = await downloadDriveSyncFile(token, fileId);
      }
    }

    const result = mergeSyncPayloads(localPayload, remotePayload);
    const savedFileId = await uploadDriveSyncFile(token, result.merged, fileId);
    return { fileId: savedFileId, result };
  }
}
