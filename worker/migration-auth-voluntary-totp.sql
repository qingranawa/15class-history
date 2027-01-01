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
