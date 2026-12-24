CREATE TABLE IF NOT EXISTS kv_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/json',
  etag TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
