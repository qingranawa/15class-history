-- Candidate-only additive migration. Verify the exact old schema before a
-- single atomic D1 batch. Do not replay ALTER TABLE after successful application.
-- A complete previously applied migration is verified, never re-executed.
-- Neither this migration nor its new storage enables recent verification.

ALTER TABLE users ADD COLUMN security_credential_version INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(security_credential_version) = 'integer'
        AND security_credential_version BETWEEN 0 AND 9007199254740991);

-- The existing session id is already unique. This parent key also binds
-- a grant's account to the session owner at the database layer.
CREATE UNIQUE INDEX idx_auth_sessions_recent_owner
    ON auth_sessions(id, user_id);

CREATE TABLE auth_recent_grants (
    session_id TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (scope = 'account_metadata'),
    session_epoch INTEGER NOT NULL
        CHECK (typeof(session_epoch) = 'integer'
            AND session_epoch BETWEEN 0 AND 9007199254740991),
    security_credential_version INTEGER NOT NULL
        CHECK (typeof(security_credential_version) = 'integer'
            AND security_credential_version BETWEEN 0 AND 9007199254740991),
    generation INTEGER NOT NULL DEFAULT 0
        CHECK (typeof(generation) = 'integer'
            AND generation BETWEEN 0 AND 9007199254740991),
    status TEXT NOT NULL DEFAULT 'inactive'
        CHECK (status IN ('inactive', 'active', 'terminated', 'invalidated')),
    -- Proof metadata only. No passwords, recovery codes, OTP or new bearer.
    proof_method TEXT,
    proof_assurance TEXT,
    verified_at INTEGER,
    expires_at INTEGER,
    PRIMARY KEY (session_id, scope),
    FOREIGN KEY (session_id, user_id) REFERENCES auth_sessions(id, user_id) ON DELETE CASCADE,
    -- Expiration is derived from authoritative time, not a persisted flag.
    -- Terminated/invalidated rows may retain the last proof metadata for
    -- display, but only an active, current-generation grant is eligible.
    CHECK (
        (
            status <> 'active'
            AND proof_method IS NULL AND proof_assurance IS NULL
            AND verified_at IS NULL AND expires_at IS NULL
        )
        OR (
            status <> 'inactive'
            AND proof_method IS NOT NULL AND proof_assurance IS NOT NULL
            AND verified_at IS NOT NULL AND expires_at IS NOT NULL
            AND (
                (proof_method = 'password' AND proof_assurance = 'single')
                OR (proof_method IN ('passkey', 'voluntary_passkey') AND proof_assurance = 'phishing_resistant')
                OR (proof_method IN ('totp', 'voluntary_totp') AND proof_assurance = 'multi')
            )
            AND typeof(verified_at) = 'integer'
            AND verified_at BETWEEN 0 AND 9007199254740091
            AND typeof(expires_at) = 'integer'
            AND expires_at = verified_at + 900
        )
    )
);

CREATE INDEX idx_auth_recent_grants_user
    ON auth_recent_grants(user_id);
INSERT INTO system_config(config_key, config_value)
    VALUES ('auth_recent_verification_enabled', '0');
