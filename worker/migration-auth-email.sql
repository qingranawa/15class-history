-- No unverified email is backfilled from a roster or recruitment application.
CREATE TABLE IF NOT EXISTS auth_emails (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  normalized_email TEXT NOT NULL UNIQUE,
  verified_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_email_challenges (
  transaction_id TEXT PRIMARY KEY REFERENCES auth_transactions(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('sign_in','verify','change_old','change_new','reset_password','recover','confirm')),
  keyed_code_digest TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  consumed_at INTEGER,
  verified_at INTEGER
);
CREATE INDEX IF NOT EXISTS auth_email_challenges_expiry ON auth_email_challenges(expires_at);
