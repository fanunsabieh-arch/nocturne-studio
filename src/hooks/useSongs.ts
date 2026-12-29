import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createBlankSong,
  db,
  getMeta,
  initializeDatabaseIfEmpty,
  setMeta,
} from '../db';
import {
  clearSongTombstone,
  markSongDirty,
  recordDeletedSongTombstone,
} from '../lib/sync/cloudSync';
import type { SongProject } from '../types/song';

export function useSongs(onLocalChange?: () => void) {
  const [songs, setSongs] = useState<SongProject[]>([]);
  const [activeSongId, setActiveSongId] = useState<string>('');
  const [isLoaded, setIsLoaded] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<SongProject | null>(null);
  const onLocalChangeRef = useRef(onLocalChange);
  onLocalChangeRef.current = onLocalChange;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await initializeDatabaseIfEmpty();
      const savedActiveId = await getMeta<string>('activeSongId', '');
      if (cancelled) return;
      setSongs(list);
      const validId = list.some((s) => s.id === savedActiveId)
        ? savedActiveId
        : list[0]?.id ?? '';
      setActiveSongId(validId);
      setIsLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const flushSave = useCallback(async (songToPersist: SongProject) => {
    setSaveState('saving');
    await db.songs.put(songToPersist);
    await markSongDirty(songToPersist.id);
    pendingSaveRef.current = null;
    setSaveState('saved');
    onLocalChangeRef.current?.();
  }, []);

  const selectSong = useCallback(
    (id: string) => {
      if (pendingSaveRef.current) {
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
        void flushSave(pendingSaveRef.current);
      }
      setActiveSongId(id);
      void setMeta('activeSongId', id);
    },
    [flushSave],
  );

  const updateActiveSong = useCallback(
    (
      updater: (prev: SongProject) => SongProject,
      immediate = false,
      options?: { silentSync?: boolean; preserveUpdatedAt?: boolean },
    ) => {
      setSongs((prevList) => {
        const idx = prevList.findIndex((s) => s.id === activeSongId);
        if (idx === -1) return prevList;
        const current = prevList[idx];
        const nextBase = updater(current);
        const next: SongProject = {
          ...nextBase,
          updatedAt: options?.preserveUpdatedAt ? current.updatedAt : Date.now(),
        };
        const nextList = [...prevList];
        nextList[idx] = next;

        if (options?.silentSync) {
          void db.songs.put(next);
          return nextList;
        }

        pendingSaveRef.current = next;
        setSaveState('saving');

        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
        }

        if (immediate) {
          void flushSave(next);
        } else {
          saveTimerRef.current = window.setTimeout(() => {
            if (pendingSaveRef.current) {
              void flushSave(pendingSaveRef.current);
            }
          }, 350);
        }

        return nextList;
      });
    },
    [activeSongId, flushSave],
  );

  const createSong = useCallback(
    async (title?: string) => {
      const song = createBlankSong(title || `未命名工程 ${songs.length + 1}`);
      await clearSongTombstone(song.id);
      await db.songs.put(song);
      await markSongDirty(song.id);
      setSongs((prev) => [song, ...prev]);
      setActiveSongId(song.id);
      void setMeta('activeSongId', song.id);
      onLocalChangeRef.current?.();
      return song;
    },
    [songs.length],
  );

  const importSongs = useCallback(async (incoming: SongProject[], mergeById = false) => {
    if (incoming.length === 0) return;

    for (const s of incoming) {
      await clearSongTombstone(s.id);
      await markSongDirty(s.id);
    }

    if (mergeById) {
      await db.songs.bulkPut(incoming);
      setSongs((prev) => {
        const map = new Map<string, SongProject>();
        for (const s of prev) map.set(s.id, s);
        for (const s of incoming) map.set(s.id, s);
        return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
      });
    } else {
      await db.songs.bulkPut(incoming);
      setSongs((prev) => [...incoming, ...prev]);
    }

    const first = incoming[0];
    setActiveSongId(first.id);
    void setMeta('activeSongId', first.id);
    onLocalChangeRef.current?.();
  }, []);

  const renameSong = useCallback(async (id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setSongs((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const updated = { ...s, title: trimmed, updatedAt: Date.now() };
        void db.songs.put(updated).then(() => markSongDirty(updated.id));
        return updated;
      }),
    );
    onLocalChangeRef.current?.();
  }, []);

  const deleteSong = useCallback(
    async (id: string) => {
      await recordDeletedSongTombstone(id);
      await db.songs.delete(id);
      await db.recordings.where('songId').equals(id).delete();

      setSongs((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (remaining.length === 0) {
          const fallback = createBlankSong('未命名工程 1');
          void db.songs.put(fallback);
          setActiveSongId(fallback.id);
          void setMeta('activeSongId', fallback.id);
          return [fallback];
        }
        if (id === activeSongId) {
          setActiveSongId(remaining[0].id);
          void setMeta('activeSongId', remaining[0].id);
        }
        return remaining;
      });
      onLocalChangeRef.current?.();
    },
    [activeSongId],
  );

  const applyRemoteSongs = useCallback((remoteSongs: SongProject[]) => {
    if (remoteSongs.length === 0) return;
    setSongs(remoteSongs);
    setActiveSongId((curr) =>
      remoteSongs.some((s) => s.id === curr) ? curr : remoteSongs[0].id,
    );
  }, []);

  // Ensure pending save flushes on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (pendingSaveRef.current) {
        const pending = pendingSaveRef.current;
        void db.songs.put(pending).then(() => markSongDirty(pending.id));
      }
    };
  }, []);

  const activeSong = songs.find((s) => s.id === activeSongId) ?? songs[0] ?? null;

  return {
    songs,
    activeSong,
    activeSongId: activeSong?.id ?? '',
    isLoaded,
    saveState,
    selectSong,
    updateActiveSong,
    createSong,
    importSongs,
    renameSong,
    deleteSong,
    applyRemoteSongs,
  };
}
