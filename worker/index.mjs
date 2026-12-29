/**
 * Nocturne Lyric Studio — Cloudflare Worker (Workers Static Assets + D1 Cloud Sync API)
 *
 * Routes:
 * - GET    /api/health            (public health & sync availability)
 * - GET    /api/auth/verify       (verify studio sync passcode)
 * - POST   /api/sync/songs        (bidirectional LWW songs + tombstones + recording metadata)
 * - PUT    /api/recordings/:id    (upload section humming audio in 256KB D1 chunks)
 * - GET    /api/recordings/:id    (download section humming audio)
 * - DELETE /api/recordings/:id    (tombstone delete section humming audio)
 * - *                             (delegated to Workers Static Assets via env.ASSETS)
 */

const MAX_RECORDING_B64_CHARS = 6_000_000; // ~4.5 MB audio (plenty for 60s Opus/AAC humming)
const CHUNK_CHAR_SIZE = 262_144; // 256 KB chars per D1 row (safely under 1 MB statement/row limit)

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function sha256Bytes(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

/**
 * Constant-time token verification against env.SYNC_SECRET using SHA-256 + timingSafeEqual.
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

  return jsonResponse({
    ok: true,
    serverTime: Date.now(),
    songs,
    recordings,
  });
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
    // Mark superseded recordings for the same section as deleted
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
      if (pathname === '/api/health' && request.method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'nocturne-studio',
          syncConfigured: Boolean(env.SYNC_SECRET),
        });
      }

      const auth = await verifySyncAuth(request, env);
      if (!auth.ok) {
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      if (pathname === '/api/auth/verify' && request.method === 'GET') {
        return jsonResponse({ ok: true });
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
