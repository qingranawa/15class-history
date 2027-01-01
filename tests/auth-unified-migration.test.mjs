import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const load = (name) =>
  readFileSync(new URL(`../worker/${name}`, import.meta.url), "utf8");
const marker = "-- Unified authentication V1 additive schema";
const migrations = [
  "migration-auth-core.sql",
  "migration-auth-passkeys.sql",
  "migration-auth-factors.sql",
  "migration-auth-email.sql",
  "migration-auth-social.sql",
  "migration-auth-password-blocklist.sql",
  "migration-roster-identity-policy.sql",
  "migration-auth-voluntary-passkeys.sql",
  "migration-auth-voluntary-totp.sql",
];
const known = [
  "users",
  "records",
  "record_versions",
  "record_default_versions",
  "class_roster",
  "roster_character_bindings",
  "plugin_credentials",
  "revoked_session_tokens",
  "mcp_device_links",
  "mcp_oauth_requests",
  "mcp_oauth_grants",
  "mcp_oauth_used_refresh",
  "audit_logs",
];
function open(schema) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON;");
  db.exec(schema);
  return db;
}
function tables(db) {
  return db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map(({ name }) => name);
}
function objects(db) {
  return db
    .prepare(
      "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
    )
    .all();
}
function snapshot(db, names) {
  return names.map((name) => ({
    name,
    rows: db
      .prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`)
      .all()
      .filter(
        (row) =>
          name !== "system_config" ||
          ![
            "auth_policy_migrated",
            "auth_voluntary_passkeys_started",
            "auth_voluntary_passkeys_enrollment",
            "auth_voluntary_passkeys_decision",
            "auth_voluntary_totp_started",
            "auth_voluntary_totp_enrollment",
            "auth_voluntary_totp_decision",
          ].includes(row.config_key),
      )
      .map((row) => JSON.stringify(row))
      .sort(),
  }));
}
function seed(db) {
  db.exec(`
    INSERT INTO class_roster (exam_no,legal_name,bound_at,revision) VALUES ('0424251501','合成名册甲','2026-01-01',3);
    INSERT INTO users (id,username,password_hash,role,access_level,roster_exam_no,session_epoch,revision) VALUES (901,'synthetic-staff','TEST-ONLY','SupervisorGeneral',4,'0424251501',9,3);
    INSERT INTO users (id,username,password_hash,role,access_level,is_active,deleted_at,session_epoch) VALUES (902,'synthetic-disabled','TEST-ONLY','user',1,0,'2026-01-02',4);
    INSERT INTO users (id,username,password_hash,role,access_level,session_epoch) VALUES (903,'synthetic-reader','TEST-ONLY','user',2,2);
    INSERT INTO characters (id,name) VALUES (901,'合成角色甲');
    INSERT INTO roster_character_bindings (exam_no,character_id,verified_by) VALUES ('0424251501',901,901);
    INSERT INTO records (id,title,grade,content,author_id,status,access_level,revision) VALUES (901,'合成史事','八上','非真实正文',901,'approved',4,7);
    INSERT INTO record_versions (id,record_id,name,body,is_original,access_level) VALUES (903,901,'original','非真实正文',1,4);
    INSERT INTO audit_logs (user_id,action,target_type,target_id,details) VALUES (901,'test-only','record',901,'synthetic');
    INSERT INTO plugin_credentials (id,token_hash,user_id,scopes,expires_at,created_at) VALUES ('synthetic-plugin','test-plugin-hash',901,'["records:read"]',2000000000,1900000000);
    INSERT INTO revoked_session_tokens (token_hash,revoked_at) VALUES ('synthetic-revoked-hash',1900000000);
    INSERT INTO mcp_device_links (user_code,secret_hash,scopes,credential_ttl,expires_at,approved_user_id,created_at) VALUES ('synthetic-device','test-device-hash','["records:read"]',3600,2000000000,901,1900000000);
    INSERT INTO mcp_oauth_requests (request_hash,browser_hash,client_id,redirect_uri,resource,scope,state,challenge,user_id,expires_at) VALUES ('req-test','browser-test','client-test','https://example.invalid/callback','resource-test','records:read','state-test','challenge-test',901,2000000000);
    INSERT INTO mcp_oauth_grants (id,user_id,client_id,redirect_uri,resource,scope,access_hash,refresh_hash,access_expires_at,expires_at,created_at,updated_at) VALUES ('grant-test',901,'client-test','https://example.invalid/callback','resource-test','records:read','access-hash-test','refresh-hash-test',2000000000,2000000000,1900000000,1900000000);
    INSERT INTO mcp_oauth_used_refresh (token_hash,grant_id) VALUES ('used-refresh-test','grant-test');
  `);
}
test("additive authentication migrations retain original IDs, roster, privilege, archive, audit and MCP grants, idempotently", () => {
  const schema = load("schema.sql");
  assert.equal(
    schema.split(marker).length,
    2,
    "fresh schema must contain one explicit auth section",
  );
  const legacy = open(schema.split(marker)[0]);
  const fresh = open(schema);
  try {
    seed(legacy);
    const names = tables(legacy);
    for (const name of known) assert.ok(names.includes(name), name);
    const before = snapshot(legacy, names);
    const oldSql = objects(legacy);
    const oldNames = new Set(oldSql.map(({ name }) => name));
    for (const m of migrations) legacy.exec(load(m));
    assert.deepEqual(
      snapshot(legacy, names),
      before,
      "all existing rows preserved except new default-disabled config marker",
    );
    assert.deepEqual(
      objects(legacy).filter(({ name }) => oldNames.has(name)),
      oldSql,
    );
    assert.deepEqual(objects(legacy), objects(fresh));
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(
      legacy
        .prepare(
          "SELECT config_value FROM system_config WHERE config_key='auth_policy_migrated'",
        )
        .get()?.config_value,
      "0",
    );
    const added = tables(legacy).filter((name) => !names.includes(name));
    assert.ok(added.length >= 10);
    for (const name of added)
      assert.equal(
        legacy.prepare(`SELECT count(*) AS count FROM "${name}"`).get().count,
        0,
      );
    for (const m of migrations) legacy.exec(load(m));
    assert.deepEqual(snapshot(legacy, names), before);
    assert.deepEqual(objects(legacy), objects(fresh));
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    legacy.close();
    fresh.close();
  }
});
test("isolated pre-enrollment migration rehearsal validates safe transaction rollback without overwriting post-enrollment writes", () => {
  const schema = load("schema.sql");
  assert.equal(schema.split(marker).length, 2);
  const rehearsal = open(schema.split(marker)[0]);
  try {
    seed(rehearsal);
    const names = tables(rehearsal);
    const before = snapshot(rehearsal, names); // Same DB snapshot, no cross-second timestamp comparison.
    rehearsal.exec("BEGIN");
    assert.throws(() => {
      rehearsal.exec(load(migrations[0]));
      rehearsal.exec("INSERT INTO nonexistent_auth_rehearsal_table VALUES (1)");
    });
    rehearsal.exec("ROLLBACK");
    assert.deepEqual(tables(rehearsal), names);
    assert.deepEqual(snapshot(rehearsal, names), before);
    assert.deepEqual(rehearsal.prepare("PRAGMA foreign_key_check").all(), []);
    for (const m of migrations) rehearsal.exec(load(m));
    assert.deepEqual(snapshot(rehearsal, names), before);
    assert.ok(tables(rehearsal).includes("auth_sessions"));
  } finally {
    rehearsal.close();
  }
});

test("isolated roster identity policy migration is additive, idempotent and rolls back before activation", () => {
  const marker = "-- Additive, idempotent account identity safety state.";
  const schema = load("schema.sql");
  assert.equal(schema.split(marker).length, 2);
  const db = open(schema.split(marker)[0]);
  try {
    seed(db);
    const names = tables(db);
    const rows = snapshot(db, names);
    const oldObjects = objects(db);
    const migration = load("migration-roster-identity-policy.sql");
    db.exec("BEGIN");
    db.exec(migration);
    db.exec("ROLLBACK");
    assert.deepEqual(objects(db), oldObjects);
    assert.deepEqual(snapshot(db, names), rows);
    db.exec(migration);
    const added = tables(db).filter((name) => !names.includes(name));
    assert.deepEqual(added, [
      "roster_identity_account_cooldowns",
      "roster_identity_failures",
    ]);
    for (const name of added)
      assert.equal(
        db.prepare(`SELECT count(*) AS count FROM "${name}"`).get().count,
        0,
      );
    const migrated = objects(db);
    db.exec(migration);
    assert.deepEqual(objects(db), migrated);
    assert.deepEqual(snapshot(db, names), rows);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
