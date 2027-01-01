-- Default closed. No external policy or receipt is provisioned by this migration.
CREATE TABLE IF NOT EXISTS auth_password_screening_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),
 mode TEXT NOT NULL CHECK(mode='hibp-self-v1'),
 revision TEXT NOT NULL UNIQUE,
 notice_version TEXT NOT NULL,
 approval_ref TEXT NOT NULL,
 approved_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>approved_at),
 revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS auth_password_screening_receipts (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 policy_revision TEXT NOT NULL REFERENCES auth_password_screening_policy(revision) ON DELETE CASCADE,
 notice_version TEXT NOT NULL,
 privacy_review_ref TEXT NOT NULL,
 approved_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>approved_at),
 revoked_at INTEGER,
 PRIMARY KEY(user_id,policy_revision)
);
