-- Nocturne Lyric Studio — Cloudflare D1 Schema (v1.2: Per-Project Versioning, History, Library Isolation, Muse API)
-- Database: nocturne-studio-db

CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_songs_updated ON songs(updated_at);
CREATE INDEX IF NOT EXISTS idx_songs_library ON songs(library_id, deleted, updated_at DESC);

CREATE TABLE IF NOT EXISTS song_history (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL DEFAULT '',
  song_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'muse',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_song_history_song ON song_history(song_id, version DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS change_logs (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL DEFAULT '',
  song_id TEXT,
  action TEXT NOT NULL,
  from_version INTEGER,
  to_version INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'muse',
  token_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_change_logs_created ON change_logs(library_id, created_at DESC);

CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL DEFAULT '',
  song_id TEXT NOT NULL,
  section_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rec_song ON recordings(song_id);
CREATE INDEX IF NOT EXISTS idx_rec_updated ON recordings(updated_at);

CREATE TABLE IF NOT EXISTS recording_chunks (
  recording_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  data_b64 TEXT NOT NULL,
  PRIMARY KEY (recording_id, chunk_index)
);

-- Personal external API tokens (e.g. Muse). Stores ONLY SHA-256 hex hash, NEVER plaintext.
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT 'Muse',
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_status
  ON api_tokens(library_id, revoked_at, created_at DESC);

-- Fixed-window per-token / per-IP basic rate limiter
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);
