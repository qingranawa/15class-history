-- Additive, idempotent account identity safety state. Existing bindings remain unchanged.
CREATE TABLE IF NOT EXISTS roster_identity_failures (
    operation_id TEXT PRIMARY KEY NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    occurred_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_roster_identity_failures_user_time ON roster_identity_failures(user_id, occurred_at);
CREATE TABLE IF NOT EXISTS roster_identity_account_cooldowns (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    cooldown_until INTEGER NOT NULL
);
