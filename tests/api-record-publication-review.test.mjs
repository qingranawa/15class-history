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
