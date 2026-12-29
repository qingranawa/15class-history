
-- Independent publication and committee-document storage; no legacy rows modified.
CREATE TABLE IF NOT EXISTS publication_categories (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('announcement','document')),
 name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1, last_mutation TEXT NOT NULL, UNIQUE(kind,name)
);
CREATE TABLE IF NOT EXISTS announcements (
 id TEXT PRIMARY KEY, number_key TEXT UNIQUE, draft_json TEXT NOT NULL, public_json TEXT,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_review','approved','rejected','scheduled','published','withdrawn','archived')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1), author_id INTEGER NOT NULL REFERENCES users(id),
 editor_id INTEGER NOT NULL REFERENCES users(id), reviewer_id INTEGER REFERENCES users(id), publish_at TEXT,
 scheduled_actor_id INTEGER REFERENCES users(id), scheduled_policy_hash TEXT, authority_reference TEXT,
 last_mutation TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_status ON announcements(status,publish_at);
CREATE TABLE IF NOT EXISTS committee_documents (
 id TEXT PRIMARY KEY, number_key TEXT UNIQUE, draft_json TEXT NOT NULL, public_json TEXT,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_review','approved','rejected','scheduled','published','withdrawn','archived')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1), author_id INTEGER NOT NULL REFERENCES users(id),
 editor_id INTEGER NOT NULL REFERENCES users(id), reviewer_id INTEGER REFERENCES users(id), publish_at TEXT,
 scheduled_actor_id INTEGER REFERENCES users(id), scheduled_policy_hash TEXT, authority_reference TEXT,
 last_mutation TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_committee_documents_status ON committee_documents(status,publish_at);

CREATE TABLE IF NOT EXISTS publication_attachments (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('announcement','document')),
 publication_id TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL,
 size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 262144), data_base64 TEXT NOT NULL,
 uploaded_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_publication_attachments_owner ON publication_attachments(kind,publication_id);
CREATE TABLE IF NOT EXISTS publication_versions (
 version_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('announcement','document')),
 publication_id TEXT NOT NULL, revision INTEGER NOT NULL, created_at TEXT NOT NULL,
 action TEXT NOT NULL, snapshot TEXT NOT NULL, UNIQUE(kind,publication_id,revision)
);
CREATE INDEX IF NOT EXISTS idx_publication_versions_owner ON publication_versions(kind,publication_id,revision);
CREATE TABLE IF NOT EXISTS publication_audit (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, publication_id TEXT NOT NULL, actor_id INTEGER REFERENCES users(id),
 action TEXT NOT NULL, reason TEXT, authority_reference TEXT, revision INTEGER NOT NULL, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_publication_audit_owner ON publication_audit(kind,publication_id,at);
CREATE TABLE IF NOT EXISTS publication_mutations (
 actor_id INTEGER NOT NULL REFERENCES users(id), request_key TEXT NOT NULL, request_hash TEXT NOT NULL,
 response_json TEXT NOT NULL, http_status INTEGER NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(actor_id,request_key)
);
CREATE TABLE IF NOT EXISTS publication_notice_reads (
 user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL,
 publication_id TEXT NOT NULL, version_id TEXT NOT NULL, read_at TEXT NOT NULL,
 PRIMARY KEY(user_id,kind,publication_id,version_id)
);
