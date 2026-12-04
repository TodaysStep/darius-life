CREATE TABLE IF NOT EXISTS correspondence_messages (
  id TEXT PRIMARY KEY,
  reunion_id TEXT NOT NULL REFERENCES reunions(id),
  participant_id TEXT REFERENCES participants(id),
  channel TEXT NOT NULL DEFAULT 'manual',
  sender_name TEXT DEFAULT '',
  sender_email TEXT NOT NULL,
  subject TEXT DEFAULT '',
  original_body TEXT NOT NULL,
  external_message_id TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  received_at TEXT NOT NULL,
  interpretation TEXT,
  proposed_response TEXT,
  proposed_status TEXT,
  proposed_availability TEXT NOT NULL DEFAULT '[]',
  proposed_place_suggestions TEXT NOT NULL DEFAULT '[]',
  clarification_question TEXT,
  review_status TEXT NOT NULL DEFAULT 'received',
  reviewed_at TEXT,
  applied_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_correspondence_reunion ON correspondence_messages(reunion_id, received_at);
CREATE INDEX IF NOT EXISTS idx_correspondence_participant ON correspondence_messages(participant_id, received_at);
