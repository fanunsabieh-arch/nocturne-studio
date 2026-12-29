import { toHiragana } from 'wanakana';
import type { LyricLine, SongLanguage } from '../../types/song';

// Small yoon / digraph modifiers that combine with preceding kana into 1 mora
const SMALL_YOON_RE = /[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]/;
const KANA_CHAR_RE = /[\u3041-\u3096\u30A1-\u30FAー]/;
const HANGUL_CHAR_RE = /[\uAC00-\uD7A3]/;
const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

/**
 * Count Japanese morae accurately:
 * - Sokuon (っ/ッ) = 1 mora
 * - Long vowel mark (ー) = 1 mora
 * - Moraic nasal (ん/ン) = 1 mora
 * - Yoon combinations (きゃ, しょ, ティ, ファ) = 1 mora total
 */
export function countJapaneseMora(kanaText: string): number {
  if (!kanaText) return 0;
  let count = 0;
  let prevWasKana = false;

  for (const ch of kanaText) {
    if (KANA_CHAR_RE.test(ch)) {
      // Sokuon っ/ッ is NOT in SMALL_YOON_RE, so it always counts as 1 mora
      if (SMALL_YOON_RE.test(ch) && prevWasKana) {
        // Combines with previous kana into a single mora
        continue;
      }
      count += 1;
      prevWasKana = true;
    } else {
      prevWasKana = false;
    }
  }
  return count;
}

/**
 * Heuristic English syllable counter for loanwords / mixed lyrics.
 */
export function countEnglishSyllables(text: string): number {
  const words = text.toLowerCase().match(/[a-z]+/g);
  if (!words) return 0;

  let total = 0;
  for (const raw of words) {
    if (raw.length <= 3) {
      total += 1;
      continue;
    }
    const cleaned = raw.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const vowelGroups = cleaned.match(/[aeiouy]{1,2}/g);
    total += Math.max(1, vowelGroups ? vowelGroups.length : 1);
  }
  return total;
}

export interface LineMetrics {
  chars: number;
  mora: number;
  unitLabel: string;
}

export function computeLineMetrics(line: LyricLine, language: SongLanguage): LineMetrics {
  const rawText = line.text || '';
  // Visible characters excluding whitespace and common punctuation
  const stripped = rawText.replace(/[\s\p{P}\p{S}]/gu, '');
  const chars = stripped.length;

  if (!rawText.trim()) {
    return { chars: 0, mora: 0, unitLabel: language === 'ja' ? '拍' : '音节' };
  }

  if (language === 'ja') {
    let mora = 0;
    if (line.tokens.length > 0) {
      for (const tok of line.tokens) {
        const surface = tok.surface;
        if (!surface.trim()) continue;

        // If user locked a custom reading, honor it for Mora calculation
        if (tok.locked && tok.reading.trim()) {
          const reading = tok.reading.trim();
          const asKana = /[\u3040-\u30FF]/.test(reading)
            ? reading
            : /^[A-Za-z\s'-]+$/.test(reading)
              ? toHiragana(reading)
              : reading;
          const m = countJapaneseMora(asKana);
          mora += m > 0 ? m : countEnglishSyllables(reading);
          continue;
        }

        if (tok.hiragana && KANA_CHAR_RE.test(tok.hiragana)) {
          mora += countJapaneseMora(tok.hiragana);
        } else if (KANA_CHAR_RE.test(surface)) {
          mora += countJapaneseMora(surface);
        } else if (/[A-Za-z]/.test(surface)) {
          mora += countEnglishSyllables(surface);
        } else {
          // Fallback before morphological dictionary finishes loading
          let fallback = 0;
          for (const ch of surface) {
            if (CJK_CHAR_RE.test(ch) || HANGUL_CHAR_RE.test(ch)) fallback += 1;
          }
          mora += fallback;
        }
      }
    } else {
      mora += countJapaneseMora(rawText);
      mora += countEnglishSyllables(rawText);
      for (const ch of rawText) {
        if (CJK_CHAR_RE.test(ch)) mora += 1;
      }
    }
    return { chars, mora, unitLabel: '拍' };
  }

  if (language === 'ko') {
    let syllables = 0;
    for (const ch of rawText) {
      if (HANGUL_CHAR_RE.test(ch)) syllables += 1;
      else if (CJK_CHAR_RE.test(ch)) syllables += 1;
    }
    syllables += countEnglishSyllables(rawText);
    return { chars, mora: syllables, unitLabel: '拍' };
  }

  // zh-en mixed mode
  let beats = 0;
  for (const ch of rawText) {
    if (CJK_CHAR_RE.test(ch) || HANGUL_CHAR_RE.test(ch)) {
      beats += 1;
    }
  }
  beats += countJapaneseMora(rawText);
  beats += countEnglishSyllables(rawText);
  return { chars, mora: beats, unitLabel: '拍' };
}
