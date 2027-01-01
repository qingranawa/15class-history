-- Additive auth transaction storage: legacy user and authorization IDs unchanged.
CREATE TABLE IF NOT EXISTS auth_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  purpose TEXT NOT NULL,
  method TEXT NOT NULL,
  challenge TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  CHECK(expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_auth_transactions_expiry ON auth_transactions(expires_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  session_epoch INTEGER NOT NULL,
  methods TEXT NOT NULL,
  assurance TEXT NOT NULL CHECK(assurance IN ('single','multi','phishing_resistant')),
  authenticated_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  device_label TEXT,
  recent_auth_at INTEGER,
  recent_auth_assurance TEXT,
  recent_auth_purpose TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id,expires_at,revoked_at);
CREATE TABLE IF NOT EXISTS auth_security_events (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  type TEXT NOT NULL,
  method TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_security_events_user ON auth_security_events(user_id,created_at);
CREATE TABLE IF NOT EXISTS auth_trusted_devices (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  secret_hash TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

-- Once migration is installed, rollback of enrollment flags must not bypass existing authentication policy.
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES('auth_policy_migrated','0');
