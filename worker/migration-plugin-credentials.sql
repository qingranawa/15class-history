-- Additive authentication migration: stores only hashes of scoped plugin
-- credentials and individually revoked JWT sessions.
CREATE TABLE IF NOT EXISTS plugin_credentials (
    id TEXT PRIMARY KEY NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_plugin_credentials_user ON plugin_credentials(user_id);

CREATE TABLE IF NOT EXISTS revoked_session_tokens (
    token_hash TEXT PRIMARY KEY NOT NULL,
    revoked_at INTEGER NOT NULL
);
