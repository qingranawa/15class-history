import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const noticeMigration = readFileSync(
  new URL("../worker/migration-auth-security-notices.sql", import.meta.url),
  "utf8",
);
const origin = "https://history.qingran.vip";
function observeReads(db) {
  const reads = [];
  let activeDisplayReads = 0;
  let overlappingDisplayReads = false;
  const classify = (sql) => {
    if (
      sql.includes("password_hash IS NOT NULL AS configured") &&
      sql.includes("JOIN auth_emails")
    )
      return "summary-display";
    if (sql.includes("FROM auth_security_notice_outbox"))
      return "notice-display";
    if (sql.includes("FROM auth_security_events e")) return "activity-display";
    if (
      sql.includes("SELECT COUNT(*) AS count FROM auth_") &&
      sql.includes("passkeys")
    )
      return "passkey-count";
    return "other";
  };
  const wrap = (statement, label) => {
    const result = {
      returnsRows: statement.returnsRows,
      bind: (...args) => wrap(statement.bind(...args), label),
    };
    for (const method of ["first", "all", "run"]) {
      result[method] = async (...args) => {
        reads.push(label);
        const display = label.endsWith("-display");
        if (display) activeDisplayReads++;
        if (activeDisplayReads > 1) overlappingDisplayReads = true;
        try {
          await Promise.resolve();
          return await statement[method](...args);
        } finally {
          if (display) activeDisplayReads--;
        }
      };
    }
    return result;
  };
  return {
    reads,
    get overlapping() {
      return overlappingDisplayReads;
    },
    reset() {
      reads.length = 0;
      overlappingDisplayReads = false;
    },
    DB: {
      prepare(sql) {
        return wrap(db.prepare(sql), classify(sql));
      },
    },
  };
}

for (const source of ["../worker/src/", "../functions/_lib/"]) {
  test(`${source} independent display reads preserve authorization, pagination, notices and scope`, async () => {
    const DB = new IsolatedD1();
    try {
      DB.database.exec(schema);
      DB.database.exec(
        "INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-read-one','user','fixture'),(2,'synthetic-read-two','user','fixture')",
      );
      const { createInteractiveSession } = await import(
        source + "auth/session-store.js"
      );
      const { handleSessionRoutes } = await import(
        source + "auth/session-routes.js"
      );
      const set = DB.database.prepare(
        "UPDATE system_config SET config_value=? WHERE config_key=?",
      );
      for (const stage of ["passkeys", "totp"]) {
        set.run("synthetic", `auth_voluntary_${stage}_decision`);
        set.run("1", `auth_voluntary_${stage}_started`);
        set.run("open", `auth_voluntary_${stage}_enrollment`);
      }
      const env = {
        DB,
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_FACTORS_KEY: "9c".repeat(32),
      };
      const issue = (userId) =>
        createInteractiveSession(env, new Request(origin + "/api/auth/login"), {
          userId,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
      const user = await issue(1);
      const other = await issue(2);
      const observer = observeReads(DB);
      const get = (path, issued = user, extra = {}) =>
        handleSessionRoutes(
          new Request(origin + path, {
            headers: { Cookie: issued.cookie.split(";")[0] },
          }),
          { ...env, DB: observer.DB, ...extra },
          new URL(origin + path).pathname,
        );

      const summary = await get("/api/auth/security");
      assert.equal(summary.status, 200);
      const details = await summary.json();
      assert.equal(details.password.configured, true);
      assert.equal(details.mfa.passkeyCount, 0);
      assert.equal(details.mfa.totpEnabled, false);
      assert.equal(details.session.id, user.session.id);
      assert.equal(
        observer.reads.filter((label) => label === "summary-display").length,
        1,
      );
      assert.ok(
        observer.reads.indexOf("summary-display") >
          observer.reads.lastIndexOf("passkey-count"),
      );

      // Existing compatibility for installations without the additive notice table.
      observer.reset();
      const noNotices = await get("/api/auth/security-events?limit=2");
      assert.equal(noNotices.status, 200);
      assert.equal((await noNotices.json()).items[0].noticeStatus, undefined);
      assert.equal(observer.overlapping, true);

      // Real additive schema: preserve existing notification and cursor semantics.
      DB.database.exec(noticeMigration);
      const timestamp = Math.floor(Date.now() / 1000) + 6;
      const insertEvent = DB.database.prepare(
        "INSERT INTO auth_security_events(id,user_id,session_id,type,method,created_at) VALUES(?,?,?,?,?,?)",
      );
      const first = randomUUID();
      const second = randomUUID();
      insertEvent.run(
        first,
        1,
        user.session.id,
        "reauthenticated",
        "password",
        timestamp,
      );
      insertEvent.run(
        second,
        1,
        user.session.id,
        "unclassified_fixture",
        null,
        timestamp - 1,
      );
      insertEvent.run(
        randomUUID(),
        2,
        other.session.id,
        "unclassified_fixture",
        null,
        timestamp + 1,
      );
      DB.database
        .prepare(
          "INSERT INTO auth_security_notice_outbox(event_id,user_id,email_version,state,created_at,updated_at,next_attempt_at) VALUES(?,1,'synthetic','accepted',?,?,?)",
        )
        .run(first, timestamp, timestamp, timestamp);
      observer.reset();
      const page = await get("/api/auth/security-events?limit=1");
      assert.equal(page.status, 200);
      const payload = await page.json();
      assert.equal(payload.items[0].id, first);
      assert.equal(payload.items[0].noticeStatus, "accepted");
      assert.equal(payload.items[0].result, "success");
      assert.equal(observer.overlapping, true);
      const next = await get(
        "/api/auth/security-events?limit=1&cursor=" +
          encodeURIComponent(payload.nextCursor),
      );
      assert.equal(next.status, 200);
      assert.equal((await next.json()).items[0].id, second);

      observer.reset();
      assert.equal(
        (await get("/api/auth/security-events?limit=0")).status,
        400,
      );
      assert.ok(!observer.reads.includes("activity-display"));
      assert.ok(!observer.reads.includes("notice-display"));

      // No display data may run when the actual original session gate rejects.
      const checkDenied = async (extra = {}, session = user) => {
        for (const path of [
          "/api/auth/security",
          "/api/auth/security-events?limit=20",
        ]) {
          observer.reset();
          assert.equal((await get(path, session, extra)).status, 401);
          assert.ok(
            !observer.reads.some((label) => label.endsWith("-display")),
          );
        }
      };
      DB.database.prepare("UPDATE users SET role='Reviewer' WHERE id=1").run();
      await checkDenied({ AUTH_REQUIRE_STAFF_STRONG_AUTH: "true" });
      DB.database
        .prepare("UPDATE users SET role='user',session_epoch=1 WHERE id=1")
        .run();
      await checkDenied();
      DB.database
        .prepare("UPDATE auth_sessions SET revoked_at=? WHERE id=?")
        .run(timestamp, other.session.id);
      await checkDenied({}, other);
    } finally {
      DB.close();
    }
  });
}

// The security response is a display projection only, after the same live
// admission. One subject and selected factor phase must determine all fields.
for (const source of ["../worker/src/", "../functions/_lib/"]) {
  for (const scope of [null, "global", "voluntary"]) {
    test(`${source} security summary combines authorized projection (${scope ?? "no factor"})`, async () => {
      const DB = new IsolatedD1();
      try {
        DB.database.exec(schema);
        DB.database
          .exec(`INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-projection-one','user','fixture'),(2,'synthetic-projection-two','user','fixture');
          INSERT INTO auth_emails(user_id,normalized_email,verified_at) VALUES(1,'synthetic-one@example.invalid',1);
          INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at,consumed_at) VALUES('g1',1,'fixture-g1',1,NULL),('g2',1,'fixture-g2',1,2),('g3',2,'fixture-g3',1,NULL);
          INSERT INTO auth_voluntary_recovery_codes(id,user_id,code_hash,created_at,consumed_at) VALUES('v1',1,'fixture-v1',1,NULL),('v2',1,'fixture-v2',1,NULL),('v3',2,'fixture-v3',1,NULL);`);
        const set = DB.database.prepare(
          "UPDATE system_config SET config_value=? WHERE config_key=?",
        );
        for (const stage of ["passkeys", "totp"]) {
          set.run("synthetic", `auth_voluntary_${stage}_decision`);
          set.run("1", `auth_voluntary_${stage}_started`);
          set.run("open", `auth_voluntary_${stage}_enrollment`);
        }
        if (scope) {
          const factorTable =
            scope === "global" ? "auth_totp" : "auth_voluntary_totp";
          DB.database
            .prepare(
              `INSERT INTO ${factorTable}(user_id,encrypted_secret,key_version,enabled_at,last_verified_step) VALUES(1,'fixture','v1',1,0)`,
            )
            .run();
        }
        const env = {
          DB,
          AUTH_UNIFIED_ENABLED: "false",
          AUTH_FACTORS_KEY: "9c".repeat(32),
        };
        const { createInteractiveSession } = await import(
          source + "auth/session-store.js"
        );
        const { handleSessionRoutes } = await import(
          source + "auth/session-routes.js"
        );
        const issue = (id, multi) =>
          createInteractiveSession(
            env,
            new Request(origin + "/api/auth/login"),
            {
              userId: id,
              sessionEpoch: 0,
              methods: multi ? ["password", "totp"] : ["password"],
              assurance: multi ? "multi" : "single",
            },
          );
        const own = await issue(1, Boolean(scope));
        const other = await issue(2, false);
        const seen = [];
        // Instrument real statements without changing results, parameters or permissions.
        const instrument = {
          prepare(sql) {
            const wrapper = (stmt) => ({
              bind: (...args) => wrapper(stmt.bind(...args)),
              first: async (...args) => {
                seen.push(sql);
                return stmt.first(...args);
              },
              all: async (...args) => {
                seen.push(sql);
                return stmt.all(...args);
              },
              run: async (...args) => {
                seen.push(sql);
                return stmt.run(...args);
              },
            });
            return wrapper(DB.prepare(sql));
          },
        };
        const read = async (session) => {
          seen.length = 0;
          return handleSessionRoutes(
            new Request(origin + "/api/auth/security", {
              headers: { Cookie: session.cookie.split(";")[0] },
            }),
            { ...env, DB: instrument },
            "/api/auth/security",
          );
        };
        const relevant = () =>
          seen.filter(
            (sql) =>
              sql.includes("password_hash IS NOT NULL") ||
              sql.includes("FROM auth_emails") ||
              sql.includes("JOIN auth_emails") ||
              sql.includes("FROM auth_recovery_codes") ||
              sql.includes("FROM auth_voluntary_recovery_codes"),
          );
        const ownResult = await read(own);
        assert.equal(ownResult.status, 200);
        const data = await ownResult.json();
        assert.deepEqual(data.password, { configured: true });
        assert.deepEqual(data.email, {
          masked: "s***@example.invalid",
          verified: true,
        });
        assert.deepEqual(data.mfa, {
          totpEnabled: Boolean(scope),
          passkeyCount: 0,
          recoveryCodesRemaining:
            scope === "global" ? 1 : scope === "voluntary" ? 2 : 0,
        });
        assert.equal(data.session.id, own.session.id);
        const ownReads = relevant();
        assert.equal(ownReads.length, 1, "one authorized display projection");
        assert.equal(
          ownReads[0].includes("auth_recovery_codes"),
          scope === "global",
        );
        assert.equal(
          ownReads[0].includes("auth_voluntary_recovery_codes"),
          scope === "voluntary",
        );
        const otherResult = await read(other);
        assert.equal(otherResult.status, 200);
        const otherData = await otherResult.json();
        assert.deepEqual(otherData.email, { masked: null, verified: false });
        assert.equal(otherData.mfa.recoveryCodesRemaining, 0);
        assert.equal(otherData.session.id, other.session.id);
        assert.equal(relevant().length, 1);
        assert.ok(!relevant()[0].includes("recovery_codes"));
        if (scope) {
          const weak = await issue(1, false);
          assert.equal((await read(weak)).status, 401);
          assert.equal(relevant().length, 0);
        }
        DB.database
          .prepare("UPDATE users SET session_epoch=1 WHERE id=1")
          .run();
        assert.equal((await read(own)).status, 401);
        assert.equal(relevant().length, 0);
      } finally {
        DB.close();
      }
    });
  }
}
