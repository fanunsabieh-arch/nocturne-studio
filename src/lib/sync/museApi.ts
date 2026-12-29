import { db } from '../../db';
import type { LyricLine, SongProject } from '../../types/song';
import { annotateLyricLine } from '../linguistics/annotate';
import { loadJapaneseTokenizer } from '../linguistics/japanese';

export interface ApiTokenRecord {
  id: string;
  label: string;
  libraryId?: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  isRevoked: boolean;
}

export interface CreatedApiToken {
  id: string;
  label: string;
  token: string;
  createdAt: number;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('请求超时，请检查网络后重试');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * List personal Muse API tokens (owner-only via SYNC_SECRET). Never returns plaintext or hashes.
 */
export async function listApiTokens(passcode: string): Promise<ApiTokenRecord[]> {
  const clean = passcode.trim();
  if (!clean) throw new Error('请先连接云同步');

  const res = await fetchWithTimeout('/api/tokens', {
    method: 'GET',
    headers: { Authorization: `Bearer ${clean}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    tokens?: ApiTokenRecord[];
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `获取令牌列表失败 (HTTP ${res.status})`);
  }
  return Array.isArray(body.tokens) ? body.tokens : [];
}

/**
 * Generate a 32-byte random base64url Muse API token.
 * Plaintext is returned ONCE and must NEVER be persisted to localStorage / IndexedDB or logged.
 * When `revokePrevious` is true, atomically revokes all prior active tokens for this library.
 */
export async function createApiToken(
  passcode: string,
  label = 'Muse',
  revokePrevious = false,
): Promise<CreatedApiToken> {
  const clean = passcode.trim();
  if (!clean) throw new Error('请先连接云同步');

  const res = await fetchWithTimeout('/api/tokens', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clean}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      label: label.trim() || 'Muse',
      revokePrevious,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<CreatedApiToken> & {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok || !body.ok || !body.token) {
    throw new Error(body.error || `生成令牌失败 (HTTP ${res.status})`);
  }
  return {
    id: String(body.id ?? ''),
    label: String(body.label ?? (label.trim() || 'Muse')),
    token: body.token,
    createdAt: typeof body.createdAt === 'number' ? body.createdAt : Date.now(),
  };
}

/**
 * Immediately revoke a personal Muse API token by ID.
 */
export async function revokeApiToken(
  passcode: string,
  tokenId: string,
): Promise<boolean> {
  const clean = passcode.trim();
  if (!clean) throw new Error('请先连接云同步');

  const res = await fetchWithTimeout(`/api/tokens/${encodeURIComponent(tokenId)}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${clean}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    revoked?: boolean;
    error?: string;
  };
  if (!res.ok || !body.ok) {
    throw new Error(body.error || `吊销令牌失败 (HTTP ${res.status})`);
  }
  return Boolean(body.revoked);
}

// ================= Background Auto-Annotation for Muse Plain-Text / Updated Lines =================

const annotationInFlight = new Set<string>();
const annotationAttemptedStamp = new Map<string, string>();

/**
 * True when a non-empty line is missing tokens OR its token surfaces no longer match `line.text`
 * (e.g. Muse inserted a plain-text line or edited a line's text while preserving only locked tokens).
 */
export function lineNeedsAnnotation(line: LyricLine): boolean {
  const txt = typeof line.text === 'string' ? line.text.trim() : '';
  if (!txt) return false;
  if (!Array.isArray(line.tokens) || line.tokens.length === 0) return true;
  const joined = line.tokens.map((t) => t.surface).join('');
  return joined !== line.text;
}

export function songNeedsLocalAnnotation(song: SongProject): boolean {
  if (song.language !== 'ja' && song.language !== 'ko') return false;
  if (song.needs_annotation === true) return true;
  return song.sections.some((sec) => sec.lines.some(lineNeedsAnnotation));
}

/**
 * Scans local IndexedDB after cloud pull for songs created/updated by Muse with plain-text or
 * edited JA/KO lines. Auto-annotates ONLY the lines needing annotation while:
 * 1. Strictly preserving any `locked: true` custom readings.
 * 2. Never fabricating or altering empty Chinese translation annotations.
 * 3. Preserving `version` & `updatedAt` locally so hydrating ruby does not bump cloud version
 *    or cause spurious 409 conflicts for subsequent Muse PUTs.
 */
export async function completePendingMuseSongs(): Promise<{
  completed: number;
  songs: SongProject[];
}> {
  const all = await db.songs.toArray();
  const pending = all.filter((s) => {
    if (annotationInFlight.has(s.id)) return false;
    const stamp = `${s.version ?? 0}:${s.updatedAt}:${s.needs_annotation ? 1 : 0}`;
    if (annotationAttemptedStamp.get(s.id) === stamp) return false;
    return s.needs_annotation === true || songNeedsLocalAnnotation(s);
  });

  if (pending.length === 0) {
    return { completed: 0, songs: [] };
  }

  let completed = 0;

  for (const candidate of pending) {
    const stamp = `${candidate.version ?? 0}:${candidate.updatedAt}:${candidate.needs_annotation ? 1 : 0}`;
    annotationInFlight.add(candidate.id);
    annotationAttemptedStamp.set(candidate.id, stamp);

    try {
      let nextSections = candidate.sections;

      if (candidate.language === 'ja' || candidate.language === 'ko') {
        if (candidate.language === 'ja') {
          await loadJapaneseTokenizer();
        }
        nextSections = await Promise.all(
          candidate.sections.map(async (section) => ({
            ...section,
            lines: await Promise.all(
              section.lines.map((line) =>
                lineNeedsAnnotation(line)
                  ? annotateLyricLine(line, candidate.language, candidate.rubyMode)
                  : line,
              ),
            ),
          })),
        );
      }

      // Re-read latest row right before saving so we never clobber concurrent user edits
      const latest = await db.songs.get(candidate.id);
      if (
        !latest ||
        latest.updatedAt !== candidate.updatedAt ||
        (latest.version ?? 0) !== (candidate.version ?? 0)
      ) {
        continue;
      }

      const cleaned: SongProject = {
        ...latest,
        sections: nextSections,
      };
      delete cleaned.needs_annotation;

      await db.songs.put(cleaned);
      completed += 1;
    } catch {
      // Non-fatal: clear attempted stamp so next sync or view can retry
      annotationAttemptedStamp.delete(candidate.id);
    } finally {
      annotationInFlight.delete(candidate.id);
    }
  }

  if (completed === 0) {
    return { completed: 0, songs: [] };
  }

  const finalSongs = await db.songs.orderBy('updatedAt').reverse().toArray();
  return { completed, songs: finalSongs };
}

/**
 * Generates a concise Muse API reference snippet (canonical /api/claude/* + x-nocturne-token).
 */
export function buildMuseGuideText(origin: string): string {
  const base = `${origin.replace(/\/+$/, '')}/api/claude`;
  return `# Nocturne Lyric Studio — Muse API 接入说明

Base URL: ${base}
Auth Header: x-nocturne-token: <你的 Muse API 令牌>

1) 列出曲库工程（含 id、标题、语言、BPM、调性、段落数、行数、version、updated_at）
GET ${base}/projects

2) 读取单首完整工程（返回 data 与 version，含全部稳定 id）
GET ${base}/projects/{projectId}

3) 更新完整工程（乐观锁防覆盖；version 不一致返回 409；自动保留最近 20 个历史快照）
PUT ${base}/projects/{projectId}
Content-Type: application/json
{
  "expectedVersion": 1,
  "summary": "调整 Verse 1 第 2 句意象",
  "data": { ...完整工程对象（修改后的歌词行可仅传纯文本 text，客户端同步后自动补全日韩注音且保留已锁定读音） }
}

4) 新建歌曲工程（返回新 id 与 version: 1）
POST ${base}/projects
Content-Type: application/json
{
  "summary": "新建午夜城市草稿",
  "data": {
    "title": "凌晨三点的便利店",
    "language": "ja",
    "bpm": 96,
    "musicalKey": "C",
    "chordPreset": "marunouchi",
    "sections": [
      {
        "type": "Verse",
        "label": "Verse 1",
        "lines": [
          { "text": "白い蛍光灯が揺れる", "chord": "Fmaj7", "annotation": "" },
          "冷めたコーヒーを一口"
        ]
      }
    ],
    "scratchNotes": [{ "tag": "意象", "content": "自动门提示音 / 玻璃水雾" }]
  }
}

5) 读取与新增灵感碎片（新碎片自动出现在对应工程的灵感碎片箱）
GET  ${base}/fragments               (可选 ?projectId=xxx)
POST ${base}/fragments
{ "text": "星屑みたいな街のノイズ", "tag": "副歌备选", "projectId": "可选，默认最近工程", "summary": "投递副歌意象" }`;
}
