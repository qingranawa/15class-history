-- Additive security notice infrastructure. No mail is queued by migration.
CREATE TABLE IF NOT EXISTS auth_security_notice_email_versions (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 version TEXT NOT NULL
);
INSERT OR IGNORE INTO auth_security_notice_email_versions(user_id,version)
 SELECT user_id,lower(hex(randomblob(16))) FROM auth_emails WHERE verified_at>0;
CREATE TRIGGER IF NOT EXISTS auth_notice_email_insert AFTER INSERT ON auth_emails BEGIN
 INSERT OR REPLACE INTO auth_security_notice_email_versions(user_id,version) VALUES(NEW.user_id,lower(hex(randomblob(16))));
END;
CREATE TRIGGER IF NOT EXISTS auth_notice_email_update AFTER UPDATE OF normalized_email,verified_at,user_id ON auth_emails BEGIN
 DELETE FROM auth_security_notice_email_versions WHERE user_id=OLD.user_id;
 INSERT OR REPLACE INTO auth_security_notice_email_versions(user_id,version) VALUES(NEW.user_id,lower(hex(randomblob(16))));
END;
CREATE TRIGGER IF NOT EXISTS auth_notice_email_delete AFTER DELETE ON auth_emails BEGIN
 DELETE FROM auth_security_notice_email_versions WHERE user_id=OLD.user_id;
END;
CREATE TABLE IF NOT EXISTS auth_security_notice_outbox (
 event_id TEXT PRIMARY KEY REFERENCES auth_security_events(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 email_version TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','sending','accepted','retry','failed','unknown','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 next_attempt_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_security_notice_due ON auth_security_notice_outbox(state,next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_auth_security_notice_user ON auth_security_notice_outbox(user_id,created_at);
