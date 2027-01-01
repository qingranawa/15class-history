import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
const ORIGIN = "https://history.qingran.vip";
const { chromium } = await import(
  process.env.PASSKEY_TEST_PLAYWRIGHT_MODULE ||
    "../frontend/node_modules/playwright/index.mjs"
);
for (const root of ["../worker/src/", "../functions/_lib/"])
  test(`${root} voluntary real WebAuthn, ordinary password continuity, pause and revoke`, async () => {
    const DB = new IsolatedD1();
    const browser = await chromium.launch({
      executablePath: process.env.PASSKEY_TEST_CHROMIUM || undefined,
      headless: true,
    });
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const { hashPassword, passwordHashNeedsUpgrade } = await import(
        root + "utils.js"
      );
      const { handleLogin, handleRegister, handleChangePassword } =
        await import(root + "routes/auth.js");
      const { handleSessionRoutes } = await import(
        root + "auth/session-routes.js"
      );
      const { handlePasskeyRoute } = await import(root + "auth/passkeys.js");
      const { withAuth } = await import(root + "middleware.js");
      const old = "synthetic-old-password-acceptance",
        next = "synthetic-new-password-acceptance";
      const initialHash = await hashPassword(old);
      DB.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role) VALUES(31,'synthetic-voluntary',?,'user')",
        )
        .run(initialHash);
      const get = (key) =>
        DB.database
          .prepare("SELECT config_value FROM system_config WHERE config_key=?")
          .get(key)?.config_value;
      const set = (key, value) =>
        DB.database
          .prepare("UPDATE system_config SET config_value=? WHERE config_key=?")
          .run(value, key);
      const env = {
        DB,
        JWT_SECRET: "isolated-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_PASSKEY_ENABLED: "false",
        AUTH_PASSWORD_KDF_APPROVED: "true",
        PASSWORD_KDF: {
          getByName() {
            throw Error("voluntary stage must not upgrade legacy credential");
          },
        },
      };
      const context = await browser.newContext();
      await context.route("**/*", (route) =>
        route.request().url() === ORIGIN + "/fixture"
          ? route.fulfill({
              body: "<!doctype html><title>Synthetic fixture</title>",
              contentType: "text/html",
            })
          : route.abort(),
      );
      const page = await context.newPage();
      await page.goto(ORIGIN + "/fixture");
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      async function api(route, method = "POST", body = {}, cookie) {
        const path = "/api/auth/" + route;
        const request = new Request(ORIGIN + path, {
          method,
          headers: {
            Origin: ORIGIN,
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
        });
        const response = await (route === "login"
          ? handleLogin(request, env)
          : route === "register"
            ? handleRegister(request, env)
            : route === "password"
              ? handleChangePassword(request, env)
              : route.startsWith("passkeys")
                ? handlePasskeyRoute(request, env)
                : handleSessionRoutes(request, env, path));
        return {
          status: response.status,
          body: await response.json(),
          cookie: response.headers
            .getSetCookie()
            .find((x) => x.startsWith("__Host-history-session="))
            ?.split(";")[0],
        };
      }
      const login = (password) =>
        api("login", "POST", { username: "synthetic-voluntary", password });
      const auth = (cookie) =>
        withAuth(
          new Request(ORIGIN + "/api/auth/me", { headers: { Cookie: cookie } }),
          env,
        );
      async function recent(cookie, password) {
        const started = await api(
          "reauth/start",
          "POST",
          { purpose: "credential_change" },
          cookie,
        );
        assert.equal(started.status, 200);
        assert.ok(started.body.methods.includes("password"));
        const verified = await api(
          "reauth/verify",
          "POST",
          {
            transactionId: started.body.transactionId,
            method: "password",
            proof: password,
          },
          cookie,
        );
        assert.equal(verified.status, 200);
      }
      const before = await api("capabilities", "GET");
      assert.equal(before.body.passkey, false);
      assert.equal(before.body.unifiedAuth, false);
      assert.ok((await login(old)).body.token);
      assert.equal(get("auth_policy_migrated"), "0");
      set("auth_voluntary_passkeys_decision", "synthetic-approval");
      set("auth_voluntary_passkeys_started", "1");
      set("auth_voluntary_passkeys_enrollment", "open");
      const active = await api("capabilities", "GET");
      assert.equal(active.body.passkey, true);
      assert.equal(active.body.passkeyRegistration, true);
      assert.equal(active.body.passwordWriteEnabled, true);
      assert.equal(active.body.passwordMinLength, 6);
      assert.equal(active.body.totp, false);
      assert.equal(active.body.emailOtp, false);
      const passwordLogin = await login(old);
      assert.equal(passwordLogin.status, 200);
      assert.equal(passwordLogin.body.session.assurance, "single");
      assert.ok(passwordLogin.cookie);
      assert.equal(
        DB.database.prepare("SELECT password_hash FROM users WHERE id=31").get()
          .password_hash,
        initialHash,
      );
      assert.equal(
        (
          await api("register", "POST", {
            username: "synthetic-new-user",
            password: "synthetic-ordinary-registration",
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await api(
            "password",
            "PUT",
            { currentPassword: old, newPassword: next },
            passwordLogin.cookie,
          )
        ).status,
        401,
      );
      await recent(passwordLogin.cookie, old);
      const changed = await api(
        "password",
        "PUT",
        { currentPassword: old, newPassword: next },
        passwordLogin.cookie,
      );
      assert.equal(changed.status, 200);
      assert.ok(changed.cookie);
      assert.ok(
        passwordHashNeedsUpgrade(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=31")
            .get().password_hash,
        ),
      );
      assert.equal((await auth(passwordLogin.cookie)).status, 401);
      const ordinary = await login(next);
      assert.equal(ordinary.body.session.assurance, "single");
      assert.equal(
        (
          await api(
            "passkeys/register/options",
            "POST",
            { name: "synthetic" },
            ordinary.cookie,
          )
        ).status,
        401,
      );
      await recent(ordinary.cookie, next);
      const registration = await api(
        "passkeys/register/options",
        "POST",
        { name: "synthetic virtual key" },
        ordinary.cookie,
      );
      assert.equal(registration.status, 200);
      const attestation = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.create({
              publicKey:
                PublicKeyCredential.parseCreationOptionsFromJSON(options),
            })
          ).toJSON(),
        registration.body.options,
      );
      const registered = await api(
        "passkeys/register/verify",
        "POST",
        {
          transactionId: registration.body.transactionId,
          response: attestation,
        },
        ordinary.cookie,
      );
      assert.equal(registered.status, 201, JSON.stringify(registered.body));
      assert.equal(
        DB.database
          .prepare("SELECT COUNT(*) AS n FROM auth_voluntary_passkeys")
          .get().n,
        1,
      );
      assert.equal(
        DB.database.prepare("SELECT COUNT(*) AS n FROM auth_passkeys").get().n,
        0,
      );
      assert.equal(get("auth_policy_migrated"), "0");
      async function keyLogin() {
        const start = await api("passkeys/login/options", "POST", {});
        assert.equal(start.status, 200);
        const assertion = await page.evaluate(
          async (options) =>
            (
              await navigator.credentials.get({
                publicKey:
                  PublicKeyCredential.parseRequestOptionsFromJSON(options),
              })
            ).toJSON(),
          start.body.options,
        );
        return api("passkeys/login/verify", "POST", {
          transactionId: start.body.transactionId,
          response: assertion,
        });
      }
      const key = await keyLogin();
      assert.equal(key.body.session.assurance, "phishing_resistant");
      assert.deepEqual(key.body.session.methods, ["voluntary_passkey"]);
      assert.equal((await login(next)).body.session.assurance, "single");
      set("auth_voluntary_passkeys_enrollment", "closed");
      const paused = await api("capabilities", "GET");
      assert.equal(paused.body.passkey, true);
      assert.equal(paused.body.passkeyRegistration, false);
      assert.equal(paused.body.passwordWriteEnabled, true);
      assert.equal(
        (
          await api(
            "passkeys/register/options",
            "POST",
            { name: "closed" },
            ordinary.cookie,
          )
        ).status,
        403,
      );
      assert.equal(
        (await api("passkeys", "GET", undefined, key.cookie)).body.items.length,
        1,
      );
      assert.equal((await keyLogin()).status, 200);
      const step = await api(
        "passkeys/reauth/options",
        "POST",
        { purpose: "credential_change" },
        key.cookie,
      );
      assert.equal(step.status, 200);
      const proof = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(options),
            })
          ).toJSON(),
        step.body.options,
      );
      assert.equal(
        (
          await api(
            "passkeys/reauth/verify",
            "POST",
            { transactionId: step.body.transactionId, response: proof },
            key.cookie,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + registered.body.item.id,
            "DELETE",
            {},
            key.cookie,
          )
        ).status,
        409,
      );
      await recent(ordinary.cookie, next);
      const revoked = await api(
        "passkeys/" + registered.body.item.id,
        "DELETE",
        {},
        ordinary.cookie,
      );
      assert.equal(revoked.status, 200);
      assert.equal(revoked.body.sessionRevoked, true);
      assert.equal((await auth(key.cookie)).status, 401);
      assert.equal((await keyLogin()).status, 401);
      assert.equal((await login(next)).body.session.assurance, "single");
      assert.equal(get("auth_policy_migrated"), "0");
      assert.throws(() => set("auth_voluntary_passkeys_started", "0"));
      assert.equal(get("auth_voluntary_passkeys_started"), "1");
      assert.throws(() =>
        DB.database.exec(
          "INSERT OR REPLACE INTO system_config(config_key,config_value) VALUES ('auth_voluntary_passkeys_started','0')",
        ),
      );
      DB.database.exec(
        readFileSync(
          new URL(
            "../worker/migration-auth-voluntary-passkeys.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      assert.equal(get("auth_voluntary_passkeys_started"), "1");
    } finally {
      await browser.close();
      DB.close();
    }
  });
