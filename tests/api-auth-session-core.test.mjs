import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(root + " transaction binding and single-use", async () => {
    const {
      createAuthTransaction,
      getAuthTransaction,
      consumeAuthTransaction,
    } = await import(root + "transactions.js");
    const DB = new IsolatedD1();
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      DB.database.exec(
        readFileSync(
          new URL("../worker/migration-auth-core.sql", import.meta.url),
          "utf8",
        ),
      );
      const env = { DB };
      const initial = await createAuthTransaction(env, {
        purpose: "login",
        method: "passkey",
        challenge: "synthetic-challenge",
        metadata: { name: "demo" },
      });
      const binding = {
        transactionId: initial.transactionId,
        purpose: "login",
        method: "passkey",
      };
      assert.equal(
        (await getAuthTransaction(env, binding)).challenge,
        "synthetic-challenge",
      );
      assert.equal(
        (await getAuthTransaction(env, binding)).metadata.name,
        "demo",
      );
      assert.equal(
        await getAuthTransaction(env, { ...binding, purpose: "register" }),
        null,
      );
      assert.equal(
        await getAuthTransaction(env, { ...binding, method: "email" }),
        null,
      );
      const results = await Promise.all([
        consumeAuthTransaction(env, binding),
        consumeAuthTransaction(env, binding),
      ]);
      assert.equal(results.filter(Boolean).length, 1);
      assert.equal(await getAuthTransaction(env, binding), null);
    } finally {
      DB.close();
    }
  });
}
for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(
    root + " verified session records are isolated and revocable",
    async () => {
      const {
        createInteractiveSession,
        readInteractiveSession,
        revokeInteractiveSession,
      } = await import(root + "session-store.js");
      const DB = new IsolatedD1();
      try {
        DB.database.exec(
          readFileSync(
            new URL("../worker/schema.sql", import.meta.url),
            "utf8",
          ),
        );
        DB.database.exec(
          readFileSync(
            new URL("../worker/migration-auth-core.sql", import.meta.url),
            "utf8",
          ),
        );
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash) VALUES (1,'demo','synthetic'),(2,'demo2','synthetic')",
        );
        const env = { DB, AUTH_UNIFIED_ENABLED: "true" };
        const req = new Request("https://test.invalid/api/auth/login", {
          method: "POST",
          headers: { Origin: "https://test.invalid" },
        });
        const issued = await createInteractiveSession(env, req, {
          userId: 1,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
        const authenticatedReq = new Request(
          "https://test.invalid/api/auth/me",
          { headers: { Cookie: issued.cookie.split(";")[0] } },
        );
        const current = await readInteractiveSession(authenticatedReq, env);
        assert.equal(current.user.id, 1);
        assert.equal(current.session.id, issued.session.id);
        assert.equal(
          await revokeInteractiveSession(env, {
            userId: 2,
            sessionId: current.session.id,
          }),
          false,
        );
        assert.equal(
          await revokeInteractiveSession(env, {
            userId: 1,
            sessionId: current.session.id,
          }),
          true,
        );
        assert.equal(await readInteractiveSession(authenticatedReq, env), null);
      } finally {
        DB.close();
      }
    },
  );
}
for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(
    root + " other session revocation preserves only current generation",
    async () => {
      const {
        createInteractiveSession,
        readInteractiveSession,
        revokeOtherSessions,
      } = await import(root + "session-store.js");
      const DB = new IsolatedD1();
      try {
        DB.database.exec(
          readFileSync(
            new URL("../worker/schema.sql", import.meta.url),
            "utf8",
          ),
        );
        DB.database.exec(
          readFileSync(
            new URL("../worker/migration-auth-core.sql", import.meta.url),
            "utf8",
          ),
        );
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash) VALUES(1,'demo','synthetic')",
        );
        const env = { DB, AUTH_UNIFIED_ENABLED: "true" };
        const req = new Request("https://test.invalid/api/auth/login", {
          method: "POST",
          headers: { Origin: "https://test.invalid" },
        });
        const current = await createInteractiveSession(env, req, {
          userId: 1,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
        const other = await createInteractiveSession(env, req, {
          userId: 1,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
        const read = (item) =>
          readInteractiveSession(
            new Request("https://test.invalid/api/auth/me", {
              headers: { Cookie: item.cookie.split(";")[0] },
            }),
            env,
          );
        assert.equal(
          await revokeOtherSessions(env, {
            userId: 1,
            sessionId: current.session.id,
            sessionEpoch: 0,
          }),
          1,
        );
        assert.equal((await read(current)).user.session_epoch, 1);
        assert.equal(await read(other), null);
        const stale = await readInteractiveSession(
          new Request("https://test.invalid/api/auth/me", {
            headers: {
              Cookie: current.cookie.split(";")[0],
              "X-Expected-Session": other.session.id,
            },
          }),
          env,
        );
        assert.equal(stale, null);
      } finally {
        DB.close();
      }
    },
  );
}
for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " previously established session cannot satisfy strengthened staff policy",
    async () => {
      const { createInteractiveSession } = await import(
        root + "auth/session-store.js"
      );
      const { withAuth } = await import(root + "middleware.js");
      const { requireRecentAuthentication } = await import(
        root + "auth/session-policy.js"
      );
      const DB = new IsolatedD1();
      try {
        for (const filename of [
          "schema.sql",
          "migration-auth-core.sql",
          "migration-auth-factors.sql",
          "migration-auth-passkeys.sql",
        ])
          DB.database.exec(
            readFileSync(
              new URL("../worker/" + filename, import.meta.url),
              "utf8",
            ),
          );
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'demo','synthetic','Chairperson')",
        );
        const env = { DB, AUTH_UNIFIED_ENABLED: "true" };
        const req = new Request("https://test.invalid/api/auth/login", {
          method: "POST",
          headers: { Origin: "https://test.invalid" },
        });
        const current = await createInteractiveSession(env, req, {
          userId: 1,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
        const stronger = await createInteractiveSession(env, req, {
          userId: 1,
          sessionEpoch: 0,
          methods: ["passkey"],
          assurance: "phishing_resistant",
        });
        const cookie = (item) => item.cookie.split(";")[0];
        const read = (item) =>
          new Request("https://test.invalid/api/auth/me", {
            headers: { Cookie: cookie(item) },
          });
        assert.equal((await withAuth(read(current), env)).user.id, 1);
        DB.database
          .prepare(
            "UPDATE auth_sessions SET recent_auth_at=?,recent_auth_purpose='credential_change',recent_auth_assurance='single' WHERE id=?",
          )
          .run(Math.floor(Date.now() / 1000), stronger.session.id);
        env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "true";
        assert.equal((await withAuth(read(current), env)).status, 401);
        assert.equal((await withAuth(read(stronger), env)).user.id, 1);
        assert.equal(
          (
            await requireRecentAuthentication(
              read(stronger),
              env,
              "credential_change",
            )
          ).status,
          401,
        );
        DB.database.prepare("UPDATE users SET is_active=0 WHERE id=1").run();
        assert.equal((await withAuth(read(stronger), env)).status, 401);
      } finally {
        DB.close();
      }
    },
  );
}
for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " staff enrollment is limited and persistent high-factor policy survives entrance switch",
    async () => {
      const {
        completeVerifiedAuthentication,
        readEnrollmentAuthentication,
        consumeEnrollmentAuthentication,
        legacyPolicyPermits,
      } = await import(root + "auth/session-policy.js");
      const { readInteractiveSession } = await import(
        root + "auth/session-store.js"
      );
      const DB = new IsolatedD1();
      try {
        for (const filename of [
          "schema.sql",
          "migration-auth-core.sql",
          "migration-auth-factors.sql",
          "migration-auth-passkeys.sql",
        ])
          DB.database.exec(
            readFileSync(
              new URL("../worker/" + filename, import.meta.url),
              "utf8",
            ),
          );
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'demo','synthetic','Chairperson'),(2,'ordinary','synthetic','user')",
        );
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "true",
          AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
          AUTH_STAFF_ENROLLMENT_ALLOWED: "true",
        };
        const login = new Request("https://test.invalid/api/auth/login", {
          method: "POST",
          headers: { Origin: "https://test.invalid" },
        });
        const outcome = await completeVerifiedAuthentication(env, login, {
          userId: 1,
          method: "password",
          userVerified: false,
          verifiedAt: Math.floor(Date.now() / 1000),
          purpose: "login",
        });
        assert.equal(outcome.status, 200);
        const payload = await outcome.json();
        assert.equal(payload.status, "requires_enrollment");
        const cookie = outcome.headers.getSetCookie()[0].split(";")[0];
        const req = new Request(
          "https://test.invalid/api/auth/passkeys/register/options",
          {
            method: "POST",
            headers: { Origin: "https://test.invalid", Cookie: cookie },
          },
        );
        assert.equal(await readInteractiveSession(req, env), null);
        assert.equal(
          (await readEnrollmentAuthentication(req, env, payload.transactionId))
            .user.id,
          1,
        );
        assert.equal(
          await consumeEnrollmentAuthentication(
            req,
            env,
            payload.transactionId,
          ),
          true,
        );
        assert.equal(
          await consumeEnrollmentAuthentication(
            req,
            env,
            payload.transactionId,
          ),
          false,
        );
        assert.equal(
          DB.database
            .prepare("SELECT COUNT(*) AS count FROM auth_sessions")
            .get().count,
          0,
        );
        DB.database.exec(
          "INSERT INTO auth_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step) VALUES(2,'synthetic','test',1,0)",
        );
        env.AUTH_UNIFIED_ENABLED = "false";
        env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "false";
        assert.equal(
          DB.database
            .prepare(
              "SELECT config_value FROM system_config WHERE config_key='auth_policy_migrated'",
            )
            .get().config_value,
          "1",
        );
        assert.equal(
          await legacyPolicyPermits(env, { id: 2, role: "user" }),
          false,
        );
      } finally {
        DB.close();
      }
    },
  );
}

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " unapproved modern KDF does not interrupt existing account login or permit weaker new writes",
    async () => {
      const { hashPassword, verifyPassword, passwordHashNeedsUpgrade } =
        await import(root + "utils.js");
      const { handleLogin, handleRegister } = await import(
        root + "routes/auth.js"
      );
      const { getAuthCapabilities } = await import(
        root + "auth/session-policy.js"
      );
      const DB = new IsolatedD1();
      try {
        for (const filename of [
          "schema.sql",
          "migration-auth-core.sql",
          "migration-auth-factors.sql",
          "migration-auth-passkeys.sql",
        ])
          DB.database.exec(
            readFileSync(
              new URL("../worker/" + filename, import.meta.url),
              "utf8",
            ),
          );
        const old = await hashPassword("synthetic login password");
        DB.database
          .prepare("INSERT INTO users(id,username,password_hash) VALUES(1,?,?)")
          .run("existing-test-account", old);
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "true",
          JWT_SECRET: "test-only",
        };
        const request = (path, body) =>
          new Request("https://test.invalid" + path, {
            method: "POST",
            headers: {
              Origin: "https://test.invalid",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          });
        const login = () =>
          handleLogin(
            request("/api/auth/login", {
              username: "existing-test-account",
              password: "synthetic login password",
            }),
            env,
          );
        const result = await login();
        assert.equal(result.status, 200);
        assert.equal((await result.json()).status, "authenticated");
        assert.equal(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
          old,
        );
        const registration = await handleRegister(
          request("/api/auth/register", {
            username: "unapproved-test-account",
            password: "synthetic registration password",
          }),
          env,
        );
        assert.equal(registration.status, 503);
        assert.equal(
          DB.database.prepare("SELECT COUNT(*) AS n FROM users").get().n,
          1,
        );
        assert.equal(
          (await getAuthCapabilities(env, request("/api/auth/register", {})))
            .passwordWriteEnabled,
          false,
        );
        env.AUTH_PASSWORD_KDF_APPROVED = "true";
        const upgraded = await login();
        assert.equal(upgraded.status, 200);
        const modern = DB.database
          .prepare("SELECT password_hash FROM users WHERE id=1")
          .get().password_hash;
        assert.equal(passwordHashNeedsUpgrade(modern), false);
        assert.equal(
          await verifyPassword("synthetic login password", modern),
          true,
        );
        env.AUTH_PASSWORD_KDF_APPROVED = "false";
        const modernLogin = await login();
        assert.equal(modernLogin.status, 200);
        assert.equal(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
          modern,
        );
      } finally {
        DB.close();
      }
    },
  );
}

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " unified password creation checks separately approved local full values without a network request",
    async () => {
      const DB = new IsolatedD1();
      try {
        for (const filename of [
          "schema.sql",
          "migration-auth-core.sql",
          "migration-auth-factors.sql",
          "migration-auth-passkeys.sql",
          "migration-auth-password-blocklist.sql",
        ])
          DB.database.exec(
            readFileSync(
              new URL("../worker/" + filename, import.meta.url),
              "utf8",
            ),
          );
        const { checkNewPassword, passwordBlocklistReady } = await import(
          root + "auth/session-policy.js"
        );
        const blocked = "synthetic-listed-test-phrase";
        const digest = async (value) =>
          Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(value),
              ),
            ),
            (x) => x.toString(16).padStart(2, "0"),
          ).join("");
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "true",
          AUTH_PASSWORD_KDF_APPROVED: "true",
          AUTH_PASSWORD_BLOCKLIST_APPROVED: "true",
          AUTH_PASSWORD_BLOCKLIST_VERSION: "synthetic-test-v1",
          AUTH_PASSWORD_BLOCKLIST_SHA256: "a".repeat(64),
        };
        assert.equal(await passwordBlocklistReady(env), false);
        assert.equal((await checkNewPassword(env, blocked)).status, 503);
        DB.database
          .prepare(
            "INSERT INTO auth_password_blocklists(version,source,license,source_sha256,entry_count,reviewed_at) VALUES(?,?,?,?,?,?)",
          )
          .run(
            env.AUTH_PASSWORD_BLOCKLIST_VERSION,
            "synthetic fixture",
            "test-only",
            env.AUTH_PASSWORD_BLOCKLIST_SHA256,
            1000,
            1,
          );
        assert.equal(await passwordBlocklistReady(env), false);
        const ins = DB.database.prepare(
          "INSERT INTO auth_password_blocklist_digests(version,digest) VALUES (?,?)",
        );
        DB.database.exec("BEGIN");
        ins.run(env.AUTH_PASSWORD_BLOCKLIST_VERSION, await digest(blocked));
        for (let i = 1; i < 1000; i++)
          ins.run(
            env.AUTH_PASSWORD_BLOCKLIST_VERSION,
            await digest("synthetic-test-entry-" + i),
          );
        DB.database.exec("COMMIT");
        assert.equal(await passwordBlocklistReady(env), true);
        assert.equal((await checkNewPassword(env, blocked)).status, 400);
        assert.equal(await checkNewPassword(env, blocked + "-suffix"), null);
        env.AUTH_PASSWORD_BLOCKLIST_SHA256 = "b".repeat(64);
        assert.equal(await passwordBlocklistReady(env), false);
        assert.equal(
          (await checkNewPassword(env, blocked + "-other")).status,
          503,
        );
      } finally {
        DB.close();
      }
    },
  );
}
