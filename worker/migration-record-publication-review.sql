-- Independent, additive initial review and formal inclusion metadata.
-- No existing record or historical approval is modified or fabricated.
CREATE TABLE IF NOT EXISTS record_publication_reviews (
 record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
 reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 review_revision INTEGER NOT NULL,
 major_dispute INTEGER NOT NULL CHECK(major_dispute IN (0,1)),
 reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),
 published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
 published_at TEXT,
 published_revision INTEGER,
 decision_reference TEXT,
 decision_reference_sha256 TEXT,
 collective_confirmed INTEGER CHECK(collective_confirmed IN (0,1)),
 policy_reference_sha256 TEXT
);
