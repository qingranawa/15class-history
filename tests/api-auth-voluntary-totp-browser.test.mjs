import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generate } from "otplib";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
const ORIGIN = "https://history.qingran.vip";
const { chromium } = await import(
  process.env.PASSKEY_TEST_PLAYWRIGHT_MODULE ||
    "../frontend/node_modules/playwright/index.mjs"
);
for (const root of ["../worker/src/", "../functions/_lib/"])
  test(`${root} actual voluntary UV passkeys coexist with mandatory account TOTP; staff recovery alternative protected`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    const DB = new IsolatedD1();
    const browser = await chromium.launch({
      executablePath: process.env.PASSKEY_TEST_CHROMIUM || undefined,
      headless: true,
    });
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const { hashPassword } = await import(root + "utils.js");
      const { handleLogin } = await import(root + "routes/auth.js");
      const { handleSessionRoutes } = await import(
        root + "auth/session-routes.js"
      );
      const { handlePasskeyRoute } = await import(root + "auth/passkeys.js");
      const { handleAuthFactors } = await import(root + "auth/factors.js");
      const { withAuth } = await import(root + "middleware.js");
      const password = "synthetic-isolated-passkey-and-totp";
      const hash = await hashPassword(password);
      DB.database
        .prepare(
          "INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-ordinary','user',?),(2,'synthetic-staff','Reviewer',?)",
        )
        .run(hash, hash);
      for (const stage of ["passkeys", "totp"]) {
        const set = DB.database.prepare(
          "UPDATE system_config SET config_value=? WHERE config_key=?",
        );
        set.run("synthetic-approved", "auth_voluntary_" + stage + "_decision");
        set.run("1", "auth_voluntary_" + stage + "_started");
        set.run("open", "auth_voluntary_" + stage + "_enrollment");
      }
      const env = {
        DB,
        JWT_SECRET: "synthetic-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_PASSKEY_ENABLED: "false",
        AUTH_TOTP_ENABLED: "false",
        AUTH_FACTORS_KEY: "cd".repeat(32),
      };
      function cookie(res, name) {
        return res.headers
          .getSetCookie()
          .find((v) => v.startsWith(name + "="))
          ?.split(";")[0];
      }
      async function api(route, body = {}, session, method = "POST") {
        const path = "/api/auth/" + route;
        const req = new Request(ORIGIN + path, {
          method,
          headers: {
            Origin: ORIGIN,
            "Content-Type": "application/json",
            ...(session ? { Cookie: session } : {}),
          },
          ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
        });
        const res = await (route === "login"
          ? handleLogin(req, env)
          : route.startsWith("passkeys")
            ? handlePasskeyRoute(req, env)
            : route.startsWith("mfa/")
              ? handleAuthFactors(req, env, path)
              : handleSessionRoutes(req, env, path));
        return {
          status: res.status,
          body: await res.json(),
          session: cookie(res, "__Host-history-session"),
          pending: cookie(res, "__Host-history-auth-pending"),
        };
      }
      async function browserFixture() {
        const context = await browser.newContext();
        await context.route("**/*", (route) =>
          route.request().url() === ORIGIN + "/fixture"
            ? route.fulfill({
                contentType: "text/html",
                body: "<!doctype html><title>Isolated fixture</title>",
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
        return { context, page };
      }
      const nextCode = async (secret) => {
        t.mock.timers.tick(31000);
        return generate({ secret });
      };
      async function recentPassword(session, secret) {
        const started = await api(
          "reauth/start",
          { purpose: "credential_change" },
          session,
        );
        assert.equal(started.status, 200);
        const proof = await api(
          "reauth/verify",
          {
            transactionId: started.body.transactionId,
            method: "password",
            proof: password,
          },
          session,
        );
        if (secret) {
          assert.equal(proof.body.status, "requires_factor");
          return api(
            "mfa/totp/verify",
            {
              transactionId: proof.body.transactionId,
              code: await nextCode(secret),
            },
            session + "; " + proof.pending,
          );
        }
        return proof;
      }
      async function keyProof(page, session = null) {
        const start = await api(
          session ? "passkeys/reauth/options" : "passkeys/login/options",
          session ? { purpose: "credential_change" } : {},
          session ?? undefined,
        );
        assert.equal(start.status, 200);
        const proof = await page.evaluate(
          async (o) =>
            (
              await navigator.credentials.get({
                publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o),
              })
            ).toJSON(),
          start.body.options,
        );
        return api(
          session ? "passkeys/reauth/verify" : "passkeys/login/verify",
          { transactionId: start.body.transactionId, response: proof },
          session ?? undefined,
        );
      }
      async function register(page, session) {
        assert.equal((await recentPassword(session)).status, 200);
        const tx = await api(
          "passkeys/register/options",
          { name: "synthetic virtual key" },
          session,
        );
        assert.equal(tx.status, 200);
        const response = await page.evaluate(
          async (o) =>
            (
              await navigator.credentials.create({
                publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o),
              })
            ).toJSON(),
          tx.body.options,
        );
        const enrolled = await api(
          "passkeys/register/verify",
          { transactionId: tx.body.transactionId, response },
          session,
        );
        assert.equal(enrolled.status, 201);
        return enrolled.body.item.id;
      }
      async function enroll(session) {
        const setup = await api("mfa/totp/setup", {}, session);
        assert.equal(setup.status, 200);
        const enable = await api(
          "mfa/totp/enable",
          {
            transactionId: setup.body.transactionId,
            code: await generate({ secret: setup.body.manualKey }),
          },
          session,
        );
        assert.equal(enable.status, 200);
        assert.equal(enable.body.reloginRequired, true);
        return setup.body.manualKey;
      }
      const ordinaryBrowser = await browserFixture();
      const old = await api("login", {
        username: "synthetic-ordinary",
        password,
      });
      const id = await register(ordinaryBrowser.page, old.session);
      const secret = await enroll(old.session);
      const uv = await keyProof(ordinaryBrowser.page);
      assert.equal(uv.status, 200);
      assert.equal(uv.body.session.assurance, "phishing_resistant");
      assert.deepEqual(uv.body.session.methods, ["voluntary_passkey"]);
      assert.equal(
        (
          await withAuth(
            new Request(ORIGIN + "/api/auth/me", {
              headers: { Cookie: uv.session },
            }),
            env,
          )
        ).user.id,
        1,
      );
      const pending = await api("login", {
        username: "synthetic-ordinary",
        password,
      });
      assert.equal(pending.body.status, "requires_factor");
      assert.ok(!pending.session);
      const multi = await api(
        "mfa/totp/verify",
        {
          transactionId: pending.body.transactionId,
          code: await nextCode(secret),
        },
        pending.pending,
      );
      assert.equal(multi.body.session.assurance, "multi");
      // Password and authenticator confirmation may remove the last voluntary passkey; TOTP remains required.
      assert.equal((await recentPassword(multi.session, secret)).status, 200);
      assert.equal(
        (await api("passkeys/" + id, {}, multi.session, "DELETE")).status,
        200,
      );
      assert.equal(
        (await api("login", { username: "synthetic-ordinary", password })).body
          .status,
        "requires_factor",
      );
      // Staff has no online recovery code flow, so the verified passkey alternative must be retained.
      const staffBrowser = await browserFixture();
      const staff = await api("login", {
        username: "synthetic-staff",
        password,
      });
      const staffId = await register(staffBrowser.page, staff.session);
      assert.equal(
        (await api("mfa/totp/setup", {}, staff.session)).status,
        403,
      );
      assert.equal(
        (await keyProof(staffBrowser.page, staff.session)).status,
        200,
      );
      const staffSecret = await enroll(staff.session);
      const staffPending = await api("login", {
        username: "synthetic-staff",
        password,
      });
      assert.deepEqual(staffPending.body.methods, ["totp"]);
      const staffMulti = await api(
        "mfa/totp/verify",
        {
          transactionId: staffPending.body.transactionId,
          code: await nextCode(staffSecret),
        },
        staffPending.pending,
      );
      assert.equal(staffMulti.body.session.assurance, "multi");
      assert.equal(
        (await recentPassword(staffMulti.session, staffSecret)).status,
        200,
      );
      assert.equal(
        (await api("passkeys/" + staffId, {}, staffMulti.session, "DELETE"))
          .status,
        409,
      );
      const staffUv = await keyProof(staffBrowser.page);
      assert.equal(staffUv.body.session.assurance, "phishing_resistant");
      assert.equal(
        (await keyProof(staffBrowser.page, staffUv.session)).status,
        200,
      );
      assert.equal(
        (await api("mfa/totp", {}, staffUv.session, "DELETE")).status,
        200,
      );
      assert.equal(
        (await api("login", { username: "synthetic-staff", password })).body
          .session.assurance,
        "single",
      );
      assert.equal((await keyProof(staffBrowser.page)).status, 200);
      assert.equal(
        DB.database
          .prepare(
            "SELECT config_value FROM system_config WHERE config_key='auth_policy_migrated'",
          )
          .get().config_value,
        "0",
      );
      await ordinaryBrowser.context.close();
      await staffBrowser.context.close();
    } finally {
      await browser.close();
      DB.close();
      t.mock.timers.reset();
    }
  });
