import {
  CHORD_QUALITIES,
  NOTE_NAMES,
  createId,
  type ChordQuality,
  type ChordSlot,
  type NoteName,
} from '../../types/song';

const FLAT_LABELS: Record<NoteName, string> = {
  C: 'C',
  'C#': 'Db',
  D: 'D',
  'D#': 'Eb',
  E: 'E',
  F: 'F',
  'F#': 'Gb',
  G: 'G',
  'G#': 'Ab',
  A: 'A',
  'A#': 'Bb',
  B: 'B',
};

const FLAT_KEYS = new Set<NoteName>(['F', 'A#', 'D#', 'G#', 'C#']);

export function noteToIndex(note: NoteName): number {
  const idx = NOTE_NAMES.indexOf(note);
  return idx >= 0 ? idx : 0;
}

export function transposeNote(note: NoteName, semitones: number): NoteName {
  const idx = (noteToIndex(note) + semitones % 12 + 12) % 12;
  return NOTE_NAMES[idx];
}

export function shouldUseFlats(key: NoteName, transpose = 0): boolean {
  const effectiveKey = transposeNote(key, transpose);
  return FLAT_KEYS.has(effectiveKey);
}

export function displayNoteName(note: NoteName, preferFlats = false): string {
  return preferFlats ? FLAT_LABELS[note] : note;
}

export function getQualitySuffix(quality: ChordQuality): string {
  return CHORD_QUALITIES.find((q) => q.value === quality)?.suffix ?? '';
}

export function formatChordSlot(
  slot: ChordSlot,
  transpose = 0,
  preferFlats = false,
): string {
  const root = displayNoteName(transposeNote(slot.root, transpose), preferFlats);
  const suffix = getQualitySuffix(slot.quality);
  const bass = slot.bass
    ? `/${displayNoteName(transposeNote(slot.bass, transpose), preferFlats)}`
    : '';
  return `${root}${suffix}${bass}`;
}

const QUALITY_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  add9: [0, 4, 7, 14],
  m7b5: [0, 3, 6, 10],
  '6': [0, 4, 7, 9],
};

function midiToNoteName(midi: number): string {
  const pitch = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${pitch}${octave}`;
}

export interface ChordVoicing {
  bass: string;
  upper: string[];
  all: string[];
}

/**
 * Generates a warm, voice-led studio voicing:
 * - Bass note sits comfortably in octave 2 (E2..D#3)
 * - Upper chord tones fold into the warm mid-register (E3..A4) to prevent harsh octave jumps
 */
export function getChordVoicing(slot: ChordSlot, transpose = 0): ChordVoicing {
  const rootSemi = noteToIndex(transposeNote(slot.root, transpose));
  const bassSemi = slot.bass
    ? noteToIndex(transposeNote(slot.bass, transpose))
    : rootSemi;

  // Bass MIDI in comfortable low-mid range (40 = E2 to 51 = D#3)
  let bassMidi = 36 + bassSemi;
  if (bassMidi < 40) bassMidi += 12;

  const intervals = QUALITY_INTERVALS[slot.quality] ?? QUALITY_INTERVALS.maj;
  const upperMidis: number[] = intervals.map((interval) => {
    let midi = 60 + rootSemi + interval;
    // Keep chord voicing centered in warm E3 (52) .. A4 (69) window
    while (midi > 69) midi -= 12;
    while (midi < 52) midi += 12;
    return midi;
  });

  // Sort ascending and deduplicate
  const sortedUpper = Array.from(new Set(upperMidis)).sort((a, b) => a - b);

  // Add subtle open fifth/root doubling if triad is sparse
  const bass = midiToNoteName(bassMidi);
  const upper = sortedUpper.map(midiToNoteName);

  return {
    bass,
    upper,
    all: [bass, ...upper],
  };
}

export interface ChordPresetDefinition {
  id: string;
  name: string;
  subtitle: string;
  roman: string;
  build: (key: NoteName) => ChordSlot[];
}

function deg(
  key: NoteName,
  semitoneOffset: number,
  quality: ChordQuality,
  beats = 4,
  bassOffset?: number,
): ChordSlot {
  return {
    id: createId('ch'),
    root: transposeNote(key, semitoneOffset),
    quality,
    bass: bassOffset !== undefined ? transposeNote(key, bassOffset) : undefined,
    beats,
  };
}

export const CHORD_PRESETS: ChordPresetDefinition[] = [
  {
    id: '4536',
    name: '4536 王道',
    subtitle: 'J-Pop / 华语黄金进行',
    roman: 'IV - V - IIIm - VIm',
    build: (key) => [
      deg(key, 5, 'maj7', 4),
      deg(key, 7, '7', 4),
      deg(key, 4, 'm7', 4),
      deg(key, 9, 'm7', 4),
    ],
  },
  {
    id: 'marunouchi',
    name: '丸之内进行',
    subtitle: 'Just the Two of Us / 都会律动',
    roman: 'IVmaj7 - III7 - VIm7 - Vm7 I7',
    build: (key) => [
      deg(key, 5, 'maj7', 4),
      deg(key, 4, '7', 4),
      deg(key, 9, 'm7', 4),
      deg(key, 7, 'm7', 2),
      deg(key, 0, '7', 2),
    ],
  },
  {
    id: '456',
    name: '456 推进',
    subtitle: '情绪爬升 / 副歌常用',
    roman: 'IV - V - VIm - I/V',
    build: (key) => [
      deg(key, 5, 'maj7', 4),
      deg(key, 7, 'maj', 4),
      deg(key, 9, 'm7', 4),
      deg(key, 0, 'maj', 4, 7),
    ],
  },
  {
    id: '1645',
    name: '1645 经典',
    subtitle: '流行叙事 / 抒情通用',
    roman: 'I - VIm - IV - V',
    build: (key) => [
      deg(key, 0, 'maj', 4),
      deg(key, 9, 'm7', 4),
      deg(key, 5, 'maj7', 4),
      deg(key, 7, '7', 4),
    ],
  },
  {
    id: '251',
    name: '251 爵士',
    subtitle: 'City Pop / 浪漫收束',
    roman: 'IIm7 - V7 - Imaj7 - VI7',
    build: (key) => [
      deg(key, 2, 'm7', 4),
      deg(key, 7, '7', 4),
      deg(key, 0, 'maj7', 4),
      deg(key, 9, '7', 4),
    ],
  },
  {
    id: 'komuro',
    name: '小室进行',
    subtitle: '日系疾走 / 深夜电音',
    roman: 'VIm - IV - V - I',
    build: (key) => [
      deg(key, 9, 'm', 4),
      deg(key, 5, 'maj', 4),
      deg(key, 7, 'maj', 4),
      deg(key, 0, 'maj', 4),
    ],
  },
];
