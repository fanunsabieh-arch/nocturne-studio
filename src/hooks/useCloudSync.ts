import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteSingleRecordingInCloud,
  getLastSyncAt,
  getStoredSyncPasscode,
  performFullCloudSync,
  resolveConflictAdoptRemote,
  resolveConflictDuplicateLocal,
  setStoredSyncPasscode,
  uploadSingleRecordingToCloud,
  verifyCloudPasscode,
  type SyncConflict,
  type SyncStatus,
} from '../lib/sync/cloudSync';
import { completePendingMuseSongs } from '../lib/sync/museApi';
import type { SectionRecording, SongProject } from '../types/song';

interface UseCloudSyncOptions {
  isSongsLoaded: boolean;
  onRemoteSongsApplied: (songs: SongProject[]) => void;
  onRemoteRecordingsChanged: () => void;
  onToast: (message: string) => void;
}

export function useCloudSync({
  isSongsLoaded,
  onRemoteSongsApplied,
  onRemoteRecordingsChanged,
  onToast,
}: UseCloudSyncOptions) {
  const [passcode, setPasscode] = useState('');
  const [status, setStatus] = useState<SyncStatus>('disconnected');
  const [lastSyncAt, setLastSyncAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);

  const passcodeRef = useRef('');
  const inFlightRef = useRef(false);
  const queuedSyncRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const lastAttemptRef = useRef(0);
  const initializedRef = useRef(false);

  // Keep latest callbacks in refs so runSync/connect/effects stay referentially stable
  const onRemoteSongsRef = useRef(onRemoteSongsApplied);
  const onRemoteRecsRef = useRef(onRemoteRecordingsChanged);
  const onToastRef = useRef(onToast);
  onRemoteSongsRef.current = onRemoteSongsApplied;
  onRemoteRecsRef.current = onRemoteRecordingsChanged;
  onToastRef.current = onToast;

  const hydrateMuseAnnotations = useCallback(() => {
    void completePendingMuseSongs().then((done) => {
      if (done.completed > 0 && done.songs.length > 0) {
        onRemoteSongsRef.current(done.songs);
        onToastRef.current(`已为 ${done.completed} 首云端更新工程自动补全日韩读音`);
      }
    });
  }, []);

  const runSync = useCallback(
    async (explicitCode?: string, silent = true, forceSongIds?: string[]): Promise<boolean> => {
      const code = (explicitCode ?? passcodeRef.current).trim();
      if (!code) {
        setStatus('disconnected');
        return false;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        return false;
      }

      if (inFlightRef.current && (!forceSongIds || forceSongIds.length === 0)) {
        queuedSyncRef.current = true;
        return true;
      }

      inFlightRef.current = true;
      lastAttemptRef.current = Date.now();
      setStatus('syncing');
      setError(null);

      try {
        const result = await performFullCloudSync(code, { forceSongIds });
        setLastSyncAt(result.syncedAt);
        setStatus('synced');

        if (result.songsChanged) {
          onRemoteSongsRef.current(result.songs);
        }
        if (result.recordingsChanged) {
          onRemoteRecsRef.current();
        }
        if (result.conflicts.length > 0) {
          setConflicts(result.conflicts);
          onToastRef.current(
            `检测到 ${result.conflicts.length} 首工程存在本地与云端版本冲突，请选择保留方案`,
          );
        } else if (forceSongIds && forceSongIds.length > 0) {
          setConflicts((prev) => prev.filter((c) => !forceSongIds.includes(c.songId)));
        }

        if (!silent && result.conflicts.length === 0) {
          onToastRef.current('已完成双向云同步');
        }

        // Background auto-annotation for plain-text or edited Muse JA/KO lines (preserves locked tokens,
        // leaves empty annotations blank, and does not bump cloud version).
        hydrateMuseAnnotations();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '云同步失败';
        if (msg === 'AUTH_INVALID') {
          setError('同步密钥失效或不正确，请重新输入');
          setStatus('error');
        } else if (
          msg === 'TIMEOUT' ||
          (typeof navigator !== 'undefined' && !navigator.onLine)
        ) {
          setError(msg === 'TIMEOUT' ? '云端连接超时，稍后将自动重试' : null);
          setStatus('offline');
        } else {
          setError(msg);
          setStatus('error');
        }
        return false;
      } finally {
        inFlightRef.current = false;
        if (queuedSyncRef.current) {
          queuedSyncRef.current = false;
          window.setTimeout(() => {
            void runSync(undefined, true);
          }, 500);
        }
      }
    },
    [hydrateMuseAnnotations],
  );

  const resolveConflict = useCallback(
    async (songId: string, strategy: 'remote' | 'local' | 'duplicate'): Promise<void> => {
      const target = conflicts.find((c) => c.songId === songId);
      if (!target) return;

      if (strategy === 'remote') {
        const nextSongs = await resolveConflictAdoptRemote(target);
        onRemoteSongsRef.current(nextSongs);
        setConflicts((prev) => prev.filter((c) => c.songId !== songId));
        onToastRef.current(`已采用云端最新 v${target.remoteVersion}（${target.remoteSong.title}）`);
        hydrateMuseAnnotations();
        return;
      }

      if (strategy === 'local') {
        const ok = await runSync(undefined, true, [songId]);
        if (ok) {
          setConflicts((prev) => prev.filter((c) => c.songId !== songId));
          onToastRef.current('已保留本地修改并推送至云端（原云端版本已存入历史）');
        }
        return;
      }

      // strategy === 'duplicate': preserve both!
      const { songs: nextSongs } = await resolveConflictDuplicateLocal(target);
      onRemoteSongsRef.current(nextSongs);
      setConflicts((prev) => prev.filter((c) => c.songId !== songId));
      onToastRef.current('已将本地修改另存为副本，原工程已更新为云端最新');
      hydrateMuseAnnotations();
      if (passcodeRef.current) {
        window.setTimeout(() => {
          void runSync(undefined, true);
        }, 400);
      }
    },
    [conflicts, hydrateMuseAnnotations, runSync],
  );

  const connect = useCallback(
    async (candidateCode: string): Promise<boolean> => {
      const clean = candidateCode.trim();
      setError(null);
      const check = await verifyCloudPasscode(clean);
      if (!check.ok) {
        setError(check.error || '同步密钥验证失败');
        return false;
      }

      await setStoredSyncPasscode(clean);
      passcodeRef.current = clean;
      setPasscode(clean);
      return runSync(clean, true);
    },
    [runSync],
  );

  const disconnect = useCallback(async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    await setStoredSyncPasscode('');
    passcodeRef.current = '';
    setPasscode('');
    setConflicts([]);
    setStatus('disconnected');
    setError(null);
    onToastRef.current('已切换回纯本地模式（本地数据均已保留）');
  }, []);

  const schedulePushSync = useCallback(() => {
    if (!passcodeRef.current) return;
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void runSync(undefined, true);
    }, 1800);
  }, [runSync]);

  const syncNewRecording = useCallback(async (recording: SectionRecording) => {
    const code = passcodeRef.current;
    if (!code) return;
    await uploadSingleRecordingToCloud(code, recording);
  }, []);

  const syncDeletedRecording = useCallback(async (recordingId: string) => {
    const code = passcodeRef.current;
    if (!code) return;
    await deleteSingleRecordingInCloud(code, recordingId);
  }, []);

  // Run initialization ONCE when local IndexedDB songs are loaded
  useEffect(() => {
    if (!isSongsLoaded || initializedRef.current) return;
    initializedRef.current = true;
    let cancelled = false;

    (async () => {
      const rawHash = window.location.hash || '';
      const pairMatch = rawHash.match(/^#sync=(.+)$/);
      if (pairMatch) {
        const pairedCode = decodeURIComponent(pairMatch[1]).trim();
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search,
        );
        if (pairedCode && !cancelled) {
          const ok = await connect(pairedCode);
          if (ok && !cancelled) {
            onToastRef.current('云同步已自动配对并同步完成');
          }
          return;
        }
      }

      const saved = await getStoredSyncPasscode();
      const savedTime = await getLastSyncAt();
      if (cancelled) return;

      setLastSyncAt(savedTime);
      if (saved) {
        passcodeRef.current = saved;
        setPasscode(saved);
        void runSync(saved, true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSongsLoaded, connect, runSync]);

  // Auto-sync on foreground focus, reconnect online, and periodic heartbeat while visible
  useEffect(() => {
    const onOnline = () => {
      if (passcodeRef.current) void runSync(undefined, true);
    };
    const onOffline = () => {
      if (passcodeRef.current) setStatus('offline');
    };
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        passcodeRef.current &&
        Date.now() - lastAttemptRef.current > 2500
      ) {
        void runSync(undefined, true);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);

    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        passcodeRef.current &&
        navigator.onLine &&
        Date.now() - lastAttemptRef.current > 45_000
      ) {
        void runSync(undefined, true);
      }
    }, 60_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    };
  }, [runSync]);

  return {
    passcode,
    status,
    lastSyncAt,
    error,
    conflicts,
    connect,
    disconnect,
    syncNow: () => runSync(undefined, false).then(() => undefined),
    resolveConflict,
    schedulePushSync,
    syncNewRecording,
    syncDeletedRecording,
  };
}
