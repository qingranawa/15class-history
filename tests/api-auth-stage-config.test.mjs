import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

const origin = "https://history.qingran.vip";
const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const isConfigRead = (sql) => /\bmigrated_count\b/.test(sql);
for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " configuration decisions are atomic per call and fresh across stage changes",
    async () => {
      const {
        centralSessionActive,
        passkeyCredentialStage,
        readAuthStageConfiguration,
      } = await import(root + "auth/session-store.js");
      const DB = new IsolatedD1();
      try {
        DB.database.exec(schema);
        let reads = 0;
        const env = {
          DB: {
            prepare(sql) {
              if (isConfigRead(sql)) reads++;
              return DB.prepare(sql);
            },
          },
        };
        const set = (key, value) =>
          DB.database
            .prepare(
              "UPDATE system_config SET config_value=? WHERE config_key=?",
            )
            .run(value, key);
        assert.equal(await centralSessionActive(env), false);
        assert.equal(reads, 1);
        assert.equal((await passkeyCredentialStage(env)).scope, "global");
        assert.equal(reads, 2);
        set("auth_voluntary_passkeys_decision", "synthetic approved stage");
        set("auth_voluntary_passkeys_started", "1");
        set("auth_voluntary_passkeys_enrollment", "open");
        const open = await passkeyCredentialStage(env);
        assert.equal(open.scope, "voluntary");
        assert.equal(open.enrollmentOpen, true);
        set("auth_voluntary_passkeys_enrollment", "closed");
        const closed = await passkeyCredentialStage(env);
        assert.equal(closed.scope, "voluntary");
        assert.equal(closed.enrollmentOpen, false);
        assert.equal(closed.available, true);
        assert.equal(await centralSessionActive(env), true);
        const before = reads;
        // JWT validation supplies these markers in its own atomic user lookup.
        assert.equal(await centralSessionActive(env, "0", "0", "0"), false);
        assert.equal(await centralSessionActive(env, "0", "1", "0"), true);
        assert.equal(reads, before);
        // Full policy must remain authoritative on subsequent calls, not cached.
        set("auth_policy_migrated", "1");
        const full = await readAuthStageConfiguration(env);
        assert.equal(full.passwordPolicy, true);
        assert.equal(full.passkey.scope, "global");
        assert.equal(full.passkey.available, false);
        assert.equal((await passkeyCredentialStage(env)).scope, "global");
        await assert.rejects(
          () =>
            centralSessionActive({
              DB: {
                prepare() {
                  return { first: async () => null };
                },
              },
            }),
          /configuration unavailable/,
        );
      } finally {
        DB.close();
      }
    },
  );
  test(
    root +
      " real login final gate rereads configuration and enforces the current account epoch",
    async () => {
      const { hashPassword } = await import(root + "utils.js");
      const worker = (await import("../worker/src/index.js")).default;
      const pages = (await import("../functions/api/[[path]].js")).onRequest;
      const DB = new IsolatedD1();
      try {
        DB.database.exec(schema);
        const phrase = "synthetic-only ordinary account password";
        const hash = await hashPassword(phrase);
        DB.database
          .prepare(
            "INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-policy','user',?)",
          )
          .run(hash);
        const set = (key, value) =>
          DB.database
            .prepare(
              "UPDATE system_config SET config_value=? WHERE config_key=?",
            )
            .run(value, key);
        set("auth_voluntary_passkeys_decision", "synthetic approved stage");
        set("auth_voluntary_passkeys_started", "1");
        set("auth_voluntary_passkeys_enrollment", "open");
        let reads = 0,
          failFresh = false,
          rotateEpoch = false;
        const wrapped = {
          prepare(sql) {
            const statement = DB.prepare(sql);
            if (isConfigRead(sql)) {
              reads++;
              if (failFresh && reads === 4)
                return { ...statement, first: async () => null };
            }
            if (rotateEpoch && /INSERT INTO auth_sessions\b/i.test(sql)) {
              rotateEpoch = false;
              DB.database.exec(
                "UPDATE users SET session_epoch=session_epoch+1 WHERE id=1",
              );
            }
            return statement;
          },
          batch: (rows) => DB.batch(rows),
        };
        const env = {
          DB: wrapped,
          JWT_SECRET: "synthetic-only",
          CORS_ORIGIN: origin,
        };
        const request = () =>
          new Request(origin + "/api/auth/login", {
            method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({
              username: "synthetic-policy",
              password: phrase,
            }),
          });
        const ctx = {
          waitUntil(p) {
            void p.catch(() => {});
          },
        };
        const login = () =>
          root.includes("worker")
            ? worker.fetch(request(), env, ctx)
            : pages({
                request: request(),
                env,
                params: { path: ["auth", "login"] },
                ...ctx,
              });
        const count = () =>
          DB.database.prepare("SELECT COUNT(*) AS n FROM auth_sessions").get()
            .n;
        // Healthy login reaches the independently fresh final issuance decision.
        const success = await login();
        assert.equal(success.status, 200);
        assert.equal((await success.json()).status, "authenticated");
        assert.equal(reads, 4);
        assert.equal(count(), 1);
        reads = 0;
        failFresh = true;
        // Unavailable final configuration must not be treated as a disabled policy.
        const blocked = await login();
        assert.ok(blocked.status >= 400);
        assert.equal(count(), 1);
        assert.equal(reads, 4);
        reads = 0;
        failFresh = false;
        rotateEpoch = true;
        // A legitimate account change between verification and issuance invalidates
        // the old epoch; no session for that old state may be written.
        const raced = await login();
        assert.ok(raced.status >= 400);
        assert.equal(count(), 1);
      } finally {
        DB.close();
      }
    },
  );
}
