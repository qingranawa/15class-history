-- Additive, isolated dynamic public client registry. Existing grants and manual clients unchanged.
CREATE TABLE IF NOT EXISTS mcp_public_dynamic_clients (
    client_id TEXT PRIMARY KEY,
    redirect_uri TEXT NOT NULL UNIQUE,
    callback_origin TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_dynamic_client_origin ON mcp_public_dynamic_clients(callback_origin);
CREATE INDEX IF NOT EXISTS idx_mcp_dynamic_client_expiry ON mcp_public_dynamic_clients(expires_at);
