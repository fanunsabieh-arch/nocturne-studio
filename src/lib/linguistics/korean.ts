/**
 * Pure TypeScript / ESM Korean Hangul Phonological Romanizer
 * Supports Revised Romanization with key Korean phonological rules:
 * - Palatalization (구개음화): 같이 -> ga-chi, 굳이 -> gu-ji
 * - Aspiration & ㅎ-coalescence/deletion (격음화/ㅎ탈락): 좋아 -> jo-a, 좋고 -> jo-ko, 축하 -> chu-ka
 * - Liaison / Resyllabification (연음): 한국어 -> han-gu-geo, 음악 -> eu-mak, 앉아 -> an-ja
 * - Coda Neutralization (받침 대표음): 값 -> gap, 닭 -> dak
 * - Nasalization (비음화): 학년 -> hang-nyeon, 국민 -> gung-min, 없는 -> eom-neun, 종로 -> jong-no, 독립 -> dong-nip
 * - Liquidization (유음화): 신라 -> sil-la, 설날 -> seol-lal
 */

const INITIALS = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
] as const;

const MEDIALS = [
  'ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ',
  'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ',
] as const;

const FINALS = [
  '', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ',
  'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
] as const;

const INITIAL_ROMAN: Record<string, string> = {
  ㄱ: 'g',
  ㄲ: 'kk',
  ㄴ: 'n',
  ㄷ: 'd',
  ㄸ: 'tt',
  ㄹ: 'r',
  ㅁ: 'm',
  ㅂ: 'b',
  ㅃ: 'pp',
  ㅅ: 's',
  ㅆ: 'ss',
  ㅇ: '',
  ㅈ: 'j',
  ㅉ: 'jj',
  ㅊ: 'ch',
  ㅋ: 'k',
  ㅌ: 't',
  ㅍ: 'p',
  ㅎ: 'h',
};

const MEDIAL_ROMAN: Record<string, string> = {
  ㅏ: 'a',
  ㅐ: 'ae',
  ㅑ: 'ya',
  ㅒ: 'yae',
  ㅓ: 'eo',
  ㅔ: 'e',
  ㅕ: 'yeo',
  ㅖ: 'ye',
  ㅗ: 'o',
  ㅘ: 'wa',
  ㅙ: 'wae',
  ㅚ: 'oe',
  ㅛ: 'yo',
  ㅜ: 'u',
  ㅝ: 'wo',
  ㅞ: 'we',
  ㅟ: 'wi',
  ㅠ: 'yu',
  ㅡ: 'eu',
  ㅢ: 'ui',
  ㅣ: 'i',
};

const FINAL_ROMAN: Record<string, string> = {
  '': '',
  ㄱ: 'k',
  ㄴ: 'n',
  ㄷ: 't',
  ㄹ: 'l',
  ㅁ: 'm',
  ㅂ: 'p',
  ㅇ: 'ng',
};

const DOUBLE_CODA_SPLIT: Record<string, [string, string]> = {
  ㄳ: ['ㄱ', 'ㅆ'],
  ㄵ: ['ㄴ', 'ㅈ'],
  ㄶ: ['ㄴ', 'ㅎ'],
  ㄺ: ['ㄹ', 'ㄱ'],
  ㄻ: ['ㄹ', 'ㅁ'],
  ㄼ: ['ㄹ', 'ㅂ'],
  ㄽ: ['ㄹ', 'ㅆ'],
  ㄾ: ['ㄹ', 'ㅌ'],
  ㄿ: ['ㄹ', 'ㅍ'],
  ㅀ: ['ㄹ', 'ㅎ'],
  ㅄ: ['ㅂ', 'ㅆ'],
};

interface Syllable {
  init: string;
  med: string;
  fin: string;
}

export function isHangulSyllable(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return code >= 0xac00 && code <= 0xd7a3;
}

export function decomposeHangul(ch: string): Syllable | null {
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return null;
  const offset = code - 0xac00;
  const initIdx = Math.floor(offset / 588);
  const medIdx = Math.floor((offset % 588) / 28);
  const finIdx = offset % 28;
  return {
    init: INITIALS[initIdx],
    med: MEDIALS[medIdx],
    fin: FINALS[finIdx],
  };
}

function neutralizeCoda(fin: string, nextInit?: string): string {
  if (!fin) return '';
  if (fin === 'ㄺ' && nextInit === 'ㄱ') return 'ㄹ'; // 맑고 -> 말꼬
  switch (fin) {
    case 'ㄱ':
    case 'ㄲ':
    case 'ㅋ':
    case 'ㄳ':
    case 'ㄺ':
      return 'ㄱ';
    case 'ㄴ':
    case 'ㄵ':
    case 'ㄶ':
      return 'ㄴ';
    case 'ㄷ':
    case 'ㅌ':
    case 'ㅅ':
    case 'ㅆ':
    case 'ㅈ':
    case 'ㅊ':
    case 'ㅎ':
      return 'ㄷ';
    case 'ㄹ':
    case 'ㄼ':
    case 'ㄽ':
    case 'ㄾ':
    case 'ㅀ':
      return 'ㄹ';
    case 'ㅁ':
    case 'ㄻ':
      return 'ㅁ';
    case 'ㅂ':
    case 'ㅍ':
    case 'ㅄ':
    case 'ㄿ':
      return 'ㅂ';
    case 'ㅇ':
      return 'ㅇ';
    default:
      return fin;
  }
}

/**
 * Romanize a contiguous sequence of Hangul syllables applying Korean phonological rules.
 */
export function romanizeHangulWord(word: string): string {
  const syllables: Syllable[] = [];
  for (const ch of word) {
    const dec = decomposeHangul(ch);
    if (dec) syllables.push(dec);
  }
  if (syllables.length === 0) return '';

  // Pass 1: Palatalization, ㅎ-coalescence/deletion, and Liaison (across adjacent syllables)
  for (let i = 0; i < syllables.length - 1; i++) {
    const curr = syllables[i];
    const next = syllables[i + 1];
    if (!curr.fin) continue;

    // 1. Palatalization (구개음화): ㄷ/ㅌ/ㄾ + 이/여
    if (next.init === 'ㅇ' && (next.med === 'ㅣ' || next.med === 'ㅕ')) {
      if (curr.fin === 'ㄷ') {
        curr.fin = '';
        next.init = 'ㅈ';
        continue;
      }
      if (curr.fin === 'ㅌ') {
        curr.fin = '';
        next.init = 'ㅊ';
        continue;
      }
      if (curr.fin === 'ㄾ') {
        curr.fin = 'ㄹ';
        next.init = 'ㅊ';
        continue;
      }
    }

    // 2. ㅎ coda interactions (격음화 & ㅎ 탈락)
    if (curr.fin === 'ㅎ') {
      if (next.init === 'ㅇ') {
        curr.fin = '';
        continue;
      }
      if (next.init === 'ㄱ') {
        curr.fin = '';
        next.init = 'ㅋ';
        continue;
      }
      if (next.init === 'ㄷ') {
        curr.fin = '';
        next.init = 'ㅌ';
        continue;
      }
      if (next.init === 'ㅈ') {
        curr.fin = '';
        next.init = 'ㅊ';
        continue;
      }
      if (next.init === 'ㅅ') {
        curr.fin = '';
        next.init = 'ㅆ';
        continue;
      }
      if (next.init === 'ㄴ') {
        curr.fin = 'ㄴ';
        continue;
      }
    }

    if (curr.fin === 'ㄶ' || curr.fin === 'ㅀ') {
      const base = curr.fin === 'ㄶ' ? 'ㄴ' : 'ㄹ';
      if (next.init === 'ㅇ') {
        curr.fin = '';
        next.init = base;
        continue;
      }
      if (next.init === 'ㄱ') {
        curr.fin = base;
        next.init = 'ㅋ';
        continue;
      }
      if (next.init === 'ㄷ') {
        curr.fin = base;
        next.init = 'ㅌ';
        continue;
      }
      if (next.init === 'ㅈ') {
        curr.fin = base;
        next.init = 'ㅊ';
        continue;
      }
      if (next.init === 'ㅅ') {
        curr.fin = base;
        next.init = 'ㅆ';
        continue;
      }
    }

    // 3. Progressive aspiration when next.init === 'ㅎ'
    if (next.init === 'ㅎ') {
      if (curr.fin === 'ㄱ' || curr.fin === 'ㄲ' || curr.fin === 'ㅋ') {
        curr.fin = '';
        next.init = 'ㅋ';
        continue;
      }
      if (curr.fin === 'ㄷ' || curr.fin === 'ㅌ' || curr.fin === 'ㅅ' || curr.fin === 'ㅆ') {
        curr.fin = '';
        next.init = 'ㅌ';
        continue;
      }
      if (curr.fin === 'ㅈ' || curr.fin === 'ㅊ') {
        curr.fin = '';
        next.init = 'ㅊ';
        continue;
      }
      if (curr.fin === 'ㅂ' || curr.fin === 'ㅍ') {
        curr.fin = '';
        next.init = 'ㅍ';
        continue;
      }
      if (curr.fin === 'ㄺ') {
        curr.fin = 'ㄹ';
        next.init = 'ㅋ';
        continue;
      }
      if (curr.fin === 'ㄼ') {
        curr.fin = 'ㄹ';
        next.init = 'ㅍ';
        continue;
      }
      if (curr.fin === 'ㄵ') {
        curr.fin = 'ㄴ';
        next.init = 'ㅊ';
        continue;
      }
    }

    // 4. Liaison / Resyllabification (연음) when followed by empty initial 'ㅇ'
    if (next.init === 'ㅇ' && curr.fin !== 'ㅇ') {
      if (DOUBLE_CODA_SPLIT[curr.fin]) {
        const [first, second] = DOUBLE_CODA_SPLIT[curr.fin];
        curr.fin = first;
        next.init = second;
      } else {
        next.init = curr.fin;
        curr.fin = '';
      }
      continue;
    }
  }

  // Pass 2: Coda Neutralization (받침 대표음화)
  for (let i = 0; i < syllables.length; i++) {
    const nextInit = i < syllables.length - 1 ? syllables[i + 1].init : undefined;
    syllables[i].fin = neutralizeCoda(syllables[i].fin, nextInit);
  }

  // Pass 3: Nasalization (비음화) and Liquidization (유음화)
  for (let i = 0; i < syllables.length - 1; i++) {
    const curr = syllables[i];
    const next = syllables[i + 1];
    if (!curr.fin) continue;

    // Stop + ㄹ -> Nasal + ㄴ (e.g. 독립 -> 동닙, 협력 -> 혐녁)
    if ((curr.fin === 'ㄱ' || curr.fin === 'ㄷ' || curr.fin === 'ㅂ') && next.init === 'ㄹ') {
      next.init = 'ㄴ';
      if (curr.fin === 'ㄱ') curr.fin = 'ㅇ';
      else if (curr.fin === 'ㄷ') curr.fin = 'ㄴ';
      else if (curr.fin === 'ㅂ') curr.fin = 'ㅁ';
      continue;
    }

    // ㅁ/ㅇ + ㄹ -> ㅁ/ㅇ + ㄴ (e.g. 종로 -> 종노, 음료 -> 음뇨)
    if ((curr.fin === 'ㅁ' || curr.fin === 'ㅇ') && next.init === 'ㄹ') {
      next.init = 'ㄴ';
      continue;
    }

    // Stop + ㄴ/ㅁ -> Nasal + ㄴ/ㅁ (e.g. 국민 -> 궁민, 학년 -> 항년, 없는 -> 엄는)
    if (next.init === 'ㄴ' || next.init === 'ㅁ') {
      if (curr.fin === 'ㄱ') {
        curr.fin = 'ㅇ';
        continue;
      }
      if (curr.fin === 'ㄷ') {
        curr.fin = 'ㄴ';
        continue;
      }
      if (curr.fin === 'ㅂ') {
        curr.fin = 'ㅁ';
        continue;
      }
    }

    // Liquidization (유음화): ㄴ+ㄹ -> ㄹ+ㄹ, ㄹ+ㄴ -> ㄹ+ㄹ
    if (curr.fin === 'ㄴ' && next.init === 'ㄹ') {
      curr.fin = 'ㄹ';
      continue;
    }
    if (curr.fin === 'ㄹ' && next.init === 'ㄴ') {
      next.init = 'ㄹ';
      continue;
    }
  }

  // Pass 4: Convert syllables to Revised Romanization
  const parts: string[] = [];
  for (let i = 0; i < syllables.length; i++) {
    const s = syllables[i];
    const prevFin = i > 0 ? syllables[i - 1].fin : '';
    let initRom = INITIAL_ROMAN[s.init] ?? '';
    // ㄹ after ㄹ coda renders as 'l' (e.g., sil-la, seol-lal)
    if (s.init === 'ㄹ' && prevFin === 'ㄹ') {
      initRom = 'l';
    }
    const medRom = MEDIAL_ROMAN[s.med] ?? '';
    const finRom = FINAL_ROMAN[s.fin] ?? '';
    parts.push(`${initRom}${medRom}${finRom}`);
  }

  return parts.join('-');
}

export interface KoreanTokenDraft {
  surface: string;
  romaji: string;
}

/**
 * Tokenize a Korean lyric line into Hangul words, Latin words, spaces, and punctuation.
 */
export function tokenizeKoreanLine(text: string): KoreanTokenDraft[] {
  if (!text) return [];
  // Match contiguous Hangul blocks, Latin/digits, whitespace, or individual punctuation
  const regex = /[\uAC00-\uD7A3]+|[A-Za-z0-9']+|\s+|[^\uAC00-\uD7A3A-Za-z0-9'\s]+/g;
  const matches = text.match(regex) || [];

  return matches.map((segment) => {
    if (/^[\uAC00-\uD7A3]+$/.test(segment)) {
      return {
        surface: segment,
        romaji: romanizeHangulWord(segment),
      };
    }
    return {
      surface: segment,
      romaji: '',
    };
  });
}
