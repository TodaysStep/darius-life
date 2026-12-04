CREATE TABLE IF NOT EXISTS request_limits (
  key TEXT NOT NULL,
  window_start TEXT NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY(key,window_start)
);
CREATE INDEX IF NOT EXISTS idx_request_limits_window ON request_limits(window_start);
