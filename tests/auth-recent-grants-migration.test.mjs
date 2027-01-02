import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const load = (name) =>
  readFileSync(new URL(`../worker/${name}`, import.meta.url), "utf8");
const migration = load("migration-auth-recent-grants.sql");
const marker = "auth_recent_verification_enabled";
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const objects = (db) =>
  db
    .prepare(
      "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
    )
    .all();
const columns = (db, table) =>
  db.prepare(`PRAGMA table_info("${table}")`).all();
const seed = `
INSERT INTO class_roster(exam_no,legal_name,bound_at,revision) VALUES('0424251501','合成名册','2026-01-01',3);
INSERT INTO users(id,username,password_hash,role,access_level,roster_exam_no,session_epoch,revision) VALUES
  (901,'synthetic-owner','fixture-only','Reviewer',3,'0424251501',7,2),
  (902,'synthetic-other','fixture-only','user',1,NULL,2,1);
INSERT INTO records(id,title,grade,content,author_id,status,access_level,revision) VALUES(901,'合成史事','八上','合成正文',901,'approved',3,7);
INSERT INTO audit_logs(user_id,action,target_type,target_id,details) VALUES(901,'fixture','record',901,'synthetic');
INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at) VALUES('synthetic-plugin','fixture-plugin-hash',901,'["records:read"]',3000,1000);
INSERT INTO auth_sessions(id,user_id,token_hash,session_epoch,methods,assurance,authenticated_at,last_seen_at,expires_at,idle_expires_at,created_at,recent_auth_at,recent_auth_assurance,recent_auth_purpose) VALUES
 ('fixture-session-a',901,'fixture-token-a',7,'["passkey"]','phishing_resistant',1000,1000,3000,3000,1000,1100,'phishing_resistant','permission_change'),
 ('fixture-session-b',901,'fixture-token-b',7,'["passkey"]','phishing_resistant',1000,1000,3000,3000,1000,NULL,NULL,NULL),
 ('fixture-other',902,'fixture-token-other',2,'["password"]','single',1000,1000,3000,3000,1000,NULL,NULL,NULL);
INSERT INTO auth_security_events(id,user_id,session_id,type,method,created_at) VALUES('fixture-event',901,'fixture-session-a','reauthenticated','passkey',1100);
INSERT INTO auth_trusted_devices(id,user_id,session_id,secret_hash,label,created_at,expires_at) VALUES('fixture-device',901,'fixture-session-a','fixture-device-digest','fixture',1000,3000);
INSERT INTO auth_transactions(id,user_id,session_id,purpose,method,metadata,created_at,expires_at) VALUES('fixture-transaction',901,'fixture-session-a','reauth','passkey','{}',1000,1300);
INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at,revoked_at) VALUES('fixture-passkey',901,'fixture-credential','fixture-public','singleDevice','fixture',1000,1100);
INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at,consumed_at) VALUES('fixture-recovery',901,'fixture-digest',1000,1100);
`;

function open() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON;");
  db.exec(load("schema.sql"));
  db.exec(load("migration-auth-security-notices.sql"));
  db.exec(seed);
  return db;
}
function oldTables(db) {
  return objects(db)
    .filter((entry) => entry.type === "table")
    .map(({ name }) => ({
      name,
      columns: columns(db, name).map((column) => column.name),
    }));
}
function oldRows(db, tables) {
  return tables.map(({ name, columns: fields }) => ({
    name,
    rows: db
      .prepare(
        `SELECT ${fields.map((field) => `"${field}"`).join(",")} FROM "${name}"`,
      )
      .all()
      .filter((row) => name !== "system_config" || row.config_key !== marker)
      .map((row) => JSON.stringify(row))
      .sort(),
  }));
}
// The additive migration is one atomic batch, not blind repeated ALTER.
function apply(db) {
  db.exec("BEGIN");
  try {
    db.exec(migration);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
const readOldProof = (db) =>
  db
    .prepare(
      "SELECT recent_auth_at,recent_auth_assurance,recent_auth_purpose FROM auth_sessions WHERE id='fixture-session-a'",
    )
    .get();

test("one-time additive migration preserves every old table/row and original proof", () => {
  const db = open();
  try {
    const tables = oldTables(db),
      prior = objects(db),
      rows = oldRows(db, tables);
    const priorUsers = columns(db, "users"),
      proof = readOldProof(db);
    assert.equal(
      priorUsers.some(
        (column) => column.name === "security_credential_version",
      ),
      false,
    );
    apply(db);
    assert.deepEqual(oldRows(db, tables), rows);
    assert.deepEqual(readOldProof(db), proof);
    assert.deepEqual(columns(db, "users").slice(0, -1), priorUsers);
    const added = columns(db, "users").at(-1);
    assert.equal(added.name, "security_credential_version");
    assert.equal(added.type, "INTEGER");
    assert.equal(added.notnull, 1);
    assert.equal(added.dflt_value, "0");
    assert.deepEqual(
      db
        .prepare("SELECT DISTINCT security_credential_version AS v FROM users")
        .all()
        .map((x) => x.v),
      [0],
    );
    const after = objects(db);
    const previousUsersSql = prior.find((entry) => entry.name === "users").sql;
    const newUsersSql = after.find((entry) => entry.name === "users").sql;
    const addedColumn = migration.match(
      /ALTER TABLE users ADD COLUMN ([\s\S]+?);/,
    )[1];
    assert.equal(
      newUsersSql,
      previousUsersSql.slice(0, -1) + ", " + addedColumn + ")",
    );
    const previousNames = new Set(prior.map((x) => x.name));
    assert.deepEqual(
      after.filter((x) => previousNames.has(x.name) && x.name !== "users"),
      prior.filter((x) => x.name !== "users"),
    );
    assert.deepEqual(
      after
        .filter((x) => !previousNames.has(x.name))
        .map((x) => x.name)
        .sort(),
      [
        "auth_recent_grants",
        "idx_auth_recent_grants_user",
        "idx_auth_sessions_recent_owner",
      ].sort(),
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM auth_recent_grants").get().n,
      0,
    );
    assert.equal(
      db
        .prepare("SELECT config_value FROM system_config WHERE config_key=?")
        .get(marker).config_value,
      "0",
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    // On complete re-entry, verify the existing exact structure; never replay
    // ALTER. A mistakenly repeated atomic batch fails closed and preserves it.
    assert.throws(() => apply(db), /duplicate column/i);
    assert.deepEqual(objects(db), after);
    assert.deepEqual(oldRows(db, tables), rows);
    console.log(
      "recent-schema-fixture",
      JSON.stringify({
        oldTables: tables.length,
        oldRows: rows.reduce((n, t) => n + t.rows.length, 0),
        oldRowsHash: hash(rows),
        preservedRowsHash: hash(oldRows(db, tables)),
        schemaBefore: hash(prior),
        schemaAfter: hash(after),
      }),
    );
  } finally {
    db.close();
  }
});

test("partial conflicting migration rolls back entirely", () => {
  const db = open();
  try {
    // Deliberately colliding final marker proves no partial ALTER/grant table
    // remains when the final statement in the transaction fails.
    db.prepare(
      "INSERT INTO system_config(config_key,config_value) VALUES(?,'fixture-conflict')",
    ).run(marker);
    const prior = objects(db);
    const users = columns(db, "users");
    assert.throws(() => apply(db));
    assert.deepEqual(objects(db), prior);
    assert.deepEqual(columns(db, "users"), users);
    assert.equal(
      db
        .prepare("SELECT config_value FROM system_config WHERE config_key=?")
        .get(marker).config_value,
      "fixture-conflict",
    );
  } finally {
    db.close();
  }
});

test("grant constraints enforce owner, scope, proof shape, and exact fixed interval", () => {
  const db = open();
  try {
    apply(db);
    const put = db.prepare(
      "INSERT INTO auth_recent_grants(session_id,user_id,scope,session_epoch,security_credential_version,generation,status,proof_method,proof_assurance,verified_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    );
    const valid = [
      "fixture-session-a",
      901,
      "account_metadata",
      7,
      0,
      1,
      "active",
      "passkey",
      "phishing_resistant",
      1000,
      1900,
    ];
    for (const [index, value] of [
      [1, 902],
      [2, "credential_change"],
      [3, -1],
      [4, -1],
      [5, -1],
      [6, "other"],
      [7, "password"],
      [8, "single"],
      [9, null],
      [10, 1901],
      [10, null],
    ]) {
      const invalid = [...valid];
      invalid[index] = value;
      assert.throws(() => put.run(...invalid));
    }
    assert.throws(() =>
      db
        .prepare("UPDATE users SET security_credential_version=-1 WHERE id=901")
        .run(),
    );
    assert.equal(put.run(...valid).changes, 1);
    assert.throws(() => put.run(...valid));
    assert.equal(
      put.run(
        "fixture-session-b",
        901,
        "account_metadata",
        7,
        0,
        0,
        "inactive",
        null,
        null,
        null,
        null,
      ).changes,
      1,
    );
    assert.equal(
      db.prepare("DELETE FROM auth_sessions WHERE id='fixture-session-b'").run()
        .changes,
      1,
    );
    assert.equal(
      db
        .prepare(
          "SELECT count(*) AS n FROM auth_recent_grants WHERE session_id='fixture-session-b'",
        )
        .get().n,
      0,
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});

test("isolated model verifies expiry, account and session epochs, version and terminated generation", () => {
  const db = open();
  try {
    apply(db);
    const put = db.prepare(
      "INSERT INTO auth_recent_grants(session_id,user_id,scope,session_epoch,security_credential_version,generation) VALUES(?,?,'account_metadata',?,?,?)",
    );
    put.run("fixture-session-a", 901, 7, 0, 1);
    put.run("fixture-session-b", 901, 7, 0, 1);
    // This is a migration-test model of the intended server CAS, not a
    // production grant issuer. The existing business authentication is untouched.
    const issue = db.prepare(`
      UPDATE auth_recent_grants SET generation=generation+1,status='active',proof_method='passkey',
        proof_assurance='phishing_resistant',verified_at=?,expires_at=?
      WHERE session_id=? AND user_id=? AND scope='account_metadata'
        AND session_epoch=? AND security_credential_version=? AND generation=?
        AND EXISTS(
          SELECT 1 FROM users u JOIN auth_sessions s ON s.user_id=u.id
          WHERE u.id=auth_recent_grants.user_id AND s.id=auth_recent_grants.session_id
          AND u.is_active=1 AND u.deleted_at IS NULL AND s.revoked_at IS NULL
          AND s.expires_at>? AND s.idle_expires_at>?
          AND u.session_epoch=s.session_epoch AND s.session_epoch=auth_recent_grants.session_epoch
          AND u.security_credential_version=auth_recent_grants.security_credential_version
        )`);
    const grant = (session, epoch, version, generation, t = 1000) =>
      issue.run(t, t + 900, session, 901, epoch, version, generation, t, t)
        .changes;
    const lookup = db.prepare(`
      SELECT 1 AS allowed FROM auth_recent_grants g
      JOIN users u ON u.id=g.user_id JOIN auth_sessions s ON s.id=g.session_id AND s.user_id=g.user_id
      WHERE g.scope='account_metadata' AND g.user_id=? AND g.session_id=? AND g.status='active'
      AND u.is_active=1 AND u.deleted_at IS NULL AND s.revoked_at IS NULL
      AND u.session_epoch=s.session_epoch AND s.session_epoch=g.session_epoch
      AND u.security_credential_version=g.security_credential_version
      AND g.verified_at<=? AND g.expires_at>? AND s.expires_at>? AND s.idle_expires_at>?`);
    const active = (user, session, t) =>
      !!lookup.get(user, session, t, t, t, t);
    assert.equal(grant("fixture-session-a", 7, 0, 1), 1);
    // The exact same captured generation cannot re-issue or slide expiry.
    assert.equal(grant("fixture-session-a", 7, 0, 1, 1100), 0);
    assert.equal(active(901, "fixture-session-a", 1899), true);
    assert.equal(active(901, "fixture-session-a", 1900), false);
    assert.equal(active(901, "fixture-session-b", 1100), false);
    assert.equal(active(902, "fixture-session-a", 1100), false);

    db.prepare(
      "UPDATE auth_recent_grants SET generation=generation+1,status='terminated' WHERE session_id='fixture-session-a'",
    ).run();
    assert.equal(active(901, "fixture-session-a", 1100), false);
    assert.equal(grant("fixture-session-a", 7, 0, 1, 1100), 0);
    assert.equal(grant("fixture-session-a", 7, 0, 3, 1100), 1);
    assert.equal(active(901, "fixture-session-a", 1101), true);
    assert.equal(grant("fixture-session-b", 7, 0, 1, 1100), 1);
    db.exec(
      "BEGIN; UPDATE users SET security_credential_version=security_credential_version+1 WHERE id=901; UPDATE auth_recent_grants SET generation=generation+1,status='invalidated' WHERE user_id=901; COMMIT;",
    );
    assert.equal(active(901, "fixture-session-a", 1101), false);
    assert.equal(active(901, "fixture-session-b", 1101), false);
    assert.equal(grant("fixture-session-a", 7, 0, 4, 1102), 0);
    db.prepare(
      "UPDATE auth_recent_grants SET security_credential_version=1,status='inactive',proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL WHERE session_id='fixture-session-a'",
    ).run();
    assert.equal(grant("fixture-session-a", 7, 1, 5, 1102), 1);
    db.exec(
      "BEGIN; UPDATE users SET session_epoch=8 WHERE id=901; UPDATE auth_sessions SET session_epoch=8 WHERE id='fixture-session-a'; COMMIT;",
    );
    assert.equal(active(901, "fixture-session-a", 1103), false);
    assert.equal(grant("fixture-session-a", 7, 1, 6, 1103), 0);
  } finally {
    db.close();
  }
});

export { migration, seed, marker, load };
