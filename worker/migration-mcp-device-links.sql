-- Private MCP authorization device flow: store only secret hashes.
CREATE TABLE IF NOT EXISTS mcp_device_links (
  user_code TEXT PRIMARY KEY NOT NULL,
  secret_hash TEXT UNIQUE NOT NULL,
  scopes TEXT NOT NULL,
  credential_ttl INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_user_id INTEGER REFERENCES users(id),
  consumed_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_device_links_expiry ON mcp_device_links(expires_at);
