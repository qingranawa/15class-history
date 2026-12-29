-- Independent online record commentary. No browser-local data is imported.
CREATE TABLE IF NOT EXISTS record_comments (
  id TEXT PRIMARY KEY,
  record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_label TEXT NOT NULL,
  text_payload TEXT NOT NULL,
  reason_payload TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','withdrawn')),
  policy_sha256 TEXT NOT NULL,
  notice_version TEXT NOT NULL,
  submission_key TEXT NOT NULL UNIQUE,
  submission_hash TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
  mutation_token TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  updated_at TEXT NOT NULL DEFAULT(datetime('now')),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS record_comments_public_idx ON record_comments(record_id,status,created_at);
CREATE INDEX IF NOT EXISTS record_comments_owner_idx ON record_comments(author_user_id,record_id,created_at);
CREATE INDEX IF NOT EXISTS record_comments_review_idx ON record_comments(status,expires_at);
CREATE TABLE IF NOT EXISTS record_comment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id TEXT NOT NULL REFERENCES record_comments(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK(action IN ('submit','approve','reject','withdraw')),
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  UNIQUE(comment_id,revision)
);
CREATE TABLE IF NOT EXISTS record_comment_actions (
  comment_id TEXT NOT NULL REFERENCES record_comments(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY(comment_id,request_key)
);
CREATE TABLE IF NOT EXISTS record_comment_rate (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL CHECK(count>=0),
  expires_at INTEGER NOT NULL,
  last_token TEXT NOT NULL
);
