import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Drum,
  GripHorizontal,
  Minus,
  Music,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  CHORD_QUALITIES,
  NOTE_NAMES,
  createId,
  type ChordQuality,
  type ChordSlot,
  type DrumMode,
  type NoteName,
  type RhythmPattern,
  type SynthPreset,
} from '../../types/song';
import {
  CHORD_PRESETS,
  displayNoteName,
  formatChordSlot,
  shouldUseFlats,
} from '../../lib/audio/chords';

interface ChordStudioDockProps {
  chords: ChordSlot[];
  bpm: number;
  musicalKey: NoteName;
  transpose: number;
  isPlaying: boolean;
  activeChordIndex: number;
  preset: SynthPreset;
  pattern: RhythmPattern;
  drumMode: DrumMode;
  audioError: string | null;
  onTogglePlay: () => void;
  onAuditionChord: (slot: ChordSlot) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeTranspose: (semitones: number) => void;
  onChangePreset: (preset: SynthPreset) => void;
  onChangePattern: (pattern: RhythmPattern) => void;
  onChangeDrumMode: (mode: DrumMode) => void;
  onUpdateChords: (chords: ChordSlot[]) => void;
}

const SYNTH_OPTIONS: { value: SynthPreset; label: string }[] = [
  { value: 'epiano', label: '温暖电钢' },
  { value: 'pluck', label: '柔和拨弦' },
  { value: 'pad', label: '氛围 Pad' },
];

const PATTERN_OPTIONS: { value: RhythmPattern; label: string }[] = [
  { value: 'pad', label: '长音垫底' },
  { value: 'strum', label: '8-beat 扫弦' },
  { value: 'arpeggio', label: '分解琶音' },
  { value: 'groove', label: '切分律动' },
];

const DRUM_OPTIONS: { value: DrumMode; label: string }[] = [
  { value: 'off', label: '无节奏' },
  { value: 'metronome', label: '节拍器' },
  { value: 'beat', label: '轻鼓循环' },
];

export const ChordStudioDock: React.FC<ChordStudioDockProps> = ({
  chords,
  bpm,
  musicalKey,
  transpose,
  isPlaying,
  activeChordIndex,
  preset,
  pattern,
  drumMode,
  audioError,
  onTogglePlay,
  onAuditionChord,
  onChangeBpm,
  onChangeTranspose,
  onChangePreset,
  onChangePattern,
  onChangeDrumMode,
  onUpdateChords,
}) => {
  const [expanded, setExpanded] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 768,
  );
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const preferFlats = shouldUseFlats(musicalKey, transpose);
  const editingSlot = chords.find((c) => c.id === editingSlotId) ?? null;

  const updateSlot = (id: string, patch: Partial<ChordSlot>) => {
    const next = chords.map((c) => (c.id === id ? { ...c, ...patch } : c));
    onUpdateChords(next);
    const updated = next.find((c) => c.id === id);
    if (updated && !isPlaying) {
      onAuditionChord(updated);
    }
  };

  const addChordSlot = () => {
    const newSlot: ChordSlot = {
      id: createId('ch'),
      root: musicalKey,
      quality: 'maj7',
      beats: 4,
    };
    onUpdateChords([...chords, newSlot]);
    setEditingSlotId(newSlot.id);
    if (!isPlaying) onAuditionChord(newSlot);
  };

  const duplicateSlot = (slot: ChordSlot) => {
    const idx = chords.findIndex((c) => c.id === slot.id);
    if (idx === -1) return;
    const copy: ChordSlot = { ...slot, id: createId('ch') };
    const next = [...chords];
    next.splice(idx + 1, 0, copy);
    onUpdateChords(next);
  };

  const deleteSlot = (id: string) => {
    if (editingSlotId === id) setEditingSlotId(null);
    onUpdateChords(chords.filter((c) => c.id !== id));
  };

  const reorderChords = (from: number, to: number) => {
    if (from === to) return;
    const next = [...chords];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onUpdateChords(next);
  };

  const applyPreset = (presetId: string) => {
    const found = CHORD_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setEditingSlotId(null);
    const built = found.build(musicalKey);
    onUpdateChords(built);
    if (!isPlaying && built[0]) {
      onAuditionChord(built[0]);
    }
  };

  return (
    <div className="shrink-0 w-full min-w-0 max-w-full overflow-hidden bg-[#14161C] border-t border-[#262A36] relative select-none safe-bottom">
      {/* Dock Header / Collapsed Mini Transport */}
      <div
        className={`h-11 px-3 sm:px-4 flex items-center justify-between gap-2 min-w-0 ${
          expanded ? 'border-b border-[#202430]' : ''
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-hidden">
          <button
            type="button"
            onClick={onTogglePlay}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer shrink-0 ${
              isPlaying
                ? 'bg-[#E5A952] text-[#0D0E12] shadow-md shadow-[#E5A952]/25'
                : 'bg-[#222633] hover:bg-[#2B3040] text-[#E8EAF0] border border-[#343B4E]'
            }`}
          >
            {isPlaying ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span>停止</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current text-[#E5A952]" />
                <span>试听</span>
                <span className="hidden sm:inline -ml-1">循环</span>
              </>
            )}
          </button>

          <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-[#D5D9E4] shrink-0">
            <Music className="w-3.5 h-3.5 text-[#E5A952]" />
            <span>和弦进行工作室</span>
          </div>

          <div className="flex sm:hidden items-center gap-1 text-xs font-medium text-[#C4CAD8] truncate">
            <Music className="w-3.5 h-3.5 text-[#E5A952] shrink-0" />
            <span className="truncate">和弦</span>
          </div>

          {!expanded && chords.length > 0 && (
            <div className="hidden md:flex items-center gap-1.5 overflow-hidden text-[11px] font-mono-num text-[#8C95A8]">
              {chords.map((c, idx) => (
                <span
                  key={c.id}
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    isPlaying && activeChordIndex === idx
                      ? 'bg-[#E5A952]/22 text-[#F3C87D] font-semibold'
                      : 'text-[#8C95A8]'
                  }`}
                >
                  {formatChordSlot(c, transpose, preferFlats)}
                </span>
              ))}
            </div>
          )}

          {audioError && (
            <span className="text-[11px] text-[#FCA5A5] truncate">{audioError}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          {/* Quick transpose badge */}
          <div className="flex items-center gap-0.5 sm:gap-1 bg-[#0D0E12] border border-[#262A36] rounded-md px-1.5 py-0.5 text-[11px]">
            <span className="text-[#7B8396] mr-0.5 hidden sm:inline">移调</span>
            <button
              type="button"
              onClick={() => onChangeTranspose(Math.max(-6, transpose - 1))}
              disabled={transpose <= -6}
              title="降半音"
              className="p-0.5 rounded text-[#9CA3B5] hover:text-white hover:bg-[#222633] disabled:opacity-35"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onChangeTranspose(0)}
              title="点击重置移调为 0"
              className={`min-w-[26px] sm:min-w-[30px] text-center font-mono-num font-semibold ${
                transpose !== 0 ? 'text-[#E5A952]' : 'text-[#9CA3B5]'
              }`}
            >
              {transpose > 0 ? `+${transpose}` : transpose}
            </button>
            <button
              type="button"
              onClick={() => onChangeTranspose(Math.min(6, transpose + 1))}
              disabled={transpose >= 6}
              title="升半音"
              className="p-0.5 rounded text-[#9CA3B5] hover:text-white hover:bg-[#222633] disabled:opacity-35"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[#9CA3B5] hover:text-[#E8EAF0] hover:bg-[#1F2330] transition-colors"
          >
            <span>{expanded ? '收起' : '展开'}</span>
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expanded Studio Body */}
      {expanded && (
        <div className="px-3 sm:px-4 py-3 space-y-3 bg-[#111319] max-h-[46dvh] overflow-y-auto overflow-x-hidden w-full min-w-0 max-w-full">
          {/* Controls Strip: BPM Slider, Synth, Pattern, Drums, Presets */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 text-[11px] min-w-0 w-full">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0 sm:flex-wrap min-w-0 max-w-full">
              {/* Live BPM Slider */}
              <div className="flex items-center gap-2 bg-[#161922] border border-[#262A36] rounded-lg px-2.5 py-1.5 shrink-0">
                <span className="text-[10px] uppercase tracking-wider text-[#7B8396]">
                  BPM
                </span>
                <input
                  type="range"
                  aria-label="BPM 速度"
                  min={60}
                  max={180}
                  value={bpm}
                  onChange={(e) => onChangeBpm(Number(e.target.value))}
                  className="studio-slider w-20 sm:w-24"
                />
                <span className="font-mono-num text-xs font-semibold text-[#E5A952] w-7 text-right">
                  {bpm}
                </span>
              </div>

              {/* Instrument Selector */}
              <div className="flex items-center bg-[#161922] border border-[#262A36] rounded-lg p-0.5 shrink-0">
                {SYNTH_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangePreset(opt.value)}
                    className={`px-2 py-1 rounded-md whitespace-nowrap transition-colors ${
                      preset === opt.value
                        ? 'bg-[#262B3A] text-[#F1F3F9] font-medium'
                        : 'text-[#7B8396] hover:text-[#C4CAD8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Rhythm Pattern Selector */}
              <div className="flex items-center bg-[#161922] border border-[#262A36] rounded-lg p-0.5 shrink-0">
                {PATTERN_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangePattern(opt.value)}
                    className={`px-2 py-1 rounded-md whitespace-nowrap transition-colors ${
                      pattern === opt.value
                        ? 'bg-[#7C8CF8]/22 text-[#C7D2FE] font-medium'
                        : 'text-[#7B8396] hover:text-[#C4CAD8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Drum / Metronome Selector */}
              <div className="flex items-center gap-1 bg-[#161922] border border-[#262A36] rounded-lg p-0.5 pl-2 shrink-0">
                <Drum className="w-3.5 h-3.5 text-[#7B8396] shrink-0" />
                {DRUM_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeDrumMode(opt.value)}
                    className={`px-2 py-1 rounded-md whitespace-nowrap transition-colors ${
                      drumMode === opt.value
                        ? 'bg-[#E5A952]/20 text-[#F3C87D] font-medium'
                        : 'text-[#7B8396] hover:text-[#C4CAD8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Progression Presets */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap min-w-0 max-w-full">
              <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#7B8396] shrink-0">
                <Sparkles className="w-3 h-3 text-[#E5A952]" />
                套路预设
              </span>
              {CHORD_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  title={`${p.name}（${p.roman}）· ${p.subtitle}`}
                  className="px-2 py-1 rounded-md whitespace-nowrap shrink-0 bg-[#181B24] hover:bg-[#242938] text-[#B8C0D2] hover:text-[#F1F3F9] border border-[#282D3B] hover:border-[#3E455B] transition-colors"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {/* Inline Chord Slot Inspector Bar (never clipped by scroll containers!) */}
          {editingSlot && (
            <div className="rounded-lg bg-[#1A1E2A] border border-[#7C8CF8]/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-[#A5B4FC]">
                  编辑和弦：{formatChordSlot(editingSlot, transpose, preferFlats)}
                </span>

                {/* Root */}
                <label className="flex items-center gap-1 text-[11px] text-[#8C95A8]">
                  根音
                  <select
                    value={editingSlot.root}
                    onChange={(e) =>
                      updateSlot(editingSlot.id, { root: e.target.value as NoteName })
                    }
                    className="bg-[#0D0E12] border border-[#323848] rounded px-1.5 py-0.5 font-mono-num text-xs text-[#F1F3F9] focus:outline-none"
                  >
                    {NOTE_NAMES.map((n) => (
                      <option key={n} value={n}>
                        {displayNoteName(n, preferFlats)}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Quality */}
                <label className="flex items-center gap-1 text-[11px] text-[#8C95A8]">
                  性质
                  <select
                    value={editingSlot.quality}
                    onChange={(e) =>
                      updateSlot(editingSlot.id, {
                        quality: e.target.value as ChordQuality,
                      })
                    }
                    className="bg-[#0D0E12] border border-[#323848] rounded px-1.5 py-0.5 font-mono-num text-xs text-[#F1F3F9] focus:outline-none"
                  >
                    {CHORD_QUALITIES.map((q) => (
                      <option key={q.value} value={q.value}>
                        {q.label} ({q.suffix || 'maj'})
                      </option>
                    ))}
                  </select>
                </label>

                {/* Slash Bass */}
                <label className="flex items-center gap-1 text-[11px] text-[#8C95A8]">
                  转位/低音
                  <select
                    value={editingSlot.bass ?? ''}
                    onChange={(e) =>
                      updateSlot(editingSlot.id, {
                        bass: e.target.value ? (e.target.value as NoteName) : undefined,
                      })
                    }
                    className="bg-[#0D0E12] border border-[#323848] rounded px-1.5 py-0.5 font-mono-num text-xs text-[#F1F3F9] focus:outline-none"
                  >
                    <option value="">默认根音</option>
                    {NOTE_NAMES.map((n) => (
                      <option key={n} value={n}>
                        /{displayNoteName(n, preferFlats)}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Beats */}
                <div className="flex items-center gap-1 text-[11px] text-[#8C95A8]">
                  时值
                  <div className="flex items-center bg-[#0D0E12] border border-[#323848] rounded p-0.5">
                    {[4, 2].map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => updateSlot(editingSlot.id, { beats: b })}
                        className={`px-1.5 py-0.5 rounded font-mono-num text-[11px] ${
                          editingSlot.beats === b
                            ? 'bg-[#7C8CF8]/25 text-[#C7D2FE]'
                            : 'text-[#7B8396]'
                        }`}
                      >
                        {b}拍
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => duplicateSlot(editingSlot)}
                  className="px-2 py-1 rounded text-[11px] text-[#B8C0D2] hover:bg-[#262B3A] flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  复制
                </button>
                <button
                  type="button"
                  onClick={() => deleteSlot(editingSlot.id)}
                  className="px-2 py-1 rounded text-[11px] text-[#FCA5A5] hover:bg-[#7F1D1D]/30 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  删除
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSlotId(null)}
                  className="p-1 rounded text-[#8C95A8] hover:text-white hover:bg-[#262B3A]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Interactive Draggable Chord Track */}
          <div className="flex items-stretch gap-2 overflow-x-auto pb-1 w-full min-w-0 max-w-full">
            {chords.map((slot, idx) => {
              const isCurrent = isPlaying && activeChordIndex === idx;
              const isSelected = editingSlotId === slot.id;
              const isDropTarget = dragOverIdx === idx && dragIdx !== null && dragIdx !== idx;
              const label = formatChordSlot(slot, transpose, preferFlats);

              return (
                <div
                  key={slot.id}
                  draggable
                  onDragStart={(e) => {
                    setDragIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverIdx === idx) setDragOverIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx !== null && dragIdx !== idx) {
                      reorderChords(dragIdx, idx);
                    }
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  onClick={() => onAuditionChord(slot)}
                  className={`group relative rounded-xl border transition-all cursor-pointer flex flex-col justify-between p-2.5 shrink-0 ${
                    slot.beats === 2 ? 'w-24' : 'w-32'
                  } h-[76px] ${
                    isCurrent
                      ? 'bg-[#252018] border-[#E5A952] shadow-lg shadow-[#E5A952]/20 -translate-y-0.5'
                      : isSelected
                        ? 'bg-[#1D2130] border-[#7C8CF8]/70'
                        : isDropTarget
                          ? 'bg-[#1F2433] border-[#E5A952] border-dashed'
                          : 'bg-[#181B24] border-[#282D3B] hover:border-[#3A4256] hover:bg-[#1D212D]'
                  } ${dragIdx === idx ? 'opacity-40' : ''}`}
                >
                  {/* Active Play LED Strip */}
                  {isCurrent && (
                    <span className="absolute top-0 left-3 right-3 h-[2px] rounded-b-full bg-[#E5A952]" />
                  )}

                  <div className="flex items-center justify-between text-[10px] text-[#666E82]">
                    <div className="flex items-center gap-1">
                      <GripHorizontal className="w-3 h-3 cursor-grab text-[#4F5669] group-hover:text-[#8C95A8]" />
                      <span className="font-mono-num">{idx + 1}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="font-mono-num text-[9px] px-1 rounded bg-[#101218] text-[#8C95A8]">
                        {slot.beats}拍
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingSlotId(isSelected ? null : slot.id);
                        }}
                        title="调整和弦根音/性质/转位"
                        className={`p-0.5 rounded transition-colors ${
                          isSelected
                            ? 'text-[#A5B4FC] bg-[#7C8CF8]/20'
                            : 'text-[#6E768A] hover:text-[#E8EAF0] hover:bg-[#2A2F3D]'
                        }`}
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div
                    className={`font-mono-num text-lg font-semibold tracking-tight truncate ${
                      isCurrent ? 'text-[#F6D08A]' : 'text-[#ECEEF4]'
                    }`}
                  >
                    {label}
                  </div>
                </div>
              );
            })}

            {/* Add Chord Card */}
            <button
              type="button"
              onClick={addChordSlot}
              className="w-24 h-[76px] shrink-0 rounded-xl border border-dashed border-[#2E3445] hover:border-[#7C8CF8]/55 hover:bg-[#191D28] text-[#7B8396] hover:text-[#C7D2FE] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="text-[11px]">添加和弦</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
