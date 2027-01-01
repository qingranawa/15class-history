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
