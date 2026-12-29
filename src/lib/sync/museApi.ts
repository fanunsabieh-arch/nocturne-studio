import { db } from '../../db';
import type { SongProject } from '../../types/song';
import { annotateFullSong } from '../linguistics/annotate';

export interface ApiTokenRecord {
  id: string;
  label: string;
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
 * List personal API tokens (owner-only via SYNC_SECRET). Never returns plaintext or hashes.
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
 * Plaintext is returned ONCE and must NEVER be persisted to localStorage / IndexedDB.
 */
export async function createApiToken(
  passcode: string,
  label = 'Muse',
): Promise<CreatedApiToken> {
  const clean = passcode.trim();
  if (!clean) throw new Error('请先连接云同步');

  const res = await fetchWithTimeout('/api/tokens', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clean}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ label: label.trim() || 'Muse' }),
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
 * Immediately revoke a personal API token by ID.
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

// ================= Background Auto-Annotation for Muse `needs_annotation` Songs =================

const annotationInFlight = new Set<string>();
const annotationAttemptedVersion = new Map<string, number>();

/**
 * Scans local IndexedDB after cloud pull for songs inserted/updated by Muse with
 * `needs_annotation === true` and silently annotates JA/KO ruby tokens while
 * strictly preserving any user `locked: true` readings.
 */
export async function completePendingMuseSongs(): Promise<{
  completed: number;
  songs: SongProject[];
}> {
  const all = await db.songs.toArray();
  const pending = all.filter(
    (s) =>
      s.needs_annotation === true &&
      !annotationInFlight.has(s.id) &&
      annotationAttemptedVersion.get(s.id) !== s.updatedAt,
  );

  if (pending.length === 0) {
    return { completed: 0, songs: [] };
  }

  let completed = 0;

  for (const candidate of pending) {
    annotationInFlight.add(candidate.id);
    annotationAttemptedVersion.set(candidate.id, candidate.updatedAt);

    try {
      const annotated =
        candidate.language === 'ja' || candidate.language === 'ko'
          ? await annotateFullSong(candidate)
          : candidate;

      // Re-read latest row right before saving so we never clobber concurrent user edits
      const latest = await db.songs.get(candidate.id);
      if (!latest || !latest.needs_annotation || latest.updatedAt !== candidate.updatedAt) {
        continue;
      }

      const cleaned: SongProject = {
        ...latest,
        sections: annotated.sections,
        updatedAt: Date.now(),
      };
      delete cleaned.needs_annotation;

      await db.songs.put(cleaned);
      completed += 1;
    } catch {
      // Non-fatal: keep song intact and retry on next sync/session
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
 * Generates a concise API reference snippet that can be pasted directly into Muse's prompt/tool config.
 */
export function buildMuseGuideText(origin: string): string {
  const base = `${origin.replace(/\/+$/, '')}/api/muse`;
  return `# Nocturne Lyric Studio — Muse API 接入说明

Base URL: ${base}
Auth Header: Authorization: Bearer <你的 Muse API 令牌>

1) 列出全部歌曲工程（含 ID、语种、BPM、调性与段落大纲）
GET ${base}/songs

2) 读取单首完整工程（含歌词、锁定读音、和弦进行、灵感碎片箱）
GET ${base}/songs/{songId}

3) 新建歌曲工程（支持极简格式；客户端打开后自动补全日韩注音）
POST ${base}/songs
Content-Type: application/json
{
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
        { "text": "白い蛍光灯が揺れる", "chord": "Fmaj7", "annotation": "苍白的日光灯摇曳" },
        "冷めたコーヒーを一口"
      ]
    }
  ],
  "scratchNotes": [{ "tag": "意象", "content": "自动门提示音 / 玻璃水雾" }]
}
(chordPreset 可选: 4536 | marunouchi | 456 | 1645 | 251 | komuro)

4) 向灵感碎片箱投递素材（单条或批量 notes，自动去重）
POST ${base}/songs/{songId}/scratch
{ "notes": [{ "tag": "副歌备选", "content": "星屑みたいな街のノイズ" }] }

5) 追加新段落，或向已有段落追加歌词行
POST ${base}/songs/{songId}/sections
- 新段落：{ "type": "Bridge", "label": "Bridge", "lines": ["..."] }
- 追加到已有段落：{ "sectionId": "sec_xxx", "lines": ["..."] }

6) 更新歌曲元数据 / 和弦 / 指定行批注（自动保留用户手动锁定的读音）
PATCH ${base}/songs/{songId}
{ "bpm": 102, "chordPreset": "4536", "lineUpdates": [{ "lineId": "line_xxx", "annotation": "新批注" }] }`;
}
