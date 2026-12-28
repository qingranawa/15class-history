-- ===================== 用户表 =====================
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user'
        CHECK (role IN (
            'user',
            'MaterialCollector',
            'DraftWriter',
            'Reviewer',
            'SupervisorGeneral',
            'DeputySupervisor',
            'Chairperson',
            'ExecutiveDeputyChair'
        )),
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5),
    roster_exam_no TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    deleted_at TEXT,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===================== 史事记录表 =====================
CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    grade TEXT NOT NULL,
    content TEXT,
    honorific TEXT,
    notes TEXT DEFAULT '',
    related_character_ids TEXT DEFAULT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    last_mutation_token TEXT,
    date TEXT DEFAULT '',
    type TEXT NOT NULL DEFAULT 'zhengshi'
        CHECK (type IN ('zhengshi', 'waishi', 'xishi')),
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected')),
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 6),
    author_id INTEGER NOT NULL REFERENCES users(id),
    reviewer_id INTEGER REFERENCES users(id),
    review_comment TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===================== 人物档案表 =====================
CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    nicknames TEXT DEFAULT '[]',
    gender TEXT DEFAULT '',
    first_age TEXT DEFAULT '',
    traits TEXT DEFAULT '',
    description TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===================== 素材资料表（执书委员上传） =====================
CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT,
    material_type TEXT NOT NULL DEFAULT 'text'
        CHECK (material_type IN ('text', 'image', 'file')),
    file_url TEXT,
    submitter_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'organized', 'in_use', 'archived')),
    decision TEXT NOT NULL DEFAULT 'pending'
        CHECK (decision IN ('pending', 'accepted', 'rejected')),
    decision_by INTEGER REFERENCES users(id),
    decision_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===================== 操作审计日志 =====================
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    target_type TEXT,
    target_id INTEGER,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===================== 系统配置 =====================
CREATE TABLE IF NOT EXISTS system_config (
    config_key TEXT PRIMARY KEY,
    config_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO system_config (config_key, config_value)
VALUES ('default_grade', '八上');

-- ===================== 索引 =====================
CREATE INDEX IF NOT EXISTS idx_records_type ON records(type);
CREATE INDEX IF NOT EXISTS idx_records_grade ON records(grade);
CREATE INDEX IF NOT EXISTS idx_records_status ON records(status);
CREATE INDEX IF NOT EXISTS idx_records_author ON records(author_id);
CREATE INDEX IF NOT EXISTS idx_records_visibility ON records(status, access_level, date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_roster_exam_no ON users(roster_exam_no);
CREATE INDEX IF NOT EXISTS idx_materials_submitter ON materials(submitter_id);
CREATE INDEX IF NOT EXISTS idx_materials_decision ON materials(decision);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

-- MCP 限定凭证仅保存 SHA-256 摘要；JWT 会话撤销也仅保存摘要。
CREATE TABLE IF NOT EXISTS plugin_credentials (
    id TEXT PRIMARY KEY NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_plugin_credentials_user ON plugin_credentials(user_id);

CREATE TABLE IF NOT EXISTS revoked_session_tokens (
    token_hash TEXT PRIMARY KEY NOT NULL,
    revoked_at INTEGER NOT NULL
);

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
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roster_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT
);
INSERT OR IGNORE INTO roster_state (id, revision) VALUES (1, 1);

-- 人物归属须由名册管理员逐条核验，不按姓名自动推断。
CREATE TABLE IF NOT EXISTS roster_character_bindings (
    exam_no TEXT PRIMARY KEY REFERENCES class_roster(exam_no) ON DELETE CASCADE,
    character_id INTEGER NOT NULL UNIQUE REFERENCES characters(id),
    verified_by INTEGER NOT NULL REFERENCES users(id),
    verified_at TEXT NOT NULL DEFAULT (datetime('now'))
);


-- ===================== 2.0 编纂栏目与结构化关系 =====================
CREATE TABLE IF NOT EXISTS committee_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deleted_at TEXT,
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
    deleted_at TEXT,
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
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 6),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'withdrawn')),
    is_original INTEGER NOT NULL DEFAULT 0 CHECK (is_original IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(record_id, name)
);

-- The current default reading version is explicit. Existing/new records start
-- on the preserved original version; consumers still filter the target by
-- access level and publication status before applying this preference.
CREATE TABLE IF NOT EXISTS record_default_versions (
    record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
    version_id INTEGER NOT NULL REFERENCES record_versions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO record_default_versions (record_id, version_id)
SELECT record_id, id FROM record_versions WHERE is_original=1;
CREATE TRIGGER IF NOT EXISTS trg_record_versions_default_original
AFTER INSERT ON record_versions WHEN NEW.is_original=1
BEGIN
    INSERT OR IGNORE INTO record_default_versions (record_id, version_id) VALUES (NEW.record_id, NEW.id);
END;

CREATE TABLE IF NOT EXISTS record_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    target_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (source_record_id <> target_record_id),
    UNIQUE(source_record_id, target_record_id, relation_type)
);

CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deleted_at TEXT,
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
    removed_at TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(source_type, source_id)
);

CREATE TABLE IF NOT EXISTS commemorations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deleted_at TEXT,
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

-- Durable per-actor journal for class-history editorial writes. Pending rows are
-- intentionally not auto-replayed after a process failure because the write's
-- completion status must be reviewed before it can safely run again.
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

-- Private MCP authorization device flow: store only secret hashes.
CREATE TABLE IF NOT EXISTS mcp_device_links (
  user_code TEXT PRIMARY KEY NOT NULL,
  secret_hash TEXT UNIQUE NOT NULL,
  scopes TEXT NOT NULL,
  credential_ttl INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_user_id INTEGER REFERENCES users(id),
  consumed_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_device_links_expiry ON mcp_device_links(expires_at);

-- Independent public OAuth authorization. Existing site and Sites credentials unchanged.
CREATE TABLE IF NOT EXISTS mcp_oauth_requests (
    request_hash TEXT PRIMARY KEY,
    browser_hash TEXT NOT NULL,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    resource TEXT NOT NULL,
    scope TEXT NOT NULL,
    state TEXT NOT NULL,
    challenge TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    expires_at INTEGER NOT NULL,
    resolved_at INTEGER,
    code_hash TEXT UNIQUE,
    code_expires_at INTEGER,
    consumed_grant TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_requests_expiry ON mcp_oauth_requests(expires_at);

CREATE TABLE IF NOT EXISTS mcp_oauth_grants (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    resource TEXT NOT NULL,
    scope TEXT NOT NULL,
    access_hash TEXT NOT NULL UNIQUE,
    refresh_hash TEXT NOT NULL UNIQUE,
    access_expires_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    revoked_at INTEGER,
    revocation_id TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_grants_user ON mcp_oauth_grants(user_id);

CREATE TABLE IF NOT EXISTS mcp_oauth_used_refresh (
    token_hash TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id)
);


CREATE TABLE IF NOT EXISTS mcp_oauth_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    used INTEGER NOT NULL CHECK (used >= 1)
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_limit_expiry ON mcp_oauth_rate_limits(window_start);
-- Additive, isolated dynamic public client registry. Existing grants and manual clients unchanged.
CREATE TABLE IF NOT EXISTS mcp_public_dynamic_clients (
    client_id TEXT PRIMARY KEY,
    redirect_uri TEXT NOT NULL UNIQUE,
    callback_origin TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_dynamic_client_origin ON mcp_public_dynamic_clients(callback_origin);
CREATE INDEX IF NOT EXISTS idx_mcp_dynamic_client_expiry ON mcp_public_dynamic_clients(expires_at);
