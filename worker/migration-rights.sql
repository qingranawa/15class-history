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
