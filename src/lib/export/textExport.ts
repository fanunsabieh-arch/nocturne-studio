import { saveAs } from 'file-saver';
import {
  createId,
  type LyricLine,
  type SongProject,
} from '../../types/song';
import {
  displayNoteName,
  formatChordSlot,
  shouldUseFlats,
  transposeNote,
} from '../audio/chords';

function formatLineChords(line: LyricLine): string {
  const inlineChords = line.tokens
    .filter((t) => t.chord)
    .map((t) => `[${t.chord}]`);
  if (line.chord) {
    return `[${line.chord}] ${line.text}`;
  }
  if (inlineChords.length > 0) {
    return line.tokens
      .map((t) => (t.chord ? `[${t.chord}]${t.surface}` : t.surface))
      .join('');
  }
  return line.text;
}

/**
 * Generates clean, DAW / collaborator-ready plain text with standard [Section] tags.
 */
export function buildPlainTextLyrics(
  song: SongProject,
  options: { includeChords?: boolean; includeHeader?: boolean } = {},
): string {
  const { includeChords = false, includeHeader = false } = options;
  const blocks: string[] = [];

  if (includeHeader) {
    const useFlats = shouldUseFlats(song.musicalKey, song.transpose);
    const effectiveKey = displayNoteName(
      transposeNote(song.musicalKey, song.transpose),
      useFlats,
    );
    const keyLabel = `${effectiveKey}${song.keyMode === 'minor' ? 'm' : ''}`;
    const chordSummary = song.chords
      .map((c) => formatChordSlot(c, song.transpose, useFlats))
      .join(' | ');
    blocks.push(
      `${song.title}\nKey: ${keyLabel}  BPM: ${song.bpm}${chordSummary ? `\nChords: ${chordSummary}` : ''}`,
    );
  }

  for (const section of song.sections) {
    const lines = section.lines
      .filter((l) => l.text.trim().length > 0)
      .map((l) => (includeChords ? formatLineChords(l) : l.text));
    blocks.push(`[${section.label}]\n${lines.join('\n')}`);
  }

  return blocks.join('\n\n').trim();
}

export interface SongBackupPayload {
  format: 'nocturne-lyric-studio';
  version: 1;
  exportedAt: string;
  song: SongProject;
}

export interface SongBundleBackupPayload {
  format: 'nocturne-lyric-studio-bundle';
  version: 1;
  exportedAt: string;
  songs: SongProject[];
}

export function exportSongAsJson(song: SongProject): void {
  const payload: SongBackupPayload = {
    format: 'nocturne-lyric-studio',
    version: 1,
    exportedAt: new Date().toISOString(),
    song,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = (song.title || 'untitled').replace(/[\\/:*?"<>|]/g, '_');
  saveAs(blob, `${safeName}.lyric-studio.json`);
}

export function exportAllSongsAsJson(songs: SongProject[]): void {
  const payload: SongBundleBackupPayload = {
    format: 'nocturne-lyric-studio-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    songs,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const dateStamp = new Date().toISOString().slice(0, 10);
  saveAs(blob, `nocturne-all-songs-${dateStamp}.json`);
}

function normalizeSongCandidate(
  candidate: Partial<SongProject>,
  preserveId: boolean,
): SongProject {
  if (!candidate || typeof candidate.title !== 'string' || !Array.isArray(candidate.sections)) {
    throw new Error('无效的工程 JSON 文件格式：缺少歌曲标题或段落结构。');
  }

  const now = Date.now();
  return {
    id: preserveId && typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id
      : createId('song'),
    title: candidate.title || '导入的工程',
    language:
      candidate.language === 'ko' || candidate.language === 'zh-en'
        ? candidate.language
        : 'ja',
    rubyMode: candidate.rubyMode === 'romaji' ? 'romaji' : 'hiragana',
    bpm:
      typeof candidate.bpm === 'number' && candidate.bpm >= 40 && candidate.bpm <= 240
        ? candidate.bpm
        : 100,
    musicalKey: candidate.musicalKey || 'C',
    keyMode: candidate.keyMode === 'minor' ? 'minor' : 'major',
    transpose:
      typeof candidate.transpose === 'number'
        ? Math.max(-6, Math.min(6, candidate.transpose))
        : 0,
    sections: candidate.sections.map((sec) => ({
      id: preserveId && sec.id ? sec.id : createId('sec'),
      type: sec.type || 'Custom',
      label: sec.label || 'Section',
      collapsed: Boolean(sec.collapsed),
      lines: Array.isArray(sec.lines)
        ? sec.lines.map((line) => ({
            id: preserveId && line.id ? line.id : createId('line'),
            text: typeof line.text === 'string' ? line.text : '',
            chord: typeof line.chord === 'string' ? line.chord : undefined,
            annotation: typeof line.annotation === 'string' ? line.annotation : '',
            tokens: Array.isArray(line.tokens)
              ? line.tokens.map((tok) => ({
                  id: preserveId && tok.id ? tok.id : createId('tok'),
                  surface: String(tok.surface ?? ''),
                  reading: String(tok.reading ?? ''),
                  hiragana: tok.hiragana,
                  romaji: tok.romaji,
                  locked: Boolean(tok.locked),
                  chord: tok.chord,
                }))
              : [],
          }))
        : [],
    })),
    chords: Array.isArray(candidate.chords)
      ? candidate.chords.map((ch) => ({
          id: preserveId && ch.id ? ch.id : createId('ch'),
          root: ch.root || 'C',
          quality: ch.quality || 'maj',
          bass: ch.bass,
          beats: ch.beats === 2 ? 2 : 4,
        }))
      : [],
    scratchNotes: Array.isArray(candidate.scratchNotes)
      ? candidate.scratchNotes.map((n) => ({
          id: preserveId && n.id ? n.id : createId('note'),
          content: String(n.content ?? ''),
          tag: String(n.tag ?? '灵感'),
          createdAt: typeof n.createdAt === 'number' ? n.createdAt : now,
        }))
      : [],
    createdAt: typeof candidate.createdAt === 'number' ? candidate.createdAt : now,
    updatedAt: typeof candidate.updatedAt === 'number' ? candidate.updatedAt : now,
  };
}

export interface ParsedImportResult {
  isBundle: boolean;
  songs: SongProject[];
}

export function parseImportedJson(rawText: string): ParsedImportResult {
  const parsed = JSON.parse(rawText) as Partial<SongBundleBackupPayload> &
    Partial<SongBackupPayload> &
    Partial<SongProject>;

  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.songs)) {
    const normalized = parsed.songs.map((s) => normalizeSongCandidate(s, true));
    if (normalized.length === 0) {
      throw new Error('备份包中不包含任何歌曲工程。');
    }
    return { isBundle: true, songs: normalized };
  }

  const singleCandidate: Partial<SongProject> | undefined =
    parsed && typeof parsed === 'object' && 'song' in parsed && parsed.song
      ? parsed.song
      : parsed;

  return {
    isBundle: false,
    songs: [normalizeSongCandidate(singleCandidate as Partial<SongProject>, false)],
  };
}
