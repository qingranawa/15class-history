import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
for (const [name, load] of [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages", () => import("../functions/api/[[path]].js")],
])
  test(
    name + " recruitment history is owner-bound and never public",
    async () => {
      const db = new IsolatedD1(),
        app = await load(),
        env = {
          DB: db,
          JWT_SECRET: "synthetic-session-key",
          RECRUITMENT_SECRET: "synthetic-recruitment-encryption-test-entropy",
        };
      try {
        db.database.exec(schema);
        db.database
          .prepare(
            "INSERT INTO users(id,username,password_hash,role) VALUES (1,'fixture','synthetic','user')",
          )
          .run();
        const token = await signJWT(
          { userId: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
          env.JWT_SECRET,
        );
        const r = new Request(
          "https://synthetic.invalid/api/recruitment/my/applications",
          { headers: { Authorization: "Bearer " + token } },
        );
        const response =
          name === "Worker"
            ? await app.default.fetch(r, env, {})
            : await app.onRequest({
                request: r,
                env,
                params: { path: ["recruitment", "my", "applications"] },
              });
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).items, []);
      } finally {
        db.close();
      }
    },
  );

import { createHash } from "node:crypto";
const hash = (v) => createHash("sha256").update(v).digest("hex");
const migration = readFileSync(
  new URL("../worker/migration-recruitment-workflow.sql", import.meta.url),
  "utf8",
);
test("workflow migration preserves legacy rows, opens four roles only once, matches fresh schema", () => {
  const old = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    old.database.exec(schema.replace(migration, ""));
    fresh.database.exec(schema);
    const roles = JSON.parse(
      fresh.database
        .prepare("SELECT roles_json FROM recruitment_config WHERE id=1")
        .get().roles_json,
    ).map((r) => ({
      ...r,
      status: "pending",
      description: "synthetic " + r.id,
    }));
    old.database
      .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
      .run(JSON.stringify(roles));
    old.database.exec(migration);
    const row = old.database
      .prepare("SELECT * FROM recruitment_config WHERE id=1")
      .get();
    assert.equal(row.requested_open, 0);
    assert.deepEqual(
      JSON.parse(row.roles_json),
      roles.map((r) => ({ ...r, status: "recruiting" })),
    );
    const closed = JSON.parse(row.roles_json);
    closed[0].status = "closed";
    old.database
      .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
      .run(JSON.stringify(closed));
    old.database.exec(migration);
    assert.deepEqual(
      JSON.parse(
        old.database
          .prepare("SELECT roles_json FROM recruitment_config WHERE id=1")
          .get().roles_json,
      ),
      closed,
    );
    const objects = (d) =>
      d.database
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
    assert.deepEqual(objects(old), objects(fresh));
    assert.equal(
      old.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    old.close();
    fresh.close();
  }
});
test("NULL and empty role config seed the canonical four roles, malformed config aborts its marker", async () => {
  const primary = new IsolatedD1(),
    runtime = new IsolatedD1();
  try {
    runtime.database.exec(schema.replace(migration, ""));
    const worker = (await import("../worker/src/index.js")).default;
    const api = await worker.fetch(
      new Request("https://synthetic.invalid/api/recruitment"),
      { DB: runtime },
      {},
    );
    const canonical = (await api.json()).roles;
    assert.equal(canonical.length, 4);
    primary.database.exec(schema);
    const seeded = primary.database
      .prepare(
        "SELECT roles_json,requested_open FROM recruitment_config WHERE id=1",
      )
      .get();
    assert.deepEqual(JSON.parse(seeded.roles_json), canonical);
    assert.equal(seeded.requested_open, 0);
    for (const value of [null, "", "  ", "[]", " [ ] "]) {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema.replace(migration, ""));
        db.database
          .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
          .run(value);
        db.database.exec(migration);
        const row = db.database
          .prepare(
            "SELECT roles_json,requested_open FROM recruitment_config WHERE id=1",
          )
          .get();
        assert.deepEqual(JSON.parse(row.roles_json), canonical);
        assert.equal(row.requested_open, 0);
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM recruitment_workflow_migration_state",
            )
            .get().n,
          1,
        );
        db.database.exec(migration);
        assert.deepEqual(
          JSON.parse(
            db.database
              .prepare("SELECT roles_json FROM recruitment_config WHERE id=1")
              .get().roles_json,
          ),
          canonical,
        );
      } finally {
        db.close();
      }
    }
    const reversed = canonical
      .map((r) => ({
        ...r,
        status: "closed",
        description: "保留原定义 " + r.id,
      }))
      .reverse();
    const order = new IsolatedD1();
    try {
      order.database.exec(schema.replace(migration, ""));
      order.database
        .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
        .run(JSON.stringify(reversed));
      order.database.exec(migration);
      assert.deepEqual(
        JSON.parse(
          order.database
            .prepare("SELECT roles_json FROM recruitment_config WHERE id=1")
            .get().roles_json,
        ),
        reversed.map((r) => ({ ...r, status: "recruiting" })),
      );
    } finally {
      order.close();
    }
    for (const value of [
      "{",
      "{}",
      "[null]",
      JSON.stringify([...canonical, canonical[0]]),
      JSON.stringify([canonical[0], canonical[0], canonical[2], canonical[3]]),
      JSON.stringify(
        canonical.map((r, i) => (i === 0 ? { ...r, name: "未经批准" } : r)),
      ),
      JSON.stringify(
        canonical.map((r, i) => (i === 0 ? { ...r, duties: "bad" } : r)),
      ),
    ]) {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema.replace(migration, ""));
        db.database
          .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
          .run(value);
        const old = db.database
          .prepare(
            "SELECT roles_json,revision,requested_open FROM recruitment_config WHERE id=1",
          )
          .get();
        assert.throws(
          () => db.database.exec(migration),
          /invalid existing recruitment roles configuration/,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM recruitment_workflow_migration_state",
            )
            .get().n,
          0,
        );
        assert.deepEqual(
          db.database
            .prepare(
              "SELECT roles_json,revision,requested_open FROM recruitment_config WHERE id=1",
            )
            .get(),
          old,
        );
      } finally {
        db.close();
      }
    }
  } finally {
    primary.close();
    runtime.close();
  }
});
for (const [name, load, position, decision] of [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages", () => import("../functions/api/[[path]].js")],
].flatMap(([name, load]) =>
  [
    ["collector", "approve"],
    ["writer", "approve"],
    ["reviewer", "reject"],
    ["publicity", "reject"],
  ].map(([position, decision]) => [name, load, position, decision]),
))
  test(
    name +
      " " +
      position +
      " real submission, pending queue, decision, applicant feedback, and withdrawal",
    async () => {
      const db = new IsolatedD1(),
        app = await load(),
        originalFetch = globalThis.fetch;
      const env = {
        DB: db,
        JWT_SECRET: "synthetic-session-key",
        RECRUITMENT_SECRET: "synthetic-recruitment-encryption-test-entropy",
        RECRUITMENT_ENABLED: "true",
        RECRUITMENT_WORKFLOW_APPROVED: "true",
        RECRUITMENT_MAIL_TOKEN: "synthetic-token",
        RECRUITMENT_MAIL_ACCOUNT_ID: "0".repeat(32),
        RECRUITMENT_MAIL_FROM: "sender@example.invalid",
        RECRUITMENT_APPROVED_RECIPIENT: "recruitment@example.invalid",
        RECRUITMENT_RETENTION_DAYS: "30",
        RECRUITMENT_RETENTION_APPROVED: "true",
        RECRUITMENT_PRIVACY_NOTICE_VERSION: "synthetic-v2",
        RECRUITMENT_PRIVACY_NOTICE_SHA256: hash("合成信息处理说明"),
      };
      globalThis.fetch = async (url, options) => {
        assert.match(String(url), /^https:\/\/api\.cloudflare\.com\//);
        const b = JSON.parse(options.body);
        assert.equal(b.to, "recruitment@example.invalid");
        return Response.json({
          success: true,
          result: {
            message_id: "<fixture@example.invalid>",
            delivered: [b.to],
          },
        });
      };
      try {
        db.database.exec(schema);
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "ExecutiveDeputyChair"],
          [3, "user"],
          [4, "user"],
        ])
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES (?,?,?,?)",
            )
            .run(id, "synthetic-" + id, "synthetic", role);
        const tokens = {};
        for (const id of [1, 2, 3, 4])
          tokens[id] = await signJWT(
            { userId: id, exp: atSeconds() + 3600 },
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
          const request = new Request(
            "https://synthetic.invalid/api/recruitment" + path,
            {
              method,
              headers: {
                ...(body ? { "Content-Type": "application/json" } : {}),
                ...(actor ? { Authorization: "Bearer " + tokens[actor] } : {}),
                ...(revision != null
                  ? { "If-Match": '"' + revision + '"' }
                  : {}),
                "Idempotency-Key": key,
                "CF-Connecting-IP": "192.0.2.10",
              },
              ...(body ? { body: JSON.stringify(body) } : {}),
            },
          );
          const res =
            name === "Worker"
              ? await app.default.fetch(request, env, {})
              : await app.onRequest({
                  request,
                  env,
                  params: {
                    path: [
                      "recruitment",
                      ...path.split("?")[0].split("/").filter(Boolean),
                    ],
                  },
                });
          return { status: res.status, data: await res.json() };
        }
        const roles = (await call("")).data.roles;
        db.database
          .prepare(
            "UPDATE recruitment_config SET requested_open=1,roles_json=?,recruitment_email=?,privacy_notice=?,notice_version=? WHERE id=1",
          )
          .run(
            JSON.stringify(roles),
            "recruitment@example.invalid",
            "合成信息处理说明",
            "synthetic-v2",
          );
        env.RECRUITMENT_POLICY_SHA256 = hash(
          JSON.stringify({
            notice_version: "synthetic-v2",
            privacy_notice_sha256: hash("合成信息处理说明"),
            retention_days: 30,
            recruitment_email: "recruitment@example.invalid",
            mail_account_id: env.RECRUITMENT_MAIL_ACCOUNT_ID,
            mail_from: env.RECRUITMENT_MAIL_FROM,
            roles: roles.map(({ status, ...r }) => r),
          }),
        );
        env.RECRUITMENT_WORKFLOW_POLICY_SHA256 = env.RECRUITMENT_POLICY_SHA256;
        assert.equal((await call("")).data.open, true);
        const payload = {
          name: "合成申请人",
          email: "owner@example.invalid",
          wechat: "synthetic-contact",
          role_id: position,
          reason: "合成申请理由",
          experience: "合成经历",
          notes: "合成备注",
          role_understanding: "合成岗位理解",
          materials: "合成材料",
          consent: true,
          notice_version: "synthetic-v2",
          age_14_or_over: true,
        };
        env.RECRUITMENT_WORKFLOW_POLICY_SHA256 = "0".repeat(64);
        assert.equal(
          (await call("/applications", "POST", payload, 3)).status,
          503,
        );
        env.RECRUITMENT_WORKFLOW_POLICY_SHA256 = env.RECRUITMENT_POLICY_SHA256;
        assert.equal(
          (
            await call(
              "/applications",
              "POST",
              { ...payload, role_understanding: "" },
              3,
            )
          ).status,
          400,
        );
        const submit = await call("/applications", "POST", payload, 3);
        assert.equal(submit.status, 201, JSON.stringify(submit.data));
        const id = submit.data.application_id,
          proof = submit.data.withdrawal_token,
          my = "/my/applications/" + id,
          admin = "/admin/applications/" + id;
        const pending = await call(
          "/admin/applications?status=pending&role_id=" + position,
          "GET",
          null,
          1,
        );
        assert.equal(pending.status, 200);
        assert.equal(pending.data.total, 1);
        assert.equal(pending.data.items[0].application_id, id);
        assert.equal(pending.data.items[0].role_id, position);
        assert.equal(
          (await call("/admin/statistics", "GET", null, 1)).data.counts.pending,
          1,
        );
        assert.equal(
          (await call(admin, "GET", null, 1)).data.application_id,
          id,
        );
        const stored = db.database
          .prepare(
            "SELECT name,email,reason FROM recruitment_applications WHERE application_id=?",
          )
          .get(id);
        assert.deepEqual({ ...stored }, { name: "", email: "", reason: "" });
        const privateRow = db.database
          .prepare(
            "SELECT private_cipher,owner_id FROM recruitment_application_workflow WHERE application_id=?",
          )
          .get(id);
        assert.equal(privateRow.owner_id, 3);
        assert.ok(privateRow.private_cipher.startsWith("rc1."));
        assert.ok(
          !privateRow.private_cipher.includes(payload.role_understanding),
        );
        assert.equal(
          (await call("/my/applications", "GET", null, 3)).data.total,
          1,
        );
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
        const owner = await issue(3);
        const other = await issue(4);
        const listOwn = (session, applicationId) => {
          const path =
            "/my/applications" + (applicationId ? "/" + applicationId : "");
          const request = new Request(
            "https://synthetic.invalid/api/recruitment" + path,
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
            ? app.default.fetch(request, cookieEnv, {})
            : app.onRequest({
                request,
                env: cookieEnv,
                params: {
                  path: ["recruitment", ...path.split("/").filter(Boolean)],
                },
              });
        };
        assert.equal((await listOwn()).status, 401);
        const own = await listOwn(owner);
        assert.equal(own.status, 200);
        assert.deepEqual(
          await own.json(),
          (await call("/my/applications", "GET", null, 3)).data,
        );
        const otherList = await listOwn(other);
        assert.equal(otherList.status, 200);
        assert.deepEqual(
          await otherList.json(),
          (await call("/my/applications", "GET", null, 4)).data,
        );
        assert.equal((await listOwn(null, id)).status, 401);
        const ownDetail = await listOwn(owner, id);
        assert.equal(ownDetail.status, 200);
        assert.deepEqual(
          await ownDetail.json(),
          (await call(my, "GET", null, 3)).data,
        );
        assert.equal((await listOwn(other, id)).status, 404);
        await revokeInteractiveSession(cookieEnv, {
          userId: 3,
          sessionId: owner.session.id,
        });
        assert.equal((await listOwn(owner)).status, 401);
        assert.equal((await listOwn(owner, id)).status, 401);

        assert.equal((await call(my, "GET", null, 4)).status, 404);
        assert.equal((await call(my)).status, 401);
        assert.equal(
          (await call(my, "GET", null, 3)).data.role_understanding,
          payload.role_understanding,
        );
        assert.equal(
          (
            await call("/track", "POST", {
              application_id: id,
              withdrawal_token: "0".repeat(64),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await call("/track", "POST", {
              application_id: id,
              withdrawal_token: proof,
            })
          ).data.materials,
          payload.materials,
        );
        assert.equal(
          (
            await call(
              "/my/claim",
              "POST",
              { application_id: id, withdrawal_token: proof },
              4,
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await call(
              admin + "/workflow",
              "PUT",
              { action: "accept_intake" },
              2,
              1,
            )
          ).data.workflow_status,
          "reviewing",
        );
        assert.equal(
          (
            await call(
              admin + "/workflow",
              "PUT",
              { action: "assign", assigned_to: 4 },
              1,
              2,
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              admin + "/workflow",
              "PUT",
              { action: "assign", assigned_to: 2 },
              1,
              2,
            )
          ).data.assigned_to,
          2,
        );
        const req = await call(
          admin + "/workflow",
          "PUT",
          { action: "request_supplement", message: "合成补料要求" },
          2,
          3,
        );
        assert.equal(req.status, 200);
        assert.equal(req.data.workflow_status, "supplement");
        assert.equal(
          (await call("/admin/applications?status=supplement", "GET", null, 1))
            .data.total,
          1,
        );
        assert.equal(
          (await call("/admin/statistics", "GET", null, 1)).data.counts
            .supplement,
          1,
        );
        assert.equal(
          (await call(admin + "/review", "PUT", { status: "accepted" }, 1, 4))
            .status,
          409,
        );
        assert.ok(
          !JSON.stringify((await call(my, "GET", null, 3)).data).includes(
            "internal_note",
          ),
        );
        const key = crypto.randomUUID(),
          supplement = await call(
            my + "/supplement",
            "POST",
            { text: "合成补充材料" },
            3,
            4,
            key,
          );
        assert.equal(supplement.status, 200, JSON.stringify(supplement.data));
        assert.equal(supplement.data.workflow_status, "reviewing");
        assert.equal(
          (
            await call(
              my + "/supplement",
              "POST",
              { text: "合成补充材料" },
              3,
              4,
              key,
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              my + "/supplement",
              "POST",
              { text: "不同内容" },
              3,
              4,
              key,
            )
          ).status,
          409,
        );
        assert.ok(
          !JSON.stringify(
            db.database
              .prepare("SELECT * FROM recruitment_workflow_messages")
              .all(),
          ).includes("合成补充材料"),
        );
        const outcome = decision === "approve" ? "accepted" : "rejected";
        const message =
          decision === "approve" ? "合成通过决定" : "合成驳回决定";
        const result = await call(
          admin + "/workflow",
          "PUT",
          { action: decision, message },
          2,
          5,
        );
        assert.equal(result.status, 200);
        assert.equal(result.data.workflow_status, outcome);
        const applicantResult = await call(my, "GET", null, 3);
        assert.equal(applicantResult.status, 200);
        assert.equal(applicantResult.data.workflow_status, outcome);
        assert.ok(JSON.stringify(applicantResult.data).includes(message));
        assert.equal(
          (await call("/admin/statistics", "GET", null, 1)).data.counts[
            outcome
          ],
          1,
        );
        assert.equal(
          db.database.prepare("SELECT role FROM users WHERE id=3").get().role,
          "user",
        );
        const guest = await call("/applications", "POST", {
          ...payload,
          email: "guest@example.invalid",
          name: "合成访客",
        });
        assert.equal(guest.status, 201);
        const guestId = guest.data.application_id;
        assert.equal(
          (
            await call(
              "/my/claim",
              "POST",
              {
                application_id: guestId,
                withdrawal_token: guest.data.withdrawal_token,
              },
              4,
            )
          ).status,
          200,
        );
        assert.equal(
          (await call("/my/applications", "GET", null, 4)).data.total,
          1,
        );
        // The approved synthetic intake must retain the currently signed-in
        // applicant's actual account, exactly as the existing bearer path does.
        const currentApplicant = await issue(3);
        const application = {
          ...payload,
          name: "合成会话申请",
          email: "cookie-fixture@example.invalid",
        };
        const applicationKey = crypto.randomUUID();
        const submitAs = (
          session,
          data,
          key = crypto.randomUUID(),
          runtime = cookieEnv,
          origin = "https://synthetic.invalid",
        ) => {
          const request = new Request(
            "https://synthetic.invalid/api/recruitment/applications",
            {
              method: "POST",
              headers: {
                Origin: origin,
                "Content-Type": "application/json",
                "Idempotency-Key": key,
                "CF-Connecting-IP": "192.0.2.20",
                Cookie: session.cookie.split(";")[0],
                "X-Expected-Session": session.session.id,
              },
              body: JSON.stringify(data),
            },
          );
          return name === "Worker"
            ? app.default.fetch(request, runtime, {})
            : app.onRequest({
                request,
                env: runtime,
                params: { path: ["recruitment", "applications"] },
              });
        };
        const cookieSubmission = await submitAs(
          currentApplicant,
          application,
          applicationKey,
        );
        assert.equal(cookieSubmission.status, 201);
        const cookieCase = await cookieSubmission.json();
        assert.equal(
          db.database
            .prepare(
              "SELECT owner_id FROM recruitment_application_workflow WHERE application_id=?",
            )
            .get(cookieCase.application_id).owner_id,
          3,
        );
        const cookieOwnedDetail = await listOwn(
          currentApplicant,
          cookieCase.application_id,
        );
        assert.equal(cookieOwnedDetail.status, 200);
        assert.equal((await cookieOwnedDetail.json()).name, "合成会话申请");
        assert.equal(
          (await listOwn(other, cookieCase.application_id)).status,
          404,
        );
        assert.equal(
          (await listOwn(null, cookieCase.application_id)).status,
          401,
        );
        const rowsAfter = () =>
          ["recruitment_applications", "recruitment_mail_outbox"].map(
            (table) =>
              db.database.prepare("SELECT count(*) n FROM " + table).get().n,
          );
        const acceptedCounts = rowsAfter();
        const repeat = await submitAs(
          currentApplicant,
          application,
          applicationKey,
        );
        assert.equal(repeat.status, 200);
        assert.equal(
          (await repeat.json()).application_id,
          cookieCase.application_id,
        );
        const privacyRow = db.database
          .prepare(
            "SELECT name,email,reason FROM recruitment_applications WHERE application_id=?",
          )
          .get(cookieCase.application_id);
        assert.deepEqual(
          { ...privacyRow },
          { name: "", email: "", reason: "" },
        );
        const privateCookieRow = db.database
          .prepare(
            "SELECT private_cipher FROM recruitment_application_workflow WHERE application_id=?",
          )
          .get(cookieCase.application_id);
        assert.ok(privateCookieRow.private_cipher.startsWith("rc1."));
        assert.ok(!privateCookieRow.private_cipher.includes(application.name));
        const freshForm = { ...application, email: "negative@example.invalid" };
        assert.equal(
          (await submitAs(currentApplicant, { ...freshForm, consent: false }))
            .status,
          400,
        );
        assert.equal(
          (
            await submitAs(currentApplicant, {
              ...freshForm,
              notice_version: "synthetic-obsolete",
            })
          ).status,
          409,
        );
        assert.equal(
          (
            await submitAs(currentApplicant, {
              ...freshForm,
              age_14_or_over: false,
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await submitAs(currentApplicant, freshForm, crypto.randomUUID(), {
              ...cookieEnv,
              RECRUITMENT_ENABLED: "false",
            })
          ).status,
          503,
        );
        assert.equal(
          (
            await submitAs(
              currentApplicant,
              freshForm,
              crypto.randomUUID(),
              cookieEnv,
              "https://different.invalid",
            )
          ).status,
          403,
        );
        db.database
          .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
          .run(
            JSON.stringify(
              roles.map((role) =>
                role.id === position ? { ...role, status: "paused" } : role,
              ),
            ),
          );
        assert.equal((await submitAs(currentApplicant, freshForm)).status, 409);
        db.database
          .prepare("UPDATE recruitment_config SET roles_json=? WHERE id=1")
          .run(JSON.stringify(roles));
        await revokeInteractiveSession(cookieEnv, {
          userId: 3,
          sessionId: currentApplicant.session.id,
        });
        assert.equal((await submitAs(currentApplicant, freshForm)).status, 401);
        const expired = await issue(3);
        db.database
          .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
          .run(expired.session.id);
        assert.equal((await submitAs(expired, freshForm)).status, 401);
        const missing = await issue(3);
        db.database
          .prepare("DELETE FROM auth_sessions WHERE id=?")
          .run(missing.session.id);
        assert.equal((await submitAs(missing, freshForm)).status, 401);
        const inactive = await issue(3);
        db.database.prepare("UPDATE users SET is_active=0 WHERE id=3").run();
        assert.equal((await submitAs(inactive, freshForm)).status, 401);
        db.database.prepare("UPDATE users SET is_active=1 WHERE id=3").run();
        const staff = await issue(1);
        assert.equal(
          (
            await submitAs(staff, freshForm, crypto.randomUUID(), {
              ...cookieEnv,
              AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
            })
          ).status,
          401,
        );
        assert.deepEqual(rowsAfter(), acceptedCounts);
        db.database
          .prepare("UPDATE recruitment_config SET requested_open=0 WHERE id=1")
          .run();
        env.RECRUITMENT_ENABLED = "false";
        assert.equal((await call(my, "GET", null, 3)).status, 200);
        assert.equal(
          (await call(my + "/withdraw", "POST", {}, 3, 6)).status,
          200,
        );
        const withdrawn = await call(my, "GET", null, 3);
        assert.equal(withdrawn.data.status, "withdrawn");
        assert.equal(withdrawn.data.name, "");
        assert.deepEqual(withdrawn.data.messages, []);
        assert.equal(
          db.database
            .prepare(
              "SELECT private_cipher FROM recruitment_application_workflow WHERE application_id=?",
            )
            .get(id).private_cipher,
          null,
        );
        assert.equal(
          (
            await call("/track", "POST", {
              application_id: guestId,
              withdrawal_token: guest.data.withdrawal_token,
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await call("/withdraw", "POST", {
              application_id: guestId,
              withdrawal_token: guest.data.withdrawal_token,
            })
          ).status,
          200,
        );
        // The existing applicant's right to withdraw survives closed intake.
        // Verify that a current website session can exercise this normal action.
        const withdrawalSession = await issue(3);
        const ownedCurrent = await (
          await listOwn(withdrawalSession, cookieCase.application_id)
        ).json();
        const withdrawAs = (
          session,
          key = crypto.randomUUID(),
          expected = ownedCurrent.revision,
          runtime = { ...cookieEnv, RECRUITMENT_ENABLED: "false" },
        ) => {
          const path = [
            "recruitment",
            "my",
            "applications",
            cookieCase.application_id,
            "withdraw",
          ];
          const request = new Request(
            "https://synthetic.invalid/api/" + path.join("/"),
            {
              method: "POST",
              headers: {
                Origin: "https://synthetic.invalid",
                "Content-Type": "application/json",
                "Idempotency-Key": key,
                "If-Match": '"' + expected + '"',
                "CF-Connecting-IP": "192.0.2.21",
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
            ? app.default.fetch(request, runtime, {})
            : app.onRequest({ request, env: runtime, params: { path } });
        };
        // A simulated unsubmitted outbox entry can be cancelled only by the
        // successful authorized withdrawal. No provider is contacted.
        db.database
          .prepare(
            "UPDATE recruitment_mail_outbox SET state='not_attempted' WHERE application_id=?",
          )
          .run(cookieCase.application_id);
        const originalWithdrawal = () => ({
          application: {
            ...db.database
              .prepare(
                "SELECT status,revision,erased_at FROM recruitment_applications WHERE application_id=?",
              )
              .get(cookieCase.application_id),
          },
          workflow: {
            ...db.database
              .prepare(
                "SELECT owner_id,private_cipher,workflow_status FROM recruitment_application_workflow WHERE application_id=?",
              )
              .get(cookieCase.application_id),
          },
          mail: {
            ...db.database
              .prepare(
                "SELECT state,recipient,updated_at FROM recruitment_mail_outbox WHERE application_id=?",
              )
              .get(cookieCase.application_id),
          },
          history: db.database
            .prepare(
              "SELECT COUNT(*) n FROM recruitment_history WHERE application_id=?",
            )
            .get(cookieCase.application_id).n,
          mutations: db.database
            .prepare(
              "SELECT COUNT(*) n FROM recruitment_workflow_mutations WHERE application_id=?",
            )
            .get(cookieCase.application_id).n,
        });
        const originalState = originalWithdrawal();
        assert.equal((await withdrawAs(null)).status, 401);
        assert.equal((await withdrawAs(other)).status, 404);
        const revokedWithdrawal = await issue(3);
        await revokeInteractiveSession(cookieEnv, {
          userId: 3,
          sessionId: revokedWithdrawal.session.id,
        });
        assert.equal((await withdrawAs(revokedWithdrawal)).status, 401);
        const expiredWithdrawal = await issue(3);
        db.database
          .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
          .run(expiredWithdrawal.session.id);
        assert.equal((await withdrawAs(expiredWithdrawal)).status, 401);
        const missingWithdrawal = await issue(3);
        db.database
          .prepare("DELETE FROM auth_sessions WHERE id=?")
          .run(missingWithdrawal.session.id);
        assert.equal((await withdrawAs(missingWithdrawal)).status, 401);
        const inactiveWithdrawal = await issue(3);
        db.database.prepare("UPDATE users SET is_active=0 WHERE id=3").run();
        assert.equal((await withdrawAs(inactiveWithdrawal)).status, 401);
        db.database.prepare("UPDATE users SET is_active=1 WHERE id=3").run();
        db.database
          .prepare("UPDATE users SET role='Reviewer' WHERE id=3")
          .run();
        assert.equal(
          (
            await withdrawAs(
              withdrawalSession,
              crypto.randomUUID(),
              ownedCurrent.revision,
              {
                ...cookieEnv,
                RECRUITMENT_ENABLED: "false",
                AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
              },
            )
          ).status,
          401,
        );
        db.database.prepare("UPDATE users SET role='user' WHERE id=3").run();
        assert.deepEqual(originalWithdrawal(), originalState);
        // Post-fix isolated local persistence acceptance: a session that
        // becomes invalid cannot partially clear any application or outbox.
        const atomicWithdrawal = await issue(3);
        const originalBatch = db.batch.bind(db);
        db.batch = async (statements) => {
          db.batch = originalBatch;
          db.database
            .prepare("UPDATE auth_sessions SET revoked_at=1 WHERE id=?")
            .run(atomicWithdrawal.session.id);
          return originalBatch(statements);
        };
        try {
          assert.equal((await withdrawAs(atomicWithdrawal)).status, 409);
        } finally {
          db.batch = originalBatch;
        }
        assert.deepEqual(originalWithdrawal(), originalState);
        db.batch = async (statements) => {
          db.batch = originalBatch;
          db.database
            .prepare(
              "UPDATE recruitment_applications SET revision=revision+1 WHERE application_id=?",
            )
            .run(cookieCase.application_id);
          return originalBatch(statements);
        };
        try {
          assert.equal((await withdrawAs(withdrawalSession)).status, 409);
        } finally {
          db.batch = originalBatch;
        }
        assert.deepEqual(originalWithdrawal(), {
          ...originalState,
          application: {
            ...originalState.application,
            revision: originalState.application.revision + 1,
          },
        });
        const latestRevision = ownedCurrent.revision + 1;
        const withdrawalKey = crypto.randomUUID();
        const cookieWithdrawal = await withdrawAs(
          withdrawalSession,
          withdrawalKey,
          latestRevision,
        );
        assert.equal(cookieWithdrawal.status, 200);
        const cookieWithdrawn = await cookieWithdrawal.json();
        assert.equal(cookieWithdrawn.status, "withdrawn");
        assert.equal(cookieWithdrawn.name, "");
        assert.equal(
          db.database
            .prepare(
              "SELECT private_cipher FROM recruitment_application_workflow WHERE application_id=?",
            )
            .get(cookieCase.application_id).private_cipher,
          null,
        );
        assert.equal(
          (await withdrawAs(withdrawalSession, withdrawalKey, latestRevision))
            .status,
          200,
        );
        assert.equal(
          (
            await withdrawAs(
              withdrawalSession,
              crypto.randomUUID(),
              latestRevision + 1,
            )
          ).status,
          409,
        );
        assert.equal(originalWithdrawal().mail.state, "cancelled");
        assert.equal(originalWithdrawal().mail.recipient, "");
        assert.equal(originalWithdrawal().history, originalState.history + 1);
        assert.equal(
          originalWithdrawal().mutations,
          originalState.mutations + 1,
        );
        assert.equal(
          db.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
      } finally {
        globalThis.fetch = originalFetch;
        db.close();
      }
    },
  );
function atSeconds() {
  return Math.floor(Date.now() / 1000);
}

for (const [name, load] of [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages", () => import("../functions/api/[[path]].js")],
])
  test(
    name +
      " existing recruitment administration list preserves verified website role and privacy boundaries",
    async () => {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema);
        db.database.exec(
          "INSERT INTO users(id,username,password_hash,role) VALUES(1,'fixture-chair','synthetic','Chairperson'),(2,'fixture-deputy','synthetic','ExecutiveDeputyChair'),(3,'fixture-user','synthetic','user'),(4,'fixture-writer','synthetic','DraftWriter');",
        );
        const app = await load(),
          env = {
            DB: db,
            JWT_SECRET: "synthetic-recruitment-read-only",
            RECRUITMENT_SECRET: "synthetic-recruitment-encryption-test-entropy",
            AUTH_UNIFIED_ENABLED: "true",
          };
        const { encryptRecruitment } =
          await import("../functions/_lib/routes/recruitment-workflow.js");
        const stamp = atSeconds();
        const insert = db.database.prepare(
          "INSERT INTO recruitment_applications(application_id,idempotency_hash,request_hash,withdrawal_hash,name,role_id,email,reason,notice_version,notice_hash,age_attested,status,created_at,updated_at,expires_at) VALUES(?,?,?,?, '', 'writer','','','fixture-notice',?,1,?,?,?,?)",
        );
        const liveId = "APP-" + crypto.randomUUID(),
          expiredId = "APP-" + crypto.randomUUID();
        for (const [id, state, expires] of [
          [liveId, "pending", stamp + 900],
          [expiredId, "withdrawn", stamp - 1],
        ]) {
          insert.run(
            id,
            "fixture-idem-" + id,
            "fixture-request-" + id,
            "fixture-withdraw-" + id,
            "fixture-notice",
            state,
            stamp,
            stamp,
            expires,
          );
          db.database
            .prepare(
              "INSERT INTO recruitment_mail_outbox(application_id,recipient,updated_at) VALUES(?,'fixture@example.invalid',?)",
            )
            .run(id, stamp);
          const cipher = await encryptRecruitment(env, id + ":application", {
            name: "合成申请人",
            email: "applicant@example.invalid",
            reason: "private synthetic reason",
          });
          db.database
            .prepare(
              "INSERT INTO recruitment_application_workflow(application_id,owner_id,workflow_status,private_cipher,updated_at) VALUES(?,3,?,?,?)",
            )
            .run(id, state, cipher, stamp);
        }
        const { createInteractiveSession, revokeInteractiveSession } =
          await import("../functions/_lib/auth/session-store.js");
        const loginRequest = new Request(
          "https://synthetic.invalid/api/auth/login",
          { method: "POST", headers: { Origin: "https://synthetic.invalid" } },
        );
        const issue = (userId) =>
          createInteractiveSession(env, loginRequest, {
            userId,
            sessionEpoch: 0,
            methods: ["password"],
            assurance: "single",
          });
        const chair = await issue(1),
          deputy = await issue(2),
          ordinary = await issue(3),
          writer = await issue(4);
        const legacy = (id) =>
          signJWT({ userId: id, exp: stamp + 3600 }, env.JWT_SECRET);
        const read = (headers = {}, runtime = env) => {
          const request = new Request(
            "https://synthetic.invalid/api/recruitment/admin/applications",
            { headers },
          );
          return name === "Worker"
            ? app.default.fetch(request, runtime, {})
            : app.onRequest({
                request,
                env: runtime,
                params: { path: ["recruitment", "admin", "applications"] },
              });
        };
        const cookie = (session) => ({
          Cookie: session.cookie.split(";")[0],
          "X-Expected-Session": session.session.id,
        });
        const chairToken = await legacy(1),
          ordinaryToken = await legacy(3);
        const old = await read({ Authorization: "Bearer " + chairToken });
        assert.equal(old.status, 200);
        const existing = await old.json();
        assert.equal(existing.total, 1);
        assert.equal(existing.items[0].application_id, liveId);
        assert.equal(existing.items[0].name, "合成申请人");
        assert.ok(
          !JSON.stringify(existing).includes("private synthetic reason"),
        );
        for (const session of [chair, deputy]) {
          const current = await read(cookie(session));
          assert.equal(current.status, 200);
          assert.deepEqual(await current.json(), existing);
        }
        assert.equal((await read()).status, 401);
        assert.equal((await read(cookie(ordinary))).status, 403);
        assert.equal(
          (await read({ Authorization: "Bearer " + ordinaryToken })).status,
          403,
        );
        assert.equal((await read(cookie(writer))).status, 403);
        assert.equal(
          (
            await read(cookie(chair), {
              ...env,
              AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
            })
          ).status,
          401,
        );
        await revokeInteractiveSession(env, {
          userId: 1,
          sessionId: chair.session.id,
        });
        assert.equal((await read(cookie(chair))).status, 401);
        const inactive = await issue(1);
        db.database.prepare("UPDATE users SET is_active=0 WHERE id=1").run();
        assert.equal((await read(cookie(inactive))).status, 401);
        assert.equal(
          (await read({ Authorization: "Bearer " + chairToken })).status,
          401,
        );
      } finally {
        db.close();
      }
    },
  );
