import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

const ORIGIN = "https://history.qingran.vip";
const { chromium } = await import(
  process.env.PASSKEY_TEST_PLAYWRIGHT_MODULE ||
    "../frontend/node_modules/playwright/index.mjs"
);
const centralRoot =
  process.env.PASSKEY_TEST_CENTRAL_DIR || resolve(import.meta.dirname, "..");
const factorsRoot = process.env.PASSKEY_TEST_FACTORS_DIR || centralRoot;
const load = (file) => import(pathToFileURL(resolve(centralRoot, file)).href);
const password = "synthetic-only-not-a-real-password";

for (const root of ["worker/src", "functions/_lib"]) {
  test(`${root} real central policy enforces strong staff sign-in and recent auth for passkey management`, async () => {
    const db = new IsolatedD1();
    const browser = await chromium.launch({
      executablePath: process.env.PASSKEY_TEST_CHROMIUM || undefined,
      headless: true,
    });
    try {
      for (const file of [
        resolve(import.meta.dirname, "../worker/schema.sql"),
        resolve(import.meta.dirname, "../worker/migration-auth-passkeys.sql"),
        resolve(centralRoot, "worker/migration-auth-core.sql"),
        resolve(factorsRoot, "worker/migration-auth-factors.sql"),
      ])
        db.database.exec(readFileSync(file, "utf8"));
      const { hashPassword } = await load(root + "/utils.js");
      db.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role,access_level) VALUES(?,?,?,?,?)",
        )
        .run(
          31,
          "synthetic-staff",
          await hashPassword(password),
          "Reviewer",
          2,
        );
      const { handleLogin } = await load(root + "/routes/auth.js");
      const { handleSessionRoutes } = await load(
        root + "/auth/session-routes.js",
      );
      const dependencies = await Promise.all(
        [
          "session-policy.js",
          "session-store.js",
          "transactions.js",
          "security-events.js",
        ].map((file) => load(root + "/auth/" + file)),
      );
      const { createPasskeyHandler } = await import(
        "../" + root + "/auth/passkeys.js"
      );
      const handler = createPasskeyHandler(Object.assign({}, ...dependencies));
      const env = {
        DB: db,
        JWT_SECRET: "synthetic-only",
        AUTH_UNIFIED_ENABLED: "true",
        AUTH_PASSKEY_ENABLED: "true",
        AUTH_REQUIRE_STAFF_STRONG_AUTH: "false",
      };
      const context = await browser.newContext();
      await context.route("**/*", (route) =>
        route.request().url() === ORIGIN + "/fixture"
          ? route.fulfill({
              status: 200,
              contentType: "text/html",
              body: "<!doctype html><title>Isolated fixture</title>",
            })
          : route.abort(),
      );
      const page = await context.newPage();
      await page.goto(ORIGIN + "/fixture");
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const addAuthenticator = () =>
        cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        });
      const firstAuthenticator = await addAuthenticator();
      const api = async (route, method, data, cookie) => {
        const path = "/api/auth/" + route;
        const request = new Request(ORIGIN + path, {
          method,
          headers: {
            Origin: ORIGIN,
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        });
        const response = await (route === "login"
          ? handleLogin(request, env)
          : route.startsWith("passkeys")
            ? handler(request, env)
            : handleSessionRoutes(request, env, path));
        const body = await response.json();
        const enrollmentCookie = response.headers
          .getSetCookie()
          .find((value) => value.startsWith("__Host-history-auth-enrollment="));
        const sessionCookie = response.headers
          .getSetCookie()
          .find((value) => value.startsWith("__Host-history-session="));
        return {
          status: response.status,
          body,
          cookie: sessionCookie?.split(";")[0],
          enrollmentCookie: enrollmentCookie?.split(";")[0],
          enrollmentCleared: Boolean(enrollmentCookie?.includes("Max-Age=0")),
          secureCookie: Boolean(
            sessionCookie?.includes("Secure") &&
            sessionCookie?.includes("HttpOnly"),
          ),
        };
      };
      const initial = await api("login", "POST", {
        username: "synthetic-staff",
        password,
      });
      assert.equal(initial.body.status, "authenticated");
      assert.equal(initial.secureCookie, true);
      assert.equal(
        (
          await api(
            "passkeys/register/options",
            "POST",
            { name: "First" },
            initial.cookie,
          )
        ).status,
        401,
      );
      const recent = await api(
        "reauth/start",
        "POST",
        { purpose: "credential_change" },
        initial.cookie,
      );
      assert.equal(recent.status, 200);
      assert.equal(
        (
          await api(
            "reauth/verify",
            "POST",
            {
              transactionId: recent.body.transactionId,
              method: "password",
              proof: password,
            },
            initial.cookie,
          )
        ).status,
        200,
      );
      const enrollment = await api(
        "passkeys/register/options",
        "POST",
        { name: "First" },
        initial.cookie,
      );
      assert.equal(enrollment.status, 200, JSON.stringify(enrollment.body));
      const registered = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.create({
              publicKey:
                PublicKeyCredential.parseCreationOptionsFromJSON(options),
            })
          ).toJSON(),
        enrollment.body.options,
      );
      const enrolled = await api(
        "passkeys/register/verify",
        "POST",
        { transactionId: enrollment.body.transactionId, response: registered },
        initial.cookie,
      );
      assert.equal(enrolled.status, 201, JSON.stringify(enrolled.body));
      env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "true";
      assert.equal(
        (await api("login", "POST", { username: "synthetic-staff", password }))
          .status,
        403,
      );
      const login = await api("passkeys/login/options", "POST", {});
      const assertion = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(options),
            })
          ).toJSON(),
        login.body.options,
      );
      const authenticated = await api("passkeys/login/verify", "POST", {
        transactionId: login.body.transactionId,
        response: assertion,
      });
      assert.equal(
        authenticated.body.status,
        "authenticated",
        JSON.stringify(authenticated.body),
      );
      assert.equal(authenticated.body.user.id, 31);
      assert.equal(authenticated.body.user.role, "Reviewer");
      // The stored access level remains 2, but this synthetic staff account
      // has no verified roster binding. The established identity policy
      // exposes effective access level 0 without changing its stored role.
      assert.equal(authenticated.body.user.accessLevel, 0);
      assert.equal(
        db.database.prepare("SELECT access_level FROM users WHERE id=31").get()
          .access_level,
        2,
      );
      assert.equal(authenticated.body.session.assurance, "phishing_resistant");
      assert.equal(authenticated.secureCookie, true);
      assert.equal(
        (
          await api("passkeys/login/verify", "POST", {
            transactionId: login.body.transactionId,
            response: assertion,
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + enrolled.body.item.id,
            "DELETE",
            undefined,
            authenticated.cookie,
          )
        ).status,
        401,
      );
      // The optional stage uses the real native UV ceremony and retains the
      // existing staff assurance and independent high-risk proof boundaries.
      for (const file of [
        "migration-auth-recent-grants.sql",
        "migration-auth-recent-grant-guards.sql",
      ]) {
        db.database.exec(
          readFileSync(resolve(centralRoot, "worker", file), "utf8"),
        );
      }
      const enableRecent = db.database.prepare(
        "UPDATE system_config SET config_value=? WHERE config_key='auth_recent_verification_enabled'",
      );
      enableRecent.run("1");
      const scopedStart = await api(
        "reauth/start",
        "POST",
        { purpose: "account_metadata" },
        authenticated.cookie,
      );
      assert.equal(scopedStart.status, 200);
      assert.deepEqual(scopedStart.body.methods, ["passkey"]);
      const scoped = await api(
        "passkeys/reauth/options",
        "POST",
        { purpose: "account_metadata" },
        authenticated.cookie,
      );
      assert.equal(scoped.status, 200);
      const scopedProof = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(options),
            })
          ).toJSON(),
        scoped.body.options,
      );
      const confirmed = await api(
        "passkeys/reauth/verify",
        "POST",
        { transactionId: scoped.body.transactionId, response: scopedProof },
        authenticated.cookie,
      );
      assert.equal(confirmed.status, 200);
      assert.equal(
        confirmed.body.recentVerification.assurance,
        "phishing_resistant",
      );
      assert.equal(
        confirmed.body.recentVerification.expiresAt -
          confirmed.body.recentVerification.verifiedAt,
        900,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + enrolled.body.item.id,
            "PUT",
            { name: "Staff metadata rename" },
            authenticated.cookie,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await api(
            "passkeys/register/options",
            "POST",
            { name: "Independent registration" },
            authenticated.cookie,
          )
        ).status,
        401,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + enrolled.body.item.id,
            "DELETE",
            undefined,
            authenticated.cookie,
          )
        ).status,
        401,
      );
      assert.equal(
        (await api("recent-verification/end", "POST", {}, authenticated.cookie))
          .status,
        200,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + enrolled.body.item.id,
            "PUT",
            { name: "After ending" },
            authenticated.cookie,
          )
        ).status,
        401,
      );
      enableRecent.run("0");
      assert.equal(
        (
          await api(
            "recent-verification",
            "GET",
            undefined,
            authenticated.cookie,
          )
        ).body.available,
        false,
      );
      const step = await api(
        "passkeys/reauth/options",
        "POST",
        { purpose: "credential_change" },
        authenticated.cookie,
      );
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
            authenticated.cookie,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await api(
            "passkeys/" + enrolled.body.item.id,
            "DELETE",
            undefined,
            authenticated.cookie,
          )
        ).status,
        409,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT COUNT(*) AS total FROM auth_passkeys WHERE user_id=31 AND revoked_at IS NULL",
          )
          .get().total,
        1,
      );
      assert.equal(
        (await api("passkeys", "GET", undefined, authenticated.cookie)).body
          .items.length,
        1,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT COUNT(*) AS total FROM auth_sessions WHERE user_id=31",
          )
          .get().total,
        2,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT config_value FROM system_config WHERE config_key='auth_policy_migrated'",
          )
          .get().config_value,
        "1",
      );
      // First-time staff enrollment is confined to its short-lived proof and never issues a business session.
      db.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role,access_level) VALUES(?,?,?,?,?)",
        )
        .run(
          32,
          "synthetic-new-staff",
          await hashPassword(password),
          "Reviewer",
          2,
        );
      env.AUTH_STAFF_ENROLLMENT_ALLOWED = "true";
      const restricted = await api("login", "POST", {
        username: "synthetic-new-staff",
        password,
      });
      assert.equal(
        restricted.body.status,
        "requires_enrollment",
        JSON.stringify(restricted.body),
      );
      assert.equal(restricted.cookie, undefined);
      assert.ok(restricted.enrollmentCookie);
      assert.equal(
        (await api("passkeys", "GET", undefined, restricted.enrollmentCookie))
          .status,
        401,
      );
      const enrollmentTransactionId = restricted.body.transactionId;
      assert.equal(
        (
          await api("passkeys/register/options", "POST", {
            name: "First staff key",
            enrollmentTransactionId,
          })
        ).status,
        401,
      );
      await cdp.send("WebAuthn.removeVirtualAuthenticator", {
        authenticatorId: firstAuthenticator.authenticatorId,
      });
      await addAuthenticator();
      const limitedOptions = await api(
        "passkeys/register/options",
        "POST",
        { name: "First staff key", enrollmentTransactionId },
        restricted.enrollmentCookie,
      );
      assert.equal(
        limitedOptions.status,
        200,
        JSON.stringify(limitedOptions.body),
      );
      const limitedCredential = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.create({
              publicKey:
                PublicKeyCredential.parseCreationOptionsFromJSON(options),
            })
          ).toJSON(),
        limitedOptions.body.options,
      );
      const limitedResult = await api(
        "passkeys/register/verify",
        "POST",
        {
          transactionId: limitedOptions.body.transactionId,
          response: limitedCredential,
          enrollmentTransactionId,
        },
        restricted.enrollmentCookie,
      );
      assert.equal(
        limitedResult.status,
        201,
        JSON.stringify(limitedResult.body),
      );
      assert.equal(limitedResult.cookie, undefined);
      assert.equal(limitedResult.enrollmentCleared, true);
      assert.equal(
        db.database
          .prepare(
            "SELECT COUNT(*) AS total FROM auth_sessions WHERE user_id=32",
          )
          .get().total,
        0,
      );
      assert.equal(
        (
          await api(
            "passkeys/register/options",
            "POST",
            { name: "Extra", enrollmentTransactionId },
            restricted.enrollmentCookie,
          )
        ).status,
        401,
      );
      const secondLogin = await api("passkeys/login/options", "POST", {});
      const secondAssertion = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(options),
            })
          ).toJSON(),
        secondLogin.body.options,
      );
      const secondAuth = await api("passkeys/login/verify", "POST", {
        transactionId: secondLogin.body.transactionId,
        response: secondAssertion,
      });
      assert.equal(secondAuth.body.status, "authenticated");
      assert.equal(secondAuth.body.user.id, 32);
      assert.equal(secondAuth.secureCookie, true);
    } finally {
      await browser.close();
      db.close();
    }
  });
}
