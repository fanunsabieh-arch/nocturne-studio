import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CopyPlus,
  FileEdit,
  Mic,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  SECTION_PRESETS,
  type LyricLine,
  type LyricSection,
  type LyricToken,
  type SectionRecording,
  type SongLanguage,
  type ViewToggles,
} from '../../types/song';
import { LyricLineRow } from './LyricLineRow';
import { SectionAudioPlayer } from './SectionAudioPlayer';

interface LyricSectionCardProps {
  section: LyricSection;
  language: SongLanguage;
  viewToggles: ViewToggles;
  suggestedChords: string[];
  recording?: SectionRecording;
  isRecordingThis: boolean;
  recordingElapsedSec: number;
  maxRecordingSec: number;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onDeleteRecording: () => void;
  onUpdateLabel: (label: string) => void;
  onToggleCollapse: () => void;
  onDuplicateSection: () => void;
  onDeleteSection: () => void;
  onAnnotateSection: () => void;
  onAddLine: (afterIndex?: number) => void;
  onUpdateLineText: (lineId: string, text: string) => void;
  onBlurLineText: (lineId: string, text: string) => void;
  onUpdateLineAnnotation: (lineId: string, annotation: string) => void;
  onUpdateLineChord: (lineId: string, chord: string | undefined) => void;
  onUpdateToken: (
    lineId: string,
    tokenId: string,
    updater: (t: LyricToken) => LyricToken,
  ) => void;
  onResetToken: (lineId: string, tokenId: string) => void;
  onDeleteLine: (lineId: string) => void;
  onBulkUpdateLines: (rawLines: string[]) => void;
}

export const LyricSectionCard: React.FC<LyricSectionCardProps> = ({
  section,
  language,
  viewToggles,
  suggestedChords,
  recording,
  isRecordingThis,
  recordingElapsedSec,
  maxRecordingSec,
  onStartRecording,
  onStopRecording,
  onDeleteRecording,
  onUpdateLabel,
  onToggleCollapse,
  onDuplicateSection,
  onDeleteSection,
  onAnnotateSection,
  onAddLine,
  onUpdateLineText,
  onBlurLineText,
  onUpdateLineAnnotation,
  onUpdateLineChord,
  onUpdateToken,
  onResetToken,
  onDeleteLine,
  onBulkUpdateLines,
}) => {
  const [focusedLineIndex, setFocusedLineIndex] = useState<number | null>(null);
  const [isDraftMode, setIsDraftMode] = useState(false);
  const [draftText, setDraftText] = useState('');

  const accentColor =
    SECTION_PRESETS.find((p) => p.type === section.type)?.color ?? '#94A3B8';

  const enterDraftMode = () => {
    setDraftText(section.lines.map((l) => l.text).join('\n'));
    setIsDraftMode(true);
  };

  const exitDraftMode = () => {
    const rawLines = draftText.split('\n');
    onBulkUpdateLines(rawLines);
    setIsDraftMode(false);
  };

  return (
    <section
      id={`section-${section.id}`}
      className="rounded-xl bg-[#161922] border border-[#262A36] overflow-visible shadow-lg shadow-black/20"
    >
      {/* Section Header */}
      <div className="px-3.5 py-2.5 bg-[#1A1D27] border-b border-[#262A36] rounded-t-xl flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1 rounded text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#252938] transition-colors"
            title={section.collapsed ? '展开段落' : '折叠段落'}
          >
            {section.collapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: accentColor }}
          />

          <input
            type="text"
            value={section.label}
            onChange={(e) => onUpdateLabel(e.target.value)}
            className="bg-transparent font-mono-num text-xs font-semibold uppercase tracking-wider text-[#E8EAF0] focus:bg-[#0D0E12] focus:border-[#7C8CF8]/50 border border-transparent rounded px-1.5 py-0.5 focus:outline-none w-24 sm:w-44 min-w-0"
          />

          {/* Humming Memo Record Trigger */}
          {isRecordingThis ? (
            <button
              type="button"
              onClick={onStopRecording}
              className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-[#EF4444]/18 border border-[#EF4444]/45 text-[#FCA5A5] text-[11px] font-mono-num transition-colors"
              title="点击停止录音并保存"
            >
              <span className="w-2 h-2 rounded-full bg-[#EF4444] animate-pulse-rec" />
              <span>
                0:{String(recordingElapsedSec).padStart(2, '0')} / 0:{maxRecordingSec}
              </span>
              <Square className="w-2.5 h-2.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartRecording}
              title="录制段落哼唱备忘录（5~60秒，保存到本地）"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[#9CA3B5] hover:text-[#F472B6] hover:bg-[#242836] border border-transparent hover:border-[#F472B6]/30 transition-colors"
            >
              <Mic className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">哼唱录音</span>
            </button>
          )}
        </div>

        {/* Section Right Tools */}
        <div className="flex items-center gap-1 shrink-0">
          {(language === 'ja' || language === 'ko') && !section.collapsed && (
            <button
              type="button"
              onClick={onAnnotateSection}
              title="为本段重新自动注音（保留已锁定读音）"
              className="px-2 py-1 rounded text-[11px] text-[#9CA3B5] hover:text-[#F3C87D] hover:bg-[#252938] flex items-center gap-1 transition-colors"
            >
              <Wand2 className="w-3 h-3" />
              <span className="hidden md:inline">注音</span>
            </button>
          )}

          {!section.collapsed && (
            <button
              type="button"
              onClick={() => (isDraftMode ? exitDraftMode() : enterDraftMode())}
              title={isDraftMode ? '返回逐行标注视图' : '切换快速连写/粘贴模式'}
              className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 transition-colors ${
                isDraftMode
                  ? 'bg-[#7C8CF8]/22 text-[#C7D2FE] border border-[#7C8CF8]/40'
                  : 'text-[#9CA3B5] hover:text-[#E8EAF0] hover:bg-[#252938]'
              }`}
            >
              {isDraftMode ? (
                <>
                  <Sparkles className="w-3 h-3" />
                  <span>完成连写</span>
                </>
              ) : (
                <>
                  <FileEdit className="w-3 h-3" />
                  <span className="hidden md:inline">连写</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onDuplicateSection}
            title="复制段落"
            className="p-1.5 rounded text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#252938] transition-colors"
          >
            <CopyPlus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onDeleteSection}
            title="删除段落"
            className="p-1.5 rounded text-[#7B8396] hover:text-[#F87171] hover:bg-[#252938] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Attached Humming Memo Mini-Player */}
      {recording && (
        <SectionAudioPlayer
          recording={recording}
          onRerecord={onStartRecording}
          onDelete={onDeleteRecording}
        />
      )}

      {/* Body */}
      {!section.collapsed && (
        <div className="p-3">
          {isDraftMode ? (
            <div className="space-y-2">
              <textarea
                autoFocus
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                rows={Math.max(5, draftText.split('\n').length + 1)}
                placeholder="在此自由连写或整段粘贴歌词，每行一句；点击「完成连写」自动分段并保留所有已锁定读音…"
                className="w-full bg-[#0E1016] border border-[#2F3547] focus:border-[#7C8CF8]/60 rounded-lg p-3 text-[15px] leading-relaxed font-lyric text-[#ECEEF4] placeholder-[#525A6F] focus:outline-none"
              />
              <div className="flex items-center justify-between text-[11px] text-[#7B8396]">
                <span>提示：完成后会自动触发读音标注并保留手动锁定词。</span>
                <button
                  type="button"
                  onClick={exitDraftMode}
                  className="px-3 py-1 rounded-md bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] font-medium"
                >
                  应用并返回标注视图
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                {section.lines.map((line: LyricLine, idx: number) => (
                  <LyricLineRow
                    key={line.id}
                    line={line}
                    lineIndex={idx}
                    language={language}
                    viewToggles={viewToggles}
                    suggestedChords={suggestedChords}
                    autoFocusEdit={focusedLineIndex === idx}
                    onUpdateText={(text) => onUpdateLineText(line.id, text)}
                    onBlurText={(text) => {
                      if (focusedLineIndex === idx) setFocusedLineIndex(null);
                      onBlurLineText(line.id, text);
                    }}
                    onUpdateAnnotation={(ann) => onUpdateLineAnnotation(line.id, ann)}
                    onUpdateLineChord={(ch) => onUpdateLineChord(line.id, ch)}
                    onUpdateToken={(tokId, updater) =>
                      onUpdateToken(line.id, tokId, updater)
                    }
                    onResetToken={(tokId) => onResetToken(line.id, tokId)}
                    onAddLineBelow={() => {
                      onAddLine(idx);
                      setFocusedLineIndex(idx + 1);
                    }}
                    onDeleteLine={() => {
                      onDeleteLine(line.id);
                      if (idx > 0) setFocusedLineIndex(idx - 1);
                    }}
                    onFocusPrevLine={() => {
                      if (idx > 0) setFocusedLineIndex(idx - 1);
                    }}
                    onFocusNextLine={() => {
                      if (idx < section.lines.length - 1) setFocusedLineIndex(idx + 1);
                    }}
                  />
                ))}
              </div>

              <div className="mt-2 pt-2 border-t border-[#202430] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = section.lines.length;
                    onAddLine();
                    setFocusedLineIndex(nextIdx);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#222633] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加歌词行
                </button>
                <span className="text-[11px] text-[#555D72] hidden sm:inline">
                  点击任意词块可手改并锁定读音 · 双击行可编辑原文
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
