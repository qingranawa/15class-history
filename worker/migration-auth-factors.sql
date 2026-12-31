-- Additive. Existing user IDs and credentials remain unchanged.
CREATE TABLE IF NOT EXISTS auth_totp (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  encrypted_secret TEXT NOT NULL,
  key_version TEXT NOT NULL,
  enabled_at INTEGER NOT NULL,
  last_verified_step INTEGER NOT NULL CHECK(last_verified_step >= 0),
  revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS auth_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS auth_recovery_codes_user ON auth_recovery_codes(user_id, consumed_at);

-- Keep legacy authentication from silently reappearing after MFA enrollment.
CREATE TRIGGER IF NOT EXISTS auth_totp_policy_after_insert
AFTER INSERT ON auth_totp WHEN NEW.revoked_at IS NULL
BEGIN
  UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;
CREATE TRIGGER IF NOT EXISTS auth_totp_policy_after_reenable
AFTER UPDATE OF revoked_at ON auth_totp WHEN NEW.revoked_at IS NULL
BEGIN
  UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;
