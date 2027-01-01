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
    session_epoch INTEGER NOT NULL DEFAULT 0 CHECK (session_epoch >= 0),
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

-- 登录/注册应用层限流桶；仅保存摘要键，不保存原始用户名或来源。
CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket TEXT PRIMARY KEY NOT NULL,
    count INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);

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
    state TEXT NOT NULL CHECK (state IN ('processing', 'completed', 'failed')),
    response_status INTEGER,
    response_body TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    PRIMARY KEY(actor_user_id, idempotency_key),
    CHECK ((state = 'processing' AND response_status IS NULL AND response_body IS NULL) OR
           (state = 'completed' AND response_status BETWEEN 100 AND 599 AND response_body IS NOT NULL) OR
           (state = 'failed' AND response_status IS NULL AND response_body IS NULL))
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

-- Additive recruitment storage. No personal information is seeded.
CREATE TABLE IF NOT EXISTS recruitment_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  requested_open INTEGER NOT NULL DEFAULT 0 CHECK (requested_open IN (0,1)),
  roles_json TEXT,
  contacts_json TEXT,
  recruitment_email TEXT,
  privacy_notice TEXT NOT NULL DEFAULT '',
  notice_version TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO recruitment_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS recruitment_applications (
  application_id TEXT PRIMARY KEY NOT NULL,
  idempotency_hash TEXT UNIQUE NOT NULL,
  request_hash TEXT NOT NULL,
  withdrawal_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role_id TEXT NOT NULL CHECK (role_id IN ('collector','writer','reviewer','publicity','undecided')),
  email TEXT NOT NULL,
  wechat TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  experience TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  notice_version TEXT NOT NULL,
  notice_hash TEXT NOT NULL,
  age_attested INTEGER NOT NULL CHECK (age_attested IN (0,1)),
  guardian_grant_id TEXT UNIQUE REFERENCES recruitment_guardian_grants(grant_id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','reviewing','contact','accepted','rejected','withdrawn')),
  review_note TEXT NOT NULL DEFAULT '',
  internal_note TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  erased_at INTEGER,
  CHECK ((age_attested = 1 AND guardian_grant_id IS NULL) OR
         (age_attested = 0 AND guardian_grant_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_recruitment_created ON recruitment_applications(created_at, application_id);
CREATE INDEX IF NOT EXISTS idx_recruitment_status ON recruitment_applications(status, role_id, created_at);
CREATE INDEX IF NOT EXISTS idx_recruitment_expires ON recruitment_applications(expires_at);

-- No duplicated application content in mail state. A claimed, uncertain
-- delivery must never be automatically resent.
CREATE TABLE IF NOT EXISTS recruitment_mail_outbox (
  application_id TEXT PRIMARY KEY REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'not_attempted'
    CHECK (state IN ('not_attempted','sending','queued','unknown','delivered','rejected','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempt_token TEXT,
  provider_message_id TEXT,
  updated_at INTEGER NOT NULL
);

-- The audit trail intentionally omits applicant names, content, contacts,
-- recipient addresses and any credentials.
CREATE TABLE IF NOT EXISTS recruitment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id TEXT REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  status TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_history_application ON recruitment_history(application_id, id);

-- Store only keyed digests, not request/response bodies containing applicants' data.
CREATE TABLE IF NOT EXISTS recruitment_admin_mutations (
  actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (actor_id, key_hash)
);
CREATE TABLE IF NOT EXISTS recruitment_rate_limits (
  bucket_hash TEXT PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 1),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_rate_expires ON recruitment_rate_limits(expires_at);
-- 权利保障受理独立迁移：不读取、改写现有组织人员或史事数据。
CREATE TABLE IF NOT EXISTS rights_config (
 id INTEGER PRIMARY KEY CHECK(id=1),
 requested_open INTEGER NOT NULL DEFAULT 0 CHECK(requested_open IN (0,1)),
 notice_version TEXT NOT NULL DEFAULT 'pending',
 privacy_notice TEXT NOT NULL DEFAULT '',
 retention_days INTEGER NOT NULL DEFAULT 0,
 allowed_handler_ids TEXT NOT NULL DEFAULT '[]',
 conflict_screener_ids TEXT NOT NULL DEFAULT '[]',
 guardian_consent_enabled INTEGER NOT NULL DEFAULT 0 CHECK(guardian_consent_enabled IN (0,1)),
 guardian_verifier_ids TEXT NOT NULL DEFAULT '[]',
 approved_policy_reference TEXT NOT NULL DEFAULT '',
 anonymous_submission_enabled INTEGER NOT NULL DEFAULT 0 CHECK(anonymous_submission_enabled IN (0,1)),
 confirmed_contact TEXT,
 revision INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO rights_config(id) VALUES (1);
CREATE TABLE IF NOT EXISTS rights_cases (
 case_id TEXT PRIMARY KEY,
 type TEXT NOT NULL CHECK(type IN ('record_access','record_objection','record_correction','privacy','record_deletion','other_rights','record_report','staff_report','complaint','appeal')),
 status TEXT NOT NULL CHECK(status IN ('pending','accepted','processing','supplement','execution','feedback','closed','withdrawn')) DEFAULT 'pending',
 record_id INTEGER,
 applicant_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 reported_user_hint INTEGER,
 subject_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 subject_verified INTEGER NOT NULL DEFAULT 0 CHECK(subject_verified IN (0,1)),
 assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
 receipt_hash TEXT NOT NULL UNIQUE,
 submission_key TEXT NOT NULL UNIQUE,
 submission_hash TEXT NOT NULL,
 payload TEXT NOT NULL,
 notice_version TEXT NOT NULL,
 policy_sha256 TEXT NOT NULL,
 guardian_consent_id TEXT,
 retention_days INTEGER NOT NULL CHECK(retention_days BETWEEN 1 AND 3650),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 mutation_token TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_rights_cases_owner ON rights_cases(applicant_user_id,created_at);
CREATE INDEX IF NOT EXISTS idx_rights_cases_status ON rights_cases(status,created_at);
CREATE TABLE IF NOT EXISTS rights_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 case_id TEXT NOT NULL REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 action TEXT NOT NULL,
 status TEXT NOT NULL,
 actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 public_payload TEXT NOT NULL DEFAULT '',
 private_payload TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rights_events_case ON rights_events(case_id,id);
CREATE TABLE IF NOT EXISTS rights_attachments (
 id TEXT PRIMARY KEY,
 case_id TEXT NOT NULL REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 mime TEXT NOT NULL,
 size INTEGER NOT NULL CHECK(size>0 AND size<=1048576),
 name_payload TEXT NOT NULL,
 content_payload TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rights_attachments_case ON rights_attachments(case_id);
CREATE TABLE IF NOT EXISTS rights_actions (
 case_id TEXT NOT NULL REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 request_key TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 revision INTEGER NOT NULL,
 PRIMARY KEY(case_id,request_key)
);
CREATE TABLE IF NOT EXISTS rights_rate_limits (
 bucket TEXT PRIMARY KEY,
 count INTEGER NOT NULL CHECK(count>=0),
 expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rights_rate_expiry ON rights_rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS rights_notification_reads (
 event_id INTEGER NOT NULL REFERENCES rights_events(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 read_at TEXT NOT NULL DEFAULT (datetime('now')),
 PRIMARY KEY(event_id,user_id)
);

CREATE TABLE IF NOT EXISTS rights_guardian_consents (
 consent_id TEXT PRIMARY KEY,
 token_hash TEXT NOT NULL UNIQUE,
 receipt_commitment TEXT NOT NULL,
 type TEXT NOT NULL,
 notice_version TEXT NOT NULL,
 policy_sha256 TEXT NOT NULL,
 issue_key TEXT NOT NULL UNIQUE,
 issue_request_hash TEXT NOT NULL,
 issuer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 verification_payload TEXT NOT NULL,
 approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
 approval_payload TEXT,
 approved_at INTEGER,
 confirmation_hash TEXT UNIQUE,
 confirmed_at INTEGER,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 consumed_at INTEGER,
 revoked_at INTEGER,
 revoke_payload TEXT,
 case_id TEXT UNIQUE REFERENCES rights_cases(case_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_rights_guardian_expiry ON rights_guardian_consents(expires_at);

CREATE TRIGGER IF NOT EXISTS trg_rights_guardian_consent_consume
AFTER INSERT ON rights_cases WHEN NEW.guardian_consent_id IS NOT NULL
BEGIN
 UPDATE rights_guardian_consents SET consumed_at=CAST(strftime('%s','now') AS INTEGER),case_id=NEW.case_id
 WHERE consent_id=NEW.guardian_consent_id AND consumed_at IS NULL AND revoked_at IS NULL
   AND approved_by IS NOT NULL AND issuer_id<>approved_by AND confirmed_at IS NOT NULL
   AND expires_at>CAST(strftime('%s','now') AS INTEGER)
   AND type=NEW.type AND notice_version=NEW.notice_version AND policy_sha256=NEW.policy_sha256;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'guardian consent unavailable') END;
END;

-- Dormant, purpose-specific guardian consent grants. No raw names, contact
-- details, identity documents or guardian evidence are stored in these tables.
CREATE TABLE IF NOT EXISTS recruitment_guardian_grants (
  grant_id TEXT PRIMARY KEY,
  identity_binding_hash TEXT NOT NULL,
  verification_reference TEXT NOT NULL UNIQUE,
  verification_method TEXT NOT NULL CHECK (verification_method IN ('in_person_verified','verified_official_channel')),
  issue_key_hash TEXT UNIQUE NOT NULL,
  issue_request_hash TEXT NOT NULL,
  issued_by INTEGER NOT NULL REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  approval_key_hash TEXT UNIQUE,
  confirmation_hash TEXT UNIQUE,
  consent_hash TEXT UNIQUE,
  notice_version TEXT NOT NULL,
  notice_hash TEXT NOT NULL,
  recruitment_policy_hash TEXT NOT NULL,
  guardian_policy_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER,
  confirmed_at INTEGER,
  consumed_at INTEGER,
  consumed_application_id TEXT UNIQUE,
  revoked_at INTEGER,
  revoked_by INTEGER REFERENCES users(id),
  retirement_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>=1),
  CHECK (approved_by IS NULL OR approved_by<>issued_by),
  CHECK ((approved_by IS NULL)=(approved_at IS NULL)),
  CHECK ((confirmed_at IS NULL)=(consent_hash IS NULL)),
  CHECK ((consumed_at IS NULL)=(consumed_application_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_recruitment_guardian_retirement ON recruitment_guardian_grants(retirement_at);
CREATE TABLE IF NOT EXISTS recruitment_guardian_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grant_id TEXT NOT NULL REFERENCES recruitment_guardian_grants(grant_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('issued','approved','confirmed','consumed','revoked')),
  actor_id INTEGER REFERENCES users(id),
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_guardian_events ON recruitment_guardian_events(grant_id,id);


-- The grant is consumed by the successful application insertion itself. A
-- duplicate/ignored INSERT never consumes a grant, and a failed consumption
-- aborts the application transaction even at the expiry boundary.
CREATE TRIGGER IF NOT EXISTS recruitment_guardian_consume
AFTER INSERT ON recruitment_applications
WHEN NEW.age_attested = 0
BEGIN
  UPDATE recruitment_guardian_grants SET consumed_at=NEW.created_at,
    consumed_application_id=NEW.application_id, retirement_at=NEW.expires_at,
    revision=revision+1
  WHERE grant_id=NEW.guardian_grant_id AND confirmed_at IS NOT NULL
    AND revoked_at IS NULL AND consumed_at IS NULL
    AND expires_at>CAST(strftime('%s','now') AS INTEGER);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid guardian authorization') END;
  INSERT INTO recruitment_guardian_events(grant_id,action,actor_id,at)
    VALUES (NEW.guardian_grant_id,'consumed',NULL,NEW.created_at);
END;

-- Additive independent ticket workflow, no historic case body changes.
CREATE TABLE IF NOT EXISTS rights_ticket_meta (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 supervision INTEGER NOT NULL DEFAULT 0 CHECK(supervision IN (0,1)),
 disposition TEXT CHECK(disposition IN ('completed','not_accepted')),
 conflict_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(conflict_ids) AND json_type(conflict_ids)='array')
);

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

-- Project-owner-specified initial category names; never overwrite existing names, IDs, status or revisions.
INSERT OR IGNORE INTO publication_categories (id,kind,name,active,revision,last_mutation) VALUES
  ('CAT-67c5441d-62be-56b8-ac2a-2105fc95009f','announcement','委员会公告',1,1,'initial-categories-v1'),
  ('CAT-04d84fbf-8946-53f1-ab03-3b52ebc0c2b4','announcement','编纂公告',1,1,'initial-categories-v1'),
  ('CAT-a93702e5-b281-5c20-8730-31ceeaf54a16','announcement','人事公告',1,1,'initial-categories-v1'),
  ('CAT-b5e65d4a-68f3-55f0-936a-002a677bbfb2','announcement','制度公告',1,1,'initial-categories-v1'),
  ('CAT-94112aba-0aa5-561b-a220-3f12ea11723f','announcement','权利保障公告',1,1,'initial-categories-v1'),
  ('CAT-4faadd9e-0e8f-52e0-bbb4-197ad3dcf3c2','announcement','系统公告',1,1,'initial-categories-v1'),
  ('CAT-1df44980-f8a4-5893-b7d5-70f3262c993e','announcement','通知与公示',1,1,'initial-categories-v1'),
  ('CAT-7bad91b9-c2f0-5251-b199-0a6b7477a133','announcement','其他公告',1,1,'initial-categories-v1'),
  ('CAT-8d4df6fb-8219-5d5a-91bd-88e8958113fa','document','委员会决议',1,1,'initial-categories-v1'),
  ('CAT-5d6046a4-52b3-5a86-9e58-9cc0bca677a9','document','委员会决定',1,1,'initial-categories-v1'),
  ('CAT-5de6689c-c142-5ba7-9965-bac659f743be','document','委员会通知',1,1,'initial-categories-v1'),
  ('CAT-fb00bacc-128f-5fc4-a045-7d8458a3117e','document','编纂工作文件',1,1,'initial-categories-v1'),
  ('CAT-f4d8f4c9-0888-5213-815e-2f5f9fd3b03b','document','制度及规范性文件',1,1,'initial-categories-v1'),
  ('CAT-ea590163-9a58-5ed0-8832-2e2be7c8851b','document','人事任免文件',1,1,'initial-categories-v1'),
  ('CAT-5f04644f-66b1-56d2-ae16-14a7a809b2a2','document','工作计划',1,1,'initial-categories-v1'),
  ('CAT-b5b12811-aa44-5743-885e-e92f479b92d1','document','工作报告',1,1,'initial-categories-v1'),
  ('CAT-fb9a03f4-088c-59ac-b0a5-4d35bbeb5145','document','审查报告',1,1,'initial-categories-v1'),
  ('CAT-9eb714e4-54b5-59ce-a03a-78ec235cddf1','document','专项工作文件',1,1,'initial-categories-v1'),
  ('CAT-ee5ddfbf-b0fd-5185-bce5-3cadfe32357e','document','会议纪要',1,1,'initial-categories-v1'),
  ('CAT-13853635-57bc-583a-a9d1-8c7227231dd8','document','其他正式文件',1,1,'initial-categories-v1');

-- Additive workflow extension. Never rewrite or delete historical application rows.
CREATE TABLE IF NOT EXISTS recruitment_application_workflow (
 application_id TEXT PRIMARY KEY REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
 workflow_status TEXT NOT NULL DEFAULT 'pending' CHECK(workflow_status IN ('pending','reviewing','supplement','contact','accepted','rejected','withdrawn')),
 private_cipher TEXT,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_owner ON recruitment_application_workflow(owner_id,application_id);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_status ON recruitment_application_workflow(workflow_status,application_id);
CREATE TABLE IF NOT EXISTS recruitment_workflow_messages (
 id TEXT PRIMARY KEY,
 application_id TEXT NOT NULL REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('feedback','supplement_request','supplement','contact','decision')),
 cipher TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_messages ON recruitment_workflow_messages(application_id,created_at,id);
CREATE TABLE IF NOT EXISTS recruitment_workflow_mutations (
 application_id TEXT NOT NULL REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 actor_key TEXT NOT NULL, key_hash TEXT NOT NULL, request_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(application_id,actor_key,key_hash)
);
-- Legacy review and verified guardian-withdrawal paths retain one authoritative
-- status; withdrawn applications lose all encrypted personal fields/messages.
CREATE TRIGGER IF NOT EXISTS recruitment_workflow_sync_status
AFTER UPDATE OF status ON recruitment_applications
WHEN OLD.status<>NEW.status
BEGIN
 UPDATE recruitment_application_workflow SET workflow_status=NEW.status,updated_at=NEW.updated_at,
 private_cipher=CASE WHEN NEW.status='withdrawn' THEN NULL ELSE private_cipher END
 WHERE application_id=NEW.application_id;
 DELETE FROM recruitment_workflow_messages WHERE application_id=NEW.application_id AND NEW.status='withdrawn';
END;
-- Project owner explicitly approved the initial four application roles. Apply
-- once, preserve later role closures and every approved descriptive field.
CREATE TABLE IF NOT EXISTS recruitment_workflow_migration_state (
 name TEXT PRIMARY KEY
);
CREATE TRIGGER IF NOT EXISTS recruitment_workflow_initialize_roles
AFTER INSERT ON recruitment_workflow_migration_state
WHEN NEW.name='initial-four-recruiting-roles-v1'
BEGIN
 -- Abort the marker insertion itself if existing configuration is malformed.
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM recruitment_config c WHERE c.id=1 AND CASE
   WHEN c.roles_json IS NULL OR trim(c.roles_json)='' THEN 1
   WHEN NOT json_valid(c.roles_json) THEN 0
   WHEN json_type(c.roles_json)<>'array' THEN 0
   WHEN json_array_length(c.roles_json)=0 THEN 1
   WHEN json_array_length(c.roles_json)<>4 THEN 0
   ELSE
    (SELECT COUNT(DISTINCT json_extract(value,'$.id'))=4 FROM json_each(c.roles_json))
    AND NOT EXISTS(SELECT 1 FROM json_each(c.roles_json) AS r WHERE CASE
      WHEN r.type<>'object' THEN 1
      WHEN COALESCE(json_extract(r.value,'$.id'),'') NOT IN ('collector','writer','reviewer','publicity') THEN 1
      WHEN COALESCE(json_extract(r.value,'$.name'),'')<>CASE json_extract(r.value,'$.id') WHEN 'collector' THEN '执书委员' WHEN 'writer' THEN '执笔委员' WHEN 'reviewer' THEN '审定委员' WHEN 'publicity' THEN '宣传委员' END THEN 1
      WHEN COALESCE(json_extract(r.value,'$.status'),'') NOT IN ('recruiting','paused','closed','pending') THEN 1
      WHEN COALESCE(json_type(r.value,'$.description'),'')<>'text' OR length(trim(json_extract(r.value,'$.description')))<1 OR length(json_extract(r.value,'$.description'))>400 THEN 1
      WHEN COALESCE(json_type(r.value,'$.collaboration'),'')<>'text' OR length(json_extract(r.value,'$.collaboration'))>300 THEN 1
      WHEN COALESCE(json_type(r.value,'$.workload'),'') NOT IN ('text','null') OR length(json_extract(r.value,'$.workload'))>100 THEN 1
      WHEN COALESCE(json_type(r.value,'$.duties'),'')<>'array' OR COALESCE(json_type(r.value,'$.requirements'),'')<>'array' THEN 1
      WHEN json_array_length(r.value,'$.duties')>8 OR json_array_length(r.value,'$.requirements')>8 THEN 1
      WHEN EXISTS(SELECT 1 FROM json_each(r.value,'$.duties') WHERE type<>'text' OR length(trim(value))<1 OR length(value)>200) OR EXISTS(SELECT 1 FROM json_each(r.value,'$.requirements') WHERE type<>'text' OR length(trim(value))<1 OR length(value)>200) THEN 1
      WHEN EXISTS(SELECT 1 FROM json_each(r.value) WHERE key NOT IN ('id','name','description','duties','requirements','collaboration','workload','status')) THEN 1
      ELSE 0 END)
   END
 ) THEN RAISE(ABORT,'invalid existing recruitment roles configuration') END;
 UPDATE recruitment_config
 SET roles_json=CASE
   WHEN roles_json IS NULL OR trim(roles_json)='' THEN '[{"id":"collector","name":"执书委员","description":"整理用户投稿，管理编纂素材。","duties":["整理投稿及编纂素材"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"writer","name":"执笔委员","description":"编写史事稿件，整理史料并提交审核。","duties":["整理史料、撰写稿件并提交审核"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"reviewer","name":"审定委员","description":"核查稿件，审查事实及内容质量。","duties":["核查稿件事实及内容质量"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"publicity","name":"宣传委员","description":"班史宣传与班级文化交流（宪章所列职务）。","duties":["开展班史宣传及文化交流"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"}]'
   WHEN json_array_length(roles_json)=0 THEN '[{"id":"collector","name":"执书委员","description":"整理用户投稿，管理编纂素材。","duties":["整理投稿及编纂素材"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"writer","name":"执笔委员","description":"编写史事稿件，整理史料并提交审核。","duties":["整理史料、撰写稿件并提交审核"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"reviewer","name":"审定委员","description":"核查稿件，审查事实及内容质量。","duties":["核查稿件事实及内容质量"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"publicity","name":"宣传委员","description":"班史宣传与班级文化交流（宪章所列职务）。","duties":["开展班史宣传及文化交流"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"}]'
   ELSE (SELECT json_group_array(json(json_set(value,'$.status','recruiting'))) FROM json_each(recruitment_config.roles_json))
   END,
   revision=revision+1,updated_at=datetime('now')
 WHERE id=1;
END;
INSERT OR IGNORE INTO recruitment_workflow_migration_state(name) VALUES ('initial-four-recruiting-roles-v1');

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
-- Material provenance edges; never copy or change the underlying historical record.
CREATE TABLE IF NOT EXISTS material_record_links (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (material_id, record_id)
);
CREATE INDEX IF NOT EXISTS idx_material_record_links_record ON material_record_links(record_id);

-- Independent, additive recruitment retention metadata; no historical record
-- body, decision, existing expiry, or applicant evidence is changed by migration.
-- Active application expires_at is a review-due reminder, not an automatic purge.
CREATE TABLE IF NOT EXISTS recruitment_retention_policy (
  application_id TEXT PRIMARY KEY REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
  period_seconds INTEGER NOT NULL CHECK(period_seconds BETWEEN 86400 AND 315360000),
  initial_review_due_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO recruitment_retention_policy(application_id,period_seconds,initial_review_due_at)
SELECT application_id,MIN(315360000,MAX(86400,expires_at-created_at)),expires_at
FROM recruitment_applications;
CREATE TRIGGER IF NOT EXISTS recruitment_retention_on_intake
AFTER INSERT ON recruitment_applications
BEGIN
  INSERT OR IGNORE INTO recruitment_retention_policy(application_id,period_seconds,initial_review_due_at)
  VALUES(NEW.application_id,MIN(315360000,MAX(86400,NEW.expires_at-NEW.created_at)),NEW.expires_at);
END;
CREATE TRIGGER IF NOT EXISTS recruitment_retention_on_disposition
AFTER UPDATE OF status ON recruitment_applications
WHEN OLD.status<>NEW.status
BEGIN
  UPDATE recruitment_applications
  SET expires_at=CASE
    WHEN NEW.status IN ('accepted','rejected','withdrawn')
      AND OLD.status NOT IN ('accepted','rejected','withdrawn')
    THEN NEW.updated_at+(SELECT period_seconds FROM recruitment_retention_policy WHERE application_id=NEW.application_id)
    WHEN NEW.status NOT IN ('accepted','rejected','withdrawn')
      AND OLD.status IN ('accepted','rejected','withdrawn')
    THEN (SELECT initial_review_due_at FROM recruitment_retention_policy WHERE application_id=NEW.application_id)
    ELSE OLD.expires_at
  END
  WHERE application_id=NEW.application_id;
  UPDATE recruitment_guardian_grants
  SET retirement_at=(SELECT expires_at FROM recruitment_applications WHERE application_id=NEW.application_id)
  WHERE grant_id=NEW.guardian_grant_id;
END;

-- Independent dedicated-form metadata; old case types, payloads and audit are unchanged.
CREATE TABLE IF NOT EXISTS rights_case_forms (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 form_kind TEXT NOT NULL CHECK(form_kind IN ('access','objection','correction','anonymize','restrict','delete','review','withdraw-consent')),
 person_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
 related_case_id TEXT REFERENCES rights_cases(case_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_rights_case_forms_kind ON rights_case_forms(form_kind,case_id);

-- Independent controlled text attachments; not a shared rights/publication store.
CREATE TABLE IF NOT EXISTS material_attachments (
  material_id INTEGER PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  sealed_name TEXT NOT NULL,
  sealed_content TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 131072),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  policy_reference TEXT NOT NULL,
  retention_days INTEGER NOT NULL CHECK(retention_days BETWEEN 1 AND 3650),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_material_attachments_expiry ON material_attachments(expires_at);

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
-- Independent anonymous-report amendment. Existing case and guardian policy
-- bindings stay unchanged; only explicitly authorized new anonymous cases
-- gain an immutable additional policy approval receipt.
CREATE TABLE IF NOT EXISTS rights_case_anonymous_policies (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 base_policy_sha256 TEXT NOT NULL CHECK(length(base_policy_sha256)=64 AND base_policy_sha256 NOT GLOB '*[^0-9a-f]*'),
 approval_sha256 TEXT NOT NULL CHECK(length(approval_sha256)=64 AND approval_sha256 NOT GLOB '*[^0-9a-f]*'),
 notice_version TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_binding BEFORE INSERT ON rights_case_anonymous_policies
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM rights_cases c JOIN rights_ticket_meta m ON m.case_id=c.case_id WHERE c.case_id=NEW.case_id AND c.policy_sha256=NEW.base_policy_sha256 AND c.notice_version=NEW.notice_version AND c.type IN ('record_report','staff_report') AND c.applicant_user_id IS NULL AND m.supervision=1) THEN RAISE(ABORT,'invalid anonymous case policy binding') END;
END;
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_immutable BEFORE UPDATE ON rights_case_anonymous_policies
BEGIN SELECT RAISE(ABORT,'immutable anonymous case policy binding'); END;
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_no_detach BEFORE DELETE ON rights_case_anonymous_policies WHEN EXISTS(SELECT 1 FROM rights_cases WHERE case_id=OLD.case_id)
BEGIN SELECT RAISE(ABORT,'anonymous policy binding follows case lifetime'); END;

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

-- Unified authentication V1 additive schema

-- Additive auth transaction storage: legacy user and authorization IDs unchanged.
CREATE TABLE IF NOT EXISTS auth_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  purpose TEXT NOT NULL,
  method TEXT NOT NULL,
  challenge TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  CHECK(expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_auth_transactions_expiry ON auth_transactions(expires_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  session_epoch INTEGER NOT NULL,
  methods TEXT NOT NULL,
  assurance TEXT NOT NULL CHECK(assurance IN ('single','multi','phishing_resistant')),
  authenticated_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  device_label TEXT,
  recent_auth_at INTEGER,
  recent_auth_assurance TEXT,
  recent_auth_purpose TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id,expires_at,revoked_at);
CREATE TABLE IF NOT EXISTS auth_security_events (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT,
  type TEXT NOT NULL,
  method TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_security_events_user ON auth_security_events(user_id,created_at);
CREATE TABLE IF NOT EXISTS auth_trusted_devices (
  id TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  secret_hash TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

-- Once migration is installed, rollback of enrollment flags must not bypass existing authentication policy.
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES('auth_policy_migrated','0');

-- Additive migration: preserve original integer users.id and all existing data.
CREATE TABLE IF NOT EXISTS auth_passkey_user_handles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    user_handle TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS auth_passkeys (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    device_type TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up INTEGER NOT NULL DEFAULT 0 CHECK (backed_up IN (0, 1)),
    transports TEXT NOT NULL DEFAULT '[]',
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_passkeys_user_active ON auth_passkeys(user_id, revoked_at);
-- Preserve established security policy even if new enrollment is disabled.
CREATE TRIGGER IF NOT EXISTS auth_passkeys_mark_policy
AFTER INSERT ON auth_passkeys WHEN NEW.revoked_at IS NULL
BEGIN
    UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;

-- Additive. Existing user IDs and credentials remain unchanged.
CREATE TABLE IF NOT EXISTS auth_totp (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  encrypted_secret TEXT NOT NULL,
  key_version TEXT NOT NULL,
  enabled_at INTEGER NOT NULL,
  last_verified_step INTEGER NOT NULL CHECK(last_verified_step >= 0),
  revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS auth_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS auth_recovery_codes_user ON auth_recovery_codes(user_id, consumed_at);

-- Keep legacy authentication from silently reappearing after MFA enrollment.
CREATE TRIGGER IF NOT EXISTS auth_totp_policy_after_insert
AFTER INSERT ON auth_totp WHEN NEW.revoked_at IS NULL
BEGIN
  UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;
CREATE TRIGGER IF NOT EXISTS auth_totp_policy_after_reenable
AFTER UPDATE OF revoked_at ON auth_totp WHEN NEW.revoked_at IS NULL
BEGIN
  UPDATE system_config SET config_value='1' WHERE config_key='auth_policy_migrated';
END;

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

-- Additive, idempotent account identity safety state. Existing bindings remain unchanged.
CREATE TABLE IF NOT EXISTS roster_identity_failures (
    operation_id TEXT PRIMARY KEY NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    occurred_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_roster_identity_failures_user_time ON roster_identity_failures(user_id, occurred_at);
CREATE TABLE IF NOT EXISTS roster_identity_account_cooldowns (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    cooldown_until INTEGER NOT NULL
);
-- Independently approved voluntary passkey session stage. Default disabled.
-- The started marker is monotonic; closing enrollment does not terminate existing credentials/sessions.
INSERT INTO system_config(config_key,config_value) SELECT 'auth_voluntary_passkeys_started','0' WHERE NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_started');
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_passkeys_enrollment','closed');
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_passkeys_decision','');
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_started_no_reset
 BEFORE UPDATE OF config_key,config_value ON system_config
 WHEN OLD.config_key='auth_voluntary_passkeys_started' AND OLD.config_value='1'
 AND (NEW.config_key<>OLD.config_key OR NEW.config_value<>'1')
 BEGIN SELECT RAISE(ABORT,'voluntary authentication continuity required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_started_no_delete
 BEFORE DELETE ON system_config
 WHEN OLD.config_key='auth_voluntary_passkeys_started' AND OLD.config_value='1'
 BEGIN SELECT RAISE(ABORT,'voluntary authentication continuity required'); END;
-- Separate table preserves the original auth_passkeys_mark_policy trigger unchanged.
CREATE TABLE IF NOT EXISTS auth_voluntary_passkeys (
 id TEXT PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 credential_id TEXT NOT NULL UNIQUE,
 public_key TEXT NOT NULL,
 sign_count INTEGER NOT NULL DEFAULT 0 CHECK(sign_count>=0),
 device_type TEXT NOT NULL CHECK(device_type IN ('singleDevice','multiDevice')),
 backed_up INTEGER NOT NULL DEFAULT 0 CHECK(backed_up IN (0,1)),
 transports TEXT NOT NULL DEFAULT '[]',
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 created_at INTEGER NOT NULL,
 last_used_at INTEGER,
 revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_voluntary_passkeys_user_active ON auth_voluntary_passkeys(user_id,revoked_at);
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_no_cross_scope_duplicate
 BEFORE INSERT ON auth_voluntary_passkeys
 WHEN EXISTS(SELECT 1 FROM auth_passkeys WHERE credential_id=NEW.credential_id)
 BEGIN SELECT RAISE(ABORT,'credential already registered'); END;
CREATE TRIGGER IF NOT EXISTS auth_passkeys_no_voluntary_scope_duplicate
 BEFORE INSERT ON auth_passkeys
 WHEN EXISTS(SELECT 1 FROM auth_voluntary_passkeys WHERE credential_id=NEW.credential_id)
 BEGIN SELECT RAISE(ABORT,'credential already registered'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_started_no_replace
 BEFORE INSERT ON system_config
 WHEN NEW.config_key='auth_voluntary_passkeys_started' AND NEW.config_value<>'1'
 AND EXISTS(SELECT 1 FROM system_config WHERE config_key=NEW.config_key AND config_value='1')
 BEGIN SELECT RAISE(ABORT,'voluntary authentication continuity required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_start_requires_decision
 BEFORE UPDATE OF config_value ON system_config
 WHEN NEW.config_key='auth_voluntary_passkeys_started' AND NEW.config_value='1' AND OLD.config_value<>'1'
 AND NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_decision' AND length(trim(config_value))>0)
 BEGIN SELECT RAISE(ABORT,'voluntary authentication decision required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_insert_requires_decision
 BEFORE INSERT ON system_config
 WHEN NEW.config_key='auth_voluntary_passkeys_started' AND NEW.config_value='1'
 AND NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_passkeys_decision' AND length(trim(config_value))>0)
 BEGIN SELECT RAISE(ABORT,'voluntary authentication decision required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_passkeys_no_cross_scope_update
 BEFORE UPDATE OF credential_id ON auth_voluntary_passkeys
 WHEN EXISTS(SELECT 1 FROM auth_passkeys WHERE credential_id=NEW.credential_id)
 BEGIN SELECT RAISE(ABORT,'credential already registered'); END;
CREATE TRIGGER IF NOT EXISTS auth_passkeys_no_voluntary_scope_update
 BEFORE UPDATE OF credential_id ON auth_passkeys
 WHEN EXISTS(SELECT 1 FROM auth_voluntary_passkeys WHERE credential_id=NEW.credential_id)
 BEGIN SELECT RAISE(ABORT,'credential already registered'); END;
-- Independently approved voluntary TOTP stage; no credential, recovery code or active policy provisioned.
INSERT INTO system_config(config_key,config_value) SELECT 'auth_voluntary_totp_started','0' WHERE NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_started');
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_totp_enrollment','closed');
INSERT OR IGNORE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_totp_decision','');
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_started_no_reset
 BEFORE UPDATE OF config_key,config_value ON system_config
 WHEN OLD.config_key='auth_voluntary_totp_started' AND OLD.config_value='1' AND (NEW.config_key<>OLD.config_key OR NEW.config_value<>'1')
 BEGIN SELECT RAISE(ABORT,'voluntary factor continuity required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_started_no_delete
 BEFORE DELETE ON system_config WHEN OLD.config_key='auth_voluntary_totp_started' AND OLD.config_value='1'
 BEGIN SELECT RAISE(ABORT,'voluntary factor continuity required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_started_no_replace
 BEFORE INSERT ON system_config WHEN NEW.config_key='auth_voluntary_totp_started' AND NEW.config_value<>'1' AND EXISTS(SELECT 1 FROM system_config WHERE config_key=NEW.config_key AND config_value='1')
 BEGIN SELECT RAISE(ABORT,'voluntary factor continuity required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_start_requires_decision
 BEFORE UPDATE OF config_key,config_value ON system_config WHEN NEW.config_key='auth_voluntary_totp_started' AND NEW.config_value='1' AND (OLD.config_key<>NEW.config_key OR OLD.config_value<>'1') AND NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_decision' AND length(trim(config_value))>0)
 BEGIN SELECT RAISE(ABORT,'voluntary factor decision required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_insert_requires_decision
 BEFORE INSERT ON system_config WHEN NEW.config_key='auth_voluntary_totp_started' AND NEW.config_value='1' AND NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_decision' AND length(trim(config_value))>0)
 BEGIN SELECT RAISE(ABORT,'voluntary factor decision required'); END;
CREATE TABLE IF NOT EXISTS auth_voluntary_totp (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 encrypted_secret TEXT NOT NULL,
 key_version TEXT NOT NULL,
 enabled_at INTEGER NOT NULL,
 last_verified_step INTEGER NOT NULL CHECK(last_verified_step>=0),
 revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS auth_voluntary_recovery_codes (
 id TEXT PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 code_hash TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS auth_voluntary_recovery_codes_user ON auth_voluntary_recovery_codes(user_id,consumed_at);
-- Old auth_totp_policy_after_insert/reenable triggers are deliberately unchanged.
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_insert_admission
 BEFORE INSERT ON auth_voluntary_totp WHEN NEW.revoked_at IS NULL AND (
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_started' AND config_value='1') OR
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_enrollment' AND config_value='open') OR
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_decision' AND length(trim(config_value))>0) OR
 EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_policy_migrated' AND config_value<>'0') OR
 EXISTS(SELECT 1 FROM auth_totp WHERE user_id=NEW.user_id AND revoked_at IS NULL))
 BEGIN SELECT RAISE(ABORT,'voluntary factor enrollment unavailable'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_reenable_admission
 BEFORE UPDATE OF revoked_at ON auth_voluntary_totp WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL AND (
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_started' AND config_value='1') OR
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_enrollment' AND config_value='open') OR
 NOT EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_voluntary_totp_decision' AND length(trim(config_value))>0) OR
 EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_policy_migrated' AND config_value<>'0') OR
 EXISTS(SELECT 1 FROM auth_totp WHERE user_id=NEW.user_id AND revoked_at IS NULL))
 BEGIN SELECT RAISE(ABORT,'voluntary factor enrollment unavailable'); END;
CREATE TRIGGER IF NOT EXISTS auth_totp_no_voluntary_duplicate_insert
 BEFORE INSERT ON auth_totp WHEN NEW.revoked_at IS NULL AND EXISTS(SELECT 1 FROM auth_voluntary_totp WHERE user_id=NEW.user_id AND revoked_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'factor already enabled'); END;
CREATE TRIGGER IF NOT EXISTS auth_totp_no_voluntary_duplicate_update
 BEFORE UPDATE OF user_id,revoked_at ON auth_totp WHEN NEW.revoked_at IS NULL AND EXISTS(SELECT 1 FROM auth_voluntary_totp WHERE user_id=NEW.user_id AND revoked_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'factor already enabled'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_no_global_duplicate_update
 BEFORE UPDATE OF user_id ON auth_voluntary_totp WHEN NEW.revoked_at IS NULL AND EXISTS(SELECT 1 FROM auth_totp WHERE user_id=NEW.user_id AND revoked_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'factor already enabled'); END;
-- Voluntary staff enrollment must retain an actual voluntary passkey recovery alternative.
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_staff_fallback_insert
 BEFORE INSERT ON auth_voluntary_totp WHEN NEW.revoked_at IS NULL
 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role<>'user')
 AND NOT EXISTS(SELECT 1 FROM auth_voluntary_passkeys WHERE user_id=NEW.user_id AND revoked_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'staff recovery alternative required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_totp_staff_fallback_reenable
 BEFORE UPDATE OF revoked_at ON auth_voluntary_totp WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL
 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role<>'user')
 AND NOT EXISTS(SELECT 1 FROM auth_voluntary_passkeys WHERE user_id=NEW.user_id AND revoked_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'staff recovery alternative required'); END;
CREATE TRIGGER IF NOT EXISTS auth_voluntary_staff_totp_keep_passkey
 BEFORE UPDATE OF revoked_at ON auth_voluntary_passkeys WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM users WHERE id=OLD.user_id AND role<>'user')
 AND EXISTS(SELECT 1 FROM auth_voluntary_totp WHERE user_id=OLD.user_id AND revoked_at IS NULL)
 AND (SELECT COUNT(*) FROM auth_voluntary_passkeys WHERE user_id=OLD.user_id AND revoked_at IS NULL)<=1
 BEGIN SELECT RAISE(ABORT,'staff recovery alternative required'); END;
