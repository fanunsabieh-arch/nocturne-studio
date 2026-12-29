import React, { useEffect, useRef, useState } from 'react';
import { Lock, Music, RotateCcw, X } from 'lucide-react';
import type { LyricToken } from '../../types/song';

interface TokenPopoverProps {
  token: LyricToken;
  suggestedChords: string[];
  onSaveReading: (reading: string, locked: boolean) => void;
  onResetReading: () => void;
  onSaveChord: (chord: string | undefined) => void;
  onClose: () => void;
}

export const TokenPopover: React.FC<TokenPopoverProps> = ({
  token,
  suggestedChords,
  onSaveReading,
  onResetReading,
  onSaveChord,
  onClose,
}) => {
  const [readingDraft, setReadingDraft] = useState(token.reading);
  const [chordDraft, setChordDraft] = useState(token.chord ?? '');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [onClose]);

  const handleCommit = () => {
    onSaveReading(readingDraft.trim(), true);
    const trimmedChord = chordDraft.trim();
    if (trimmedChord !== (token.chord ?? '')) {
      onSaveChord(trimmedChord || undefined);
    }
    onClose();
  };

  return (
    <div
      ref={containerRef}
      onClick={(e) => e.stopPropagation()}
      className="fixed inset-x-4 bottom-24 z-50 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-2 sm:w-64 rounded-xl bg-[#1D212D] border border-[#363D52] shadow-2xl shadow-black/75 p-3.5 sm:p-3 text-left"
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm font-semibold text-[#F1F3F9] font-lyric truncate">
            {token.surface}
          </span>
          {token.locked && (
            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[#4ADE80]/15 text-[#4ADE80] border border-[#4ADE80]/30 shrink-0">
              <Lock className="w-2.5 h-2.5" />
              已锁定
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#2A2F3D]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Reading Input */}
      <label className="block text-[10px] uppercase tracking-wider text-[#8C95A8] mb-1">
        自定义读音（修改后自动锁定）
      </label>
      <input
        autoFocus
        type="text"
        value={readingDraft}
        onChange={(e) => setReadingDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleCommit();
          }
        }}
        placeholder="例如：マジ / sora / sa-rang"
        className="w-full bg-[#0D0E12] border border-[#343A4A] focus:border-[#7C8CF8] rounded-md px-2.5 py-1.5 text-[16px] sm:text-xs text-[#F1F3F9] placeholder-[#586075] focus:outline-none font-lyric"
      />

      {/* Inline Chord Anchor */}
      <div className="mt-2.5 pt-2.5 border-t border-[#2A2F3D]">
        <label className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#8C95A8] mb-1">
          <Music className="w-3 h-3 text-[#E5A952]" />
          词上和弦标签（可选）
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={chordDraft}
            onChange={(e) => setChordDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleCommit();
              }
            }}
            placeholder="如 Am7 / Fmaj7"
            className="flex-1 min-w-0 bg-[#0D0E12] border border-[#343A4A] focus:border-[#E5A952] rounded-md px-2 py-1 text-xs font-mono-num text-[#F3C87D] placeholder-[#586075] focus:outline-none"
          />
          {chordDraft && (
            <button
              type="button"
              onClick={() => {
                setChordDraft('');
                onSaveChord(undefined);
              }}
              className="text-[10px] px-1.5 py-1 rounded text-[#8C95A8] hover:text-[#F87171] hover:bg-[#262A36]"
            >
              清除
            </button>
          )}
        </div>

        {suggestedChords.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {suggestedChords.slice(0, 6).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => {
                  setChordDraft(ch);
                  onSaveChord(ch);
                }}
                className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-[#14161C] hover:bg-[#E5A952]/20 text-[#E5A952] border border-[#2C3140] transition-colors"
              >
                {ch}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="mt-3 flex items-center justify-between gap-2">
        {token.locked ? (
          <button
            type="button"
            onClick={() => {
              onResetReading();
              onClose();
            }}
            className="flex items-center gap-1 text-[11px] text-[#8C95A8] hover:text-[#E8EAF0] transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            解锁恢复
          </button>
        ) : (
          <span className="text-[10px] text-[#666E82]">Enter 保存</span>
        )}
        <button
          type="button"
          onClick={handleCommit}
          className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] transition-colors"
        >
          保存并锁定
        </button>
      </div>
    </div>
  );
};
