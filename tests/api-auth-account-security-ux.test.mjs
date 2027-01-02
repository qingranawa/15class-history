import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const primary = "https://history.qingran.vip";
const alias = "https://history.qing-ran.cn";
const edge =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36 Edg/123.0.0.0";
const safari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " account devices and security activity are recorded, private and paginated",
    async () => {
      const DB = new IsolatedD1();
      try {
        DB.database.exec(schema);
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-one','fixture'),(2,'synthetic-two','fixture')",
        );
        const env = { DB, AUTH_UNIFIED_ENABLED: "true" };
        const { createInteractiveSession } = await import(
          root + "auth/session-store.js"
        );
        const { recordSecurityEvent } = await import(
          root + "auth/security-events.js"
        );
        const { handleSessionRoutes } = await import(
          root + "auth/session-routes.js"
        );
        const issue = (userId, userAgent) =>
          createInteractiveSession(
            env,
            new Request(primary + "/api/auth/login", {
              method: "POST",
              headers: {
                Origin: primary,
                ...(userAgent ? { "User-Agent": userAgent } : {}),
              },
            }),
            {
              userId,
              sessionEpoch: 0,
              methods: ["password"],
              assurance: "single",
            },
          );
        const current = await issue(1, edge);
        const old = await issue(1);
        const other = await issue(2, safari);
        assert.equal(current.session.deviceLabel, "Windows · Edge");
        assert.equal(old.session.deviceLabel, null);
        assert.equal(other.session.deviceLabel, "iOS · Safari");
        await recordSecurityEvent(env, {
          userId: 1,
          type: "reauthenticated",
          method: "password",
          sessionId: current.session.id,
        });
        await recordSecurityEvent(env, {
          userId: 1,
          type: "enrollment_started",
          method: "passkey",
        });
        await recordSecurityEvent(env, {
          userId: 1,
          type: "unclassified_fixture",
        });
        const req = (path, url = primary) =>
          new Request(url + path, {
            headers: { Cookie: current.cookie.split(";")[0] },
          });
        const list = await handleSessionRoutes(
          req("/api/auth/sessions"),
          env,
          "/api/auth/sessions",
        );
        const sessions = (await list.json()).items;
        assert.equal(sessions.length, 2);
        assert.deepEqual(
          sessions.map((x) => x.deviceLabel).sort(),
          [null, "Windows · Edge"].sort(),
        );
        assert.equal(sessions.filter((x) => x.current).length, 1);
        let cursor = null,
          all = [];
        for (let i = 0; i < 4; i++) {
          const path = "/api/auth/security-events";
          const p =
            path +
            "?limit=2" +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
          const response = await handleSessionRoutes(req(p), env, path);
          assert.equal(response.status, 200);
          const page = await response.json();
          assert.ok(page.items.length <= 2);
          all.push(...page.items);
          cursor = page.nextCursor;
          if (!cursor) break;
        }
        assert.equal(all.length, 5);
        assert.equal(new Set(all.map((x) => x.id)).size, 5);
        assert.equal(
          all.some((x) => x.deviceLabel === "iOS · Safari"),
          false,
        );
        const sessionCreated = all.find(
          (x) =>
            x.kind === "session_created" && x.deviceLabel === "Windows · Edge",
        );
        assert.deepEqual(sessionCreated.methods, ["password"]);
        assert.equal(sessionCreated.result, "success");
        assert.equal(
          all.find((x) => x.kind === "reauthenticated").method,
          "password",
        );
        assert.equal(
          all.find((x) => x.kind === "enrollment_started").result,
          "pending",
        );
        assert.equal(
          all.find((x) => x.kind === "unclassified_fixture").result,
          "recorded",
        );
        assert.equal(
          all.find((x) => x.kind === "unclassified_fixture").deviceLabel,
          null,
        );
      } finally {
        DB.close();
      }
    },
  );
  test(
    root +
      " recoverable recent proof is structured only for a valid session and RP methods are honest",
    async () => {
      const DB = new IsolatedD1();
      try {
        DB.database.exec(schema);
        DB.database.exec(
          "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-one','fixture')",
        );
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "true",
          AUTH_PASSKEY_ENABLED: "true",
          JWT_SECRET: "synthetic-test-only",
        };
        const { createInteractiveSession } = await import(
          root + "auth/session-store.js"
        );
        const { handleSessionRoutes } = await import(
          root + "auth/session-routes.js"
        );
        const { handleChangePassword, handleUnbindRosterIdentity } =
          await import(root + "routes/auth.js");
        const issued = await createInteractiveSession(
          env,
          new Request(primary + "/api/auth/login", {
            method: "POST",
            headers: { Origin: primary },
          }),
          {
            userId: 1,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          },
        );
        const cookie = issued.cookie.split(";")[0];
        const request = (
          path,
          method,
          body,
          origin = primary,
          includeCookie = true,
        ) =>
          new Request(origin + path, {
            method,
            headers: {
              Origin: origin,
              "Content-Type": "application/json",
              ...(includeCookie ? { Cookie: cookie } : {}),
            },
            body: JSON.stringify(body),
          });
        let response = await handleChangePassword(
          request("/api/auth/password", "PUT", {}),
          env,
        );
        assert.equal(response.status, 401);
        assert.deepEqual(await response.json(), {
          error: "此操作需要近期身份确认",
          code: "REAUTH_REQUIRED",
          purpose: "credential_change",
        });
        response = await handleUnbindRosterIdentity(
          request("/api/auth/roster/unbind", "POST", {}),
          env,
        );
        assert.equal(response.status, 401);
        assert.equal((await response.json()).purpose, "credential_change");
        response = await handleChangePassword(
          request("/api/auth/password", "PUT", {}, primary, false),
          env,
        );
        assert.equal(response.status, 401);
        assert.equal((await response.json()).code, undefined);
        DB.database.exec(
          "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('synthetic-passkey',1,'fixture','fixture','singleDevice','fixture',1)",
        );
        for (const origin of [primary, alias]) {
          const path = "/api/auth/reauth/start";
          const res = await handleSessionRoutes(
            request(path, "POST", { purpose: "credential_change" }, origin),
            env,
            path,
          );
          assert.equal(res.status, 200);
          assert.deepEqual(
            (await res.json()).methods,
            origin === primary ? ["password", "passkey"] : ["password"],
          );
        }
        response = await handleSessionRoutes(
          request("/api/auth/trusted-devices", "POST", { name: "fixture" }),
          env,
          "/api/auth/trusted-devices",
        );
        assert.equal(response.status, 403);
        assert.equal((await response.json()).code, "STRONG_SESSION_REQUIRED");
      } finally {
        DB.close();
      }
    },
  );
}
