-- A provider identity is identified by issuer and subject, never an email.
CREATE TABLE IF NOT EXISTS auth_social_accounts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('apple','google','microsoft','github')),
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  display_label TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER,
  UNIQUE(issuer,subject)
);
CREATE INDEX IF NOT EXISTS auth_social_accounts_user ON auth_social_accounts(user_id, revoked_at);
