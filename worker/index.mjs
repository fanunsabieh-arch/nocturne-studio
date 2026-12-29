/**
 * Nocturne Lyric Studio — Cloudflare Worker (Workers Static Assets + D1 Cloud Sync + Muse API)
 *
 * Owner-Authenticated Routes (Authorization: Bearer <SYNC_SECRET>):
 * - GET    /api/auth/verify            (verify studio sync passcode)
 * - POST   /api/sync/songs             (bidirectional LWW songs + tombstones + recording metadata)
 * - PUT    /api/recordings/:id         (upload section humming audio in 256KB D1 chunks)
 * - GET    /api/recordings/:id         (download section humming audio)
 * - DELETE /api/recordings/:id         (tombstone delete section humming audio)
 * - GET    /api/tokens                 (list personal API tokens; never returns token_hash)
 * - POST   /api/tokens                 (create 32-byte base64url API token; plaintext returned ONCE)
 * - POST   /api/tokens/:id/revoke      (revoke a personal API token immediately)
 *
 * External Muse API Routes (Authorization: Bearer <muse_token> or X-Muse-Token):
 * - GET    /api/muse/songs             (list songs summary)
 * - GET    /api/muse/songs/:id         (read full song document)
 * - POST   /api/muse/songs             (create new song in full or minimalist format)
 * - POST   /api/muse/songs/:id/scratch (insert single or batch scratchpad inspiration notes)
 * - POST   /api/muse/songs/:id/sections(append section or lines to existing section)
 * - PATCH  /api/muse/songs/:id         (update metadata / chords / annotations preserving locked readings)
 *
 * Public Routes:
 * - GET    /api/health                 (health status)
 * - *                                  (Workers Static Assets via env.ASSETS)
 */

const MAX_RECORDING_B64_CHARS = 6_000_000;
const CHUNK_CHAR_SIZE = 262_144;
const MAX_SCRATCH_BATCH = 50;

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
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Muse-Token',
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

function museJsonResponse(payload, status = 200) {
  return jsonResponse(payload, status, MUSE_CORS_HEADERS);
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
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

function generateBase64UrlToken(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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
    return { ok: false, status: 401, error: 'Missing Authorization Bearer passcode' };
  }
  const provided = match[1].trim();
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(secret)]);
  if (a.byteLength !== b.byteLength || !crypto.subtle.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Invalid sync passcode' };
  }
  return { ok: true };
}

/**
 * Verify external Muse API token by SHA-256 hash lookup in api_tokens (revoked_at IS NULL).
 * Unified 401 error avoids leaking whether a token is non-existent vs revoked.
 */
async function verifyMuseToken(request, env) {
  let raw = '';
  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearer) {
    raw = bearer[1].trim();
  } else {
    raw = (request.headers.get('X-Muse-Token') || '').trim();
  }

  if (!raw) {
    return { ok: false, status: 401, error: 'Invalid or revoked API token' };
  }

  const hash = await sha256Hex(raw);
  const row = await env.DB.prepare(
    'SELECT id, label FROM api_tokens WHERE token_hash = ?1 AND revoked_at IS NULL LIMIT 1',
  )
    .bind(hash)
    .first();

  if (!row) {
    return { ok: false, status: 401, error: 'Invalid or revoked API token' };
  }

  await env.DB.prepare('UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2')
    .bind(Date.now(), row.id)
    .run();

  return { ok: true, tokenId: row.id, label: row.label };
}

// ======================== Owner Token Management Endpoints ========================

async function handleListTokens(env) {
  const res = await env.DB.prepare(
    `SELECT id, label, created_at, last_used_at, revoked_at
     FROM api_tokens
     ORDER BY (revoked_at IS NOT NULL) ASC, created_at DESC`,
  ).all();

  const tokens = (res.results || []).map((row) => ({
    id: row.id,
    label: row.label,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
    revokedAt: row.revoked_at ?? null,
    isRevoked: row.revoked_at !== null && row.revoked_at !== undefined,
  }));

  return jsonResponse({ ok: true, tokens });
}

async function handleCreateToken(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const rawLabel = typeof body?.label === 'string' ? body.label.trim() : '';
  const label = (rawLabel || 'Muse').slice(0, 64);
  const id = genId('tok');
  const token = generateBase64UrlToken(32); // 256-bit base64url (43 chars)
  const hash = await sha256Hex(token);
  const createdAt = Date.now();

  await env.DB.prepare(
    'INSERT INTO api_tokens (id, label, token_hash, created_at) VALUES (?1, ?2, ?3, ?4)',
  )
    .bind(id, label, hash, createdAt)
    .run();

  // Plaintext token returned ONLY ONCE; database only retains SHA-256 hash
  return jsonResponse({ ok: true, id, label, token, createdAt }, 201);
}

async function handleRevokeToken(tokenId, env) {
  const now = Date.now();
  const res = await env.DB.prepare(
    'UPDATE api_tokens SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL',
  )
    .bind(now, tokenId)
    .run();

  const changed = Boolean(res?.meta?.changes && res.meta.changes > 0);
  return jsonResponse({ ok: true, id: tokenId, revoked: changed });
}

// ======================== Chord Preset Helpers for Muse ========================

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

function normalizeLine(raw) {
  if (typeof raw === 'string') {
    return {
      id: genId('line'),
      text: raw,
      tokens: [],
      annotation: '',
    };
  }
  const text = typeof raw?.text === 'string' ? raw.text : '';
  const tokens = normalizeTokens(raw?.tokens);
  const chord = typeof raw?.chord === 'string' && raw.chord.trim() ? raw.chord.trim() : undefined;
  const annotation = typeof raw?.annotation === 'string' ? raw.annotation : '';
  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : genId('line'),
    text,
    tokens,
    ...(chord ? { chord } : {}),
    annotation,
  };
}

function normalizeSection(raw, fallbackIndex = 0) {
  const type = VALID_SECTION_TYPES.has(raw?.type) ? raw.type : 'Verse';
  const defaultLabel = type === 'Verse' ? `Verse ${fallbackIndex + 1}` : type;
  const label =
    typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 64) : defaultLabel;
  const rawLines = Array.isArray(raw?.lines) ? raw.lines : [];
  const lines = rawLines.length > 0 ? rawLines.map(normalizeLine) : [normalizeLine('')];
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
  const content = typeof raw?.content === 'string' ? raw.content.trim() : '';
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
  return song.sections.some((sec) =>
    sec.lines.some((l) => typeof l.text === 'string' && l.text.trim().length > 0 && (!Array.isArray(l.tokens) || l.tokens.length === 0)),
  );
}

async function loadActiveSong(songId, env) {
  const row = await env.DB.prepare(
    'SELECT id, title, data, updated_at, deleted FROM songs WHERE id = ?1 LIMIT 1',
  )
    .bind(songId)
    .first();

  if (!row || row.deleted) return null;
  try {
    const parsed = JSON.parse(row.data);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function saveSongToD1(song, env) {
  const now = Date.now();
  const stamped = { ...song, updatedAt: now };
  await env.DB.prepare(
    `INSERT INTO songs (id, title, data, updated_at, deleted)
     VALUES (?1, ?2, ?3, ?4, 0)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       data = excluded.data,
       updated_at = excluded.updated_at,
       deleted = 0`,
  )
    .bind(stamped.id, stamped.title, JSON.stringify(stamped), now)
    .run();
  return stamped;
}

// ======================== Muse External API Handlers ========================

async function handleMuseListSongs(env) {
  const res = await env.DB.prepare(
    'SELECT id, title, data, updated_at FROM songs WHERE deleted = 0 ORDER BY updated_at DESC',
  ).all();

  const songs = [];
  for (const row of res.results || []) {
    try {
      const s = JSON.parse(row.data);
      const sections = Array.isArray(s.sections) ? s.sections : [];
      const lineCount = sections.reduce(
        (sum, sec) => sum + (Array.isArray(sec.lines) ? sec.lines.filter((l) => l.text?.trim()).length : 0),
        0,
      );
      songs.push({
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
        needsAnnotation: Boolean(s.needs_annotation),
        updatedAt: row.updated_at,
      });
    } catch {
      // Skip corrupted JSON rows cleanly
    }
  }

  return museJsonResponse({ ok: true, count: songs.length, songs });
}

async function handleMuseGetSong(songId, env) {
  const song = await loadActiveSong(songId, env);
  if (!song) {
    return museJsonResponse({ ok: false, error: 'Song not found' }, 404);
  }
  return museJsonResponse({ ok: true, song });
}

async function handleMuseCreateSong(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return museJsonResponse({ ok: false, error: 'Field "title" is required' }, 400);
  }

  const now = Date.now();
  const language =
    body.language === 'ko' || body.language === 'zh-en' || body.language === 'ja'
      ? body.language
      : 'ja';
  const rubyMode =
    body.rubyMode === 'romaji' || body.rubyMode === 'hiragana'
      ? body.rubyMode
      : language === 'ko'
        ? 'romaji'
        : 'hiragana';
  const bpm =
    typeof body.bpm === 'number' && Number.isFinite(body.bpm)
      ? Math.max(40, Math.min(240, Math.round(body.bpm)))
      : 100;
  const musicalKey = NOTE_NAMES.includes(body.musicalKey) ? body.musicalKey : 'C';
  const keyMode = body.keyMode === 'minor' ? 'minor' : 'major';
  const transpose =
    typeof body.transpose === 'number' && Number.isFinite(body.transpose)
      ? Math.max(-6, Math.min(6, Math.round(body.transpose)))
      : 0;

  const rawSections = Array.isArray(body.sections) ? body.sections : [];
  const sections =
    rawSections.length > 0
      ? rawSections.slice(0, 40).map((s, idx) => normalizeSection(s, idx))
      : [normalizeSection({ type: 'Verse', label: 'Verse 1', lines: [''] }, 0)];

  const chords = normalizeChords(body.chords, body.chordPreset, musicalKey);

  const rawScratch = Array.isArray(body.scratchNotes) ? body.scratchNotes : [];
  const scratchNotes = rawScratch
    .slice(0, MAX_SCRATCH_BATCH)
    .map((n) => normalizeScratchNote(n, now))
    .filter(Boolean);

  const id =
    typeof body.id === 'string' && /^[A-Za-z0-9_-]{3,64}$/.test(body.id.trim())
      ? body.id.trim()
      : genId('song_muse');

  const draft = {
    id,
    title: title.slice(0, 120),
    language,
    rubyMode,
    bpm,
    musicalKey,
    keyMode,
    transpose,
    sections,
    chords,
    scratchNotes,
    createdAt: typeof body.createdAt === 'number' ? Math.floor(body.createdAt) : now,
    updatedAt: now,
  };

  if (songNeedsAnnotation(draft)) {
    draft.needs_annotation = true;
  }

  const saved = await saveSongToD1(draft, env);
  return museJsonResponse({ ok: true, song: saved }, 201);
}

async function handleMuseAddScratch(songId, request, env) {
  const song = await loadActiveSong(songId, env);
  if (!song) {
    return museJsonResponse({ ok: false, error: 'Song not found' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const rawItems = Array.isArray(body?.notes)
    ? body.notes
    : body?.content
      ? [body]
      : [];

  if (rawItems.length === 0) {
    return museJsonResponse(
      { ok: false, error: 'Provide "content" or a non-empty "notes" array' },
      400,
    );
  }
  if (rawItems.length > MAX_SCRATCH_BATCH) {
    return museJsonResponse(
      { ok: false, error: `Batch size exceeds limit of ${MAX_SCRATCH_BATCH} notes` },
      400,
    );
  }

  const now = Date.now();
  const existing = Array.isArray(song.scratchNotes) ? song.scratchNotes : [];
  const existingSet = new Set(existing.map((n) => String(n.content || '').trim()));

  const added = [];
  const skippedDuplicates = [];
  for (const item of rawItems) {
    const normalized = normalizeScratchNote(item, now);
    if (!normalized) continue;
    if (existingSet.has(normalized.content)) {
      skippedDuplicates.push(normalized.content);
      continue;
    }
    existingSet.add(normalized.content);
    added.push(normalized);
  }

  const updatedSong = {
    ...song,
    scratchNotes: [...added, ...existing],
  };

  const saved = await saveSongToD1(updatedSong, env);
  return museJsonResponse({
    ok: true,
    songId: saved.id,
    inserted: added.length,
    skipped_duplicates: skippedDuplicates,
    totalScratchNotes: saved.scratchNotes.length,
    updatedAt: saved.updatedAt,
  });
}

async function handleMuseAddSections(songId, request, env) {
  const song = await loadActiveSong(songId, env);
  if (!song) {
    return museJsonResponse({ ok: false, error: 'Song not found' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const sections = Array.isArray(song.sections) ? [...song.sections] : [];
  let addedSections = 0;
  let addedLines = 0;

  // Case 1: Append lines to an existing section by sectionId or sectionLabel
  if (body?.sectionId || (body?.appendToExisting && body?.sectionLabel)) {
    const targetIdx = sections.findIndex((s) =>
      body.sectionId
        ? s.id === body.sectionId
        : String(s.label || '').toLowerCase() === String(body.sectionLabel || '').trim().toLowerCase(),
    );
    if (targetIdx === -1) {
      return museJsonResponse({ ok: false, error: 'Target section not found' }, 404);
    }
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      return museJsonResponse({ ok: false, error: 'Field "lines" must be a non-empty array' }, 400);
    }
    const newLines = rawLines.slice(0, 100).map(normalizeLine);
    const target = sections[targetIdx];
    const existingLines = Array.isArray(target.lines) ? target.lines : [];
    // Drop a lone blank placeholder line if the section was empty
    const cleanedExisting =
      existingLines.length === 1 && !existingLines[0].text?.trim() ? [] : existingLines;
    sections[targetIdx] = {
      ...target,
      lines: [...cleanedExisting, ...newLines],
    };
    addedLines = newLines.length;
  } else {
    // Case 2: Append one or more new sections
    const rawNewSections = Array.isArray(body?.sections)
      ? body.sections
      : body?.lines || body?.label || body?.type
        ? [body]
        : [];
    if (rawNewSections.length === 0) {
      return museJsonResponse(
        { ok: false, error: 'Provide section fields ("label"/"type"/"lines") or a "sections" array' },
        400,
      );
    }
    for (const rawSec of rawNewSections.slice(0, 20)) {
      const normalized = normalizeSection(rawSec, sections.length);
      sections.push(normalized);
      addedSections += 1;
      addedLines += normalized.lines.length;
    }
  }

  const nextSong = { ...song, sections };
  if (songNeedsAnnotation(nextSong)) {
    nextSong.needs_annotation = true;
  }

  const saved = await saveSongToD1(nextSong, env);
  return museJsonResponse({
    ok: true,
    songId: saved.id,
    addedSections,
    addedLines,
    needsAnnotation: Boolean(saved.needs_annotation),
    updatedAt: saved.updatedAt,
  });
}

async function handleMusePatchSong(songId, request, env) {
  const song = await loadActiveSong(songId, env);
  if (!song) {
    return museJsonResponse({ ok: false, error: 'Song not found' }, 404);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return museJsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const next = { ...song };
  if (typeof body.title === 'string' && body.title.trim()) {
    next.title = body.title.trim().slice(0, 120);
  }
  if (body.language === 'ja' || body.language === 'ko' || body.language === 'zh-en') {
    next.language = body.language;
  }
  if (body.rubyMode === 'hiragana' || body.rubyMode === 'romaji') {
    next.rubyMode = body.rubyMode;
  }
  if (typeof body.bpm === 'number' && Number.isFinite(body.bpm)) {
    next.bpm = Math.max(40, Math.min(240, Math.round(body.bpm)));
  }
  if (NOTE_NAMES.includes(body.musicalKey)) {
    next.musicalKey = body.musicalKey;
  }
  if (body.keyMode === 'major' || body.keyMode === 'minor') {
    next.keyMode = body.keyMode;
  }
  if (typeof body.transpose === 'number' && Number.isFinite(body.transpose)) {
    next.transpose = Math.max(-6, Math.min(6, Math.round(body.transpose)));
  }
  if (Array.isArray(body.chords) || typeof body.chordPreset === 'string') {
    next.chords = normalizeChords(body.chords, body.chordPreset, next.musicalKey || 'C');
  }

  // Targeted line updates (strictly preserve locked user readings!)
  if (Array.isArray(body.lineUpdates) && body.lineUpdates.length > 0) {
    const updateMap = new Map();
    for (const u of body.lineUpdates) {
      if (u && typeof u.lineId === 'string') updateMap.set(u.lineId, u);
    }

    next.sections = (next.sections || []).map((sec) => ({
      ...sec,
      lines: (sec.lines || []).map((line) => {
        const patch = updateMap.get(line.id);
        if (!patch) return line;

        const nextLine = { ...line };
        if (typeof patch.annotation === 'string') {
          nextLine.annotation = patch.annotation;
        }
        if (patch.chord === null || patch.chord === '') {
          delete nextLine.chord;
        } else if (typeof patch.chord === 'string' && patch.chord.trim()) {
          nextLine.chord = patch.chord.trim();
        }
        if (typeof patch.text === 'string' && patch.text !== line.text) {
          nextLine.text = patch.text;
          // Retain ONLY locked tokens whose surface still exists in new text so background re-annotation preserves them
          const preservedLocked = (Array.isArray(line.tokens) ? line.tokens : []).filter(
            (t) => t.locked && t.surface && patch.text.includes(t.surface),
          );
          nextLine.tokens = preservedLocked;
          next.needs_annotation = true;
        }
        return nextLine;
      }),
    }));
  }

  if (songNeedsAnnotation(next)) {
    next.needs_annotation = true;
  }

  const saved = await saveSongToD1(next, env);
  return museJsonResponse({ ok: true, song: saved });
}

// ======================== Owner Cloud Sync Handlers ========================

async function handleSyncSongs(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const incomingSongs = Array.isArray(body?.songs) ? body.songs : [];
  const deletedSongIds = Array.isArray(body?.deletedSongIds) ? body.deletedSongIds : [];
  const statements = [];

  for (const item of incomingSongs) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
    const updatedAt = typeof item.updatedAt === 'number' ? Math.floor(item.updatedAt) : Date.now();
    const title = typeof item.title === 'string' ? item.title : 'Untitled';
    const dataStr = typeof item.data === 'string' ? item.data : JSON.stringify(item);
    statements.push(
      env.DB.prepare(
        `INSERT INTO songs (id, title, data, updated_at, deleted)
         VALUES (?1, ?2, ?3, ?4, 0)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           data = excluded.data,
           updated_at = excluded.updated_at,
           deleted = 0
         WHERE excluded.updated_at >= songs.updated_at`,
      ).bind(item.id, title, dataStr, updatedAt),
    );
  }

  for (const tomb of deletedSongIds) {
    if (!tomb || typeof tomb.id !== 'string' || !tomb.id.trim()) continue;
    const updatedAt = typeof tomb.updatedAt === 'number' ? Math.floor(tomb.updatedAt) : Date.now();
    statements.push(
      env.DB.prepare(
        `INSERT INTO songs (id, title, data, updated_at, deleted)
         VALUES (?1, '', '{}', ?2, 1)
         ON CONFLICT(id) DO UPDATE SET
           updated_at = excluded.updated_at,
           deleted = 1
         WHERE excluded.updated_at >= songs.updated_at`,
      ).bind(tomb.id, updatedAt),
    );
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  const [songsRes, recsRes] = await env.DB.batch([
    env.DB.prepare('SELECT id, title, data, updated_at, deleted FROM songs ORDER BY updated_at DESC'),
    env.DB.prepare(
      'SELECT id, song_id, section_id, mime_type, duration_sec, size_bytes, created_at, updated_at, deleted FROM recordings ORDER BY updated_at DESC',
    ),
  ]);

  const songs = (songsRes.results || []).map((row) => ({
    id: row.id,
    title: row.title,
    data: row.data,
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

  return jsonResponse({ ok: true, serverTime: Date.now(), songs, recordings });
}

async function handlePutRecording(recordingId, request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const songId = typeof body?.songId === 'string' ? body.songId.trim() : '';
  const sectionId = typeof body?.sectionId === 'string' ? body.sectionId.trim() : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : 'audio/webm';
  const durationSec = typeof body?.durationSec === 'number' ? Math.max(1, Math.round(body.durationSec)) : 1;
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
       WHERE song_id = ?2 AND section_id = ?3 AND id != ?4 AND deleted = 0`,
    ).bind(updatedAt, songId, sectionId, recordingId),
    env.DB.prepare('DELETE FROM recording_chunks WHERE recording_id = ?1').bind(recordingId),
    env.DB.prepare(
      `INSERT INTO recordings (id, song_id, section_id, mime_type, duration_sec, size_bytes, chunk_count, created_at, updated_at, deleted)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0)
       ON CONFLICT(id) DO UPDATE SET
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

async function handleGetRecording(recordingId, env) {
  const meta = await env.DB.prepare(
    'SELECT id, song_id, section_id, mime_type, duration_sec, size_bytes, created_at, updated_at, deleted FROM recordings WHERE id = ?1',
  )
    .bind(recordingId)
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

async function handleDeleteRecording(recordingId, env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recordings (id, song_id, section_id, mime_type, duration_sec, size_bytes, chunk_count, created_at, updated_at, deleted)
       VALUES (?1, '', '', 'audio/webm', 0, 0, 0, ?2, ?2, 1)
       ON CONFLICT(id) DO UPDATE SET deleted = 1, updated_at = ?2`,
    ).bind(recordingId, now),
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
      // CORS preflight for external Muse API callers
      if (pathname.startsWith('/api/muse/') && request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: MUSE_CORS_HEADERS });
      }

      if (pathname === '/api/health' && request.method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'nocturne-studio',
          syncConfigured: Boolean(env.SYNC_SECRET),
          museApiEnabled: true,
        });
      }

      // ======================== Muse External API ========================
      if (pathname.startsWith('/api/muse/')) {
        const museAuth = await verifyMuseToken(request, env);
        if (!museAuth.ok) {
          return museJsonResponse({ ok: false, error: museAuth.error }, museAuth.status);
        }

        if (pathname === '/api/muse/songs') {
          if (request.method === 'GET') return await handleMuseListSongs(env);
          if (request.method === 'POST') return await handleMuseCreateSong(request, env);
        }

        const scratchMatch = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)\/scratch$/);
        if (scratchMatch && request.method === 'POST') {
          return await handleMuseAddScratch(scratchMatch[1], request, env);
        }

        const sectionsMatch = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)\/sections$/);
        if (sectionsMatch && request.method === 'POST') {
          return await handleMuseAddSections(sectionsMatch[1], request, env);
        }

        const songMatch = pathname.match(/^\/api\/muse\/songs\/([A-Za-z0-9_-]+)$/);
        if (songMatch) {
          if (request.method === 'GET') return await handleMuseGetSong(songMatch[1], env);
          if (request.method === 'PATCH') return await handleMusePatchSong(songMatch[1], request, env);
        }

        return museJsonResponse({ ok: false, error: 'Muse API route not found' }, 404);
      }

      // ======================== Owner-Authenticated API ========================
      const auth = await verifySyncAuth(request, env);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      if (pathname === '/api/auth/verify' && request.method === 'GET') {
        return jsonResponse({ ok: true });
      }

      // Personal API Token management (owner-only!)
      if (pathname === '/api/tokens') {
        if (request.method === 'GET') return await handleListTokens(env);
        if (request.method === 'POST') return await handleCreateToken(request, env);
      }
      const revokeMatch = pathname.match(/^\/api\/tokens\/([A-Za-z0-9_-]+)\/revoke$/);
      if (revokeMatch && request.method === 'POST') {
        return await handleRevokeToken(revokeMatch[1], env);
      }

      if (pathname === '/api/sync/songs' && request.method === 'POST') {
        return await handleSyncSongs(request, env);
      }

      const recMatch = pathname.match(/^\/api\/recordings\/([A-Za-z0-9_-]+)$/);
      if (recMatch) {
        const recId = recMatch[1];
        if (request.method === 'PUT') return await handlePutRecording(recId, request, env);
        if (request.method === 'GET') return await handleGetRecording(recId, env);
        if (request.method === 'DELETE') return await handleDeleteRecording(recId, env);
      }

      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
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
