import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

// This is an isolated HTTPS-origin fixture intercepted locally; no requests reach production.
const ORIGIN = "https://history.qingran.vip";
const modulePath =
  process.env.PASSKEY_TEST_PLAYWRIGHT_MODULE ||
  "../frontend/node_modules/playwright/index.mjs";
const { chromium } = await import(modulePath);
const base = new URL("../worker/schema.sql", import.meta.url);
const migration = new URL(
  "../worker/migration-auth-passkeys.sql",
  import.meta.url,
);

for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(`${root} real Chromium virtual resident key register, authenticate and revoke`, async () => {
    const db = new IsolatedD1({ aggregateChanges: true });
    const browser = await chromium.launch({
      executablePath: process.env.PASSKEY_TEST_CHROMIUM || undefined,
      headless: true,
    });
    try {
      db.database.exec(readFileSync(base, "utf8"));
      db.database.exec(readFileSync(migration, "utf8"));
      db.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES(31,'synthetic-account','test-only')",
      );
      const transactions = new Map();
      const actor = {
        user: { id: 31, username: "synthetic-account" },
        session: { id: "synthetic-session" },
      };
      const events = [];
      const readTransaction = (binding) => {
        const row = transactions.get(binding.transactionId);
        return row &&
          ["userId", "sessionId", "purpose", "method"].every(
            (key) => row[key] === binding[key],
          )
          ? row
          : null;
      };
      const { createPasskeyHandler } = await import(root + "passkeys.js");
      const handler = createPasskeyHandler({
        interactivePolicyPermits: async () => true,
        readInteractiveSession: async () => actor,
        requireRecentAuthentication: async () => actor,
        createAuthTransaction: async (_, input) => {
          const transactionId = randomUUID();
          transactions.set(transactionId, input);
          return {
            transactionId,
            expiresAt: Math.floor(Date.now() / 1000) + 120,
          };
        },
        getAuthTransaction: async (_, binding) => readTransaction(binding),
        consumeAuthTransaction: async (_, binding) => {
          const row = readTransaction(binding);
          if (row) transactions.delete(binding.transactionId);
          return row;
        },
        completeVerifiedAuthentication: async (_, __, result) => {
          // Only verify the delegation contract here: the real central session policy
          // is separately exercised by the integrated authentication test.
          assert.equal(result.userId, 31);
          assert.equal(result.userVerified, true);
          assert.equal(result.method, "passkey");
          assert.ok(result.credentialId);
          return Response.json({ status: "authenticated" });
        },
        canRevokeAuthenticationMethod: async () => true,
        recordSecurityEvent: async (_, event) => events.push(event.type),
      });
      const env = { DB: db, AUTH_PASSKEY_ENABLED: "true" };
      const context = await browser.newContext();
      await context.route("**/*", async (route) => {
        if (route.request().url() === ORIGIN + "/fixture") {
          return route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><title>Isolated passkey fixture</title>",
          });
        }
        return route.abort();
      });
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
      const api = async (path, method, data) => {
        const response = await handler(
          new Request(ORIGIN + "/api/auth/passkeys" + path, {
            method,
            headers: { Origin: ORIGIN, "Content-Type": "application/json" },
            ...(data === undefined ? {} : { body: JSON.stringify(data) }),
          }),
          env,
        );
        return { status: response.status, body: await response.json() };
      };
      let current;
      for (const name of ["Device one", "Device two"]) {
        if (current)
          await cdp.send("WebAuthn.removeVirtualAuthenticator", {
            authenticatorId: current.authenticatorId,
          });
        current = await addAuthenticator();
        const options = await api("/register/options", "POST", { name });
        assert.equal(options.status, 200);
        const credential = await page.evaluate(
          async (options) =>
            (
              await navigator.credentials.create({
                publicKey:
                  PublicKeyCredential.parseCreationOptionsFromJSON(options),
              })
            ).toJSON(),
          options.body.options,
        );
        const verification = await api("/register/verify", "POST", {
          transactionId: options.body.transactionId,
          response: credential,
        });
        assert.equal(
          verification.status,
          201,
          JSON.stringify(verification.body),
        );
      }
      const list = await api("", "GET");
      assert.equal(list.body.items.length, 2);
      const options = await api("/login/options", "POST", {});
      assert.equal(options.status, 200);
      const credential = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(options),
            })
          ).toJSON(),
        options.body.options,
      );
      const verification = await api("/login/verify", "POST", {
        transactionId: options.body.transactionId,
        response: credential,
      });
      assert.equal(verification.body.status, "authenticated");
      assert.equal(
        (
          await api("/login/verify", "POST", {
            transactionId: options.body.transactionId,
            response: credential,
          })
        ).status,
        401,
      );
      assert.equal(
        (await api("/" + list.body.items[0].id, "PUT", { name: "Renamed" }))
          .status,
        200,
      );
      assert.equal(
        (await api("/" + list.body.items[0].id, "DELETE")).status,
        200,
      );
      assert.equal((await api("", "GET")).body.items.length, 1);
      assert.deepEqual(events, [
        "passkey_registered",
        "passkey_registered",
        "passkey_renamed",
        "passkey_revoked",
      ]);
      // Emulate an anomalous storage response in the otherwise normal, synthetic
      // registration path; a malformed result must not be reported as success.
      const prepare = db.prepare.bind(db);
      db.prepare = (sql) => {
        const statement = prepare(sql);
        if (!sql.includes("INSERT INTO auth_passkeys (id,user_id"))
          return statement;
        const bind = statement.bind;
        statement.bind = (...values) => {
          const bound = bind(...values);
          const all = bound.all;
          bound.all = async () => {
            const actual = await all();
            assert.equal(actual.results.length, 1);
            return { ...actual, results: null };
          };
          return bound;
        };
        return statement;
      };
      await cdp.send("WebAuthn.removeVirtualAuthenticator", {
        authenticatorId: current.authenticatorId,
      });
      current = await addAuthenticator();
      const anomalousOptions = await api("/register/options", "POST", {
        name: "Synthetic storage response",
      });
      assert.equal(anomalousOptions.status, 200);
      const anomalousCredential = await page.evaluate(
        async (options) =>
          (
            await navigator.credentials.create({
              publicKey:
                PublicKeyCredential.parseCreationOptionsFromJSON(options),
            })
          ).toJSON(),
        anomalousOptions.body.options,
      );
      const anomalous = await api("/register/verify", "POST", {
        transactionId: anomalousOptions.body.transactionId,
        response: anomalousCredential,
      });
      assert.equal(anomalous.status, 500);
      assert.equal(anomalous.body.code, "PASSKEY_REGISTRATION_RESULT_INVALID");
      assert.equal(
        events.filter((event) => event === "passkey_registered").length,
        2,
      );
    } finally {
      await browser.close();
      db.close();
    }
  });
}
