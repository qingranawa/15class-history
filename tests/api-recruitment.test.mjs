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
const migration = readFileSync(
  new URL("../worker/migration-recruitment.sql", import.meta.url),
  "utf8",
);
const retentionMigration = readFileSync(
  new URL("../worker/migration-recruitment-retention.sql", import.meta.url),
  "utf8",
);
test("retention migration preserves legacy rows, locks approved duration, and never rewrites on repetition", () => {
  const db = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    db.database.exec(schema.replace(retentionMigration, ""));
    const insert = db.database.prepare(
      "INSERT INTO recruitment_applications(application_id,idempotency_hash,request_hash,withdrawal_hash,name,role_id,email,reason,notice_version,notice_hash,age_attested,status,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,'collector',?,'synthetic','test','synthetic',1,?,?,?,?)",
    );
    const at = Math.floor(Date.now() / 1000) - 40 * 86400;
    for (const [n, status] of [
      [1, "reviewing"],
      [2, "accepted"],
    ]) {
      insert.run(
        "APP-synthetic-" + n,
        "i" + n,
        "r" + n,
        "w" + n,
        "synthetic",
        "fixture@example.invalid",
        status,
        at,
        at + 86400,
        at + 30 * 86400,
      );
    }
    const before = db.database
      .prepare("SELECT * FROM recruitment_applications ORDER BY application_id")
      .all();
    db.database.exec(retentionMigration);
    db.database.exec(retentionMigration);
    assert.deepEqual(
      db.database
        .prepare(
          "SELECT * FROM recruitment_applications ORDER BY application_id",
        )
        .all(),
      before,
    );
    fresh.database.exec(schema);
    const objects = (d) =>
      d.database
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE name LIKE 'recruitment_retention_%' ORDER BY name",
        )
        .all();
    assert.deepEqual(objects(db), objects(fresh));
    const reviewDue = before[0].expires_at;
    const current = Math.floor(Date.now() / 1000);
    const update = db.database.prepare(
      "UPDATE recruitment_applications SET status=?,updated_at=? WHERE application_id='APP-synthetic-1'",
    );
    const expiry = () =>
      db.database
        .prepare(
          "SELECT expires_at FROM recruitment_applications WHERE application_id='APP-synthetic-1'",
        )
        .get().expires_at;
    update.run("accepted", current);
    assert.equal(expiry(), current + 30 * 86400);
    update.run("reviewing", current + 1);
    assert.equal(expiry(), reviewDue);
    update.run("rejected", current + 2);
    assert.equal(expiry(), current + 2 + 30 * 86400);
    update.run("withdrawn", current + 3);
    assert.equal(expiry(), current + 2 + 30 * 86400);
    assert.equal(
      db.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    db.close();
    fresh.close();
  }
});
const hash = (v) => createHash("sha256").update(v).digest("hex");
const envTemplate = {
  JWT_SECRET: "isolated-test-jwt",
  RECRUITMENT_SECRET: "synthetic-recruitment-test-entropy-only",
  RECRUITMENT_ENABLED: "true",
  RECRUITMENT_MAIL_TOKEN: "synthetic-not-a-real-token",
  RECRUITMENT_MAIL_ACCOUNT_ID: "0".repeat(32),
  RECRUITMENT_MAIL_FROM: "sender@example.invalid",
  RECRUITMENT_APPROVED_RECIPIENT: "recruitment@example.invalid",
  RECRUITMENT_RETENTION_DAYS: "30",
  RECRUITMENT_RETENTION_APPROVED: "true",
  RECRUITMENT_PRIVACY_NOTICE_VERSION: "test-policy-1",
  RECRUITMENT_PRIVACY_NOTICE_SHA256: hash("合成测试处理说明，不包含真人资料。"),
};
const approvalHash = (env, cfg) =>
  hash(
    JSON.stringify({
      notice_version: cfg.notice_version,
      privacy_notice_sha256: hash(cfg.privacy_notice),
      retention_days: Number(env.RECRUITMENT_RETENTION_DAYS),
      recruitment_email: cfg.recruitment_email,
      mail_account_id: env.RECRUITMENT_MAIL_ACCOUNT_ID || "",
      mail_from: env.RECRUITMENT_MAIL_FROM || "",
      roles: cfg.roles.map(({ status, ...role }) => role),
    }),
  );
function approveGuardianFixture(env, ids = [1, 3]) {
  env.RECRUITMENT_GUARDIAN_ENABLED = "true";
  env.RECRUITMENT_GUARDIAN_VERIFICATION_APPROVED = "true";
  env.RECRUITMENT_GUARDIAN_VERIFIER_IDS = JSON.stringify(ids);
  env.RECRUITMENT_GUARDIAN_GRANT_TTL = "3600";
  env.RECRUITMENT_GUARDIAN_POLICY_REFERENCE = "SYNTHETIC-GUARDIAN-POLICY";
  env.RECRUITMENT_GUARDIAN_POLICY_SHA256 = hash(
    JSON.stringify({
      purpose: "recruitment",
      recruitment_policy_hash: env.RECRUITMENT_POLICY_SHA256,
      verifier_ids: ids,
      verification_policy_reference: env.RECRUITMENT_GUARDIAN_POLICY_REFERENCE,
      confirmation_channel_expires_seconds: 3600,
    }),
  );
}
const fixtures = {
  name: "合成申请者",
  email: "applicant@example.invalid",
  role_id: "collector",
  wechat: "synthetic-wechat",
  reason: "合成申请理由 <img src=x onerror=alert(1)>",
  experience: "合成经历",
  notes: "合成备注",
  consent: true,
  notice_version: "test-policy-1",
  age_14_or_over: true,
};

function seed(db, id, user, scopes) {
  const token = "hpc_" + id.toString(16).padStart(2, "0").repeat(32);
  db.database
    .prepare(
      "INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at) VALUES (?,?,?,?,?,?)",
    )
    .run(
      "synthetic-" + id,
      hash(token),
      user,
      JSON.stringify(scopes),
      Math.floor(Date.now() / 1000) + 3600,
      0,
    );
  return token;
}
test("additive recruitment migration is idempotent, defaults closed and changes no legacy tables or rows", () => {
  const fresh = new IsolatedD1(),
    legacy = new IsolatedD1();
  try {
    fresh.database.exec(schema);
    legacy.database.exec(schema.replace(migration, ""));
    const snapshot = () =>
      legacy.database
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'recruitment_%' AND name NOT LIKE 'idx_recruitment_%' AND name NOT LIKE 'sqlite_autoindex_recruitment_%' ORDER BY name",
        )
        .all();
    const before = snapshot();
    legacy.database.exec(migration);
    legacy.database.exec(migration);
    assert.deepEqual(snapshot(), before);
    const objects = (db) =>
      db.database
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE name LIKE 'recruitment_%' OR name LIKE 'idx_recruitment_%' ORDER BY name",
        )
        .all();
    assert.deepEqual(objects(fresh), objects(legacy));
    assert.equal(
      legacy.database
        .prepare("SELECT requested_open FROM recruitment_config")
        .get().requested_open,
      0,
    );
    assert.equal(
      legacy.database
        .prepare("SELECT COUNT(*) n FROM recruitment_applications")
        .get().n,
      0,
    );
    assert.equal(
      legacy.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    fresh.close();
    legacy.close();
  }
});

const implementations = [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages Functions", () => import("../functions/api/[[path]].js")],
];
for (const [name, load] of implementations) {
  test(
    name +
      " actual recruitment endpoints: closed gate, enrollment, dedup, role, retry, redact, privacy, expiration",
    async () => {
      const app = await load(),
        db = new IsolatedD1();
      const env = { ...envTemplate, DB: db };
      const originalFetch = globalThis.fetch;
      let sent = 0;
      const providerBodies = [];
      let providerState = "rejected";
      // Simulate a vendor response only; no genuine outreach or production PII.
      globalThis.fetch = async (url, options) => {
        assert.match(
          String(url),
          /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/0{32}\/email\/sending\/send$/,
        );
        const body = JSON.parse(options.body);
        sent++;
        providerBodies.push(body);
        assert.equal(body.to, "recruitment@example.invalid");
        assert.equal(body.from, "sender@example.invalid");
        if (providerState === "rejected")
          return Response.json({ success: false }, { status: 400 });
        if (providerState === "unknown")
          throw new Error("synthetic transport fault");
        return Response.json({
          success: true,
          result: {
            message_id: "<synthetic@example.invalid>",
            [providerState]: ["recruitment@example.invalid"],
          },
        });
      };
      try {
        db.database.exec(schema);
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "Reviewer"],
          [3, "ExecutiveDeputyChair"],
        ])
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
            )
            .run(id, "synthetic" + id, "synthetic", role);
        const chair = await signJWT({ userId: 1 }, env.JWT_SECRET),
          reviewer = await signJWT({ userId: 2 }, env.JWT_SECRET),
          deputy = await signJWT({ userId: 3 }, env.JWT_SECRET);
        const pluginRead = seed(db, 1, 1, ["recruitment:read"]),
          pluginReview = seed(db, 2, 1, ["recruitment:review"]),
          pluginConfig = seed(db, 3, 3, ["recruitment:configure"]);
        const wrongScope = seed(db, 4, 1, ["config:read", "records:read"]),
          wrongRole = seed(db, 5, 2, ["recruitment:read"]);
        const call = async (method, path, body, token, headers = {}) => {
          const url = "https://test.invalid/api/recruitment" + path;
          const r = new Request(url, {
            method,
            headers: {
              ...(body === undefined
                ? {}
                : { "Content-Type": "application/json" }),
              ...(token ? { Authorization: "Bearer " + token } : {}),
              ...headers,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          return name === "Worker"
            ? app.default.fetch(r, env, {})
            : app.onRequest({
                request: r,
                env,
                params: {
                  path: new URL(url).pathname.replace("/api/", "").split("/"),
                },
              });
        };
        const post = async (body, key = crypto.randomUUID(), headers = {}) =>
          call("POST", "/applications", body, null, {
            "Idempotency-Key": key,
            "CF-Connecting-IP": "192.0.2.10",
            ...headers,
          });
        const getAdmin = async (path, token = chair) =>
          call("GET", "/admin" + path, undefined, token);
        const mutate = async (
          path,
          body,
          rev,
          token = chair,
          key = crypto.randomUUID(),
        ) =>
          call("PUT", "/admin" + path, body, token, {
            "If-Match": '"' + rev + '"',
            "Idempotency-Key": key,
          });
        const cfg0 = await (await call("GET", "")).json();
        assert.equal(cfg0.open, false);
        assert.deepEqual(
          cfg0.roles.map((r) => r.status),
          Array(4).fill("recruiting"),
        );
        assert.deepEqual(cfg0.contacts, []);
        assert.equal(cfg0.direct_application_min_age, 14);
        assert.equal((await post(fixtures)).status, 503);
        assert.equal((await getAdmin("/config", reviewer)).status, 403);
        assert.equal((await getAdmin("/config", wrongScope)).status, 403);
        assert.equal((await getAdmin("/config", wrongRole)).status, 403);
        assert.equal((await call("GET", "/admin/config")).status, 401);
        const config = await (await getAdmin("/config")).json();
        // One-time canonical role initialization advances the config CAS revision.
        assert.equal(config.revision, 2);
        const update = {
          open: true,
          roles: config.roles.map((role, i) => ({
            ...role,
            status: i === 0 ? "recruiting" : "pending",
          })),
          contacts: config.contacts.map((c) => ({
            ...c,
            name: "合成联系人",
            wechat: "fixture",
            public: true,
            consent_confirmed: true,
          })),
          recruitment_email: env.RECRUITMENT_APPROVED_RECIPIENT,
          privacy_notice: "合成测试处理说明，不包含真人资料。",
          notice_version: "test-policy-1",
        };
        env.RECRUITMENT_POLICY_SHA256 = approvalHash(env, update);
        const cfgResult = await mutate(
          "/config",
          update,
          config.revision,
          deputy,
        );
        assert.equal(cfgResult.status, 200, await cfgResult.clone().text());
        const cfg1 = await cfgResult.json();
        assert.equal(cfg1.open, true);
        if (name === "Worker") {
          const tick = async (settings) => {
            const tasks = [];
            await app.default.scheduled({}, settings, {
              waitUntil: (task) => tasks.push(task),
            });
            await Promise.all(tasks);
          };
          const expired = () =>
            db.database
              .prepare(
                "SELECT count(*) AS n FROM recruitment_rate_limits WHERE bucket_hash='expired-synthetic'",
              )
              .get().n;
          db.database.exec(
            "INSERT INTO recruitment_rate_limits VALUES('expired-synthetic',1,0),('live-synthetic',1,4102444800)",
          );
          await tick({ ...env, RECRUITMENT_RETENTION_APPROVED: "false" });
          assert.equal(expired(), 1, "no retention opt in");
          await tick({ ...env, RECRUITMENT_POLICY_SHA256: "0".repeat(64) });
          assert.equal(
            expired(),
            1,
            "stale policy pin must not authorize scheduled cleanup",
          );
          await tick({
            ...env,
            RECRUITMENT_PRIVACY_NOTICE_SHA256: "0".repeat(64),
          });
          assert.equal(expired(), 1, "stale notice pin");
          await tick({ ...env, RECRUITMENT_SECRET: "" });
          assert.equal(expired(), 1, "missing data key");
          await tick({ ...env, RECRUITMENT_ENABLED: "false" });
          assert.equal(
            expired(),
            0,
            "approved cleanup remains possible with intake closed",
          );
          assert.equal(
            db.database
              .prepare(
                "SELECT count(*) AS n FROM recruitment_rate_limits WHERE bucket_hash='live-synthetic'",
              )
              .get().n,
            1,
          );
        }

        assert.equal(cfg1.revision, config.revision + 1);
        assert.deepEqual((await (await call("GET", "")).json()).contacts, []);
        env.RECRUITMENT_CONTACTS_APPROVED = "true";
        env.RECRUITMENT_CONTACTS_SHA256 = hash(JSON.stringify(update.contacts));
        const visible = await (await call("GET", "")).json();
        assert.equal(visible.contacts.length, 2);
        assert.equal("consent_confirmed" in visible.contacts[0], false);
        const redactedCfg = await (
          await getAdmin("/config", pluginRead)
        ).json();
        assert.equal("contacts" in redactedCfg, false);
        assert.equal("recruitment_email" in redactedCfg, false);
        assert.equal(
          (
            await mutate(
              "/config",
              { roles: update.roles },
              cfg1.revision,
              pluginConfig,
            )
          ).status,
          400,
        );
        assert.equal(
          (await mutate("/config", update, config.revision)).status,
          409,
        );
        assert.equal(
          (await post({ ...fixtures, age_14_or_over: false })).status,
          400,
        );
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) n FROM recruitment_applications")
            .get().n,
          0,
        );
        assert.equal(
          (await post({ ...fixtures, role_id: "reviewer" })).status,
          409,
        );
        assert.equal(
          (await post({ ...fixtures, notice_version: "old" })).status,
          409,
        );
        assert.equal(
          (
            await post(fixtures, crypto.randomUUID(), {
              Origin: "https://other.invalid",
            })
          ).status,
          403,
        );
        const key = crypto.randomUUID();
        const first = await post(fixtures, key);
        assert.equal(first.status, 201, await first.clone().text());
        const a = await first.json();
        assert.match(a.application_id, /^APP-[a-f0-9-]{36}$/);
        assert.equal(a.status, "pending");
        assert.equal(a.mail_status, "failed");
        assert.match(a.withdrawal_token, /^[a-f0-9]{64}$/);
        assert.equal(sent, 1);
        assert.ok(providerBodies[0].text.includes(fixtures.reason));
        assert.ok(providerBodies[0].html.includes("&lt;img"));
        assert.ok(!providerBodies[0].html.includes("<img"));
        assert.equal((await post(fixtures, key)).status, 200);
        assert.equal(sent, 1);
        assert.equal(
          (await post({ ...fixtures, notes: "different" }, key)).status,
          409,
        );
        assert.equal((await post(fixtures)).status, 409);
        const appPath = "/applications/" + a.application_id;
        assert.equal((await call("GET", appPath)).status, 404);
        assert.equal((await getAdmin(appPath, reviewer)).status, 403);
        const privateDetail = await (await getAdmin(appPath)).json();
        assert.equal(privateDetail.reason, fixtures.reason);
        assert.equal(privateDetail.mail_detail, "rejected");
        const summary = await (await getAdmin(appPath, pluginRead)).json();
        for (const k of [
          "name",
          "email",
          "wechat",
          "reason",
          "experience",
          "notes",
          "review_note",
          "internal_note",
          "history",
        ])
          assert.equal(k in summary, false);
        assert.equal(summary.application_id, a.application_id);
        const list = await (
          await getAdmin(
            "/applications?page=1&page_size=1&search=APP-",
            pluginRead,
          )
        ).json();
        assert.equal(list.total, 1);
        assert.equal(list.items.length, 1);
        assert.equal("name" in list.items[0], false);
        assert.equal(
          (await getAdmin("/applications?search=applicant@example.invalid"))
            .status,
          400,
        );
        providerState = "delivered";
        const retryKey = crypto.randomUUID();
        const retry = () =>
          call("POST", "/admin" + appPath + "/retry-mail", {}, chair, {
            "Idempotency-Key": retryKey,
          });
        assert.equal(
          (
            await call(
              "POST",
              "/admin" + appPath + "/retry-mail",
              {},
              pluginReview,
              { "Idempotency-Key": crypto.randomUUID() },
            )
          ).status,
          403,
        );
        const retried = await retry();
        assert.equal(retried.status, 200, await retried.clone().text());
        assert.equal((await retried.json()).mail_status, "sent");
        assert.equal(sent, 2);
        assert.equal((await retry()).status, 200);
        assert.equal(sent, 2);
        assert.equal(
          (
            await mutate(
              appPath + "/review",
              { status: "reviewing", review_note: "should not leave site" },
              1,
              pluginReview,
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await mutate(
              appPath + "/review",
              { status: "reviewing" },
              1,
              pluginReview,
            )
          ).status,
          200,
        );
        const audit = await (await getAdmin(appPath)).json();
        assert.equal(audit.revision, 2);
        // A live reviewing case may be overdue for administrative review but
        // must not disappear or be silently deleted before actual disposition.
        const aged = Math.floor(Date.now() / 1000) - 1;
        db.database
          .prepare(
            "UPDATE recruitment_applications SET expires_at=? WHERE application_id=?",
          )
          .run(aged, a.application_id);
        assert.equal((await getAdmin(appPath)).status, 200);
        const activePurge = await call(
          "POST",
          "/admin/purge-expired",
          {},
          chair,
        );
        assert.equal((await activePurge.json()).removed, 0);
        const acceptedAt = Math.floor(Date.now() / 1000);
        const accept = await mutate(
          appPath + "/review",
          { status: "accepted", review_note: "合成审核" },
          2,
        );
        assert.equal(accept.status, 200);
        assert.equal((await accept.json()).status, "accepted");
        const end = db.database
          .prepare(
            "SELECT expires_at FROM recruitment_applications WHERE application_id=?",
          )
          .get(a.application_id).expires_at;
        assert.ok(
          end >= acceptedAt + 30 * 86400 && end <= acceptedAt + 30 * 86400 + 5,
        );
        assert.equal(
          db.database.prepare("SELECT COUNT(*) n FROM users").get().n,
          3,
        );
        assert.equal(
          (await mutate(appPath + "/review", { status: "contact" }, 3)).status,
          409,
        );
        const bad = await call("POST", "/withdraw", {
          application_id: a.application_id,
          withdrawal_token: "0".repeat(64),
        });
        assert.equal(bad.status, 404);
        const withdraw = () =>
          call("POST", "/withdraw", {
            application_id: a.application_id,
            withdrawal_token: a.withdrawal_token,
          });
        assert.equal((await withdraw()).status, 200);
        assert.equal((await withdraw()).status, 200);
        const erased = await (await getAdmin(appPath)).json();
        assert.equal(erased.status, "withdrawn");
        assert.equal(erased.name, "");
        assert.equal(erased.email, "");
        assert.equal(erased.reason, "");
        assert.equal(erased.review_note, "");
        assert.equal(
          (
            await mutate(
              appPath + "/review",
              { status: "reviewing" },
              erased.revision,
            )
          ).status,
          409,
        );
        assert.equal((await post(fixtures, key)).status, 200);
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) n FROM recruitment_applications")
            .get().n,
          1,
        );
        const oldAudit = JSON.stringify(
          db.database.prepare("SELECT * FROM recruitment_history").all(),
        );
        assert.ok(!oldAudit.includes(fixtures.name));
        assert.ok(!oldAudit.includes(fixtures.email));
        const stored = JSON.stringify(
          db.database
            .prepare("SELECT * FROM recruitment_admin_mutations")
            .all(),
        );
        assert.ok(!stored.includes(fixtures.reason));
        assert.ok(!stored.includes(a.withdrawal_token));
        db.database
          .prepare("UPDATE recruitment_applications SET expires_at=0")
          .run();
        assert.equal((await getAdmin(appPath)).status, 404);
        const purge = await call("POST", "/admin/purge-expired", {}, chair);
        assert.equal(purge.status, 200);
        assert.equal((await purge.json()).removed, 1);
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) n FROM recruitment_mail_outbox")
            .get().n,
          0,
        );
        assert.equal(
          db.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
        // Separate address/bucket for additional independent cases.
        const queued = {
          ...fixtures,
          email: "queued@example.invalid",
          reason: "第二个合成申请",
        };
        providerState = "queued";
        const queuedResponse = await post(queued, crypto.randomUUID(), {
          "CF-Connecting-IP": "192.0.2.11",
        });
        assert.equal(
          queuedResponse.status,
          201,
          await queuedResponse.clone().text(),
        );
        const q = await queuedResponse.json();
        assert.equal(q.mail_status, "pending");
        assert.equal(
          (await getAdmin("/applications/" + q.application_id)).status,
          200,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/admin/applications/" + q.application_id + "/retry-mail",
              {},
              chair,
              { "Idempotency-Key": crypto.randomUUID() },
            )
          ).status,
          409,
        );
        providerState = "unknown";
        const uncertain = await post(
          {
            ...fixtures,
            email: "unknown@example.invalid",
            reason: "第三个合成申请",
          },
          crypto.randomUUID(),
          { "CF-Connecting-IP": "192.0.2.12" },
        );
        assert.equal(uncertain.status, 201, await uncertain.clone().text());
        assert.equal((await uncertain.json()).mail_status, "pending");
        // Concurrent network retry: only one database row and notification.
        const simultaneous = {
          ...fixtures,
          email: "concurrent@example.invalid",
          reason: "合成并发",
        };
        const sharedKey = crypto.randomUUID();
        providerState = "delivered";
        const beforeSent = sent;
        const double = await Promise.all([
          post(simultaneous, sharedKey, { "CF-Connecting-IP": "192.0.2.13" }),
          post(simultaneous, sharedKey, { "CF-Connecting-IP": "192.0.2.13" }),
        ]);
        assert.deepEqual(double.map((r) => r.status).sort(), [200, 201]);
        const results = await Promise.all(double.map((r) => r.json()));
        assert.equal(results[0].application_id, results[1].application_id);
        assert.equal(results[0].withdrawal_token, results[1].withdrawal_token);
        assert.equal(sent, beforeSent + 1);
        const concurrentPath =
          "/applications/" + results[0].application_id + "/review";
        const concurrentUpdates = await Promise.all([
          mutate(concurrentPath, { status: "reviewing" }, 1),
          mutate(concurrentPath, { status: "contact" }, 1, deputy),
        ]);
        assert.deepEqual(
          concurrentUpdates.map((r) => r.status).sort(),
          [200, 409],
        );
        assert.equal(
          (
            await (
              await getAdmin("/applications/" + results[0].application_id)
            ).json()
          ).revision,
          2,
        );
        // Two distinct keys must not race past application-level duplicate protection.
        const duplicate = {
          ...fixtures,
          email: "duplicate@example.invalid",
          reason: "合成重复",
        };
        const beforeDuplicate = sent;
        const duplicates = await Promise.all([
          post(duplicate, crypto.randomUUID(), {
            "CF-Connecting-IP": "192.0.2.14",
          }),
          post(duplicate, crypto.randomUUID(), {
            "CF-Connecting-IP": "192.0.2.14",
          }),
        ]);
        assert.deepEqual(duplicates.map((r) => r.status).sort(), [201, 409]);
        assert.equal(sent, beforeDuplicate + 1);
        // Privacy changes require version changes; independent config lock retains closed state.
        assert.equal(
          (
            await mutate(
              "/config",
              { ...update, privacy_notice: "未经核准更新" },
              cfg1.revision,
            )
          ).status,
          409,
        );
        const changedPrivacy = await mutate(
          "/config",
          {
            ...update,
            privacy_notice: "未经核准更新",
            notice_version: "test-policy-2",
          },
          cfg1.revision,
        );
        assert.equal(changedPrivacy.status, 409);
        assert.equal((await (await call("GET", "")).json()).open, true);
        const pendingConfig = {
          ...update,
          privacy_notice: "未经核准更新",
          notice_version: "test-policy-2",
        };
        // Only after the independent approval pin changes may a new candidate
        // be stored; without its separately approved notice it remains closed.
        env.RECRUITMENT_POLICY_SHA256 = approvalHash(env, pendingConfig);
        const drafted = await mutate("/config", pendingConfig, cfg1.revision);
        assert.equal(drafted.status, 200);
        const pendingRevision = await drafted.json();
        assert.equal(pendingRevision.open, false);
        assert.equal(pendingRevision.revision, cfg1.revision + 1);
        // Scoped MCP can change a single known status without seeing or
        // overwriting the protected contact and mail configuration.
        const oneRole = { roles: [{ id: "writer", status: "recruiting" }] };
        const scopeChange = await mutate(
          "/config",
          oneRole,
          pendingRevision.revision,
          pluginConfig,
        );
        assert.equal(scopeChange.status, 200, await scopeChange.clone().text());
        const scopeCfg = await scopeChange.json();
        assert.equal(
          scopeCfg.roles.find((r) => r.id === "writer").status,
          "recruiting",
        );
        assert.equal(
          scopeCfg.roles.find((r) => r.id === "collector").status,
          "recruiting",
        );
        assert.equal("contacts" in scopeCfg, false);
        assert.equal(
          (
            await mutate(
              "/config",
              {
                roles: [
                  { id: "writer", status: "closed" },
                  { id: "writer", status: "paused" },
                ],
              },
              scopeCfg.revision,
              pluginConfig,
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await mutate(
              "/config",
              { roles: [], recruitment_email: "synthetic@example.invalid" },
              scopeCfg.revision,
              pluginConfig,
            )
          ).status,
          400,
        );
        env.RECRUITMENT_ENABLED = "false";
        assert.equal((await (await call("GET", "")).json()).open, false);
        assert.equal(
          (await post({ ...fixtures, email: "blocked@example.invalid" }))
            .status,
          503,
        );
      } finally {
        globalThis.fetch = originalFetch;
        db.close();
      }
    },
  );
}

test("trusted asynchronous mail queue reconciles only exact terminal provider events without duplicate writes", async () => {
  const { default: worker } = await import("../worker/src/index.js");
  const db = new IsolatedD1();
  try {
    db.database.exec(schema);
    const id = "APP-" + crypto.randomUUID(),
      providerId = "<synthetic-provider@example.invalid>",
      at = Math.floor(Date.now() / 1000);
    const env = {
      ...envTemplate,
      DB: db,
      RECRUITMENT_MAIL_EVENTS_QUEUE: "synthetic-queue",
      RECRUITMENT_MAIL_EVENT_SUBSCRIPTION_ID: "synthetic-subscription",
      RECRUITMENT_MAIL_EVENT_ZONE_ID: "synthetic-zone",
      RECRUITMENT_MAIL_EVENT_DOMAIN: "example.invalid",
    };
    db.database
      .prepare(
        "INSERT INTO recruitment_applications(application_id,idempotency_hash,request_hash,withdrawal_hash,name,role_id,email,reason,notice_version,notice_hash,age_attested,created_at,updated_at,expires_at) VALUES (?,?,?,?,?,'collector',?,'synthetic','test','synthetic',1,?,?,?)",
      )
      .run(
        id,
        "synthetic-idem",
        "synthetic-body",
        "synthetic-withdraw",
        "synthetic",
        "",
        "" + at,
        at,
        at + 3600,
      );
    db.database
      .prepare(
        "INSERT INTO recruitment_mail_outbox(application_id,recipient,state,attempts,provider_message_id,updated_at) VALUES (?,?,'queued',1,?,?)",
      )
      .run(id, env.RECRUITMENT_APPROVED_RECIPIENT, providerId, at);
    const event = {
      type: "cf.email.sending.message.delivered",
      source: {
        type: "email.sending",
        zoneId: env.RECRUITMENT_MAIL_EVENT_ZONE_ID,
        domain: env.RECRUITMENT_MAIL_EVENT_DOMAIN,
      },
      metadata: {
        accountId: env.RECRUITMENT_MAIL_ACCOUNT_ID,
        eventSubscriptionId: env.RECRUITMENT_MAIL_EVENT_SUBSCRIPTION_ID,
        eventSchemaVersion: 1,
      },
      payload: {
        terminal: true,
        messageId: providerId,
        recipient: env.RECRUITMENT_APPROVED_RECIPIENT,
        sender: env.RECRUITMENT_MAIL_FROM,
        subject: "班史招募申请 " + id,
        delivery: { status: "delivered" },
      },
    };
    let ack = 0,
      retry = 0;
    const deliver = async (body, queue = env.RECRUITMENT_MAIL_EVENTS_QUEUE) =>
      worker.queue(
        {
          queue,
          messages: [
            {
              body,
              ack() {
                ack++;
              },
              retry() {
                retry++;
              },
            },
          ],
        },
        env,
      );
    await deliver(event, "wrong-queue");
    await deliver({
      ...event,
      payload: { ...event.payload, messageId: "different" },
    });
    await deliver({
      ...event,
      metadata: { ...event.metadata, eventSubscriptionId: "forged" },
    });
    await deliver({ ...event, payload: { ...event.payload, terminal: false } });
    await deliver({
      ...event,
      payload: { ...event.payload, recipient: "unapproved@example.invalid" },
    });
    await deliver({
      ...event,
      source: { ...event.source, domain: "wrong.invalid" },
    });
    assert.equal(
      db.database.prepare("SELECT state FROM recruitment_mail_outbox").get()
        .state,
      "queued",
    );
    assert.equal(ack, 5);
    assert.equal(retry, 1);
    await deliver(event);
    await deliver(event);
    assert.equal(
      db.database.prepare("SELECT state FROM recruitment_mail_outbox").get()
        .state,
      "delivered",
    );
    assert.equal(
      db.database
        .prepare(
          "SELECT COUNT(*) AS n FROM recruitment_history WHERE action='mail_event'",
        )
        .get().n,
      1,
    );
    const failure = {
      ...event,
      type: "cf.email.sending.message.failed",
      payload: { ...event.payload, delivery: { status: "failed" } },
    };
    await deliver(failure);
    assert.equal(
      db.database.prepare("SELECT state FROM recruitment_mail_outbox").get()
        .state,
      "delivered",
    );
    db.database
      .prepare(
        "UPDATE recruitment_mail_outbox SET state='sending',provider_message_id=NULL",
      )
      .run();
    await deliver(event);
    assert.equal(retry, 2);
    db.database
      .prepare(
        "UPDATE recruitment_mail_outbox SET state='queued',provider_message_id=?",
      )
      .run(providerId);
    await deliver(failure);
    assert.equal(
      db.database.prepare("SELECT state FROM recruitment_mail_outbox").get()
        .state,
      "rejected",
    );
    assert.equal(
      db.database
        .prepare(
          "SELECT COUNT(*) AS n FROM recruitment_history WHERE action='mail_event'",
        )
        .get().n,
      2,
    );
  } finally {
    db.close();
  }
});

for (const [name, load] of implementations) {
  test(
    name +
      " guardian consent requires real independently verified grant, exact purpose, private confirmation and atomic consumption",
    async () => {
      const app = await load(),
        db = new IsolatedD1(),
        env = { ...envTemplate, DB: db };
      const originalFetch = globalThis.fetch;
      let mails = 0,
        ip = 30;
      globalThis.fetch = async () => {
        mails++;
        return Response.json({
          success: true,
          result: {
            message_id: "<synthetic-guardian@example.invalid>",
            delivered: [env.RECRUITMENT_APPROVED_RECIPIENT],
          },
        });
      };
      try {
        db.database.exec(schema);
        for (const [id, role] of [
          [1, "Chairperson"],
          [2, "Reviewer"],
          [3, "ExecutiveDeputyChair"],
        ])
          db.database
            .prepare(
              "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
            )
            .run(id, "synthetic" + id, "synthetic", role);
        const chair = await signJWT({ userId: 1 }, env.JWT_SECRET),
          reviewer = await signJWT({ userId: 2 }, env.JWT_SECRET),
          deputy = await signJWT({ userId: 3 }, env.JWT_SECRET);
        const plugin = seed(db, 20, 1, [
          "recruitment:read",
          "recruitment:configure",
          "recruitment:review",
        ]);
        const call = async (method, path, body, token, headers = {}) => {
          const url = "https://test.invalid/api/recruitment" + path;
          const request = new Request(url, {
            method,
            headers: {
              "CF-Connecting-IP": "192.0.2." + ip++,
              ...(body === undefined
                ? {}
                : { "Content-Type": "application/json" }),
              ...(token ? { Authorization: "Bearer " + token } : {}),
              ...headers,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          return name === "Worker"
            ? app.default.fetch(request, env, {})
            : app.onRequest({
                request,
                env,
                params: {
                  path: new URL(url).pathname.replace("/api/", "").split("/"),
                },
              });
        };
        const key = () => ({ "Idempotency-Key": crypto.randomUUID() });
        const putCfg = async (body, rev) =>
          call("PUT", "/admin/config", body, chair, {
            ...key(),
            "If-Match": '"' + rev + '"',
          });
        const initial = await (
          await call("GET", "/admin/config", undefined, chair)
        ).json();
        const approvedConfig = {
          open: true,
          roles: initial.roles.map((r, i) => ({
            ...r,
            status: i === 0 ? "recruiting" : "pending",
          })),
          contacts: initial.contacts,
          recruitment_email: env.RECRUITMENT_APPROVED_RECIPIENT,
          privacy_notice: "合成测试处理说明，不包含真人资料。",
          notice_version: "test-policy-1",
        };
        env.RECRUITMENT_POLICY_SHA256 = approvalHash(env, approvedConfig);
        const actual = await putCfg(approvedConfig, initial.revision);
        assert.equal(actual.status, 200, await actual.clone().text());
        assert.equal((await actual.json()).open, true);
        const proposal = (n) => ({
          name: "合成未满十四申请者" + n,
          email: "synthetic-guardian-" + n + "@example.invalid",
          verification_reference: "SYNTHETIC-CONSENT-" + n,
          verification_method: "in_person_verified",
          identity_verified: true,
          relationship_verified: true,
          private_channel_verified: true,
          precheck_consent_verified: true,
          notice_version: "test-policy-1",
        });
        const issue = (body, token = chair, k = key()) =>
          call("POST", "/admin/guardian-grants", body, token, k);
        const approve = (id, reference, rev = 1, token = deputy, k = key()) =>
          call(
            "POST",
            "/admin/guardian-grants/" + id + "/approve",
            { verification_reference: reference, independent_verified: true },
            token,
            { ...k, "If-Match": '"' + rev + '"' },
          );
        const confirm = (id, proof, fields = {}) =>
          call("POST", "/guardian/confirm", {
            grant_id: id,
            guardian_confirmation_token: proof,
            notice_version: "test-policy-1",
            consent: true,
            ...fields,
          });
        const post = (body, k = key()) =>
          call("POST", "/applications", body, null, k);
        const count = () =>
          db.database
            .prepare("SELECT COUNT(*) n FROM recruitment_guardian_grants")
            .get().n;
        const apps = () =>
          db.database
            .prepare("SELECT COUNT(*) n FROM recruitment_applications")
            .get().n;
        assert.equal(
          (await (await call("GET", "")).json()).guardian_consent_enabled,
          false,
        );
        assert.equal((await issue(proposal(1))).status, 503);
        assert.equal(count(), 0);
        approveGuardianFixture(env);
        assert.equal(
          (await (await call("GET", "")).json()).guardian_consent_enabled,
          true,
        );
        assert.equal(
          (await issue({ ...proposal(1), precheck_consent_verified: false }))
            .status,
          400,
        );
        assert.equal((await issue(proposal(1), reviewer)).status, 403);
        assert.equal((await issue(proposal(1), plugin)).status, 403);
        assert.equal(
          (await call("GET", "/admin/guardian-grants", undefined, plugin))
            .status,
          403,
        );
        const issueKey = key();
        const issuedResponse = await issue(proposal(1), chair, issueKey);
        assert.equal(
          issuedResponse.status,
          201,
          await issuedResponse.clone().text(),
        );
        const issued = await issuedResponse.json();
        assert.equal(issued.status, "pending");
        assert.match(issued.grant_id, /^RG-[a-f0-9-]{36}$/);
        assert.ok(!("guardian_confirmation_token" in issued));
        assert.equal((await issue(proposal(1), chair, issueKey)).status, 200);
        assert.equal(count(), 1);
        assert.equal(
          (
            await issue({
              ...proposal(1),
              email: "other-synthetic@example.invalid",
            })
          ).status,
          409,
        );
        assert.equal(count(), 1);
        const stored = JSON.stringify(
          db.database
            .prepare("SELECT * FROM recruitment_guardian_grants")
            .all(),
        );
        assert.ok(!stored.includes(proposal(1).name));
        assert.ok(!stored.includes(proposal(1).email));
        assert.equal(
          (
            await approve(
              issued.grant_id,
              proposal(1).verification_reference,
              1,
              chair,
            )
          ).status,
          403,
        );
        assert.equal(
          (await approve(issued.grant_id, "SYNTHETIC-WRONG-REFERENCE")).status,
          403,
        );
        const approveKey = key(),
          approved = await approve(
            issued.grant_id,
            proposal(1).verification_reference,
            1,
            deputy,
            approveKey,
          );
        assert.equal(approved.status, 200, await approved.clone().text());
        const a = await approved.json();
        assert.equal(a.status, "approved");
        assert.equal(a.issued_by, 1);
        assert.equal(a.approved_by, 3);
        assert.match(a.guardian_confirmation_token, /^[a-f0-9]{64}$/);
        assert.equal(
          (
            await (
              await approve(
                issued.grant_id,
                proposal(1).verification_reference,
                1,
                deputy,
                approveKey,
              )
            ).json()
          ).guardian_confirmation_token,
          a.guardian_confirmation_token,
        );
        assert.equal(
          (await confirm(issued.grant_id, "0".repeat(64))).status,
          409,
        );
        assert.equal(
          (
            await confirm(issued.grant_id, a.guardian_confirmation_token, {
              consent: false,
            })
          ).status,
          409,
        );
        assert.equal(
          (
            await confirm(issued.grant_id, a.guardian_confirmation_token, {
              notice_version: "old",
            })
          ).status,
          409,
        );
        const confirmed = await confirm(
          issued.grant_id,
          a.guardian_confirmation_token,
        );
        assert.equal(confirmed.status, 200, await confirmed.clone().text());
        const grant = await confirmed.json();
        assert.match(grant.guardian_consent_token, /^[a-f0-9]{64}$/);
        assert.notEqual(
          grant.guardian_consent_token,
          a.guardian_confirmation_token,
        );
        assert.ok(Number.isFinite(Date.parse(grant.expires_at)));
        assert.equal(
          (
            await (
              await confirm(issued.grant_id, a.guardian_confirmation_token)
            ).json()
          ).guardian_consent_token,
          grant.guardian_consent_token,
        );
        const list = await (
          await call("GET", "/admin/guardian-grants", undefined, chair)
        ).json();
        assert.equal(list.items.length, 1);
        assert.equal(list.items[0].status, "confirmed");
        assert.ok(!JSON.stringify(list).includes(proposal(1).name));
        assert.ok(!JSON.stringify(list).includes(proposal(1).email));
        assert.ok(!JSON.stringify(list).includes(grant.guardian_consent_token));
        assert.equal(
          (await post({ ...fixtures, age_14_or_over: false })).status,
          400,
        );
        const childBody = {
          ...fixtures,
          name: proposal(1).name,
          email: proposal(1).email,
          age_14_or_over: false,
          guardian_grant_id: grant.grant_id,
          guardian_consent_token: grant.guardian_consent_token,
        };
        assert.equal(
          (await post({ ...childBody, name: "不匹配的合成申请者" })).status,
          409,
        );
        assert.equal(
          (await post({ ...childBody, email: "different@example.invalid" }))
            .status,
          409,
        );
        assert.equal(apps(), 0);
        const appKey = key();
        const childResponse = await post(childBody, appKey);
        assert.equal(
          childResponse.status,
          201,
          await childResponse.clone().text(),
        );
        const child = await childResponse.json();
        assert.equal(child.mail_status, "sent");
        const saved = db.database
          .prepare(
            "SELECT age_attested,guardian_grant_id FROM recruitment_applications",
          )
          .get();
        assert.equal(saved.age_attested, 0);
        assert.equal(saved.guardian_grant_id, grant.grant_id);
        const consumed = db.database
          .prepare("SELECT * FROM recruitment_guardian_grants WHERE grant_id=?")
          .get(grant.grant_id);
        assert.equal(consumed.consumed_application_id, child.application_id);
        assert.ok(consumed.consumed_at !== null);
        assert.equal(
          db.database
            .prepare(
              "SELECT count(*) AS n FROM recruitment_guardian_events WHERE grant_id=? AND action='consumed'",
            )
            .get(grant.grant_id).n,
          1,
        );
        assert.equal((await post(childBody, appKey)).status, 200);
        assert.equal(mails, 1);
        assert.equal(
          (await post({ ...childBody, reason: "另一申请" }, key())).status,
          409,
        );
        assert.equal(
          (await confirm(issued.grant_id, a.guardian_confirmation_token))
            .status,
          409,
        );
        const model = await (
          await call(
            "GET",
            "/admin/applications/" + child.application_id,
            undefined,
            plugin,
          )
        ).json();
        assert.equal("guardian_grant_id" in model, false);
        assert.equal("name" in model, false);
        assert.equal("email" in model, false);
        const oldBatch = db.batch.bind(db);
        let flip = false;
        db.batch = async (stmts) => {
          if (!flip) {
            flip = true;
            db.database
              .prepare(
                "UPDATE plugin_credentials SET revoked_at=? WHERE token_hash=?",
              )
              .run(Math.floor(Date.now() / 1000), hash(plugin));
          }
          return oldBatch(stmts);
        };
        const revokedReview = await call(
          "PUT",
          "/admin/applications/" + child.application_id + "/review",
          { status: "reviewing" },
          plugin,
          { ...key(), "If-Match": '"1"' },
        );
        db.batch = oldBatch;
        assert.equal(revokedReview.status, 409);
        assert.equal(
          db.database
            .prepare(
              "SELECT status FROM recruitment_applications WHERE application_id=?",
            )
            .get(child.application_id).status,
          "pending",
        );
        db.database
          .prepare(
            "UPDATE plugin_credentials SET revoked_at=NULL WHERE token_hash=?",
          )
          .run(hash(plugin));
        const overdue = Math.floor(Date.now() / 1000) - 1;
        db.database
          .prepare(
            "UPDATE recruitment_applications SET expires_at=? WHERE application_id=?",
          )
          .run(overdue, child.application_id);
        db.database
          .prepare(
            "UPDATE recruitment_guardian_grants SET retirement_at=? WHERE grant_id=?",
          )
          .run(overdue, grant.grant_id);
        const overduePurge = await call(
          "POST",
          "/admin/purge-expired",
          {},
          chair,
        );
        assert.equal(overduePurge.status, 200);
        assert.equal((await overduePurge.json()).removed, 0);
        env.RECRUITMENT_ENABLED = "false";
        assert.equal(
          (
            await call("POST", "/guardian/revoke", {
              grant_id: grant.grant_id,
              guardian_confirmation_token: "0".repeat(64),
            })
          ).status,
          409,
        );
        const guardianRevoke = () =>
          call("POST", "/guardian/revoke", {
            grant_id: grant.grant_id,
            guardian_confirmation_token: a.guardian_confirmation_token,
          });
        const revoked = await guardianRevoke();
        assert.equal(revoked.status, 200, await revoked.clone().text());
        const withdrawn = await revoked.json();
        assert.equal(withdrawn.application_withdrawn, true);
        assert.equal(withdrawn.external_copy_requires_cleanup, true);
        assert.equal((await guardianRevoke()).status, 200);
        const erased = db.database
          .prepare(
            "SELECT name,email,reason,status FROM recruitment_applications WHERE application_id=?",
          )
          .get(child.application_id);
        assert.deepEqual(
          { ...erased },
          { name: "", email: "", reason: "", status: "withdrawn" },
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM recruitment_guardian_events WHERE grant_id=? AND action='revoked'",
            )
            .get(grant.grant_id).n,
          1,
        );
        env.RECRUITMENT_ENABLED = "true";
        assert.equal(
          (await confirm(issued.grant_id, a.guardian_confirmation_token))
            .status,
          409,
        );
        async function setupGrant(n) {
          const issuance = await issue(proposal(n));
          assert.equal(issuance.status, 201, await issuance.clone().text());
          const p = await issuance.json();
          const approval = await approve(
            p.grant_id,
            proposal(n).verification_reference,
          );
          assert.equal(approval.status, 200, await approval.clone().text());
          const c = await approval.json();
          const response = await confirm(
            p.grant_id,
            c.guardian_confirmation_token,
          );
          assert.equal(response.status, 200, await response.clone().text());
          const g = await response.json();
          return {
            ...fixtures,
            name: proposal(n).name,
            email: proposal(n).email,
            age_14_or_over: false,
            guardian_grant_id: g.grant_id,
            guardian_consent_token: g.guardian_consent_token,
          };
        }
        const raced = await setupGrant(2);
        const concurrent = await Promise.all([
          post({ ...raced, reason: "并发一" }),
          post({ ...raced, reason: "并发二" }),
        ]);
        assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 409]);
        assert.equal(apps(), 2);
        assert.equal(mails, 2);
        const revoke = await setupGrant(3);
        const revokeResponse = await call(
          "POST",
          "/admin/guardian-grants/" + revoke.guardian_grant_id + "/revoke",
          {},
          deputy,
          { ...key(), "If-Match": '"3"' },
        );
        assert.equal(
          revokeResponse.status,
          200,
          await revokeResponse.clone().text(),
        );
        assert.equal((await revokeResponse.json()).status, "revoked");
        assert.equal((await post(revoke)).status, 409);
        const expired = await setupGrant(4);
        db.database
          .prepare(
            "UPDATE recruitment_guardian_grants SET expires_at=0 WHERE grant_id=?",
          )
          .run(expired.guardian_grant_id);
        assert.equal((await post(expired)).status, 409);
        const deauthorized = await setupGrant(5);
        const origBatch = db.batch.bind(db);
        let fired = false;
        db.batch = async (statements) => {
          if (!fired) {
            fired = true;
            db.database
              .prepare("UPDATE users SET role='user' WHERE id=3")
              .run();
          }
          return origBatch(statements);
        };
        const demoted = await post(deauthorized);
        db.batch = origBatch;
        assert.equal(demoted.status, 409, await demoted.clone().text());
        assert.equal(apps(), 2);
        assert.equal(mails, 2);
        assert.equal(
          db.database
            .prepare(
              "SELECT consumed_at FROM recruitment_guardian_grants WHERE grant_id=?",
            )
            .get(deauthorized.guardian_grant_id).consumed_at,
          null,
        );
        db.database
          .prepare("UPDATE users SET role='ExecutiveDeputyChair' WHERE id=3")
          .run();
        const switched = await setupGrant(6);
        env.RECRUITMENT_GUARDIAN_POLICY_SHA256 = "0".repeat(64);
        assert.equal(
          (await (await call("GET", "")).json()).guardian_consent_enabled,
          false,
        );
        assert.equal((await post(switched)).status, 409);
        assert.equal(apps(), 2);
        // Direct applicants remain open under their own separately approved policy.
        const directResponse = await post({
          ...fixtures,
          email: "direct@example.invalid",
          reason: "direct fixture",
        });
        assert.equal(
          directResponse.status,
          201,
          await directResponse.clone().text(),
        );
        const direct = await directResponse.json();
        flip = false;
        db.batch = async (stmts) => {
          if (!flip) {
            flip = true;
            db.database
              .prepare(
                "INSERT INTO revoked_session_tokens(token_hash,revoked_at) VALUES(?,?)",
              )
              .run(hash(chair), Math.floor(Date.now() / 1000));
          }
          return oldBatch(stmts);
        };
        const ownerRevokedReview = await call(
          "PUT",
          "/admin/applications/" + direct.application_id + "/review",
          { status: "reviewing" },
          chair,
          { ...key(), "If-Match": '"1"' },
        );
        db.batch = oldBatch;
        assert.equal(ownerRevokedReview.status, 409);
        assert.equal(
          db.database
            .prepare(
              "SELECT status FROM recruitment_applications WHERE application_id=?",
            )
            .get(direct.application_id).status,
          "pending",
        );
        assert.equal(apps(), 3);
        assert.equal(
          db.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
        // DB-level invariant also guards manual attempts to create the child row
        // without a corresponding grant: no orphan, no fabricated age claim.
        assert.throws(() =>
          db.database
            .prepare(
              "INSERT INTO recruitment_applications(application_id,idempotency_hash,request_hash,withdrawal_hash,name,role_id,email,reason,notice_version,notice_hash,age_attested,guardian_grant_id,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,'collector',?,?,?, ?,0,?,?,?,?)",
            )
            .run(
              "APP-" + crypto.randomUUID(),
              "fake-idem",
              "fake-hash",
              "fake-withdraw",
              "fake",
              "fake@example.invalid",
              "fake",
              "test",
              "fake",
              "RG-" + crypto.randomUUID(),
              1,
              1,
              2,
            ),
        );
      } finally {
        globalThis.fetch = originalFetch;
        db.close();
      }
    },
  );
}
