-- Nocturne Lyric Studio — Cloudflare D1 Schema (idempotent)
-- Database: nocturne-studio-db

CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_songs_updated ON songs(updated_at);

CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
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
  label TEXT NOT NULL DEFAULT 'Muse',
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_status
  ON api_tokens(revoked_at, created_at DESC);
