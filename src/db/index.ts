import Dexie, { type Table } from 'dexie';
import {
  createId,
  type SectionRecording,
  type SongProject,
} from '../types/song';
import { CHORD_PRESETS } from '../lib/audio/chords';
import { tokenizeKoreanLine } from '../lib/linguistics/korean';

interface MetaRecord {
  key: string;
  value: unknown;
}

class LyricStudioDatabase extends Dexie {
  songs!: Table<SongProject, string>;
  recordings!: Table<SectionRecording, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super('NocturneLyricStudioDB');
    this.version(1).stores({
      songs: '&id, updatedAt, title',
      recordings: '&id, songId, sectionId, [songId+sectionId], createdAt',
      meta: '&key',
    });
  }
}

export const db = new LyricStudioDatabase();

function createKoreanLine(text: string, annotation: string, chord?: string) {
  const drafts = tokenizeKoreanLine(text);
  return {
    id: createId('line'),
    text,
    chord,
    annotation,
    tokens: drafts.map((d) => ({
      id: createId('tok'),
      surface: d.surface,
      romaji: d.romaji,
      reading: d.romaji,
      locked: false,
    })),
  };
}

export function createSeedSongs(): SongProject[] {
  // Fixed historical timestamp so untouched seeds on a new device never overwrite real edits during cloud sync
  const seedTime = 1704067200000;

  const japaneseDemo: SongProject = {
    id: 'song_demo_midnight_tokyo',
    title: '真夜中のネオン (Midnight Neon)',
    language: 'ja',
    rubyMode: 'hiragana',
    bpm: 96,
    musicalKey: 'C',
    keyMode: 'major',
    transpose: 0,
    createdAt: seedTime - 60_000,
    updatedAt: seedTime,
    chords: CHORD_PRESETS[1].build('C'), // 丸之内进行
    sections: [
      {
        id: 'sec_ja_v1',
        type: 'Verse',
        label: 'Verse 1',
        collapsed: false,
        lines: [
          {
            id: createId('line'),
            text: '終電を逃した交差点で',
            chord: 'Fmaj7',
            annotation: '在错过末班车的十字路口（孤独但松弛的起句）',
            tokens: [],
          },
          {
            id: createId('line'),
            text: '冷たい雨粒が頬を濡らす',
            chord: 'E7',
            annotation: '微凉的雨滴打湿脸颊，过渡到副歌前的情绪铺垫',
            tokens: [],
          },
          {
            id: createId('line'),
            text: '君と見た約束の夜空を',
            chord: 'Am7',
            annotation: '想起曾和你仰望过的那片约定夜空',
            tokens: [],
          },
          {
            id: createId('line'),
            text: 'もう一度そっと歌ってみるよ',
            chord: 'Gm7',
            annotation: '试着再一次轻声哼唱出来',
            tokens: [],
          },
        ],
      },
      {
        id: 'sec_ja_ch',
        type: 'Chorus',
        label: 'Chorus',
        collapsed: false,
        lines: [
          {
            id: createId('line'),
            text: '揺れる光に名前をつけて',
            chord: 'Fmaj7',
            annotation: '为摇曳的霓虹光影取下名字',
            tokens: [],
          },
          {
            id: createId('line'),
            text: '遠く響くリズムに合わせて',
            chord: 'E7',
            annotation: '踏着远处回响的节拍（与前句押 e 韵）',
            tokens: [],
          },
          {
            id: createId('line'),
            text: '言葉にならない本気の願い',
            chord: 'Am7',
            annotation: '可试着点击「本気」手动改读音为「マジ」并锁定',
            tokens: [],
          },
          {
            id: createId('line'),
            text: '朝が来るまで消えないで',
            chord: 'C7',
            annotation: '直到黎明到来之前都不要消散',
            tokens: [],
          },
        ],
      },
    ],
    scratchNotes: [
      {
        id: createId('note'),
        tag: '意象',
        content: '自贩机的微光 / 凌晨两点的便利店 / 潮湿柏油路倒影 / 蓝调霓虹',
        createdAt: seedTime - 40_000,
      },
      {
        id: createId('note'),
        tag: '副歌备选',
        content: '「星屑みたいな街のノイズ」—— 留给 Bridge 用，拍数 14 拍刚好卡进切分。',
        createdAt: seedTime - 20_000,
      },
    ],
  };

  const koreanDemo: SongProject = {
    id: 'song_demo_seoul_dawn',
    title: '새벽의 음악 (Dawn Echo)',
    language: 'ko',
    rubyMode: 'romaji',
    bpm: 88,
    musicalKey: 'G',
    keyMode: 'major',
    transpose: 0,
    createdAt: seedTime - 120_000,
    updatedAt: seedTime - 30_000,
    chords: CHORD_PRESETS[0].build('G'), // 4536
    sections: [
      {
        id: 'sec_ko_v1',
        type: 'Verse',
        label: 'Verse 1',
        collapsed: false,
        lines: [
          createKoreanLine(
            '차가운 밤하늘에 음악이 흘러',
            '冰凉的夜空中流淌着音乐（示范连音 음악이 -> eu-ma-gi）',
            'Cmaj7',
          ),
          createKoreanLine(
            '끝없는 그리움이 창문을 두드려',
            '无尽的思念轻敲着窗棂（示范鼻音化 없는 -> eom-neun）',
            'D7',
          ),
          createKoreanLine(
            '같이 걸었던 신라의 밤거리처럼',
            '像一起走过的旧夜街（示范腭化 같이 / 流音化 신라）',
            'Bm7',
          ),
          createKoreanLine(
            '좋아했던 노래를 다시 불러봐',
            '再次试着唱起曾经喜欢的歌（示范ㅎ脱落 좋아）',
            'Em7',
          ),
        ],
      },
    ],
    scratchNotes: [
      {
        id: createId('note'),
        tag: '废稿',
        content: '창가에 스며든 새벽빛 (渗入窗边的晨光) — 情绪偏亮，先收在碎片箱',
        createdAt: seedTime - 25_000,
      },
    ],
  };

  return [japaneseDemo, koreanDemo];
}

export function createBlankSong(title = '未命名工程'): SongProject {
  const now = Date.now();
  return {
    id: createId('song'),
    title,
    language: 'ja',
    rubyMode: 'hiragana',
    bpm: 100,
    musicalKey: 'C',
    keyMode: 'major',
    transpose: 0,
    createdAt: now,
    updatedAt: now,
    chords: CHORD_PRESETS[0].build('C'),
    sections: [
      {
        id: createId('sec'),
        type: 'Verse',
        label: 'Verse 1',
        collapsed: false,
        lines: [
          {
            id: createId('line'),
            text: '',
            tokens: [],
            annotation: '',
          },
        ],
      },
      {
        id: createId('sec'),
        type: 'Chorus',
        label: 'Chorus',
        collapsed: false,
        lines: [
          {
            id: createId('line'),
            text: '',
            tokens: [],
            annotation: '',
          },
        ],
      },
    ],
    scratchNotes: [],
  };
}

export async function initializeDatabaseIfEmpty(): Promise<SongProject[]> {
  const existing = await db.songs.orderBy('updatedAt').reverse().toArray();
  if (existing.length > 0) return existing;

  const seeds = createSeedSongs();
  await db.songs.bulkPut(seeds);
  return seeds;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  await db.meta.put({ key, value });
}
