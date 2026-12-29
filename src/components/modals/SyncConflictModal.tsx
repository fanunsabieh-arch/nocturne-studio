import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  CopyPlus,
  Loader2,
  UploadCloud,
  X,
} from 'lucide-react';
import type { SyncConflict } from '../../lib/sync/cloudSync';
import type { SongProject } from '../../types/song';

interface SyncConflictModalProps {
  conflicts: SyncConflict[];
  onResolve: (songId: string, strategy: 'remote' | 'local' | 'duplicate') => Promise<void>;
  onDismiss: () => void;
}

function formatDateTime(ts: number): string {
  if (!ts) return '未知时间';
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}:${ss}`;
}

function countNonEmptyLines(song: SongProject): number {
  return (song.sections || []).reduce(
    (sum, sec) => sum + (sec.lines || []).filter((l) => l.text.trim().length > 0).length,
    0,
  );
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({
  conflicts,
  onResolve,
  onDismiss,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const handleAction = async (
    songId: string,
    strategy: 'remote' | 'local' | 'duplicate',
  ) => {
    const key = `${songId}:${strategy}`;
    setBusyKey(key);
    try {
      await onResolve(songId, strategy);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      onClick={onDismiss}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid="sync-conflict-modal"
        className="w-full max-w-xl max-h-[86dvh] flex flex-col rounded-2xl bg-[#181B24] border border-[#E5A952]/45 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#262A36] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#E5A952]" />
            <h2 className="text-sm font-semibold text-[#F1F3F9]">
              检测到云端与本地版本冲突（{conflicts.length} 首）
            </h2>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            title="稍后处理（本地未推送修改暂不覆盖）"
            className="p-1 rounded-md text-[#7B8396] hover:text-white hover:bg-[#262B3A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs leading-relaxed text-[#9CA3B5]">
            以下工程在本地有未推送的修改，同时云端（例如 Muse API 或另一台设备）已经更新了更高版本。为防止静默丢失数据，请为每首工程选择处理方案：
          </p>

          {conflicts.map((item) => {
            const localLines = countNonEmptyLines(item.localSong);
            const remoteLines = countNonEmptyLines(item.remoteSong);
            const isRowBusy = busyKey !== null && busyKey.startsWith(`${item.songId}:`);

            return (
              <div
                key={item.songId}
                className="rounded-xl bg-[#12141B] border border-[#2A3042] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#F1F3F9] truncate">
                      {item.localSong.title || item.remoteSong.title || '未命名工程'}
                    </h3>
                    <p className="font-mono-num text-[11px] text-[#7B8396] mt-0.5">
                      本地基于 v{item.baseVersion || 1} 修改 · 云端当前 v{item.remoteVersion}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[#181C26] border border-[#282E40] p-2.5 space-y-1">
                    <div className="font-medium text-[#C7D2FE]">本地版本（未推送）</div>
                    <div className="font-mono-num text-[#8C95A8]">
                      修改时间：{formatDateTime(item.localUpdatedAt)}
                    </div>
                    <div className="text-[#8C95A8]">
                      {item.localSong.sections.length} 个段落 · {localLines} 行歌词 ·{' '}
                      {item.localSong.scratchNotes.length} 条碎片
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#181C26] border border-[#E5A952]/30 p-2.5 space-y-1">
                    <div className="font-medium text-[#F3C87D]">
                      云端版本（v{item.remoteVersion}）
                    </div>
                    <div className="font-mono-num text-[#8C95A8]">
                      更新时间：{formatDateTime(item.remoteUpdatedAt)}
                    </div>
                    <div className="text-[#8C95A8]">
                      {item.remoteSong.sections.length} 个段落 · {remoteLines} 行歌词 ·{' '}
                      {item.remoteSong.scratchNotes.length} 条碎片
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleAction(item.songId, 'remote')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {busyKey === `${item.songId}:remote` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="w-3.5 h-3.5" />
                    )}
                    <span>采用云端最新 (v{item.remoteVersion})</span>
                  </button>

                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleAction(item.songId, 'local')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1E222E] hover:bg-[#272D3D] text-[#E8EAF0] border border-[#343B4E] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {busyKey === `${item.songId}:local` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="w-3.5 h-3.5 text-[#E5A952]" />
                    )}
                    <span>保留本地并覆盖云端</span>
                  </button>

                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleAction(item.songId, 'duplicate')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#161922] hover:bg-[#222634] text-[#9CA3B5] hover:text-[#E8EAF0] border border-[#2B3040] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {busyKey === `${item.songId}:duplicate` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CopyPlus className="w-3.5 h-3.5 text-[#4ADE80]" />
                    )}
                    <span>另存为本地副本（两边都留）</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
