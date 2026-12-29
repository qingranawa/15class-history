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
const SECRET = "synthetic-rights-only";
const key = randomBytes(32).toString("hex");
const receipt = () => randomBytes(32).toString("hex");
const schema = fs.readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const migration = fs.readFileSync(
  new URL("../worker/migration-rights.sql", import.meta.url),
  "utf8",
);
function setup() {
  const d = new IsolatedD1();
  d.database.exec(schema);
  const ins = d.database.prepare(
    "INSERT INTO users (id,username,password_hash,role) VALUES (?,?,?,?)",
  );
  for (const [id, role] of [
    [1, "Chairperson"],
    [2, "user"],
    [3, "SupervisorGeneral"],
    [4, "ExecutiveDeputyChair"],
    [5, "SupervisorGeneral"],
  ])
    ins.run(id, `synthetic-${id}`, "synthetic-password-hash", role);
  const r = d.database.prepare(
    "INSERT INTO records(id,title,grade,content,author_id,status) VALUES(?,'synthetic title','八上','synthetic original',1,'approved')",
  );
  const v = d.database.prepare(
    "INSERT INTO record_versions(record_id,name,body,is_original) VALUES (?,'synthetic original','synthetic original',1)",
  );
  for (const id of [10, 11, 12]) {
    r.run(id);
    v.run(id);
  }
  return d;
}
const roots = [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
];
for (const [name, load] of roots) {
  test(
    name +
      " rights end-to-end: private, real storage, status, role/recusal, execution",
    async () => {
      const d = setup();
      const app = await load();
      const env = {
        DB: d,
        JWT_SECRET: SECRET,
        RIGHTS_DATA_KEY: key,
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
        ALLOW_RESTRICTED_RECORD_ACCESS: "true",
        PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
      };
      const tokens = {};
      for (let i = 1; i <= 5; i++)
        tokens[i] = await signJWT({ userId: i }, SECRET);
      let plugin;
      async function call(
        method,
        path,
        user = null,
        body = undefined,
        revision = null,
        idempotency = null,
        extraHeaders = {},
      ) {
        const headers = {
          "CF-Connecting-IP": "192.0.2.1",
          "X-Record-Management": "true",
          ...extraHeaders,
        };
        if (user) headers.Authorization = "Bearer " + (tokens[user] || user);
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (revision != null) headers["If-Match"] = '"' + revision + '"';
        if (idempotency != null) headers["Idempotency-Key"] = idempotency;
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
      const req = (type = "record_deletion", extra = {}) => ({
        type,
        record_id: 10,
        consent: true,
        age_confirmed_14_plus: true,
        notice_version: "synthetic-v1",
        receipt_token: receipt(),
        ...extra,
      });
      async function create(type, extra = {}, user = null) {
        const b = req(type, extra),
          res = await call(
            "POST",
            "/api/rights/cases",
            user,
            b,
            null,
            randomUUID(),
          );
        assert.equal(res.status, 201, await res.clone().text());
        return await res.json();
      }
      async function act(id, user, body, revision) {
        const r = await call(
          "PUT",
          `/api/rights/admin/cases/${id}/action`,
          user,
          body,
          revision,
          randomUUID(),
        );
        assert.equal(r.status, 200, await r.clone().text());
        return r.json();
      }
      async function adminDetail(id, user = 1) {
        const r = await call("GET", `/api/rights/admin/cases/${id}`, user);
        assert.equal(r.status, 200, await r.clone().text());
        return r.json();
      }
      const count = () =>
        d.database.prepare("SELECT count(*) AS n FROM rights_cases").get().n;
      const beforeNextBatch = (hook) => {
        const original = d.batch.bind(d);
        d.batch = async (stmts) => {
          d.batch = original;
          hook();
          return original(stmts);
        };
      };
      try {
        assert.equal(
          (await (await call("GET", "/api/rights")).json()).open,
          false,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(),
              null,
              randomUUID(),
            )
          ).status,
          503,
        );
        assert.equal(count(), 0);
        const conf = {
          requested_open: true,
          notice_version: "synthetic-v1",
          privacy_notice: "synthetic reviewed notice",
          retention_days: 30,
          allowed_handler_ids: [1, 3, 4],
          conflict_screener_ids: [3],
          approved_policy_reference: "synthetic decision",
          anonymous_submission_enabled: true,
          confirmed_contact: null,
        };
        const { requested_open, confirmed_contact, ...approved } = conf;
        env.RIGHTS_POLICY_SHA256 = createHash("sha256")
          .update(
            JSON.stringify({
              ...approved,
              guardian_consent_enabled: false,
              guardian_verifier_ids: [],
            }),
          )
          .digest("hex");
        assert.equal(
          (await call("PUT", "/api/rights/admin/config", 2, conf, 1)).status,
          403,
        );
        const cfg = await call("PUT", "/api/rights/admin/config", 1, conf, 1);
        assert.equal(cfg.status, 200, await cfg.clone().text());
        assert.equal((await cfg.json()).open, true);
        delete env.RIGHTS_PRIVACY_APPROVED;
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(),
              null,
              randomUUID(),
            )
          ).status,
          503,
        );
        env.RIGHTS_PRIVACY_APPROVED = "true";
        assert.equal(
          (
            await call(
              "PUT",
              "/api/rights/admin/config",
              1,
              { ...conf, privacy_notice: "modified" },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/rights/admin/config",
              1,
              {
                ...conf,
                notice_version: "synthetic-v2",
                privacy_notice: "modified",
              },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/rights/admin/config",
              1,
              { ...conf, confirmed_contact: "synthetic unapproved" },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/api/rights/admin/config",
              1,
              { ...conf, allowed_handler_ids: [1, 3, 4, 5] },
              2,
            )
          ).status,
          409,
        );
        const still = await (await call("GET", "/api/rights")).json();
        assert.equal(still.open, true);
        assert.equal(still.confirmed_contact, null);
        assert.equal(still.privacy_notice, conf.privacy_notice);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req("other_rights", { record_id: null }),
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req("other_rights", { age_confirmed_14_plus: false }),
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req("other_rights", {
                attachments: [
                  {
                    name: "bad.png",
                    mime: "image/png",
                    data_base64: "aGVsbG8=",
                  },
                ],
              }),
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        assert.equal(count(), 0);

        const b = req("record_deletion", {
          description: "synthetic sensitive report",
          fields: { deletion_scope: "all" },
          attachments: [
            {
              name: "synthetic.txt",
              mime: "text/plain",
              data_base64: "c3ludGhldGljLWV2aWRlbmNl",
            },
          ],
        });
        const k = randomUUID();
        let r = await call("POST", "/api/rights/cases", null, b, null, k);
        assert.equal(r.status, 201, await r.clone().text());
        const submission = await r.json();
        const id = submission.case_id;
        assert.match(id, /^QR-[a-f0-9]{32}$/);
        r = await call("POST", "/api/rights/cases", null, b, null, k);
        assert.equal(r.status, 200);
        assert.equal((await r.json()).case_id, id);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              { ...b, description: "changed request" },
              null,
              k,
            )
          ).status,
          409,
        );
        assert.equal(count(), 1);
        const storage = JSON.stringify(
          d.database.prepare("SELECT * FROM rights_cases").all(),
        );
        assert.ok(
          !storage.includes("synthetic sensitive report") &&
            !storage.includes(b.receipt_token),
        );
        assert.ok(
          !JSON.stringify(
            d.database.prepare("SELECT * FROM rights_attachments").all(),
          ).includes("synthetic.txt"),
        );
        assert.equal(
          (
            await call("POST", `/api/rights/cases/${id}/track`, null, {
              receipt_token: receipt(),
            })
          ).status,
          404,
        );
        assert.equal(
          (await call("GET", `/api/rights/cases/${id}`, 2)).status,
          404,
        );
        const owner = await (
          await call("POST", `/api/rights/cases/${id}/track`, null, {
            receipt_token: submission.receipt_token,
          })
        ).json();
        assert.equal(owner.description, b.description);
        assert.ok(
          !("contact" in owner) &&
            !("internal_note" in owner) &&
            !("audit" in owner),
        );
        assert.equal(
          (
            await call(
              "POST",
              `/api/rights/cases/${id}/attachments/${owner.attachments[0].id}`,
              null,
              { receipt_token: receipt() },
            )
          ).status,
          404,
        );
        const download = await call(
          "POST",
          `/api/rights/cases/${id}/attachments/${owner.attachments[0].id}`,
          null,
          { receipt_token: b.receipt_token, format: "json" },
        );
        assert.equal(download.status, 200);
        assert.equal(
          (await download.json()).data_base64,
          b.attachments[0].data_base64,
        );
        assert.equal(
          (await call("GET", "/api/rights/admin/cases", 5)).status,
          403,
        );
        assert.equal(
          (await call("GET", "/api/rights/admin/cases", 2)).status,
          403,
        );

        let admin = await adminDetail(id);
        assert.equal(admin.description, b.description);
        admin = await act(
          id,
          1,
          { action: "accept", internal_note: "synthetic private note" },
          admin.revision,
        );
        assert.equal(admin.status, "accepted");
        admin = await act(id, 1, { action: "process" }, admin.revision);
        admin = await act(
          id,
          1,
          {
            action: "decision",
            decision_action: "deletion",
            record_revision: 0,
            decision_reference: "synthetic decision deletion",
          },
          admin.revision,
        );
        assert.equal(admin.status, "execution");
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${id}/action`,
              1,
              {
                action: "verify_execution",
                internal_note: "synthetic checked",
              },
              admin.revision,
              randomUUID(),
            )
          ).status,
          409,
        );
        const deleted = await call(
          "DELETE",
          "/api/records/10",
          1,
          undefined,
          0,
          randomUUID(),
        );
        assert.equal(deleted.status, 200, await deleted.clone().text());
        admin = await act(
          id,
          1,
          {
            action: "verify_execution",
            internal_note:
              "synthetic checked related versions and other channels",
          },
          admin.revision,
        );
        assert.equal(admin.execution.verified, true);
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${id}/action`,
              1,
              { action: "close" },
              admin.revision,
              randomUUID(),
            )
          ).status,
          409,
        );
        admin = await act(
          id,
          1,
          { action: "feedback", public_message: "synthetic verified outcome" },
          admin.revision,
        );
        // Reproduce an active related record inserted after executionReady but
        // before the D1 close transaction; no false close/audit may be recorded.
        beforeNextBatch(() =>
          d.database.exec(
            "INSERT INTO biographies(id,owner_user_id,title,related_record_ids) VALUES(99,5,'synthetic race','[10]')",
          ),
        );
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${id}/action`,
              1,
              { action: "close" },
              admin.revision,
              randomUUID(),
            )
          ).status,
          409,
        );
        assert.equal(
          d.database
            .prepare("SELECT status FROM rights_cases WHERE case_id=?")
            .get(id).status,
          "feedback",
        );
        assert.equal(
          d.database
            .prepare(
              "SELECT count(*) AS n FROM rights_events WHERE case_id=? AND action='close'",
            )
            .get(id).n,
          0,
        );
        d.database.exec("DELETE FROM biographies WHERE id=99");
        admin = await act(id, 1, { action: "close" }, admin.revision);
        assert.equal(admin.status, "closed");
        const result = await (
          await call("POST", `/api/rights/cases/${id}/track`, null, {
            receipt_token: b.receipt_token,
          })
        ).json();
        assert.equal(result.feedback, "synthetic verified outcome");
        assert.ok(!JSON.stringify(result).includes("synthetic private note"));

        // Staff recusal: actual subject and unlisted handler cannot read. Unknown
        // report is visible only to the separately approved independent screener's minimal projection.
        const report = await create(
          "staff_report",
          {
            reported_user_id: 4,
            description: "synthetic allegation",
            fields: { reported_object: "synthetic staff" },
            contact: "synthetic contact",
          },
          2,
        );
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${report.case_id}`, 4))
            .status,
          404,
        );
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${report.case_id}`, 1))
            .status,
          404,
        );
        const screen = await adminDetail(report.case_id, 3);
        assert.deepEqual(screen.allowed_actions, ["resolve_subject"]);
        assert.ok(
          !JSON.stringify(screen).includes("synthetic allegation") &&
            !JSON.stringify(screen).includes("synthetic contact"),
        );
        assert.equal(screen.record_id, null);
        assert.equal(screen.execution.record_id, null);
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${report.case_id}/action`,
              3,
              {
                action: "resolve_subject",
                subject_user_id: 3,
                decision_reference: "synthetic",
              },
              screen.revision,
              randomUUID(),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${report.case_id}/action`,
              3,
              {
                action: "resolve_subject",
                subject_user_id: 5,
                decision_reference: "synthetic contradictory subject",
              },
              screen.revision,
              randomUUID(),
            )
          ).status,
          403,
        );
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${report.case_id}`, 4))
            .status,
          404,
        );
        const resolved = await act(
          report.case_id,
          3,
          {
            action: "resolve_subject",
            subject_user_id: 4,
            decision_reference: "synthetic verified recusal",
          },
          screen.revision,
        );
        assert.equal(resolved.description, "synthetic allegation");
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${report.case_id}`, 4))
            .status,
          404,
        );
        const mine = await (await call("GET", "/api/rights/mine", 2)).json();
        assert.equal(mine.total, 1);
        assert.equal(mine.items[0].case_id, report.case_id);
        const privCred = await call("POST", "/api/plugin-credentials", 1, {
          scopes: ["rights:read", "rights:review"],
          expires_in_seconds: 900,
          request_id: randomUUID(),
        });
        assert.equal(privCred.status, 201, await privCred.clone().text());
        plugin = (await privCred.json()).token;
        const pluginDetail = await (
          await call("GET", `/api/rights/admin/cases/${report.case_id}`, plugin)
        ).json();
        assert.deepEqual(Object.keys(pluginDetail).sort(), [
          "case_id",
          "created_at",
          "revision",
          "status",
          "type",
          "updated_at",
        ]);
        const pluginAccept = await call(
          "PUT",
          `/api/rights/admin/cases/${report.case_id}/action`,
          plugin,
          { action: "accept" },
          resolved.revision,
          randomUUID(),
        );
        assert.equal(
          pluginAccept.status,
          200,
          await pluginAccept.clone().text(),
        );
        const pluginAccepted = await pluginAccept.json();
        assert.ok(
          !("audit" in pluginAccepted) && !("contact" in pluginAccepted),
        );
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${report.case_id}/action`,
              plugin,
              { action: "process", internal_note: "not allowed" },
              pluginAccepted.revision,
              randomUUID(),
            )
          ).status,
          403,
        );
        assert.equal(
          (await call("GET", "/api/rights/admin/config", plugin)).status,
          403,
        );
        const adminFeed = await (
          await call("GET", "/api/rights/admin/notifications", 1)
        ).json();
        assert.ok(
          adminFeed.unread > 0 &&
            !JSON.stringify(adminFeed).includes("synthetic allegation"),
        );
        const adminRead = await call(
          "POST",
          "/api/rights/admin/notifications/read",
          1,
          { event_id: adminFeed.items[0].event_id },
        );
        assert.equal(adminRead.status, 200, await adminRead.clone().text());
        const ownFeed = await (
          await call("GET", "/api/rights/notifications", 2)
        ).json();
        assert.ok(
          ownFeed.items.every((x) => x.case_id === report.case_id) &&
            ownFeed.unread > 0,
        );
        const ownRead = await call(
          "POST",
          "/api/rights/notifications/read",
          2,
          { event_id: ownFeed.items[0].event_id },
        );
        assert.equal(ownRead.status, 200, await ownRead.clone().text());
        assert.equal(
          (
            await call("POST", "/api/rights/notifications/read", 5, {
              event_id: ownFeed.items[0].event_id,
            })
          ).status,
          404,
        );
        assert.equal(
          (await call("GET", "/api/rights/admin/notifications", plugin)).status,
          403,
        );

        // Configuration, role, bound session and plugin revocation between the
        // precheck and transaction must leave the case and event trail unchanged.
        const race = await create(
          "other_rights",
          { record_id: 12, description: "synthetic concurrency" },
          null,
        );
        const raceDetail = await adminDetail(race.case_id);
        const raceAct = (who) =>
          call(
            "PUT",
            `/api/rights/admin/cases/${race.case_id}/action`,
            who,
            { action: "accept" },
            raceDetail.revision,
            randomUUID(),
          );
        const pristine = () => {
          const state = d.database
            .prepare("SELECT status,revision FROM rights_cases WHERE case_id=?")
            .get(race.case_id);
          assert.equal(state.status, "pending");
          assert.equal(state.revision, raceDetail.revision);
          assert.equal(
            d.database
              .prepare(
                "SELECT count(*) AS n FROM rights_events WHERE case_id=?",
              )
              .get(race.case_id).n,
            1,
          );
        };
        beforeNextBatch(() =>
          d.database.exec(
            "UPDATE rights_config SET revision=revision+1 WHERE id=1",
          ),
        );
        assert.equal((await raceAct(1)).status, 409);
        pristine();
        beforeNextBatch(() =>
          d.database.exec("UPDATE users SET role='user' WHERE id=1"),
        );
        assert.equal((await raceAct(1)).status, 409);
        pristine();
        d.database.exec("UPDATE users SET role='Chairperson' WHERE id=1");
        beforeNextBatch(() =>
          d.database.exec(
            "UPDATE plugin_credentials SET revoked_at=1 WHERE user_id=1",
          ),
        );
        assert.equal((await raceAct(plugin)).status, 409);
        pristine();
        const sessionHash = createHash("sha256")
          .update(tokens[1])
          .digest("hex");
        beforeNextBatch(() =>
          d.database
            .prepare(
              "INSERT INTO revoked_session_tokens(token_hash,revoked_at) VALUES(?,1)",
            )
            .run(sessionHash),
        );
        assert.equal((await raceAct(1)).status, 409);
        pristine();
        d.database
          .prepare("DELETE FROM revoked_session_tokens WHERE token_hash=?")
          .run(sessionHash);

        // Unknown report with withdrawn terminal state cannot be re-opened by a
        // subject reviewer, and origin/IPv6/global quota cannot bypass gates.
        const unresolved = await create(
          "staff_report",
          { record_id: 11, fields: { reported_object: "synthetic unknown" } },
          2,
        );
        r = await call(
          "POST",
          `/api/rights/cases/${unresolved.case_id}/withdraw`,
          2,
          {},
          null,
          randomUUID(),
        );
        assert.equal(r.status, 200, await r.clone().text());
        const terminal = await adminDetail(unresolved.case_id, 3);
        assert.deepEqual(terminal.allowed_actions, []);
        assert.equal(
          (
            await call(
              "PUT",
              `/api/rights/admin/cases/${unresolved.case_id}/action`,
              3,
              {
                action: "resolve_subject",
                subject_user_id: 4,
                decision_reference: "synthetic",
              },
              terminal.revision,
              randomUUID(),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(),
              null,
              randomUUID(),
              { Origin: "https://other.invalid" },
            )
          ).status,
          403,
        );
        const period = Math.floor(Date.now() / 1000 / 3600),
          h = (v) =>
            createHmac("sha256", Buffer.from(key, "hex"))
              .update("rate\0submit:" + v + ":" + period)
              .digest("hex");
        const limiter = d.database.prepare(
          "INSERT OR REPLACE INTO rights_rate_limits(bucket,count,expires_at) VALUES(?,?,?)",
        );
        const expiry = Math.floor(Date.now() / 1000) + 7200;
        limiter.run(h("2001:db8:1234:5678::/64"), 30, expiry);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(),
              null,
              randomUUID(),
              { "CF-Connecting-IP": "2001:db8:1234:5678::abcd" },
            )
          ).status,
          429,
        );
        limiter.run(h("global"), 600, expiry);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(),
              null,
              randomUUID(),
              { "CF-Connecting-IP": "198.51.100.7" },
            )
          ).status,
          429,
        );
        d.database
          .prepare("DELETE FROM rights_rate_limits WHERE bucket=?")
          .run(h("global"));

        // Independent owner, amendment and withdrawal. Receipt access survives a
        // successful scrubbing; previous material and private encrypted content do not.
        const pending = await create(
          "record_objection",
          { record_id: 11, description: "synthetic objection" },
          2,
        );
        r = await call(
          "POST",
          `/api/rights/cases/${pending.case_id}/supplements`,
          2,
          { message: "synthetic supplement" },
          null,
          randomUUID(),
        );
        assert.equal(r.status, 200, await r.clone().text());
        assert.equal((await r.json()).status, "pending");
        r = await call(
          "POST",
          `/api/rights/cases/${pending.case_id}/withdraw`,
          null,
          { receipt_token: pending.receipt_token },
          null,
          randomUUID(),
        );
        assert.equal(r.status, 200, await r.clone().text());
        const withdrawn = await r.json();
        assert.equal(withdrawn.status, "withdrawn");
        assert.equal(withdrawn.description, "");
        assert.equal(withdrawn.attachments.length, 0);
        d.database
          .prepare("UPDATE rights_cases SET expires_at=0 WHERE case_id=?")
          .run(pending.case_id);
        assert.equal(
          (
            await call(
              "POST",
              `/api/rights/cases/${pending.case_id}/track`,
              null,
              { receipt_token: pending.receipt_token },
            )
          ).status,
          404,
        );
        assert.equal(
          (await call("POST", "/api/rights/admin/maintenance", 1, {})).status,
          200,
        );
        assert.equal(
          d.database
            .prepare("SELECT count(*) AS n FROM rights_cases WHERE case_id=?")
            .get(pending.case_id).n,
          0,
        );
      } finally {
        d.close();
      }
    },
  );
}
for (const [name, load] of roots) {
  test(
    name +
      " actual guardian consent: independent verification, explicit confirmation, single-use, revoked supplement",
    async () => {
      const d = setup(),
        app = await load();
      const env = {
        DB: d,
        JWT_SECRET: SECRET,
        RIGHTS_DATA_KEY: key,
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
        RIGHTS_GUARDIAN_POLICY_APPROVED: "true",
        RIGHTS_CONTACT_APPROVED: "true",
      };
      const contact = "synthetic verified channel";
      const approved = {
        notice_version: "synthetic-guardian-v1",
        privacy_notice:
          "synthetic reviewed guardian notice; scope includes necessary supplements",
        retention_days: 30,
        allowed_handler_ids: [1, 3, 4],
        conflict_screener_ids: [3],
        approved_policy_reference: "synthetic approved policy",
        anonymous_submission_enabled: true,
        guardian_consent_enabled: true,
        guardian_verifier_ids: [1, 3],
      };
      const digest = (x) => createHash("sha256").update(x).digest("hex");
      env.RIGHTS_POLICY_SHA256 = digest(JSON.stringify(approved));
      env.RIGHTS_CONTACT_SHA256 = digest(contact);
      const tokens = {};
      for (let i = 1; i <= 5; i++)
        tokens[i] = await signJWT({ userId: i }, SECRET);
      async function call(
        method,
        path,
        user = null,
        body = undefined,
        revision = null,
        idempotency = null,
      ) {
        const headers = { "CF-Connecting-IP": "192.0.2.5" };
        if (user) headers.Authorization = "Bearer " + tokens[user];
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (revision != null) headers["If-Match"] = '"' + revision + '"';
        if (idempotency != null) headers["Idempotency-Key"] = idempotency;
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
      try {
        assert.equal(
          (
            await call(
              "PUT",
              "/api/rights/admin/config",
              1,
              { ...approved, requested_open: true, confirmed_contact: contact },
              1,
            )
          ).status,
          200,
        );
        assert.equal(
          (await (await call("GET", "/api/rights")).json())
            .guardian_consent_enabled,
          true,
        );
        const rToken = receipt(),
          commitment = digest(rToken);
        const body = {
          type: "record_access",
          record_id: 12,
          consent: true,
          age_confirmed_14_plus: false,
          notice_version: approved.notice_version,
          receipt_token: rToken,
        };
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              { ...body, guardian_consent_token: receipt() },
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        assert.equal(
          d.database.prepare("SELECT count(*) AS n FROM rights_cases").get().n,
          0,
        );
        const verify = {
          type: body.type,
          notice_version: body.notice_version,
          receipt_commitment: commitment,
          guardian_relationship_verified: true,
          guardian_consent_verified: true,
          verification_reference: "synthetic approved evidence reference",
        };
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/admin/guardian-consents",
              2,
              verify,
              null,
              randomUUID(),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/admin/guardian-consents",
              1,
              { ...verify, guardian_relationship_verified: false },
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        let r = await call(
          "POST",
          "/api/rights/admin/guardian-consents",
          1,
          verify,
          null,
          randomUUID(),
        );
        assert.equal(r.status, 201, await r.clone().text());
        const issued = await r.json();
        assert.equal(issued.status, "awaiting_independent_review");
        assert.ok(
          !("guardian_consent_token" in issued) &&
            !("guardian_confirmation_token" in issued),
        );
        const approve = {
          verification_reference: "synthetic independent corroboration",
          independent_verification_confirmed: true,
        };
        const path = `/api/rights/admin/guardian-consents/${issued.consent_id}/approve`;
        assert.equal(
          (await call("PUT", path, 1, approve, null, randomUUID())).status,
          409,
        );
        r = await call("PUT", path, 3, approve, null, randomUUID());
        assert.equal(r.status, 200, await r.clone().text());
        const approvedTicket = await r.json();
        assert.ok(
          approvedTicket.guardian_confirmation_token &&
            !approvedTicket.guardian_consent_token,
        );
        const confirmation = {
          consent_id: issued.consent_id,
          guardian_confirmation_token:
            approvedTicket.guardian_confirmation_token,
          receipt_commitment: commitment,
          notice_version: approved.notice_version,
        };
        assert.equal(
          (
            await call("POST", "/api/rights/guardian/preview", null, {
              ...confirmation,
              receipt_commitment: digest(receipt()),
            })
          ).status,
          404,
        );
        r = await call(
          "POST",
          "/api/rights/guardian/preview",
          null,
          confirmation,
        );
        assert.equal(r.status, 200, await r.clone().text());
        assert.equal((await r.json()).type, body.type);
        assert.equal(
          (
            await call("POST", "/api/rights/guardian/confirm", null, {
              ...confirmation,
              consent: false,
            })
          ).status,
          400,
        );
        r = await call("POST", "/api/rights/guardian/confirm", null, {
          ...confirmation,
          consent: true,
        });
        assert.equal(r.status, 201, await r.clone().text());
        const token = (await r.json()).guardian_consent_token;
        assert.equal(
          (
            await call("POST", "/api/rights/guardian/confirm", null, {
              ...confirmation,
              consent: true,
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await call("POST", "/api/rights/guardian/verify", null, {
              ...body,
              type: "privacy",
              guardian_consent_token: token,
            })
          ).status,
          404,
        );
        r = await call("POST", "/api/rights/guardian/verify", null, {
          ...body,
          guardian_consent_token: token,
        });
        assert.equal(r.status, 200, await r.clone().text());
        assert.deepEqual(await r.json(), { valid: true });
        const k = randomUUID();
        const submit = { ...body, guardian_consent_token: token };
        r = await call("POST", "/api/rights/cases", null, submit, null, k);
        assert.equal(r.status, 201, await r.clone().text());
        const actual = await r.json();
        assert.equal(
          d.database
            .prepare(
              "SELECT case_id FROM rights_guardian_consents WHERE consent_id=?",
            )
            .get(issued.consent_id).case_id,
          actual.case_id,
        );
        assert.equal(
          (await call("POST", "/api/rights/guardian/verify", null, submit))
            .status,
          404,
        );
        assert.equal(
          (await call("POST", "/api/rights/cases", null, submit, null, k))
            .status,
          200,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              submit,
              null,
              randomUUID(),
            )
          ).status,
          400,
        );
        assert.equal(
          d.database.prepare("SELECT count(*) AS n FROM rights_cases").get().n,
          1,
        );
        const stored = JSON.stringify(
          d.database.prepare("SELECT * FROM rights_guardian_consents").all(),
        );
        assert.ok(
          !stored.includes(token) &&
            !stored.includes(approvedTicket.guardian_confirmation_token) &&
            !stored.includes(verify.verification_reference) &&
            !stored.includes(rToken),
        );
        r = await call(
          "POST",
          `/api/rights/cases/${actual.case_id}/supplements`,
          null,
          { receipt_token: rToken, message: "synthetic necessary supplement" },
          null,
          randomUUID(),
        );
        assert.equal(r.status, 200, await r.clone().text());
        assert.equal(
          (
            await call("POST", "/api/rights/guardian/revoke", null, {
              consent_id: issued.consent_id,
              guardian_confirmation_token:
                approvedTicket.guardian_confirmation_token,
              receipt_commitment: commitment,
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await call(
              "POST",
              `/api/rights/cases/${actual.case_id}/supplements`,
              null,
              { receipt_token: rToken, message: "synthetic denied" },
              null,
              randomUUID(),
            )
          ).status,
          409,
        );
        const afterRevoke = await call(
          "POST",
          `/api/rights/cases/${actual.case_id}/track`,
          null,
          { receipt_token: rToken },
        );
        assert.equal(afterRevoke.status, 200);
        const state = await afterRevoke.json();
        assert.equal(state.guardian_reverification_required, true);
        assert.equal(state.supplements_allowed, false);
        assert.equal(
          (
            await call(
              "POST",
              `/api/rights/cases/${actual.case_id}/withdraw`,
              null,
              { receipt_token: rToken },
              null,
              randomUUID(),
            )
          ).status,
          200,
        );
      } finally {
        d.close();
      }
    },
  );
}
test("independent additive rights migration is repeatable and preserves existing synthetic records", () => {
  const d = new IsolatedD1();
  try {
    d.database.exec(schema.split("-- 权利保障受理独立迁移")[0]);
    d.database.exec(
      "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic','synthetic','user')",
    );
    const before = d.database.prepare("SELECT * FROM users").all();
    d.database.exec(migration);
    d.database.exec(migration);
    assert.deepEqual(d.database.prepare("SELECT * FROM users").all(), before);
    assert.equal(
      d.database.prepare("SELECT requested_open FROM rights_config").get()
        .requested_open,
      0,
    );
    assert.equal(
      d.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    d.close();
  }
});
