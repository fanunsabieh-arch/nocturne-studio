import { toHiragana } from 'wanakana';
import type { LyricLine, RhymeVowel, SongLanguage } from '../../types/song';
import { decomposeHangul, isHangulSyllable } from './korean';

export interface RhymeMeta {
  vowel: RhymeVowel;
  label: string;
  bg: string;
  border: string;
  text: string;
}

export const RHYME_STYLES: Record<RhymeVowel, RhymeMeta> = {
  a: {
    vowel: 'a',
    label: 'A',
    bg: 'rgba(239, 108, 128, 0.16)',
    border: 'rgba(239, 108, 128, 0.35)',
    text: '#F3A6B2',
  },
  i: {
    vowel: 'i',
    label: 'I',
    bg: 'rgba(96, 165, 250, 0.16)',
    border: 'rgba(96, 165, 250, 0.35)',
    text: '#93C5FD',
  },
  u: {
    vowel: 'u',
    label: 'U',
    bg: 'rgba(167, 139, 250, 0.16)',
    border: 'rgba(167, 139, 250, 0.35)',
    text: '#C4B5FD',
  },
  e: {
    vowel: 'e',
    label: 'E',
    bg: 'rgba(74, 222, 128, 0.14)',
    border: 'rgba(74, 222, 128, 0.32)',
    text: '#86EFAC',
  },
  o: {
    vowel: 'o',
    label: 'O',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.35)',
    text: '#FCD34D',
  },
};

const HIRAGANA_VOWEL_MAP: Record<string, RhymeVowel> = {
  あ: 'a', か: 'a', が: 'a', さ: 'a', ざ: 'a', た: 'a', だ: 'a', な: 'a', は: 'a', ば: 'a', ぱ: 'a', ま: 'a', や: 'a', ら: 'a', わ: 'a', ぁ: 'a', ゃ: 'a', ゎ: 'a',
  い: 'i', き: 'i', ぎ: 'i', し: 'i', じ: 'i', ち: 'i', ぢ: 'i', に: 'i', ひ: 'i', び: 'i', ぴ: 'i', み: 'i', り: 'i', ゐ: 'i', ぃ: 'i',
  う: 'u', く: 'u', ぐ: 'u', す: 'u', ず: 'u', つ: 'u', づ: 'u', ぬ: 'u', ふ: 'u', ぶ: 'u', ぷ: 'u', む: 'u', ゆ: 'u', る: 'u', ゔ: 'u', ぅ: 'u', ゅ: 'u',
  え: 'e', け: 'e', げ: 'e', せ: 'e', ぜ: 'e', て: 'e', で: 'e', ね: 'e', へ: 'e', べ: 'e', ぺ: 'e', め: 'e', れ: 'e', ゑ: 'e', ぇ: 'e',
  お: 'o', こ: 'o', ご: 'o', そ: 'o', ぞ: 'o', と: 'o', ど: 'o', の: 'o', ほ: 'o', ぼ: 'o', ぽ: 'o', も: 'o', よ: 'o', ろ: 'o', を: 'o', ぉ: 'o', ょ: 'o',
};

const KOREAN_MEDIAL_TO_VOWEL: Record<string, RhymeVowel> = {
  ㅏ: 'a', ㅑ: 'a', ㅘ: 'a',
  ㅣ: 'i', ㅢ: 'i', ㅟ: 'i',
  ㅜ: 'u', ㅠ: 'u', ㅡ: 'u',
  ㅔ: 'e', ㅐ: 'e', ㅖ: 'e', ㅒ: 'e', ㅞ: 'e', ㅙ: 'e',
  ㅗ: 'o', ㅛ: 'o', ㅓ: 'o', ㅕ: 'o', ㅝ: 'o', ㅚ: 'o',
};

function vowelFromKanaString(raw: string): RhymeVowel | null {
  const hira = toHiragana(raw, { passRomaji: true });
  for (let i = hira.length - 1; i >= 0; i--) {
    const ch = hira[i];
    if (ch === 'ー' || ch === 'ん' || ch === 'っ') {
      // Inherit the vowel immediately preceding prolonged mark / moraic nasal / sokuon
      continue;
    }
    const v = HIRAGANA_VOWEL_MAP[ch];
    if (v) return v;
  }
  return null;
}

function vowelFromEnglishWord(word: string): RhymeVowel | null {
  const lower = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!lower) return null;

  // Common silent-e handling (e.g. "time" -> i, "love" -> o, "blue" -> u, "make" -> a)
  const trimmed = lower.length > 2 && lower.endsWith('e') && !/[aeiou]e$/.test(lower)
    ? lower.slice(0, -1)
    : lower;

  // Check from the end for the last vowel character
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch === 'a' || ch === 'i' || ch === 'u' || ch === 'e' || ch === 'o') {
      return ch;
    }
    if (ch === 'y' && i > 0) {
      return 'i';
    }
  }
  return null;
}

function vowelFromKoreanString(str: string): RhymeVowel | null {
  for (let i = str.length - 1; i >= 0; i--) {
    const ch = str[i];
    if (isHangulSyllable(ch)) {
      const dec = decomposeHangul(ch);
      if (dec && KOREAN_MEDIAL_TO_VOWEL[dec.med]) {
        return KOREAN_MEDIAL_TO_VOWEL[dec.med];
      }
    }
  }
  return null;
}

/**
 * Extract the trailing phonological vowel (a / i / u / e / o) from a lyric line
 * for rhyme distribution visualization.
 */
export function extractLineRhymeVowel(line: LyricLine, language: SongLanguage): RhymeVowel | null {
  const text = (line.text || '').trim();
  if (!text) return null;

  // Try token-aware resolution first (respects Japanese kanji readings & user locked readings!)
  if (line.tokens.length > 0) {
    for (let i = line.tokens.length - 1; i >= 0; i--) {
      const tok = line.tokens[i];
      const cleanedSurface = tok.surface.replace(/[\s\p{P}\p{S}]/gu, '');
      if (!cleanedSurface) continue;

      if (language === 'ja') {
        const source = (tok.locked && tok.reading) ? tok.reading : (tok.hiragana || tok.reading || cleanedSurface);
        const kanaV = vowelFromKanaString(source);
        if (kanaV) return kanaV;
        const engV = vowelFromEnglishWord(source);
        if (engV) return engV;
      } else if (language === 'ko') {
        if (tok.locked && tok.reading) {
          const engV = vowelFromEnglishWord(tok.reading);
          if (engV) return engV;
        }
        const koV = vowelFromKoreanString(cleanedSurface);
        if (koV) return koV;
        const engV = vowelFromEnglishWord(cleanedSurface);
        if (engV) return engV;
      } else {
        if (tok.reading) {
          const engV = vowelFromEnglishWord(tok.reading);
          if (engV) return engV;
        }
        const kanaV = vowelFromKanaString(cleanedSurface);
        if (kanaV) return kanaV;
        const koV = vowelFromKoreanString(cleanedSurface);
        if (koV) return koV;
        const engV = vowelFromEnglishWord(cleanedSurface);
        if (engV) return engV;
      }
    }
  }

  // Fallback directly on raw text
  const cleaned = text.replace(/[\s\p{P}\p{S}]+$/gu, '');
  if (!cleaned) return null;

  const koV = vowelFromKoreanString(cleaned);
  if (language === 'ko' && koV) return koV;

  const kanaV = vowelFromKanaString(cleaned);
  if (kanaV) return kanaV;

  if (koV) return koV;

  const engMatch = cleaned.match(/[A-Za-z]+$/);
  if (engMatch) {
    return vowelFromEnglishWord(engMatch[0]);
  }

  return null;
}
