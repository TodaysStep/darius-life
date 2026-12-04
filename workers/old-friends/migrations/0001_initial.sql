CREATE TABLE IF NOT EXISTS reunions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  date_start TEXT,
  date_end TEXT,
  timezone TEXT NOT NULL,
  location TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planning',
  organizer_email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  public_token TEXT
);
CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  access_token_hash TEXT NOT NULL UNIQUE,
  invited_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(reunion_id,email)
);
CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  participant_id TEXT NOT NULL REFERENCES participants(id),
  status TEXT NOT NULL,
  place_suggestions TEXT NOT NULL DEFAULT '[]',
  note TEXT DEFAULT '',
  received_at TEXT NOT NULL,
  supersedes_id TEXT
);
CREATE TABLE IF NOT EXISTS availability (
  id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL REFERENCES responses(id),
  participant_id TEXT NOT NULL REFERENCES participants(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  availability TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  event_type TEXT NOT NULL,
  original_payload TEXT NOT NULL,
  interpretation TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_approvals (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  details TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'not_sent'
);
CREATE INDEX IF NOT EXISTS idx_participants_reunion ON participants(reunion_id);
CREATE INDEX IF NOT EXISTS idx_responses_participant ON responses(participant_id,received_at);
CREATE INDEX IF NOT EXISTS idx_availability_date ON availability(date,start_time,end_time);
CREATE INDEX IF NOT EXISTS idx_audit_reunion ON audit_events(reunion_id,created_at);
