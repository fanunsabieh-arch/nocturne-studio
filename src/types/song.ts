export type SongLanguage = 'ja' | 'ko' | 'zh-en';
export type RubyMode = 'hiragana' | 'romaji';

export type NoteName =
  | 'C'
  | 'C#'
  | 'D'
  | 'D#'
  | 'E'
  | 'F'
  | 'F#'
  | 'G'
  | 'G#'
  | 'A'
  | 'A#'
  | 'B';

export type ChordQuality =
  | 'maj'
  | 'm'
  | '7'
  | 'maj7'
  | 'm7'
  | 'sus4'
  | 'dim'
  | 'add9'
  | 'm7b5'
  | '6';

export type SectionType =
  | 'Intro'
  | 'Verse'
  | 'Pre-Chorus'
  | 'Chorus'
  | 'Bridge'
  | 'Outro'
  | 'Custom';

export interface LyricToken {
  id: string;
  surface: string;
  reading: string;
  hiragana?: string;
  romaji?: string;
  locked: boolean;
  chord?: string;
}

export interface LyricLine {
  id: string;
  text: string;
  tokens: LyricToken[];
  chord?: string;
  annotation: string;
}

export interface LyricSection {
  id: string;
  type: SectionType;
  label: string;
  collapsed: boolean;
  lines: LyricLine[];
}

export interface ChordSlot {
  id: string;
  root: NoteName;
  quality: ChordQuality;
  bass?: NoteName;
  beats: number; // 2 or 4 beats
}

export interface ScratchNote {
  id: string;
  content: string;
  tag: string;
  createdAt: number;
}

export interface SongProject {
  id: string;
  title: string;
  language: SongLanguage;
  rubyMode: RubyMode;
  bpm: number;
  musicalKey: NoteName;
  keyMode: 'major' | 'minor';
  transpose: number; // -6 to +6 semitones
  sections: LyricSection[];
  chords: ChordSlot[];
  scratchNotes: ScratchNote[];
  /** Optimistic concurrency version tracked by Cloudflare D1 & Muse API */
  version?: number;
  /** Marked true by external minimalist Muse API inserts until local JA/KO ruby annotation finishes */
  needs_annotation?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SectionRecording {
  id: string;
  songId: string;
  sectionId: string;
  blob: Blob;
  mimeType: string;
  durationSec: number;
  createdAt: number;
}

export interface ViewToggles {
  showRuby: boolean;
  showAnnotation: boolean;
  showRhyme: boolean;
  showChords: boolean;
}

export interface DocxExportOptions {
  includeMeta: boolean;
  includeSections: boolean;
  includeRuby: boolean;
  includeChords: boolean;
  includeAnnotations: boolean;
}

export type SynthPreset = 'epiano' | 'pluck' | 'pad';
export type RhythmPattern = 'pad' | 'strum' | 'arpeggio' | 'groove';
export type DrumMode = 'off' | 'metronome' | 'beat';

export type RhymeVowel = 'a' | 'i' | 'u' | 'e' | 'o';

export const NOTE_NAMES: NoteName[] = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

export const CHORD_QUALITIES: { value: ChordQuality; label: string; suffix: string }[] = [
  { value: 'maj', label: 'Major', suffix: '' },
  { value: 'm', label: 'Minor', suffix: 'm' },
  { value: '7', label: 'Dom 7', suffix: '7' },
  { value: 'maj7', label: 'Maj 7', suffix: 'maj7' },
  { value: 'm7', label: 'Min 7', suffix: 'm7' },
  { value: 'sus4', label: 'Sus 4', suffix: 'sus4' },
  { value: 'add9', label: 'Add 9', suffix: 'add9' },
  { value: 'dim', label: 'Dim', suffix: 'dim' },
  { value: 'm7b5', label: 'Half-Dim', suffix: 'm7b5' },
  { value: '6', label: '6th', suffix: '6' },
];

export const SECTION_PRESETS: { type: SectionType; defaultLabel: string; color: string }[] = [
  { type: 'Intro', defaultLabel: 'Intro', color: '#818CF8' },
  { type: 'Verse', defaultLabel: 'Verse', color: '#60A5FA' },
  { type: 'Pre-Chorus', defaultLabel: 'Pre-Chorus', color: '#C084FC' },
  { type: 'Chorus', defaultLabel: 'Chorus', color: '#E5A952' },
  { type: 'Bridge', defaultLabel: 'Bridge', color: '#34D399' },
  { type: 'Outro', defaultLabel: 'Outro', color: '#94A3B8' },
  { type: 'Custom', defaultLabel: 'Custom', color: '#F472B6' },
];

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
