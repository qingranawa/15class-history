import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { recordSecurityEvent } from "../worker/src/auth/security-events.js";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const configs = {
  AUTH_SECURITY_NOTICE_ENABLED: "true",
  AUTH_SECURITY_NOTICE_DELIVERY_APPROVED: "true",
  AUTH_SECURITY_NOTICE_DISPATCH_APPROVED: "true",
  AUTH_SECURITY_NOTICE_ACCOUNT_ID: "ab".repeat(16),
  AUTH_SECURITY_NOTICE_TOKEN: "fixture-only",
  AUTH_SECURITY_NOTICE_FROM: "notice@example.invalid",
};
const setup = () => {
  const DB = new IsolatedD1();
  DB.database.exec(read("../worker/schema.sql"));
  for (const file of ["core", "email"])
    DB.database.exec(read("../worker/migration-auth-" + file + ".sql"));
  DB.database.exec(
    "INSERT INTO users(id,username,password_hash,role) VALUES(901,'synthetic','fixture','user'),(902,'other','fixture','user'); INSERT INTO auth_emails VALUES(901,'fixture@example.invalid',1),(902,'other@example.invalid',1);",
  );
  return DB;
};
test("disabled notification leaves original event saved, enabled migration maintains unique mail version and outbox", async () => {
  const DB = setup();
  await recordSecurityEvent({ DB }, { userId: 901, type: "password_changed" });
  assert.equal(
    DB.database.prepare("SELECT count(*) n FROM auth_security_events").get().n,
    1,
  );
  const migration = new URL(
    "../worker/migration-auth-security-notices.sql",
    import.meta.url,
  );
  assert.doesNotThrow(
    () => DB.database.exec(readFileSync(migration, "utf8")),
    "additive notification migration is available",
  );
  const env = { DB, ...configs };
  const module = await import("../worker/src/auth/security-notices.js");
  await recordSecurityEvent(env, { userId: 901, type: "password_changed" });
  const event = DB.database
    .prepare(
      "SELECT id FROM auth_security_events WHERE type='password_changed' ORDER BY rowid DESC",
    )
    .get();
  await module.enqueueSecurityNotice(env, event.id);
  await module.enqueueSecurityNotice(env, event.id);
  assert.equal(
    DB.database
      .prepare("SELECT count(*) n FROM auth_security_notice_outbox")
      .get().n,
    1,
  );
  await recordSecurityEvent(env, { userId: 901, type: "reauthenticated" });
  assert.equal(
    DB.database
      .prepare("SELECT count(*) n FROM auth_security_notice_outbox")
      .get().n,
    1,
  );
  assert.equal((await module.listSecurityNotices(env, 902)).length, 0);
  assert.equal((await module.listSecurityNotices(env, 901)).length, 1);
  DB.close();
});

test("dispatch performs no external delivery when disabled, cancels changed/revoked mailbox and claims once", async () => {
  const DB = setup();
  DB.database.exec(read("../worker/migration-auth-security-notices.sql"));
  const env = { DB, ...configs };
  const module = await import("../worker/src/auth/security-notices.js");
  const originalFetch = globalThis.fetch;
  let calls = [];
  globalThis.fetch = async (_url, request) => {
    const m = JSON.parse(request.body);
    calls.push(m);
    return Response.json({ success: true, result: { queued: [m.to] } });
  };
  try {
    await recordSecurityEvent(
      { ...env, AUTH_SECURITY_NOTICE_DELIVERY_APPROVED: "false" },
      { userId: 901, type: "password_changed" },
    );
    assert.equal((await module.listSecurityNotices(env, 901)).length, 0);
    await recordSecurityEvent(env, { userId: 901, type: "password_changed" });
    DB.database.exec(
      "UPDATE auth_emails SET normalized_email='new@example.invalid' WHERE user_id=901; UPDATE auth_emails SET normalized_email='fixture@example.invalid' WHERE user_id=901;",
    );
    await module.dispatchSecurityNotices(env);
    assert.equal(calls.length, 0);
    assert.equal(
      (await module.listSecurityNotices(env, 901))[0].noticeStatus,
      "cancelled",
    );
    await recordSecurityEvent(env, { userId: 901, type: "totp_enabled" });
    await module.dispatchSecurityNotices({
      ...env,
      AUTH_SECURITY_NOTICE_TOKEN: "",
    });
    assert.equal(calls.length, 0);
    await Promise.all([
      module.dispatchSecurityNotices(env),
      module.dispatchSecurityNotices(env),
    ]);
    assert.equal(calls.length, 1);
    assert.match(calls[0].text, /动态验证码认证已启用/);
    assert.match(calls[0].text, /https:\/\/history.qingran.vip\//);
    assert.doesNotMatch(
      calls[0].text,
      /fixture|901|example\.invalid|token|secret/i,
    );
    const accepted = (await module.listSecurityNotices(env, 901)).find(
      (x) => x.kind === "totp_enabled",
    );
    assert.equal(accepted.noticeStatus, "accepted");
    assert.deepEqual(Object.keys(accepted).sort(), [
      "eventId",
      "kind",
      "noticeStatus",
      "updatedAt",
    ]);
    await recordSecurityEvent(env, { userId: 902, type: "passkey_revoked" });
    DB.database.exec("UPDATE auth_emails SET verified_at=0 WHERE user_id=902");
    await module.dispatchSecurityNotices(env);
    assert.equal(calls.length, 1);
    assert.equal(
      (await module.listSecurityNotices(env, 902))[0].noticeStatus,
      "cancelled",
    );
    await recordSecurityEvent(env, { userId: 901, type: "social_unlinked" });
    DB.database.exec("UPDATE users SET is_active=0 WHERE id=901");
    await module.dispatchSecurityNotices(env);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});

test("explicit provider rejection retries only up to cap; uncertain or abandoned attempts are never resent", async () => {
  const DB = setup();
  DB.database.exec(read("../worker/migration-auth-security-notices.sql"));
  const env = { DB, ...configs };
  const module = await import("../worker/src/auth/security-notices.js");
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  let mode = "retry";
  globalThis.fetch = async () => {
    attempts++;
    if (mode === "retry")
      return Response.json({ success: false }, { status: 429 });
    if (mode === "unknown") throw new Error("synthetic connection closed");
    return Response.json({ success: false }, { status: 400 });
  };
  try {
    await recordSecurityEvent(env, { userId: 901, type: "password_changed" });
    for (let i = 0; i < 3; i++) {
      DB.database.exec(
        "UPDATE auth_security_notice_outbox SET next_attempt_at=0 WHERE state='retry'",
      );
      await module.dispatchSecurityNotices(env);
    }
    assert.equal(attempts, 3);
    assert.equal(
      (await module.listSecurityNotices(env, 901))[0].noticeStatus,
      "failed",
    );
    mode = "unknown";
    await recordSecurityEvent(env, { userId: 901, type: "password_reset" });
    await module.dispatchSecurityNotices(env);
    await module.dispatchSecurityNotices(env);
    assert.equal(attempts, 4);
    assert.equal(
      (await module.listSecurityNotices(env, 901)).find(
        (x) => x.kind === "password_reset",
      ).noticeStatus,
      "unknown",
    );
    await recordSecurityEvent(env, { userId: 901, type: "social_linked" });
    DB.database.exec(
      "UPDATE auth_security_notice_outbox SET state='sending',updated_at=0 WHERE state='pending'",
    );
    await module.dispatchSecurityNotices(env);
    assert.equal(attempts, 4);
    assert.equal(
      (await module.listSecurityNotices(env, 901)).find(
        (x) => x.kind === "social_linked",
      ).noticeStatus,
      "unknown",
    );
    mode = "failed";
    await recordSecurityEvent(env, { userId: 901, type: "totp_disabled" });
    await module.dispatchSecurityNotices(env);
    await module.dispatchSecurityNotices(env);
    assert.equal(attempts, 5);
    assert.equal(
      (await module.listSecurityNotices(env, 901)).find(
        (x) => x.kind === "totp_disabled",
      ).noticeStatus,
      "failed",
    );
    DB.database.exec(
      "UPDATE auth_security_notice_outbox SET created_at=0 WHERE state IN ('failed','unknown')",
    );
    await module.dispatchSecurityNotices(env);
    assert.equal((await module.listSecurityNotices(env, 901)).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    DB.close();
  }
});
test("notice schema is additive/idempotent; no sensitive response on unavailable queue; mirror identical", async () => {
  const DB = setup();
  const env = { DB, ...configs };
  const migration = read("../worker/migration-auth-security-notices.sql");
  await assert.doesNotReject(
    recordSecurityEvent(env, { userId: 901, type: "password_changed" }),
  );
  DB.database.exec(migration);
  const old = DB.database
    .prepare(
      "SELECT version FROM auth_security_notice_email_versions WHERE user_id=901",
    )
    .get().version;
  DB.database.exec(migration);
  assert.equal(
    DB.database
      .prepare(
        "SELECT version FROM auth_security_notice_email_versions WHERE user_id=901",
      )
      .get().version,
    old,
  );
  assert.equal(
    DB.database
      .prepare("SELECT count(*) n FROM auth_security_notice_outbox")
      .get().n,
    0,
  );
  DB.database.exec("DELETE FROM auth_emails WHERE user_id=901");
  assert.equal(
    DB.database
      .prepare(
        "SELECT version FROM auth_security_notice_email_versions WHERE user_id=901",
      )
      .get(),
    undefined,
  );
  assert.equal(
    read("../worker/src/auth/security-notices.js"),
    read("../functions/_lib/auth/security-notices.js"),
  );
  DB.close();
});

for (const root of ["../worker/src/", "../functions/_lib/"])
  test(
    root +
      " successful password change is recorded, rejected change is not, status belongs only to account owner",
    async () => {
      const DB = setup();
      try {
        for (const f of [
          "passkeys",
          "factors",
          "social",
          "password-blocklist",
          "security-notices",
        ])
          DB.database.exec(read("../worker/migration-auth-" + f + ".sql"));
        const { hashPassword } = await import(root + "utils.js");
        const { createInteractiveSession } = await import(
          root + "auth/session-store.js"
        );
        const { handleChangePassword } = await import(root + "routes/auth.js");
        const { handleSessionRoutes } = await import(
          root + "auth/session-routes.js"
        );
        const env = {
          DB,
          ...configs,
          AUTH_UNIFIED_ENABLED: "true",
          AUTH_PASSWORD_KDF_APPROVED: "true",
          AUTH_PASSWORD_BLOCKLIST_APPROVED: "true",
          AUTH_PASSWORD_BLOCKLIST_VERSION: "synthetic-v1",
          AUTH_PASSWORD_BLOCKLIST_SHA256: "ab".repeat(32),
        };
        const old = "synthetic fixture previous password";
        const updated = "synthetic fixture updated password";
        DB.database
          .prepare("UPDATE users SET password_hash=? WHERE id=901")
          .run(await hashPassword(old));
        DB.database
          .prepare(
            "INSERT INTO auth_password_blocklists(version,source,license,source_sha256,entry_count,reviewed_at) VALUES(?,?,?,?,1000,1)",
          )
          .run(
            "synthetic-v1",
            "fixture",
            "test-only",
            env.AUTH_PASSWORD_BLOCKLIST_SHA256,
          );
        const ins = DB.database.prepare(
          "INSERT INTO auth_password_blocklist_digests(version,digest) VALUES(?,?)",
        );
        for (let i = 0; i < 1000; i++)
          ins.run("synthetic-v1", i.toString(16).padStart(64, "0"));
        const url = "https://history.qingran.vip";
        const call = (path, method = "GET", cookie = "", body) =>
          new Request(url + path, {
            method,
            headers: {
              Origin: url,
              Cookie: cookie,
              "Content-Type": "application/json",
            },
            ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
          });
        const login = await createInteractiveSession(
          env,
          call("/api/auth/login", "POST", "", {}),
          {
            userId: 901,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          },
        );
        const cookie = login.cookie.split(";")[0];
        const start = await handleSessionRoutes(
          call("/api/auth/reauth/start", "POST", cookie, {
            purpose: "credential_change",
          }),
          env,
          "/api/auth/reauth/start",
        );
        assert.equal(start.status, 200);
        const transactionId = (await start.json()).transactionId;
        const proof = await handleSessionRoutes(
          call("/api/auth/reauth/verify", "POST", cookie, {
            transactionId,
            method: "password",
            proof: old,
          }),
          env,
          "/api/auth/reauth/verify",
        );
        assert.equal(proof.status, 200);
        const wrong = await handleChangePassword(
          call("/api/auth/password", "PUT", cookie, {
            currentPassword: "wrong synthetic phrase",
            newPassword: updated,
          }),
          env,
        );
        assert.equal(wrong.status, 401);
        assert.equal(
          DB.database
            .prepare(
              "SELECT count(*) n FROM auth_security_events WHERE type='password_changed'",
            )
            .get().n,
          0,
        );
        const result = await handleChangePassword(
          call("/api/auth/password", "PUT", cookie, {
            currentPassword: old,
            newPassword: updated,
          }),
          env,
        );
        assert.equal(result.status, 200);
        const nextCookie = result.headers.getSetCookie()[0].split(";")[0];
        const mine = await handleSessionRoutes(
          call("/api/auth/security-events", "GET", nextCookie),
          env,
          "/api/auth/security-events",
        );
        assert.equal(mine.status, 200);
        const item = (await mine.json()).items.find(
          (x) => x.kind === "password_changed",
        );
        assert.equal(item.noticeStatus, "pending");
        const other = await createInteractiveSession(
          env,
          call("/api/auth/login", "POST", "", {}),
          {
            userId: 902,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          },
        );
        const otherList = await handleSessionRoutes(
          call("/api/auth/security-events", "GET", other.cookie.split(";")[0]),
          env,
          "/api/auth/security-events",
        );
        assert.equal(otherList.status, 200);
        assert.equal(
          (await otherList.json()).items.some(
            (x) => x.kind === "password_changed",
          ),
          false,
        );
      } finally {
        DB.close();
      }
    },
  );
