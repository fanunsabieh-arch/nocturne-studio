import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  FileDown,
  Languages,
  Loader2,
  MessageSquareText,
  Music,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  NOTE_NAMES,
  type NoteName,
  type RubyMode,
  type SongLanguage,
  type SongProject,
  type ViewToggles,
} from '../../types/song';
import type { DictStatus } from '../../lib/linguistics/japanese';
import type { SyncStatus } from '../../lib/sync/cloudSync';

interface TopBarProps {
  song: SongProject;
  saveState: 'saved' | 'saving';
  syncStatus: SyncStatus;
  conflictCount?: number;
  dictStatus: DictStatus;
  dictError: string | null;
  isAnnotating: boolean;
  viewToggles: ViewToggles;
  leftOpen: boolean;
  rightOpen: boolean;
  scratchCount: number;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onUpdateTitle: (title: string) => void;
  onChangeLanguage: (lang: SongLanguage) => void;
  onChangeRubyMode: (mode: RubyMode) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeKey: (key: NoteName, mode: 'major' | 'minor') => void;
  onToggleView: (key: keyof ViewToggles) => void;
  onTriggerAutoAnnotate: () => void;
  onOpenSyncModal: () => void;
  onOpenConflictModal?: () => void;
  onOpenCopyModal: () => void;
  onOpenDocxModal: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  song,
  saveState,
  syncStatus,
  conflictCount = 0,
  dictStatus,
  dictError,
  isAnnotating,
  viewToggles,
  leftOpen,
  rightOpen,
  scratchCount,
  onToggleLeft,
  onToggleRight,
  onUpdateTitle,
  onChangeLanguage,
  onChangeRubyMode,
  onChangeBpm,
  onChangeKey,
  onToggleView,
  onTriggerAutoAnnotate,
  onOpenSyncModal,
  onOpenConflictModal,
  onOpenCopyModal,
  onOpenDocxModal,
}) => {
  return (
    <header className="shrink-0 bg-[#14161C] border-b border-[#262A36] px-3 sm:px-4 pb-2.5 safe-top flex flex-col gap-2">
      {/* Row 1: Title + Save State + Primary Export & Panels */}
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
          {!leftOpen && (
            <button
              type="button"
              onClick={onToggleLeft}
              title="展开工程与段落列表"
              className="p-1.5 rounded-md text-[#8C95A8] hover:text-[#E8EAF0] hover:bg-[#1E222D] transition-colors shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}

          <input
            type="text"
            value={song.title}
            onChange={(e) => onUpdateTitle(e.target.value)}
            placeholder="输入歌曲标题..."
            className="min-w-0 flex-1 max-w-md bg-transparent text-[16px] sm:text-[15px] font-semibold text-[#F1F3F9] placeholder-[#586075] border border-transparent hover:border-[#262A36] focus:border-[#7C8CF8]/60 focus:bg-[#0D0E12] rounded-md px-2 py-1 focus:outline-none transition-colors"
          />

          <div
            className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#7B8396] shrink-0"
            title="数据实时保存在本地浏览器 IndexedDB 中"
          >
            {saveState === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[#E5A952]" />
                <span>保存中</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3 h-3 text-[#4ADE80]/80" />
                <span>已存本地</span>
              </>
            )}
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {conflictCount > 0 && onOpenConflictModal && (
            <button
              type="button"
              onClick={onOpenConflictModal}
              title="查看并处理本地与云端版本冲突"
              className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-semibold bg-[#E5A952]/20 hover:bg-[#E5A952]/30 text-[#F3C87D] border border-[#E5A952]/45 transition-colors cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>冲突 {conflictCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSyncModal}
            title="Cloudflare 云同步设置与手机一键配对"
            className={`flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
              syncStatus === 'synced'
                ? 'bg-[#4ADE80]/12 hover:bg-[#4ADE80]/20 text-[#86EFAC] border-[#4ADE80]/30'
                : syncStatus === 'syncing'
                  ? 'bg-[#E5A952]/14 text-[#F3C87D] border-[#E5A952]/35'
                  : syncStatus === 'offline'
                    ? 'bg-[#F59E0B]/12 text-[#FCD34D] border-[#F59E0B]/30'
                    : syncStatus === 'error'
                      ? 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/35'
                      : 'bg-[#1B1E26] hover:bg-[#232734] text-[#9CA3B5] border-[#2C3140]'
            }`}
          >
            {syncStatus === 'syncing' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : syncStatus === 'offline' ? (
              <CloudOff className="w-3.5 h-3.5" />
            ) : (
              <Cloud className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">
              {syncStatus === 'synced'
                ? '已云同步'
                : syncStatus === 'syncing'
                  ? '同步中'
                  : syncStatus === 'offline'
                    ? '离线'
                    : syncStatus === 'error'
                      ? '同步异常'
                      : '云同步'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenCopyModal}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#1B1E26] hover:bg-[#232734] text-[#D5D9E4] border border-[#2C3140] transition-colors"
          >
            <Copy className="w-3.5 h-3.5 text-[#8C95A8]" />
            <span className="hidden md:inline">复制纯文本</span>
          </button>

          <button
            type="button"
            onClick={onOpenDocxModal}
            className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#7C8CF8]/18 hover:bg-[#7C8CF8]/28 text-[#C7D2FE] border border-[#7C8CF8]/40 transition-colors"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">导出 Word</span>
            <span className="sm:hidden">Word</span>
          </button>

          <button
            type="button"
            onClick={onToggleRight}
            title={rightOpen ? '收起灵感碎片箱' : '展开灵感碎片箱'}
            className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs border transition-colors ${
              rightOpen
                ? 'bg-[#222631] border-[#343A4A] text-[#E8EAF0]'
                : 'bg-[#1B1E26] border-[#262A36] text-[#8C95A8] hover:text-[#E8EAF0]'
            }`}
          >
            {rightOpen ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">碎片箱</span>
            {scratchCount > 0 && (
              <span className="font-mono-num text-[10px] px-1 rounded bg-[#2A2F3D] text-[#E5A952]">
                {scratchCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Musical Metadata + Language / Annotate + Global Display Toggles */}
      <div className="flex items-center justify-between gap-2 text-xs overflow-x-auto no-scrollbar pb-0.5 sm:pb-0 sm:flex-wrap">
        <div className="flex items-center gap-1.5 shrink-0 sm:flex-wrap">
          {/* Language selector */}
          <div className="flex items-center bg-[#0D0E12] rounded-md p-0.5 border border-[#262A36]">
            {(
              [
                { value: 'ja', label: '日语' },
                { value: 'ko', label: '韩语' },
                { value: 'zh-en', label: '中英' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChangeLanguage(opt.value)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                  song.language === opt.value
                    ? 'bg-[#242938] text-[#F1F3F9] shadow-xs'
                    : 'text-[#7B8396] hover:text-[#C4CAD8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Japanese Hiragana / Romaji mode switch */}
          {song.language === 'ja' && (
            <div className="flex items-center bg-[#0D0E12] rounded-md p-0.5 border border-[#262A36]">
              {(
                [
                  { value: 'hiragana', label: '平假名' },
                  { value: 'romaji', label: '罗马音' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeRubyMode(opt.value)}
                  className={`px-2 py-0.5 rounded text-[11px] transition-colors ${
                    song.rubyMode === opt.value
                      ? 'bg-[#7C8CF8]/20 text-[#C7D2FE]'
                      : 'text-[#7B8396] hover:text-[#C4CAD8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Auto-Annotate Trigger */}
          {(song.language === 'ja' || song.language === 'ko') && (
            <button
              type="button"
              onClick={onTriggerAutoAnnotate}
              disabled={isAnnotating}
              title={
                dictError
                  ? `词典错误: ${dictError}`
                  : '对全曲重新自动注音（已手动修改并锁定的读音绝不会被覆盖）'
              }
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#E5A952]/14 hover:bg-[#E5A952]/24 text-[#F3C87D] border border-[#E5A952]/35 disabled:opacity-60 transition-colors"
            >
              {isAnnotating || (song.language === 'ja' && dictStatus === 'loading') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Wand2 className="w-3 h-3" />
              )}
              <span>
                {song.language === 'ja' && dictStatus === 'loading'
                  ? '词典加载中...'
                  : isAnnotating
                    ? '注音中...'
                    : '全曲自动注音'}
              </span>
            </button>
          )}

          <div className="h-4 w-px bg-[#262A36] mx-0.5 hidden sm:block" />

          {/* BPM */}
          <label className="flex items-center gap-1.5 bg-[#0D0E12] border border-[#262A36] rounded-md px-2 py-0.5">
            <span className="text-[10px] uppercase tracking-wider text-[#7B8396]">BPM</span>
            <input
              type="number"
              min={60}
              max={180}
              value={song.bpm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) onChangeBpm(Math.max(60, Math.min(180, v)));
              }}
              className="w-11 bg-transparent font-mono-num text-xs text-[#E5A952] text-right focus:outline-none"
            />
          </label>

          {/* Musical Key */}
          <div className="flex items-center bg-[#0D0E12] border border-[#262A36] rounded-md px-1.5 py-0.5 gap-1">
            <span className="text-[10px] uppercase tracking-wider text-[#7B8396] pl-0.5">
              KEY
            </span>
            <select
              aria-label="调性根音"
              value={song.musicalKey}
              onChange={(e) => onChangeKey(e.target.value as NoteName, song.keyMode)}
              className="bg-[#0D0E12] text-xs font-mono-num text-[#E8EAF0] focus:outline-none cursor-pointer"
            >
              {NOTE_NAMES.map((n) => (
                <option key={n} value={n} className="bg-[#14161C]">
                  {n}
                </option>
              ))}
            </select>
            <select
              aria-label="大小调"
              value={song.keyMode}
              onChange={(e) =>
                onChangeKey(song.musicalKey, e.target.value as 'major' | 'minor')
              }
              className="bg-[#0D0E12] text-[11px] text-[#9CA3B5] focus:outline-none cursor-pointer"
            >
              <option value="major" className="bg-[#14161C]">
                Maj
              </option>
              <option value="minor" className="bg-[#14161C]">
                Min
              </option>
            </select>
          </div>
        </div>

        {/* Global Display Switches */}
        <div className="flex items-center gap-1 shrink-0">
          <ToggleChip
            active={viewToggles.showRuby}
            onClick={() => onToggleView('showRuby')}
            icon={<Languages className="w-3 h-3" />}
            label="读音"
          />
          <ToggleChip
            active={viewToggles.showAnnotation}
            onClick={() => onToggleView('showAnnotation')}
            icon={<MessageSquareText className="w-3 h-3" />}
            label="意译批注"
          />
          <ToggleChip
            active={viewToggles.showRhyme}
            onClick={() => onToggleView('showRhyme')}
            icon={<Sparkles className="w-3 h-3" />}
            label="押韵高亮"
          />
          <ToggleChip
            active={viewToggles.showChords}
            onClick={() => onToggleView('showChords')}
            icon={<Music className="w-3 h-3" />}
            label="和弦标记"
          />
        </div>
      </div>

      {dictError && song.language === 'ja' && (
        <div className="text-[11px] text-[#FCA5A5] bg-[#7F1D1D]/25 border border-[#EF4444]/35 rounded px-2.5 py-1">
          日语形态素词典加载失败：{dictError}（请确认 `public/dict/*.dat.gz` 已就绪）
        </div>
      )}
    </header>
  );
};

interface ToggleChipProps {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}

const ToggleChip: React.FC<ToggleChipProps> = ({ active, onClick, icon, label }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-all ${
      active
        ? 'bg-[#232838] text-[#E8EAF0] border-[#7C8CF8]/45'
        : 'bg-transparent text-[#7B8396] border-[#262A36] hover:text-[#C4CAD8] hover:border-[#343A4A]'
    }`}
  >
    <span className={active ? 'text-[#7C8CF8]' : 'text-[#666E82]'}>{icon}</span>
    <span>{label}</span>
  </button>
);
