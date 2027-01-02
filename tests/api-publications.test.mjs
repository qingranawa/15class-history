import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const hash = (x) => createHash("sha256").update(x).digest("hex");
const migration = readFileSync(
  new URL("../worker/migration-announcements.sql", import.meta.url),
  "utf8",
);
const categoriesMigration = readFileSync(
  new URL("../worker/migration-publication-categories.sql", import.meta.url),
  "utf8",
);
test("publication migrations are additive, repeatable and identical to fresh schema", () => {
  const before = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    before.database.exec(
      schema.replace(categoriesMigration, "").replace(migration, ""),
    );
    fresh.database.exec(schema);
    const objects = (db) =>
      db.database
        .prepare(
          "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
    const legacy = objects(before);
    before.database.exec(migration);
    before.database.exec(migration);
    before.database.exec(categoriesMigration);
    before.database.exec(categoriesMigration);
    assert.deepEqual(objects(before), objects(fresh));
    const after = new Map(objects(before).map((x) => [x.name, x]));
    for (const x of legacy) assert.deepEqual(after.get(x.name), x);
    assert.equal(
      before.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    before.close();
    fresh.close();
  }
});
test("initial publication categories are exactly seeded, idempotent and preserve administrator changes", () => {
  const db = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    db.database.exec(schema.replace(categoriesMigration, ""));
    fresh.database.exec(schema);
    const rows = (d) =>
      d.database
        .prepare(
          "SELECT id,kind,name,active,revision,last_mutation FROM publication_categories ORDER BY id",
        )
        .all();
    assert.equal(rows(db).length, 0);
    db.database.exec(categoriesMigration);
    db.database.exec(categoriesMigration);
    const initial = rows(db);
    assert.deepEqual(initial, rows(fresh));
    assert.equal(initial.length, 20);
    assert.equal(initial.filter((c) => c.kind === "announcement").length, 8);
    assert.equal(initial.filter((c) => c.kind === "document").length, 12);
    const expectedAnnouncement = [
      "委员会公告",
      "编纂公告",
      "人事公告",
      "制度公告",
      "权利保障公告",
      "系统公告",
      "通知与公示",
      "其他公告",
    ];
    const expectedDocument = [
      "委员会决议",
      "委员会决定",
      "委员会通知",
      "编纂工作文件",
      "制度及规范性文件",
      "人事任免文件",
      "工作计划",
      "工作报告",
      "审查报告",
      "专项工作文件",
      "会议纪要",
      "其他正式文件",
    ];
    assert.deepEqual(
      initial
        .filter((c) => c.kind === "announcement")
        .map((c) => c.name)
        .sort(),
      expectedAnnouncement.sort(),
    );
    assert.deepEqual(
      initial
        .filter((c) => c.kind === "document")
        .map((c) => c.name)
        .sort(),
      expectedDocument.sort(),
    );
    assert.equal(new Set(initial.map((c) => c.id)).size, 20);
    for (const c of initial)
      assert.match(
        c.id,
        /^CAT-[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
      );
    const renamed = initial[0],
      disabled = initial[1];
    db.database
      .prepare(
        "UPDATE publication_categories SET name=?,revision=3,active=0,last_mutation=? WHERE id=?",
      )
      .run("合成管理员改名", "synthetic-rename", renamed.id);
    db.database
      .prepare(
        "UPDATE publication_categories SET active=0,revision=2,last_mutation=? WHERE id=?",
      )
      .run("synthetic-disable", disabled.id);
    const snapshot = rows(db);
    db.database.exec(categoriesMigration);
    assert.deepEqual(rows(db), snapshot);
    const other = new IsolatedD1();
    try {
      other.database.exec(schema.replace(categoriesMigration, ""));
      other.database
        .prepare(
          "INSERT INTO publication_categories(id,kind,name,active,revision,last_mutation) VALUES (?,?,?,?,?,?)",
        )
        .run(
          "CAT-" + crypto.randomUUID(),
          renamed.kind,
          renamed.name,
          0,
          7,
          "synthetic-existing",
        );
      const existing = rows(other)[0];
      other.database.exec(categoriesMigration);
      other.database.exec(categoriesMigration);
      assert.equal(rows(other).length, 20);
      assert.deepEqual(
        rows(other).find((c) => c.id === existing.id),
        existing,
      );
      assert.ok(!rows(other).some((c) => c.id === renamed.id));
    } finally {
      other.close();
    }
    for (const t of [
      "announcements",
      "committee_documents",
      "publication_versions",
      "publication_audit",
      "publication_notice_reads",
    ])
      assert.equal(
        db.database.prepare("SELECT COUNT(*) n FROM " + t).get().n,
        0,
      );
  } finally {
    db.close();
    fresh.close();
  }
});
const fixtures = [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages", () => import("../functions/api/[[path]].js")],
];
for (const [name, load] of fixtures)
  test(
    name +
      " publication review, visibility, immutable revision, attachment and notice",
    async () => {
      const db = new IsolatedD1(),
        mod = await load(),
        env = { DB: db, JWT_SECRET: "synthetic-publication-secret" };
      try {
        db.database.exec(schema);
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "ExecutiveDeputyChair"],
          [3, "user"],
          [4, "DraftWriter"],
        ])
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES (?,?,?,?)",
            )
            .run(id, "fixture-" + id, "synthetic", role);
        const tokens = {};
        for (const id of [1, 2, 3, 4])
          tokens[id] = await signJWT(
            { userId: id, exp: Math.floor(Date.now() / 1000) + 3600 },
            env.JWT_SECRET,
          );
        async function call(
          path,
          method = "GET",
          body,
          actor,
          revision,
          key = crypto.randomUUID(),
        ) {
          const req = new Request("https://synthetic.invalid" + path, {
            method,
            headers: {
              ...(body ? { "Content-Type": "application/json" } : {}),
              ...(actor ? { Authorization: "Bearer " + tokens[actor] } : {}),
              ...(revision != null ? { "If-Match": `"${revision}"` } : {}),
              "Idempotency-Key": key,
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          const response =
            name === "Worker"
              ? await mod.default.fetch(req, env, {})
              : await mod.onRequest({
                  request: req,
                  env,
                  params: { path: path.split("?")[0].slice(5).split("/") },
                });
          let value;
          try {
            value = await response.clone().json();
          } catch {
            value = await response.text();
          }
          return { status: response.status, value };
        }
        const admin = "/api/publications/admin/announcement",
          payload = {
            title: "合成测试公告",
            summary: "合成摘要",
            body: "合成 Markdown",
            category_id: null,
            issuer: "合成机构",
            signatory: "合成落款",
            issue_date: "2026-01-01",
            visibility: "explicit",
            audience_user_ids: [3],
            important: true,
            pinned: false,
            number: null,
          };
        assert.equal((await call(admin, "POST", payload, 4)).status, 403);
        const create = await call(admin, "POST", payload, 1);
        assert.equal(create.status, 201);
        const doc = create.value,
          id = doc.id,
          p = admin + "/" + id;
        assert.equal(
          (await call(p + "/action", "POST", { action: "submit" }, 1, 1))
            .status,
          200,
        );
        assert.equal(
          (await call(p + "/action", "POST", { action: "approve" }, 2, 2))
            .status,
          403,
        );
        env.PUBLICATIONS_POLICY = JSON.stringify({
          reference: "SYNTHETIC-APPROVED-REFERENCE",
          review_ids: [2],
          publish_ids: [1],
          effect_ids: [1],
          visibility_ids: [1],
          category_ids: [1],
          decisions: ["publish", "withdraw"].map((action) => ({
            publication_id: id,
            action,
            reference: "SYNTHETIC-DECISION",
          })),
        });
        env.PUBLICATIONS_POLICY_SHA256 = hash(env.PUBLICATIONS_POLICY);
        assert.equal(
          (await call(p + "/action", "POST", { action: "approve" }, 1, 2))
            .status,
          403,
        );
        assert.equal(
          (await call(p + "/action", "POST", { action: "approve" }, 2, 2))
            .status,
          200,
        );
        assert.equal(
          (
            await call(
              p + "/action",
              "POST",
              { action: "publish", authority_reference: "SYNTHETIC-DECISION" },
              1,
              3,
            )
          ).status,
          200,
        );
        assert.equal((await call("/api/announcements/" + id)).status, 404);
        assert.equal((await call("/api/announcements?q=合成")).value.total, 0);
        assert.equal(
          (await call("/api/announcements/" + id, "GET", null, 3)).value.body,
          "合成 Markdown",
        );
        assert.equal(
          (await call("/api/announcements/" + id, "GET", null, 4)).status,
          404,
        );
        assert.equal(
          (await call("/api/publications/notices", "GET", null, 3)).value.total,
          1,
        );
        // The signed-in recipient keeps the same existing audience-filtered
        // list when using the new site session; no other route is exercised.
        const cookieEnv = { ...env, AUTH_UNIFIED_ENABLED: "true" };
        const { createInteractiveSession, revokeInteractiveSession } =
          await import("../functions/_lib/auth/session-store.js");
        const loginRequest = new Request(
          "https://synthetic.invalid/api/auth/login",
          {
            method: "POST",
            headers: { Origin: "https://synthetic.invalid" },
          },
        );
        const issue = (userId) =>
          createInteractiveSession(cookieEnv, loginRequest, {
            userId,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          });
        const recipient = await issue(3);
        const other = await issue(4);
        const listNotices = (session) => {
          const request = new Request(
            "https://synthetic.invalid/api/publications/notices",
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
            ? mod.default.fetch(request, cookieEnv, {})
            : mod.onRequest({
                request,
                env: cookieEnv,
                params: { path: ["publications", "notices"] },
              });
        };
        assert.equal((await listNotices()).status, 401);
        const listed = await listNotices(recipient);
        assert.equal(listed.status, 200);
        assert.deepEqual(
          await listed.json(),
          (await call("/api/publications/notices", "GET", null, 3)).value,
        );
        const ownOther = await listNotices(other);
        assert.equal(ownOther.status, 200);
        assert.equal((await ownOther.json()).total, 0);
        const markOwnNotice = (session) => {
          const request = new Request(
            "https://synthetic.invalid/api/publications/notices/" +
              id +
              "/read",
            {
              method: "PUT",
              headers: {
                Origin: "https://synthetic.invalid",
                Cookie: session.cookie.split(";")[0],
                "X-Expected-Session": session.session.id,
              },
            },
          );
          return name === "Worker"
            ? mod.default.fetch(request, cookieEnv, {})
            : mod.onRequest({
                request,
                env: cookieEnv,
                params: { path: ["publications", "notices", id, "read"] },
              });
        };
        const marked = await markOwnNotice(recipient);
        assert.equal(marked.status, 200);
        assert.ok((await marked.json()).read_at);
        assert.ok(
          (await (await listNotices(recipient)).json()).items[0].read_at,
        );
        assert.deepEqual(
          db.database
            .prepare(
              "SELECT user_id FROM publication_notice_reads WHERE publication_id=?",
            )
            .all(id)
            .map((row) => row.user_id),
          [3],
        );
        await revokeInteractiveSession(cookieEnv, {
          userId: 3,
          sessionId: recipient.session.id,
        });
        assert.equal((await listNotices(recipient)).status, 401);
        assert.equal((await markOwnNotice(recipient)).status, 401);

        assert.equal(
          (
            await call(
              "/api/publications/notices/" + id + "/read",
              "PUT",
              {},
              3,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              p + "/action",
              "POST",
              { action: "correct", reason: "合成更正" },
              1,
              4,
            )
          ).status,
          200,
        );
        assert.equal(
          (await call(p, "PUT", { ...payload, body: "新草稿" }, 1, 5)).status,
          200,
        );
        assert.equal(
          (await call("/api/announcements/" + id, "GET", null, 3)).value.body,
          "合成 Markdown",
        );
        assert.equal(
          (
            await call(
              p + "/action",
              "POST",
              {
                action: "withdraw",
                reason: "合成撤回",
                authority_reference: "SYNTHETIC-DECISION",
              },
              1,
              6,
            )
          ).status,
          200,
        );
        assert.equal(
          (await call("/api/announcements/" + id, "GET", null, 3)).status,
          404,
        );
        assert.equal(
          (await call("/api/publications/notices", "GET", null, 3)).value.total,
          0,
        );

        const concurrent = await call(
          admin,
          "POST",
          { ...payload, title: "合成并发草稿" },
          1,
        );
        assert.equal(concurrent.status, 201);
        const cc = admin + "/" + concurrent.value.id;
        const parallel = await Promise.all([
          call(cc, "PUT", { ...payload, title: "并发甲" }, 1, 1),
          call(cc, "PUT", { ...payload, title: "并发乙" }, 1, 1),
        ]);
        assert.deepEqual(parallel.map((x) => x.status).sort(), [200, 409]);
        const guarded = await call(cc, "GET", null, 1);
        assert.equal(guarded.value.revision, 2);
        assert.equal(
          (await call(cc, "PUT", { ...payload, title: "草稿泄露" }, 4, 2))
            .status,
          403,
        );
        const previousBatch = db.batch.bind(db);
        let injected = false;
        db.batch = async (commands) => {
          if (!injected) {
            injected = true;
            db.database
              .prepare("UPDATE users SET role='user' WHERE id=1")
              .run();
          }
          return previousBatch(commands);
        };
        assert.equal(
          (await call(cc, "PUT", { ...payload, title: "过期权限写" }, 1, 2))
            .status,
          409,
        );
        db.batch = previousBatch;
        db.database
          .prepare("UPDATE users SET role='Chairperson' WHERE id=1")
          .run();
        assert.equal((await call(cc, "GET", null, 1)).value.revision, 2);
        const docAdmin = "/api/publications/admin/document";
        assert.equal(
          (
            await call(
              docAdmin,
              "POST",
              {
                ...payload,
                number: "SYNTHETIC-001",
                body: "<script>alert(1)</script>",
              },
              1,
            )
          ).status,
          400,
        );
        const newDoc = await call(
          docAdmin,
          "POST",
          {
            ...payload,
            number: "SYNTHETIC-001",
            visibility: "public",
            audience_user_ids: [],
            effect_applicable: true,
          },
          1,
        );
        assert.equal(newDoc.status, 201);
        const docId = newDoc.value.id,
          docPath = docAdmin + "/" + docId;
        assert.equal(
          (
            await call(
              docAdmin,
              "POST",
              { ...payload, number: "synthetic-001" },
              1,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              docPath + "/attachments",
              "POST",
              {
                filename: "test.svg",
                mime: "image/svg+xml",
                content_base64: "PHN2Zz4=",
              },
              1,
              1,
            )
          ).status,
          400,
        );
        const attachKey = crypto.randomUUID(),
          file = {
            filename: "synthetic.txt",
            mime: "text/plain",
            content_base64: btoa("synthetic file"),
          };
        const uploaded = await call(
          docPath + "/attachments",
          "POST",
          file,
          1,
          1,
          attachKey,
        );
        assert.equal(uploaded.status, 200);
        const att = uploaded.value.attachments[0].id;
        assert.deepEqual(
          await call(docPath + "/attachments", "POST", file, 1, 1, attachKey),
          uploaded,
        );
        assert.equal(
          (
            await call(
              docPath + "/attachments",
              "POST",
              { ...file, filename: "other.txt" },
              1,
              1,
              attachKey,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "/api/committee-documents/" +
                docId +
                "/attachments/" +
                att +
                "?format=base64",
            )
          ).status,
          404,
        );
        assert.equal(
          (await call(docPath + "/action", "POST", { action: "submit" }, 1, 2))
            .status,
          200,
        );
        assert.equal(
          (await call(docPath + "/action", "POST", { action: "approve" }, 2, 3))
            .status,
          200,
        );
        assert.equal(
          (
            await call(
              docPath + "/action",
              "POST",
              { action: "publish", authority_reference: "SYNTHETIC-DECISION" },
              1,
              4,
            )
          ).status,
          403,
        );
        const pol = JSON.parse(env.PUBLICATIONS_POLICY);
        pol.decisions.push(
          ...["schedule", "repeal", "archive"].map((action) => ({
            publication_id: docId,
            action,
            reference: "SYNTHETIC-FORMAL-001",
          })),
        );
        env.PUBLICATIONS_POLICY = JSON.stringify(pol);
        env.PUBLICATIONS_POLICY_SHA256 = hash(env.PUBLICATIONS_POLICY);
        const setSchedule = {
          action: "schedule",
          publish_at: new Date(Date.now() + 1000).toISOString(),
          authority_reference: "SYNTHETIC-FORMAL-001",
        };
        assert.equal(
          (await call(docPath + "/action", "POST", setSchedule, 1, 4)).status,
          403,
        );
        env.PUBLICATIONS_SCHEDULER_ENABLED = "true";
        assert.equal(
          (await call(docPath + "/action", "POST", setSchedule, 1, 4)).status,
          200,
        );
        assert.equal(
          (await call("/api/committee-documents/" + docId)).status,
          404,
        );
        const { runScheduledPublications } =
          await import("../functions/_lib/routes/publications.js");
        assert.equal(await runScheduledPublications(env), 0);
        await new Promise((r) => setTimeout(r, 1100));
        const results = await Promise.all([
          runScheduledPublications(env),
          runScheduledPublications(env),
        ]);
        assert.equal(
          results.reduce((a, b) => a + b, 0),
          1,
        );
        const detail = await call("/api/committee-documents/" + docId);
        assert.equal(detail.status, 200);
        assert.equal(detail.value.effect_status, "effective");
        assert.equal(
          (
            await call(
              "/api/committee-documents/" +
                docId +
                "/attachments/" +
                att +
                "?format=base64",
            )
          ).value.data_base64,
          file.content_base64,
        );
        const adminItems = (await call(docAdmin, "GET", null, 1)).value.items;
        assert.equal(adminItems.length, 1);
        assert.ok(
          !("body" in adminItems[0]) && !("audience_user_ids" in adminItems[0]),
        );
        assert.equal(
          (
            await call(
              "/api/committee-documents?effect_status=effective&page_size=1",
            )
          ).value.total,
          1,
        );
        assert.equal(
          (
            await call(
              docPath + "/action",
              "POST",
              {
                action: "repeal",
                reason: "合成效力终止",
                authority_reference: "SYNTHETIC-FORMAL-001",
              },
              1,
              6,
            )
          ).status,
          200,
        );
        assert.equal(
          (await call("/api/committee-documents/" + docId)).value.effect_status,
          "repealed",
        );
        assert.equal(
          (
            await call(
              docPath + "/action",
              "POST",
              {
                action: "archive",
                authority_reference: "SYNTHETIC-FORMAL-001",
              },
              1,
              7,
            )
          ).status,
          200,
        );
        assert.equal(
          (await call("/api/committee-documents/" + docId)).value.status,
          "archived",
        );
        assert.equal(
          (await call("/api/publications/admin/summary", "GET", null, 1)).value
            .recent[0].id,
          docId,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM publication_versions WHERE publication_id=?",
            )
            .get(docId).n,
          1,
        );
        assert.equal(
          db.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
      } finally {
        db.close();
      }
    },
  );

// Local synthetic scheduler fixtures only; no real publication data or policy.
function schedulerFixture() {
  const db = new IsolatedD1();
  db.database.exec(schema);
  db.database.exec(
    "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic-scheduler','fixture','Chairperson'),(2,'synthetic-reviewer','fixture','ExecutiveDeputyChair')",
  );
  const decisions = [];
  const env = { DB: db, PUBLICATIONS_SCHEDULER_ENABLED: "true" };
  const refreshPolicy = () => {
    env.PUBLICATIONS_POLICY = JSON.stringify({
      reference: "SYNTHETIC-SCHEDULER-POLICY",
      review_ids: [2],
      publish_ids: [1],
      effect_ids: [1],
      visibility_ids: [1],
      category_ids: [1],
      decisions,
    });
    env.PUBLICATIONS_POLICY_SHA256 = hash(env.PUBLICATIONS_POLICY);
  };
  const insert = (
    kind,
    n,
    publishAt = "2020-01-01T00:00:00.000Z",
    blocked = false,
  ) => {
    const id = `${kind === "announcement" ? "ANN" : "DOC"}-00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    const table =
      kind === "announcement" ? "announcements" : "committee_documents";
    const snapshot = {
      kind,
      effect_applicable: kind === "document",
      title: "Synthetic scheduled title",
      number: null,
      summary: "Synthetic summary",
      body: "Synthetic content",
      category_id: null,
      category_name: null,
      issuer: "Synthetic issuer",
      signatory: "",
      issue_date: "2020-01-01",
      effective_from: null,
      expires_at: null,
      visibility: "public",
      audience_user_ids: [],
      important: false,
      pinned: false,
      relations: [],
      attachments: [],
    };
    if (kind === "document")
      decisions.push({
        publication_id: id,
        action: "schedule",
        reference: "SYNTHETIC-SCHEDULER-DECISION",
      });
    refreshPolicy();
    db.database
      .prepare(
        `INSERT INTO ${table}(id,draft_json,status,revision,author_id,editor_id,reviewer_id,publish_at,scheduled_actor_id,scheduled_policy_hash,authority_reference,last_mutation,created_at,updated_at) VALUES(?,?,'scheduled',4,1,1,2,?,1,?,?,'synthetic-insert',?,?)`,
      )
      .run(
        id,
        JSON.stringify(snapshot),
        publishAt,
        blocked ? "synthetic-obsolete-policy" : env.PUBLICATIONS_POLICY_SHA256,
        "SYNTHETIC-SCHEDULER-DECISION",
        publishAt,
        publishAt,
      );
    return id;
  };
  const row = (kind, id) =>
    db.database
      .prepare(
        `SELECT status,revision,public_json FROM ${kind === "announcement" ? "announcements" : "committee_documents"} WHERE id=?`,
      )
      .get(id);
  const versionCount = (id) =>
    db.database
      .prepare(
        "SELECT COUNT(*) AS count FROM publication_versions WHERE publication_id=?",
      )
      .get(id).count;
  return { db, env, insert, row, versionCount };
}
for (const [name, load] of [
  ["Worker", () => import("../worker/src/routes/publications.js")],
  ["Pages", () => import("../functions/_lib/routes/publications.js")],
]) {
  test(`${name} scheduled publications progress beyond a blocked page and stable timestamp ties`, async () => {
    const { runScheduledPublications } = await load();
    const { db, env, insert, row, versionCount } = schedulerFixture();
    try {
      const blocked = [];
      for (let id = 1; id <= 50; id++)
        blocked.push(insert("announcement", id, undefined, true));
      const boundary = insert("announcement", 51);
      const later = insert("announcement", 52, "2020-01-02T00:00:00.000Z");
      assert.equal(await runScheduledPublications(env), 2);
      for (const id of blocked) {
        assert.equal(row("announcement", id).status, "scheduled");
        assert.equal(versionCount(id), 0);
      }
      for (const id of [boundary, later]) {
        assert.equal(row("announcement", id).status, "published");
        assert.equal(row("announcement", id).revision, 5);
        assert.equal(versionCount(id), 1);
      }
      assert.equal(await runScheduledPublications(env), 0);
      for (const id of [boundary, later]) assert.equal(versionCount(id), 1);
    } finally {
      db.close();
    }
  });
  test(`${name} scheduled publication batch failure is isolated, rolled back, and safely retryable`, async () => {
    const { runScheduledPublications } = await load();
    const { db, env, insert, row, versionCount } = schedulerFixture();
    try {
      const doc = insert("document", 1);
      const fail = insert("announcement", 1);
      const next = insert("announcement", 2, "2020-01-02T00:00:00.000Z");
      // Remove only this local fixture's write fault after proving transaction safety.
      db.database.exec(
        `CREATE TRIGGER synthetic_scheduler_fault BEFORE INSERT ON publication_audit WHEN NEW.publication_id='${fail}' AND NEW.action='scheduled_publish' BEGIN SELECT RAISE(ABORT,'synthetic fault'); END;`,
      );
      assert.equal(await runScheduledPublications(env), 2);
      assert.deepEqual(
        { ...row("announcement", fail) },
        { status: "scheduled", revision: 4, public_json: null },
      );
      assert.equal(versionCount(fail), 0);
      assert.equal(row("announcement", next).status, "published");
      assert.equal(row("document", doc).status, "published");
      assert.equal(versionCount(next), 1);
      assert.equal(versionCount(doc), 1);
      db.database.exec("DROP TRIGGER synthetic_scheduler_fault");
      assert.equal(await runScheduledPublications(env), 1);
      assert.equal(await runScheduledPublications(env), 0);
      for (const id of [fail, next, doc]) assert.equal(versionCount(id), 1);
    } finally {
      db.close();
    }
  });
}
