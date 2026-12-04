ALTER TABLE organizer_sessions ADD COLUMN recovery_token_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_organizer_sessions_recovery ON organizer_sessions(recovery_token_hash);
