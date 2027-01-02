import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { generate } from "otplib";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { hashPassword } from "../worker/src/utils.js";
import worker from "../worker/src/index.js";
import { onRequest as pages } from "../functions/api/[[path]].js";
const origin = "https://history.qingran.vip";
const sql = (name) =>
  readFileSync(new URL("../worker/" + name, import.meta.url), "utf8");
// Optional real local D1 binding. It uses the existing locked Worker runtime,
// no cloud project, external service, production data or network target.
async function fixture({ deterministicTime = false } = {}) {
  if (deterministicTime || process.env.RECENT_GRANTS_REAL_D1 !== "1") {
    const DB = new IsolatedD1({ aggregateChanges: true });
    DB.database.exec(sql("schema.sql"));
    // This accelerated lifecycle fixture explicitly mocks both clocks in
    // SQLite only. Actual D1 boundary tests below never override either clock.
    if (deterministicTime)
      DB.database.function("unixepoch", (value) => {
        assert.equal(value, "now");
        return Math.floor(Date.now() / 1000);
      });
    return {
      DB,
      apply: async (name) => DB.database.exec(sql(name)),
      close: async () => DB.close(),
    };
  }
  const require = createRequire(
    new URL("../worker/package.json", import.meta.url),
  );
  const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "recent-grants-local",
          modules: true,
          script:
            "export default { fetch(){return new Response('local fixture')} }",
          compatibilityDate: "2026-12-22",
          d1Databases: { DB: "isolated-recent-grants" },
        },
      ],
    }),
  );
  try {
    const DB = await mf.getD1Database("DB", "recent-grants-local");
    const source = new DatabaseSync(":memory:");
    source.exec(sql("schema.sql"));
    const objects = source
      .prepare(
        "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
      )
      .all();
    const defaults = source
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
      )
      .all()
      .flatMap(({ name }) =>
        source
          .prepare(`SELECT * FROM "${name}"`)
          .all()
          .map((row) => ({ name, row })),
      );
    source.close();
    for (let i = 0; i < objects.length; i += 16)
      await DB.batch(objects.slice(i, i + 16).map((x) => DB.prepare(x.sql)));
    for (let i = 0; i < defaults.length; i += 16)
      await DB.batch(
        defaults.slice(i, i + 16).map(({ name, row }) =>
          DB.prepare(
            `INSERT INTO "${name}"(${Object.keys(row)
              .map((k) => `"${k}"`)
              .join(",")}) VALUES(${Object.keys(row)
              .map(() => "?")
              .join(",")})`,
          ).bind(...Object.values(row)),
        ),
      );
    async function apply(name) {
      const body = sql(name)
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim();
      const statements = name.endsWith("guards.sql")
        ? body.match(/^CREATE TRIGGER[\s\S]*?END;|^INSERT INTO[^;]+;/gm)
        : body
            .split(";")
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => x + ";");
      assert.equal(
        statements.join("").replace(/\s+/g, ""),
        body.replace(/\s+/g, ""),
      );
      await DB.batch(statements.map((x) => DB.prepare(x)));
    }
    return { DB, apply, close: () => mf.dispose() };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
for (const backend of ["Worker", "Pages"])
  test(`${backend} deterministic SQLite lifecycle: fixed metadata proof and original independent confirmation`, async (t) => {
    const { DB, apply, close } = await fixture({ deterministicTime: true });
    let at = 2100000000;
    t.mock.method(Date, "now", () => at * 1000);
    const password = "synthetic-" + randomUUID();
    const env = {
      DB,
      JWT_SECRET: "synthetic-local",
      AUTH_UNIFIED_ENABLED: "false",
      AUTH_PASSKEY_ENABLED: "false",
      AUTH_TOTP_ENABLED: "false",
      AUTH_FACTORS_KEY: "ab".repeat(32),
    };
    const users = [1, 2];
    const keys = users.map(() => randomUUID());
    const buildCookie = (response) =>
      response.headers.get("Set-Cookie")?.split(";")[0];
    async function call(path, method = "GET", body, cookie) {
      const request = new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return backend === "Worker"
        ? worker.fetch(request, env, { waitUntil() {} })
        : pages({
            request,
            env,
            params: { path: path.slice(5).split("/") },
            waitUntil() {},
          });
    }
    async function login(id) {
      const r = await call("/api/auth/login", "POST", {
        username: "synthetic-recent-" + id,
        password,
      });
      assert.equal(r.status, 200);
      return buildCookie(r);
    }
    async function start(cookie, purpose) {
      const r = await call(
        "/api/auth/reauth/start",
        "POST",
        { purpose },
        cookie,
      );
      assert.equal(r.status, 200);
      return (await r.json()).transactionId;
    }
    async function verify(cookie, transactionId) {
      return call(
        "/api/auth/reauth/verify",
        "POST",
        { transactionId, method: "password", proof: password },
        cookie,
      );
    }
    async function reauth(cookie, purpose) {
      return verify(cookie, await start(cookie, purpose));
    }
    const status = async (cookie) =>
      (
        await (
          await call("/api/auth/recent-verification", "GET", undefined, cookie)
        ).json()
      ).recentVerification;
    const rename = (cookie, id, name) =>
      call("/api/auth/passkeys/" + keys[id - 1], "PUT", { name }, cookie);
    try {
      for (const id of users)
        await DB.prepare(
          "INSERT INTO users(id,username,password_hash) VALUES(?,?,?)",
        )
          .bind(id, "synthetic-recent-" + id, await hashPassword(password))
          .run();
      const set = (value, key) =>
        DB.prepare("UPDATE system_config SET config_value=? WHERE config_key=?")
          .bind(value, key)
          .run();
      await set("synthetic approved test", "auth_voluntary_passkeys_decision");
      await set("1", "auth_voluntary_passkeys_started");
      await set("open", "auth_voluntary_passkeys_enrollment");
      await set("synthetic approved test", "auth_voluntary_totp_decision");
      await set("1", "auth_voluntary_totp_started");
      await set("open", "auth_voluntary_totp_enrollment");
      for (const id of users)
        await DB.prepare(
          "INSERT INTO auth_voluntary_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES(?,?,?,?,?,?,?)",
        )
          .bind(
            keys[id - 1],
            id,
            randomUUID(),
            "synthetic-placeholder",
            "singleDevice",
            "fixture",
            at,
          )
          .run();
      const a = await login(1),
        second = await login(1),
        other = await login(2);
      assert.equal((await reauth(a, "credential_change")).status, 200);
      await apply("migration-auth-recent-grants.sql");
      await apply("migration-auth-recent-grant-guards.sql");
      assert.equal((await rename(a, 1, "default-off")).status, 200);
      assert.equal(await status(a), null);
      assert.equal(
        (
          await call(
            "/api/auth/reauth/start",
            "POST",
            { purpose: "account_metadata" },
            a,
          )
        ).status,
        400,
      );
      await set("1", "auth_recent_verification_enabled");
      assert.equal((await rename(a, 1, "requires-confirmation")).status, 401);
      const r = await reauth(a, "account_metadata");
      assert.equal(r.status, 200);
      const proof = await r.json();
      assert.equal(proof.expiresAt, at + 900);
      const expiry = proof.expiresAt;
      assert.equal((await rename(a, 1, "ordinary-rename")).status, 200);
      at--;
      assert.equal(
        (await rename(a, 1, "before-server-verification-time")).status,
        401,
      );
      assert.equal((await status(a)).status, "invalidated");
      at++;
      assert.equal((await rename(second, 1, "second-session")).status, 401);
      assert.equal((await rename(other, 2, "other-session")).status, 401);
      assert.equal(
        (
          await call(
            "/api/auth/passkeys/register/options",
            "POST",
            { name: "new-key" },
            a,
          )
        ).status,
        401,
      );
      at += 60;
      assert.equal(
        (await (await reauth(a, "account_metadata")).json()).expiresAt,
        expiry,
      );
      at = expiry - 1;
      assert.equal((await rename(a, 1, "last-valid-second")).status, 200);
      assert.equal((await status(a)).expiresAt, expiry);
      at = expiry;
      assert.equal((await rename(a, 1, "expired")).status, 401);
      assert.equal((await status(a)).status, "expired");
      assert.equal((await reauth(a, "account_metadata")).status, 200);
      const pending = await start(a, "account_metadata");
      const oldPurposePending = await start(a, "credential_change");
      assert.equal(
        (await call("/api/auth/recent-verification/end", "POST", {}, a)).status,
        200,
      );
      assert.equal((await status(a)).status, "terminated");
      assert.equal(
        (await call("/api/auth/me", "GET", undefined, a)).status,
        200,
      );
      assert.equal((await verify(a, pending)).status, 401);
      assert.equal((await verify(a, oldPurposePending)).status, 401);
      assert.equal((await reauth(a, "account_metadata")).status, 200);
      assert.equal((await reauth(a, "credential_change")).status, 200);
      assert.equal(
        (
          await call(
            "/api/auth/passkeys/register/options",
            "POST",
            { name: "independent-key" },
            a,
          )
        ).status,
        200,
      );
      assert.equal(
        (await call("/api/auth/recent-verification/end", "POST", {}, a)).status,
        200,
      );
      assert.equal(
        (
          await call(
            "/api/auth/passkeys/register/options",
            "POST",
            { name: "independent-key" },
            a,
          )
        ).status,
        401,
      );
      // Actual credential mutations while the feature is active must succeed
      // with aggregate D1 change counts and atomically invalidate both scopes.
      at += 601;
      assert.equal((await reauth(a, "account_metadata")).status, 200);
      assert.equal((await reauth(a, "credential_change")).status, 200);
      const pendingCredential = await start(a, "account_metadata");
      const setup = await call("/api/auth/mfa/totp/setup", "POST", {}, a);
      assert.equal(setup.status, 200);
      const enrollment = await setup.json();
      const enabled = await call(
        "/api/auth/mfa/totp/enable",
        "POST",
        {
          transactionId: enrollment.transactionId,
          code: await generate({ secret: enrollment.manualKey }),
        },
        a,
      );
      assert.equal(enabled.status, 200);
      assert.equal((await enabled.json()).reloginRequired, true);
      assert.equal((await verify(a, pendingCredential)).status, 401);
      const rows = (
        await DB.prepare(
          "SELECT status FROM auth_recent_grants WHERE user_id=1",
        ).all()
      ).results;
      assert.ok(
        rows.length > 0 && rows.every((row) => row.status === "invalidated"),
      );
      const pendingLogin = await call("/api/auth/login", "POST", {
        username: "synthetic-recent-1",
        password,
      });
      assert.equal(pendingLogin.status, 200);
      const factor = await pendingLogin.json();
      const pendingCookie = buildCookie(pendingLogin);
      assert.equal(factor.status, "requires_factor");
      at += 31;
      const completed = await call(
        "/api/auth/mfa/totp/verify",
        "POST",
        {
          transactionId: factor.transactionId,
          code: await generate({ secret: enrollment.manualKey }),
        },
        pendingCookie,
      );
      assert.equal(completed.status, 200);
      const session = completed.headers
        .getSetCookie()
        .find((x) => x.startsWith("__Host-history-session="))
        ?.split(";")[0];
      assert.ok(session);
      const reauthPending = await reauth(session, "account_metadata");
      assert.equal(reauthPending.status, 200);
      const challenge = await reauthPending.json();
      assert.equal(challenge.status, "requires_factor");
      assert.equal((await status(session)).status, "inactive");
      at += 31;
      const confirmed = await call(
        "/api/auth/mfa/totp/verify",
        "POST",
        {
          transactionId: challenge.transactionId,
          code: await generate({ secret: enrollment.manualKey }),
        },
        session + "; " + buildCookie(reauthPending),
      );
      assert.equal(confirmed.status, 200);
      assert.equal((await status(session)).assurance, "multi");
      assert.equal(
        (await rename(session, 1, "totp-confirmed-rename")).status,
        200,
      );
      // TOTP material change remains independent; current scope alone cannot turn it off.
      assert.equal(
        (await call("/api/auth/mfa/totp", "DELETE", undefined, session)).status,
        401,
      );
      const purposeProof = await reauth(session, "credential_change");
      const purposeChallenge = await purposeProof.json();
      assert.equal(purposeChallenge.status, "requires_factor");
      at += 31;
      assert.equal(
        (
          await call(
            "/api/auth/mfa/totp/verify",
            "POST",
            {
              transactionId: purposeChallenge.transactionId,
              code: await generate({ secret: enrollment.manualKey }),
            },
            session + "; " + buildCookie(purposeProof),
          )
        ).status,
        200,
      );
      assert.equal(
        (await call("/api/auth/mfa/totp", "DELETE", undefined, session)).status,
        200,
      );
      assert.equal(
        (await call("/api/auth/me", "GET", undefined, session)).status,
        401,
      );
      at += 601;
      const afterTotp = await login(1);
      assert.equal((await reauth(afterTotp, "account_metadata")).status, 200);
      assert.equal((await reauth(afterTotp, "credential_change")).status, 200);
      assert.equal(
        (
          await call(
            "/api/auth/passkeys/" + keys[0],
            "DELETE",
            undefined,
            afterTotp,
          )
        ).status,
        200,
      );
      assert.equal(
        (await call("/api/auth/me", "GET", undefined, afterTotp)).status,
        401,
      );
      const afterPasskey = await login(1);
      assert.equal(
        (await reauth(afterPasskey, "account_metadata")).status,
        200,
      );
      assert.equal(
        (await reauth(afterPasskey, "credential_change")).status,
        200,
      );
      const changed = await call(
        "/api/auth/password",
        "PUT",
        { currentPassword: password, newPassword: "synthetic-" + randomUUID() },
        afterPasskey,
      );
      assert.equal(changed.status, 200);
      assert.ok(
        (
          await DB.prepare(
            "SELECT status FROM auth_recent_grants WHERE user_id=1",
          ).all()
        ).results.every((row) => row.status === "invalidated"),
      );
    } finally {
      await close();
    }
  });

// Storage-level material-change matrix. This is complementary to route tests:
// no credential is obtained or checked here; all rows are synthetic fixtures.
test("additive guards atomically invalidate account-owned grants and old proofs only on material changes", async () => {
  const { DB, apply, close } = await fixture();
  const { captureRecentContext, issueMetadataGrant, recentContextLive } =
    await import("../worker/src/auth/recent-grants.js");
  const at = Math.floor(Date.now() / 1000);
  const run = (statement, ...values) =>
    DB.prepare(statement)
      .bind(...values)
      .run();
  const one = (statement, ...values) =>
    DB.prepare(statement)
      .bind(...values)
      .first();
  const all = async (statement, ...values) =>
    (
      await DB.prepare(statement)
        .bind(...values)
        .all()
    ).results;
  const config = (key, value) =>
    run(
      "UPDATE system_config SET config_value=? WHERE config_key=?",
      value,
      key,
    );
  const version = async (id) =>
    (await one("SELECT security_credential_version FROM users WHERE id=?", id))
      .security_credential_version;
  const sessions = ["fixture-a", "fixture-b", "fixture-other"];
  const arm = async () => {
    for (const [index, id] of sessions.entries()) {
      const owner = index === 2 ? 2 : 1;
      const ctx = await captureRecentContext({ DB }, owner, id);
      assert.ok(ctx);
      assert.equal(
        await issueMetadataGrant({ DB }, ctx, {
          method: "password",
          assurance: "single",
          at,
        }),
        true,
      );
      await run(
        "UPDATE auth_sessions SET recent_auth_at=?,recent_auth_purpose='credential_change',recent_auth_assurance='single' WHERE id=?",
        at,
        id,
      );
    }
  };
  async function material(name, statement, ...values) {
    await arm();
    const before = await version(1),
      other = await version(2);
    const ctx = await captureRecentContext({ DB }, 1, sessions[0]);
    await run(statement, ...values);
    assert.ok((await version(1)) > before, name);
    assert.equal(await version(2), other, name);
    assert.equal(await recentContextLive({ DB }, ctx), false, name);
    assert.deepEqual(
      (
        await all(
          "SELECT status FROM auth_recent_grants WHERE user_id=1 ORDER BY session_id",
        )
      ).map((x) => x.status),
      ["invalidated", "invalidated"],
      name,
    );
    assert.equal(
      (
        await one(
          "SELECT count(*) AS n FROM auth_sessions WHERE user_id=1 AND recent_auth_at IS NOT NULL",
        )
      ).n,
      0,
      name,
    );
    assert.equal(
      (await one("SELECT status FROM auth_recent_grants WHERE user_id=2"))
        .status,
      "active",
      name,
    );
  }
  try {
    await run(
      "INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','合成名册','2027-01-01')",
    );
    await run(
      "INSERT INTO users(id,username,password_hash,roster_exam_no) VALUES(1,'fixture-owner','synthetic-hash','0424251501'),(2,'fixture-other','synthetic-hash',NULL)",
    );
    for (const [index, id] of sessions.entries())
      await run(
        "INSERT INTO auth_sessions(id,user_id,token_hash,session_epoch,methods,assurance,authenticated_at,last_seen_at,expires_at,idle_expires_at,created_at) VALUES(?,?,?,0,'[\"password\"]','single',?,?,?,?,?)",
        id,
        index === 2 ? 2 : 1,
        randomUUID(),
        at,
        at,
        at + 3600,
        at + 3600,
        at,
      );
    await config("auth_voluntary_passkeys_decision", "synthetic");
    await config("auth_voluntary_passkeys_started", "1");
    await config("auth_voluntary_passkeys_enrollment", "open");
    await config("auth_voluntary_totp_decision", "synthetic");
    await config("auth_voluntary_totp_started", "1");
    await config("auth_voluntary_totp_enrollment", "open");
    // Seed the voluntary factors before the global policy, solely to exercise
    // both schema guard families in one isolated storage test.
    await run(
      "INSERT INTO auth_voluntary_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('voluntary-key',1,'voluntary-fixture','fixture-public','singleDevice','Fixture',?)",
      at,
    );
    await run(
      "INSERT INTO auth_voluntary_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step,revoked_at) VALUES(1,'fixture-encrypted','v1',?,0,?)",
      at,
      at,
    );
    await run(
      "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('global-key',1,'global-fixture','fixture-public','singleDevice','Fixture',?)",
      at,
    );
    await run(
      "INSERT INTO auth_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step) VALUES(1,'fixture-encrypted','v1',?,0)",
      at,
    );
    await apply("migration-auth-recent-grants.sql");
    await apply("migration-auth-recent-grant-guards.sql");
    assert.equal(await version(1), 0);
    await config("auth_recent_verification_enabled", "1");
    await arm();
    const baseline = await version(1);
    await run(
      "UPDATE auth_passkeys SET name='ordinary metadata',sign_count=1,last_used_at=? WHERE id='global-key'",
      at,
    );
    await run(
      "UPDATE auth_voluntary_passkeys SET name='ordinary metadata',sign_count=1,last_used_at=? WHERE id='voluntary-key'",
      at,
    );
    await run("UPDATE auth_totp SET last_verified_step=1 WHERE user_id=1");
    await run(
      "UPDATE auth_voluntary_totp SET last_verified_step=1 WHERE user_id=1",
    );
    assert.equal(await version(1), baseline);
    assert.equal(
      (
        await one(
          "SELECT status FROM auth_recent_grants WHERE session_id='fixture-a'",
        )
      ).status,
      "active",
    );
    await material(
      "password",
      "UPDATE users SET password_hash='changed synthetic' WHERE id=1",
    );
    await material("role", "UPDATE users SET role='Reviewer' WHERE id=1");
    await material(
      "access level",
      "UPDATE users SET access_level=2 WHERE id=1",
    );
    await material(
      "global passkey revocation",
      "UPDATE auth_passkeys SET revoked_at=? WHERE id='global-key'",
      at,
    );
    await material(
      "voluntary passkey revocation",
      "UPDATE auth_voluntary_passkeys SET revoked_at=? WHERE id='voluntary-key'",
      at,
    );
    await material(
      "global TOTP material",
      "UPDATE auth_totp SET encrypted_secret='replacement-fixture' WHERE user_id=1",
    );
    await material(
      "voluntary TOTP material",
      "UPDATE auth_voluntary_totp SET encrypted_secret='replacement-fixture' WHERE user_id=1",
    );
    await material(
      "global recovery code regeneration",
      "INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at) VALUES('global-recovery',1,'global-recovery-fixture',?)",
      at,
    );
    await material(
      "voluntary recovery code regeneration",
      "INSERT INTO auth_voluntary_recovery_codes(id,user_id,code_hash,created_at) VALUES('voluntary-recovery',1,'voluntary-recovery-fixture',?)",
      at,
    );
    await material(
      "recovery code used",
      "UPDATE auth_voluntary_recovery_codes SET consumed_at=? WHERE id='voluntary-recovery'",
      at,
    );
    await material(
      "email binding",
      "INSERT INTO auth_emails(user_id,normalized_email,verified_at) VALUES(1,'fixture@example.invalid',?)",
      at,
    );
    await material(
      "email change",
      "UPDATE auth_emails SET normalized_email='changed@example.invalid' WHERE user_id=1",
    );
    await material(
      "social binding",
      "INSERT INTO auth_social_accounts(id,user_id,provider,issuer,subject,display_label,linked_at) VALUES('fixture-social',1,'github','fixture-issuer','fixture-subject','fixture',?)",
      at,
    );
    await material(
      "social unlink",
      "UPDATE auth_social_accounts SET revoked_at=? WHERE id='fixture-social'",
      at,
    );
    await material(
      "trusted device enrollment",
      "INSERT INTO auth_trusted_devices(id,user_id,session_id,secret_hash,label,created_at,expires_at) VALUES('fixture-device',1,'fixture-a','fixture-device-hash','fixture',?,?)",
      at,
      at + 3600,
    );
    await material(
      "trusted device revocation",
      "UPDATE auth_trusted_devices SET revoked_at=? WHERE id='fixture-device'",
      at,
    );
    await material(
      "plugin credential created",
      "INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at) VALUES('fixture-plugin','fixture-plugin-hash',1,'[]',?,?)",
      at + 3600,
      at,
    );
    await material(
      "plugin credential revoked",
      "UPDATE plugin_credentials SET revoked_at=? WHERE id='fixture-plugin'",
      at,
    );
    await material(
      "OAuth grant created",
      "INSERT INTO mcp_oauth_grants(id,user_id,client_id,redirect_uri,resource,scope,access_hash,refresh_hash,access_expires_at,expires_at,created_at,updated_at) VALUES('fixture-oauth',1,'fixture-client','https://example.invalid/callback','https://example.invalid/resource','fixture-scope','fixture-access','fixture-refresh',?,?,?,?)",
      at + 300,
      at + 3600,
      at,
      at,
    );
    await material(
      "OAuth grant revoked",
      "UPDATE mcp_oauth_grants SET revoked_at=? WHERE id='fixture-oauth'",
      at,
    );
    await material(
      "roster authority changed",
      "UPDATE class_roster SET revoked_at='2027-01-02' WHERE exam_no='0424251501'",
    );
    await material(
      "owner unbinding",
      "UPDATE users SET roster_exam_no=NULL WHERE id=1",
    );
    // Deactivating then reactivating must not resurrect an earlier grant.
    await arm();
    await config("auth_recent_verification_enabled", "0");
    assert.equal(
      (
        await one(
          "SELECT count(*) AS n FROM auth_recent_grants WHERE status='active'",
        )
      ).n,
      0,
    );
    await config("auth_recent_verification_enabled", "1");
    assert.equal(
      (
        await one(
          "SELECT count(*) AS n FROM auth_recent_grants WHERE status='active'",
        )
      ).n,
      0,
    );
    assert.deepEqual(await all("PRAGMA foreign_key_check"), []);
  } finally {
    await close();
  }
});

// Actual D1 execution-time tests (RECENT_GRANTS_REAL_D1=1) use its genuine UTC
// clock. The synthetic proof timestamps establish a precise, fixed 900-second
// interval rather than advancing or substituting either runtime's clock.
for (const backend of ["Worker", "Pages"]) {
  test(`${backend} database execution checks the actual 899/900 boundary and queued write`, async () => {
    const { DB, apply, close } = await fixture();
    const password = "synthetic-clock-" + randomUUID(),
      key = randomUUID();
    const run = (statement, ...values) =>
      DB.prepare(statement)
        .bind(...values)
        .run();
    const one = (statement, ...values) =>
      DB.prepare(statement)
        .bind(...values)
        .first();
    const dbNow = async () =>
      Number((await one("SELECT unixepoch('now') AS second")).second);
    async function nextSecond() {
      const start = await dbNow();
      for (let i = 0; i < 100; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const at = await dbNow();
        if (at > start) return at;
      }
      throw Error("isolated database UTC clock did not advance");
    }
    let queuedUntil = 0,
      queueObservation = null;
    const wrappedDB = {
      prepare(statement) {
        const prepared = DB.prepare(statement);
        if (
          !queuedUntil ||
          !statement.includes("UPDATE auth_voluntary_passkeys SET name=") ||
          !statement.includes("g.scope='account_metadata'")
        )
          return prepared;
        return {
          bind(...values) {
            const bound = prepared.bind(...values);
            return {
              async run() {
                const admittedAt = await dbNow();
                assert.ok(
                  admittedAt < queuedUntil,
                  "the real operation must reach its final write while the grant is still live",
                );
                let executedAt = admittedAt;
                for (let i = 0; executedAt < queuedUntil && i < 300; i++) {
                  await new Promise((resolve) => setTimeout(resolve, 30));
                  executedAt = await dbNow();
                }
                assert.ok(
                  executedAt >= queuedUntil,
                  "isolated DB clock must reach the deadline",
                );
                queueObservation = {
                  admittedAt,
                  executedAt,
                  expiresAt: queuedUntil,
                };
                return bound.run();
              },
            };
          },
        };
      },
      batch: (statements) => DB.batch(statements),
    };
    const env = {
      DB: wrappedDB,
      JWT_SECRET: "synthetic-local",
      AUTH_UNIFIED_ENABLED: "false",
      AUTH_PASSKEY_ENABLED: "false",
      AUTH_TOTP_ENABLED: "false",
    };
    const call = async (path, method = "GET", body, cookie) => {
      const request = new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return backend === "Worker"
        ? worker.fetch(request, env, { waitUntil() {} })
        : pages({
            request,
            env,
            params: { path: path.slice(5).split("/") },
            waitUntil() {},
          });
    };
    try {
      await run(
        "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-db-clock',?)",
        await hashPassword(password),
      );
      for (const [value, setting] of [
        ["synthetic approved test", "auth_voluntary_passkeys_decision"],
        ["1", "auth_voluntary_passkeys_started"],
        ["open", "auth_voluntary_passkeys_enrollment"],
      ])
        await run(
          "UPDATE system_config SET config_value=? WHERE config_key=?",
          value,
          setting,
        );
      await run(
        "INSERT INTO auth_voluntary_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES(?,1,?,'synthetic-material','singleDevice','fixture',unixepoch('now'))",
        key,
        randomUUID(),
      );
      await apply("migration-auth-recent-grants.sql");
      await apply("migration-auth-recent-grant-guards.sql");
      await run(
        "UPDATE system_config SET config_value='1' WHERE config_key='auth_recent_verification_enabled'",
      );
      const logged = await call("/api/auth/login", "POST", {
        username: "synthetic-db-clock",
        password,
      });
      assert.equal(logged.status, 200);
      const cookie = logged.headers
        .getSetCookie()
        .find((x) => x.startsWith("__Host-history-session="))
        ?.split(";")[0];
      assert.ok(cookie);
      const start = await call(
        "/api/auth/reauth/start",
        "POST",
        { purpose: "account_metadata" },
        cookie,
      );
      assert.equal(start.status, 200);
      const confirmed = await call(
        "/api/auth/reauth/verify",
        "POST",
        {
          transactionId: (await start.json()).transactionId,
          method: "password",
          proof: password,
        },
        cookie,
      );
      assert.equal(confirmed.status, 200);
      const rename = (name) =>
        call("/api/auth/passkeys/" + key, "PUT", { name }, cookie);
      assert.equal((await rename("actual fresh grant")).status, 200);
      const module = await import(
        backend === "Worker"
          ? "../worker/src/auth/recent-grants.js"
          : "../functions/_lib/auth/recent-grants.js"
      );
      const owner = await one(
        "SELECT session_id AS id FROM auth_recent_grants WHERE user_id=1",
      );
      assert.ok(owner);
      const context = await module.captureRecentContext({ DB }, 1, owner.id);
      assert.ok(context);
      // The target-row condition is the production helper; hold request time
      // constant at the pre-deadline snapshot to isolate the additional DB check.
      const boundary = await nextSecond();
      const guard = module.metadataRenameGuard(context, boundary);
      await run(
        "UPDATE auth_recent_grants SET verified_at=?,expires_at=? WHERE user_id=1",
        boundary - 899,
        boundary + 1,
      );
      const before899 = await dbNow();
      assert.equal(before899, boundary);
      const valid = await run(
        `UPDATE auth_voluntary_passkeys SET name=? WHERE id=? AND user_id=1 AND revoked_at IS NULL AND ${guard.sql}`,
        "exact 899 seconds",
        key,
        ...guard.values,
      );
      assert.equal(valid.meta.changes, 1);
      await run(
        "UPDATE auth_recent_grants SET verified_at=unixepoch('now')-900,expires_at=unixepoch('now') WHERE user_id=1",
      );
      const expired = await one(
        "SELECT expires_at,verified_at FROM auth_recent_grants WHERE user_id=1",
      );
      const stale = module.metadataRenameGuard(context, expired.expires_at - 1);
      const invalid = await run(
        `UPDATE auth_voluntary_passkeys SET name=? WHERE id=? AND user_id=1 AND revoked_at IS NULL AND ${stale.sql}`,
        "must remain unchanged",
        key,
        ...stale.values,
      );
      assert.equal(invalid.meta.changes, 0);
      assert.equal(
        (await one("SELECT name FROM auth_voluntary_passkeys WHERE id=?", key))
          .name,
        "exact 899 seconds",
      );
      // Establish a real near-expiry window using D1's clock, then delay only
      // the final write after the real route has completed normal admission.
      queuedUntil = (await dbNow()) + 3;
      await run(
        "UPDATE auth_recent_grants SET verified_at=?,expires_at=? WHERE user_id=1",
        queuedUntil - 900,
        queuedUntil,
      );
      const auditBefore = (
        await one(
          "SELECT count(*) AS n FROM auth_security_events WHERE type='passkey_renamed'",
        )
      ).n;
      const queued = await rename("late queued rename");
      assert.equal(queued.status, 401);
      assert.ok(
        queueObservation &&
          queueObservation.admittedAt < queueObservation.expiresAt &&
          queueObservation.executedAt >= queueObservation.expiresAt,
      );
      assert.equal(
        (await one("SELECT name FROM auth_voluntary_passkeys WHERE id=?", key))
          .name,
        "exact 899 seconds",
      );
      assert.equal(
        (
          await one(
            "SELECT count(*) AS n FROM auth_security_events WHERE type='passkey_renamed'",
          )
        ).n,
        auditBefore,
      );
      assert.equal(
        (await call("/api/auth/me", "GET", undefined, cookie)).status,
        200,
      );
      // Only aggregate timing evidence is printed; no credentials or material.
      console.log(
        "recent-db-clock",
        JSON.stringify({
          backend,
          runtime:
            process.env.RECENT_GRANTS_REAL_D1 === "1"
              ? "local Workerd D1 binding"
              : "real local SQLite clock",
          validAge: 899,
          expiredAge: 900,
          admittedBeforeExpiry:
            queueObservation.expiresAt - queueObservation.admittedAt,
          executedAtOrAfterExpiry:
            queueObservation.executedAt - queueObservation.expiresAt,
          ordinarySessionRetained: true,
        }),
      );
    } finally {
      await close();
    }
  });
}
