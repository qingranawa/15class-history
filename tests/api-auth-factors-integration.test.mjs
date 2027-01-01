import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { generate } from "otplib";
import { digest } from "../functions/_lib/auth/factor-primitives.js";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { handleAuthFactors } from "../functions/_lib/auth/factors.js";
import { handleAuthFactors as workerAuthFactors } from "../worker/src/auth/factors.js";
import { handleAuthEmail } from "../functions/_lib/auth/email.js";
import { handleAuthSocial } from "../functions/_lib/auth/social.js";
import {
  completeVerifiedAuthentication,
  getAuthCapabilities,
} from "../functions/_lib/auth/session-policy.js";
import { getAuthCapabilities as workerCapabilities } from "../worker/src/auth/session-policy.js";
import { readInteractiveSession } from "../functions/_lib/auth/session-store.js";
import { hashPassword } from "../functions/_lib/utils.js";
import { verifyAccountPassword } from "../functions/_lib/auth/password-kdf.js";
import { passwordKdfFixture } from "./helpers/auth-password-kdf-fixture.mjs";
const base = "https://history.qingran.vip";
const now = () => Math.floor(Date.now() / 1000);
const contents = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
function db(aggregateChanges = false) {
  const DB = new IsolatedD1({ aggregateChanges });
  DB.database.exec(contents("../worker/schema.sql"));
  for (const file of [
    "core",
    "passkeys",
    "factors",
    "email",
    "social",
    "password-blocklist",
  ])
    DB.database.exec(contents("../worker/migration-auth-" + file + ".sql"));
  // Synthetic rows test readiness/count and exact-value membership only. They
  // are deliberately not a production corpus or a collection of passwords.
  DB.database
    .prepare(
      "INSERT OR IGNORE INTO auth_password_blocklists(version,source,license,source_sha256,entry_count,reviewed_at) VALUES(?,?,?,?,1000,1)",
    )
    .run("fixture-v1", "synthetic-fixture", "fixture-only", "12".repeat(32));
  const insert = DB.database.prepare(
    "INSERT OR IGNORE INTO auth_password_blocklist_digests(version,digest) VALUES(?,?)",
  );
  for (let i = 0; i < 999; i++)
    insert.run("fixture-v1", i.toString(16).padStart(64, "0"));
  insert.run(
    "fixture-v1",
    createHash("sha256")
      .update("blocked synthetic fixture phrase")
      .digest("hex"),
  );
  return DB;
}
const config = (DB) => ({
  DB,
  AUTH_UNIFIED_ENABLED: "true",
  AUTH_TOTP_ENABLED: "true",
  AUTH_FACTORS_KEY: "ab".repeat(32),
  AUTH_RECOVERY_REBIND_ENABLED: "true",
  AUTH_EMAIL_OTP_ENABLED: "true",
  AUTH_PASSWORD_KDF_APPROVED: "true",
  PASSWORD_KDF: passwordKdfFixture(),
  AUTH_PASSWORD_BLOCKLIST_APPROVED: "true",
  AUTH_PASSWORD_BLOCKLIST_VERSION: "fixture-v1",
  AUTH_PASSWORD_BLOCKLIST_SHA256: "12".repeat(32),
  AUTH_EMAIL_DELIVERY_APPROVED: "true",
  AUTH_EMAIL_ACCOUNT_ID: "ab".repeat(16),
  AUTH_EMAIL_TOKEN: "fixture-only",
  AUTH_EMAIL_FROM: "fixture@example.invalid",
  AUTH_TURNSTILE_SECRET: "fixture-not-secret",
  AUTH_TURNSTILE_HOSTNAMES: "history.qingran.vip",
});
async function user(DB, id = 1, role = "user") {
  await DB.prepare(
    "INSERT INTO users(id,username,password_hash,role) VALUES (?,?,?,?)",
  )
    .bind(
      id,
      "fixture" + id,
      await hashPassword("old fixture password phrase"),
      role,
    )
    .run();
}
function req(path, body = {}, cookie = "", method = "POST", origin = base) {
  return new Request(base + path, {
    method,
    headers: {
      Origin: origin,
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
}
const extract = (res, name) =>
  res.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .find((x) => x.startsWith(name + "="));
async function login(env, id = 1) {
  return completeVerifiedAuthentication(env, req("/api/auth/login"), {
    userId: id,
    method: "password",
    verifiedAt: now(),
    purpose: "login",
    userVerified: false,
  });
}
async function recent(env, id, session) {
  const result = await completeVerifiedAuthentication(
    env,
    req("/api/auth/reauth/verify", {}, session),
    {
      userId: id,
      method: "password",
      verifiedAt: now(),
      purpose: "reauth",
      reauthPurpose: "credential_change",
      userVerified: false,
    },
  );
  assert.equal(result.status, 200);
}
async function callFactor(env, path, body, cookie) {
  return handleAuthFactors(req(path, body, cookie), env, path);
}
test("normal TOTP enable recognizes committed recovery codes independently of change counts", async () => {
  for (const handle of [handleAuthFactors, workerAuthFactors]) {
    for (const aggregate of [false, true]) {
      const DB = db(aggregate),
        env = config(DB);
      try {
        await user(DB);
        const signed = await login(env);
        const session = extract(signed, "__Host-history-session");
        await recent(env, 1, session);
        const setupPath = "/api/auth/mfa/totp/setup";
        const enablePath = "/api/auth/mfa/totp/enable";
        const setup = await handle(req(setupPath, {}, session), env, setupPath);
        assert.equal(setup.status, 200);
        const enrollment = await setup.json();
        // D1 statements without RETURNING can have a null results field.
        if (aggregate) {
          const batch = DB.batch.bind(DB);
          DB.batch = async (statements) => {
            const results = await batch(statements);
            if (statements.length === 12) results[1].results = null;
            return results;
          };
        }
        const enabled = await handle(
          req(
            enablePath,
            {
              transactionId: enrollment.transactionId,
              code: await generate({ secret: enrollment.manualKey }),
            },
            session,
          ),
          env,
          enablePath,
        );
        assert.equal(enabled.status, 200);
        const result = await enabled.json();
        assert.equal(result.recoveryCodes.length, 10);
        const rows = await DB.prepare(
          "SELECT code_hash FROM auth_recovery_codes WHERE user_id=1 AND consumed_at IS NULL",
        ).all();
        assert.equal(rows.results.length, 10);
        const stored = new Set(rows.results.map((row) => row.code_hash));
        const actual = await Promise.all(
          result.recoveryCodes.map((code) => digest(env, "recovery:1", code)),
        );
        assert.equal(new Set(actual).size, 10);
        assert.ok(actual.every((hash) => stored.has(hash)));
        const count = await DB.prepare(
          "SELECT count(*) AS n FROM auth_security_events WHERE user_id=1 AND type='totp_enabled'",
        ).first();
        assert.equal(count.n, 1);
      } finally {
        DB.close();
      }
    }
  }
});
test("normal TOTP re-enrollment replaces only a previously revoked credential", async () => {
  for (const handle of [handleAuthFactors, workerAuthFactors]) {
    const DB = db(true),
      env = config(DB);
    try {
      await user(DB);
      await DB.prepare(
        "INSERT INTO auth_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step,revoked_at) VALUES (1,'retired-synthetic','v1',1,0,1)",
      ).run();
      await DB.prepare(
        "INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at,consumed_at) VALUES ('retired-code',1,'retired-synthetic-hash',1,1)",
      ).run();
      const signed = await login(env);
      const session = extract(signed, "__Host-history-session");
      await recent(env, 1, session);
      const setupPath = "/api/auth/mfa/totp/setup";
      const enablePath = "/api/auth/mfa/totp/enable";
      const setup = await handle(req(setupPath, {}, session), env, setupPath);
      assert.equal(setup.status, 200);
      const enrollment = await setup.json();
      const enabled = await handle(
        req(
          enablePath,
          {
            transactionId: enrollment.transactionId,
            code: await generate({ secret: enrollment.manualKey }),
          },
          session,
        ),
        env,
        enablePath,
      );
      assert.equal(enabled.status, 200);
      assert.equal((await enabled.json()).recoveryCodes.length, 10);
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_totp WHERE user_id=1 AND revoked_at IS NULL",
          ).first()
        ).n,
        1,
      );
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_recovery_codes WHERE user_id=1 AND consumed_at IS NULL",
          ).first()
        ).n,
        10,
      );
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_recovery_codes WHERE id='retired-code'",
          ).first()
        ).n,
        0,
      );
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_security_events WHERE user_id=1 AND type='totp_enabled'",
          ).first()
        ).n,
        1,
      );
    } finally {
      DB.close();
    }
  }
});

test("TOTP enrollment preserves the existing credential on a second normal submission", async () => {
  for (const handle of [handleAuthFactors, workerAuthFactors]) {
    const DB = db(true),
      env = config(DB);
    try {
      await user(DB);
      const signed = await login(env);
      const session = extract(signed, "__Host-history-session");
      await recent(env, 1, session);
      const setupPath = "/api/auth/mfa/totp/setup";
      const enablePath = "/api/auth/mfa/totp/enable";
      const setups = await Promise.all(
        [1, 2].map(() => handle(req(setupPath, {}, session), env, setupPath)),
      );
      assert.ok(setups.every((response) => response.status === 200));
      const pending = await Promise.all(
        setups.map((response) => response.json()),
      );
      const responses = await Promise.all(
        pending.map(async (enrollment) =>
          handle(
            req(
              enablePath,
              {
                transactionId: enrollment.transactionId,
                code: await generate({ secret: enrollment.manualKey }),
              },
              session,
            ),
            env,
            enablePath,
          ),
        ),
      );
      assert.equal(
        responses.filter((response) => response.status === 200).length,
        1,
      );
      const failed = responses.find((response) => response.status !== 200);
      assert.ok([401, 403, 409].includes(failed.status));
      assert.equal((await failed.json()).recoveryCodes, undefined);
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_totp WHERE user_id=1 AND revoked_at IS NULL",
          ).first()
        ).n,
        1,
      );
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_recovery_codes WHERE user_id=1 AND consumed_at IS NULL",
          ).first()
        ).n,
        10,
      );
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_security_events WHERE user_id=1 AND type='totp_enabled'",
          ).first()
        ).n,
        1,
      );
    } finally {
      DB.close();
    }
  }
});

test("TOTP enable does not publish codes or success audit on inconsistent storage results", async () => {
  for (const handle of [handleAuthFactors, workerAuthFactors]) {
    for (const anomaly of [
      "credential-mismatch",
      "code-missing",
      "code-mismatch",
      "shape",
    ]) {
      const DB = db(true),
        env = config(DB);
      try {
        await user(DB);
        const signed = await login(env);
        const session = extract(signed, "__Host-history-session");
        await recent(env, 1, session);
        const setupPath = "/api/auth/mfa/totp/setup";
        const enablePath = "/api/auth/mfa/totp/enable";
        const setup = await handle(req(setupPath, {}, session), env, setupPath);
        assert.equal(setup.status, 200);
        const enrollment = await setup.json();
        const batch = DB.batch.bind(DB);
        DB.batch = async (statements) => {
          const results = await batch(statements);
          if (statements.length !== 12) return results;
          if (anomaly === "credential-mismatch")
            results[0].results[0].user_id = -1;
          if (anomaly === "code-missing") results[2].results = [];
          if (anomaly === "code-mismatch")
            results[2].results[0].id = "synthetic-wrong-id";
          if (anomaly === "shape") return results.slice(0, 11);
          return results;
        };
        const enabled = await handle(
          req(
            enablePath,
            {
              transactionId: enrollment.transactionId,
              code: await generate({ secret: enrollment.manualKey }),
            },
            session,
          ),
          env,
          enablePath,
        );
        assert.equal(enabled.status, 500);
        assert.equal((await enabled.json()).recoveryCodes, undefined);
        assert.equal(
          (
            await DB.prepare(
              "SELECT count(*) AS n FROM auth_security_events WHERE user_id=1 AND type='totp_enabled'",
            ).first()
          ).n,
          0,
        );
      } finally {
        DB.close();
      }
    }
  }
});

test("stopping new TOTP enrollment preserves existing verification and approved recovery", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (const [handle, capabilities] of [
    [handleAuthFactors, getAuthCapabilities],
    [workerAuthFactors, workerCapabilities],
  ]) {
    const DB = db(true),
      env = config(DB);
    try {
      await user(DB);
      await user(DB, 2);
      const signed = await login(env);
      const session = extract(signed, "__Host-history-session");
      await recent(env, 1, session);
      const setupPath = "/api/auth/mfa/totp/setup";
      const enablePath = "/api/auth/mfa/totp/enable";
      const verifyPath = "/api/auth/mfa/totp/verify";
      const recoveryPath = "/api/auth/mfa/recovery/verify";
      const setup = await handle(req(setupPath, {}, session), env, setupPath);
      assert.equal(setup.status, 200);
      const enrollment = await setup.json();
      const enabled = await handle(
        req(
          enablePath,
          {
            transactionId: enrollment.transactionId,
            code: await generate({ secret: enrollment.manualKey }),
          },
          session,
        ),
        env,
        enablePath,
      );
      assert.equal(enabled.status, 200);
      const { recoveryCodes } = await enabled.json();
      assert.equal(recoveryCodes.length, 10);
      env.AUTH_TOTP_ENABLED = "false";
      const available = await capabilities(
        env,
        req("/api/auth/capabilities", {}, "", "GET"),
      );
      assert.equal(available.totp, false);
      assert.equal(available.recovery, true);

      const newcomer = await login(env, 2);
      const newcomerSession = extract(newcomer, "__Host-history-session");
      await recent(env, 2, newcomerSession);
      const closed = await handle(
        req(setupPath, {}, newcomerSession),
        env,
        setupPath,
      );
      assert.equal(closed.status, 403);
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_totp WHERE user_id=2",
          ).first()
        ).n,
        0,
      );

      const retainedKey = env.AUTH_FACTORS_KEY;
      for (const unavailableConfig of ["recovery-approval", "factor-key"]) {
        if (unavailableConfig === "recovery-approval")
          env.AUTH_RECOVERY_REBIND_ENABLED = "false";
        else env.AUTH_FACTORS_KEY = "";
        const unavailable = await capabilities(
          env,
          req("/api/auth/capabilities", {}, "", "GET"),
        );
        assert.equal(unavailable.recovery, false);
        const pending = await login(env);
        const body = await pending.json();
        assert.equal(body.status, "requires_factor");
        assert.ok(!body.methods.includes("recovery_code"));
        const blocked = await handle(
          req(
            recoveryPath,
            {
              transactionId: body.transactionId,
              code: recoveryCodes[0],
            },
            extract(pending, "__Host-history-auth-pending"),
          ),
          env,
          recoveryPath,
        );
        assert.equal(blocked.status, 403);
        assert.ok(!extract(blocked, "__Host-history-session"));
        assert.equal(
          (
            await DB.prepare(
              "SELECT count(*) AS n FROM auth_recovery_codes WHERE user_id=1 AND consumed_at IS NULL",
            ).first()
          ).n,
          10,
        );
        env.AUTH_RECOVERY_REBIND_ENABLED = "true";
        env.AUTH_FACTORS_KEY = retainedKey;
      }

      t.mock.timers.tick(31_000);
      const pending = await login(env);
      const pendingBody = await pending.json();
      assert.equal(pendingBody.status, "requires_factor");
      assert.ok(pendingBody.methods.includes("totp"));
      assert.ok(pendingBody.methods.includes("recovery_code"));
      const verified = await handle(
        req(
          verifyPath,
          {
            transactionId: pendingBody.transactionId,
            code: await generate({ secret: enrollment.manualKey }),
          },
          extract(pending, "__Host-history-auth-pending"),
        ),
        env,
        verifyPath,
      );
      assert.equal(verified.status, 200);
      const verifiedSession = extract(verified, "__Host-history-session");
      assert.ok(verifiedSession);

      const recoveryPending = await login(env);
      const pendingRecoveryBody = await recoveryPending.json();
      const cookie = extract(recoveryPending, "__Host-history-auth-pending");
      const recovery = await handle(
        req(
          recoveryPath,
          {
            transactionId: pendingRecoveryBody.transactionId,
            code: recoveryCodes[0],
          },
          cookie,
        ),
        env,
        recoveryPath,
      );
      assert.equal(recovery.status, 200);
      assert.ok(!extract(recovery, "__Host-history-session"));
      const proof = await recovery.json();
      assert.equal(proof.status, "requires_enrollment");
      const recoverySetup = await handle(
        req(setupPath, { transactionId: proof.transactionId }, cookie),
        env,
        setupPath,
      );
      assert.equal(recoverySetup.status, 200);
      const replacement = await recoverySetup.json();
      const rebound = await handle(
        req(
          enablePath,
          {
            transactionId: replacement.transactionId,
            code: await generate({ secret: replacement.manualKey }),
            recovery: true,
          },
          cookie,
        ),
        env,
        enablePath,
      );
      assert.equal(rebound.status, 200);
      const reboundBody = await rebound.json();
      assert.equal(reboundBody.reloginRequired, true);
      assert.equal(reboundBody.recoveryCodes.length, 10);
      assert.ok(!extract(rebound, "__Host-history-session"));
      const hashes = new Set(
        (
          await DB.prepare(
            "SELECT code_hash FROM auth_recovery_codes WHERE user_id=1 AND consumed_at IS NULL",
          ).all()
        ).results.map((row) => row.code_hash),
      );
      assert.equal(hashes.size, 10);
      assert.ok(
        (
          await Promise.all(
            reboundBody.recoveryCodes.map((code) =>
              digest(env, "recovery:1", code),
            ),
          )
        ).every((hash) => hashes.has(hash)),
      );
      assert.ok(
        !(
          await Promise.all(
            recoveryCodes.map((code) => digest(env, "recovery:1", code)),
          )
        ).some((hash) => hashes.has(hash)),
      );
      assert.equal(
        (await DB.prepare("SELECT session_epoch FROM users WHERE id=1").first())
          .session_epoch,
        1,
      );
      assert.equal(
        await readInteractiveSession(
          req("/api/auth/me", {}, verifiedSession, "GET"),
          env,
        ),
        null,
      );
      assert.equal(
        await readInteractiveSession(
          req("/api/auth/me", {}, session, "GET"),
          env,
        ),
        null,
      );

      env.AUTH_UNIFIED_ENABLED = "false";
      env.AUTH_TOTP_ENABLED = "true";
      const unavailable = await capabilities(
        env,
        req("/api/auth/capabilities", {}, "", "GET"),
      );
      assert.equal(unavailable.totp, false);
      assert.equal(unavailable.recovery, false);
      const stoppedPending = await login(env);
      const stoppedBody = await stoppedPending.json();
      assert.equal(stoppedBody.status, "requires_factor");
      assert.ok(!stoppedBody.methods.includes("recovery_code"));
      t.mock.timers.tick(31_000);
      const stopped = await handle(
        req(
          verifyPath,
          {
            transactionId: stoppedBody.transactionId,
            code: await generate({ secret: replacement.manualKey }),
          },
          extract(stoppedPending, "__Host-history-auth-pending"),
        ),
        env,
        verifyPath,
      );
      assert.equal(stopped.status, 403);
      assert.ok(!extract(stopped, "__Host-history-session"));
      assert.equal(
        (
          await DB.prepare(
            "SELECT count(*) AS n FROM auth_totp WHERE user_id=1 AND revoked_at IS NULL",
          ).first()
        ).n,
        1,
      );
    } finally {
      DB.close();
    }
  }
});

test("isolated password pending + TOTP enrollment + one-time recovery rebind; no session issued by recovery", async () => {
  const DB = db(),
    env = config(DB);
  try {
    await user(DB);
    const signed = await login(env);
    assert.equal(signed.status, 200);
    const session = extract(signed, "__Host-history-session");
    assert.ok(session);
    await recent(env, 1, session);
    const setup = await callFactor(
      env,
      "/api/auth/mfa/totp/setup",
      {},
      session,
    );
    assert.equal(setup.status, 200);
    const enrollment = await setup.json(),
      code = await generate({ secret: enrollment.manualKey });
    const enabled = await callFactor(
      env,
      "/api/auth/mfa/totp/enable",
      { transactionId: enrollment.transactionId, code },
      session,
    );
    assert.equal(enabled.status, 200);
    const enabledBody = await enabled.json();
    assert.equal(enabledBody.recoveryCodes.length, 10);
    const row = await DB.prepare(
      "SELECT encrypted_secret FROM auth_totp WHERE user_id=1",
    ).first();
    assert.ok(!row.encrypted_secret.includes(enrollment.manualKey));
    const pendingResponse = await login(env),
      pending = await pendingResponse.json();
    assert.equal(pending.status, "requires_factor");
    assert.ok(!extract(pendingResponse, "__Host-history-session"));
    const pendingCookie = extract(
      pendingResponse,
      "__Host-history-auth-pending",
    );
    const recovery = await callFactor(
      env,
      "/api/auth/mfa/recovery/verify",
      {
        transactionId: pending.transactionId,
        code: enabledBody.recoveryCodes[0],
      },
      pendingCookie,
    );
    assert.equal(recovery.status, 200);
    const proof = await recovery.json();
    assert.equal(proof.status, "requires_enrollment");
    assert.ok(!extract(recovery, "__Host-history-session"));
    const repeat = await callFactor(
      env,
      "/api/auth/mfa/recovery/verify",
      {
        transactionId: pending.transactionId,
        code: enabledBody.recoveryCodes[0],
      },
      pendingCookie,
    );
    assert.equal(repeat.status, 401);
    const denied = await callFactor(
      env,
      "/api/auth/mfa/totp/setup",
      { transactionId: proof.transactionId },
      "",
    );
    assert.equal(denied.status, 401);
    const recoverySetup = await callFactor(
      env,
      "/api/auth/mfa/totp/setup",
      { transactionId: proof.transactionId },
      pendingCookie,
    );
    assert.equal(recoverySetup.status, 200);
    const replacement = await recoverySetup.json();
    const replacementCode = await generate({ secret: replacement.manualKey });
    const result = await callFactor(
      env,
      "/api/auth/mfa/totp/enable",
      {
        transactionId: replacement.transactionId,
        code: replacementCode,
        recovery: true,
      },
      pendingCookie,
    );
    assert.equal(result.status, 200);
    assert.equal((await result.json()).reloginRequired, true);
    assert.equal(
      (await DB.prepare("SELECT session_epoch FROM users WHERE id=1").first())
        .session_epoch,
      1,
    );
    assert.equal(
      await readInteractiveSession(
        req("/api/auth/me", {}, session, "GET"),
        env,
      ),
      null,
    );
    const oldCode = await callFactor(
      env,
      "/api/auth/mfa/recovery/verify",
      {
        transactionId: pending.transactionId,
        code: enabledBody.recoveryCodes[0],
      },
      pendingCookie,
    );
    assert.equal(oldCode.status, 401);
  } finally {
    DB.close();
  }
});
test("anonymous verified email resets only ordinary unprotected account; no session or provider call for unknown address", async () => {
  const DB = db(),
    env = config(DB),
    originalFetch = globalThis.fetch;
  let lastCode = null,
    sent = 0;
  globalThis.fetch = async (url, opts) => {
    const parsed = new URL(url);
    if (parsed.hostname === "challenges.cloudflare.com")
      return Response.json({
        success: true,
        action: "auth_email_send",
        hostname: "history.qingran.vip",
      });
    if (parsed.hostname === "api.cloudflare.com") {
      const payload = JSON.parse(opts.body);
      assert.match(payload.to, /example\.invalid$/);
      lastCode = payload.text.match(/\d{6}/)[0];
      sent++;
      return Response.json({ success: true, result: { queued: [payload.to] } });
    }
    throw new Error("Unexpected external test request");
  };
  try {
    await user(DB);
    await user(DB, 2, "Reviewer");
    DB.database.exec(
      "INSERT INTO auth_emails VALUES(1,'ordinary@example.invalid',1),(2,'staff@example.invalid',1);",
    );
    const send = async (email) => {
      const waits = [];
      const ctx = {
        waitUntil(p) {
          waits.push(p);
        },
      };
      const res = await handleAuthEmail(
        req("/api/auth/email/send", {
          purpose: "reset_password",
          email,
          turnstileToken: "fixture",
        }),
        env,
        "/api/auth/email/send",
        ctx,
      );
      await Promise.all(waits);
      assert.equal(res.status, 200);
      return res.json();
    };
    const verify = async (tx, code) =>
      handleAuthEmail(
        req("/api/auth/email/verify", {
          transactionId: tx.transactionId,
          code,
        }),
        env,
        "/api/auth/email/verify",
      );
    const reset = async (tx) =>
      handleAuthEmail(
        req("/api/auth/email/password-reset", {
          transactionId: tx.transactionId,
          newPassword: "a new synthetic phrase 2026",
        }),
        env,
        "/api/auth/email/password-reset",
      );
    const unknown = await send("nobody@example.invalid");
    assert.equal(unknown.ok, true);
    assert.equal(sent, 0);
    const tx = await send("ordinary@example.invalid");
    assert.equal(sent, 1);
    assert.equal((await verify(tx, lastCode)).status, 200);
    const done = await reset(tx);
    assert.equal(done.status, 200);
    assert.ok(!extract(done, "__Host-history-session"));
    const account = await DB.prepare(
      "SELECT password_hash,session_epoch FROM users WHERE id=1",
    ).first();
    assert.equal(account.session_epoch, 1);
    assert.match(account.password_hash, /^scrypt-v1:/);
    assert.equal(
      await verifyAccountPassword(
        env,
        "a new synthetic phrase 2026",
        account.password_hash,
      ),
      true,
    );
    assert.equal((await reset(tx)).status, 401);
    const protectedTx = await send("staff@example.invalid");
    assert.equal((await verify(protectedTx, lastCode)).status, 200);
    assert.equal((await reset(protectedTx)).status, 403);
    assert.equal(
      (await DB.prepare("SELECT session_epoch FROM users WHERE id=2").first())
        .session_epoch,
      0,
    );
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});
test("social integration rejects unconfigured provider and wrong Apple callback origin; configured GitHub starts browser-bound transaction", async () => {
  const DB = db(),
    env = config(DB);
  try {
    const p = "/api/auth/social/github/start";
    assert.equal(
      (await handleAuthSocial(req(p, {}, "", "GET"), env, p)).status,
      403,
    );
    Object.assign(env, {
      AUTH_SOCIAL_GITHUB_ENABLED: "true",
      AUTH_SOCIAL_GITHUB_CLIENT_ID: "fixture-client",
      AUTH_SOCIAL_GITHUB_CLIENT_SECRET: "fixture-secret",
    });
    const start = await handleAuthSocial(req(p, {}, "", "GET"), env, p);
    assert.equal(start.status, 303);
    assert.equal(new URL(start.headers.get("Location")).hostname, "github.com");
    assert.ok(extract(start, "__Host-history-social-flow"));
    Object.assign(env, {
      AUTH_SOCIAL_APPLE_ENABLED: "true",
      AUTH_SOCIAL_APPLE_CLIENT_ID: "fixture-client",
      AUTH_SOCIAL_APPLE_CLIENT_SECRET: "fixture-secret",
    });
    const callback = "/api/auth/social/apple/callback";
    const wrong = await handleAuthSocial(
      req(callback, {}, "", "POST", "https://not-apple.invalid"),
      env,
      callback,
    );
    assert.equal(wrong.status, 401);
  } finally {
    DB.close();
  }
});

test("Apple form_post validates signed simulated ID token and issues session only after same-origin confirmation", async () => {
  const DB = db(),
    env = config(DB),
    originalFetch = globalThis.fetch;
  const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
  const keys = await generateKeyPair("RS256", { extractable: true });
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "test-key",
    alg: "RS256",
    use: "sig",
  };
  let nonce,
    exchanged = 0;
  Object.assign(env, {
    AUTH_SOCIAL_APPLE_ENABLED: "true",
    AUTH_SOCIAL_APPLE_CLIENT_ID: "fixture-apple-client",
    AUTH_SOCIAL_APPLE_CLIENT_SECRET: "fixture-only",
  });
  globalThis.fetch = async (url, opts) => {
    const parsed = new URL(url instanceof Request ? url.url : url);
    assert.equal(parsed.hostname, "appleid.apple.com");
    if (parsed.pathname === "/.well-known/openid-configuration")
      return Response.json({
        issuer: "https://appleid.apple.com",
        authorization_endpoint: "https://appleid.apple.com/auth/authorize",
        token_endpoint: "https://appleid.apple.com/auth/token",
        jwks_uri: "https://appleid.apple.com/auth/keys",
        response_types_supported: ["code"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    if (parsed.pathname === "/auth/keys") return Response.json({ keys: [jwk] });
    if (parsed.pathname === "/auth/token") {
      exchanged++;
      const body = new URLSearchParams(opts.body);
      assert.equal(
        body.get("redirect_uri"),
        base + "/api/auth/social/apple/callback",
      );
      const token = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer("https://appleid.apple.com")
        .setSubject("fixture-subject")
        .setAudience("fixture-apple-client")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(keys.privateKey);
      return Response.json({
        token_type: "Bearer",
        access_token: "synthetic-access-token",
        id_token: token,
        expires_in: 300,
      });
    }
    throw new Error("Unexpected simulated Apple route");
  };
  try {
    await user(DB);
    DB.database.exec(
      "INSERT INTO auth_social_accounts(id,user_id,provider,issuer,subject,display_label,linked_at) VALUES('fixture',1,'apple','https://appleid.apple.com','fixture-subject','Apple',1);",
    );
    const startPath = "/api/auth/social/apple/start";
    const start = await handleAuthSocial(
      req(startPath, {}, "", "GET"),
      env,
      startPath,
    );
    assert.equal(start.status, 303);
    const authURL = new URL(start.headers.get("Location"));
    nonce = authURL.searchParams.get("nonce");
    assert.ok(nonce);
    assert.equal(authURL.searchParams.get("response_mode"), "form_post");
    const cookie = extract(start, "__Host-history-social-flow");
    const callback = "/api/auth/social/apple/callback";
    const form = new URLSearchParams({
      state: authURL.searchParams.get("state"),
      code: "fixture-code",
    });
    const response = await handleAuthSocial(
      new Request(base + callback, {
        method: "POST",
        headers: {
          Origin: "https://appleid.apple.com",
          Cookie: cookie,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      }),
      env,
      callback,
    );
    assert.equal(exchanged, 1);
    assert.equal(response.status, 303);
    assert.ok(!extract(response, "__Host-history-session"));
    const proof = extract(response, "__Host-history-social-finish");
    const finish = "/api/auth/social/finish";
    const blocked = await handleAuthSocial(
      req(finish, {}, cookie + "; " + proof, "POST", "https://other.invalid"),
      env,
      finish,
    );
    assert.equal(blocked.status, 401);
    const page = await handleAuthSocial(
      req(finish, {}, cookie + "; " + proof, "GET"),
      env,
      finish,
    );
    assert.equal(page.status, 200);
    assert.ok(!extract(page, "__Host-history-session"));
    const final = await handleAuthSocial(
      req(finish, {}, cookie + "; " + proof),
      env,
      finish,
    );
    assert.equal(final.status, 303);
    assert.equal(
      final.headers.get("Location"),
      base + "/account?auth_return=social",
    );
    assert.ok(extract(final, "__Host-history-session"));
    const replay = await handleAuthSocial(
      req(finish, {}, cookie + "; " + proof),
      env,
      finish,
    );
    assert.equal(replay.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});

for (const provider of ["google", "microsoft", "github"]) {
  test(
    provider +
      " simulated provider callback binds only stable verified identity and finishes with same-origin POST",
    async () => {
      const DB = db(),
        env = config(DB),
        originalFetch = globalThis.fetch;
      const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
      const keys = await generateKeyPair("RS256", { extractable: true });
      const jwk = {
        ...(await exportJWK(keys.publicKey)),
        kid: "fixture",
        alg: "RS256",
        use: "sig",
      };
      const tenant = "11111111-2222-3333-4444-555555555555";
      const issuer =
        provider === "google"
          ? "https://accounts.google.com"
          : provider === "microsoft"
            ? "https://login.microsoftonline.com/" + tenant + "/v2.0"
            : "https://github.com";
      const identity = provider === "github" ? "123456" : "fixture-" + provider;
      const authEndpoint =
        provider === "github"
          ? issuer + "/login/oauth/authorize"
          : issuer + "/authorize";
      const tokenEndpoint =
        provider === "github"
          ? issuer + "/login/oauth/access_token"
          : issuer + "/token";
      const upper = provider.toUpperCase();
      env["AUTH_SOCIAL_" + upper + "_ENABLED"] = "true";
      env["AUTH_SOCIAL_" + upper + "_CLIENT_ID"] = "fixture-client";
      env["AUTH_SOCIAL_" + upper + "_CLIENT_SECRET"] = "fixture-secret";
      env.AUTH_SOCIAL_MICROSOFT_TENANT_ID = tenant;
      let nonce,
        exchange = 0;
      globalThis.fetch = async (url, opts) => {
        const parsed = new URL(url instanceof Request ? url.url : url);
        if (parsed.pathname.endsWith("/.well-known/openid-configuration"))
          return Response.json({
            issuer,
            authorization_endpoint: authEndpoint,
            token_endpoint: tokenEndpoint,
            jwks_uri: issuer + "/keys",
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["client_secret_post"],
          });
        if (parsed.href === issuer + "/keys")
          return Response.json({ keys: [jwk] });
        if (parsed.href === tokenEndpoint) {
          exchange++;
          const data = new URLSearchParams(opts.body);
          assert.equal(
            data.get("redirect_uri"),
            base + "/api/auth/social/" + provider + "/callback",
          );
          assert.ok(data.get("code_verifier"));
          if (provider === "github")
            return Response.json({
              token_type: "Bearer",
              access_token: "fixture-token",
            });
          const token = await new SignJWT({ nonce })
            .setProtectedHeader({ alg: "RS256", kid: "fixture" })
            .setIssuer(issuer)
            .setSubject(identity)
            .setAudience("fixture-client")
            .setIssuedAt()
            .setExpirationTime("5m")
            .sign(keys.privateKey);
          return Response.json({
            token_type: "Bearer",
            access_token: "fixture-token",
            id_token: token,
          });
        }
        if (parsed.href === "https://api.github.com/user") {
          assert.equal(provider, "github");
          assert.equal(
            new Headers(opts.headers).get("Authorization"),
            "Bearer fixture-token",
          );
          return Response.json({ id: 123456, login: "synthetic-fixture" });
        }
        throw new Error("Unexpected simulated identity route");
      };
      try {
        await user(DB);
        const signed = await login(env),
          session = extract(signed, "__Host-history-session");
        await recent(env, 1, session);
        const startPath = "/api/auth/social/" + provider + "/start";
        const start = await handleAuthSocial(
          req(startPath + "?intent=link", {}, session, "GET"),
          env,
          startPath,
        );
        assert.equal(start.status, 303);
        const authURL = new URL(start.headers.get("Location"));
        nonce = authURL.searchParams.get("nonce");
        const cookie = extract(start, "__Host-history-social-flow");
        const callbackPath = "/api/auth/social/" + provider + "/callback";
        const params = new URLSearchParams({
          state: authURL.searchParams.get("state"),
          code: "fixture-code",
        });
        const callback = await handleAuthSocial(
          req(callbackPath + "?" + params, {}, session + "; " + cookie, "GET"),
          env,
          callbackPath,
        );
        assert.equal(exchange, 1);
        assert.equal(callback.status, 303);
        const proof = extract(callback, "__Host-history-social-finish");
        const finish = "/api/auth/social/finish";
        const refused = await handleAuthSocial(
          req(finish, {}, cookie + "; " + proof),
          env,
          finish,
        );
        assert.equal(refused.status, 401);
        const accepted = await handleAuthSocial(
          req(finish, {}, session + "; " + cookie + "; " + proof),
          env,
          finish,
        );
        assert.equal(accepted.status, 303);
        const linked = await DB.prepare(
          "SELECT user_id,issuer,subject FROM auth_social_accounts WHERE provider=?",
        )
          .bind(provider)
          .first();
        assert.deepEqual(
          { ...linked },
          { user_id: 1, issuer, subject: identity },
        );
        const again = await handleAuthSocial(
          req(finish, {}, session + "; " + cookie + "; " + proof),
          env,
          finish,
        );
        assert.equal(again.status, 401);
      } finally {
        globalThis.fetch = originalFetch;
        DB.close();
      }
    },
  );
}

test("verified old & new mailbox proofs are independent, change is one-time, wrong captcha blocks sending", async () => {
  const DB = db(),
    env = config(DB),
    originalFetch = globalThis.fetch;
  let lastCode,
    emailCount = 0,
    goodCaptcha = false;
  globalThis.fetch = async (url, opts) => {
    const target = new URL(url);
    if (target.hostname === "challenges.cloudflare.com")
      return Response.json({
        success: true,
        action: goodCaptcha ? "auth_email_send" : "incorrect_action",
        hostname: "history.qingran.vip",
      });
    if (target.hostname === "api.cloudflare.com") {
      const payload = JSON.parse(opts.body);
      lastCode = payload.text.match(/\d{6}/)[0];
      emailCount++;
      return Response.json({ success: true, result: { queued: [payload.to] } });
    }
    throw new Error("Unexpected external call");
  };
  try {
    await user(DB);
    const loginResult = await login(env),
      session = extract(loginResult, "__Host-history-session");
    await recent(env, 1, session);
    const sendPath = "/api/auth/email/send",
      verifyPath = "/api/auth/email/verify",
      changePath = "/api/auth/email/change";
    async function send(body) {
      const wait = [];
      const res = await handleAuthEmail(
        req(sendPath, { ...body, turnstileToken: "fixture" }, session),
        env,
        sendPath,
        {
          waitUntil(p) {
            wait.push(p);
          },
        },
      );
      await Promise.all(wait);
      return res;
    }
    async function verify(tx, code) {
      return handleAuthEmail(
        req(verifyPath, { transactionId: tx.transactionId, code }, session),
        env,
        verifyPath,
      );
    }
    async function change(tx) {
      return handleAuthEmail(
        req(changePath, { transactionId: tx.transactionId }, session),
        env,
        changePath,
      );
    }
    assert.equal(
      (await send({ purpose: "verify", email: "old@example.invalid" })).status,
      403,
    );
    assert.equal(emailCount, 0);
    goodCaptcha = true;
    const first = await (
      await send({ purpose: "verify", email: "old@example.invalid" })
    ).json();
    assert.equal((await verify(first, lastCode)).status, 200);
    assert.equal((await change(first)).status, 200);
    assert.equal((await change(first)).status, 401);
    const rejected = await send({
      purpose: "change_new",
      email: "new@example.invalid",
    });
    assert.equal(rejected.status, 401);
    const old = await (await send({ purpose: "change_old" })).json();
    assert.equal((await verify(old, lastCode)).status, 200);
    assert.equal((await change(old)).status, 401);
    const next = await (
      await send({
        purpose: "change_new",
        email: "new@example.invalid",
        transactionId: old.transactionId,
      })
    ).json();
    assert.equal((await verify(next, lastCode)).status, 200);
    assert.equal((await change(next)).status, 200);
    assert.equal(
      (
        await DB.prepare(
          "SELECT normalized_email FROM auth_emails WHERE user_id=1",
        ).first()
      ).normalized_email,
      "new@example.invalid",
    );
    assert.equal((await change(next)).status, 401);
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});

test("email password reset requires explicit KDF approval at start, verification and final mutation", async () => {
  const DB = db(),
    env = config(DB),
    originalFetch = globalThis.fetch;
  let code = "",
    sent = 0;
  globalThis.fetch = async (url, opts) => {
    if (new URL(url).hostname === "challenges.cloudflare.com")
      return Response.json({
        success: true,
        action: "auth_email_send",
        hostname: "history.qingran.vip",
      });
    if (new URL(url).hostname === "api.cloudflare.com") {
      const payload = JSON.parse(opts.body);
      code = payload.text.match(/\d{6}/)[0];
      sent++;
      return Response.json({ success: true, result: { queued: [payload.to] } });
    }
    throw new Error("Unexpected external call");
  };
  try {
    await user(DB);
    DB.database.exec(
      "INSERT INTO auth_emails VALUES(1,'fixture@example.invalid',1);",
    );
    const sendPath = "/api/auth/email/send",
      verifyPath = "/api/auth/email/verify",
      resetPath = "/api/auth/email/password-reset";
    async function begin(purpose) {
      const jobs = [];
      const response = await handleAuthEmail(
        req(sendPath, {
          purpose,
          email: "fixture@example.invalid",
          turnstileToken: "fixture",
        }),
        env,
        sendPath,
        {
          waitUntil(p) {
            jobs.push(p);
          },
        },
      );
      await Promise.all(jobs);
      return response;
    }
    function verify(tx) {
      return handleAuthEmail(
        req(verifyPath, { transactionId: tx.transactionId, code }),
        env,
        verifyPath,
      );
    }
    function reset(tx, newPassword = "new synthetic passphrase 1234") {
      return handleAuthEmail(
        req(resetPath, {
          transactionId: tx.transactionId,
          newPassword,
        }),
        env,
        resetPath,
      );
    }
    delete env.AUTH_PASSWORD_KDF_APPROVED;
    const blocked = await begin("reset_password");
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).code, "PASSWORD_KDF_NOT_APPROVED");
    assert.equal(sent, 0);
    assert.equal((await begin("sign_in")).status, 200);
    assert.equal(sent, 1);
    env.AUTH_PASSWORD_KDF_APPROVED = "true";
    delete env.AUTH_PASSWORD_BLOCKLIST_APPROVED;
    const withoutList = await begin("reset_password");
    assert.equal(withoutList.status, 503);
    assert.equal(
      (await withoutList.json()).code,
      "PASSWORD_BLOCKLIST_NOT_READY",
    );
    assert.equal(sent, 1);
    env.AUTH_PASSWORD_BLOCKLIST_APPROVED = "true";
    const proof = await (await begin("reset_password")).json();
    assert.equal(sent, 2);
    env.AUTH_PASSWORD_BLOCKLIST_SHA256 = "34".repeat(32);
    assert.equal((await verify(proof)).status, 503);
    env.AUTH_PASSWORD_BLOCKLIST_SHA256 = "12".repeat(32);
    env.AUTH_PASSWORD_KDF_APPROVED = "false";
    assert.equal((await verify(proof)).status, 403);
    env.AUTH_PASSWORD_KDF_APPROVED = "true";
    assert.equal((await verify(proof)).status, 200);
    delete env.AUTH_PASSWORD_KDF_APPROVED;
    const denied = await reset(proof);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, "PASSWORD_KDF_NOT_APPROVED");
    assert.equal(
      (await DB.prepare("SELECT session_epoch FROM users WHERE id=1").first())
        .session_epoch,
      0,
    );
    env.AUTH_PASSWORD_KDF_APPROVED = "true";
    delete env.AUTH_PASSWORD_BLOCKLIST_APPROVED;
    assert.equal((await reset(proof)).status, 503);
    env.AUTH_PASSWORD_BLOCKLIST_APPROVED = "true";
    const rejectedValue = await reset(
      proof,
      "blocked synthetic fixture phrase",
    );
    assert.equal(rejectedValue.status, 400);
    assert.equal(
      (await DB.prepare("SELECT session_epoch FROM users WHERE id=1").first())
        .session_epoch,
      0,
    );
    assert.equal((await reset(proof)).status, 200);
    const account = await DB.prepare(
      "SELECT password_hash,session_epoch FROM users WHERE id=1",
    ).first();
    assert.match(account.password_hash, /^scrypt-v1:/);
    assert.equal(account.session_epoch, 1);
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});

for (const [target, routes, utils] of [
  ["Worker", "../worker/src/routes/auth.js", "../worker/src/utils.js"],
  ["Pages", "../functions/_lib/routes/auth.js", "../functions/_lib/utils.js"],
])
  test(`${target} ordinary registration, login and password change remain available with both factors enabled and approved synthetic password policy`, async () => {
    const DB = db();
    try {
      await user(DB, 1, "Chairperson");
      const env = {
        ...config(DB),
        AUTH_PASSKEY_ENABLED: "true",
        AUTH_EMAIL_OTP_ENABLED: "false",
        AUTH_EMAIL_DELIVERY_APPROVED: "false",
        JWT_SECRET: "synthetic-test-only-signing-key",
      };
      const { handleRegister, handleLogin, handleChangePassword } =
        await import(routes);
      const { handleSessionRoutes } = await import(
        routes.replace("routes/auth.js", "auth/session-routes.js")
      );
      const { passwordHashNeedsUpgrade } = await import(utils);
      const capabilities = await getAuthCapabilities(
        env,
        req("/api/auth/register"),
      );
      assert.equal(capabilities.passkey, true);
      assert.equal(capabilities.totp, true);
      assert.equal(capabilities.passwordWriteEnabled, true);
      const input = {
        username: "ordinary-factor-fixture",
        password: "ordinary synthetic registration phrase",
      };
      const registered = await handleRegister(
        req("/api/auth/register", input),
        env,
      );
      assert.equal(registered.status, 201);
      const created = await registered.json();
      assert.equal(created.role, "user");
      const stored = DB.database
        .prepare("SELECT password_hash,role FROM users WHERE id=?")
        .get(created.id);
      assert.equal(stored.role, "user");
      assert.equal(passwordHashNeedsUpgrade(stored.password_hash), false);
      const loggedIn = await handleLogin(req("/api/auth/login", input), env);
      assert.equal(loggedIn.status, 200);
      assert.equal((await loggedIn.json()).status, "authenticated");
      const session = extract(loggedIn, "__Host-history-session");
      assert.ok(session);
      const reauthPath = "/api/auth/reauth/start";
      const started = await handleSessionRoutes(
        req(reauthPath, { purpose: "credential_change" }, session),
        env,
        reauthPath,
      );
      assert.equal(started.status, 200);
      const verifyPath = "/api/auth/reauth/verify";
      const verified = await handleSessionRoutes(
        req(
          verifyPath,
          {
            transactionId: (await started.json()).transactionId,
            method: "password",
            proof: input.password,
          },
          session,
        ),
        env,
        verifyPath,
      );
      assert.equal(verified.status, 200);
      const newPassword = "ordinary synthetic updated password phrase";
      env.AUTH_PASSWORD_KDF_APPROVED = "false";
      const paused = await handleChangePassword(
        req(
          "/api/auth/password",
          { currentPassword: input.password, newPassword },
          session,
          "PUT",
        ),
        env,
      );
      assert.equal(paused.status, 503);
      assert.equal(
        DB.database
          .prepare("SELECT password_hash FROM users WHERE id=?")
          .get(created.id).password_hash,
        stored.password_hash,
      );
      env.AUTH_PASSWORD_KDF_APPROVED = "true";
      const changed = await handleChangePassword(
        req(
          "/api/auth/password",
          { currentPassword: input.password, newPassword },
          session,
          "PUT",
        ),
        env,
      );
      assert.equal(changed.status, 200);
      const loggedInAgain = await handleLogin(
        req("/api/auth/login", {
          username: input.username,
          password: newPassword,
        }),
        env,
      );
      assert.equal(loggedInAgain.status, 200);
      assert.equal((await loggedInAgain.json()).status, "authenticated");
      assert.equal(
        DB.database.prepare("SELECT role FROM users WHERE id=?").get(created.id)
          .role,
        "user",
      );
    } finally {
      DB.close();
    }
  });

for (const [target, root, factor] of [
  ["Worker", "../worker/src/", workerAuthFactors],
  ["Pages", "../functions/_lib/", handleAuthFactors],
])
  test(`${target} existing ordinary TOTP account completes normal password change and factor sign-in again`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const DB = db();
    try {
      await user(DB, 1, "user");
      const env = {
        ...config(DB),
        AUTH_PASSKEY_ENABLED: "true",
        AUTH_EMAIL_OTP_ENABLED: "false",
        AUTH_EMAIL_DELIVERY_APPROVED: "false",
        JWT_SECRET: "synthetic-test-only-signing-key",
      };
      const { handleLogin, handleChangePassword } = await import(
        root + "routes/auth.js"
      );
      const { handleSessionRoutes } = await import(
        root + "auth/session-routes.js"
      );
      const password = "old fixture password phrase";
      const newPassword = "ordinary synthetic replacement phrase";
      const loginWithPassword = (value) =>
        handleLogin(
          req("/api/auth/login", { username: "fixture1", password: value }),
          env,
        );
      const reauthenticate = async (cookie, value, secret) => {
        const startPath = "/api/auth/reauth/start";
        const start = await handleSessionRoutes(
          req(startPath, { purpose: "credential_change" }, cookie),
          env,
          startPath,
        );
        assert.equal(start.status, 200);
        const verifyPath = "/api/auth/reauth/verify";
        const result = await handleSessionRoutes(
          req(
            verifyPath,
            {
              transactionId: (await start.json()).transactionId,
              method: "password",
              proof: value,
            },
            cookie,
          ),
          env,
          verifyPath,
        );
        assert.equal(result.status, 200);
        const outcome = await result.json();
        if (secret) {
          assert.equal(outcome.status, "requires_factor");
          assert.ok(outcome.methods.includes("totp"));
          const pendingCookie = extract(result, "__Host-history-auth-pending");
          assert.ok(pendingCookie);
          t.mock.timers.tick(31_000);
          const factorPath = "/api/auth/mfa/totp/verify";
          const stepUp = await factor(
            req(
              factorPath,
              {
                transactionId: outcome.transactionId,
                code: await generate({ secret }),
              },
              [cookie, pendingCookie].join("; "),
            ),
            env,
            factorPath,
          );
          assert.equal(stepUp.status, 200);
        }
      };
      const initial = await loginWithPassword(password);
      assert.equal(initial.status, 200);
      const initialSession = extract(initial, "__Host-history-session");
      assert.ok(initialSession);
      await reauthenticate(initialSession, password);
      const setupPath = "/api/auth/mfa/totp/setup";
      const setup = await factor(
        req(setupPath, {}, initialSession),
        env,
        setupPath,
      );
      assert.equal(setup.status, 200);
      const enrollment = await setup.json();
      const enablePath = "/api/auth/mfa/totp/enable";
      const enabled = await factor(
        req(
          enablePath,
          {
            transactionId: enrollment.transactionId,
            code: await generate({ secret: enrollment.manualKey }),
          },
          initialSession,
        ),
        env,
        enablePath,
      );
      assert.equal(enabled.status, 200);
      const normalFactorLogin = async (value) => {
        t.mock.timers.tick(31_000);
        const pending = await loginWithPassword(value);
        assert.equal(pending.status, 200);
        const body = await pending.json();
        assert.equal(body.status, "requires_factor");
        const pendingCookie = extract(pending, "__Host-history-auth-pending");
        assert.ok(pendingCookie);
        const verifyPath = "/api/auth/mfa/totp/verify";
        const verified = await factor(
          req(
            verifyPath,
            {
              transactionId: body.transactionId,
              code: await generate({ secret: enrollment.manualKey }),
            },
            pendingCookie,
          ),
          env,
          verifyPath,
        );
        assert.equal(verified.status, 200);
        assert.equal((await verified.json()).status, "authenticated");
        const session = extract(verified, "__Host-history-session");
        assert.ok(session);
        return session;
      };
      const current = await normalFactorLogin(password);
      await reauthenticate(current, password, enrollment.manualKey);
      const changed = await handleChangePassword(
        req(
          "/api/auth/password",
          { currentPassword: password, newPassword },
          current,
          "PUT",
        ),
        env,
      );
      assert.equal(
        changed.status,
        200,
        JSON.stringify(await changed.clone().json()),
      );
      const final = await normalFactorLogin(newPassword);
      assert.ok(final);
      const state = DB.database
        .prepare("SELECT role FROM users WHERE id=1")
        .get();
      assert.equal(state.role, "user");
      assert.equal(
        DB.database
          .prepare("SELECT count(*) AS n FROM auth_totp WHERE user_id=1")
          .get().n,
        1,
      );
    } finally {
      DB.close();
    }
  });

for (const [target, root] of [
  ["Worker", "../worker/src/"],
  ["Pages", "../functions/_lib/"],
])
  test(`${target} ordinary roster account creation and existing identity binding remain available with both factors enabled`, async () => {
    const DB = db();
    try {
      await user(DB, 1, "user");
      const env = {
        ...config(DB),
        AUTH_PASSKEY_ENABLED: "true",
        AUTH_EMAIL_OTP_ENABLED: "false",
        AUTH_EMAIL_DELIVERY_APPROVED: "false",
        JWT_SECRET: "synthetic-test-only-signing-key",
      };
      const { handleActivate, handleActivateRosterIdentity, handleLogin } =
        await import(root + "routes/auth.js");
      const { passwordHashNeedsUpgrade } = await import(root + "utils.js");
      // The isolated roster fixtures deliberately contain no real class identities.
      const newIdentity = {
        examNo: "0424251511",
        legalName: "Synthetic New Roster Member",
        activationCredential: "synthetic-only-activation-fixture-value",
        username: "synthetic-new-roster-member",
        password: "ordinary synthetic roster password phrase",
      };
      const existingIdentity = {
        examNo: "0424251512",
        legalName: "Synthetic Existing Roster Member",
      };
      DB.database
        .prepare(
          "INSERT INTO class_roster(exam_no,legal_name,activation_token_hash,activation_expires_at) VALUES(?,?,?,datetime('now','+1 hour'))",
        )
        .run(
          newIdentity.examNo,
          newIdentity.legalName,
          createHash("sha256")
            .update(newIdentity.activationCredential)
            .digest("hex"),
        );
      DB.database
        .prepare("INSERT INTO class_roster(exam_no,legal_name) VALUES(?,?)")
        .run(existingIdentity.examNo, existingIdentity.legalName);
      const registered = await handleActivate(
        req("/api/auth/activate", newIdentity),
        env,
      );
      assert.equal(registered.status, 201);
      const { user: created } = await registered.json();
      const account = DB.database
        .prepare(
          "SELECT id,role,access_level,roster_exam_no,password_hash FROM users WHERE id=?",
        )
        .get(created.id);
      assert.equal(account.role, "user");
      assert.equal(account.access_level, 1);
      assert.equal(account.roster_exam_no, newIdentity.examNo);
      assert.equal(passwordHashNeedsUpgrade(account.password_hash), false);
      assert.equal(
        (
          await handleLogin(
            req("/api/auth/login", {
              username: newIdentity.username,
              password: newIdentity.password,
            }),
            env,
          )
        ).status,
        200,
      );
      const existing = await handleLogin(
        req("/api/auth/login", {
          username: "fixture1",
          password: "old fixture password phrase",
        }),
        env,
      );
      assert.equal(existing.status, 200);
      const session = extract(existing, "__Host-history-session");
      assert.ok(session);
      const bound = await handleActivateRosterIdentity(
        req("/api/auth/roster/activate", existingIdentity, session),
        env,
      );
      assert.equal(bound.status, 200);
      assert.deepEqual(
        {
          ...DB.database
            .prepare(
              "SELECT id,role,access_level,roster_exam_no FROM users WHERE id=1",
            )
            .get(),
        },
        {
          id: 1,
          role: "user",
          access_level: 1,
          roster_exam_no: existingIdentity.examNo,
        },
      );
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM users WHERE roster_exam_no IN (?,?)",
          )
          .get(newIdentity.examNo, existingIdentity.examNo).n,
        2,
      );
    } finally {
      DB.close();
    }
  });
