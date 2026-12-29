import { db, getMeta, setMeta } from '../../db';
import type { SectionRecording, SongProject } from '../../types/song';

const PASSCODE_META_KEY = 'cloudSyncPasscode';
const DELETED_SONGS_META_KEY = 'deletedSongTombstones';
const DELETED_RECS_META_KEY = 'deletedRecordingTombstones';
const LAST_SYNC_META_KEY = 'cloudLastSyncAt';

export type SyncStatus = 'disconnected' | 'syncing' | 'synced' | 'offline' | 'error';

interface RemoteSongRow {
  id: string;
  title: string;
  data: string;
  updatedAt: number;
  deleted: boolean;
}

interface RemoteRecordingMeta {
  id: string;
  songId: string;
  sectionId: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

interface SyncSongsResponse {
  ok: boolean;
  serverTime: number;
  songs: RemoteSongRow[];
  recordings: RemoteRecordingMeta[];
  error?: string;
}

export async function getStoredSyncPasscode(): Promise<string> {
  return getMeta<string>(PASSCODE_META_KEY, '');
}

export async function setStoredSyncPasscode(passcode: string): Promise<void> {
  await setMeta(PASSCODE_META_KEY, passcode.trim());
}

export async function getLastSyncAt(): Promise<number> {
  return getMeta<number>(LAST_SYNC_META_KEY, 0);
}

export async function recordDeletedSongTombstone(songId: string): Promise<void> {
  const map = await getMeta<Record<string, number>>(DELETED_SONGS_META_KEY, {});
  map[songId] = Date.now();
  await setMeta(DELETED_SONGS_META_KEY, map);
}

export async function recordDeletedRecordingTombstone(recordingId: string): Promise<void> {
  const map = await getMeta<Record<string, number>>(DELETED_RECS_META_KEY, {});
  map[recordingId] = Date.now();
  await setMeta(DELETED_RECS_META_KEY, map);
}

export async function clearSongTombstone(songId: string): Promise<void> {
  const map = await getMeta<Record<string, number>>(DELETED_SONGS_META_KEY, {});
  if (songId in map) {
    delete map[songId];
    await setMeta(DELETED_SONGS_META_KEY, map);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode audio'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/webm' });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('TIMEOUT');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function verifyCloudPasscode(passcode: string): Promise<{ ok: boolean; error?: string }> {
  const clean = passcode.trim();
  if (!clean) return { ok: false, error: '请输入同步口令' };

  try {
    const res = await fetchWithTimeout('/api/auth/verify', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${clean}`,
      },
    });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, error: '同步口令不正确，请检查后再试' };
    if (res.status === 404) return { ok: false, error: '当前为纯本地环境，部署到 Cloudflare 后即可启用云同步' };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error || `验证失败 (HTTP ${res.status})` };
  } catch (err) {
    if (err instanceof Error && err.message === 'TIMEOUT') {
      return { ok: false, error: '连接云同步服务超时，请检查网络后重试' };
    }
    return { ok: false, error: '当前离线或无法连接云同步服务' };
  }
}

export async function uploadSingleRecordingToCloud(
  passcode: string,
  recording: SectionRecording,
): Promise<boolean> {
  if (!passcode.trim()) return false;
  try {
    const dataBase64 = await blobToBase64(recording.blob);
    const res = await fetch(`/api/recordings/${encodeURIComponent(recording.id)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${passcode.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: recording.id,
        songId: recording.songId,
        sectionId: recording.sectionId,
        mimeType: recording.mimeType,
        durationSec: recording.durationSec,
        createdAt: recording.createdAt,
        updatedAt: recording.createdAt,
        dataBase64,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteSingleRecordingInCloud(
  passcode: string,
  recordingId: string,
): Promise<boolean> {
  if (!passcode.trim()) return false;
  try {
    const res = await fetch(`/api/recordings/${encodeURIComponent(recordingId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${passcode.trim()}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface FullSyncResult {
  songsChanged: boolean;
  recordingsChanged: boolean;
  songs: SongProject[];
  syncedAt: number;
}

/**
 * Full bidirectional sync between local IndexedDB and Cloudflare D1:
 * 1. Pushes local songs + deletion tombstones and pulls merged remote state.
 * 2. Reconciles local IndexedDB songs (updating newer remote versions, deleting tombstoned ones).
 * 3. Reconciles section humming recordings (downloads missing remote audio, deletes tombstoned audio, uploads local-only audio).
 */
export async function performFullCloudSync(passcode: string): Promise<FullSyncResult> {
  const clean = passcode.trim();
  if (!clean) {
    throw new Error('未设置云同步口令');
  }

  const localSongs = await db.songs.toArray();
  const deletedSongMap = await getMeta<Record<string, number>>(DELETED_SONGS_META_KEY, {});
  const deletedRecMap = await getMeta<Record<string, number>>(DELETED_RECS_META_KEY, {});

  const payload = {
    songs: localSongs.map((s) => ({
      id: s.id,
      title: s.title,
      data: JSON.stringify(s),
      updatedAt: s.updatedAt,
    })),
    deletedSongIds: Object.entries(deletedSongMap).map(([id, updatedAt]) => ({
      id,
      updatedAt,
    })),
  };

  const res = await fetchWithTimeout('/api/sync/songs', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clean}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    throw new Error('AUTH_INVALID');
  }
  if (!res.ok) {
    throw new Error(`同步请求失败 (HTTP ${res.status})`);
  }

  const data = (await res.json()) as SyncSongsResponse;
  if (!data.ok) {
    throw new Error(data.error || '云同步返回异常');
  }

  // 1. Reconcile songs locally
  const localSongMap = new Map(localSongs.map((s) => [s.id, s]));
  let songsChanged = false;
  const songsToPut: SongProject[] = [];
  const songsToDelete: string[] = [];

  for (const remote of data.songs) {
    const local = localSongMap.get(remote.id);
    if (remote.deleted) {
      if (local && remote.updatedAt >= local.updatedAt) {
        songsToDelete.push(remote.id);
        songsChanged = true;
      }
      continue;
    }

    if (!local || remote.updatedAt > local.updatedAt) {
      try {
        const parsed = JSON.parse(remote.data) as SongProject;
        if (parsed && parsed.id && Array.isArray(parsed.sections)) {
          songsToPut.push({ ...parsed, updatedAt: remote.updatedAt });
          songsChanged = true;
        }
      } catch {
        // Ignore malformed remote row
      }
    }
  }

  if (songsToPut.length > 0) {
    await db.songs.bulkPut(songsToPut);
  }
  if (songsToDelete.length > 0) {
    await db.songs.bulkDelete(songsToDelete);
    for (const sid of songsToDelete) {
      await db.recordings.where('songId').equals(sid).delete();
    }
  }

  // 2. Reconcile section humming recordings
  const localRecs = await db.recordings.toArray();
  const localRecById = new Map(localRecs.map((r) => [r.id, r]));
  const remoteRecById = new Map(data.recordings.map((r) => [r.id, r]));
  let recordingsChanged = false;

  // Push pending recording tombstones
  for (const [recId] of Object.entries(deletedRecMap)) {
    const remoteRec = remoteRecById.get(recId);
    if (remoteRec && !remoteRec.deleted) {
      await deleteSingleRecordingInCloud(clean, recId);
    }
  }

  // Download missing active remote recordings & remove tombstoned local recordings
  for (const remoteRec of data.recordings) {
    if (remoteRec.deleted) {
      if (localRecById.has(remoteRec.id)) {
        await db.recordings.delete(remoteRec.id);
        recordingsChanged = true;
      }
      continue;
    }

    // Skip if parent song was deleted
    if (songsToDelete.includes(remoteRec.songId)) continue;

    if (!localRecById.has(remoteRec.id)) {
      try {
        const recRes = await fetch(`/api/recordings/${encodeURIComponent(remoteRec.id)}`, {
          headers: { Authorization: `Bearer ${clean}` },
        });
        if (recRes.ok) {
          const recBody = (await recRes.json()) as {
            ok: boolean;
            recording?: {
              id: string;
              songId: string;
              sectionId: string;
              mimeType: string;
              durationSec: number;
              createdAt: number;
              dataBase64: string;
            };
          };
          if (recBody.ok && recBody.recording?.dataBase64) {
            const blob = base64ToBlob(recBody.recording.dataBase64, recBody.recording.mimeType);
            // Replace any older local recording on same section
            const oldSameSection = await db.recordings
              .where('[songId+sectionId]')
              .equals([recBody.recording.songId, recBody.recording.sectionId])
              .toArray();
            if (oldSameSection.length > 0) {
              await db.recordings.bulkDelete(oldSameSection.map((o) => o.id));
            }
            await db.recordings.put({
              id: recBody.recording.id,
              songId: recBody.recording.songId,
              sectionId: recBody.recording.sectionId,
              blob,
              mimeType: recBody.recording.mimeType,
              durationSec: recBody.recording.durationSec,
              createdAt: recBody.recording.createdAt,
            });
            recordingsChanged = true;
          }
        }
      } catch {
        // Non-fatal: retry on next sync
      }
    }
  }

  // Upload any local recordings missing from cloud
  for (const localRec of localRecs) {
    if (!remoteRecById.has(localRec.id) && !deletedRecMap[localRec.id]) {
      await uploadSingleRecordingToCloud(clean, localRec);
    }
  }

  const finalSongs = await db.songs.orderBy('updatedAt').reverse().toArray();
  const syncedAt = Date.now();
  await setMeta(LAST_SYNC_META_KEY, syncedAt);

  return {
    songsChanged,
    recordingsChanged,
    songs: finalSongs,
    syncedAt,
  };
}
