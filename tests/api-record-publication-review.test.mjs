import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID, webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
globalThis.crypto ??= webcrypto;
const schema = fs.readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
for (const [name, load] of [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
])
  test(name + " gated initial review and formal inclusion", async () => {
    const db = new IsolatedD1();
    db.database.exec(schema);
    try {
      for (const [id, role] of [
        [1, "Chairperson"],
        [2, "DraftWriter"],
        [3, "Reviewer"],
        [4, "SupervisorGeneral"],
      ])
        db.database
          .prepare(
            "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
          )
          .run(id, "SYNTHETIC-" + id, "synthetic", role);
      for (const id of [10, 11, 12, 13]) {
        db.database
          .prepare(
            "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(?,'SYNTHETIC','八上','SYNTHETIC pending',2,'pending_review',1)",
          )
          .run(id);
        db.database
          .prepare(
            "INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(?,'original','SYNTHETIC pending',1,'draft')",
          )
          .run(id);
      }
      const env = {
        DB: db,
        JWT_SECRET: "synthetic-publication-only",
        ALLOW_RESTRICTED_RECORD_ACCESS: "true",
        PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
      };
      const app = await load(),
        tokens = {};
      for (let i = 1; i <= 4; i++)
        tokens[i] = await signJWT({ userId: i }, env.JWT_SECRET);
      async function call(
        method,
        path,
        user,
        body,
        rev = 1,
        key = randomUUID(),
      ) {
        const headers = {
          "X-Record-Management": "true",
          "If-Match": '"' + rev + '"',
          "Idempotency-Key": key,
        };
        if (user) headers.Authorization = "Bearer " + tokens[user];
        if (body) headers["Content-Type"] = "application/json";
        const request = new Request("https://synthetic.example" + path, {
          method,
          headers,
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return name === "Worker"
          ? app.fetch(request, env, {})
          : app.onRequest({
              request,
              env,
              params: {
                path: new URL(request.url).pathname.slice(5).split("/"),
              },
              waitUntil() {},
            });
      }
      const record = (id) =>
        db.database
          .prepare("SELECT status,revision FROM records WHERE id=?")
          .get(id);
      const original = (id) =>
        db.database
          .prepare(
            "SELECT status FROM record_versions WHERE record_id=? AND is_original=1",
          )
          .get(id).status;
      const approval = await call("POST", "/api/records/10/review", 3, {
        action: "approve",
      });
      assert.equal(approval.status, 200);
      assert.equal(record(10).status, "approved");
      assert.equal(original(10), "published");
      env.EDITORIAL_PUBLICATION_SEPARATED = "true";
      env.EDITORIAL_PUBLICATION_POLICY_REFERENCE =
        "SYNTHETIC test authorization only";
      env.EDITORIAL_PUBLICATION_ROLES = '["Chairperson"]';
      assert.equal(
        (
          await call("POST", "/api/records/11/review", 2, {
            action: "approve",
            major_dispute: true,
          })
        ).status,
        403,
      );
      const reviewed = await call("POST", "/api/records/11/review", 3, {
        action: "approve",
        major_dispute: true,
      });
      assert.equal(reviewed.status, 200, await reviewed.clone().text());
      assert.equal(
        (await reviewed.json()).publication_review.can_publish,
        false,
      );
      assert.equal(record(11).status, "pending_review");
      assert.equal(original(11), "draft");
      assert.equal((await call("GET", "/api/records/11", null)).status, 404);
      const manager = await call("GET", "/api/records/11", 1);
      assert.equal(manager.status, 200);
      assert.equal((await manager.json()).publication_review.can_publish, true);
      // Disabling the feature cannot reopen a previously approved pending manuscript through legacy review.
      delete env.EDITORIAL_PUBLICATION_SEPARATED;
      assert.equal(
        (
          await call(
            "POST",
            "/api/records/11/review",
            3,
            { action: "approve" },
            2,
          )
        ).status,
        409,
      );
      assert.equal(record(11).status, "pending_review");
      const disabledView = await call("GET", "/api/records/11", 1);
      assert.equal(
        (await disabledView.json()).publication_review.can_publish,
        false,
      );
      env.EDITORIAL_PUBLICATION_SEPARATED = "true";
      const body = {
        decision_reference: "SYNTHETIC recorded collective",
        publication_confirmed: true,
        collective_confirmed: true,
      };
      assert.equal(
        (await call("POST", "/api/records/11/publish", 4, body, 2)).status,
        403,
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/records/11/publish",
            1,
            { ...body, collective_confirmed: false },
            2,
          )
        ).status,
        409,
      );
      assert.equal(record(11).status, "pending_review");
      delete env.EDITORIAL_PUBLICATION_POLICY_REFERENCE;
      assert.equal(
        (await call("POST", "/api/records/11/publish", 1, body, 2)).status,
        403,
      );
      env.EDITORIAL_PUBLICATION_POLICY_REFERENCE =
        "SYNTHETIC test authorization only";
      const published = await call(
        "POST",
        "/api/records/11/publish",
        1,
        body,
        2,
      );
      assert.equal(published.status, 200, await published.clone().text());
      assert.equal(record(11).status, "approved");
      assert.equal(original(11), "published");
      assert.equal(
        db.database
          .prepare(
            "SELECT decision_reference FROM record_publication_reviews WHERE record_id=11",
          )
          .get().decision_reference,
        body.decision_reference,
      );
      assert.equal((await call("GET", "/api/records/11", null)).status, 200);
      assert.equal(
        (
          await call("POST", "/api/records/12/review", 3, {
            action: "approve",
            major_dispute: false,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await call(
            "PUT",
            "/api/records/12",
            4,
            { title: "SYNTHETIC changed" },
            2,
          )
        ).status,
        200,
      );
      assert.equal(
        (await call("POST", "/api/records/12/publish", 1, body, 3)).status,
        409,
      );
      assert.equal(record(12).status, "pending_review");
      assert.equal(
        (
          await call("POST", "/api/records/13/review", 3, {
            action: "approve",
            major_dispute: false,
          })
        ).status,
        200,
      );
      const beforeBatch = db.batch.bind(db);
      db.batch = async (stmts) => {
        db.batch = beforeBatch;
        db.database
          .prepare("UPDATE users SET session_epoch=session_epoch+1 WHERE id=1")
          .run();
        return beforeBatch(stmts);
      };
      assert.equal(
        (await call("POST", "/api/records/13/publish", 1, body, 2)).status,
        409,
      );
      assert.equal(record(13).status, "pending_review");
      assert.equal(original(13), "draft");
      assert.equal(
        db.database
          .prepare(
            "SELECT published_at FROM record_publication_reviews WHERE record_id=13",
          )
          .get().published_at,
        null,
      );
    } finally {
      db.close();
    }
  });

test("initial publication metadata migration leaves historical records untouched", () => {
  const migration = fs.readFileSync(
    new URL(
      "../worker/migration-record-publication-review.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const db = new IsolatedD1();
  try {
    // Later additive migrations may follow this historical migration in the fresh schema.
    const migrationIndex = schema.indexOf(migration);
    assert.ok(migrationIndex >= 0);
    assert.equal(migrationIndex, schema.lastIndexOf(migration));
    db.database.exec(schema.slice(0, migrationIndex));
    db.database.exec(
      "INSERT INTO users(id,username,password_hash,role) VALUES(1,'SYNTHETIC','synthetic','DraftWriter'); INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(1,'SYNTHETIC','八上','SYNTHETIC published',1,'approved',7); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(1,'original','SYNTHETIC published',1,'published');",
    );
    const before = db.database.prepare("SELECT * FROM records").all();
    const versions = db.database.prepare("SELECT * FROM record_versions").all();
    db.database.exec(migration);
    db.database.exec(migration);
    assert.deepEqual(
      db.database.prepare("SELECT * FROM records").all(),
      before,
    );
    assert.deepEqual(
      db.database.prepare("SELECT * FROM record_versions").all(),
      versions,
    );
    assert.equal(
      db.database
        .prepare("SELECT COUNT(*) n FROM record_publication_reviews")
        .get().n,
      0,
    );
    assert.deepEqual(db.database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});

for (const [name, load] of [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
])
  test(
    name +
      " formal publication retains approved manuscript and website session boundaries",
    async () => {
      const { createInteractiveSession, revokeInteractiveSession } =
        await import("../worker/src/auth/session-store.js");
      const db = new IsolatedD1();
      db.database.exec(schema);
      try {
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "DraftWriter"],
          [3, "Reviewer"],
          [4, "user"],
        ]) {
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
            )
            .run(id, "SYNTHETIC-" + id, "synthetic", role);
        }
        db.database.exec(
          "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(10,'SYNTHETIC','八上','SYNTHETIC pending',2,'pending_review',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(10,'original','SYNTHETIC pending',1,'draft');",
        );
        const env = {
          DB: db,
          JWT_SECRET: "synthetic-publication-cookie-only",
          ALLOW_RESTRICTED_RECORD_ACCESS: "true",
          PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
          EDITORIAL_PUBLICATION_SEPARATED: "true",
          EDITORIAL_PUBLICATION_POLICY_REFERENCE:
            "SYNTHETIC test authorization only",
          EDITORIAL_PUBLICATION_ROLES: '["Chairperson"]',
        };
        const app = await load();
        // Requests are dispatched directly to isolated handlers, never the network.
        const origin = "https://history.qingran.vip";
        const call = async (method, path, headers, body, revision = 2) => {
          const request = new Request(origin + path, {
            method,
            headers: {
              Origin: origin,
              "X-Record-Management": "true",
              "Content-Type": "application/json",
              "If-Match": '"' + revision + '"',
              "Idempotency-Key": randomUUID(),
              ...headers,
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          return name === "Worker"
            ? app.fetch(request, env, {})
            : app.onRequest({
                request,
                env,
                params: {
                  path: new URL(request.url).pathname.slice(5).split("/"),
                },
                waitUntil() {},
              });
        };
        const reviewed = await call(
          "POST",
          "/api/records/10/review",
          {
            Authorization:
              "Bearer " + (await signJWT({ userId: 3 }, env.JWT_SECRET)),
          },
          { action: "approve", major_dispute: true },
          1,
        );
        assert.equal(reviewed.status, 200);
        db.database.exec(
          "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(11,'SYNTHETIC second','八上','SYNTHETIC second pending',2,'pending_review',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(11,'original','SYNTHETIC second pending',1,'draft');",
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/records/11/review",
              {
                Authorization:
                  "Bearer " + (await signJWT({ userId: 3 }, env.JWT_SECRET)),
              },
              { action: "approve", major_dispute: true },
              1,
            )
          ).status,
          200,
        );
        env.AUTH_UNIFIED_ENABLED = "true";
        env.AUTH_PASSKEY_ENABLED = "true";
        env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "true";
        const issue = (userId, strong) =>
          createInteractiveSession(
            env,
            new Request(origin + "/api/auth/login", {
              method: "POST",
              headers: { Origin: origin },
            }),
            {
              userId,
              sessionEpoch: 0,
              methods: strong ? ["passkey"] : ["password"],
              assurance: strong ? "phishing_resistant" : "single",
            },
          );
        const chair = await issue(1, true);
        const ordinary = await issue(4, false);
        const lost = await issue(1, true);
        const insufficient = await issue(1, false);
        await revokeInteractiveSession(env, {
          userId: 1,
          sessionId: lost.session.id,
        });
        const cookie = (session) => ({ Cookie: session.cookie.split(";")[0] });
        const body = {
          decision_reference: "SYNTHETIC recorded collective",
          publication_confirmed: true,
          collective_confirmed: true,
        };
        const state = () =>
          [
            "records",
            "record_versions",
            "record_publication_reviews",
            "audit_logs",
          ].map((table) => db.database.prepare("SELECT * FROM " + table).all());
        const before = state();
        for (const session of [ordinary, lost, insufficient]) {
          const response = await call(
            "POST",
            "/api/records/10/publish",
            cookie(session),
            body,
          );
          assert.ok([401, 403].includes(response.status));
          assert.deepEqual(state(), before);
        }
        const publicationHeaders = {
          ...cookie(chair),
          "Idempotency-Key": randomUUID(),
        };
        const checkRequired = async () => {
          const denied = await call(
            "POST",
            "/api/records/10/publish",
            publicationHeaders,
            body,
          );
          assert.equal(denied.status, 401);
          assert.deepEqual(await denied.json(), {
            error: "正式发布需要近期身份确认",
            code: "REAUTH_REQUIRED",
            purpose: "publication",
          });
          assert.deepEqual(state(), before);
          assert.equal(
            db.database
              .prepare(
                "SELECT COUNT(*) n FROM editorial_mutations WHERE actor_user_id=? AND idempotency_key=?",
              )
              .get(1, publicationHeaders["Idempotency-Key"]).n,
            0,
          );
        };
        await checkRequired();
        const start = await call(
          "POST",
          "/api/auth/reauth/start",
          cookie(chair),
          { purpose: "publication" },
        );
        assert.equal(start.status, 200);
        assert.deepEqual((await start.json()).methods, []);
        await checkRequired();
        // The WebAuthn verifier's server-side outcome is represented by an
        // isolated credential fixture; physical authenticator verification is
        // independently covered by the existing browser suite.
        db.database
          .prepare(
            "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('synthetic-credential',1,'synthetic','synthetic','singleDevice','synthetic',?)",
          )
          .run(Math.floor(Date.now() / 1000));
        const enrolledStart = await call(
          "POST",
          "/api/auth/reauth/start",
          cookie(chair),
          { purpose: "publication" },
        );
        assert.equal(enrolledStart.status, 200);
        assert.deepEqual((await enrolledStart.json()).methods, ["passkey"]);
        await checkRequired();
        const { completeVerifiedAuthentication } = await import(
          name === "Worker"
            ? "../worker/src/auth/session-policy.js"
            : "../functions/_lib/auth/session-policy.js"
        );
        const confirm = (reauthPurpose) =>
          completeVerifiedAuthentication(
            env,
            new Request(origin + "/api/auth/passkeys/reauth/verify", {
              method: "POST",
              headers: { ...cookie(chair), Origin: origin },
            }),
            {
              userId: 1,
              method: "passkey",
              verifiedAt: Math.floor(Date.now() / 1000),
              userVerified: true,
              credentialId: "synthetic-credential",
              purpose: "reauth",
              reauthPurpose,
            },
          );
        assert.equal((await confirm("credential_change")).status, 200);
        await checkRequired();
        assert.equal((await confirm("publication")).status, 200);
        db.database
          .prepare("UPDATE auth_sessions SET recent_auth_at=? WHERE id=?")
          .run(Math.floor(Date.now() / 1000) - 301, chair.session.id);
        await checkRequired();
        assert.equal((await confirm("publication")).status, 200);
        assert.equal(
          (
            await call("POST", "/api/records/10/publish", cookie(chair), {
              ...body,
              collective_confirmed: false,
            })
          ).status,
          409,
        );
        assert.deepEqual(state(), before);
        assert.equal(
          (
            await call(
              "POST",
              "/api/records/10/publish",
              cookie(chair),
              body,
              1,
            )
          ).status,
          409,
        );
        assert.deepEqual(state(), before);
        const result = await call(
          "POST",
          "/api/records/10/publish",
          publicationHeaders,
          body,
        );
        assert.equal(result.status, 200, await result.clone().text());
        const record = db.database
          .prepare("SELECT status,revision FROM records WHERE id=10")
          .get();
        assert.equal(record.status, "approved");
        assert.equal(record.revision, 3);
        assert.equal(
          db.database
            .prepare(
              "SELECT status FROM record_versions WHERE record_id=10 AND is_original=1",
            )
            .get().status,
          "published",
        );
        const decision = db.database
          .prepare(
            "SELECT * FROM record_publication_reviews WHERE record_id=10",
          )
          .get();
        assert.equal(decision.reviewer_id, 3);
        assert.equal(decision.published_by, 1);
        assert.equal(decision.decision_reference, body.decision_reference);
        assert.equal((await call("GET", "/api/records/10", {})).status, 200);
        const published = state();
        assert.equal(
          (
            await call(
              "POST",
              "/api/records/10/publish",
              publicationHeaders,
              body,
            )
          ).status,
          200,
        );
        assert.deepEqual(state(), published);
        // The session lifecycle can change after preflight. The publication
        // transaction must still preserve all manuscript and audit state.
        const beforeBatch = db.batch.bind(db);
        db.batch = async (statements) => {
          db.batch = beforeBatch;
          db.database
            .prepare("UPDATE auth_sessions SET idle_expires_at=? WHERE id=?")
            .run(Math.floor(Date.now() / 1000) - 1, chair.session.id);
          return beforeBatch(statements);
        };
        const interrupted = await call(
          "POST",
          "/api/records/11/publish",
          cookie(chair),
          body,
        );
        assert.equal(interrupted.status, 409);
        assert.deepEqual(state(), published);
        assert.ok(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM audit_logs WHERE user_id=1 AND target_id=10",
            )
            .get().n > 0,
        );
      } finally {
        db.close();
      }
    },
  );
