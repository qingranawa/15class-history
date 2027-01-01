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
  test(
    name +
      " charter governance: independent review, urgent follow-up, legal deletion, committee publishing",
    async () => {
      const db = new IsolatedD1();
      db.database.exec(schema);
      try {
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "DraftWriter"],
          [3, "Reviewer"],
          [4, "SupervisorGeneral"],
          [5, "ExecutiveDeputyChair"],
        ])
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
            )
            .run(id, "SYNTHETIC-" + id, "synthetic", role);
        db.database.exec(
          "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(10,'SYNTHETIC','八上','SYNTHETIC old',2,'approved',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(10,'original','SYNTHETIC old',1,'published');",
        );
        const app = await load(),
          secret = "synthetic-governance-only",
          env = {
            DB: db,
            JWT_SECRET: secret,
            ALLOW_RESTRICTED_RECORD_ACCESS: "true",
            PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
          };
        const tokens = {};
        for (let i = 1; i <= 5; i++)
          tokens[i] = await signJWT({ userId: i }, secret);
        const call = async (
          method,
          path,
          uid,
          body,
          rev = 1,
          key = randomUUID(),
        ) => {
          const headers = {
            "X-Record-Management": "true",
            Authorization: "Bearer " + tokens[uid],
            "If-Match": '"' + rev + '"',
            "Idempotency-Key": key,
          };
          if (body !== undefined) headers["Content-Type"] = "application/json";
          const request = new Request("https://synthetic.example" + path, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
        const revision = () =>
          db.database.prepare("SELECT revision FROM records WHERE id=10").get()
            ?.revision;
        const approved = () =>
          db.database.prepare("SELECT content FROM records WHERE id=10").get()
            ?.content;
        assert.equal(
          (
            await call("PUT", "/api/records/10", 4, {
              content: "SYNTHETIC edit",
            })
          ).status,
          409,
          "supervisor cannot bypass published revision procedure",
        );
        assert.equal(revision(), 1);
        assert.equal(
          (await call("DELETE", "/api/records/10", 4, {})).status,
          409,
          "published record deletion requires decision",
        );
        assert.equal(approved(), "SYNTHETIC old");
        assert.equal(
          (
            await call(
              "POST",
              "/api/committee-history",
              2,
              { title: "SYNTHETIC", body: "SYNTHETIC", status: "published" },
              0,
            )
          ).status,
          409,
          "draftwriter cannot directly publish committee history",
        );
        const mutation = async (
          method,
          path,
          user,
          body,
          rev,
          status = 200,
        ) => {
          const r = await call(method, path, user, body, rev);
          assert.equal(r.status, status, await r.clone().text());
          return r.json();
        };
        const request = async (base, user, operation, changes, rev) =>
          mutation(
            "POST",
            base + "/governance",
            user,
            {
              operation,
              changes,
              reason: "SYNTHETIC reason",
              major_dispute: false,
            },
            rev,
            201,
          );
        const review = async (base, governance, user, action = "approve") =>
          mutation(
            "PUT",
            base + "/governance/" + governance.id + "/review",
            user,
            {
              action,
              decision_reference: "SYNTHETIC real decision fixture",
              review_confirmed: true,
              collective_confirmed: false,
            },
            governance.revision,
          );
        const change = await request(
          "/api/records/10",
          4,
          "revise",
          { content: "SYNTHETIC reviewed" },
          1,
        );
        const inbox = await call(
          "GET",
          "/api/records/governance-inbox?page=1&pageSize=20",
          3,
        );
        assert.equal(inbox.status, 200);
        const item = (await inbox.json()).items.find(
          (entry) => entry.item.id === change.id,
        );
        assert.equal(item.targetId, 10);
        assert.equal(item.canReview, true);
        assert.equal(item.item.status, "pending");
        const owner = await call("GET", "/api/records/governance-inbox", 4);
        assert.equal(owner.status, 200);
        assert.equal(
          (await owner.json()).items.find(
            (entry) => entry.item.id === change.id,
          ).canReview,
          false,
        );
        assert.equal(
          (await call("GET", "/api/records/governance-inbox", 2)).status,
          403,
        );
        assert.equal(
          (await call("GET", "/api/records/governance-inbox?pageSize=1000", 3))
            .status,
          400,
        );
        assert.equal(revision(), 1);
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/10/governance/" + change.id + "/review",
              4,
              {
                action: "approve",
                decision_reference: "SYNTHETIC",
                review_confirmed: true,
                collective_confirmed: false,
              },
              1,
            )
          ).status,
          403,
        );
        const rejected = await request(
          "/api/records/10",
          4,
          "revise",
          { content: "SYNTHETIC rejected proposal" },
          1,
        );
        const rejection = await review(
          "/api/records/10",
          rejected,
          3,
          "reject",
        );
        assert.equal(rejection.status, "rejected");
        assert.equal(approved(), "SYNTHETIC old");
        assert.equal(revision(), 1);
        const afterRejection = await call(
          "GET",
          "/api/records/governance-inbox",
          3,
        );
        assert.equal(afterRejection.status, 200);
        assert.ok(
          !(await afterRejection.json()).items.some(
            (entry) => entry.item.id === rejected.id,
          ),
        );
        await review("/api/records/10", change, 3);
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/10",
              4,
              {
                content: "SYNTHETIC altered",
                governance_request_id: change.id,
              },
              1,
            )
          ).status,
          409,
        );
        await mutation(
          "PUT",
          "/api/records/10",
          4,
          { content: "SYNTHETIC reviewed", governance_request_id: change.id },
          1,
        );
        assert.equal(approved(), "SYNTHETIC reviewed");
        assert.equal(
          db.database
            .prepare("SELECT status FROM editorial_governance WHERE id=?")
            .get(change.id).status,
          "executed",
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/10",
              4,
              {
                content: "SYNTHETIC urgent",
                governance: {
                  mode: "urgent",
                  confirmed: true,
                  reason: "SYNTHETIC urgency",
                },
              },
              2,
            )
          ).status,
          403,
        );
        const urgent = await mutation(
          "PUT",
          "/api/records/10",
          5,
          {
            content: "SYNTHETIC urgent",
            governance: {
              mode: "urgent",
              confirmed: true,
              reason: "SYNTHETIC urgency",
            },
          },
          2,
        );
        const follow = urgent.governance_id;
        const execution = db.database
          .prepare(
            "SELECT execution_revision,changes_sha256 FROM editorial_governance WHERE id=?",
          )
          .get(follow);
        assert.equal(execution.execution_revision, 3);
        assert.equal(
          db.database
            .prepare("SELECT status FROM editorial_governance WHERE id=?")
            .get(follow).status,
          "follow_up_pending",
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/10/governance/" + follow + "/follow-up",
              5,
              {
                decision_reference: "SYNTHETIC collective",
                outcome: "requires_revision",
                execution_revision: execution.execution_revision,
                execution_sha256: execution.changes_sha256,
                review_confirmed: true,
                collective_confirmed: true,
              },
              1,
            )
          ).status,
          403,
        );
        await mutation(
          "PUT",
          "/api/records/10/governance/" + follow + "/follow-up",
          3,
          {
            decision_reference: "SYNTHETIC collective",
            outcome: "requires_revision",
            execution_revision: execution.execution_revision,
            execution_sha256: execution.changes_sha256,
            review_confirmed: true,
            collective_confirmed: true,
          },
          1,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT follow_up_result FROM editorial_governance WHERE id=?",
            )
            .get(follow).follow_up_result,
          "requires_revision",
        );
        const deletion = await request("/api/records/10", 4, "delete", {}, 3);
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/10/governance/" + deletion.id + "/review",
              3,
              {
                action: "approve",
                decision_reference: "SYNTHETIC",
                review_confirmed: true,
                collective_confirmed: false,
              },
              1,
            )
          ).status,
          403,
        );
        await review("/api/records/10", deletion, 1);
        await mutation(
          "DELETE",
          "/api/records/10",
          4,
          { governance_request_id: deletion.id },
          3,
        );
        assert.equal(approved(), undefined);
        assert.equal(
          db.database
            .prepare(
              "SELECT count(*) n FROM record_versions WHERE record_id=10",
            )
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT count(*) n FROM editorial_governance WHERE target_id=10 AND changes_json IS NOT NULL",
            )
            .get().n,
          0,
        );
        const draft = await mutation(
          "POST",
          "/api/committee-history",
          2,
          { title: "SYNTHETIC", body: "SYNTHETIC", status: "draft" },
          0,
          201,
        );
        const base = "/api/committee-history/" + draft.id;
        assert.equal(
          (await call("PUT", base, 2, { status: "published" }, 1)).status,
          403,
        );
        const publication = await request(
          base,
          2,
          "publish",
          { status: "published" },
          1,
        );
        await review(base, publication, 3);
        await mutation(
          "PUT",
          base,
          4,
          { status: "published", governance_request_id: publication.id },
          1,
        );
        assert.equal(
          db.database
            .prepare("SELECT status FROM committee_history WHERE id=?")
            .get(draft.id).status,
          "published",
        );
        assert.equal(
          (await call("PUT", base, 4, { body: "SYNTHETIC changed" }, 2)).status,
          409,
        );
        assert.equal((await call("DELETE", base, 4, {}, 2)).status, 409);
        const archive = await request(base, 4, "delete", {}, 2);
        await review(base, archive, 1);
        await mutation(
          "DELETE",
          base,
          4,
          { governance_request_id: archive.id },
          2,
        );
        assert.ok(
          db.database
            .prepare("SELECT deleted_at FROM committee_history WHERE id=?")
            .get(draft.id).deleted_at,
        );
        db.database.exec(
          "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(11,'SYNTHETIC','八上','SYNTHETIC base',2,'approved',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(11,'original','SYNTHETIC base',1,'published');",
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/records/11/versions",
              4,
              { name: "alt", body: "SYNTHETIC", status: "published" },
              0,
            )
          ).status,
          409,
        );
        const version = await mutation(
          "POST",
          "/api/records/11/versions",
          4,
          { name: "alt", body: "SYNTHETIC candidate", status: "draft" },
          0,
          201,
        );
        const vp = "/api/record-versions/" + version.id;
        assert.equal(
          (await call("PUT", vp, 4, { status: "published" }, version.revision))
            .status,
          409,
        );
        const versionPublish = await request(
          vp,
          4,
          "publish",
          { status: "published" },
          version.revision,
        );
        await review(vp, versionPublish, 3);
        await mutation(
          "PUT",
          vp,
          4,
          { status: "published", governance_request_id: versionPublish.id },
          version.revision,
        );
        const vr = version.revision + 1;
        assert.equal(
          (await call("PUT", vp, 4, { body: "SYNTHETIC altered" }, vr)).status,
          409,
        );
        assert.equal((await call("DELETE", vp, 4, {}, vr)).status, 409);
        const versionDelete = await request(vp, 4, "delete", {}, vr);
        await review(vp, versionDelete, 1);
        await mutation(
          "DELETE",
          vp,
          4,
          { governance_request_id: versionDelete.id },
          vr,
        );
        assert.equal(
          db.database
            .prepare("SELECT count(*) n FROM record_versions WHERE id=?")
            .get(version.id).n,
          0,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT count(*) n FROM editorial_mutations WHERE response_body LIKE '%SYNTHETIC reviewed%'",
            )
            .get().n,
          0,
          "idempotency receipts never duplicate candidate plaintext",
        );
        // A changed target forbids approval; epoch revocation within the D1 write
        // boundary forbids an approved request from taking effect.
        db.database.exec(
          "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(12,'SYNTHETIC','八上','SYNTHETIC private',2,'approved',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(12,'original','SYNTHETIC private',1,'published');",
        );
        const obsolete = await request(
          "/api/records/12",
          4,
          "revise",
          { content: "SYNTHETIC candidate private" },
          1,
        );
        await mutation("PUT", "/api/records/12", 4, { accessLevel: 1 }, 1);
        assert.equal(
          (await call("PUT", "/api/records/12", 4, { accessLevel: 0 }, 2))
            .status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/12",
              5,
              {
                accessLevel: 0,
                governance: {
                  mode: "urgent",
                  confirmed: true,
                  reason: "SYNTHETIC",
                },
              },
              2,
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/access-level",
              4,
              { recordIds: [11, 12], accessLevel: 0 },
              0,
            )
          ).status,
          409,
        );
        assert.equal(
          db.database
            .prepare("SELECT access_level FROM records WHERE id=12")
            .get().access_level,
          1,
        );
        assert.equal(
          db.database
            .prepare("SELECT changes_json FROM editorial_governance WHERE id=?")
            .get(obsolete.id).changes_json,
          null,
        );
        const stale = await request(
          "/api/records/11",
          4,
          "revise",
          { content: "SYNTHETIC stale" },
          1,
        );
        await mutation("PUT", "/api/records/11", 4, { accessLevel: 0 }, 1);
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/11/governance/" + stale.id + "/review",
              3,
              {
                action: "approve",
                decision_reference: "SYNTHETIC",
                review_confirmed: true,
                collective_confirmed: false,
              },
              1,
            )
          ).status,
          409,
        );
        assert.equal(
          db.database
            .prepare("SELECT status FROM editorial_governance WHERE id=?")
            .get(stale.id).status,
          "stale",
        );
        // Committee and alternate reading assets: independent visibility rules.
        db.database.exec(
          "INSERT INTO committee_history(id,title,body,event_date,status,access_level,author_id,revision) VALUES(91,'SYNTHETIC','SYNTHETIC','2026-04-02','published',0,2,1); INSERT INTO record_versions(id,record_id,name,body,status,access_level,is_original,revision) VALUES(91,11,'SYNTHETIC','SYNTHETIC','published',0,0,1);",
        );
        for (const formalPath of [
          "/api/committee-history/91",
          "/api/record-versions/91",
        ]) {
          await mutation("PUT", formalPath, 1, { accessLevel: 1 }, 1);
          assert.equal(
            (await call("PUT", formalPath, 1, { accessLevel: 0 }, 2)).status,
            409,
          );
          assert.equal(
            (
              await call(
                "PUT",
                formalPath,
                1,
                {
                  accessLevel: 0,
                  governance: {
                    mode: "urgent",
                    confirmed: true,
                    reason: "SYNTHETIC",
                  },
                },
                2,
              )
            ).status,
            403,
          );
          const release = await request(
            formalPath,
            1,
            "revise",
            { accessLevel: 0 },
            2,
          );
          await review(
            formalPath,
            release,
            formalPath.includes("committee") ? 5 : 4,
          );
          await mutation(
            "PUT",
            formalPath,
            1,
            { accessLevel: 0, governance_request_id: release.id },
            2,
          );
        }
        const valid = await request(
          "/api/records/11",
          4,
          "revise",
          { content: "SYNTHETIC guarded" },
          2,
        );
        await review("/api/records/11", valid, 3);
        const before = db.batch.bind(db);
        db.batch = async (stmts) => {
          db.batch = before;
          db.database
            .prepare(
              "UPDATE users SET session_epoch=session_epoch+1 WHERE id=4",
            )
            .run();
          return before(stmts);
        };
        assert.equal(
          (
            await call(
              "PUT",
              "/api/records/11",
              4,
              { content: "SYNTHETIC guarded", governance_request_id: valid.id },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          db.database
            .prepare("SELECT status FROM editorial_governance WHERE id=?")
            .get(valid.id).status,
          "approved",
        );
        assert.equal(
          db.database.prepare("SELECT content FROM records WHERE id=11").get()
            .content,
          "SYNTHETIC base",
        );
      } finally {
        db.close();
      }
    },
  );

test("editorial governance migration preserves legacy content and is repeatable", () => {
  const old = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    const migration = fs.readFileSync(
      new URL("../worker/migration-editorial-governance.sql", import.meta.url),
      "utf8",
    );
    old.database.exec(schema.split("-- Additive governance proceedings")[0]);
    old.database.exec(
      "INSERT INTO users(id,username,password_hash) VALUES(1,'SYNTHETIC','SYNTHETIC'); INSERT INTO records(id,title,grade,content,author_id,status) VALUES(1,'SYNTHETIC','八上','SYNTHETIC immutable',1,'approved'); INSERT INTO committee_history(id,title,body,status,author_id) VALUES(1,'SYNTHETIC','SYNTHETIC legacy','published',1);",
    );
    const before = ["records", "committee_history"].map((t) =>
      old.database.prepare("SELECT * FROM " + t).all(),
    );
    old.database.exec(migration);
    old.database.exec(migration);
    fresh.database.exec(schema);
    assert.deepEqual(
      ["records", "committee_history"].map((t) =>
        old.database.prepare("SELECT * FROM " + t).all(),
      ),
      before,
    );
    assert.deepEqual(
      old.database.prepare("PRAGMA table_info(editorial_governance)").all(),
      fresh.database.prepare("PRAGMA table_info(editorial_governance)").all(),
    );
    assert.equal(
      old.database.prepare("SELECT count(*) n FROM editorial_governance").get()
        .n,
      0,
      "no historical decisions fabricated",
    );
    assert.deepEqual(
      old.database.prepare("PRAGMA foreign_key_check").all(),
      [],
    );
  } finally {
    old.close();
    fresh.close();
  }
});

for (const [name, load] of [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
])
  test(
    name +
      " existing governance list preserves authorized reviewer and website-session boundaries",
    async () => {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema);
        db.database.exec(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'fixture-reviewer','synthetic','Reviewer'),(2,'fixture-user','synthetic','user'),(3,'fixture-author','synthetic','DraftWriter'); INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(10,'SYNTHETIC','八上','SYNTHETIC only',3,'approved',1); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(10,'original','SYNTHETIC only',1,'published');",
        );
        // A pre-existing synthetic governance item, not a real approval or an API mutation.
        db.database
          .prepare(
            "INSERT INTO editorial_governance(id,target_type,target_id,operation,status,base_revision,base_sha256,changes_sha256,reason,major_dispute,requester_id) VALUES(?, 'record',10,'revise','pending',1,?,?,'synthetic fixture',0,3)",
          )
          .run(randomUUID(), "a".repeat(64), "b".repeat(64));
        const app = await load();
        const env = {
          DB: db,
          JWT_SECRET: "synthetic-read-only-governance",
          AUTH_UNIFIED_ENABLED: "true",
        };
        const { createInteractiveSession, revokeInteractiveSession } =
          await import("../functions/_lib/auth/session-store.js");
        const loginRequest = new Request(
          "https://synthetic.example/api/auth/login",
          { method: "POST", headers: { Origin: "https://synthetic.example" } },
        );
        const issue = (userId) =>
          createInteractiveSession(env, loginRequest, {
            userId,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          });
        const reviewer = await issue(1),
          ordinary = await issue(2);
        const legacyReviewer = await signJWT({ userId: 1 }, env.JWT_SECRET),
          legacyOrdinary = await signJWT({ userId: 2 }, env.JWT_SECRET);
        const read = (headers = {}, runtime = env) => {
          const request = new Request(
            "https://synthetic.example/api/records/10/governance",
            { headers: { "X-Record-Management": "true", ...headers } },
          );
          return name === "Worker"
            ? app.fetch(request, runtime, {})
            : app.onRequest({
                request,
                env: runtime,
                params: { path: ["records", "10", "governance"] },
              });
        };
        const sessionHeaders = (session) => ({
          Cookie: session.cookie.split(";")[0],
          "X-Expected-Session": session.session.id,
        });
        const old = await read({ Authorization: "Bearer " + legacyReviewer });
        assert.equal(old.status, 200);
        const oldList = await old.json();
        assert.equal(oldList.items.length, 1);
        const current = await read(sessionHeaders(reviewer));
        assert.equal(current.status, 200);
        assert.deepEqual(await current.json(), oldList);
        assert.equal((await read()).status, 401);
        assert.equal(
          (await read({ Authorization: "Bearer " + legacyOrdinary })).status,
          404,
        );
        assert.equal((await read(sessionHeaders(ordinary))).status, 404);
        assert.equal(
          (
            await read(sessionHeaders(reviewer), {
              ...env,
              AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
            })
          ).status,
          401,
        );
        await revokeInteractiveSession(env, {
          userId: 1,
          sessionId: reviewer.session.id,
        });
        assert.equal((await read(sessionHeaders(reviewer))).status, 401);
        const inactive = await issue(1);
        db.database.prepare("UPDATE users SET is_active=0 WHERE id=1").run();
        assert.equal((await read(sessionHeaders(inactive))).status, 401);
        assert.equal(
          (await read({ Authorization: "Bearer " + legacyReviewer })).status,
          401,
        );
      } finally {
        db.close();
      }
    },
  );

for (const [name, load] of [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
]) {
  test(
    name +
      " approved formal record deletion retains actual session and grouped decision boundaries",
    async () => {
      const db = new IsolatedD1();
      db.database.exec(schema);
      try {
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "DraftWriter"],
          [3, "user"],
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
              "INSERT INTO records(id,title,grade,content,author_id,status,revision) VALUES(?,'SYNTHETIC','八上','SYNTHETIC old',2,'approved',1)",
            )
            .run(id);
          db.database
            .prepare(
              "INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(?,'original','SYNTHETIC old',1,'published')",
            )
            .run(id);
        }
        db.database.exec(
          "INSERT INTO record_relations(source_record_id,target_record_id,relation_type,created_by) VALUES(11,13,'synthetic',4),(12,13,'synthetic',4); INSERT INTO topics(id,title,summary,status,created_by) VALUES(20,'SYNTHETIC','','published',4); INSERT INTO topic_records(topic_id,record_id,display_order) VALUES(20,11,1),(20,12,2)",
        );
        const app = await load();
        const env = {
          DB: db,
          JWT_SECRET: "synthetic-governance-only",
          ALLOW_RESTRICTED_RECORD_ACCESS: "true",
          PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
        };
        const origin = "https://synthetic.example";
        const call = async (
          method,
          path,
          headers,
          body,
          revision = 1,
          key = randomUUID(),
        ) => {
          const request = new Request(origin + path, {
            method,
            headers: {
              Origin: origin,
              "X-Record-Management": "true",
              "Content-Type": "application/json",
              "If-Match": '"' + revision + '"',
              "Idempotency-Key": key,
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
        const old = async (userId) => ({
          Authorization:
            "Bearer " + (await signJWT({ userId }, env.JWT_SECRET)),
        });
        const approvals = {};
        for (const id of [10, 11, 12]) {
          const proposal = await call(
            "POST",
            `/api/records/${id}/governance`,
            await old(4),
            {
              operation: "delete",
              changes: {},
              reason: "SYNTHETIC reason",
              major_dispute: false,
            },
          );
          assert.equal(proposal.status, 201);
          const decision = await proposal.json();
          const approved = await call(
            "PUT",
            `/api/records/${id}/governance/${decision.id}/review`,
            await old(1),
            {
              action: "approve",
              decision_reference: "SYNTHETIC real decision fixture",
              review_confirmed: true,
              collective_confirmed: false,
            },
            decision.revision,
          );
          assert.equal(approved.status, 200);
          approvals[id] = decision.id;
        }
        const oldDelete = await call(
          "DELETE",
          "/api/records/10",
          await old(4),
          { governance_request_id: approvals[10] },
        );
        assert.equal(oldDelete.status, 200);
        assert.equal(
          db.database.prepare("SELECT id FROM records WHERE id=10").get(),
          undefined,
        );
        env.AUTH_UNIFIED_ENABLED = "true";
        env.AUTH_REQUIRE_STAFF_STRONG_AUTH = "true";
        const { createInteractiveSession, revokeInteractiveSession } =
          await import(
            name === "Worker"
              ? "../worker/src/auth/session-store.js"
              : "../functions/_lib/auth/session-store.js"
          );
        const { completeVerifiedAuthentication } = await import(
          name === "Worker"
            ? "../worker/src/auth/session-policy.js"
            : "../functions/_lib/auth/session-policy.js"
        );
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
        const manager = await issue(4, true),
          ordinary = await issue(3, false),
          revoked = await issue(4, true),
          low = await issue(4, false);
        await revokeInteractiveSession(env, {
          userId: 4,
          sessionId: revoked.session.id,
        });
        const cookie = (session) => ({ Cookie: session.cookie.split(";")[0] });
        const state = () =>
          [
            "records",
            "record_versions",
            "record_relations",
            "topic_records",
            "editorial_governance",
            "audit_logs",
          ].map((table) => db.database.prepare("SELECT * FROM " + table).all());
        const before = state();
        const body = { governance_request_id: approvals[11] },
          key = randomUUID();
        for (const session of [ordinary, revoked, low]) {
          assert.ok(
            [401, 403].includes(
              (await call("DELETE", "/api/records/11", cookie(session), body))
                .status,
            ),
          );
          assert.deepEqual(state(), before);
        }
        const required = async () => {
          const result = await call(
            "DELETE",
            "/api/records/11",
            cookie(manager),
            body,
            1,
            key,
          );
          assert.equal(result.status, 401);
          const guidance = await result.json();
          assert.equal(guidance.code, "REAUTH_REQUIRED");
          assert.equal(guidance.purpose, "data_delete");
          assert.equal(
            db.database
              .prepare(
                "SELECT COUNT(*) n FROM editorial_mutations WHERE actor_user_id=4 AND idempotency_key=?",
              )
              .get(key).n,
            0,
          );
          assert.deepEqual(state(), before);
        };
        await required();
        assert.equal(
          (
            await call("POST", "/api/auth/reauth/start", cookie(manager), {
              purpose: "data_delete",
            })
          ).status,
          200,
        );
        await required();
        db.database
          .prepare(
            "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('synthetic-credential',4,'synthetic','synthetic','singleDevice','synthetic',?)",
          )
          .run(Math.floor(Date.now() / 1000));
        // Isolated server-verified result fixture; actual WebAuthn ceremony is covered independently.
        const confirm = (reauthPurpose) =>
          completeVerifiedAuthentication(
            env,
            new Request(origin + "/api/auth/passkeys/reauth/verify", {
              method: "POST",
              headers: { ...cookie(manager), Origin: origin },
            }),
            {
              userId: 4,
              method: "passkey",
              userVerified: true,
              verifiedAt: Math.floor(Date.now() / 1000),
              credentialId: "synthetic-credential",
              purpose: "reauth",
              reauthPurpose,
            },
          );
        assert.equal((await confirm("publication")).status, 200);
        await required();
        assert.equal((await confirm("data_delete")).status, 200);
        db.database
          .prepare("UPDATE auth_sessions SET recent_auth_at=? WHERE id=?")
          .run(Math.floor(Date.now() / 1000) - 301, manager.session.id);
        await required();
        assert.equal((await confirm("data_delete")).status, 200);
        assert.equal(
          (await call("DELETE", "/api/records/13", cookie(manager), {})).status,
          409,
        );
        assert.deepEqual(state(), before);
        assert.equal(
          (await call("DELETE", "/api/records/11", cookie(manager), body, 2))
            .status,
          409,
        );
        assert.deepEqual(state(), before);
        const deleted = await call(
          "DELETE",
          "/api/records/11",
          cookie(manager),
          body,
          1,
          key,
        );
        assert.equal(deleted.status, 200, await deleted.clone().text());
        assert.equal(
          db.database.prepare("SELECT id FROM records WHERE id=11").get(),
          undefined,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM record_versions WHERE record_id=11",
            )
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM record_relations WHERE source_record_id=11 OR target_record_id=11",
            )
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) n FROM topic_records WHERE record_id=11")
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare("SELECT status FROM editorial_governance WHERE id=?")
            .get(approvals[11]).status,
          "executed",
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM audit_logs WHERE action='delete_record' AND target_id=11",
            )
            .get().n,
          1,
        );
        const retained = db.database
          .prepare(
            "SELECT reason,decision_reference,changes_json FROM editorial_governance WHERE id=?",
          )
          .get(approvals[11]);
        assert.equal(retained.decision_reference, null);
        assert.equal(retained.changes_json, null);
        assert.equal(retained.reason, "依法删除：原理由不另存");
        assert.ok(
          db.database.prepare("SELECT id FROM records WHERE id=13").get(),
        );
        const after = state();
        assert.equal(
          (
            await call(
              "DELETE",
              "/api/records/11",
              cookie(manager),
              body,
              1,
              key,
            )
          ).status,
          200,
        );
        assert.deepEqual(state(), after);
        const batch = db.batch.bind(db);
        db.batch = async (statements) => {
          db.batch = batch;
          db.database
            .prepare("UPDATE auth_sessions SET idle_expires_at=? WHERE id=?")
            .run(Math.floor(Date.now() / 1000) - 1, manager.session.id);
          return batch(statements);
        };
        assert.equal(
          (
            await call("DELETE", "/api/records/12", cookie(manager), {
              governance_request_id: approvals[12],
            })
          ).status,
          409,
        );
        assert.deepEqual(state(), after);
      } finally {
        db.close();
      }
    },
  );
}
