import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { generate } from "otplib";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
const base = "https://history.qingran.vip/api/auth/";
for (const root of ["../worker/src/", "../functions/_lib/"])
  test(`${root} voluntary TOTP requires real second factor, safe recovery, pause, revoke and old ordinary continuity`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    const DB = new IsolatedD1();
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const { hashPassword, passwordHashNeedsUpgrade, signJWT } = await import(
        root + "utils.js"
      );
      const { handleLogin, handleRegister, handleChangePassword } =
        await import(root + "routes/auth.js");
      const { handleSessionRoutes } = await import(
        root + "auth/session-routes.js"
      );
      const { handleAuthFactors } = await import(root + "auth/factors.js");
      const { withAuth } = await import(root + "middleware.js");
      const old = "synthetic-password-" + randomUUID(),
        next = "synthetic-next-" + randomUUID();
      const hash = await hashPassword(old);
      DB.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic-ordinary',?,'user'),(2,'synthetic-unenrolled',?,'user'),(3,'synthetic-staff',?,'Reviewer')",
        )
        .run(hash, hash, hash);
      const env = {
        DB,
        JWT_SECRET: "synthetic-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_TOTP_ENABLED: "false",
        AUTH_FACTORS_KEY: "ab".repeat(32),
        AUTH_RECOVERY_REBIND_ENABLED: "false",
      };
      const key = (name) =>
        DB.database
          .prepare("SELECT config_value FROM system_config WHERE config_key=?")
          .get(name)?.config_value;
      const set = (name, value) =>
        DB.database
          .prepare("UPDATE system_config SET config_value=? WHERE config_key=?")
          .run(value, name);
      const req = (
        route,
        body = {},
        cookie,
        method = "POST",
        origin = "https://history.qingran.vip",
        bearer,
      ) =>
        new Request(base + route, {
          method,
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
            ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
          },
          ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
        });
      const cookie = (res, name) =>
        res.headers
          .getSetCookie()
          .find((v) => v.startsWith(name + "="))
          ?.split(";")[0];
      async function api(route, body = {}, session, method = "POST", origin) {
        const r = req(route, body, session, method, origin);
        const path = "/api/auth/" + route;
        const res = await (route === "login"
          ? handleLogin(r, env)
          : route === "register"
            ? handleRegister(r, env)
            : route === "password"
              ? handleChangePassword(r, env)
              : route.startsWith("mfa/")
                ? handleAuthFactors(r, env, path)
                : handleSessionRoutes(r, env, path));
        return {
          status: res.status,
          body: await res.json(),
          session: cookie(res, "__Host-history-session"),
          pending: cookie(res, "__Host-history-auth-pending"),
        };
      }
      const login = (password = old, username = "synthetic-ordinary") =>
        api("login", { username, password });
      const nextCode = async (secret) => {
        t.mock.timers.tick(31000);
        return generate({ secret });
      };
      async function passwordRecent(session, password) {
        const start = await api(
          "reauth/start",
          { purpose: "credential_change" },
          session,
        );
        assert.equal(start.status, 200);
        return api(
          "reauth/verify",
          {
            transactionId: start.body.transactionId,
            method: "password",
            proof: password,
          },
          session,
        );
      }
      const auth = (session, bearer, route = "me", method = "GET") =>
        withAuth(req(route, {}, session, method, undefined, bearer), env);
      const defaultCaps = await api("capabilities", {}, undefined, "GET");
      assert.equal(defaultCaps.body.totp, false);
      assert.equal(defaultCaps.body.unifiedAuth, false);
      const oldToken = (await login()).body.token;
      assert.ok(oldToken);
      assert.throws(() => set("auth_voluntary_totp_started", "1"));
      set("auth_voluntary_totp_decision", "synthetic-approval");
      set("auth_voluntary_totp_started", "1");
      set("auth_voluntary_totp_enrollment", "open");
      const caps = await api("capabilities", {}, undefined, "GET");
      assert.equal(caps.body.totp, true);
      assert.equal(caps.body.totpRegistration, true);
      assert.equal(caps.body.passwordWriteEnabled, true);
      assert.equal(caps.body.emailOtp, false);
      assert.equal(caps.body.passkey, false);
      const ordinary = await login();
      assert.equal(ordinary.body.session.assurance, "single");
      assert.equal(
        (await api("mfa/totp/setup", {}, ordinary.session)).status,
        401,
      );
      // A committee member without a verified passkey recovery alternative cannot enroll voluntary TOTP.
      const staff = await login(old, "synthetic-staff");
      assert.equal(staff.status, 200);
      assert.equal((await passwordRecent(staff.session, old)).status, 200);
      assert.equal(
        (await api("mfa/totp/setup", {}, staff.session)).status,
        403,
      );
      assert.equal((await passwordRecent(ordinary.session, old)).status, 200);
      const setup = await api("mfa/totp/setup", {}, ordinary.session);
      assert.equal(setup.status, 200);
      const secret = setup.body.manualKey;
      const enabled = await api(
        "mfa/totp/enable",
        {
          transactionId: setup.body.transactionId,
          code: await generate({ secret }),
        },
        ordinary.session,
      );
      assert.equal(
        enabled.status,
        200,
        JSON.stringify(enabled.body).replaceAll(/[0-9a-f]{32}/g, "[redacted]"),
      );
      assert.equal(enabled.body.reloginRequired, true);
      assert.equal(enabled.body.recoveryCodes.length, 10);
      assert.equal(
        DB.database.prepare("SELECT COUNT(*) n FROM auth_totp").get().n,
        0,
      );
      assert.equal(key("auth_policy_migrated"), "0");
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) n FROM auth_voluntary_totp WHERE revoked_at IS NULL",
          )
          .get().n,
        1,
      );
      assert.notEqual(
        DB.database
          .prepare(
            "SELECT encrypted_secret FROM auth_voluntary_totp WHERE user_id=1",
          )
          .get().encrypted_secret,
        secret,
      );
      assert.equal((await auth(ordinary.session)).status, 401);
      assert.equal((await auth(undefined, oldToken)).status, 401);
      // Even an otherwise valid legacy token at the current epoch must not obtain business authorization for this enrolled account.
      const epoch = DB.database
        .prepare("SELECT session_epoch FROM users WHERE id=1")
        .get().session_epoch;
      const fixtureLegacy = await signJWT(
        { userId: 1, sessionEpoch: epoch },
        env.JWT_SECRET,
      );
      assert.equal((await auth(undefined, fixtureLegacy)).status, 401);
      const pending = await login();
      assert.equal(pending.body.status, "requires_factor");
      assert.ok(pending.pending);
      assert.ok(!pending.session);
      assert.equal((await auth(pending.pending)).status, 401);
      const code = await nextCode(secret);
      const pair = await Promise.all([
        api(
          "mfa/totp/verify",
          { transactionId: pending.body.transactionId, code },
          pending.pending,
        ),
        api(
          "mfa/totp/verify",
          { transactionId: pending.body.transactionId, code },
          pending.pending,
        ),
      ]);
      assert.equal(pair.filter((r) => r.status === 200).length, 1);
      const successful = pair.find((r) => r.status === 200);
      assert.equal(successful.body.session.assurance, "multi");
      assert.deepEqual(successful.body.session.methods, ["password", "totp"]);
      assert.ok(successful.session);
      const other = await login(old, "synthetic-unenrolled");
      assert.equal(other.body.session.assurance, "single");
      assert.equal(
        (
          await api("register", {
            username: "synthetic-registration",
            password: next,
          })
        ).status,
        201,
      );
      assert.ok(
        passwordHashNeedsUpgrade(
          DB.database
            .prepare(
              "SELECT password_hash FROM users WHERE username='synthetic-registration'",
            )
            .get().password_hash,
        ),
      );
      assert.equal(
        (await auth(successful.session, undefined, "password", "PUT")).status,
        401,
      );
      const reauth = await passwordRecent(successful.session, old);
      assert.equal(reauth.body.status, "requires_factor");
      assert.equal(
        (await auth(successful.session, undefined, "password", "PUT")).status,
        401,
      );
      assert.equal(
        (
          await api(
            "mfa/totp/verify",
            {
              transactionId: reauth.body.transactionId,
              code: await nextCode(secret),
            },
            successful.session + "; " + reauth.pending,
          )
        ).status,
        200,
      );
      const changed = await api(
        "password",
        { currentPassword: old, newPassword: next },
        successful.session,
        "PUT",
      );
      assert.equal(changed.status, 200);
      assert.ok(changed.session);
      assert.ok(
        passwordHashNeedsUpgrade(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
        ),
      );
      // Existing legitimate role promotion is read live: TOTP login still works,
      // but the newly promoted account cannot use ordinary online recovery or remove its factor without a passkey alternative.
      DB.database.exec("UPDATE users SET role='Reviewer' WHERE id=1");
      const promoted = await login(next);
      assert.deepEqual(promoted.body.methods, ["totp"]);
      const promotedSession = await api(
        "mfa/totp/verify",
        {
          transactionId: promoted.body.transactionId,
          code: await nextCode(secret),
        },
        promoted.pending,
      );
      assert.equal(promotedSession.body.user.role, "Reviewer");
      assert.equal((await auth(promotedSession.session)).user.role, "Reviewer");
      const promotedRecent = await passwordRecent(
        promotedSession.session,
        next,
      );
      assert.equal(
        (
          await api(
            "mfa/totp/verify",
            {
              transactionId: promotedRecent.body.transactionId,
              code: await nextCode(secret),
            },
            promotedSession.session + "; " + promotedRecent.pending,
          )
        ).status,
        200,
      );
      assert.equal(
        (await api("mfa/totp", {}, promotedSession.session, "DELETE")).status,
        409,
      );
      // Restore the independent synthetic role fixture for the ordinary recovery path below.
      DB.database.exec("UPDATE users SET role='user' WHERE id=1");
      // Independent later recovery phase: allow the real account verification rate window to elapse.
      t.mock.timers.tick(610000);
      // Pause only new enrollment. Existing verification and authorized recovery remain available.
      set("auth_voluntary_totp_enrollment", "closed");
      const paused = await api("capabilities", {}, undefined, "GET");
      assert.equal(paused.body.totp, true);
      assert.equal(paused.body.totpRegistration, false);
      assert.equal((await passwordRecent(other.session, old)).status, 200);
      assert.equal(
        (await api("mfa/totp/setup", {}, other.session)).status,
        403,
      );
      const lost = await login(next);
      assert.ok(lost.body.methods.includes("recovery_code"));
      const uses = await Promise.all(
        enabled.body.recoveryCodes
          .slice(0, 2)
          .map((code) =>
            api(
              "mfa/recovery/verify",
              { transactionId: lost.body.transactionId, code },
              lost.pending,
            ),
          ),
      );
      assert.equal(uses.filter((r) => r.status === 200).length, 1);
      const recovery = uses.find((r) => r.status === 200);
      assert.equal(recovery.body.status, "requires_enrollment");
      assert.ok(!recovery.session);
      assert.equal((await auth(lost.pending)).status, 401);
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) n FROM auth_voluntary_recovery_codes WHERE consumed_at IS NULL",
          )
          .get().n,
        9,
      );
      assert.equal(
        (
          await api(
            "mfa/totp/setup",
            { transactionId: recovery.body.transactionId },
            undefined,
          )
        ).status,
        401,
      );
      const replacement = await api(
        "mfa/totp/setup",
        { transactionId: recovery.body.transactionId },
        lost.pending,
      );
      assert.equal(replacement.status, 200);
      assert.notEqual(replacement.body.manualKey, secret);
      const rebound = await api(
        "mfa/totp/enable",
        {
          transactionId: replacement.body.transactionId,
          code: await generate({ secret: replacement.body.manualKey }),
          recovery: true,
        },
        lost.pending,
      );
      assert.equal(rebound.status, 200);
      assert.equal(rebound.body.reloginRequired, true);
      assert.equal(rebound.body.recoveryCodes.length, 10);
      assert.ok(!rebound.session);
      assert.equal((await auth(changed.session)).status, 401);
      t.mock.timers.tick(610000);
      // Former recovery codes are gone and the new authenticator works while new registration is paused.
      const after = await login(next);
      assert.equal(after.body.status, "requires_factor");
      assert.equal(
        (
          await api(
            "mfa/recovery/verify",
            {
              transactionId: after.body.transactionId,
              code: enabled.body.recoveryCodes[0],
            },
            after.pending,
          )
        ).status,
        401,
      );
      const verified = await api(
        "mfa/totp/verify",
        {
          transactionId: after.body.transactionId,
          code: await nextCode(replacement.body.manualKey),
        },
        after.pending,
      );
      assert.equal(verified.status, 200);
      assert.equal(
        (await api("mfa/totp", {}, verified.session, "DELETE")).status,
        401,
      );
      const removalProof = await passwordRecent(verified.session, next);
      assert.equal(removalProof.body.status, "requires_factor");
      assert.equal(
        (
          await api(
            "mfa/totp/verify",
            {
              transactionId: removalProof.body.transactionId,
              code: await nextCode(replacement.body.manualKey),
            },
            verified.session + "; " + removalProof.pending,
          )
        ).status,
        200,
      );
      const removed = await api("mfa/totp", {}, verified.session, "DELETE");
      assert.equal(removed.status, 200);
      assert.equal(removed.body.reloginRequired, true);
      assert.equal((await auth(verified.session)).status, 401);
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) n FROM auth_voluntary_recovery_codes WHERE consumed_at IS NULL",
          )
          .get().n,
        0,
      );
      assert.equal((await login(next)).body.session.assurance, "single");
      assert.equal(key("auth_policy_migrated"), "0");
      assert.throws(() => set("auth_voluntary_totp_started", "0"));
      assert.throws(() =>
        DB.database.exec(
          "INSERT OR REPLACE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_totp_started','0')",
        ),
      );
      DB.database.exec(
        readFileSync(
          new URL(
            "../worker/migration-auth-voluntary-totp.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      assert.equal(key("auth_voluntary_totp_started"), "1");
    } finally {
      DB.close();
      t.mock.timers.reset();
    }
  });
