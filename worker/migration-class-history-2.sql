-- Existing D1 rollout only. Run once against an isolated backup first; legacy rows remain access_level=0.
ALTER TABLE users ADD COLUMN access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5);
ALTER TABLE users ADD COLUMN roster_exam_no TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_roster_exam_no ON users(roster_exam_no);
ALTER TABLE records ADD COLUMN access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5);

CREATE INDEX IF NOT EXISTS idx_records_visibility ON records(status, access_level, date);
CREATE INDEX IF NOT EXISTS idx_materials_submitter ON materials(submitter_id);
CREATE INDEX IF NOT EXISTS idx_materials_decision ON materials(decision);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

-- ===================== 班级身份名册（由管理员显式录入，初始为空） =====================
CREATE TABLE IF NOT EXISTS class_roster (
    exam_no TEXT PRIMARY KEY CHECK (
      exam_no GLOB '042425150[1-9]' OR exam_no GLOB '04242515[1-5][0-9]' OR exam_no='0424251560'
    ),
    legal_name TEXT NOT NULL,
    activation_token_hash TEXT,
    activation_expires_at TEXT,
    activation_attempts INTEGER NOT NULL DEFAULT 0 CHECK (activation_attempts BETWEEN 0 AND 5),
    bound_at TEXT,
    revoked_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_roster_bound_exam ON users(roster_exam_no);

-- ===================== 2.0 编纂栏目与结构化关系 =====================
CREATE TABLE IF NOT EXISTS committee_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    event_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    commentary TEXT NOT NULL DEFAULT '',
    related_character_ids TEXT NOT NULL DEFAULT '[]',
    related_record_ids TEXT NOT NULL DEFAULT '[]',
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'withdrawn')),
    author_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS biographies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character_id INTEGER UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
    owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    related_record_ids TEXT NOT NULL DEFAULT '[]',
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden', 'withdrawn')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS biography_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    biography_id INTEGER NOT NULL REFERENCES biographies(id) ON DELETE CASCADE,
    editor_user_id INTEGER REFERENCES users(id),
    editor_kind TEXT NOT NULL CHECK (editor_kind IN ('owner', 'committee')),
    snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS record_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    commentary TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'withdrawn')),
    is_original INTEGER NOT NULL DEFAULT 0 CHECK (is_original IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(record_id, name)
);

CREATE TABLE IF NOT EXISTS record_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    target_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (source_record_id <> target_record_id),
    UNIQUE(source_record_id, target_record_id, relation_type)
);

CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    cover_image TEXT NOT NULL DEFAULT '',
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'withdrawn')),
    sort_mode TEXT NOT NULL DEFAULT 'chronology' CHECK (sort_mode IN ('chronology', 'custom')),
    display_order INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS topic_records (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    display_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(topic_id, record_id)
);

CREATE TABLE IF NOT EXISTS timeline_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_type TEXT NOT NULL CHECK (source_type IN ('record', 'committee_history')),
    source_id INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    importance INTEGER NOT NULL DEFAULT 0 CHECK (importance BETWEEN 0 AND 5),
    display_order INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(source_type, source_id)
);

CREATE TABLE IF NOT EXISTS commemorations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
    event_year INTEGER CHECK (event_year IS NULL OR event_year BETWEEN 1900 AND 9999),
    description TEXT NOT NULL DEFAULT '',
    related_record_ids TEXT NOT NULL DEFAULT '[]',
    related_topic_ids TEXT NOT NULL DEFAULT '[]',
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    display_from TEXT,
    display_until TEXT,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS editorial_mutations (
    actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
    request_hash TEXT NOT NULL,
    owner_token TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('processing', 'completed')),
    response_status INTEGER,
    response_body TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    PRIMARY KEY(actor_user_id, idempotency_key),
    CHECK ((state = 'processing' AND response_status IS NULL AND response_body IS NULL) OR
           (state = 'completed' AND response_status BETWEEN 100 AND 599 AND response_body IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_editorial_mutations_created ON editorial_mutations(created_at);

INSERT OR IGNORE INTO commemorations (id, title, month, day, event_year, description, enabled)
VALUES (1, '班史编纂委员会成立纪念', 4, 2, 2026, '班史编纂委员会于 2026 年 4 月 2 日成立。', 1);

-- Preserve the former body/notes/commentary as the single original reading version.
INSERT OR IGNORE INTO record_versions (record_id, name, body, notes, commentary, sort_order, access_level, status, is_original)
SELECT r.id, '原文', COALESCE(r.content, ''), COALESCE(r.notes, ''), COALESCE(r.honorific, ''), 0,
       COALESCE(r.access_level, 0), CASE WHEN r.status = 'approved' THEN 'published' ELSE 'draft' END, 1
FROM records r WHERE NOT EXISTS (
  SELECT 1 FROM record_versions v WHERE v.record_id = r.id AND v.is_original = 1
);
