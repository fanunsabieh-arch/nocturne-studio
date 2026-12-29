import {
  createId,
  type LyricLine,
  type LyricToken,
  type RubyMode,
  type SongLanguage,
  type SongProject,
} from '../../types/song';
import { loadJapaneseTokenizer, tokenizeJapaneseWithTokenizer } from './japanese';
import { tokenizeKoreanLine } from './korean';

interface SavedTokenMeta {
  reading: string;
  hiragana?: string;
  romaji?: string;
  locked: boolean;
  chord?: string;
}

/**
 * Reconciles freshly generated tokens with previously existing tokens so that:
 * 1. Every user-edited `locked: true` reading is NEVER overwritten on re-annotation.
 * 2. Any inline `chord` mounted on a token is also preserved.
 */
function reconcileTokens(
  freshTokens: LyricToken[],
  previousTokens: LyricToken[],
): LyricToken[] {
  if (previousTokens.length === 0) return freshTokens;

  // Map by (surface, occurrenceIndex) for exact positional preservation
  const exactMap = new Map<string, SavedTokenMeta>();
  // Fallback queue by surface in case text before this token shifted slightly
  const surfaceQueues = new Map<string, SavedTokenMeta[]>();
  const prevOccCount = new Map<string, number>();

  for (const prev of previousTokens) {
    const occ = prevOccCount.get(prev.surface) ?? 0;
    prevOccCount.set(prev.surface, occ + 1);

    if (prev.locked || prev.chord) {
      const meta: SavedTokenMeta = {
        reading: prev.reading,
        hiragana: prev.hiragana,
        romaji: prev.romaji,
        locked: prev.locked,
        chord: prev.chord,
      };
      exactMap.set(`${prev.surface}@@${occ}`, meta);
      const q = surfaceQueues.get(prev.surface) ?? [];
      q.push(meta);
      surfaceQueues.set(prev.surface, q);
    }
  }

  const usedExact = new Set<string>();
  const freshOccCount = new Map<string, number>();

  return freshTokens.map((tok) => {
    const occ = freshOccCount.get(tok.surface) ?? 0;
    freshOccCount.set(tok.surface, occ + 1);

    const exactKey = `${tok.surface}@@${occ}`;
    let matched = exactMap.get(exactKey);
    if (matched) {
      usedExact.add(exactKey);
    } else {
      const q = surfaceQueues.get(tok.surface);
      if (q && q.length > 0) {
        // Consume next unused locked/chorded meta with same surface
        matched = q.shift();
      }
    }

    if (!matched) return tok;

    return {
      ...tok,
      reading: matched.locked ? matched.reading : tok.reading,
      locked: matched.locked,
      chord: matched.chord ?? tok.chord,
    };
  });
}

function tokenizeGenericLine(text: string): LyricToken[] {
  if (!text) return [];
  const regex = /[\u4E00-\u9FFF\u3400-\u4DBF]|[A-Za-z0-9']+|\s+|[^\u4E00-\u9FFF\u3400-\u4DBFA-Za-z0-9'\s]+/g;
  const matches = text.match(regex) || [];
  return matches.map((surface) => ({
    id: createId('tok'),
    surface,
    reading: '',
    locked: false,
  }));
}

export async function annotateLyricLine(
  line: LyricLine,
  language: SongLanguage,
  rubyMode: RubyMode,
): Promise<LyricLine> {
  if (!line.text.trim()) {
    return { ...line, tokens: [] };
  }

  let freshTokens: LyricToken[] = [];

  if (language === 'ja') {
    const tokenizer = await loadJapaneseTokenizer();
    const drafts = tokenizeJapaneseWithTokenizer(line.text, tokenizer);
    freshTokens = drafts.map((d) => ({
      id: createId('tok'),
      surface: d.surface,
      hiragana: d.hiragana,
      romaji: d.romaji,
      reading:
        rubyMode === 'hiragana'
          ? d.needsHiraganaRuby
            ? d.hiragana
            : ''
          : d.needsRomajiRuby
            ? d.romaji
            : '',
      locked: false,
    }));
  } else if (language === 'ko') {
    const drafts = tokenizeKoreanLine(line.text);
    freshTokens = drafts.map((d) => ({
      id: createId('tok'),
      surface: d.surface,
      romaji: d.romaji,
      reading: d.romaji,
      locked: false,
    }));
  } else {
    freshTokens = tokenizeGenericLine(line.text);
  }

  return {
    ...line,
    tokens: reconcileTokens(freshTokens, line.tokens),
  };
}

/**
 * Instantly switch Japanese Ruby display between Hiragana and Romaji
 * using cached readings, strictly keeping all `locked: true` tokens intact.
 */
export function switchRubyModePreservingLocked(
  song: SongProject,
  nextMode: RubyMode,
): SongProject {
  if (song.language !== 'ja') {
    return { ...song, rubyMode: nextMode };
  }

  const HAS_KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF々ヶヵ]/;
  const HAS_KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;

  return {
    ...song,
    rubyMode: nextMode,
    sections: song.sections.map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({
        ...line,
        tokens: line.tokens.map((tok) => {
          if (tok.locked) return tok;
          if (nextMode === 'hiragana') {
            return {
              ...tok,
              reading: HAS_KANJI_RE.test(tok.surface) && tok.hiragana ? tok.hiragana : '',
            };
          }
          return {
            ...tok,
            reading:
              (HAS_KANJI_RE.test(tok.surface) || HAS_KANA_RE.test(tok.surface)) && tok.romaji
                ? tok.romaji
                : '',
          };
        }),
      })),
    })),
  };
}

export async function annotateFullSong(song: SongProject): Promise<SongProject> {
  // Preload Japanese tokenizer once before looping
  if (song.language === 'ja') {
    await loadJapaneseTokenizer();
  }

  const nextSections = await Promise.all(
    song.sections.map(async (section) => ({
      ...section,
      lines: await Promise.all(
        section.lines.map((line) => annotateLyricLine(line, song.language, song.rubyMode)),
      ),
    })),
  );

  return {
    ...song,
    sections: nextSections,
    updatedAt: Date.now(),
  };
}
