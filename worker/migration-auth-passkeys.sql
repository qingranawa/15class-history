-- Additive migration: preserve original integer users.id and all existing data.
CREATE TABLE IF NOT EXISTS auth_passkey_user_handles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    user_handle TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS auth_passkeys (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    device_type TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up INTEGER NOT NULL DEFAULT 0 CHECK (backed_up IN (0, 1)),
    transports TEXT NOT NULL DEFAULT '[]',
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_passkeys_user_active ON auth_passkeys(user_id, revoked_at);
-- Preserve established security policy even if new enrollment is disabled.
CREATE TRIGGER IF NOT EXISTS auth_passkeys_mark_policy
AFTER INSERT ON auth_passkeys WHEN NEW.revoked_at IS NULL
BEGIN
    UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;
