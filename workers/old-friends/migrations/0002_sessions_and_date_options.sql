CREATE TABLE IF NOT EXISTS organizer_sessions (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_organizer_sessions_reunion ON organizer_sessions(reunion_id);
CREATE TABLE IF NOT EXISTS date_options (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  timezone TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_date_options_reunion ON date_options(reunion_id,date);
