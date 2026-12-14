-- Persistent control-plane state.  This migration deliberately does not alter
-- 0001 so an already deployed D1 database can be upgraded without rebuilding
-- application, session, grant or audit data.
CREATE TABLE IF NOT EXISTS admin_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  initialized INTEGER NOT NULL DEFAULT 0 CHECK (initialized IN (0, 1)),
  username TEXT,
  password_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 1,
  setup_completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (initialized = 0 OR (username IS NOT NULL AND password_hash IS NOT NULL))
);

INSERT OR IGNORE INTO admin_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
