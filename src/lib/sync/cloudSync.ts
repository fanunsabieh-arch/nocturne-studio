import { db, getMeta, setMeta } from '../../db';
import {
  createId,
  type SectionRecording,
  type SongProject,
} from '../../types/song';

const PASSCODE_META_KEY = 'cloudSyncPasscode';
const DELETED_SONGS_META_KEY = 'deletedSongTombstones';
const DELETED_RECS_META_KEY = 'deletedRecordingTombstones';
const LAST_SYNC_META_KEY = 'cloudLastSyncAt';
const SONG_SYNC_META_KEY = 'songSyncMetaMap';

export type SyncStatus = 'disconnected' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SongSyncMeta {
  baseVersion: number;
  dirty: boolean;
}

export interface SyncConflict {
  songId: string;
  localSong: SongProject;
  remoteSong: SongProject;
  baseVersion: number;
  remoteVersion: number;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
}

interface RemoteSongRow {
  id: string;
  title: string;
  data: string;
  version: number;
  updatedAt: number;
  deleted: boolean;
}

interface RemoteConflictRow {
  id: string;
  localUpdatedAt: number;
  baseVersion: number;
  remoteVersion: number;
  remoteUpdatedAt: number;
  remoteData: string;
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
  conflicts?: RemoteConflictRow[];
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

export async function getSongSyncMetaMap(): Promise<Record<string, SongSyncMeta>> {
  return getMeta<Record<string, SongSyncMeta>>(SONG_SYNC_META_KEY, {});
}

export async function setSongSyncMetaMap(map: Record<string, SongSyncMeta>): Promise<void> {
  await setMeta(SONG_SYNC_META_KEY, map);
}

export async function markSongDirty(songId: string): Promise<void> {
  if (!songId) return;
  const map = await getSongSyncMetaMap();
  const prev = map[songId];
  map[songId] = {
    baseVersion: prev?.baseVersion ?? 0,
    dirty: true,
  };
  await setSongSyncMetaMap(map);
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

/**
 * Guarantees stable non-empty IDs on song, sections, lines, tokens, chords, and scratchNotes
 * so Muse API updates can address every entity deterministically.
 */
export function ensureLocalStableIds(song: SongProject): {
  song: SongProject;
  mutated: boolean;
} {
  let mutated = false;
  const id = song.id && song.id.trim() ? song.id : (mutated = true, createId('song'));

  const sections = (song.sections || []).map((sec) => {
    const secId = sec.id && sec.id.trim() ? sec.id : (mutated = true, createId('sec'));
    const lines = (sec.lines || []).map((line) => {
      const lineId = line.id && line.id.trim() ? line.id : (mutated = true, createId('line'));
      const tokens = (line.tokens || []).map((tok) => {
        if (tok.id && tok.id.trim()) return tok;
        mutated = true;
        return { ...tok, id: createId('tok') };
      });
      if (lineId === line.id && tokens === line.tokens) return line;
      return { ...line, id: lineId, tokens };
    });
    if (secId === sec.id && lines === sec.lines) return sec;
    return { ...sec, id: secId, lines };
  });

  const chords = (song.chords || []).map((ch) => {
    if (ch.id && ch.id.trim()) return ch;
    mutated = true;
    return { ...ch, id: createId('ch') };
  });

  const scratchNotes = (song.scratchNotes || []).map((note) => {
    if (note.id && note.id.trim()) return note;
    mutated = true;
    return { ...note, id: createId('note') };
  });

  if (!mutated) return { song, mutated: false };
  return {
    song: { ...song, id, sections, chords, scratchNotes },
    mutated: true,
  };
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
  if (!clean) return { ok: false, error: '请输入同步密钥' };

  try {
    const res = await fetchWithTimeout('/api/auth/verify', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${clean}`,
      },
    });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, error: '同步密钥不正确，请检查后再试' };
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
  conflicts: SyncConflict[];
  syncedAt: number;
}

/**
 * Full version-aware bidirectional sync between local IndexedDB and Cloudflare D1:
 * 1. Backfills missing stable IDs locally, then pushes dirty local songs with their tracked `baseVersion`.
 * 2. Detects true conflicts when local has unpushed edits on an older `baseVersion` while cloud/Muse advanced;
 *    returns `conflicts[]` without silently overwriting either side.
 * 3. Pulls newer cloud/Muse versions into IndexedDB for non-dirty local songs and updates tracked versions.
 * 4. Reconciles section humming recordings.
 */
export async function performFullCloudSync(
  passcode: string,
  options?: { forceSongIds?: string[] },
): Promise<FullSyncResult> {
  const clean = passcode.trim();
  if (!clean) {
    throw new Error('未设置云同步密钥');
  }

  const rawLocalSongs = await db.songs.toArray();
  const repairedSongs: SongProject[] = [];
  const localSongs: SongProject[] = rawLocalSongs.map((s) => {
    const { song, mutated } = ensureLocalStableIds(s);
    if (mutated) repairedSongs.push(song);
    return song;
  });
  if (repairedSongs.length > 0) {
    await db.songs.bulkPut(repairedSongs);
  }

  const deletedSongMap = await getMeta<Record<string, number>>(DELETED_SONGS_META_KEY, {});
  const deletedRecMap = await getMeta<Record<string, number>>(DELETED_RECS_META_KEY, {});
  const syncMetaMap = await getSongSyncMetaMap();
  const forceSet = new Set(options?.forceSongIds ?? []);

  const payload = {
    songs: localSongs.map((s) => {
      const meta = syncMetaMap[s.id];
      const isForced = forceSet.has(s.id);
      const isDirty = isForced ? true : meta ? meta.dirty : false;
      const baseVersion = meta
        ? meta.baseVersion
        : typeof s.version === 'number'
          ? s.version
          : 0;
      return {
        id: s.id,
        title: s.title,
        data: JSON.stringify(s),
        updatedAt: s.updatedAt,
        baseVersion,
        dirty: isDirty,
        legacyUnsynced: !meta,
        force: isForced,
      };
    }),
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

  const localSongMap = new Map(localSongs.map((s) => [s.id, s]));
  const conflicts: SyncConflict[] = [];
  const conflictIds = new Set<string>();

  for (const row of data.conflicts ?? []) {
    const localSong = localSongMap.get(row.id);
    if (!localSong) continue;
    try {
      const parsedRemote = JSON.parse(row.remoteData) as SongProject;
      if (parsedRemote && parsedRemote.id && Array.isArray(parsedRemote.sections)) {
        conflictIds.add(row.id);
        conflicts.push({
          songId: row.id,
          localSong,
          remoteSong: {
            ...parsedRemote,
            version: row.remoteVersion,
            updatedAt: row.remoteUpdatedAt,
          },
          baseVersion: row.baseVersion,
          remoteVersion: row.remoteVersion,
          localUpdatedAt: row.localUpdatedAt,
          remoteUpdatedAt: row.remoteUpdatedAt,
        });
      }
    } catch {
      // Ignore malformed conflict payload
    }
  }

  // 1. Reconcile non-conflicting songs locally
  let songsChanged = false;
  const songsToPut: SongProject[] = [];
  const songsToDelete: string[] = [];
  const nextSyncMetaMap: Record<string, SongSyncMeta> = { ...syncMetaMap };

  for (const remote of data.songs) {
    // Never overwrite a song that has an unresolved conflict!
    if (conflictIds.has(remote.id)) continue;

    const local = localSongMap.get(remote.id);
    const localMeta = syncMetaMap[remote.id];
    const remoteVersion = typeof remote.version === 'number' ? remote.version : 1;

    if (remote.deleted) {
      if (local && !localMeta?.dirty && remote.updatedAt >= local.updatedAt) {
        songsToDelete.push(remote.id);
        delete nextSyncMetaMap[remote.id];
        songsChanged = true;
      }
      continue;
    }

    const wasPushed = Boolean(localMeta?.dirty || forceSet.has(remote.id));

    if (!local) {
      try {
        const parsed = JSON.parse(remote.data) as SongProject;
        if (parsed && parsed.id && Array.isArray(parsed.sections)) {
          songsToPut.push({
            ...parsed,
            version: remoteVersion,
            updatedAt: remote.updatedAt,
          });
          nextSyncMetaMap[remote.id] = { baseVersion: remoteVersion, dirty: false };
          songsChanged = true;
        }
      } catch {
        // Ignore malformed remote row
      }
      continue;
    }

    if (wasPushed) {
      // Push succeeded without conflict: stamp new cloud version and clear dirty flag
      if (local.version !== remoteVersion) {
        songsToPut.push({ ...local, version: remoteVersion });
        songsChanged = true;
      }
      nextSyncMetaMap[remote.id] = { baseVersion: remoteVersion, dirty: false };
      continue;
    }

    // Local was clean (!dirty): pull remote if cloud version advanced or timestamp is newer
    const remoteAdvanced =
      (localMeta && remoteVersion > localMeta.baseVersion) ||
      remote.updatedAt > local.updatedAt;

    if (remoteAdvanced) {
      try {
        const parsed = JSON.parse(remote.data) as SongProject;
        if (parsed && parsed.id && Array.isArray(parsed.sections)) {
          songsToPut.push({
            ...parsed,
            version: remoteVersion,
            updatedAt: remote.updatedAt,
          });
          songsChanged = true;
        }
      } catch {
        // Ignore malformed remote row
      }
    } else if (local.version !== remoteVersion) {
      songsToPut.push({ ...local, version: remoteVersion });
      songsChanged = true;
    }

    nextSyncMetaMap[remote.id] = { baseVersion: remoteVersion, dirty: false };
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
  await setSongSyncMetaMap(nextSyncMetaMap);

  // 2. Reconcile section humming recordings
  const localRecs = await db.recordings.toArray();
  const localRecById = new Map(localRecs.map((r) => [r.id, r]));
  const remoteRecById = new Map(data.recordings.map((r) => [r.id, r]));
  let recordingsChanged = false;

  for (const [recId] of Object.entries(deletedRecMap)) {
    const remoteRec = remoteRecById.get(recId);
    if (remoteRec && !remoteRec.deleted) {
      await deleteSingleRecordingInCloud(clean, recId);
    }
  }

  for (const remoteRec of data.recordings) {
    if (remoteRec.deleted) {
      if (localRecById.has(remoteRec.id)) {
        await db.recordings.delete(remoteRec.id);
        recordingsChanged = true;
      }
      continue;
    }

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
    conflicts,
    syncedAt,
  };
}

/**
 * Conflict resolution #1: Discard local unpushed edits and adopt the cloud version cleanly.
 */
export async function resolveConflictAdoptRemote(
  conflict: SyncConflict,
): Promise<SongProject[]> {
  const adopted: SongProject = {
    ...conflict.remoteSong,
    version: conflict.remoteVersion,
    updatedAt: conflict.remoteUpdatedAt,
  };
  await db.songs.put(adopted);
  const metaMap = await getSongSyncMetaMap();
  metaMap[conflict.songId] = {
    baseVersion: conflict.remoteVersion,
    dirty: false,
  };
  await setSongSyncMetaMap(metaMap);
  return db.songs.orderBy('updatedAt').reverse().toArray();
}

/**
 * Conflict resolution #3: Keep BOTH versions by saving local edits as a new copy
 * and updating the original project to the latest cloud version.
 */
export async function resolveConflictDuplicateLocal(
  conflict: SyncConflict,
): Promise<{ songs: SongProject[]; copyId: string }> {
  const now = Date.now();
  const copyId = createId('song');
  const localCopy: SongProject = {
    ...conflict.localSong,
    id: copyId,
    title: `${conflict.localSong.title || '未命名工程'} (本地副本)`,
    version: 1,
    createdAt: now,
    updatedAt: now,
    sections: conflict.localSong.sections.map((sec) => ({
      ...sec,
      id: createId('sec'),
      lines: sec.lines.map((l) => ({
        ...l,
        id: createId('line'),
        tokens: l.tokens.map((t) => ({ ...t, id: createId('tok') })),
      })),
    })),
    chords: conflict.localSong.chords.map((c) => ({ ...c, id: createId('ch') })),
    scratchNotes: conflict.localSong.scratchNotes.map((n) => ({ ...n, id: createId('note') })),
  };

  const adoptedRemote: SongProject = {
    ...conflict.remoteSong,
    version: conflict.remoteVersion,
    updatedAt: conflict.remoteUpdatedAt,
  };

  await db.songs.bulkPut([adoptedRemote, localCopy]);
  const metaMap = await getSongSyncMetaMap();
  metaMap[conflict.songId] = {
    baseVersion: conflict.remoteVersion,
    dirty: false,
  };
  metaMap[copyId] = {
    baseVersion: 0,
    dirty: true,
  };
  await setSongSyncMetaMap(metaMap);

  const songs = await db.songs.orderBy('updatedAt').reverse().toArray();
  return { songs, copyId };
}
