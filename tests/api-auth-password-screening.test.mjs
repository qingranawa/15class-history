import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(
    root + " official screening local contract, no inherited request data",
    async () => {
      const { screenOfficialPassword } = await import(
        root + "password-screening.js"
      );
      const fixture = "synthetic-screening-" + randomUUID();
      const full = createHash("sha1")
        .update(fixture)
        .digest("hex")
        .toUpperCase();
      const other = createHash("sha1")
        .update("synthetic-other-" + randomUUID())
        .digest("hex")
        .toUpperCase()
        .slice(5);
      const suffix = full.slice(5);
      let requests = 0;
      const mock =
        (body, status = 200) =>
        async (url, options) => {
          requests++;
          assert.equal(new URL(url).origin, "https://api.pwnedpasswords.com");
          assert.equal(
            new URL(url).pathname.split("/").at(-1),
            full.slice(0, 5),
          );
          assert.deepEqual(
            Object.keys(options.headers).sort(),
            ["Accept", "Add-Padding", "User-Agent"].sort(),
          );
          assert.equal(options.headers["Add-Padding"], "true");
          assert.equal(options.redirect, "error");
          assert.equal(options.method, "GET");
          assert.equal(options.cache, "no-store");
          assert.equal(options.body, undefined);
          return new Response(body, { status });
        };
      assert.equal(
        await screenOfficialPassword(
          fixture,
          mock(`${suffix}:1\r\n${other}:0\r\n`),
        ),
        true,
      );
      assert.equal(
        await screenOfficialPassword(
          fixture,
          mock(`${other}:1\r\n${suffix}:0\r\n`),
        ),
        false,
      );
      for (const bad of [
        "",
        "not-a-row",
        `${suffix}:NaN`,
        `${suffix}:1\n${suffix}:0`,
        `${other}:1\ninvalid`,
      ])
        assert.equal(await screenOfficialPassword(fixture, mock(bad)), null);
      assert.equal(await screenOfficialPassword(fixture, mock("", 429)), null);
      assert.equal(
        await screenOfficialPassword(fixture, async () => {
          throw Error("fixture");
        }),
        null,
      );
      assert.equal(requests, 8);
    },
  );
}

import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { passwordKdfFixture } from "./helpers/auth-password-kdf-fixture.mjs";
for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(
    root +
      " scoped external mode admits only verified self-change; defaults, unapproved routes and faults remain closed",
    async () => {
      const { checkNewPassword, getAuthCapabilities } = await import(
        root + "auth/session-policy.js"
      );
      const { officialScreeningNoticeVersion } = await import(
        root + "auth/password-screening.js"
      );
      const { createInteractiveSession } = await import(
        root + "auth/session-store.js"
      );
      const { handleChangePassword, handleRegister } = await import(
        root + "routes/auth.js"
      );
      const { hashPassword } = await import(root + "utils.js");
      const DB = new IsolatedD1();
      const originalFetch = globalThis.fetch;
      let calls = 0;
      try {
        DB.database.exec(
          readFileSync(
            new URL("../worker/schema.sql", import.meta.url),
            "utf8",
          ),
        );
        DB.database.exec(
          readFileSync(
            new URL(
              "../worker/migration-auth-password-screening-policy.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
        const current = "synthetic-current-" + randomUUID(),
          next = "synthetic-next-" + randomUUID(),
          oldHash = await hashPassword(current);
        DB.database
          .prepare(
            "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic-self-only',?,'user')",
          )
          .run(oldHash);
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "true",
          AUTH_PASSWORD_KDF_APPROVED: "true",
          PASSWORD_KDF: passwordKdfFixture(),
          AUTH_PASSWORD_BLOCKLIST_APPROVED: "false",
          JWT_SECRET: "synthetic-fixture-only",
        };
        const site = "https://history.qingran.vip";
        const now = Math.floor(Date.now() / 1000);
        const session = await createInteractiveSession(
          env,
          new Request(site + "/api/auth/login", {
            method: "POST",
            headers: { Origin: site },
          }),
          {
            userId: 1,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          },
        );
        DB.database
          .prepare(
            "UPDATE auth_sessions SET recent_auth_at=?,recent_auth_purpose='credential_change',recent_auth_assurance='single' WHERE id=?",
          )
          .run(now, session.session.id);
        const request = (body, method = "PUT", path = "/api/auth/password") =>
          new Request(site + path, {
            method,
            headers: {
              Origin: site,
              Cookie: session.cookie.split(";")[0],
              "Content-Type": "application/json",
              Referer: site + "/account",
            },
            body: JSON.stringify(body),
          });
        const body = {
          currentPassword: current,
          newPassword: next,
          externalScreeningNoticeVersion: officialScreeningNoticeVersion,
        };
        const full = createHash("sha1")
          .update(next)
          .digest("hex")
          .toUpperCase();
        const suffix = full.slice(5),
          other = createHash("sha1")
            .update("synthetic-other-" + randomUUID())
            .digest("hex")
            .toUpperCase()
            .slice(5);
        let responseBody = `${suffix}:1\r\n${other}:0\r\n`,
          fault = false;
        globalThis.fetch = async (url, options) => {
          calls++;
          assert.equal(new URL(url).origin, "https://api.pwnedpasswords.com");
          assert.equal(
            new URL(url).pathname.split("/").at(-1),
            full.slice(0, 5),
          );
          assert.deepEqual(
            Object.keys(options.headers).sort(),
            ["Accept", "Add-Padding", "User-Agent"].sort(),
          );
          if (fault) throw Error("synthetic");
          return new Response(responseBody);
        };
        assert.equal((await checkNewPassword(env, next)).status, 503);
        DB.database.exec(
          "INSERT INTO system_config(config_key,config_value) VALUES('auth_password_screening_mode','hibp-self-v1')",
        );
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          503,
        );
        assert.equal(calls, 0);
        env.AUTH_PASSWORD_BLOCKLIST_APPROVED = "true";
        assert.equal((await checkNewPassword(env, next)).status, 503);
        assert.equal(
          (await getAuthCapabilities(env, request(body))).passwordWriteEnabled,
          false,
        );
        assert.equal(
          (
            await handleRegister(
              request(
                { username: "synthetic-no-authorization", password: next },
                "POST",
                "/api/auth/register",
              ),
              env,
            )
          ).status,
          503,
        );
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          403,
        );
        DB.database
          .prepare(
            "INSERT INTO auth_password_screening_policy(id,mode,revision,notice_version,approval_ref,approved_at,expires_at) VALUES(1,'hibp-self-v1','synthetic-policy',?,'synthetic-review',?,?)",
          )
          .run(officialScreeningNoticeVersion, now - 1, now + 600);
        DB.database
          .prepare(
            "INSERT INTO auth_password_screening_receipts(user_id,policy_revision,notice_version,privacy_review_ref,approved_at,expires_at) VALUES(1,'synthetic-policy',?,'synthetic-receipt',?,?)",
          )
          .run(officialScreeningNoticeVersion, now - 1, now + 600);
        assert.equal(
          (
            await handleChangePassword(
              request({
                ...body,
                currentPassword: "synthetic-wrong-" + randomUUID(),
              }),
              env,
            )
          ).status,
          401,
        );
        assert.equal(calls, 0);
        assert.equal(
          (
            await handleChangePassword(
              request({ ...body, externalScreeningNoticeVersion: "wrong" }),
              env,
            )
          ).status,
          403,
        );
        assert.equal(calls, 0);
        DB.database.exec("DELETE FROM auth_rate_limits");
        for (let i = 0; i < 5; i++)
          assert.equal(
            (
              await handleChangePassword(
                request({ ...body, externalScreeningNoticeVersion: "wrong" }),
                env,
              )
            ).status,
            403,
          );
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          429,
        );
        assert.equal(calls, 0);
        // Reset only in-memory fixture counters between independent acceptance cases.
        DB.database.exec("DELETE FROM auth_rate_limits");
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          400,
        );
        fault = true;
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          503,
        );
        assert.equal(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
          oldHash,
        );
        fault = false;
        responseBody = `${suffix}:0\r\n${other}:1\r\n`;
        assert.equal(
          (await handleChangePassword(request(body), env)).status,
          200,
        );
        assert.notEqual(
          DB.database
            .prepare("SELECT password_hash FROM users WHERE id=1")
            .get().password_hash,
          oldHash,
        );
        assert.equal(calls, 3);
      } finally {
        globalThis.fetch = originalFetch;
        DB.close();
      }
    },
  );
}
