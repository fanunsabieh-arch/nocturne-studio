import kuromoji, { type IpadicFeatures, type Tokenizer } from 'kuromoji';
import { toHiragana, toRomaji } from 'wanakana';

export type DictStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface JapaneseTokenDraft {
  surface: string;
  hiragana: string;
  romaji: string;
  needsHiraganaRuby: boolean;
  needsRomajiRuby: boolean;
}

const HAS_KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF々ヶヵ]/;
const HAS_KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;
const PUNCT_OR_SPACE_RE = /^[\s\p{P}\p{S}]+$/u;

let tokenizerInstance: Tokenizer<IpadicFeatures> | null = null;
let tokenizerPromise: Promise<Tokenizer<IpadicFeatures>> | null = null;
let currentStatus: DictStatus = 'idle';
let lastError: string | null = null;

const listeners = new Set<(status: DictStatus, error: string | null) => void>();

function setStatus(status: DictStatus, error: string | null = null) {
  currentStatus = status;
  lastError = error;
  listeners.forEach((fn) => fn(status, error));
}

export function subscribeJapaneseDictStatus(
  listener: (status: DictStatus, error: string | null) => void,
): () => void {
  listeners.add(listener);
  listener(currentStatus, lastError);
  return () => {
    listeners.delete(listener);
  };
}

export function getJapaneseDictStatus(): { status: DictStatus; error: string | null } {
  return { status: currentStatus, error: lastError };
}

export function loadJapaneseTokenizer(): Promise<Tokenizer<IpadicFeatures>> {
  if (tokenizerInstance) return Promise.resolve(tokenizerInstance);
  if (tokenizerPromise) return tokenizerPromise;

  setStatus('loading', null);
  const baseUrl = import.meta.env.BASE_URL || '/';
  const dicPath = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}dict`;

  tokenizerPromise = new Promise<Tokenizer<IpadicFeatures>>((resolve, reject) => {
    try {
      kuromoji.builder({ dicPath }).build((err, tokenizer) => {
        if (err || !tokenizer) {
          const message = err?.message || '日语形态素词典加载失败';
          tokenizerPromise = null;
          setStatus('error', message);
          reject(err || new Error(message));
          return;
        }
        tokenizerInstance = tokenizer;
        setStatus('ready', null);
        resolve(tokenizer);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '日语形态素初始化异常';
      tokenizerPromise = null;
      setStatus('error', message);
      reject(err);
    }
  });

  return tokenizerPromise;
}

export function tokenizeJapaneseWithTokenizer(
  text: string,
  tokenizer: Tokenizer<IpadicFeatures>,
): JapaneseTokenDraft[] {
  if (!text) return [];
  const rawTokens = tokenizer.tokenize(text);

  return rawTokens.map((t) => {
    const surface = t.surface_form;
    if (PUNCT_OR_SPACE_RE.test(surface)) {
      return {
        surface,
        hiragana: '',
        romaji: '',
        needsHiraganaRuby: false,
        needsRomajiRuby: false,
      };
    }

    const hasKanji = HAS_KANJI_RE.test(surface);
    const hasKana = HAS_KANA_RE.test(surface);

    // kuromoji reading is in katakana (or '*' / undefined for unknown/ASCII tokens)
    const rawReading = t.reading && t.reading !== '*' ? t.reading : '';
    let hiragana = '';

    if (rawReading) {
      hiragana = toHiragana(rawReading);
    } else if (hasKana) {
      hiragana = toHiragana(surface);
    }

    // Handle particle は -> wa / へ -> e / を -> o in romaji naturally
    let romaji = '';
    if (hiragana) {
      if (t.pos === '助詞' && surface === 'は') {
        romaji = 'wa';
      } else if (t.pos === '助詞' && surface === 'へ') {
        romaji = 'e';
      } else if (t.pos === '助詞' && surface === 'を') {
        romaji = 'o';
      } else {
        romaji = toRomaji(hiragana);
      }
    }

    return {
      surface,
      hiragana,
      romaji,
      // In Hiragana mode, show ruby over Kanji words (and optionally Katakana? Keep Kanji clean; users can still click any word!)
      needsHiraganaRuby: hasKanji && Boolean(hiragana),
      // In Romaji mode, show romaji over all Japanese words (Kanji & Kana)
      needsRomajiRuby: (hasKanji || hasKana) && Boolean(romaji),
    };
  });
}

export async function tokenizeJapaneseLine(text: string): Promise<JapaneseTokenDraft[]> {
  if (!text) return [];
  const tokenizer = await loadJapaneseTokenizer();
  return tokenizeJapaneseWithTokenizer(text, tokenizer);
}
