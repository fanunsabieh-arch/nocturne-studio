import React, { useEffect, useRef, useState } from 'react';
import { Lock, Music, Pencil, Plus, Trash2 } from 'lucide-react';
import type {
  LyricLine,
  LyricToken,
  SongLanguage,
  ViewToggles,
} from '../../types/song';
import { computeLineMetrics } from '../../lib/linguistics/mora';
import { extractLineRhymeVowel, RHYME_STYLES } from '../../lib/linguistics/rhyme';
import { TokenPopover } from './TokenPopover';

interface LyricLineRowProps {
  line: LyricLine;
  lineIndex: number;
  language: SongLanguage;
  viewToggles: ViewToggles;
  suggestedChords: string[];
  autoFocusEdit: boolean;
  onUpdateText: (text: string) => void;
  onBlurText: (text: string) => void;
  onUpdateAnnotation: (annotation: string) => void;
  onUpdateLineChord: (chord: string | undefined) => void;
  onUpdateToken: (tokenId: string, updater: (t: LyricToken) => LyricToken) => void;
  onResetToken: (tokenId: string) => void;
  onAddLineBelow: () => void;
  onDeleteLine: () => void;
  onFocusPrevLine: () => void;
  onFocusNextLine: () => void;
}

const NON_INTERACTIVE_TOKEN_RE = /^[\s\p{P}\p{S}]+$/u;

export const LyricLineRow: React.FC<LyricLineRowProps> = ({
  line,
  lineIndex,
  language,
  viewToggles,
  suggestedChords,
  autoFocusEdit,
  onUpdateText,
  onBlurText,
  onUpdateAnnotation,
  onUpdateLineChord,
  onUpdateToken,
  onResetToken,
  onAddLineBelow,
  onDeleteLine,
  onFocusPrevLine,
  onFocusNextLine,
}) => {
  const [isEditingText, setIsEditingText] = useState(
    autoFocusEdit || !line.text.trim(),
  );
  const [activeTokenId, setActiveTokenId] = useState<string | null>(null);
  const [editingLineChord, setEditingLineChord] = useState(false);
  const [chordInput, setChordInput] = useState(line.chord ?? '');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocusEdit) {
      setIsEditingText(true);
    }
  }, [autoFocusEdit]);

  useEffect(() => {
    if (isEditingText && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isEditingText]);

  useEffect(() => {
    setChordInput(line.chord ?? '');
  }, [line.chord]);

  const metrics = computeLineMetrics(line, language);
  const rhymeVowel = viewToggles.showRhyme
    ? extractLineRhymeVowel(line, language)
    : null;
  const rhymeStyle = rhymeVowel ? RHYME_STYLES[rhymeVowel] : null;

  const canShowRubyTokens =
    !isEditingText && line.text.trim().length > 0 && line.tokens.length > 0;

  const commitLineChord = () => {
    const clean = chordInput.trim();
    onUpdateLineChord(clean || undefined);
    setEditingLineChord(false);
  };

  return (
    <div className="group/line relative rounded-lg px-2 sm:px-2.5 py-2 hover:bg-[#191C25] transition-colors border border-transparent hover:border-[#242836]">
      <div className="flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-2.5">
        {/* Line number + Line-start Chord */}
        <div className="flex items-center justify-between sm:justify-start gap-1.5 sm:pt-1.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-5 text-left sm:text-right font-mono-num text-[11px] text-[#535B70] select-none">
              {String(lineIndex + 1).padStart(2, '0')}
            </span>

            {viewToggles.showChords && (
              <div className="relative">
                {editingLineChord ? (
                  <div className="flex items-center">
                    <input
                      autoFocus
                      type="text"
                      value={chordInput}
                      onChange={(e) => setChordInput(e.target.value)}
                      onBlur={commitLineChord}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitLineChord();
                        }
                        if (e.key === 'Escape') {
                          setChordInput(line.chord ?? '');
                          setEditingLineChord(false);
                        }
                      }}
                      placeholder="Am7"
                      className="w-16 bg-[#0D0E12] border border-[#E5A952] rounded px-1.5 py-0.5 text-xs font-mono-num text-[#F3C87D] focus:outline-none"
                    />
                  </div>
                ) : line.chord ? (
                  <button
                    type="button"
                    onClick={() => setEditingLineChord(true)}
                    title="点击修改行首和弦"
                    className="px-1.5 py-0.5 rounded bg-[#E5A952]/14 hover:bg-[#E5A952]/24 border border-[#E5A952]/35 text-[11px] font-mono-num font-medium text-[#F3C87D] leading-none transition-colors"
                  >
                    {line.chord}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingLineChord(true)}
                    title="绑定行首和弦"
                    className="px-1 py-0.5 rounded text-[10px] font-mono-num text-[#586075] hover:text-[#E5A952] hover:bg-[#242836] opacity-70 sm:opacity-0 sm:group-hover/line:opacity-100 transition-all"
                  >
                    <Music className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Mobile compact right-side metrics inline with line header */}
          <div className="flex sm:hidden items-center gap-1.5">
            {line.text.trim().length > 0 && (
              <span className="font-mono-num text-[10px] text-[#8C95A8] bg-[#13151B] border border-[#232734] rounded px-1.5 py-0.5">
                {metrics.chars}字·{metrics.mora}
                {metrics.unitLabel}
              </span>
            )}
            {viewToggles.showRhyme && rhymeStyle && (
              <span
                style={{
                  backgroundColor: rhymeStyle.bg,
                  borderColor: rhymeStyle.border,
                  color: rhymeStyle.text,
                }}
                className="w-5 h-5 inline-flex items-center justify-center rounded border font-mono-num text-[10px] font-semibold"
              >
                {rhymeStyle.label}
              </span>
            )}
            {canShowRubyTokens && (
              <button
                type="button"
                onClick={() => setIsEditingText(true)}
                title="编辑本行歌词"
                className="p-1 rounded text-[#7B8396] active:text-white"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onDeleteLine}
              title="删除此行"
              className="p-1 rounded text-[#666E82] active:text-[#F87171]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Center Lyric Text / Interactive Ruby Tokens */}
        <div className="flex-1 min-w-0">
          {canShowRubyTokens ? (
            <div
              onDoubleClick={() => setIsEditingText(true)}
              className="flex flex-wrap items-end gap-y-2 min-h-[34px] pt-1"
            >
              {line.tokens.map((tok) => {
                const isInteractive = !NON_INTERACTIVE_TOKEN_RE.test(tok.surface);
                const isPopoverOpen = activeTokenId === tok.id;
                const hasReading = viewToggles.showRuby && tok.reading.trim().length > 0;

                if (!isInteractive) {
                  return (
                    <span
                      key={tok.id}
                      className="font-lyric text-[16px] text-[#9CA3B5] whitespace-pre leading-snug pb-0.5"
                    >
                      {tok.surface}
                    </span>
                  );
                }

                return (
                  <span key={tok.id} className="relative inline-flex flex-col items-start">
                    {/* Optional inline token-level chord */}
                    {viewToggles.showChords && tok.chord && (
                      <span className="mb-0.5 px-1 py-0.2 rounded bg-[#E5A952]/18 border border-[#E5A952]/35 text-[10px] font-mono-num text-[#F3C87D] leading-tight">
                        {tok.chord}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveTokenId(isPopoverOpen ? null : tok.id);
                      }}
                      title={
                        tok.locked
                          ? `已锁定读音：${tok.reading}（点击修改或解锁）`
                          : '点击自定义读音并锁定 / 添加词上和弦'
                      }
                      className={`group/tok inline-flex items-end rounded px-1 transition-colors cursor-pointer ${
                        isPopoverOpen
                          ? 'bg-[#7C8CF8]/22 ring-1 ring-[#7C8CF8]/60'
                          : 'hover:bg-[#252A38]'
                      }`}
                    >
                      <ruby className="lyric-ruby font-lyric text-[16px] text-[#ECEEF4] leading-snug">
                        {tok.surface}
                        <rt
                          className={`font-lyric px-0.5 whitespace-nowrap ${
                            hasReading
                              ? tok.locked
                                ? 'text-[#4ADE80] font-medium'
                                : 'text-[#8F9BB8]'
                              : 'text-transparent'
                          }`}
                        >
                          {hasReading ? (
                            <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                              {tok.reading}
                              {tok.locked && (
                                <Lock className="w-2.5 h-2.5 inline shrink-0 text-[#4ADE80]" />
                              )}
                            </span>
                          ) : (
                            '\u200B'
                          )}
                        </rt>
                      </ruby>
                    </button>

                    {isPopoverOpen && (
                      <TokenPopover
                        token={tok}
                        suggestedChords={suggestedChords}
                        onSaveReading={(reading, locked) =>
                          onUpdateToken(tok.id, (prev) => ({
                            ...prev,
                            reading,
                            locked,
                          }))
                        }
                        onResetReading={() => onResetToken(tok.id)}
                        onSaveChord={(chord) =>
                          onUpdateToken(tok.id, (prev) => ({
                            ...prev,
                            chord,
                          }))
                        }
                        onClose={() => setActiveTokenId(null)}
                      />
                    )}
                  </span>
                );
              })}

              {/* Quick click target to edit raw text */}
              <button
                type="button"
                onClick={() => setIsEditingText(true)}
                title="编辑本行歌词文本"
                className="ml-2 mb-0.5 p-1 rounded text-[#5E667B] hover:text-[#E8EAF0] hover:bg-[#262B3A] opacity-0 group-hover/line:opacity-100 transition-opacity"
              >
                <Pencil className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <input
              ref={inputRef}
              type="text"
              value={line.text}
              onChange={(e) => onUpdateText(e.target.value)}
              onBlur={() => {
                if (line.text.trim()) {
                  setIsEditingText(false);
                }
                onBlurText(line.text);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onBlurText(line.text);
                  if (line.text.trim()) setIsEditingText(false);
                  onAddLineBelow();
                } else if (e.key === 'Backspace' && line.text === '') {
                  e.preventDefault();
                  onDeleteLine();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  onBlurText(line.text);
                  if (line.text.trim()) setIsEditingText(false);
                  onFocusPrevLine();
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  onBlurText(line.text);
                  if (line.text.trim()) setIsEditingText(false);
                  onFocusNextLine();
                } else if (e.key === 'Escape' && line.text.trim()) {
                  onBlurText(line.text);
                  setIsEditingText(false);
                }
              }}
              placeholder="输入歌词… (Enter 换行，失焦自动注音)"
              className="w-full bg-[#101218]/80 border border-[#2C3242] focus:border-[#7C8CF8]/60 rounded-md px-2.5 py-1.5 text-[16px] sm:text-[15px] font-lyric text-[#F1F3F9] placeholder-[#525A6F] focus:outline-none"
            />
          )}

          {/* Optional Translation / Mood Annotation Sub-row */}
          {viewToggles.showAnnotation && (
            <input
              type="text"
              value={line.annotation}
              onChange={(e) => onUpdateAnnotation(e.target.value)}
              placeholder="中文直译 / 情绪备注..."
              className="mt-1 w-full bg-transparent text-[13px] sm:text-[12px] text-[#7E879C] placeholder-[#454D60] focus:text-[#B8C0D2] focus:outline-none border-b border-transparent focus:border-[#2C3242] pb-0.5 transition-colors"
            />
          )}
        </div>

        {/* Desktop Right Metrics Gutter: Char & Mora count + Rhyme Chip + Line Actions */}
        <div className="hidden sm:flex items-center gap-2 pt-1.5 shrink-0">
          {line.text.trim().length > 0 && (
            <div
              title={`${metrics.chars} 字，${metrics.mora} ${metrics.unitLabel}`}
              className="font-mono-num text-[11px] text-[#737C91] bg-[#13151B] border border-[#232734] rounded px-1.5 py-0.5 select-none"
            >
              <span>{metrics.chars}字</span>
              <span className="mx-1 text-[#3E4558]">·</span>
              <span className="text-[#A9B3C9] font-medium">
                {metrics.mora}
                {metrics.unitLabel}
              </span>
            </div>
          )}

          {viewToggles.showRhyme && rhymeStyle && (
            <span
              title={`尾音元音押韵：/${rhymeStyle.vowel}/`}
              style={{
                backgroundColor: rhymeStyle.bg,
                borderColor: rhymeStyle.border,
                color: rhymeStyle.text,
              }}
              className="w-6 h-5 inline-flex items-center justify-center rounded border font-mono-num text-[11px] font-semibold select-none"
            >
              {rhymeStyle.label}
            </span>
          )}

          <div className="flex items-center gap-0.5 opacity-0 group-hover/line:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={onAddLineBelow}
              title="在下方插入一行"
              className="p-1 rounded text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#262B3A]"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onDeleteLine}
              title="删除此行"
              className="p-1 rounded text-[#7B8396] hover:text-[#F87171] hover:bg-[#262B3A]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
