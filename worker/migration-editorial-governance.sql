-- Additive governance proceedings; no historical approvals or old bodies are fabricated.
CREATE TABLE IF NOT EXISTS editorial_governance (
 id TEXT PRIMARY KEY,
 target_type TEXT NOT NULL CHECK(target_type IN ('record','committee_history','record_version')),
 target_id INTEGER NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('revise','delete','publish')),
 status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','executed','follow_up_pending','follow_up_reviewed','stale')),
 base_revision INTEGER NOT NULL,
 base_sha256 TEXT NOT NULL,
 changes_sha256 TEXT NOT NULL,
 changes_json TEXT CHECK(changes_json IS NULL OR json_valid(changes_json)),
 reason TEXT NOT NULL,
 reason_sha256 TEXT,
 major_dispute INTEGER NOT NULL CHECK(major_dispute IN (0,1)),
 requester_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 executed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
 decision_reference TEXT,
 decision_reference_sha256 TEXT,
 execution_revision INTEGER,
 follow_up_result TEXT CHECK(follow_up_result IS NULL OR follow_up_result IN ('confirmed','requires_revision','not_confirmed')),
 collective_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(collective_confirmed IN (0,1)),
 execution_token TEXT UNIQUE,
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_editorial_governance_target ON editorial_governance(target_type,target_id,created_at);
