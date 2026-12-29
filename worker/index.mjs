/**
 * Nocturne Lyric Studio — Cloudflare Worker (Workers Static Assets + D1 Cloud Sync + Muse API v1.2)
 *
 * Owner-Authenticated Routes (Authorization: Bearer <SYNC_SECRET>):
 * - GET    /api/auth/verify               (verify studio sync key)
 * - POST   /api/sync/songs                (version-aware bidirectional sync + conflict detection + recordings metadata)
 * - PUT    /api/recordings/:id            (upload section humming audio in 256KB D1 chunks)
 * - GET    /api/recordings/:id            (download section humming audio)
 * - DELETE /api/recordings/:id            (tombstone delete section humming audio)
 * - GET    /api/tokens                    (list personal Muse API tokens; never returns token_hash or plaintext)
 * - POST   /api/tokens                    (issue 32-byte base64url Muse token; plaintext returned ONCE)
 * - POST   /api/tokens/:id/revoke         (revoke a Muse token immediately)
 *
 * External Muse API Routes (Header: x-nocturne-token; also accepts Authorization: Bearer <muse_token> / X-Muse-Token):
 * - GET    /api/claude/projects           (list projects in token's library with version & updated_at)
 * - GET    /api/claude/projects/:id       (get full project JSON with stable IDs & version)
 * - PUT    /api/claude/projects/:id       (optimistic-locked update { expectedVersion, data, summary } -> 409 on conflict, saves last 20 snapshots)
 * - POST   /api/claude/projects           (create project { data, summary } -> returns id & version=1)
 * - GET    /api/claude/fragments          (list scratchpad inspiration fragments across library or ?projectId=...)
 * - POST   /api/claude/fragments          (add inspiration fragment { text, tag?, projectId?, summary? })
 *
 * Legacy /api/muse/* aliases remain supported with identical library isolation & versioning.
 */

const MAX_RECORDING_B64_CHARS = 6_000_000;
const CHUNK_CHAR_SIZE = 262_144;
const MAX_SCRATCH_BATCH = 50;
const MAX_HISTORY_PER_SONG = 20;

const RATE_LIMIT_WINDOW_MS = 60_000;
const MUSE_TOKEN_LIMIT_PER_MIN = 60;
const UNAUTH_IP_LIMIT_PER_MIN = 30;
const TOKEN_CREATE_LIMIT_PER_MIN = 20;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const VALID_QUALITIES = new Set(['maj', 'm', '7', 'maj7', 'm7', 'sus4', 'dim', 'add9', 'm7b5', '6']);
const VALID_SECTION_TYPES = new Set([
  'Intro',
  'Verse',
  'Pre-Chorus',
  'Chorus',
  'Bridge',
  'Outro',
  'Custom',
]);

const MUSE_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-nocturne-token, X-Muse-Token',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function museJsonResponse(payload, status = 200, extraHeaders = {}) {
  return jsonResponse(payload, status, { ...MUSE_CORS_HEADERS, ...extraHeaders });
}

function genId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

async function sha256Bytes(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

async function sha256Hex(text) {
  const bytes = await sha256Bytes(text);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

async function deriveLibraryId(syncKey) {
  const hex = await sha256Hex(syncKey.trim());
  return `lib_${hex.slice(0, 32)}`;
}

function generateBase64UrlToken(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function getClientIpKey(request) {
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  return ip.slice(0, 64);
}

async function checkRateLimit(env, bucketKey, maxRequests, windowMs = RATE_LIMIT_WINDOW_MS) {
  const now = Date.now();
  try {
    const row = await env.DB.prepare(
      'SELECT count, reset_at FROM rate_limits WHERE bucket_key = ?1 LIMIT 1',
    )
      .bind(bucketKey)
      .first();

    if (!row || row.reset_at <= now) {
      await env.DB.prepare(
        `INSERT INTO rate_limits (bucket_key, count, reset_at)
         VALUES (?1, 1, ?2)
         ON CONFLICT(bucket_key) DO UPDATE SET count = 1, reset_at = ?2`,
      )
        .bind(bucketKey, now + windowMs)
        .run();
      return { allowed: true, remaining: maxRequests - 1, retryAfterSec: 0 };
    }

    if (row.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((row.reset_at - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    await env.DB.prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?1')
      .bind(bucketKey)
      .run();
    return { allowed: true, remaining: Math.max(0, maxRequests - row.count - 1), retryAfterSec: 0 };
  } catch {
    // Fail open if rate-limit table has transient hiccup so valid requests are never broken
    return { allowed: true, remaining: maxRequests, retryAfterSec: 0 };
  }
}

/**
 * Constant-time owner verification against env.SYNC_SECRET using SHA-256 + timingSafeEqual.
 */
async function verifySyncAuth(request, env) {
  const secret = typeof env.SYNC_SECRET === 'string' ? env.SYNC_SECRET.trim() : '';
  if (!secret) {
    return { ok: false, status: 503, error: 'Cloud sync secret is not configured' };
  }
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer sync key' };
  }
  const provided = match[1].trim();
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(secret)]);
  if (a.byteLength !== b.byteLength || !crypto.subtle.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Invalid sync key' };
  }
  const libraryId = await deriveLibraryId(secret);
  return { ok: true, libraryId };
}

/**
 * Verify external Muse API token via `x-nocturne-token` (preferred) or Bearer / X-Muse-Token.
 * - Rejects SYNC_SECRET even if accidentally passed.
 * - Unified 401 error never distinguishes nonexistent vs revoked tokens.
 * - Applies fixed-window rate limiting per token (or per IP on invalid attempts).
 */
async function verifyMuseToken(request, env) {
  let raw = (request.headers.get('x-nocturne-token') || '').trim();
  if (!raw) {
    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
    if (bearer) raw = bearer[1].trim();
  }
  if (!raw) {
    raw = (request.headers.get('X-Muse-Token') || '').trim();
  }

  const ipKey = getClientIpKey(request);

  if (!raw) {
    const ipLimit = await checkRateLimit(env, `unauth:${ipKey}`, UNAUTH_IP_LIMIT_PER_MIN);
    if (!ipLimit.allowed) {
      return { ok: false, status: 429, error: 'Rate limit exceeded', retryAfterSec: ipLimit.retryAfterSec };
    }
    return { ok: false, status: 401, error: 'Invalid or revoked API token' };
  }

  // Strictly forbid using SYNC_SECRET directly on Muse endpoints
  const syncSecret = typeof env.SYNC_SECRET === 'string' ? env.SYNC_SECRET.trim() : '';
  if (syncSecret) {
    const [a, b] = await Promise.all([sha256Bytes(raw), sha256Bytes(syncSecret)]);
    if (a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b)) {
      return { ok: false, status: 401, error: 'Invalid or revoked API token' };
    }
  }

  const hash = await sha256Hex(raw);
  const row = await env.DB.prepare(
    'SELECT id, label, library_id FROM api_tokens WHERE token_hash = ?1 AND revoked_at IS NULL LIMIT 1',
  )
    .bind(hash)
    .first();

  if (!row || !row.library_id) {
    const ipLimit = await checkRateLimit(env, `unauth:${ipKey}`, UNAUTH_IP_LIMIT_PER_MIN);
    if (!ipLimit.allowed) {
      return { ok: false, status: 429, error: 'Rate limit exceeded', retryAfterSec: ipLimit.retryAfterSec };
    }
    return { ok: false, status: 401, error: 'Invalid or revoked API token' };
  }

  const tokenLimit = await checkRateLimit(env, `muse:${row.id}`, MUSE_TOKEN_LIMIT_PER_MIN);
  if (!tokenLimit.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'Rate limit exceeded',
      retryAfterSec: tokenLimit.retryAfterSec,
    };
  }

  await env.DB.prepare('UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2')
    .bind(Date.now(), row.id)
    .run();

  return { ok: true, tokenId: row.id, label: row.label, libraryId: row.library_id };
}

// ======================== Owner Token Management Endpoints ========================

async function handleListTokens(libraryId, env) {
  const res = await env.DB.prepare(
    `SELECT id, label, library_id, created_at, last_used_at, revoked_at
     FROM api_tokens
     WHERE library_id = ?1
     ORDER BY (revoked_at IS NOT NULL) ASC, created_at DESC`,
  )
    .bind(libraryId)
    .all();

  const tokens = (res.results || []).map((row) => ({
    id: row.id,
    label: row.label,
    libraryId: row.library_id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
    revokedAt: row.revoked_at ?? null,
    isRevoked: row.revoked_at !== null && row.revoked_at !== undefined,
  }));

  return jsonResponse({ ok: true, tokens });
}

async function handleCreateToken(libraryId, request, env) {
  const rl = await checkRateLimit(env, `tokcreate:${libraryId}`, TOKEN_CREATE_LIMIT_PER_MIN);
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: 'Rate limit exceeded' },
      429,
      { 'Retry-After': String(rl.retryAfterSec) },
    );
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const rawLabel = typeof body?.label === 'string' ? body.label.trim() : '';
  const label = (rawLabel || 'Muse').slice(0, 64);
  const revokePrevious = Boolean(body?.revokePrevious);
  const id = genId('tok');
  const token = generateBase64UrlToken(32); // 256-bit cryptographically random base64url (43 chars)
  const hash = await sha256Hex(token);
  const createdAt = Date.now();

  const stmts = [];
  if (revokePrevious) {
    stmts.push(
      env.DB.prepare(
        'UPDATE api_tokens SET revoked_at = ?1 WHERE library_id = ?2 AND revoked_at IS NULL',
      ).bind(createdAt, libraryId),
    );
  }
  stmts.push(
    env.DB.prepare(
      'INSERT INTO api_tokens (id, library_id, label, token_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
    ).bind(id, libraryId, label, hash, createdAt),
  );
  await env.DB.batch(stmts);

  return jsonResponse({ ok: true, id, label, libraryId, token, createdAt, revokePrevious }, 201);
}

async function handleRevokeToken(libraryId, tokenId, env) {
  const res = await env.DB.prepare(
    'UPDATE api_tokens SET revoked_at = ?1 WHERE id = ?2 AND library_id = ?3 AND revoked_at IS NULL',
  )
    .bind(Date.now(), tokenId, libraryId)
    .run();

  return jsonResponse({
    ok: true,
    id: tokenId,
    revoked: Boolean(res?.meta?.changes && res.meta.changes > 0),
  });
}

// ======================== Normalization, Stable IDs & History ========================

function transposeNote(root, offset) {
  const idx = NOTE_NAMES.indexOf(root);
  const base = idx >= 0 ? idx : 0;
  return NOTE_NAMES[((base + offset) % 12 + 12) % 12];
}

function buildPresetChords(presetName, key) {
  const k = NOTE_NAMES.includes(key) ? key : 'C';
  const deg = (semi, quality, beats = 4, bassSemi = undefined) => ({
    id: genId('ch'),
    root: transposeNote(k, semi),
    quality,
    ...(bassSemi !== undefined ? { bass: transposeNote(k, bassSemi) } : {}),
    beats,
  });

  switch (String(presetName || '').toLowerCase()) {
    case 'marunouchi':
      return [deg(5, 'maj7', 4), deg(4, '7', 4), deg(9, 'm7', 4), deg(7, 'm7', 2), deg(0, '7', 2)];
    case '456':
      return [deg(5, 'maj7', 4), deg(7, 'maj', 4), deg(9, 'm7', 4), deg(0, 'maj', 4, 7)];
    case '1645':
      return [deg(0, 'maj', 4), deg(9, 'm7', 4), deg(5, 'maj7', 4), deg(7, '7', 4)];
    case '251':
      return [deg(2, 'm7', 4), deg(7, '7', 4), deg(0, 'maj7', 4), deg(9, '7', 4)];
    case 'komuro':
      return [deg(9, 'm', 4), deg(5, 'maj', 4), deg(7, 'maj', 4), deg(0, 'maj', 4)];
    case '4536':
    default:
      return [deg(5, 'maj7', 4), deg(7, '7', 4), deg(4, 'm7', 4), deg(9, 'm7', 4)];
  }
}

function normalizeChords(rawChords, presetName, musicalKey) {
  if (Array.isArray(rawChords) && rawChords.length > 0) {
    return rawChords.slice(0, 64).map((c) => {
      const root = NOTE_NAMES.includes(c?.root) ? c.root : musicalKey;
      const quality = VALID_QUALITIES.has(c?.quality) ? c.quality : 'maj';
      const bass = NOTE_NAMES.includes(c?.bass) ? c.bass : undefined;
      return {
        id: typeof c?.id === 'string' && c.id.trim() ? c.id.trim() : genId('ch'),
        root,
        quality,
        ...(bass ? { bass } : {}),
        beats: c?.beats === 2 ? 2 : 4,
      };
    });
  }
  return buildPresetChords(presetName || '4536', musicalKey);
}

function normalizeTokens(rawTokens) {
  if (!Array.isArray(rawTokens)) return [];
  return rawTokens
    .filter((t) => t && typeof t.surface === 'string')
    .map((t) => ({
      id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : genId('tok'),
      surface: t.surface,
      reading: typeof t.reading === 'string' ? t.reading : '',
      ...(typeof t.hiragana === 'string' ? { hiragana: t.hiragana } : {}),
      ...(typeof t.romaji === 'string' ? { romaji: t.romaji } : {}),
      locked: Boolean(t.locked),
      ...(typeof t.chord === 'string' && t.chord.trim() ? { chord: t.chord.trim() } : {}),
    }));
}

function normalizeLine(raw, prevLineById = null) {
  if (typeof raw === 'string') {
    return { id: genId('line'), text: raw, tokens: [], annotation: '' };
  }
  const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : genId('line');
  const text = typeof raw?.text === 'string' ? raw.text : '';
  const chord = typeof raw?.chord === 'string' && raw.chord.trim() ? raw.chord.trim() : undefined;
  const annotation = typeof raw?.annotation === 'string' ? raw.annotation : '';

  let tokens = normalizeTokens(raw?.tokens);
  const prevLine = prevLineById ? prevLineById.get(id) : null;

  if (prevLine) {
    const prevTokens = Array.isArray(prevLine.tokens) ? prevLine.tokens : [];
    const joinedIncoming = tokens.map((t) => t.surface).join('');
    if (text === prevLine.text && tokens.length === 0 && prevTokens.length > 0) {
      // Plain-text roundtrip on unchanged line: preserve all previous tokens & locked readings
      tokens = normalizeTokens(prevTokens);
    } else if (text !== prevLine.text) {
      // Line text was edited: keep locked tokens whose surface still exists in new text so client re-annotation preserves them
      const prevLocked = prevTokens.filter((t) => t.locked && t.surface && text.includes(t.surface));
      if (tokens.length === 0 || joinedIncoming !== text) {
        // Stale tokens left over from old text (or omitted): retain only locked tokens still present in new text
        const incomingLocked = tokens.filter((t) => t.locked && t.surface && text.includes(t.surface));
        const seen = new Set(incomingLocked.map((t) => t.surface));
        const mergedLocked = [...incomingLocked];
        for (const pl of prevLocked) {
          if (!seen.has(pl.surface)) {
            seen.add(pl.surface);
            mergedLocked.push(pl);
          }
        }
        tokens = normalizeTokens(mergedLocked);
      } else if (prevLocked.length > 0) {
        // Incoming tokens match new text; still ensure locked readings on unchanged surfaces are not wiped
        const lockedMap = new Map(prevLocked.map((t) => [t.surface, t]));
        tokens = tokens.map((tok) => {
          const prev = lockedMap.get(tok.surface);
          if (prev && !tok.locked) {
            return { ...tok, reading: prev.reading, locked: true };
          }
          return tok;
        });
      }
    }
  } else if (tokens.length > 0 && tokens.map((t) => t.surface).join('') !== text) {
    // New line with mismatched tokens: retain only locked tokens present in text so client re-annotates cleanly
    tokens = normalizeTokens(tokens.filter((t) => t.locked && t.surface && text.includes(t.surface)));
  }

  return {
    id,
    text,
    tokens,
    ...(chord ? { chord } : {}),
    annotation,
  };
}

function normalizeSection(raw, fallbackIndex = 0, prevLineById = null) {
  const type = VALID_SECTION_TYPES.has(raw?.type) ? raw.type : 'Verse';
  const defaultLabel = type === 'Verse' ? `Verse ${fallbackIndex + 1}` : type;
  const label =
    typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 64) : defaultLabel;
  const rawLines = Array.isArray(raw?.lines) ? raw.lines : [];
  const lines =
    rawLines.length > 0
      ? rawLines.map((l) => normalizeLine(l, prevLineById))
      : [normalizeLine('')];
  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : genId('sec'),
    type,
    label,
    collapsed: Boolean(raw?.collapsed),
    lines,
  };
}

function normalizeScratchNote(raw, nowMs) {
  if (typeof raw === 'string') {
    const content = raw.trim();
    if (!content) return null;
    return { id: genId('note'), content, tag: '意象', createdAt: nowMs };
  }
  const content =
    typeof raw?.content === 'string'
      ? raw.content.trim()
      : typeof raw?.text === 'string'
        ? raw.text.trim()
        : '';
  if (!content) return null;
  const tag =
    typeof raw?.tag === 'string' && raw.tag.trim() ? raw.tag.trim().slice(0, 20) : '意象';
  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : genId('note'),
    content,
    tag,
    createdAt: typeof raw?.createdAt === 'number' ? Math.floor(raw.createdAt) : nowMs,
  };
}

function songNeedsAnnotation(song) {
  if (song.language !== 'ja' && song.language !== 'ko') return false;
  return (song.sections || []).some((sec) =>
    (sec.lines || []).some((l) => {
      const txt = typeof l.text === 'string' ? l.text.trim() : '';
      if (!txt) return false;
      const toks = Array.isArray(l.tokens) ? l.tokens : [];
      if (toks.length === 0) return true;
      // If only locked subset tokens remain after a text edit, joined surface won't equal full text -> needs re-annotation!
      const joined = toks.map((t) => t.surface).join('');
      return joined !== l.text;
    }),
  );
}

function ensureStableSongIds(song, version = 1) {
  const now = Date.now();
  const language =
    song.language === 'ko' || song.language === 'zh-en' || song.language === 'ja'
      ? song.language
      : 'ja';
  const rubyMode =
    song.rubyMode === 'romaji' || song.rubyMode === 'hiragana'
      ? song.rubyMode
      : language === 'ko'
        ? 'romaji'
        : 'hiragana';
  const musicalKey = NOTE_NAMES.includes(song.musicalKey) ? song.musicalKey : 'C';

  return {
    ...song,
    id: typeof song.id === 'string' && song.id.trim() ? song.id.trim() : genId('song'),
    title: typeof song.title === 'string' ? song.title : '未命名工程',
    language,
    rubyMode,
    bpm: typeof song.bpm === 'number' && Number.isFinite(song.bpm) ? song.bpm : 100,
    musicalKey,
    keyMode: song.keyMode === 'minor' ? 'minor' : 'major',
    transpose: typeof song.transpose === 'number' ? song.transpose : 0,
    version,
    sections: Array.isArray(song.sections)
      ? song.sections.map((s, idx) => normalizeSection(s, idx))
      : [],
    chords: Array.isArray(song.chords) ? normalizeChords(song.chords, undefined, musicalKey) : [],
    scratchNotes: Array.isArray(song.scratchNotes)
      ? song.scratchNotes.map((n) => normalizeScratchNote(n, now)).filter(Boolean)
      : [],
    createdAt: typeof song.createdAt === 'number' ? song.createdAt : now,
    updatedAt: typeof song.updatedAt === 'number' ? song.updatedAt : now,
  };
}

function buildLineMap(song) {
  const map = new Map();
  for (const sec of song?.sections || []) {
    for (const l of sec?.lines || []) {
      if (l?.id) map.set(l.id, l);
    }
  }
  return map;
}

function normalizeIncomingProject(bodyData, fixedId, prevSong, nextVersion) {
  const now = Date.now();
  const prevLineMap = prevSong ? buildLineMap(prevSong) : null;

  const title =
    typeof bodyData?.title === 'string' && bodyData.title.trim()
      ? bodyData.title.trim().slice(0, 120)
      : prevSong?.title || '';

  const language =
    bodyData?.language === 'ko' || bodyData?.language === 'zh-en' || bodyData?.language === 'ja'
      ? bodyData.language
      : prevSong?.language || 'ja';

  const rubyMode =
    bodyData?.rubyMode === 'romaji' || bodyData?.rubyMode === 'hiragana'
      ? bodyData.rubyMode
      : prevSong?.rubyMode || (language === 'ko' ? 'romaji' : 'hiragana');

  const bpm =
    typeof bodyData?.bpm === 'number' && Number.isFinite(bodyData.bpm)
      ? Math.max(40, Math.min(240, Math.round(bodyData.bpm)))
      : prevSong?.bpm ?? 100;

  const musicalKey = NOTE_NAMES.includes(bodyData?.musicalKey)
    ? bodyData.musicalKey
    : prevSong?.musicalKey || 'C';

  const keyMode =
    bodyData?.keyMode === 'minor' || bodyData?.keyMode === 'major'
      ? bodyData.keyMode
      : prevSong?.keyMode || 'major';

  const transpose =
    typeof bodyData?.transpose === 'number' && Number.isFinite(bodyData.transpose)
      ? Math.max(-6, Math.min(6, Math.round(bodyData.transpose)))
      : prevSong?.transpose ?? 0;

  const rawSections = Array.isArray(bodyData?.sections)
    ? bodyData.sections
    : prevSong?.sections || [];

  const sections =
    rawSections.length > 0
      ? rawSections.slice(0, 40).map((s, idx) => normalizeSection(s, idx, prevLineMap))
      : [normalizeSection({ type: 'Verse', label: 'Verse 1', lines: [''] }, 0)];

  const chords =
    Array.isArray(bodyData?.chords) || typeof bodyData?.chordPreset === 'string'
      ? normalizeChords(bodyData?.chords, bodyData?.chordPreset, musicalKey)
      : prevSong?.chords || buildPresetChords('4536', musicalKey);

  const rawScratch = Array.isArray(bodyData?.scratchNotes)
    ? bodyData.scratchNotes
    : prevSong?.scratchNotes || [];
  const scratchNotes = rawScratch
    .slice(0, 200)
    .map((n) => normalizeScratchNote(n, now))
    .filter(Boolean);

  const out = {
    id: fixedId,
    title,
    language,
    rubyMode,
    bpm,
    musicalKey,
    keyMode,
    transpose,
    version: nextVersion,
    sections,
    chords,
    scratchNotes,
    createdAt:
      typeof bodyData?.createdAt === 'number'
        ? Math.floor(bodyData.createdAt)
        : prevSong?.createdAt ?? now,
    updatedAt: now,
  };

  if (songNeedsAnnotation(out)) {
    out.needs_annotation = true;
  }

  return out;
}

async function recordHistoryAndChangeLog(env, opts) {
  const {
    libraryId,
    songId,
    prevVersion,
    prevData,
    nextVersion,
    action,
    summary,
    actor,
    tokenId,
    now,
  } = opts;

  const stmts = [];
  if (prevVersion !== null && prevData) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO song_history (id, library_id, song_id, version, data, summary, actor, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      ).bind(genId('hist'), libraryId, songId, prevVersion, prevData, summary || '', actor, now),
    );
    stmts.push(
      env.DB.prepare(
        `DELETE FROM song_history
         WHERE song_id = ?1 AND library_id = ?2
           AND id NOT IN (
             SELECT id FROM song_history
             WHERE song_id = ?1 AND library_id = ?2
             ORDER BY version DESC, created_at DESC
             LIMIT ?3
           )`,
      ).bind(songId, libraryId, MAX_HISTORY_PER_SONG),
    );
  }

  stmts.push(
    env.DB.prepare(
      `INSERT INTO change_logs (id, library_id, song_id, action, from_version, to_version, summary, actor, token_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      genId('chg'),
      libraryId,
      songId,
      action,
      prevVersion,
      nextVersion,
      summary || '',
      actor,
      tokenId || null,
      now,
    ),
  );

  await env.DB.batch(stmts);
}

// ======================== /api/claude/* External Muse API ========================

async function handleClaudeListProjects(libraryId, env) {
  const res = await env.DB.prepare(
    `SELECT id, title, data, version, updated_at
     FROM songs
     WHERE library_id = ?1 AND deleted = 0
     ORDER BY updated_at DESC`,
  )
    .bind(libraryId)
    .all();

  const projects = [];
  for (const row of res.results || []) {
    try {
      const s = JSON.parse(row.data);
      const sections = Array.isArray(s.sections) ? s.sections : [];
      const lineCount = sections.reduce(
        (sum, sec) =>
          sum + (Array.isArray(sec.lines) ? sec.lines.filter((l) => l.text?.trim()).length : 0),
        0,
      );
      projects.push({
        id: row.id,
        title: s.title || row.title,
        language: s.language || 'ja',
        rubyMode: s.rubyMode || 'hiragana',
        bpm: s.bpm ?? 100,
        musicalKey: s.musicalKey || 'C',
        keyMode: s.keyMode || 'major',
        transpose: s.transpose ?? 0,
        sectionCount: sections.length,
        sections: sections.map((sec) => ({ id: sec.id, type: sec.type, label: sec.label })),
        lineCount,
        scratchCount: Array.isArray(s.scratchNotes) ? s.scratchNotes.length : 0,
        version: row.version ?? 1,
        updated_at: row.updated_at,
        updatedAt: row.updated_at,
      });
    } catch {
      // Skip corrupted JSON rows
    }
  }

  return museJsonResponse({ ok: true, count: projects.length, projects, songs: projects });
}

async function handleClaudeGetProject(libraryId, songId, env) {
  const row = await env.DB.prepare(
    'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE id = ?1 AND library_id = ?2 LIMIT 1',
  )
    .bind(songId, libraryId)
    .first();

  if (!row || row.deleted) {
    return museJsonResponse({ ok: false, error: 'Project not found' }, 404);
  }

  let parsed;
  try {
    parsed = JSON.parse(row.data);
  } catch {
    return museJsonResponse({ ok: false, error: 'Corrupted project data' }, 500);
  }

  const normalized = ensureStableSongIds(parsed, row.version ?? 1);
  return museJsonResponse({
    ok: true,
    id: row.id,
    version: row.version ?? 1,
    updated_at: row.updated_at,
    data: normalized,
    song: normalized,
  });
}

async function handleClaudeCreateProject(museAuth, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  let rawData = body && typeof body.data === 'object' && body.data !== null ? body.data : body;
  if (rawData && typeof rawData.song === 'object' && rawData.song !== null && !rawData.title) {
    rawData = rawData.song;
  }
  const title = typeof rawData?.title === 'string' ? rawData.title.trim() : '';
  if (!title) {
    return museJsonResponse({ ok: false, error: 'Field "data.title" is required' }, 400);
  }

  const summary = typeof body?.summary === 'string' ? body.summary.trim().slice(0, 500) : 'Create project via Muse API';
  const id =
    typeof rawData?.id === 'string' && /^[A-Za-z0-9_-]{3,64}$/.test(rawData.id.trim())
      ? rawData.id.trim()
      : genId('song_muse');

  // Ensure ID does not collide with another library or existing project
  const collision = await env.DB.prepare('SELECT id FROM songs WHERE id = ?1 LIMIT 1').bind(id).first();
  const finalId = collision ? genId('song_muse') : id;

  const project = normalizeIncomingProject(rawData, finalId, null, 1);
  const now = project.updatedAt;

  await env.DB.prepare(
    `INSERT INTO songs (id, library_id, title, data, version, updated_at, deleted)
     VALUES (?1, ?2, ?3, ?4, 1, ?5, 0)`,
  )
    .bind(project.id, museAuth.libraryId, project.title, JSON.stringify(project), now)
    .run();

  await recordHistoryAndChangeLog(env, {
    libraryId: museAuth.libraryId,
    songId: project.id,
    prevVersion: null,
    prevData: null,
    nextVersion: 1,
    action: 'create_project',
    summary,
    actor: `muse:${museAuth.label}`,
    tokenId: museAuth.tokenId,
    now,
  });

  return museJsonResponse(
    { ok: true, id: project.id, version: 1, updated_at: now, summary, data: project, song: project },
    201,
  );
}

async function handleClaudePutProject(museAuth, songId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const expectedVersion = body?.expectedVersion;
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return museJsonResponse(
      { ok: false, error: 'Field "expectedVersion" must be a positive integer' },
      400,
    );
  }
  if (!body?.data || typeof body.data !== 'object') {
    return museJsonResponse({ ok: false, error: 'Field "data" must be a project object' }, 400);
  }

  const row = await env.DB.prepare(
    'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE id = ?1 AND library_id = ?2 LIMIT 1',
  )
    .bind(songId, museAuth.libraryId)
    .first();

  if (!row || row.deleted) {
    return museJsonResponse({ ok: false, error: 'Project not found' }, 404);
  }

  const currentVersion = row.version ?? 1;
  if (currentVersion !== expectedVersion) {
    return museJsonResponse(
      {
        ok: false,
        error: 'Version conflict',
        currentVersion,
        expectedVersion,
        updated_at: row.updated_at,
      },
      409,
    );
  }

  let prevSong = null;
  try {
    prevSong = JSON.parse(row.data);
  } catch {
    prevSong = null;
  }

  const nextVersion = currentVersion + 1;
  const summary =
    typeof body.summary === 'string' && body.summary.trim()
      ? body.summary.trim().slice(0, 500)
      : 'Update project via Muse API';

  const rawPutData =
    body.data && typeof body.data.song === 'object' && body.data.song !== null && !body.data.title
      ? body.data.song
      : body.data;
  const nextProject = normalizeIncomingProject(rawPutData, songId, prevSong, nextVersion);
  if (!nextProject.title) {
    return museJsonResponse({ ok: false, error: 'Field "data.title" cannot be empty' }, 400);
  }
  const now = nextProject.updatedAt;

  // Atomic optimistic-lock update: only succeeds if version is still expectedVersion
  const updRes = await env.DB.prepare(
    `UPDATE songs
     SET title = ?1, data = ?2, version = ?3, updated_at = ?4
     WHERE id = ?5 AND library_id = ?6 AND version = ?7 AND deleted = 0`,
  )
    .bind(
      nextProject.title,
      JSON.stringify(nextProject),
      nextVersion,
      now,
      songId,
      museAuth.libraryId,
      expectedVersion,
    )
    .run();

  if (!updRes?.meta?.changes) {
    const latest = await env.DB.prepare(
      'SELECT version, updated_at FROM songs WHERE id = ?1 AND library_id = ?2 LIMIT 1',
    )
      .bind(songId, museAuth.libraryId)
      .first();
    return museJsonResponse(
      {
        ok: false,
        error: 'Version conflict',
        currentVersion: latest?.version ?? currentVersion,
        expectedVersion,
        updated_at: latest?.updated_at ?? row.updated_at,
      },
      409,
    );
  }

  await recordHistoryAndChangeLog(env, {
    libraryId: museAuth.libraryId,
    songId,
    prevVersion: currentVersion,
    prevData: row.data,
    nextVersion,
    action: 'put_project',
    summary,
    actor: `muse:${museAuth.label}`,
    tokenId: museAuth.tokenId,
    now,
  });

  return museJsonResponse({
    ok: true,
    id: songId,
    version: nextVersion,
    updated_at: now,
    summary,
    data: nextProject,
  });
}

async function handleClaudeListFragments(libraryId, url, env) {
  const filterProjectId = (url.searchParams.get('projectId') || '').trim();
  const res = filterProjectId
    ? await env.DB.prepare(
        'SELECT id, title, data, version, updated_at FROM songs WHERE library_id = ?1 AND id = ?2 AND deleted = 0',
      )
        .bind(libraryId, filterProjectId)
        .all()
    : await env.DB.prepare(
        'SELECT id, title, data, version, updated_at FROM songs WHERE library_id = ?1 AND deleted = 0 ORDER BY updated_at DESC',
      )
        .bind(libraryId)
        .all();

  const fragments = [];
  const now = Date.now();
  for (const row of res.results || []) {
    try {
      const s = JSON.parse(row.data);
      const notes = Array.isArray(s.scratchNotes) ? s.scratchNotes : [];
      for (const rawNote of notes) {
        const n = normalizeScratchNote(rawNote, now);
        if (!n) continue;
        fragments.push({
          id: n.id,
          projectId: row.id,
          projectTitle: s.title || row.title,
          text: n.content,
          content: n.content,
          tag: n.tag,
          createdAt: n.createdAt,
        });
      }
    } catch {
      // Skip malformed row
    }
  }

  fragments.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return museJsonResponse({ ok: true, count: fragments.length, fragments });
}

async function handleClaudeAddFragment(museAuth, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const text =
    typeof body?.text === 'string'
      ? body.text.trim()
      : typeof body?.content === 'string'
        ? body.content.trim()
        : '';
  if (!text) {
    return museJsonResponse({ ok: false, error: 'Field "text" is required' }, 400);
  }

  const tag =
    typeof body?.tag === 'string' && body.tag.trim() ? body.tag.trim().slice(0, 20) : '意象';
  const summary =
    typeof body?.summary === 'string' && body.summary.trim()
      ? body.summary.trim().slice(0, 500)
      : 'Add fragment via Muse API';
  const requestedProjectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';

  const row = requestedProjectId
    ? await env.DB.prepare(
        'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE id = ?1 AND library_id = ?2 AND deleted = 0 LIMIT 1',
      )
        .bind(requestedProjectId, museAuth.libraryId)
        .first()
    : await env.DB.prepare(
        'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE library_id = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 1',
      )
        .bind(museAuth.libraryId)
        .first();

  if (!row) {
    return museJsonResponse(
      { ok: false, error: 'Target project not found; create a project first' },
      404,
    );
  }

  const song = ensureStableSongIds(JSON.parse(row.data), row.version ?? 1);
  const now = Date.now();
  const existing = Array.isArray(song.scratchNotes) ? song.scratchNotes : [];
  const dup = existing.find((n) => n.content.trim() === text);
  if (dup) {
    return museJsonResponse({
      ok: true,
      duplicate: true,
      fragment: {
        id: dup.id,
        projectId: song.id,
        projectTitle: song.title,
        text: dup.content,
        content: dup.content,
        tag: dup.tag,
        createdAt: dup.createdAt,
      },
      version: row.version ?? 1,
    });
  }

  const newNote = { id: genId('note'), content: text, tag, createdAt: now };
  const nextVersion = (row.version ?? 1) + 1;
  const updatedSong = {
    ...song,
    version: nextVersion,
    updatedAt: now,
    scratchNotes: [newNote, ...existing],
  };

  await env.DB.prepare(
    'UPDATE songs SET data = ?1, version = ?2, updated_at = ?3 WHERE id = ?4 AND library_id = ?5',
  )
    .bind(JSON.stringify(updatedSong), nextVersion, now, song.id, museAuth.libraryId)
    .run();

  await recordHistoryAndChangeLog(env, {
    libraryId: museAuth.libraryId,
    songId: song.id,
    prevVersion: row.version ?? 1,
    prevData: row.data,
    nextVersion,
    action: 'add_fragment',
    summary,
    actor: `muse:${museAuth.label}`,
    tokenId: museAuth.tokenId,
    now,
  });

  return museJsonResponse(
    {
      ok: true,
      fragment: {
        id: newNote.id,
        projectId: song.id,
        projectTitle: song.title,
        text: newNote.content,
        content: newNote.content,
        tag: newNote.tag,
        createdAt: newNote.createdAt,
      },
      version: nextVersion,
      updated_at: now,
    },
    201,
  );
}

// Legacy /api/muse/songs/:id/scratch & /sections helpers (scoped & versioned)
async function handleMuseLegacyAddScratch(museAuth, songId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  const row = await env.DB.prepare(
    'SELECT id, title, data, version FROM songs WHERE id = ?1 AND library_id = ?2 AND deleted = 0 LIMIT 1',
  )
    .bind(songId, museAuth.libraryId)
    .first();
  if (!row) return museJsonResponse({ ok: false, error: 'Song not found' }, 404);

  const rawItems = Array.isArray(body?.notes) ? body.notes : body?.content || body?.text ? [body] : [];
  if (rawItems.length === 0 || rawItems.length > MAX_SCRATCH_BATCH) {
    return museJsonResponse({ ok: false, error: `Provide 1..${MAX_SCRATCH_BATCH} notes` }, 400);
  }

  const now = Date.now();
  const song = ensureStableSongIds(JSON.parse(row.data), row.version ?? 1);
  const existingSet = new Set(song.scratchNotes.map((n) => n.content.trim()));
  const added = [];
  const skipped = [];
  for (const item of rawItems) {
    const n = normalizeScratchNote(item, now);
    if (!n) continue;
    if (existingSet.has(n.content)) {
      skipped.push(n.content);
      continue;
    }
    existingSet.add(n.content);
    added.push(n);
  }

  const nextVersion = (row.version ?? 1) + 1;
  const updatedSong = { ...song, version: nextVersion, updatedAt: now, scratchNotes: [...added, ...song.scratchNotes] };
  await env.DB.prepare('UPDATE songs SET data = ?1, version = ?2, updated_at = ?3 WHERE id = ?4 AND library_id = ?5')
    .bind(JSON.stringify(updatedSong), nextVersion, now, songId, museAuth.libraryId)
    .run();

  await recordHistoryAndChangeLog(env, {
    libraryId: museAuth.libraryId,
    songId,
    prevVersion: row.version ?? 1,
    prevData: row.data,
    nextVersion,
    action: 'add_scratch',
    summary: body?.summary || `Add ${added.length} scratch note(s)`,
    actor: `muse:${museAuth.label}`,
    tokenId: museAuth.tokenId,
    now,
  });

  return museJsonResponse({
    ok: true,
    songId,
    version: nextVersion,
    inserted: added.length,
    skipped_duplicates: skipped,
    totalScratchNotes: updatedSong.scratchNotes.length,
    updatedAt: now,
  });
}

async function handleMuseLegacyAddSections(museAuth, songId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  const row = await env.DB.prepare(
    'SELECT id, title, data, version FROM songs WHERE id = ?1 AND library_id = ?2 AND deleted = 0 LIMIT 1',
  )
    .bind(songId, museAuth.libraryId)
    .first();
  if (!row) return museJsonResponse({ ok: false, error: 'Song not found' }, 404);

  const song = ensureStableSongIds(JSON.parse(row.data), row.version ?? 1);
  const sections = [...song.sections];
  let addedSections = 0;
  let addedLines = 0;

  if (body?.sectionId || (body?.appendToExisting && body?.sectionLabel)) {
    const idx = sections.findIndex((s) =>
      body.sectionId
        ? s.id === body.sectionId
        : s.label.toLowerCase() === String(body.sectionLabel || '').trim().toLowerCase(),
    );
    if (idx === -1) return museJsonResponse({ ok: false, error: 'Target section not found' }, 404);
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) return museJsonResponse({ ok: false, error: 'lines required' }, 400);
    const newLines = rawLines.slice(0, 100).map((l) => normalizeLine(l));
    const curLines = sections[idx].lines;
    const base = curLines.length === 1 && !curLines[0].text.trim() ? [] : curLines;
    sections[idx] = { ...sections[idx], lines: [...base, ...newLines] };
    addedLines = newLines.length;
  } else {
    const rawSecs = Array.isArray(body?.sections) ? body.sections : [body];
    for (const rs of rawSecs.slice(0, 20)) {
      const norm = normalizeSection(rs, sections.length);
      sections.push(norm);
      addedSections += 1;
      addedLines += norm.lines.length;
    }
  }

  const now = Date.now();
  const nextVersion = (row.version ?? 1) + 1;
  const nextSong = { ...song, sections, version: nextVersion, updatedAt: now };
  if (songNeedsAnnotation(nextSong)) nextSong.needs_annotation = true;

  await env.DB.prepare('UPDATE songs SET data = ?1, version = ?2, updated_at = ?3 WHERE id = ?4 AND library_id = ?5')
    .bind(JSON.stringify(nextSong), nextVersion, now, songId, museAuth.libraryId)
    .run();

  await recordHistoryAndChangeLog(env, {
    libraryId: museAuth.libraryId,
    songId,
    prevVersion: row.version ?? 1,
    prevData: row.data,
    nextVersion,
    action: 'add_sections',
    summary: body?.summary || `Append ${addedSections} section(s), ${addedLines} line(s)`,
    actor: `muse:${museAuth.label}`,
    tokenId: museAuth.tokenId,
    now,
  });

  return museJsonResponse({
    ok: true,
    songId,
    version: nextVersion,
    addedSections,
    addedLines,
    needsAnnotation: Boolean(nextSong.needs_annotation),
    updatedAt: now,
  });
}

// ======================== Owner Version-Aware Cloud Sync ========================

async function handleSyncSongs(libraryId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const incomingSongs = Array.isArray(body?.songs) ? body.songs : [];
  const deletedSongIds = Array.isArray(body?.deletedSongIds) ? body.deletedSongIds : [];

  // Load current cloud rows for this library to evaluate version conflicts accurately
  const existingRes = await env.DB.prepare(
    'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE library_id = ?1',
  )
    .bind(libraryId)
    .all();

  const existingMap = new Map((existingRes.results || []).map((r) => [r.id, r]));
  const conflicts = [];
  const now = Date.now();

  const SEED_TIMESTAMP = 1704067200000;
  const hasExistingCloudSongs = existingMap.size > 0;

  for (const item of incomingSongs) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
    const isLegacyUnsynced = Boolean(item.legacyUnsynced);
    const isDirty = item.dirty !== false; // Backwards-compatible default for legacy clients
    if (!isDirty && !isLegacyUnsynced) continue;

    const existing = existingMap.get(item.id);
    const updatedAt = typeof item.updatedAt === 'number' ? Math.floor(item.updatedAt) : now;
    const title = typeof item.title === 'string' ? item.title : 'Untitled';

    let parsedIncoming;
    try {
      parsedIncoming = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
    } catch {
      continue;
    }

    if (!existing) {
      // Never push untouched seed demos onto an already-populated cloud library
      if (!isDirty && updatedAt <= SEED_TIMESTAMP && hasExistingCloudSongs) {
        continue;
      }
      const normalized = ensureStableSongIds({ ...parsedIncoming, id: item.id, updatedAt }, 1);
      await env.DB.prepare(
        `INSERT INTO songs (id, library_id, title, data, version, updated_at, deleted)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, 0)`,
      )
        .bind(item.id, libraryId, title, JSON.stringify(normalized), updatedAt)
        .run();
      continue;
    }

    const remoteVersion = existing.version ?? 1;
    const hasBaseVersion = typeof item.baseVersion === 'number' && Number.isInteger(item.baseVersion);

    // First sync after v1.1 -> v1.2 upgrade without tracked baseVersion yet:
    if (isLegacyUnsynced && !isDirty) {
      if (existing.deleted || existing.updated_at >= updatedAt) {
        continue;
      }
    }

    // Detect real conflict: local edited on top of an older baseVersion while remote already advanced!
    if (
      !item.force &&
      !existing.deleted &&
      hasBaseVersion &&
      item.baseVersion > 0 &&
      remoteVersion > item.baseVersion
    ) {
      conflicts.push({
        id: item.id,
        localUpdatedAt: updatedAt,
        baseVersion: item.baseVersion,
        remoteVersion,
        remoteUpdatedAt: existing.updated_at,
        remoteData: existing.data,
      });
      continue;
    }

    // If local claims dirty with baseVersion === 0 against an existing non-deleted cloud song that is newer,
    // surface a conflict instead of silently overwriting cloud data.
    if (
      !item.force &&
      !existing.deleted &&
      hasBaseVersion &&
      item.baseVersion <= 0 &&
      existing.updated_at > updatedAt
    ) {
      conflicts.push({
        id: item.id,
        localUpdatedAt: updatedAt,
        baseVersion: 0,
        remoteVersion,
        remoteUpdatedAt: existing.updated_at,
        remoteData: existing.data,
      });
      continue;
    }

    // Legacy client fallback (no baseVersion field at all): skip if remote is newer unless forced
    if (!item.force && !hasBaseVersion && existing.updated_at > updatedAt) {
      continue;
    }

    const nextVersion = remoteVersion + 1;
    const normalized = ensureStableSongIds({ ...parsedIncoming, id: item.id, updatedAt }, nextVersion);

    await env.DB.prepare(
      `UPDATE songs
       SET title = ?1, data = ?2, version = ?3, updated_at = ?4, deleted = 0
       WHERE id = ?5 AND library_id = ?6`,
    )
      .bind(title, JSON.stringify(normalized), nextVersion, updatedAt, item.id, libraryId)
      .run();

    // Keep pre-update snapshot in history so resolving conflicts never loses prior remote/Muse work
    if (!existing.deleted && existing.data) {
      await recordHistoryAndChangeLog(env, {
        libraryId,
        songId: item.id,
        prevVersion: remoteVersion,
        prevData: existing.data,
        nextVersion,
        action: item.force ? 'sync_force_local' : 'sync_push',
        summary: item.force ? 'Conflict resolved: kept local version' : 'Synced local edits',
        actor: 'user',
        tokenId: null,
        now,
      });
    }
  }

  // Handle song deletions (tombstones)
  for (const tomb of deletedSongIds) {
    if (!tomb || typeof tomb.id !== 'string' || !tomb.id.trim()) continue;
    const updatedAt = typeof tomb.updatedAt === 'number' ? Math.floor(tomb.updatedAt) : now;
    const existing = existingMap.get(tomb.id);
    if (existing && existing.updated_at > updatedAt && !existing.deleted) continue;

    await env.DB.prepare(
      `INSERT INTO songs (id, library_id, title, data, version, updated_at, deleted)
       VALUES (?1, ?2, '', '{}', 1, ?3, 1)
       ON CONFLICT(id) DO UPDATE SET
         version = songs.version + 1,
         updated_at = excluded.updated_at,
         deleted = 1
       WHERE songs.library_id = ?2 AND excluded.updated_at >= songs.updated_at`,
    )
      .bind(tomb.id, libraryId, updatedAt)
      .run();
  }

  const [songsRes, recsRes] = await env.DB.batch([
    env.DB.prepare(
      'SELECT id, title, data, version, updated_at, deleted FROM songs WHERE library_id = ?1 ORDER BY updated_at DESC',
    ).bind(libraryId),
    env.DB.prepare(
      'SELECT id, song_id, section_id, mime_type, duration_sec, size_bytes, created_at, updated_at, deleted FROM recordings WHERE library_id = ?1 ORDER BY updated_at DESC',
    ).bind(libraryId),
  ]);

  const songs = (songsRes.results || []).map((row) => ({
    id: row.id,
    title: row.title,
    data: row.data,
    version: row.version ?? 1,
    updatedAt: row.updated_at,
    deleted: Boolean(row.deleted),
  }));

  const recordings = (recsRes.results || []).map((row) => ({
    id: row.id,
    songId: row.song_id,
    sectionId: row.section_id,
    mimeType: row.mime_type,
    durationSec: row.duration_sec,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deleted: Boolean(row.deleted),
  }));

  return jsonResponse({
    ok: true,
    serverTime: Date.now(),
    songs,
    recordings,
    conflicts,
  });
}

async function handlePutRecording(libraryId, recordingId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const songId = typeof body?.songId === 'string' ? body.songId.trim() : '';
  const sectionId = typeof body?.sectionId === 'string' ? body.sectionId.trim() : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : 'audio/webm';
  const durationSec =
    typeof body?.durationSec === 'number' ? Math.max(1, Math.round(body.durationSec)) : 1;
  const createdAt = typeof body?.createdAt === 'number' ? Math.floor(body.createdAt) : Date.now();
  const updatedAt = typeof body?.updatedAt === 'number' ? Math.floor(body.updatedAt) : Date.now();
  const dataBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64 : '';

  if (!songId || !sectionId || !dataBase64) {
    return jsonResponse({ ok: false, error: 'Missing required recording fields' }, 400);
  }
  if (dataBase64.length > MAX_RECORDING_B64_CHARS) {
    return jsonResponse({ ok: false, error: 'Recording exceeds maximum sync size (~4.5MB)' }, 413);
  }

  const chunks = [];
  for (let offset = 0; offset < dataBase64.length; offset += CHUNK_CHAR_SIZE) {
    chunks.push(dataBase64.slice(offset, offset + CHUNK_CHAR_SIZE));
  }

  const sizeBytes = Math.floor((dataBase64.length * 3) / 4);
  const stmts = [
    env.DB.prepare(
      `UPDATE recordings SET deleted = 1, updated_at = ?1
       WHERE library_id = ?2 AND song_id = ?3 AND section_id = ?4 AND id != ?5 AND deleted = 0`,
    ).bind(updatedAt, libraryId, songId, sectionId, recordingId),
    env.DB.prepare('DELETE FROM recording_chunks WHERE recording_id = ?1').bind(recordingId),
    env.DB.prepare(
      `INSERT INTO recordings (id, library_id, song_id, section_id, mime_type, duration_sec, size_bytes, chunk_count, created_at, updated_at, deleted)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0)
       ON CONFLICT(id) DO UPDATE SET
         library_id = excluded.library_id,
         song_id = excluded.song_id,
         section_id = excluded.section_id,
         mime_type = excluded.mime_type,
         duration_sec = excluded.duration_sec,
         size_bytes = excluded.size_bytes,
         chunk_count = excluded.chunk_count,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         deleted = 0`,
    ).bind(
      recordingId,
      libraryId,
      songId,
      sectionId,
      mimeType,
      durationSec,
      sizeBytes,
      chunks.length,
      createdAt,
      updatedAt,
    ),
  ];

  chunks.forEach((slice, idx) => {
    stmts.push(
      env.DB.prepare(
        'INSERT INTO recording_chunks (recording_id, chunk_index, data_b64) VALUES (?1, ?2, ?3)',
      ).bind(recordingId, idx, slice),
    );
  });

  await env.DB.batch(stmts);
  return jsonResponse({ ok: true, id: recordingId, chunkCount: chunks.length, sizeBytes });
}

async function handleGetRecording(libraryId, recordingId, env) {
  const meta = await env.DB.prepare(
    'SELECT id, song_id, section_id, mime_type, duration_sec, size_bytes, created_at, updated_at, deleted FROM recordings WHERE id = ?1 AND library_id = ?2',
  )
    .bind(recordingId, libraryId)
    .first();

  if (!meta || meta.deleted) {
    return jsonResponse({ ok: false, error: 'Recording not found' }, 404);
  }

  const chunkRes = await env.DB.prepare(
    'SELECT data_b64 FROM recording_chunks WHERE recording_id = ?1 ORDER BY chunk_index ASC',
  )
    .bind(recordingId)
    .all();

  const dataBase64 = (chunkRes.results || []).map((r) => r.data_b64).join('');
  return jsonResponse({
    ok: true,
    recording: {
      id: meta.id,
      songId: meta.song_id,
      sectionId: meta.section_id,
      mimeType: meta.mime_type,
      durationSec: meta.duration_sec,
      createdAt: meta.created_at,
      updatedAt: meta.updated_at,
      dataBase64,
    },
  });
}

async function handleDeleteRecording(libraryId, recordingId, env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recordings (id, library_id, song_id, section_id, mime_type, duration_sec, size_bytes, chunk_count, created_at, updated_at, deleted)
       VALUES (?1, ?2, '', '', 'audio/webm', 0, 0, 0, ?3, ?3, 1)
       ON CONFLICT(id) DO UPDATE SET deleted = 1, updated_at = ?3 WHERE recordings.library_id = ?2`,
    ).bind(recordingId, libraryId, now),
    env.DB.prepare('DELETE FROM recording_chunks WHERE recording_id = ?1').bind(recordingId),
  ]);
  return jsonResponse({ ok: true, id: recordingId, deleted: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      const isExternalApi = pathname.startsWith('/api/claude/') || pathname.startsWith('/api/muse/');
      if (isExternalApi && request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: MUSE_CORS_HEADERS });
      }

      if (pathname === '/api/health' && request.method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'nocturne-studio',
          syncConfigured: Boolean(env.SYNC_SECRET),
          museApiVersion: '1.2',
        });
      }

      // ======================== External Muse API (/api/claude/* & /api/muse/*) ========================
      if (isExternalApi) {
        const museAuth = await verifyMuseToken(request, env);
        if (!museAuth.ok) {
          const extra = museAuth.retryAfterSec ? { 'Retry-After': String(museAuth.retryAfterSec) } : {};
          return museJsonResponse({ ok: false, error: museAuth.error }, museAuth.status, extra);
        }

        // Canonical /api/claude/* routes
        if (pathname === '/api/claude/projects') {
          if (request.method === 'GET') return await handleClaudeListProjects(museAuth.libraryId, env);
          if (request.method === 'POST') return await handleClaudeCreateProject(museAuth, request, env);
        }

        const claudeProjMatch = pathname.match(/^\/api\/claude\/projects\/([A-Za-z0-9_-]+)$/);
        if (claudeProjMatch) {
          const pid = claudeProjMatch[1];
          if (request.method === 'GET') return await handleClaudeGetProject(museAuth.libraryId, pid, env);
          if (request.method === 'PUT') return await handleClaudePutProject(museAuth, pid, request, env);
        }

        if (pathname === '/api/claude/fragments') {
          if (request.method === 'GET') return await handleClaudeListFragments(museAuth.libraryId, url, env);
          if (request.method === 'POST') return await handleClaudeAddFragment(museAuth, request, env);
        }

        // Legacy /api/muse/* aliases
        if (pathname === '/api/muse/songs') {
          if (request.method === 'GET') return await handleClaudeListProjects(museAuth.libraryId, env);
          if (request.method === 'POST') return await handleClaudeCreateProject(museAuth, request, env);
        }
        const museScratch = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)\/scratch$/);
        if (museScratch && request.method === 'POST') {
          return await handleMuseLegacyAddScratch(museAuth, museScratch[1], request, env);
        }
        const museSections = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)\/sections$/);
        if (museSections && request.method === 'POST') {
          return await handleMuseLegacyAddSections(museAuth, museSections[1], request, env);
        }
        const museSong = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)$/);
        if (museSong) {
          if (request.method === 'GET') return await handleClaudeGetProject(museAuth.libraryId, museSong[1], env);
          if (request.method === 'PUT') return await handleClaudePutProject(museAuth, museSong[1], request, env);
        }

        return museJsonResponse({ ok: false, error: 'Muse API route not found' }, 404);
      }

      // ======================== Owner-Authenticated API ========================
      const auth = await verifySyncAuth(request, env);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      if (pathname === '/api/auth/verify' && request.method === 'GET') {
        return jsonResponse({ ok: true, libraryId: auth.libraryId });
      }

      if (pathname === '/api/tokens') {
        if (request.method === 'GET') return await handleListTokens(auth.libraryId, env);
        if (request.method === 'POST') return await handleCreateToken(auth.libraryId, request, env);
      }
      const revokeMatch = pathname.match(/^\/api\/tokens\/([A-Za-z0-9_-]+)\/revoke$/);
      if (revokeMatch && request.method === 'POST') {
        return await handleRevokeToken(auth.libraryId, revokeMatch[1], env);
      }

      if (pathname === '/api/sync/songs' && request.method === 'POST') {
        return await handleSyncSongs(auth.libraryId, request, env);
      }

      const recMatch = pathname.match(/^\/api\/recordings\/([A-Za-z0-9_-]+)$/);
      if (recMatch) {
        const recId = recMatch[1];
        if (request.method === 'PUT') return await handlePutRecording(auth.libraryId, recId, request, env);
        if (request.method === 'GET') return await handleGetRecording(auth.libraryId, recId, env);
        if (request.method === 'DELETE') return await handleDeleteRecording(auth.libraryId, recId, env);
      }

      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      // Never log Authorization, x-nocturne-token, or SYNC_SECRET
      console.error(
        JSON.stringify({
          level: 'error',
          path: pathname,
          method: request.method,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return jsonResponse({ ok: false, error: 'Internal server error' }, 500);
    }
  },
};
