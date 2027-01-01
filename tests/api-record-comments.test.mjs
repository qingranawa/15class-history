import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  webcrypto,
} from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
globalThis.crypto ??= webcrypto;
const SECRET = "synthetic-comments-only";
const schema = fs.readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const migration = fs.readFileSync(
  new URL("../worker/migration-record-comments.sql", import.meta.url),
  "utf8",
);
const roots = [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
];
function setup() {
  const d = new IsolatedD1();
  d.database.exec(schema);
  d.database
    .exec(`INSERT INTO users(id,username,password_hash,role) VALUES(1,'SYNTHETIC-CHAIR','synthetic','Chairperson'),(2,'SYNTHETIC-OWNER','synthetic','user'),(3,'SYNTHETIC-REVIEWER','synthetic','Reviewer'),(4,'SYNTHETIC-UNBOUND','synthetic','user'),(5,'SYNTHETIC-OTHER','synthetic','Reviewer');
INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','SYNTHETIC-NAME-ONLY',datetime('now'));
UPDATE users SET roster_exam_no='0424251501' WHERE id=2;
INSERT INTO records(id,title,grade,author_id,status,access_level) VALUES(10,'Synthetic public','八上',1,'approved',0),(11,'Synthetic hidden','八上',1,'approved',6),(12,'Synthetic mixed','八上',1,'approved',0),(13,'Synthetic draft','八上',1,'draft',0),(14,'Synthetic no version','八上',1,'approved',0);
INSERT INTO record_versions(record_id,name,body,is_original,status,access_level) VALUES(10,'public','synthetic',1,'published',0),(11,'hidden','synthetic',1,'published',6),(12,'public','synthetic',1,'published',0),(12,'private','synthetic',0,'published',1),(13,'draft','synthetic',1,'draft',0);`);
  return d;
}
for (const [name, load] of roots)
  test(`${name} online comment: policy, identity, moderation, recusal, visibility, idempotency, rate, atomic withdrawal`, async () => {
    const d = setup(),
      app = await load();
    try {
      const key = randomBytes(32).toString("hex");
      const env = { DB: d, JWT_SECRET: SECRET, RECORD_COMMENTS_DATA_KEY: key };
      const tokens = {};
      for (let i = 1; i <= 5; i++)
        tokens[i] = await signJWT({ userId: i }, SECRET);
      async function call(
        method,
        path,
        user = null,
        body,
        rev,
        idem,
        extra = {},
      ) {
        const headers = { ...extra };
        if (user) headers.Authorization = "Bearer " + (tokens[user] || user);
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (rev != null) headers["If-Match"] = `"${rev}"`;
        if (idem) headers["Idempotency-Key"] = idem;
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
      }
      const api = "/api/record-comments",
        pub = () => call("GET", api + "?record_id=10");
      const notice = "synthetic-v1";
      const b = (text, record_id = 10) => ({
        record_id,
        text,
        notice_version: notice,
        consent: true,
        age_confirmed_14_plus: true,
      });
      const post = (body, user = 2, key = randomUUID(), extra = {}) =>
        call("POST", api, user, body, null, key, extra);
      const count = () =>
        d.database.prepare("SELECT count(*) AS n FROM record_comments").get().n;
      const closed = await (await pub()).json();
      assert.equal(closed.posting_open, false);
      assert.equal(closed.total, 0);
      assert.equal((await post(b("synthetic closed"))).status, 503);
      assert.equal(count(), 0);
      const approved = {
        notice_version: notice,
        privacy_notice: "synthetic approved privacy notice",
        approved_policy_reference: "synthetic approved policy",
        retention_days: 30,
        moderator_user_ids: [1, 3, 5],
        verified_author_user_ids: [3],
      };
      env.RECORD_COMMENTS_POLICY_JSON = JSON.stringify(approved);
      env.RECORD_COMMENTS_POLICY_SHA256 = createHash("sha256")
        .update(JSON.stringify(approved))
        .digest("hex");
      env.RECORD_COMMENTS_POLICY_APPROVED = "true";
      env.RECORD_COMMENTS_RETENTION_APPROVED = "true";
      env.RECORD_COMMENTS_ENABLED = "true";
      assert.equal((await (await pub()).json()).posting_open, true);
      if (name === "Worker") {
        const tick = async (settings) => {
          const tasks = [];
          await app.scheduled({}, settings, {
            waitUntil: (task) => tasks.push(task),
          });
          await Promise.all(tasks);
        };
        const expired = () =>
          d.database
            .prepare(
              "SELECT count(*) AS n FROM record_comment_rate WHERE bucket='expired-synthetic'",
            )
            .get().n;
        d.database.exec(
          "INSERT INTO record_comment_rate VALUES('expired-synthetic',1,0,'synth'),('live-synthetic',1,4102444800,'synth')",
        );
        await tick({ ...env, RECORD_COMMENTS_RETENTION_APPROVED: "false" });
        assert.equal(expired(), 1, "no retention opt in");
        await tick({ ...env, RECORD_COMMENTS_POLICY_SHA256: "0".repeat(64) });
        assert.equal(
          expired(),
          1,
          "stale policy pin must not authorize scheduled cleanup",
        );
        await tick({ ...env, RECORD_COMMENTS_POLICY_APPROVED: "false" });
        assert.equal(expired(), 1, "no policy approval");
        await tick({ ...env, RECORD_COMMENTS_DATA_KEY: "" });
        assert.equal(expired(), 1, "missing data key");
        await tick({ ...env, RECORD_COMMENTS_ENABLED: "false" });
        assert.equal(
          expired(),
          0,
          "approved cleanup remains possible with intake closed",
        );
        assert.equal(
          d.database
            .prepare(
              "SELECT count(*) AS n FROM record_comment_rate WHERE bucket='live-synthetic'",
            )
            .get().n,
          1,
        );
      }

      d.database.exec("UPDATE users SET role='user' WHERE id IN (1,3,5)");
      assert.equal((await (await pub()).json()).posting_open, false);
      assert.equal((await post(b("synthetic absent moderator"))).status, 503);
      d.database.exec(
        "UPDATE users SET role='Chairperson' WHERE id=1; UPDATE users SET role='Reviewer' WHERE id IN (3,5)",
      );
      assert.equal(
        (await post(b("synthetic unauthenticated"), null)).status,
        401,
      );
      assert.equal((await post(b("synthetic unbound"), 4)).status, 403);
      for (const v of [false, undefined, "true"]) {
        const body = b("synthetic age");
        if (v === undefined) delete body.age_confirmed_14_plus;
        else body.age_confirmed_14_plus = v;
        assert.equal((await post(body)).status, 403);
      }
      assert.equal(
        (
          await post({
            ...b("synthetic impersonation"),
            author: "SYNTHETIC-OTHER",
          })
        ).status,
        400,
      );
      assert.equal(
        (await post({ ...b("synthetic stale"), notice_version: "stale" }))
          .status,
        400,
      );
      assert.equal((await post(b("email synthetic@example.test"))).status, 400);
      assert.equal(
        (
          await post(b("synthetic cross-origin"), 2, randomUUID(), {
            Origin: "https://wrong.invalid",
          })
        ).status,
        403,
      );
      for (const id of [11, 12, 13, 14, 999]) {
        const r = await call(
          "GET",
          api + "?record_id=" + id,
          1,
          undefined,
          null,
          null,
          { "X-Record-Management": "true" },
        );
        assert.equal(r.status, 404);
        assert.equal((await post(b("hidden synthetic", id))).status, 404);
      }
      assert.equal(count(), 0);
      // Actual private plugin credential cannot use comments as an auth bypass.
      const cred = await call("POST", "/api/plugin-credentials", 1, {
        request_id: randomUUID(),
        scopes: ["rights:read", "rights:review"],
        expires_in_seconds: 900,
      });
      assert.equal(cred.status, 201);
      const plugin = (await cred.json()).token;
      assert.equal((await post(b("plugin synthetic"), plugin)).status, 403);
      assert.equal((await call("GET", api + "/admin", plugin)).status, 403);
      const payload = b("SYNTHETIC PRIVATE PENDING comment"),
        idem = randomUUID();
      let r = await post(payload, 2, idem);
      assert.equal(r.status, 201, await r.clone().text());
      const comment = await r.json();
      assert.equal(comment.status, "pending");
      assert.match(comment.author, /^留声者-[A-F0-9]{12}$/);
      assert.ok(!JSON.stringify(comment).includes("SYNTHETIC-OWNER"));
      r = await post(payload, 2, idem);
      assert.equal(r.status, 200);
      assert.equal((await r.json()).id, comment.id);
      assert.equal(count(), 1);
      assert.equal(
        (await post({ ...payload, text: "different" }, 2, idem)).status,
        409,
      );
      assert.equal((await (await pub()).json()).total, 0);
      assert.ok(
        !JSON.stringify(
          d.database.prepare("SELECT * FROM record_comments").all(),
        ).includes(payload.text),
      );
      const mine = await (
        await call("GET", api + "/mine?record_id=10", 2)
      ).json();
      assert.equal(mine.total, 1);
      assert.equal(mine.items[0].text, payload.text);
      assert.equal(mine.can_post, true);
      assert.equal(
        (await (await call("GET", api + "/mine?record_id=10", 4)).json()).total,
        0,
      );
      const cookieEnv = { ...env, AUTH_UNIFIED_ENABLED: "true" };
      const { createInteractiveSession, revokeInteractiveSession } =
        await import("../functions/_lib/auth/session-store.js");
      const loginRequest = new Request(
        "https://synthetic.example/api/auth/login",
        {
          method: "POST",
          headers: { Origin: "https://synthetic.example" },
        },
      );
      const issue = (userId) =>
        createInteractiveSession(cookieEnv, loginRequest, {
          userId,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        });
      const owner = await issue(2);
      const other = await issue(4);
      const listOwn = (session, recordId = 10) => {
        const request = new Request(
          "https://synthetic.example" + api + "/mine?record_id=" + recordId,
          {
            headers: session
              ? {
                  Cookie: session.cookie.split(";")[0],
                  "X-Expected-Session": session.session.id,
                }
              : {},
          },
        );
        return name === "Worker"
          ? app.fetch(request, cookieEnv, {})
          : app.onRequest({
              request,
              env: cookieEnv,
              params: { path: ["record-comments", "mine"] },
            });
      };
      assert.equal((await listOwn()).status, 401);
      const cookieHistory = await listOwn(owner);
      assert.equal(cookieHistory.status, 200);
      assert.deepEqual(await cookieHistory.json(), mine);
      const otherList = await listOwn(other);
      assert.equal(otherList.status, 200);
      assert.deepEqual(
        await otherList.json(),
        await (await call("GET", api + "/mine?record_id=10", 4)).json(),
      );
      assert.equal((await listOwn(owner, 11)).status, 404);
      assert.equal((await listOwn(owner, 12)).status, 404);
      await revokeInteractiveSession(cookieEnv, {
        userId: 2,
        sessionId: owner.session.id,
      });
      assert.equal((await listOwn(owner)).status, 401);

      assert.equal((await call("GET", api + "/admin", 2)).status, 403);
      const q = await (
        await call("GET", api + "/admin?status=pending", 3)
      ).json();
      assert.equal(q.statistics.pending, 1);
      assert.equal(q.items[0].can_moderate, true);
      assert.ok(!JSON.stringify(q).includes("SYNTHETIC-OWNER"));
      const filtered = await (
        await call(
          "GET",
          api + "/admin?status=pending&record_id=10&page=1&page_size=20",
          3,
        )
      ).json();
      assert.equal(filtered.total, 1);
      assert.equal(filtered.statistics.pending, 1);
      assert.equal(filtered.items[0].record_id, 10);
      assert.equal(
        (await call("GET", api + "/admin?record_id=11", 3)).status,
        404,
      );
      assert.equal(
        (await call("GET", api + "/admin?record_id=10", 2)).status,
        403,
      );

      const moderate = (
        id,
        action,
        user,
        rev,
        idem = randomUUID(),
        extra = {},
      ) =>
        call(
          "PUT",
          api + "/admin/" + id,
          user,
          { action, ...extra },
          rev,
          idem,
        );
      assert.equal((await moderate(comment.id, "approve", 3, 1)).status, 400);
      assert.equal((await moderate(comment.id, "reject", 3, 1)).status, 400);
      assert.equal(
        (
          await moderate(comment.id, "approve", 3, 99, randomUUID(), {
            review_confirmed: true,
          })
        ).status,
        409,
      );
      // Real concurrent record publication change between precheck and mutation.
      const originalBatch = d.batch.bind(d);
      d.batch = async (statements) => {
        d.batch = originalBatch;
        d.database.exec(
          "UPDATE record_versions SET access_level=1 WHERE record_id=10",
        );
        return originalBatch(statements);
      };
      assert.equal(
        (
          await moderate(comment.id, "approve", 3, 1, randomUUID(), {
            review_confirmed: true,
          })
        ).status,
        409,
      );
      assert.equal(
        d.database
          .prepare("SELECT status FROM record_comments WHERE id=?")
          .get(comment.id).status,
        "pending",
      );
      assert.equal(
        d.database
          .prepare("SELECT count(*) AS n FROM record_comment_events")
          .get().n,
        1,
      );
      d.database.exec(
        "UPDATE record_versions SET access_level=0 WHERE record_id=10",
      );
      const mk = randomUUID();
      r = await moderate(comment.id, "approve", 3, 1, mk, {
        review_confirmed: true,
      });
      assert.equal(r.status, 200, await r.clone().text());
      const accepted = await r.json();
      assert.equal(accepted.status, "approved");
      for (const action of ["hide", "restore", "report"]) {
        assert.equal(
          (await moderate(comment.id, action, 3, accepted.revision)).status,
          400,
        );
      }
      assert.equal(
        d.database
          .prepare("SELECT status FROM record_comments WHERE id=?")
          .get(comment.id).status,
        "approved",
      );

      assert.equal(accepted.revision, 2);
      assert.equal(
        (
          await moderate(comment.id, "approve", 3, 1, mk, {
            review_confirmed: true,
          })
        ).status,
        200,
      );
      assert.equal(
        d.database
          .prepare("SELECT count(*) AS n FROM record_comment_events")
          .get().n,
        2,
      );
      const publicList = await (await pub()).json();
      assert.equal(publicList.total, 1);
      assert.deepEqual(Object.keys(publicList.items[0]).sort(), [
        "author",
        "created_at",
        "id",
        "text",
      ]);
      assert.equal(publicList.items[0].text, payload.text);
      // Changing policy while retaining a prior approval cannot make hidden comments public.
      env.RECORD_COMMENTS_POLICY_JSON = JSON.stringify({
        ...approved,
        privacy_notice: "UNAPPROVED NEW NOTICE",
      });
      assert.equal((await (await pub()).json()).total, 0);
      env.RECORD_COMMENTS_POLICY_JSON = JSON.stringify(approved);
      // A moderator cannot approve his or her own comment.
      r = await post(b("synthetic reviewer contribution"), 3);
      assert.equal(r.status, 201, await r.clone().text());
      const own = await r.json();
      assert.equal(
        (
          await moderate(own.id, "approve", 3, 1, randomUUID(), {
            review_confirmed: true,
          })
        ).status,
        404,
      );
      r = await moderate(own.id, "reject", 5, 1, randomUUID(), {
        reason: "synthetic reason",
      });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).status, "rejected");
      assert.equal((await (await pub()).json()).total, 1);
      // Wrong user cannot withdraw; author can withdraw after record hidden without any public payload.
      assert.equal(
        (
          await call(
            "POST",
            api + "/" + comment.id + "/withdraw",
            4,
            {},
            2,
            randomUUID(),
          )
        ).status,
        404,
      );
      d.database.exec("UPDATE records SET access_level=6 WHERE id=10");
      assert.equal((await pub()).status, 404);
      const wkey = randomUUID();
      delete env.RECORD_COMMENTS_DATA_KEY;
      r = await call(
        "POST",
        api + "/" + comment.id + "/withdraw",
        2,
        {},
        2,
        wkey,
      );
      assert.equal(r.status, 200);
      assert.equal((await r.json()).status, "withdrawn");
      assert.equal(
        (
          await call(
            "POST",
            api + "/" + comment.id + "/withdraw",
            2,
            {},
            2,
            wkey,
          )
        ).status,
        200,
      );
      assert.equal(
        d.database
          .prepare("SELECT text_payload FROM record_comments WHERE id=?")
          .get(comment.id).text_payload,
        "",
      );
      env.RECORD_COMMENTS_DATA_KEY = key;
      d.database.exec("UPDATE records SET access_level=0 WHERE id=10");
      assert.equal((await (await pub()).json()).total, 0);
      // Revocation prevents further posting even with valid old JWT.
      d.database.exec(
        "UPDATE class_roster SET revoked_at=datetime('now') WHERE exam_no='0424251501'",
      );
      assert.equal((await post(b("synthetic former member"))).status, 403);
      d.database.exec(
        "UPDATE class_roster SET revoked_at=NULL WHERE exam_no='0424251501'",
      );
      // Aborted event insert rolls back the comment itself (synthetic failure, no production data).
      d.database.exec(
        "CREATE TRIGGER fail_comment_event BEFORE INSERT ON record_comment_events WHEN NEW.action='submit' BEGIN SELECT RAISE(ABORT,'synthetic event failure'); END;",
      );
      const n = count();
      assert.equal((await post(b("synthetic rollback"), 3)).status, 503);
      assert.equal(count(), n);
      d.database.exec("DROP TRIGGER fail_comment_event");
      // Normal verified owner submits a synthetic comment using the website
      // session. Publication still requires the existing moderator workflow.
      const currentAuthor = await issue(2);
      const cookiePost = (
        session,
        form,
        idempotency = randomUUID(),
        runtime = cookieEnv,
      ) => {
        const request = new Request("https://synthetic.example" + api, {
          method: "POST",
          headers: {
            Origin: "https://synthetic.example",
            "Content-Type": "application/json",
            "Idempotency-Key": idempotency,
            ...(session
              ? {
                  Cookie: session.cookie.split(";")[0],
                  "X-Expected-Session": session.session.id,
                }
              : {}),
          },
          body: JSON.stringify(form),
        });
        return name === "Worker"
          ? app.fetch(request, runtime, {})
          : app.onRequest({
              request,
              env: runtime,
              params: { path: ["record-comments"] },
            });
      };
      const ownForm = b("synthetic website session comment");
      const cookieKey = randomUUID();
      const cookieSubmitted = await cookiePost(
        currentAuthor,
        ownForm,
        cookieKey,
      );
      assert.equal(cookieSubmitted.status, 201);
      const cookieComment = await cookieSubmitted.json();
      assert.equal(cookieComment.status, "pending");
      assert.equal(
        d.database
          .prepare("SELECT author_user_id FROM record_comments WHERE id=?")
          .get(cookieComment.id).author_user_id,
        2,
      );
      assert.equal((await (await pub()).json()).total, 0);
      const cookieOwnList = await listOwn(currentAuthor);
      assert.ok(
        (await cookieOwnList.json()).items.some(
          (item) => item.id === cookieComment.id && item.text === ownForm.text,
        ),
      );
      assert.ok(
        !(await (await listOwn(other)).json()).items.some(
          (item) => item.id === cookieComment.id,
        ),
      );
      const countAccepted = count();
      assert.equal(
        (await cookiePost(currentAuthor, ownForm, cookieKey)).status,
        200,
      );
      assert.equal(
        (await cookiePost(null, b("synthetic unauthenticated cookie request")))
          .status,
        401,
      );
      assert.equal(
        (
          await cookiePost(currentAuthor, {
            ...b("synthetic consent"),
            consent: false,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await cookiePost(currentAuthor, {
            ...b("synthetic age"),
            age_confirmed_14_plus: false,
          })
        ).status,
        403,
      );
      assert.equal(
        (await cookiePost(currentAuthor, b("synthetic hidden", 11))).status,
        404,
      );
      assert.equal(
        (
          await cookiePost(currentAuthor, b("synthetic closed"), randomUUID(), {
            ...cookieEnv,
            RECORD_COMMENTS_ENABLED: "false",
          })
        ).status,
        503,
      );
      // Verify the existing author withdrawal even after intake is closed.
      const withdrawCookie = (
        session,
        key = randomUUID(),
        expected = cookieComment.revision,
        runtime = { ...cookieEnv, RECORD_COMMENTS_ENABLED: "false" },
      ) => {
        const path = ["record-comments", cookieComment.id, "withdraw"];
        const request = new Request(
          "https://synthetic.example/api/" + path.join("/"),
          {
            method: "POST",
            headers: {
              Origin: "https://synthetic.example",
              "Content-Type": "application/json",
              "Idempotency-Key": key,
              "If-Match": '"' + expected + '"',
              ...(session
                ? {
                    Cookie: session.cookie.split(";")[0],
                    "X-Expected-Session": session.session.id,
                  }
                : {}),
            },
            body: "{}",
          },
        );
        return name === "Worker"
          ? app.fetch(request, runtime, {})
          : app.onRequest({ request, env: runtime, params: { path } });
      };
      const withdrawalSnapshot = () => ({
        row: {
          ...d.database
            .prepare(
              "SELECT status,revision,text_payload,reason_payload,expires_at FROM record_comments WHERE id=?",
            )
            .get(cookieComment.id),
        },
        events: d.database
          .prepare(
            "SELECT count(*) n FROM record_comment_events WHERE comment_id=?",
          )
          .get(cookieComment.id).n,
        actions: d.database
          .prepare(
            "SELECT count(*) n FROM record_comment_actions WHERE comment_id=?",
          )
          .get(cookieComment.id).n,
      });
      const originalWithdrawal = withdrawalSnapshot();
      assert.equal((await withdrawCookie(null)).status, 401);
      assert.equal((await withdrawCookie(other)).status, 404);
      const revokedWithdrawal = await issue(2);
      await revokeInteractiveSession(cookieEnv, {
        userId: 2,
        sessionId: revokedWithdrawal.session.id,
      });
      assert.equal((await withdrawCookie(revokedWithdrawal)).status, 401);
      const expiredWithdrawal = await issue(2);
      d.database
        .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
        .run(expiredWithdrawal.session.id);
      assert.equal((await withdrawCookie(expiredWithdrawal)).status, 401);
      const missingWithdrawal = await issue(2);
      d.database
        .prepare("DELETE FROM auth_sessions WHERE id=?")
        .run(missingWithdrawal.session.id);
      assert.equal((await withdrawCookie(missingWithdrawal)).status, 401);
      const inactiveWithdrawal = await issue(2);
      d.database.prepare("UPDATE users SET is_active=0 WHERE id=2").run();
      assert.equal((await withdrawCookie(inactiveWithdrawal)).status, 401);
      d.database.prepare("UPDATE users SET is_active=1 WHERE id=2").run();
      d.database.prepare("UPDATE users SET role='Reviewer' WHERE id=2").run();
      assert.equal(
        (
          await withdrawCookie(
            currentAuthor,
            randomUUID(),
            cookieComment.revision,
            {
              ...cookieEnv,
              RECORD_COMMENTS_ENABLED: "false",
              AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
            },
          )
        ).status,
        401,
      );
      d.database.prepare("UPDATE users SET role='user' WHERE id=2").run();
      assert.deepEqual(withdrawalSnapshot(), originalWithdrawal);
      // Exercise the post-fix local persistence boundary with the isolated
      // D1 test double and verify there is no partial privacy/audit change.
      const atomicWithdrawal = await issue(2);
      const originalWithdrawalBatch = d.batch.bind(d);
      d.batch = async (statements) => {
        d.batch = originalWithdrawalBatch;
        d.database
          .prepare("UPDATE auth_sessions SET revoked_at=1 WHERE id=?")
          .run(atomicWithdrawal.session.id);
        return originalWithdrawalBatch(statements);
      };
      try {
        assert.equal((await withdrawCookie(atomicWithdrawal)).status, 409);
      } finally {
        d.batch = originalWithdrawalBatch;
      }
      assert.deepEqual(withdrawalSnapshot(), originalWithdrawal);
      d.batch = async (statements) => {
        d.batch = originalWithdrawalBatch;
        d.database
          .prepare("UPDATE record_comments SET revision=revision+1 WHERE id=?")
          .run(cookieComment.id);
        return originalWithdrawalBatch(statements);
      };
      try {
        assert.equal((await withdrawCookie(currentAuthor)).status, 409);
      } finally {
        d.batch = originalWithdrawalBatch;
      }
      assert.deepEqual(withdrawalSnapshot(), {
        ...originalWithdrawal,
        row: {
          ...originalWithdrawal.row,
          revision: originalWithdrawal.row.revision + 1,
        },
      });
      const latestRevision = cookieComment.revision + 1;
      const withdrawalKey = randomUUID();
      d.database.exec("UPDATE records SET access_level=6 WHERE id=10");
      const cookieWithdrawal = await withdrawCookie(
        currentAuthor,
        withdrawalKey,
        latestRevision,
        {
          ...cookieEnv,
          RECORD_COMMENTS_ENABLED: "false",
          RECORD_COMMENTS_DATA_KEY: "",
        },
      );
      d.database.exec("UPDATE records SET access_level=0 WHERE id=10");
      assert.equal(cookieWithdrawal.status, 200);
      assert.equal((await cookieWithdrawal.json()).status, "withdrawn");
      assert.equal(
        d.database
          .prepare("SELECT text_payload FROM record_comments WHERE id=?")
          .get(cookieComment.id).text_payload,
        "",
      );
      assert.equal(
        (await withdrawCookie(currentAuthor, withdrawalKey, latestRevision))
          .status,
        200,
      );
      assert.equal(
        (await withdrawCookie(currentAuthor, randomUUID(), latestRevision + 1))
          .status,
        409,
      );
      assert.equal(withdrawalSnapshot().row.reason_payload, "");
      assert.equal(
        withdrawalSnapshot().row.expires_at,
        originalWithdrawal.row.expires_at,
      );
      assert.equal(withdrawalSnapshot().events, originalWithdrawal.events + 1);
      assert.equal(
        withdrawalSnapshot().actions,
        originalWithdrawal.actions + 1,
      );
      await revokeInteractiveSession(cookieEnv, {
        userId: 2,
        sessionId: currentAuthor.session.id,
      });
      assert.equal((await withdrawCookie(currentAuthor)).status, 401);
      assert.equal(
        (await cookiePost(currentAuthor, b("synthetic expired session")))
          .status,
        401,
      );
      const expired = await issue(2);
      d.database
        .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
        .run(expired.session.id);
      assert.equal(
        (await cookiePost(expired, b("synthetic expired"))).status,
        401,
      );
      const missing = await issue(2);
      d.database
        .prepare("DELETE FROM auth_sessions WHERE id=?")
        .run(missing.session.id);
      assert.equal(
        (await cookiePost(missing, b("synthetic missing session"))).status,
        401,
      );
      const inactive = await issue(2);
      d.database.prepare("UPDATE users SET is_active=0 WHERE id=2").run();
      assert.equal(
        (await cookiePost(inactive, b("synthetic inactive"))).status,
        401,
      );
      d.database.prepare("UPDATE users SET is_active=1 WHERE id=2").run();
      const staff = await issue(3);
      assert.equal(
        (
          await cookiePost(
            staff,
            b("synthetic stronger policy"),
            randomUUID(),
            { ...cookieEnv, AUTH_REQUIRE_STAFF_STRONG_AUTH: "true" },
          )
        ).status,
        401,
      );
      assert.equal(
        (await cookiePost(other, b("synthetic unverified"))).status,
        403,
      );
      assert.equal(count(), countAccepted);
      // Isolated persistence boundary acceptance: the repository's existing
      // D1 test double models a session becoming invalid during local save.
      // Only the guarded post-fix transaction is exercised here.
      const localAuthor = await issue(3);
      const eventCount = () =>
        d.database.prepare("SELECT count(*) n FROM record_comment_events").get()
          .n;
      const initialEvents = eventCount();
      const originalWriteBatch = d.batch.bind(d);
      let localBatches = 0;
      d.batch = async (statements) => {
        if (++localBatches === 2) {
          d.database
            .prepare("UPDATE auth_sessions SET revoked_at=1 WHERE id=?")
            .run(localAuthor.session.id);
        }
        return originalWriteBatch(statements);
      };
      try {
        assert.equal(
          (await cookiePost(localAuthor, b("synthetic unavailable session")))
            .status,
          409,
        );
      } finally {
        d.batch = originalWriteBatch;
      }
      assert.equal(count(), countAccepted);
      assert.equal(eventCount(), initialEvents);
      // Rate limit must not consume the global quota on repeated user rejection.
      // One allowed entry above used the same owner's current quota.
      for (let i = 0; i < 3; i++)
        assert.equal((await post(b("synthetic rate " + i), 2)).status, 201);
      const globalHash = createHmac("sha256", Buffer.from(key, "hex"))
        .update("comment-rate-global\0" + Math.floor(Date.now() / 1000 / 600))
        .digest("hex");
      const before = d.database
        .prepare("SELECT count FROM record_comment_rate WHERE bucket=?")
        .get(globalHash).count;
      assert.equal((await post(b("synthetic over quota"), 2)).status, 429);
      assert.equal((await post(b("synthetic repeated quota"), 2)).status, 429);
      assert.equal(
        d.database
          .prepare("SELECT count FROM record_comment_rate WHERE bucket=?")
          .get(globalHash).count,
        before,
      );
      // Real expiry and linked record deletion remove private content and dependent data.
      d.database.exec(
        "UPDATE record_comments SET expires_at=0 WHERE status='pending'",
      );
      assert.equal(
        (await call("POST", api + "/admin/maintenance", 1, {})).status,
        200,
      );
      assert.equal(
        d.database
          .prepare(
            "SELECT count(*) AS n FROM record_comments WHERE status='pending'",
          )
          .get().n,
        0,
      );
      d.database.exec("DELETE FROM records WHERE id=10");
      assert.equal(count(), 0);
      assert.equal(
        d.database
          .prepare("SELECT count(*) AS n FROM record_comment_events")
          .get().n,
        0,
      );
      assert.deepEqual(
        d.database.prepare("PRAGMA foreign_key_check").all(),
        [],
      );
    } finally {
      d.close();
    }
  });
test("additive comment migration is repeatable and preserves baseline rows", () => {
  const d = new IsolatedD1();
  try {
    d.database.exec(schema.split("-- Independent online record commentary")[0]);
    d.database.exec(
      "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-old','synthetic')",
    );
    const before = d.database.prepare("SELECT * FROM users").all();
    d.database.exec(migration);
    d.database.exec(migration);
    assert.deepEqual(d.database.prepare("SELECT * FROM users").all(), before);
    assert.equal(
      d.database.prepare("SELECT count(*) AS n FROM record_comments").get().n,
      0,
    );
    assert.deepEqual(d.database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    d.close();
  }
});
