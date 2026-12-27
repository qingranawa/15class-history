-- Independent public OAuth authorization. Existing site and Sites credentials unchanged.
CREATE TABLE IF NOT EXISTS mcp_oauth_requests (
    request_hash TEXT PRIMARY KEY,
    browser_hash TEXT NOT NULL,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    resource TEXT NOT NULL,
    scope TEXT NOT NULL,
    state TEXT NOT NULL,
    challenge TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    expires_at INTEGER NOT NULL,
    resolved_at INTEGER,
    code_hash TEXT UNIQUE,
    code_expires_at INTEGER,
    consumed_grant TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_requests_expiry ON mcp_oauth_requests(expires_at);

CREATE TABLE IF NOT EXISTS mcp_oauth_grants (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    resource TEXT NOT NULL,
    scope TEXT NOT NULL,
    access_hash TEXT NOT NULL UNIQUE,
    refresh_hash TEXT NOT NULL UNIQUE,
    access_expires_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    revoked_at INTEGER,
    revocation_id TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_grants_user ON mcp_oauth_grants(user_id);

CREATE TABLE IF NOT EXISTS mcp_oauth_used_refresh (
    token_hash TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id)
);


CREATE TABLE IF NOT EXISTS mcp_oauth_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    used INTEGER NOT NULL CHECK (used >= 1)
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_limit_expiry ON mcp_oauth_rate_limits(window_start);
