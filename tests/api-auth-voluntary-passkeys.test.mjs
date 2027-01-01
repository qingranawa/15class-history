import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
for (const root of ["../worker/src/", "../functions/_lib/"])
  test(`${root} voluntary central stage preserves legal ordinary writes and full-policy gates`, async () => {
    const DB = new IsolatedD1();
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const { hashPassword, passwordHashNeedsUpgrade } = await import(
        root + "utils.js"
      );
      const {
        handleLogin,
        handleRegister,
        handleActivate,
        handleChangePassword,
      } = await import(root + "routes/auth.js");
      const { handleSessionRoutes } = await import(
        root + "auth/session-routes.js"
      );
      const { getAuthCapabilities, completeVerifiedAuthentication } =
        await import(root + "auth/session-policy.js");
      const { withAuth } = await import(root + "middleware.js");
      const { authPolicyEnforced, centralSessionActive } = await import(
        root + "auth/session-store.js"
      );
      const password = "synthetic-" + randomUUID(),
        modernHash = "scrypt-v1:" + "a".repeat(32) + ":" + "b".repeat(64),
        other = "synthetic-" + randomUUID();
      DB.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic-staff',?,'Reviewer'),(2,'synthetic-modern',?,'user')",
        )
        .run(await hashPassword(password), modernHash);
      let kdfCreate = 0;
      const env = {
        DB,
        JWT_SECRET: "synthetic-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_PASSKEY_ENABLED: "false",
        AUTH_PASSWORD_KDF_APPROVED: "true",
        PASSWORD_KDF: {
          getByName() {
            return {
              async verifyCredential(p, h) {
                return p === password && h === modernHash;
              },
              async createCredential() {
                kdfCreate++;
                throw Error("unapproved synthetic write");
              },
            };
          },
        },
      };
      const req = (path, body = {}, cookie, method = "POST", bearer) =>
        new Request("https://history.qingran.vip/api/auth/" + path, {
          method,
          headers: {
            Origin: "https://history.qingran.vip",
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
            ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
          },
          ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
        });
      const marker = (key) =>
        DB.database
          .prepare("SELECT config_value FROM system_config WHERE config_key=?")
          .get(key)?.config_value;
      const set = (key, val) =>
        DB.database
          .prepare("UPDATE system_config SET config_value=? WHERE config_key=?")
          .run(val, key);
      const getCookie = (res) =>
        res.headers
          .getSetCookie()
          .find((x) => x.startsWith("__Host-history-session="))
          ?.split(";")[0];
      assert.equal(await authPolicyEnforced(env), false);
      assert.equal(await centralSessionActive(env), false);
      const legacy = await handleLogin(
        req("login", { username: "synthetic-staff", password }),
        env,
      );
      assert.equal(legacy.status, 200);
      const legacyToken = (await legacy.json()).token;
      assert.throws(() => set("auth_voluntary_passkeys_started", "1"));
      set("auth_voluntary_passkeys_decision", "synthetic-approved");
      set("auth_voluntary_passkeys_started", "1");
      set("auth_voluntary_passkeys_enrollment", "open");
      assert.equal(await centralSessionActive(env), true);
      assert.equal(await authPolicyEnforced(env), false);
      assert.equal(
        (await withAuth(req("password", {}, null, "PUT", legacyToken), env))
          .status,
        401,
      );
      assert.equal(
        (await withAuth(req("me", {}, null, "GET", legacyToken), env)).user.id,
        1,
      );
      const registered = await handleRegister(
        req("register", { username: "synthetic-ordinary", password: other }),
        env,
      );
      assert.equal(registered.status, 201);
      assert.ok(
        passwordHashNeedsUpgrade(
          DB.database
            .prepare(
              "SELECT password_hash FROM users WHERE username='synthetic-ordinary'",
            )
            .get().password_hash,
        ),
      );
      const activationToken = "synthetic-" + randomUUID() + randomUUID(),
        tokenHash = createHash("sha256").update(activationToken).digest("hex");
      DB.database
        .prepare(
          "INSERT INTO class_roster(exam_no,legal_name,activation_token_hash,activation_expires_at) VALUES('0424251557','合成成员',?,datetime('now','+1 hour'))",
        )
        .run(tokenHash);
      const activated = await handleActivate(
        req("activate", {
          examNo: "0424251557",
          legalName: "合成成员",
          activationCredential: activationToken,
          username: "synthetic-roster",
          password: other,
        }),
        env,
      );
      assert.equal(
        activated.status,
        201,
        JSON.stringify(await activated.clone().json()),
      );
      const roster = await handleLogin(
        req("login", { username: "synthetic-roster", password: other }),
        env,
      );
      assert.equal(roster.status, 200);
      const rosterBody = await roster.json();
      assert.equal(rosterBody.user.accessLevel, 1);
      assert.equal(rosterBody.session.assurance, "single");
      assert.ok(
        passwordHashNeedsUpgrade(
          DB.database
            .prepare(
              "SELECT password_hash FROM users WHERE username='synthetic-roster'",
            )
            .get().password_hash,
        ),
      );
      const modern = await handleLogin(
        req("login", { username: "synthetic-modern", password }),
        env,
      );
      assert.equal(modern.status, 200);
      const cookie = getCookie(modern);
      const recent = await handleSessionRoutes(
        req("reauth/start", { purpose: "credential_change" }, cookie),
        env,
        "/api/auth/reauth/start",
      );
      assert.equal(recent.status, 200);
      const proof = await handleSessionRoutes(
        req(
          "reauth/verify",
          {
            transactionId: (await recent.json()).transactionId,
            method: "password",
            proof: password,
          },
          cookie,
        ),
        env,
        "/api/auth/reauth/verify",
      );
      assert.equal(proof.status, 200);
      assert.equal(
        (
          await handleChangePassword(
            req(
              "password",
              { currentPassword: password, newPassword: other },
              cookie,
              "PUT",
            ),
            env,
          )
        ).status,
        503,
      );
      assert.equal(
        DB.database.prepare("SELECT password_hash FROM users WHERE id=2").get()
          .password_hash,
        modernHash,
      );
      assert.equal(kdfCreate, 0);
      env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "true";
      assert.equal(
        (
          await handleLogin(
            req("login", { username: "synthetic-staff", password }),
            env,
          )
        ).status,
        403,
      );
      assert.equal(
        (await withAuth(req("me", {}, null, "GET", legacyToken), env)).status,
        401,
      );
      env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "false";
      assert.equal(marker("auth_policy_migrated"), "0");
      const add = (table, id, credential) =>
        DB.database
          .prepare(
            `INSERT INTO ${table}(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES(?,2,?,'synthetic-only','singleDevice','synthetic',1)`,
          )
          .run(id, credential);
      add("auth_voluntary_passkeys", "voluntary-a", "synthetic-id-a");
      const verifiedResult = {
        userId: 2,
        method: "passkey",
        verifiedAt: Math.floor(Date.now() / 1000),
        credentialId: "voluntary-a",
        credentialStage: "voluntary",
        purpose: "reauth",
        reauthPurpose: "credential_change",
      };
      assert.equal(
        (
          await completeVerifiedAuthentication(
            env,
            req("passkeys/reauth/verify", {}, cookie),
            { ...verifiedResult, userVerified: false },
          )
        ).status,
        401,
      );
      assert.equal(
        (
          await completeVerifiedAuthentication(
            env,
            req("passkeys/reauth/verify", {}, cookie),
            { ...verifiedResult, userVerified: true },
          )
        ).status,
        200,
      );

      assert.equal(marker("auth_policy_migrated"), "0");
      assert.throws(() =>
        add("auth_passkeys", "global-duplicate", "synthetic-id-a"),
      );
      add("auth_passkeys", "global-b", "synthetic-id-b");
      assert.equal(marker("auth_policy_migrated"), "1");
      assert.throws(() =>
        DB.database.exec(
          "UPDATE auth_passkeys SET credential_id='synthetic-id-a' WHERE id='global-b'",
        ),
      );
      assert.throws(() =>
        DB.database.exec(
          "UPDATE auth_voluntary_passkeys SET credential_id='synthetic-id-b' WHERE id='voluntary-a'",
        ),
      );
      assert.equal(await authPolicyEnforced(env), true);
      const caps = await getAuthCapabilities(
        env,
        req("capabilities", {}, null, "GET"),
      );
      assert.equal(caps.passwordWriteEnabled, false);
      assert.equal(caps.passwordMinLength, 15);
      assert.equal(caps.voluntaryPasskeys, false);
      assert.equal(
        (
          await handleRegister(
            req("register", {
              username: "synthetic-blocked-under-full",
              password: other,
            }),
            env,
          )
        ).status,
        503,
      );
      assert.equal(kdfCreate, 0);
    } finally {
      DB.close();
    }
  });
