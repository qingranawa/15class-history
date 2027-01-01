-- Additive offline password-policy corpus. No user passwords or plaintext corpus entries.
-- Populate from a separately reviewed, licensed source and verify source SHA-256 and count
-- before publishing a version and setting the runtime approval flags.
CREATE TABLE IF NOT EXISTS auth_password_blocklists (
  version TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
  entry_count INTEGER NOT NULL CHECK(entry_count>=1000),
  reviewed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_password_blocklist_digests (
  version TEXT NOT NULL REFERENCES auth_password_blocklists(version) ON DELETE CASCADE,
  digest TEXT NOT NULL CHECK(length(digest)=64),
  PRIMARY KEY(version,digest)
);
