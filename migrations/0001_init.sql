CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  upstream_url TEXT NOT NULL,
  auth_type TEXT NOT NULL CHECK(auth_type IN ('none','bearer','headers')),
  credentials_encrypted TEXT,
  credential_key_version TEXT NOT NULL DEFAULT 'v1',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  auth_epoch INTEGER NOT NULL DEFAULT 1,
  last_test_status TEXT,
  last_test_at TEXT,
  last_test_latency_ms INTEGER,
  last_test_protocol TEXT,
  last_test_tool_count INTEGER,
  last_test_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS mcp_sessions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id),
  subject_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  auth_epoch INTEGER NOT NULL,
  upstream_session_encrypted TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sessions_app ON mcp_sessions(app_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON mcp_sessions(expires_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  app_id TEXT,
  actor_id TEXT,
  action TEXT NOT NULL,
  status INTEGER,
  duration_ms INTEGER,
  request_id TEXT NOT NULL,
  metadata TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_logs_time ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_logs_app ON audit_logs(app_id);

CREATE TABLE IF NOT EXISTS revoked_slugs (
  slug TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  revoked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  window_started INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_started);

CREATE TABLE IF NOT EXISTS oauth_grants (
  grant_id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id),
  subject_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_grants_app ON oauth_grants(app_id);
CREATE INDEX IF NOT EXISTS idx_grants_subject ON oauth_grants(subject_id);
