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
