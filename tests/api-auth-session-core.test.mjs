import { passwordKdfFixture } from "./helpers/auth-password-kdf-fixture.mjs";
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
      const { hashPassword, passwordHashNeedsUpgrade } = await import(
        root + "utils.js"
      );
      const { verifyAccountPassword } = await import(
        root + "auth/password-kdf.js"
      );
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
        assert.equal(
          (await getAuthCapabilities(env, request("/api/auth/register", {})))
            .passwordKdfApproved,
          false,
        );
        env.PASSWORD_KDF = {
          getByName() {
            return {
              async createCredential() {
                throw new Error("synthetic service unavailable");
              },
            };
          },
        };
        assert.equal((await login()).status, 200);
        assert.equal(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
          old,
        );
        env.PASSWORD_KDF = passwordKdfFixture();
        const upgraded = await login();
        assert.equal(upgraded.status, 200);
        const modern = DB.database
          .prepare("SELECT password_hash FROM users WHERE id=1")
          .get().password_hash;
        assert.equal(passwordHashNeedsUpgrade(modern), false);
        assert.match(modern, /^scrypt-v1:/);
        assert.equal(
          await verifyAccountPassword(env, "synthetic login password", modern),
          true,
        );
        env.AUTH_PASSWORD_KDF_APPROVED = "false";
        const modernLogin = await login();
        assert.equal(modernLogin.status, 200);
        const retainedBinding = env.PASSWORD_KDF;
        delete env.PASSWORD_KDF;
        assert.equal((await login()).status, 503);
        env.PASSWORD_KDF = retainedBinding;
        assert.equal((await login()).status, 200);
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
          PASSWORD_KDF: passwordKdfFixture(),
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

for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(
    root +
      " trusted registration separates its lifetime from the associated session",
    async () => {
      const { createInteractiveSession } = await import(
        root + "session-store.js"
      );
      const { handleSessionRoutes } = await import(root + "session-routes.js");
      const DB = new IsolatedD1();
      try {
        for (const file of [
          "schema.sql",
          "migration-auth-core.sql",
          "migration-auth-factors.sql",
          "migration-auth-passkeys.sql",
        ]) {
          DB.database.exec(
            readFileSync(new URL("../worker/" + file, import.meta.url), "utf8"),
          );
        }
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash) VALUES (1,'synthetic-owner','synthetic'),(2,'synthetic-other','synthetic')",
        );
        const env = { DB, AUTH_UNIFIED_ENABLED: "true" };
        const time = Math.floor(Date.now() / 1000);
        const origin = "https://test.invalid";
        const path = "/api/auth/trusted-devices";
        const issue = async (userId, epoch = 0) =>
          createInteractiveSession(
            env,
            new Request(origin + "/api/auth/login", {
              method: "POST",
              headers: { Origin: origin },
            }),
            {
              userId,
              sessionEpoch: epoch,
              methods: ["passkey"],
              assurance: "phishing_resistant",
            },
          );
        const invoke = (session, endpoint = path, method = "GET", body) =>
          handleSessionRoutes(
            new Request(origin + endpoint, {
              method,
              headers: {
                Cookie: session.cookie.split(";")[0],
                Origin: origin,
                "Content-Type": "application/json",
              },
              ...(body ? { body: JSON.stringify(body) } : {}),
            }),
            env,
            endpoint,
          );
        const recent = (session) =>
          DB.database
            .prepare(
              "UPDATE auth_sessions SET recent_auth_at=?,recent_auth_assurance='phishing_resistant',recent_auth_purpose='credential_change' WHERE id=?",
            )
            .run(time, session.session.id);
        const owner = await issue(1);
        const secondary = await issue(1);
        const other = await issue(2);
        assert.equal(
          (await invoke(secondary, path, "POST", { name: "synthetic" })).status,
          401,
        );
        recent(secondary);
        const created = await invoke(secondary, path, "POST", {
          name: "synthetic",
        });
        assert.equal(created.status, 201);
        const { id } = await created.json();
        const get = async (session) => {
          const result = await invoke(session);
          assert.equal(result.status, 200);
          return (await result.json()).items;
        };
        assert.equal((await get(owner))[0].sessionActive, true);
        assert.equal((await get(owner))[0].expiresAt > time + 86400, true);
        assert.deepEqual(await get(other), []);
        for (const column of ["expires_at", "idle_expires_at"]) {
          DB.database
            .prepare(`UPDATE auth_sessions SET ${column}=? WHERE id=?`)
            .run(time - 1, secondary.session.id);
          assert.equal((await get(owner))[0].sessionActive, false);
          DB.database
            .prepare(`UPDATE auth_sessions SET ${column}=? WHERE id=?`)
            .run(time + 300, secondary.session.id);
        }
        assert.equal(
          (await invoke(secondary, "/api/auth/sessions/logout", "POST")).status,
          200,
        );
        assert.equal((await get(owner))[0].sessionActive, false);
        assert.equal((await invoke(secondary)).status, 401);
        assert.equal(
          (await invoke(owner, path + "/" + id, "DELETE")).status,
          401,
        );
        recent(other);
        assert.equal(
          (await invoke(other, path + "/" + id, "DELETE")).status,
          404,
        );
        const stale = await issue(1);
        recent(stale);
        const staleResponse = await invoke(stale, path, "POST", {
          name: "stale",
        });
        assert.equal(staleResponse.status, 201);
        const { id: staleId } = await staleResponse.json();
        assert.equal(
          (await get(owner)).find((item) => item.id === staleId).sessionActive,
          true,
        );
        const revoked = await issue(1);
        recent(revoked);
        const revokedResponse = await invoke(revoked, path, "POST", {
          name: "revoked",
        });
        assert.equal(revokedResponse.status, 201);
        const { id: revokedId } = await revokedResponse.json();
        assert.equal(
          (
            await invoke(
              owner,
              "/api/auth/sessions/" + revoked.session.id,
              "DELETE",
            )
          ).status,
          200,
        );
        assert.equal(
          (await get(owner)).find((item) => item.id === revokedId)
            .sessionActive,
          false,
        );
        DB.database
          .prepare("UPDATE auth_trusted_devices SET expires_at=? WHERE id=?")
          .run(time - 1, revokedId);
        assert.equal(
          (await get(owner)).some((item) => item.id === revokedId),
          false,
        );
        DB.database
          .prepare("UPDATE users SET session_epoch=1 WHERE id=1")
          .run();
        assert.equal((await invoke(owner)).status, 401);
        const current = await issue(1, 1);
        assert.equal(
          (await get(current)).find((item) => item.id === staleId)
            .sessionActive,
          false,
        );
        assert.equal(
          (await get(current)).find((item) => item.id === id).sessionActive,
          false,
        );
        recent(current);
        assert.equal(
          (await invoke(current, path + "/" + id, "DELETE")).status,
          200,
        );
        assert.equal(
          (await invoke(current, path + "/" + staleId, "DELETE")).status,
          200,
        );
        assert.deepEqual(await get(current), []);
      } finally {
        DB.close();
      }
    },
  );
}
