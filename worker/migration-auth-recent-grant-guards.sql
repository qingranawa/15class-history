-- Additional candidate-only guards. Install atomically after recent-grants storage.

-- Each material change leaves credential evidence and the grant generation in the same D1 transaction.

-- Trigger effects are excluded from logical target-row counts via RETURNING in affected handlers.

CREATE TRIGGER auth_recent_version_changed AFTER UPDATE OF security_credential_version ON users
WHEN NEW.security_credential_version<>OLD.security_credential_version
BEGIN
  UPDATE auth_recent_grants SET status='invalidated',generation=generation+1,session_epoch=NEW.session_epoch,security_credential_version=NEW.security_credential_version,proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL WHERE user_id=NEW.id;
  UPDATE auth_sessions SET recent_auth_at=NULL,recent_auth_purpose=NULL,recent_auth_assurance=NULL WHERE user_id=NEW.id AND recent_auth_at IS NOT NULL;
END;

CREATE TRIGGER auth_recent_account_material AFTER UPDATE OF password_hash,role,access_level,roster_exam_no,is_active,deleted_at,session_epoch ON users
WHEN (OLD.password_hash IS NOT NEW.password_hash OR OLD.role IS NOT NEW.role OR OLD.access_level IS NOT NEW.access_level OR OLD.roster_exam_no IS NOT NEW.roster_exam_no OR OLD.is_active IS NOT NEW.is_active OR OLD.deleted_at IS NOT NEW.deleted_at OR OLD.session_epoch IS NOT NEW.session_epoch) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id=NEW.id;
END;

CREATE TRIGGER auth_recent_auth_passkeys_insert AFTER INSERT ON auth_passkeys
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_passkeys_delete AFTER DELETE ON auth_passkeys
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_passkeys_update AFTER UPDATE OF user_id,credential_id,public_key,device_type,revoked_at ON auth_passkeys
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.credential_id IS NOT NEW.credential_id OR OLD.public_key IS NOT NEW.public_key OR OLD.device_type IS NOT NEW.device_type OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_passkeys_insert AFTER INSERT ON auth_voluntary_passkeys
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_passkeys_delete AFTER DELETE ON auth_voluntary_passkeys
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_passkeys_update AFTER UPDATE OF user_id,credential_id,public_key,device_type,revoked_at ON auth_voluntary_passkeys
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.credential_id IS NOT NEW.credential_id OR OLD.public_key IS NOT NEW.public_key OR OLD.device_type IS NOT NEW.device_type OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_totp_insert AFTER INSERT ON auth_totp
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_totp_delete AFTER DELETE ON auth_totp
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_totp_update AFTER UPDATE OF user_id,encrypted_secret,key_version,enabled_at,revoked_at ON auth_totp
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.encrypted_secret IS NOT NEW.encrypted_secret OR OLD.key_version IS NOT NEW.key_version OR OLD.enabled_at IS NOT NEW.enabled_at OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_totp_insert AFTER INSERT ON auth_voluntary_totp
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_totp_delete AFTER DELETE ON auth_voluntary_totp
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_totp_update AFTER UPDATE OF user_id,encrypted_secret,key_version,enabled_at,revoked_at ON auth_voluntary_totp
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.encrypted_secret IS NOT NEW.encrypted_secret OR OLD.key_version IS NOT NEW.key_version OR OLD.enabled_at IS NOT NEW.enabled_at OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_recovery_codes_insert AFTER INSERT ON auth_recovery_codes
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_recovery_codes_delete AFTER DELETE ON auth_recovery_codes
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_recovery_codes_update AFTER UPDATE OF user_id,code_hash,consumed_at ON auth_recovery_codes
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.code_hash IS NOT NEW.code_hash OR OLD.consumed_at IS NOT NEW.consumed_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_recovery_codes_insert AFTER INSERT ON auth_voluntary_recovery_codes
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_recovery_codes_delete AFTER DELETE ON auth_voluntary_recovery_codes
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_voluntary_recovery_codes_update AFTER UPDATE OF user_id,code_hash,consumed_at ON auth_voluntary_recovery_codes
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.code_hash IS NOT NEW.code_hash OR OLD.consumed_at IS NOT NEW.consumed_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_emails_insert AFTER INSERT ON auth_emails
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_emails_delete AFTER DELETE ON auth_emails
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_emails_update AFTER UPDATE OF user_id,normalized_email,verified_at ON auth_emails
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.normalized_email IS NOT NEW.normalized_email OR OLD.verified_at IS NOT NEW.verified_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_social_accounts_insert AFTER INSERT ON auth_social_accounts
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_social_accounts_delete AFTER DELETE ON auth_social_accounts
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_social_accounts_update AFTER UPDATE OF user_id,provider,issuer,subject,linked_at,revoked_at ON auth_social_accounts
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.provider IS NOT NEW.provider OR OLD.issuer IS NOT NEW.issuer OR OLD.subject IS NOT NEW.subject OR OLD.linked_at IS NOT NEW.linked_at OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_trusted_devices_insert AFTER INSERT ON auth_trusted_devices
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_auth_trusted_devices_delete AFTER DELETE ON auth_trusted_devices
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_auth_trusted_devices_update AFTER UPDATE OF user_id,session_id,secret_hash,revoked_at ON auth_trusted_devices
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.session_id IS NOT NEW.session_id OR OLD.secret_hash IS NOT NEW.secret_hash OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_plugin_credentials_insert AFTER INSERT ON plugin_credentials
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_plugin_credentials_delete AFTER DELETE ON plugin_credentials
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_plugin_credentials_update AFTER UPDATE OF user_id,revoked_at ON plugin_credentials
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_mcp_oauth_grants_insert AFTER INSERT ON mcp_oauth_grants
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (NEW.user_id);
END;

CREATE TRIGGER auth_recent_mcp_oauth_grants_delete AFTER DELETE ON mcp_oauth_grants
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id);
END;

CREATE TRIGGER auth_recent_mcp_oauth_grants_update AFTER UPDATE OF user_id,revoked_at ON mcp_oauth_grants
WHEN (OLD.user_id IS NOT NEW.user_id OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER auth_recent_roster_insert AFTER INSERT ON class_roster
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE roster_exam_no IN (NEW.exam_no);
END;

CREATE TRIGGER auth_recent_roster_delete AFTER DELETE ON class_roster
WHEN EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE roster_exam_no IN (OLD.exam_no);
END;

CREATE TRIGGER auth_recent_roster_update AFTER UPDATE OF exam_no,bound_at,revoked_at ON class_roster
WHEN (OLD.exam_no IS NOT NEW.exam_no OR OLD.bound_at IS NOT NEW.bound_at OR OLD.revoked_at IS NOT NEW.revoked_at) AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')
BEGIN
  UPDATE users SET security_credential_version=security_credential_version+1 WHERE roster_exam_no IN (OLD.exam_no,NEW.exam_no);
END;

CREATE TRIGGER auth_recent_config_update AFTER UPDATE ON system_config
WHEN ((OLD.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version','auth_policy_migrated','auth_voluntary_passkeys_started','auth_voluntary_totp_started') OR NEW.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version','auth_policy_migrated','auth_voluntary_passkeys_started','auth_voluntary_totp_started')) AND (OLD.config_key IS NOT NEW.config_key OR OLD.config_value IS NOT NEW.config_value)) AND (OLD.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version') OR NEW.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version') OR (EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')))
BEGIN
  UPDATE auth_recent_grants SET generation=generation+1,status='invalidated',proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL;
  UPDATE auth_sessions SET recent_auth_at=NULL,recent_auth_purpose=NULL,recent_auth_assurance=NULL WHERE recent_auth_at IS NOT NULL;
END;

CREATE TRIGGER auth_recent_config_insert AFTER INSERT ON system_config
WHEN (NEW.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version','auth_policy_migrated','auth_voluntary_passkeys_started','auth_voluntary_totp_started')) AND (EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1'))
BEGIN
  UPDATE auth_recent_grants SET generation=generation+1,status='invalidated',proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL;
  UPDATE auth_sessions SET recent_auth_at=NULL,recent_auth_purpose=NULL,recent_auth_assurance=NULL WHERE recent_auth_at IS NOT NULL;
END;

CREATE TRIGGER auth_recent_config_delete AFTER DELETE ON system_config
WHEN (OLD.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version','auth_policy_migrated','auth_voluntary_passkeys_started','auth_voluntary_totp_started')) AND (OLD.config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version') OR (EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')))
BEGIN
  UPDATE auth_recent_grants SET generation=generation+1,status='invalidated',proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL;
  UPDATE auth_sessions SET recent_auth_at=NULL,recent_auth_purpose=NULL,recent_auth_assurance=NULL WHERE recent_auth_at IS NOT NULL;
END;

INSERT INTO system_config(config_key,config_value) VALUES('auth_recent_verification_guard_version','1');
