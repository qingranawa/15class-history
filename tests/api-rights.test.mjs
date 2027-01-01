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
        // The configuration picker remains restricted to current eligible staff,
        // never ordinary users, inactive accounts or unrelated roster attributes.
        d.database.prepare("UPDATE users SET is_active=0 WHERE id=5").run();
        for (const user of [1, 4]) {
          const initial = await call("GET", "/api/rights/admin/config", user);
          assert.equal(initial.status, 200);
          const config = await initial.json();
          assert.deepEqual(config.eligible_handlers, [
            { id: 1, username: "synthetic-1", role: "Chairperson" },
            { id: 3, username: "synthetic-3", role: "SupervisorGeneral" },
            { id: 4, username: "synthetic-4", role: "ExecutiveDeputyChair" },
          ]);
          assert.equal(config.open, false);
          assert.equal(config.retention_days, 0);
        }
        assert.equal(
          (await call("GET", "/api/rights/admin/config", 3)).status,
          403,
        );
        d.database.prepare("UPDATE users SET is_active=1 WHERE id=5").run();
        const cfg = await call("PUT", "/api/rights/admin/config", 1, conf, 1);
        assert.equal(cfg.status, 200, await cfg.clone().text());
        const savedConfig = await cfg.json();
        assert.equal(savedConfig.open, true);
        assert.equal(savedConfig.eligible_handlers.length, 4);
        // Dedicated form contracts: test on an independent projection, before any new submission.
        const options = await call(
          "POST",
          "/api/rights/options/records",
          null,
          { query: "synthetic", page_size: 2 },
        );
        assert.equal(
          options.status,
          200,
          "visitor can select only readable published records",
        );
        const optionData = await options.json();
        assert.equal(optionData.items.length, 2);
        assert(
          optionData.items.every(
            (r) =>
              Object.keys(r).sort().join(",") ===
              "access_level,date,grade,id,title,type",
          ),
        );
        assert.equal(
          (
            await call("POST", "/api/rights/options/people", null, {
              query: "synthetic",
            })
          ).status,
          401,
        );
        assert.equal(
          (await call("POST", "/api/rights/options/cases", null, {})).status,
          401,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/options/records",
              null,
              { query: "synthetic" },
              null,
              null,
              { Origin: "https://outside.example" },
            )
          ).status,
          403,
        );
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
        assert.equal(
          (await call("DELETE", "/api/records/10", 1, {}, 0, randomUUID()))
            .status,
          409,
        );
        const deleted = await call(
          "DELETE",
          "/api/records/10",
          1,
          { rights_case_id: id },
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
        // The existing private owner list must work with the central website
        // session without changing identity or the result's ownership scope.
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
        const ownerSession = await issue(2);
        const staffSession = await issue(4);
        const listMine = (session, caseId) => {
          const path = caseId
            ? ["rights", "cases", caseId]
            : ["rights", "mine"];
          const request = new Request(
            "https://synthetic.invalid/api/" + path.join("/"),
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
                params: { path },
              });
        };
        assert.equal((await listMine()).status, 401);
        const cookieMine = await listMine(ownerSession);
        assert.equal(cookieMine.status, 200);
        assert.deepEqual(await cookieMine.json(), mine);
        const staffMine = await listMine(staffSession);
        assert.equal(staffMine.status, 200);
        const staffItems = await staffMine.json();
        assert.deepEqual(
          staffItems,
          await (await call("GET", "/api/rights/mine", 4)).json(),
        );
        assert.ok(
          !staffItems.items.some((item) => item.case_id === report.case_id),
        );
        const oldDetail = await call(
          "GET",
          `/api/rights/cases/${report.case_id}`,
          2,
        );
        assert.equal(oldDetail.status, 200);
        const ownDetail = await listMine(ownerSession, report.case_id);
        assert.equal(ownDetail.status, 200);
        assert.deepEqual(await ownDetail.json(), await oldDetail.json());
        assert.equal(
          (await listMine(staffSession, report.case_id)).status,
          404,
        );
        assert.equal((await listMine(null, report.case_id)).status, 404);
        await revokeInteractiveSession(cookieEnv, {
          userId: 2,
          sessionId: ownerSession.session.id,
        });
        assert.equal((await listMine(ownerSession)).status, 401);
        assert.equal(
          (await listMine(ownerSession, report.case_id)).status,
          404,
        );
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
          .prepare(
            "UPDATE rights_cases SET expires_at=0,updated_at=datetime('now','-31 days') WHERE case_id=?",
          )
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
        // Normal signed-in applicant submits an allowed synthetic case. It
        // must be recorded against that verified account, not a guest.
        const currentApplicant = await issue(2);
        const submitAsApplicant = (
          session,
          form,
          key = randomUUID(),
          runtime = cookieEnv,
        ) => {
          const request = new Request(
            "https://synthetic.invalid/api/rights/cases",
            {
              method: "POST",
              headers: {
                Origin: "https://synthetic.invalid",
                "Content-Type": "application/json",
                "Idempotency-Key": key,
                "CF-Connecting-IP": "192.0.2.40",
                Cookie: session.cookie.split(";")[0],
                "X-Expected-Session": session.session.id,
              },
              body: JSON.stringify(form),
            },
          );
          return name === "Worker"
            ? app.fetch(request, runtime, {})
            : app.onRequest({
                request,
                env: runtime,
                params: { path: ["rights", "cases"] },
              });
        };
        const application = req("record_objection", {
          description: "synthetic own application",
          attachments: [
            {
              name: "synthetic.txt",
              mime: "text/plain",
              data_base64: "c3ludGhldGljLWV2aWRlbmNl",
            },
          ],
        });
        const applicationKey = randomUUID();
        const submitted = await submitAsApplicant(
          currentApplicant,
          application,
          applicationKey,
        );
        assert.equal(submitted.status, 201);
        const submittedCase = await submitted.json();
        assert.equal(
          d.database
            .prepare(
              "SELECT applicant_user_id FROM rights_cases WHERE case_id=?",
            )
            .get(submittedCase.case_id).applicant_user_id,
          2,
        );
        const confirmedOwn = await listMine(
          currentApplicant,
          submittedCase.case_id,
        );
        assert.equal(confirmedOwn.status, 200);
        assert.equal(
          (await confirmedOwn.json()).description,
          "synthetic own application",
        );
        assert.equal(
          (await listMine(staffSession, submittedCase.case_id)).status,
          404,
        );
        assert.equal((await listMine(null, submittedCase.case_id)).status, 404);
        const totalAfter = count();
        const idem = await submitAsApplicant(
          currentApplicant,
          application,
          applicationKey,
        );
        assert.equal(idem.status, 200);
        assert.equal((await idem.json()).case_id, submittedCase.case_id);
        assert.equal(count(), totalAfter);
        // Verify only the existing ordinary applicant's withdrawal behavior
        // with the same directly verified website session.
        const withdrawOwn = (
          session,
          key = randomUUID(),
          runtime = cookieEnv,
        ) => {
          const path = ["rights", "cases", submittedCase.case_id, "withdraw"];
          const request = new Request(
            "https://synthetic.invalid/api/" + path.join("/"),
            {
              method: "POST",
              headers: {
                Origin: "https://synthetic.invalid",
                "Content-Type": "application/json",
                "Idempotency-Key": key,
                "CF-Connecting-IP": "192.0.2.41",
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
          case: {
            ...d.database
              .prepare(
                "SELECT status,payload,revision FROM rights_cases WHERE case_id=?",
              )
              .get(submittedCase.case_id),
          },
          attachments: d.database
            .prepare(
              "SELECT count(*) n FROM rights_attachments WHERE case_id=?",
            )
            .get(submittedCase.case_id).n,
          events: d.database
            .prepare("SELECT count(*) n FROM rights_events WHERE case_id=?")
            .get(submittedCase.case_id).n,
          actions: d.database
            .prepare("SELECT count(*) n FROM rights_actions WHERE case_id=?")
            .get(submittedCase.case_id).n,
        });
        const unmodified = withdrawalSnapshot();
        assert.equal(unmodified.attachments, 1);
        assert.equal((await withdrawOwn(null)).status, 404);
        assert.equal((await withdrawOwn(staffSession)).status, 404);
        const revokedWithdrawal = await issue(2);
        await revokeInteractiveSession(cookieEnv, {
          userId: 2,
          sessionId: revokedWithdrawal.session.id,
        });
        assert.equal((await withdrawOwn(revokedWithdrawal)).status, 404);
        const expiredWithdrawal = await issue(2);
        d.database
          .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
          .run(expiredWithdrawal.session.id);
        assert.equal((await withdrawOwn(expiredWithdrawal)).status, 404);
        const inactiveWithdrawal = await issue(2);
        d.database.prepare("UPDATE users SET is_active=0 WHERE id=2").run();
        assert.equal((await withdrawOwn(inactiveWithdrawal)).status, 404);
        d.database.prepare("UPDATE users SET is_active=1 WHERE id=2").run();
        d.database.prepare("UPDATE users SET role='Reviewer' WHERE id=2").run();
        assert.equal(
          (
            await withdrawOwn(currentApplicant, randomUUID(), {
              ...cookieEnv,
              AUTH_REQUIRE_STAFF_STRONG_AUTH: "true",
            })
          ).status,
          404,
        );
        d.database.prepare("UPDATE users SET role='user' WHERE id=2").run();
        assert.deepEqual(withdrawalSnapshot(), unmodified);
        // Isolated post-fix transactional acceptance: local session lifecycle
        // change before persistence does not partially clear case data.
        const localWithdrawal = await issue(2);
        const originalWithdrawalBatch = d.batch.bind(d);
        let localBatches = 0;
        d.batch = async (statements) => {
          if (++localBatches === 2)
            d.database
              .prepare("UPDATE auth_sessions SET revoked_at=1 WHERE id=?")
              .run(localWithdrawal.session.id);
          return originalWithdrawalBatch(statements);
        };
        try {
          assert.equal((await withdrawOwn(localWithdrawal)).status, 409);
        } finally {
          d.batch = originalWithdrawalBatch;
        }
        assert.deepEqual(withdrawalSnapshot(), unmodified);
        // Simulate a concurrent legitimate revision in the isolated D1
        // persistence boundary; no withdrawal cleanup may partially apply.
        let revisionBatches = 0;
        d.batch = async (statements) => {
          if (++revisionBatches === 2)
            d.database
              .prepare(
                "UPDATE rights_cases SET revision=revision+1 WHERE case_id=?",
              )
              .run(submittedCase.case_id);
          return originalWithdrawalBatch(statements);
        };
        try {
          assert.equal((await withdrawOwn(currentApplicant)).status, 409);
        } finally {
          d.batch = originalWithdrawalBatch;
        }
        assert.deepEqual(withdrawalSnapshot(), {
          ...unmodified,
          case: { ...unmodified.case, revision: unmodified.case.revision + 1 },
        });
        const withdrawKey = randomUUID();
        const withdrawnOwn = await withdrawOwn(currentApplicant, withdrawKey, {
          ...cookieEnv,
          RIGHTS_ACCEPTANCE_ENABLED: "false",
          RIGHTS_PRIVACY_APPROVED: "false",
        });
        assert.equal(withdrawnOwn.status, 200);
        const withdrawnResult = await withdrawnOwn.json();
        assert.equal(withdrawnResult.status, "withdrawn");
        assert.equal(withdrawnResult.description, "");
        assert.equal(withdrawnResult.attachments.length, 0);
        assert.equal(
          (await withdrawOwn(currentApplicant, withdrawKey)).status,
          200,
        );
        assert.equal((await withdrawOwn(currentApplicant)).status, 409);
        assert.equal(withdrawalSnapshot().attachments, 0);
        assert.equal(withdrawalSnapshot().actions, 1);
        assert.equal(
          d.database
            .prepare(
              "SELECT count(*) n FROM rights_events WHERE case_id=? AND action<>'withdraw' AND (public_payload<>'' OR private_payload<>'' )",
            )
            .get(submittedCase.case_id).n,
          0,
        );
        assert.equal(
          d.database
            .prepare(
              "SELECT count(*) n FROM rights_events WHERE case_id=? AND action='withdraw'",
            )
            .get(submittedCase.case_id).n,
          1,
        );

        assert.equal(
          (
            await submitAsApplicant(
              currentApplicant,
              req("record_objection", { consent: false }),
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await submitAsApplicant(
              currentApplicant,
              req("record_objection", { age_confirmed_14_plus: false }),
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await submitAsApplicant(
              currentApplicant,
              req("record_objection"),
              randomUUID(),
              { ...cookieEnv, RIGHTS_PRIVACY_APPROVED: "false" },
            )
          ).status,
          503,
        );
        await revokeInteractiveSession(cookieEnv, {
          userId: 2,
          sessionId: currentApplicant.session.id,
        });
        assert.equal(
          (await submitAsApplicant(currentApplicant, req("record_objection")))
            .status,
          401,
        );
        const expired = await issue(2);
        d.database
          .prepare("UPDATE auth_sessions SET expires_at=0 WHERE id=?")
          .run(expired.session.id);
        assert.equal(
          (await submitAsApplicant(expired, req("record_objection"))).status,
          401,
        );
        const inactive = await issue(2);
        d.database.prepare("UPDATE users SET is_active=0 WHERE id=2").run();
        assert.equal(
          (await submitAsApplicant(inactive, req("record_objection"))).status,
          401,
        );
        d.database.prepare("UPDATE users SET is_active=1 WHERE id=2").run();
        assert.equal(
          (
            await submitAsApplicant(
              staffSession,
              req("record_objection"),
              randomUUID(),
              { ...cookieEnv, AUTH_REQUIRE_STAFF_STRONG_AUTH: "true" },
            )
          ).status,
          401,
        );
        const missingSession = await issue(2);
        d.database
          .prepare("DELETE FROM auth_sessions WHERE id=?")
          .run(missingSession.session.id);
        assert.equal(
          (await submitAsApplicant(missingSession, req("record_objection")))
            .status,
          401,
        );
        assert.equal(count(), totalAfter);
        // Legacy signed-in and genuinely credential-free intake remain available
        // under the existing approved synthetic policy.
        const legacyCase = await create(
          "record_objection",
          { description: "synthetic legacy owner" },
          2,
        );
        assert.equal(
          d.database
            .prepare(
              "SELECT applicant_user_id FROM rights_cases WHERE case_id=?",
            )
            .get(legacyCase.case_id).applicant_user_id,
          2,
        );
        const legacyWithdraw = await call(
          "POST",
          `/api/rights/cases/${legacyCase.case_id}/withdraw`,
          2,
          {},
          null,
          randomUUID(),
        );
        assert.equal(legacyWithdraw.status, 200);
        assert.equal((await legacyWithdraw.json()).status, "withdrawn");
        const guestCase = await create("record_objection", {
          description: "synthetic guest case",
        });
        assert.equal(
          d.database
            .prepare(
              "SELECT applicant_user_id FROM rights_cases WHERE case_id=?",
            )
            .get(guestCase.case_id).applicant_user_id,
          null,
        );
        const guestReceipt = await call(
          "POST",
          `/api/rights/cases/${guestCase.case_id}/track`,
          null,
          { receipt_token: guestCase.receipt_token },
        );
        assert.equal(guestReceipt.status, 200);
        assert.equal(
          (await guestReceipt.json()).description,
          "synthetic guest case",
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
        anonymous_submission_enabled: false,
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
        const originalGuardian = d.database
          .prepare("SELECT * FROM rights_guardian_consents WHERE consent_id=?")
          .get(issued.consent_id);
        env.RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE =
          "synthetic separate anonymous approval";
        env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256 = digest(
          JSON.stringify({
            kind: "rights-anonymous-report-policy-v1",
            base_policy_sha256: env.RIGHTS_POLICY_SHA256,
            anonymous_candidate_sha256: digest(
              JSON.stringify({
                ...approved,
                anonymous_submission_enabled: true,
              }),
            ),
            approved_policy_reference:
              env.RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE,
          }),
        );
        env.RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED = "true";
        const anonymousNotice = await (await call("GET", "/api/rights")).json();
        assert.equal(anonymousNotice.anonymous_submission_enabled, true);
        assert.equal(
          anonymousNotice.anonymous_guardian_submission_enabled,
          false,
        );
        assert.equal(anonymousNotice.guardian_consent_enabled, true);
        assert.deepEqual(
          d.database
            .prepare(
              "SELECT * FROM rights_guardian_consents WHERE consent_id=?",
            )
            .get(issued.consent_id),
          originalGuardian,
        );
        const k = randomUUID();
        const submit = { ...body, guardian_consent_token: token };
        r = await call("POST", "/api/rights/cases", null, submit, null, k);
        assert.equal(r.status, 201, await r.clone().text());
        const actual = await r.json();
        assert.equal(
          d.database
            .prepare("SELECT policy_sha256 FROM rights_cases WHERE case_id=?")
            .get(actual.case_id).policy_sha256,
          env.RIGHTS_POLICY_SHA256,
        );
        assert.equal(
          d.database
            .prepare(
              "SELECT count(*) AS n FROM rights_case_anonymous_policies WHERE case_id=?",
            )
            .get(actual.case_id).n,
          0,
        );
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

for (const [name, load] of roots) {
  test(`${name} independent ticket workflow: canonical identity, visibility, report recusal, lifecycle, filters`, async () => {
    const d = setup(),
      app = await load();
    try {
      d.database
        .exec(`INSERT INTO users(id,username,password_hash,role) VALUES (6,'synthetic-handler-six','synthetic','SupervisorGeneral'),(7,'synthetic-unbound-seven','synthetic','user');
        INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','TEST-IDENTITY-ALPHA',datetime('now'));
        UPDATE users SET roster_exam_no='0424251501',access_level=1 WHERE id=2;
        INSERT INTO characters(id,name) VALUES(1,'TEST-CHARACTER-ALPHA');
        INSERT INTO roster_character_bindings(exam_no,character_id,verified_by) VALUES('0424251501',1,1);
        UPDATE records SET title='Synthetic readable',related_character_ids='[]',access_level=0 WHERE id=10;
        UPDATE record_versions SET body='TEST-IDENTITY-ALPHA candidate',status='published',access_level=0 WHERE record_id=10;
        UPDATE records SET title='TEST-IDENTITY-ALPHA hidden',access_level=6 WHERE id=11;
        UPDATE record_versions SET body='TEST-IDENTITY-ALPHA hidden',status='published',access_level=6 WHERE record_id=11;
        UPDATE records SET title='Synthetic related',related_character_ids='[1]',access_level=1 WHERE id=12;
        UPDATE record_versions SET body='No textual reference',status='published',access_level=1 WHERE record_id=12;
        INSERT INTO records(id,title,grade,author_id,status,access_level) VALUES(13,'TEST-IDENTITY-ALPHA draft version','八上',1,'approved',0),(14,'Synthetic only hidden version','八上',1,'approved',0),(15,'TEST-IDENTITY-ALPHA unapproved','八上',1,'draft',0),(16,'Synthetic same surname','八上',1,'approved',0);
        INSERT INTO record_versions(record_id,name,body,is_original,status,access_level) VALUES (13,'draft','TEST-IDENTITY-ALPHA',1,'draft',0),(14,'public','Other content',1,'published',0),(14,'private','TEST-IDENTITY-ALPHA',0,'published',6),(15,'draft','TEST-IDENTITY-ALPHA',1,'draft',0),(16,'public','TEST-IDENTITY-BETA',1,'published',0);`);
      const env = {
        DB: d,
        JWT_SECRET: SECRET,
        RIGHTS_DATA_KEY: key,
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
      };
      const tokens = {};
      for (let i = 1; i <= 7; i++)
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
        const headers = {
          "CF-Connecting-IP": "192.0.2.9",
          "X-Record-Management": "true",
          ...extra,
        };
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
      const conf = {
        requested_open: true,
        notice_version: "synthetic-ticket-v1",
        privacy_notice: "synthetic approved identity and ticket policy",
        retention_days: 30,
        allowed_handler_ids: [1, 3, 4, 5, 6],
        conflict_screener_ids: [3],
        approved_policy_reference: "synthetic independent decision",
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
        (await call("PUT", "/api/rights/admin/config", 1, conf, 1)).status,
        200,
      );
      const query = {
        name: "TEST-IDENTITY-ALPHA",
        age_confirmed_14_plus: true,
        consent: true,
        notice_version: "synthetic-ticket-v1",
        page: 1,
        page_size: 20,
        grade: "",
        type: "",
      };
      assert.equal((await call("GET", "/api/rights/records")).status, 401);
      const identity = await (
        await call("GET", "/api/rights/records", 2)
      ).json();
      assert.equal(identity.legal_name, null);
      assert.equal(identity.bound, true);
      assert.equal(identity.query_enabled, false);
      assert.equal(
        (await call("POST", "/api/rights/records/query", 2, query)).status,
        403,
      );
      env.RIGHTS_OWN_RECORD_LOOKUP_APPROVED_SHA256 = env.RIGHTS_POLICY_SHA256;
      assert.equal(
        (await (await call("GET", "/api/rights/records", 2)).json()).legal_name,
        null,
      );
      const confirmedAge = {
        age_confirmed_14_plus: true,
        consent: true,
        notice_version: query.notice_version,
      };
      const identityPost = await call(
        "POST",
        "/api/rights/records/identity",
        2,
        confirmedAge,
      );
      assert.equal(identityPost.status, 200);
      assert.equal((await identityPost.json()).legal_name, query.name);
      const { age_confirmed_14_plus, ...withoutAge } = query;
      assert.equal(age_confirmed_14_plus, true);
      for (const bad of [
        withoutAge,
        { ...query, age_confirmed_14_plus: false },
        { ...query, age_confirmed_14_plus: "true" },
      ]) {
        for (const path of [
          "/api/rights/records/identity",
          "/api/rights/records/query",
        ]) {
          const r = await call("POST", path, 2, bad);
          assert.equal(r.status, 403);
          assert.equal((await r.json()).code, "guardian_consent_required");
        }
      }
      assert.equal(
        (await call("POST", "/api/rights/records/identity", 7, confirmedAge))
          .status,
        403,
      );

      const lookup = await call("POST", "/api/rights/records/query", 2, query);
      assert.equal(lookup.status, 200, await lookup.clone().text());
      assert.equal(lookup.headers.get("Cache-Control"), "private, no-store");
      const result = await lookup.json();
      assert.equal(result.total, 2);
      assert.deepEqual(
        result.items
          .map((r) => [r.id, r.match_type])
          .sort((a, b) => a[0] - b[0]),
        [
          [10, "own_name_candidate"],
          [12, "verified_character"],
        ],
      );
      assert.ok(
        result.items.every(
          (r) => !("body" in r) && !("content" in r) && !("author_id" in r),
        ),
      );
      const page = await (
        await call("POST", "/api/rights/records/query", 2, {
          ...query,
          page_size: 1,
        })
      ).json();
      assert.equal(page.items.length, 1);
      assert.equal(page.total, 2);
      assert.equal(
        (
          await call("POST", "/api/rights/records/query", 2, {
            ...query,
            name: "TEST-IDENTITY-BETA",
          })
        ).status,
        403,
      );
      assert.equal(
        (await call("POST", "/api/rights/records/query", 7, query)).status,
        403,
      );
      assert.equal(
        (
          await call("POST", "/api/rights/records/query", 2, {
            ...query,
            consent: false,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await call("POST", "/api/rights/records/query", 2, {
            ...query,
            notice_version: "stale",
          })
        ).status,
        403,
      );
      d.database.exec(
        "UPDATE class_roster SET revoked_at=datetime('now') WHERE exam_no='0424251501'",
      );
      assert.equal(
        (await call("POST", "/api/rights/records/query", 2, query)).status,
        403,
      );
      d.database.exec(
        "UPDATE class_roster SET revoked_at=NULL WHERE exam_no='0424251501'",
      );
      // Actual private plugin credential must not gain account lookup or report access.
      const privCred = await call("POST", "/api/plugin-credentials", 1, {
        scopes: ["rights:read", "rights:review"],
        expires_in_seconds: 900,
        request_id: randomUUID(),
      });
      assert.equal(privCred.status, 201, await privCred.clone().text());
      const plugin = (await privCred.json()).token;
      assert.equal(
        (await call("GET", "/api/rights/records", plugin)).status,
        403,
      );
      assert.equal(
        (await call("POST", "/api/rights/records/query", plugin, query)).status,
        403,
      );
      assert.equal((await call("GET", "/api/rights/mine", plugin)).status, 403);
      const request = (type, extra = {}) => ({
        type,
        consent: true,
        notice_version: "synthetic-ticket-v1",
        age_confirmed_14_plus: true,
        receipt_token: receipt(),
        ...extra,
      });
      const submit = async (
        type,
        extra = {},
        path = "/api/rights/cases",
        owner = 2,
        idem = randomUUID(),
      ) => {
        const b = request(type, extra);
        const r = await call("POST", path, owner, b, null, idem);
        assert.equal(r.status, 201, await r.clone().text());
        return { body: b, data: await r.json(), idem };
      };
      const detail = async (id, user = 1) => {
        const r = await call("GET", `/api/rights/admin/cases/${id}`, user);
        assert.equal(r.status, 200, await r.clone().text());
        return r.json();
      };
      const action = async (id, user, body, expected = 200) => {
        const current = await detail(id, user);
        const r = await call(
          "PUT",
          `/api/rights/admin/cases/${id}/action`,
          user,
          body,
          current.revision,
          randomUUID(),
        );
        assert.equal(r.status, expected, await r.clone().text());
        return r.json();
      };
      const intake = await submit("record_deletion", { record_id: 10 });
      assert.equal(intake.data.type, "record_deletion");
      const objection = await submit("record_objection", {
        record_id: 10,
        fields: {
          disputed_content: "synthetic passage",
          objection_type: "事实异议",
          objection_reason: "synthetic reason",
        },
      });
      const alias = await submit("privacy_protection", {
        fields: {
          related_page: "synthetic page",
          personal_information: "synthetic mark",
          protection_measure: "匿名",
          additional_notes: "synthetic",
        },
      });
      assert.equal(alias.data.type, "privacy");
      assert.equal(
        (
          await call(
            "POST",
            "/api/rights/cases",
            2,
            request("record_correction", {
              record_id: 10,
              fields: { objection_type: "wrong field" },
            }),
            null,
            randomUUID(),
          )
        ).status,
        400,
      );
      await submit("record_correction", {
        fields: {
          original_content: "old",
          proposed_correction: "new",
          correction_reason: "reason",
          factual_basis: "basis",
        },
      });
      assert.equal(
        (await call("GET", `/api/rights/cases/${objection.data.case_id}`, 7))
          .status,
        404,
      );
      assert.equal(
        (
          await call(
            "POST",
            `/api/rights/cases/${objection.data.case_id}/track`,
            null,
            { receipt_token: receipt() },
          )
        ).status,
        404,
      );
      assert.equal(
        (await call("GET", "/api/rights/mine?type=privacy_protection", 2))
          .status,
        200,
      );
      const privacy = await (
        await call("GET", "/api/rights/mine?type=privacy_protection", 2)
      ).json();
      assert.equal(privacy.total, 1);
      // Lifecycle pin explicitly absent, then synthetic approved: no fabricated authority.
      assert.ok(
        !(await detail(intake.data.case_id)).allowed_actions.includes("reject"),
      );
      env.RIGHTS_TICKET_LIFECYCLE_APPROVED_SHA256 = env.RIGHTS_POLICY_SHA256;
      await action(
        intake.data.case_id,
        1,
        { action: "reject", public_message: "reason only" },
        403,
      );
      const rejected = await action(intake.data.case_id, 1, {
        action: "reject",
        public_message: "synthetic lawful reason",
        remedy_guidance: "synthetic remedy",
        decision_reference: "synthetic approved resolution",
      });
      assert.equal(rejected.status, "closed");
      assert.equal(rejected.display_status, "not_accepted");
      assert.equal(rejected.disposition, "not_accepted");
      const safeRejected = await (
        await call(
          "GET",
          `/api/rights/admin/cases/${intake.data.case_id}`,
          plugin,
        )
      ).json();
      assert.equal(safeRejected.display_status, "not_accepted");
      assert.equal(safeRejected.disposition, "not_accepted");
      assert.ok(
        !JSON.stringify(safeRejected).includes("synthetic lawful reason") &&
          !JSON.stringify(safeRejected).includes("synthetic remedy") &&
          !("audit" in safeRejected),
      );
      assert.match(rejected.feedback, /synthetic remedy/);
      const denied = await (
        await call("GET", "/api/rights/mine?status=rejected", 2)
      ).json();
      assert.equal(denied.total, 1);
      const closed = await (
        await call("GET", "/api/rights/mine?status=closed", 2)
      ).json();
      assert.equal(closed.total, 0);
      const reopened = await action(intake.data.case_id, 1, {
        action: "reopen",
        public_message: "synthetic lawful reopening",
        decision_reference: "synthetic new approval",
      });
      assert.equal(reopened.status, "processing");
      assert.equal(reopened.disposition, null);
      assert.ok(
        reopened.timeline.some((e) =>
          String(e.message).includes("synthetic remedy"),
        ),
      );
      assert.ok(
        reopened.audit.some(
          (e) =>
            e.action === "reopen" &&
            String(e.detail).includes("synthetic lawful reason"),
        ),
      );
      const withdrawal = await call(
        "POST",
        `/api/rights/cases/${objection.data.case_id}/withdraw`,
        2,
        {},
        null,
        randomUUID(),
      );
      assert.equal(withdrawal.status, 200);
      assert.ok(
        !(await detail(objection.data.case_id)).allowed_actions.includes(
          "reopen",
        ),
      );
      await action(
        objection.data.case_id,
        1,
        {
          action: "reopen",
          public_message: "not allowed",
          decision_reference: "not allowed",
        },
        403,
      );
      // Dedicated report initial case + metadata written atomically. Original
      // report targets plus linked record author must remain permanently excluded.
      const beforeCases = d.database
        .prepare("SELECT count(*) AS n FROM rights_cases")
        .get().n;
      const beforeEvents = d.database
        .prepare("SELECT count(*) AS n FROM rights_events")
        .get().n;
      d.database.exec(
        "CREATE TRIGGER synthetic_abort_ticket_meta BEFORE INSERT ON rights_ticket_meta WHEN NEW.supervision=1 BEGIN SELECT RAISE(ABORT,'synthetic interrupted metadata insert'); END;",
      );
      const failed = await call(
        "POST",
        "/api/rights/reports",
        2,
        request("record_report", {
          description: "synthetic transaction rollback",
          fields: { report_category: "other" },
        }),
        null,
        randomUUID(),
      );
      assert.equal(failed.status, 503);
      assert.equal(
        d.database.prepare("SELECT count(*) AS n FROM rights_cases").get().n,
        beforeCases,
      );
      assert.equal(
        d.database.prepare("SELECT count(*) AS n FROM rights_events").get().n,
        beforeEvents,
      );
      d.database.exec("DROP TRIGGER synthetic_abort_ticket_meta");
      const report = await submit(
        "record_report",
        {
          record_id: 10,
          reported_user_ids: [4, 5],
          anonymous: true,
          description: "SYNTHETIC PRIVATE ALLEGATION",
          fields: {
            report_category: "charter_violation",
            reported_object: "SYNTHETIC PRIVATE OBJECT",
          },
        },
        "/api/rights/reports",
        null,
      );
      const id = report.data.case_id;
      const repeat = await call(
        "POST",
        "/api/rights/reports",
        null,
        report.body,
        null,
        report.idem,
      );
      assert.equal(repeat.status, 200);
      assert.equal((await repeat.json()).case_id, id);
      assert.equal(
        (
          await call(
            "POST",
            "/api/rights/reports",
            null,
            { ...report.body, description: "changed" },
            null,
            report.idem,
          )
        ).status,
        409,
      );
      assert.equal(
        d.database
          .prepare(
            "SELECT COUNT(*) AS n FROM rights_ticket_meta WHERE case_id=?",
          )
          .get(id).n,
        1,
      );
      for (const target of [1, 4, 5, 6])
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${id}`, target)).status,
          404,
        );
      const screen = await detail(id, 3);
      assert.equal(screen.subject_resolution_mode, "multiple");
      assert.deepEqual(
        screen.conflict_user_ids.sort((a, b) => a - b),
        [1, 4, 5],
      );
      assert.equal(screen.record_id, null);
      assert.ok(!JSON.stringify(screen).includes("SYNTHETIC PRIVATE"));
      assert.equal(screen.admin_access, "screen");
      assert.equal(screen.assigned_handler, undefined);
      const subjectLookup = (user, username) =>
        call("POST", "/api/rights/admin/subject-options", user, {
          case_id: id,
          ...(username === undefined ? {} : { username }),
        });
      for (const target of [1, 4, 5, 6])
        assert.equal((await subjectLookup(target, "synthetic-1")).status, 404);
      assert.equal((await subjectLookup(2, "synthetic-1")).status, 403);
      assert.equal((await subjectLookup(plugin, "synthetic-1")).status, 403);
      const exact = await subjectLookup(3, "synthetic-handler-six");
      assert.equal(exact.status, 200, await exact.clone().text());
      const options = await exact.json();
      assert.deepEqual(
        options.required_ids.sort((a, b) => a - b),
        [1, 4, 5],
      );
      assert.deepEqual(options.matches, [
        {
          id: 6,
          username: "synthetic-handler-six",
          role: "SupervisorGeneral",
          active: true,
        },
      ]);
      assert.deepEqual(Object.keys(options.required[0]).sort(), [
        "active",
        "id",
        "role",
        "username",
      ]);
      assert.ok(!JSON.stringify(options).includes("TEST-IDENTITY-ALPHA"));
      assert.ok(!JSON.stringify(options).includes("SYNTHETIC PRIVATE"));
      assert.equal(
        (await (await subjectLookup(3, "synthetic-handler")).json()).matches
          .length,
        0,
        "no prefix enumeration",
      );
      assert.equal(
        (await (await subjectLookup(3, "synthetic-3")).json()).matches.length,
        0,
        "no self selection",
      );
      assert.equal(
        (
          await call("POST", "/api/rights/admin/subject-options", 3, {
            case_id: id,
            username: "synthetic-1",
            ids: [1],
          })
        ).status,
        400,
      );
      d.database.exec("UPDATE users SET is_active=0 WHERE id=5");
      const history = await (await subjectLookup(3)).json();
      assert.equal(
        history.required.find((u) => u.id === 5).active,
        false,
        "historic recusal identities remain available",
      );
      d.database.exec("UPDATE users SET is_active=1 WHERE id=5");
      await action(
        id,
        3,
        {
          action: "resolve_subject",
          subject_user_ids: [4, 5],
          decision_reference: "attempt remove original conflict",
        },
        403,
      );
      const resolution = await action(id, 3, {
        action: "resolve_subject",
        subject_user_ids: [1, 4, 5],
        decision_reference: "synthetic independent recusal review",
      });
      assert.ok(resolution.description.includes("PRIVATE ALLEGATION"));
      assert.equal(resolution.admin_access, "full");
      assert.equal(
        (await subjectLookup(3, "synthetic-1")).status,
        404,
        "resolved cases no longer expose selector",
      );
      for (const target of [1, 4, 5]) {
        assert.equal(
          (await call("GET", `/api/rights/admin/cases/${id}`, target)).status,
          404,
        );
        const l = await (
          await call("GET", "/api/rights/admin/cases?category=report", target)
        ).json();
        assert.ok(!l.items.some((r) => r.case_id === id));
        const n = await (
          await call("GET", "/api/rights/admin/notifications", target)
        ).json();
        assert.ok(!n.items.some((r) => r.case_id === id));
      }
      assert.equal(
        (await detail(id, 6)).description,
        "SYNTHETIC PRIVATE ALLEGATION",
      );
      const accessible = await (
        await call("GET", "/api/rights/admin/cases?category=report", 6)
      ).json();
      assert.equal(accessible.statistics.active, 1);
      assert.equal(
        (
          await call("POST", `/api/rights/cases/${id}/track`, null, {
            receipt_token: report.body.receipt_token,
          })
        ).status,
        200,
      );
      const legacyInvalid = await call(
        "POST",
        "/api/rights/cases",
        2,
        request("record_report", {
          record_id: 10,
          reported_user_ids: [4, 5],
          description: "synthetic incompatible legacy input",
        }),
        null,
        randomUUID(),
      );
      assert.equal(legacyInvalid.status, 400);
      const legacy = await submit(
        "record_report",
        { record_id: 10, description: "legacy report private" },
        "/api/rights/cases",
        2,
      );
      assert.equal(
        (await call("GET", `/api/rights/admin/cases/${legacy.data.case_id}`, 6))
          .status,
        404,
      );
      assert.equal(
        (await detail(legacy.data.case_id, 3)).subject_resolution_mode,
        "multiple",
      );
      assert.equal(
        (
          await call(
            "POST",
            "/api/rights/reports",
            2,
            request("staff_report", {
              anonymous: true,
              description: "synthetic",
              fields: { report_category: "other" },
            }),
            null,
            randomUUID(),
          )
        ).status,
        409,
      );
      const service = await (
        await call("GET", "/api/rights/admin/cases?category=non_report", 6)
      ).json();
      assert.ok(
        service.items.every(
          (r) => !["record_report", "staff_report"].includes(r.type),
        ),
      );
    } finally {
      d.close();
    }
  });
}
test("ticket metadata migration idempotently upgrades old schema and matches fresh schema", () => {
  const old = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    const upgrade = fs.readFileSync(
      new URL(
        "../worker/migration-rights-ticket-workflow.sql",
        import.meta.url,
      ),
      "utf8",
    );
    old.database.exec(
      schema.split("-- Additive independent ticket workflow")[0],
    );
    fresh.database.exec(schema);
    old.database.exec(
      "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-owner','synthetic')",
    );
    old.database.exec(
      "INSERT INTO rights_cases(case_id,type,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,retention_days) VALUES('QR-00000000000000000000000000000001','record_access','old-receipt','old-key','old-digest','preserved-envelope','old','old-sha',30)",
    );
    const before = old.database.prepare("SELECT * FROM rights_cases").all();
    old.database.exec(upgrade);
    old.database.exec(upgrade);
    assert.deepEqual(
      old.database.prepare("SELECT * FROM rights_cases").all(),
      before,
    );
    assert.deepEqual(
      old.database.prepare("PRAGMA table_info(rights_ticket_meta)").all(),
      fresh.database.prepare("PRAGMA table_info(rights_ticket_meta)").all(),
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

test("rights scheduled and manual retention require pinned policy, terminal age and atomic revision; preserve other data", async () => {
  const d = setup();
  try {
    const worker = await roots[0][1]();
    const pages = await roots[1][1]();
    const conf = {
      notice_version: "synthetic-retention-v1",
      privacy_notice: "synthetic reviewed retention",
      retention_days: 30,
      allowed_handler_ids: [1, 3],
      conflict_screener_ids: [3],
      approved_policy_reference: "synthetic-retention-decision",
      anonymous_submission_enabled: false,
      guardian_consent_enabled: false,
      guardian_verifier_ids: [],
    };
    const pin = createHash("sha256").update(JSON.stringify(conf)).digest("hex");
    const env = {
      DB: d,
      JWT_SECRET: SECRET,
      RIGHTS_DATA_KEY: key,
      RIGHTS_POLICY_SHA256: pin,
      RIGHTS_PRIVACY_APPROVED: "true",
      RIGHTS_RECUSAL_POLICY_APPROVED: "true",
      RIGHTS_ACCEPTANCE_ENABLED: "false",
    };
    // Intake deliberately remains closed; retention is independent of public opening.
    d.database
      .prepare(
        "UPDATE rights_config SET notice_version=?,privacy_notice=?,retention_days=?,allowed_handler_ids=?,conflict_screener_ids=?,approved_policy_reference=?,revision=2 WHERE id=1",
      )
      .run(
        conf.notice_version,
        conf.privacy_notice,
        conf.retention_days,
        JSON.stringify(conf.allowed_handler_ids),
        JSON.stringify(conf.conflict_screener_ids),
        conf.approved_policy_reference,
      );
    const time = Math.floor(Date.now() / 1000);
    const caseId = (n) => "QR-" + String(n).padStart(32, "0");
    const insert = d.database.prepare(
      "INSERT INTO rights_cases(case_id,type,status,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,retention_days,updated_at,expires_at) VALUES(?,'record_access',?,?,?,?,?,?,?,?,datetime(?,'unixepoch'),?)",
    );
    function addCase(
      n,
      status,
      expiry,
      age = 31,
      policy = pin,
      notice = conf.notice_version,
      days = 30,
    ) {
      const id = caseId(n);
      insert.run(
        id,
        status,
        `receipt-${n}`,
        `submission-${n}`,
        `request-${n}`,
        "synthetic envelope",
        notice,
        policy,
        days,
        time - age * 86400,
        expiry,
      );
      const event = d.database
        .prepare(
          "INSERT INTO rights_events(case_id,action,status,public_payload,private_payload) VALUES(?,'synthetic',?,'synthetic-event','synthetic-audit')",
        )
        .run(id, status);
      d.database
        .prepare(
          "INSERT INTO rights_attachments(id,case_id,mime,size,name_payload,content_payload) VALUES(?,?,'text/plain',1,'synthetic name','synthetic attachment')",
        )
        .run(`attachment-${n}`, id);
      d.database
        .prepare(
          "INSERT INTO rights_actions(case_id,request_key,request_hash,revision) VALUES(?,'request-key','hash',1)",
        )
        .run(id);
      d.database
        .prepare(
          "INSERT INTO rights_notification_reads(event_id,user_id) VALUES(?,1)",
        )
        .run(event.lastInsertRowid);
      d.database
        .prepare("INSERT INTO rights_ticket_meta(case_id) VALUES(?)")
        .run(id);
    }
    addCase(1, "closed", time - 1);
    addCase(2, "withdrawn", time - 1);
    addCase(3, "closed", time + 86400);
    addCase(4, "processing", time - 1); // malformed stale deadline never deletes an unfinished case
    addCase(5, "pending", null);
    addCase(6, "closed", time - 1, 1); // early expiry cannot bypass actual retention
    addCase(7, "closed", time - 1, 31, "historical-unverified-pin");
    addCase(8, "withdrawn", time - 1, 31, pin, "historical-notice");
    addCase(9, "closed", time - 1, 31, pin, conf.notice_version, 29);
    addCase(10, "feedback", time - 1);
    const guardian = d.database.prepare(
      "INSERT INTO rights_guardian_consents(consent_id,token_hash,receipt_commitment,type,notice_version,policy_sha256,issue_key,issue_request_hash,issuer_id,verification_payload,created_at,expires_at,consumed_at,case_id) VALUES(?,?,?,'record_access',?,?,?,?,1,'synthetic',?,?,?,?)",
    );
    const addGuardian = (n, expiry, caseNumber = null, policy = pin) => {
      guardian.run(
        `guardian-${n}`,
        `token-${n}`,
        `commitment-${n}`,
        conf.notice_version,
        policy,
        `issue-${n}`,
        `hash-${n}`,
        time - 31 * 86400,
        expiry,
        caseNumber === null ? null : time - 31 * 86400,
        caseNumber === null ? null : caseId(caseNumber),
      );
    };
    addGuardian(1, time - 1); // expired unbound
    addGuardian(2, time + 60);
    addGuardian(3, time - 1, 1); // deleted after its approved case expires
    addGuardian(4, time - 1, 4); // still attached to unfinished case
    addGuardian(5, time - 1, null, "historical-unverified-pin");
    const rate = d.database.prepare(
      "INSERT INTO rights_rate_limits(bucket,count,expires_at) VALUES(?,1,?)",
    );
    rate.run("expired-synthetic", time - 1);
    rate.run("live-synthetic", time + 60);
    const cases = () =>
      d.database
        .prepare("SELECT case_id FROM rights_cases ORDER BY case_id")
        .all()
        .map((r) => r.case_id);
    const ids = (table, column) =>
      d.database
        .prepare(`SELECT ${column} AS id FROM ${table} ORDER BY ${column}`)
        .all()
        .map((r) => r.id);
    const inventory = () => ({
      cases: cases(),
      events: ids("rights_events", "case_id"),
      attachments: ids("rights_attachments", "case_id"),
      actions: ids("rights_actions", "case_id"),
      reads: ids("rights_notification_reads", "event_id"),
      metadata: ids("rights_ticket_meta", "case_id"),
      guardian: ids("rights_guardian_consents", "consent_id"),
      rate: ids("rights_rate_limits", "bucket"),
    });
    const original = inventory();
    const records = d.database
      .prepare("SELECT * FROM records ORDER BY id")
      .all();
    const users = d.database.prepare("SELECT * FROM users ORDER BY id").all();
    async function tick() {
      const tasks = [];
      await worker.scheduled({}, env, {
        waitUntil: (task) => tasks.push(task),
      });
      return Promise.all(tasks);
    }
    assert.deepEqual(
      await tick(),
      [],
      "no scheduling opt-in; no cleanup started",
    );
    assert.deepEqual(inventory(), original);
    env.RIGHTS_RETENTION_APPROVED = "true";
    env.RIGHTS_POLICY_SHA256 = "0".repeat(64);
    assert.deepEqual(
      await tick(),
      [false],
      "nonmatching approved hash fails closed",
    );
    assert.deepEqual(inventory(), original);
    env.RIGHTS_POLICY_SHA256 = pin;
    delete env.RIGHTS_PRIVACY_APPROVED;
    assert.deepEqual(await tick(), [false], "privacy approval required");
    assert.deepEqual(inventory(), original);
    env.RIGHTS_PRIVACY_APPROVED = "true";
    // Change the revision after policy verification but before D1 executes all
    // deletes. Every statement must fail closed against that stale revision.
    const batch = d.batch.bind(d);
    let changed = false;
    d.batch = async (statements) => {
      if (!changed) {
        changed = true;
        d.database.exec(
          "UPDATE rights_config SET revision=revision+1 WHERE id=1",
        );
      }
      return batch(statements);
    };
    assert.deepEqual(
      await tick(),
      [false],
      "stale revision reports no authorized cleanup",
    );
    d.batch = batch;
    assert.equal(changed, true);
    assert.deepEqual(inventory(), original);
    assert.deepEqual(await tick(), [true]);
    const survivors = [3, 4, 5, 6, 7, 8, 9, 10].map(caseId);
    assert.deepEqual(cases(), survivors);
    const after = inventory();
    for (const field of ["events", "attachments", "actions", "metadata"])
      assert.deepEqual(
        after[field],
        survivors,
        `${field} cascade only matches eligible cases`,
      );
    assert.equal(after.reads.length, survivors.length);
    assert.deepEqual(after.guardian, [
      "guardian-2",
      "guardian-4",
      "guardian-5",
    ]);
    assert.deepEqual(after.rate, ["live-synthetic"]);
    assert.deepEqual(await tick(), [true]);
    assert.deepEqual(inventory(), after, "repeat scheduling is idempotent");
    // Actual Pages endpoint shares the same DB; manual authority remains
    // restricted even when optional schedule is disabled or policy disappears.
    delete env.RIGHTS_RETENTION_APPROVED;
    addCase(11, "closed", time - 1);
    const adminToken = await signJWT({ userId: 1 }, SECRET);
    const deniedToken = await signJWT({ userId: 3 }, SECRET);
    const manual = (token) =>
      pages.onRequest({
        request: new Request(
          "https://synthetic.example/api/rights/admin/maintenance",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: "{}",
          },
        ),
        env,
        params: { path: ["rights", "admin", "maintenance"] },
        waitUntil() {},
      });
    assert.equal((await manual(deniedToken)).status, 403);
    delete env.RIGHTS_PRIVACY_APPROVED;
    assert.equal((await manual(adminToken)).status, 403);
    assert.ok(cases().includes(caseId(11)));
    env.RIGHTS_PRIVACY_APPROVED = "true";
    const cleaned = await manual(adminToken);
    assert.equal(cleaned.status, 200);
    assert.deepEqual(await cleaned.json(), { done: true });
    assert.deepEqual(
      inventory(),
      after,
      "manual and scheduled paths clear the same related data",
    );
    assert.deepEqual(
      d.database.prepare("SELECT * FROM records ORDER BY id").all(),
      records,
    );
    assert.deepEqual(
      d.database.prepare("SELECT * FROM users ORDER BY id").all(),
      users,
    );
    assert.deepEqual(d.database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    d.close();
  }
});

for (const [name, load] of roots)
  test(
    name +
      " dedicated rights forms: typed metadata, private search and linked-case ownership",
    async () => {
      const d = setup();
      try {
        const app = await load();
        const conf = {
          notice_version: "synthetic-form-v1",
          privacy_notice: "synthetic reviewed form notice",
          retention_days: 30,
          allowed_handler_ids: [1, 3, 4],
          conflict_screener_ids: [3],
          approved_policy_reference: "synthetic-form-decision",
          anonymous_submission_enabled: false,
          guardian_consent_enabled: false,
          guardian_verifier_ids: [],
        };
        const env = {
          DB: d,
          JWT_SECRET: SECRET,
          RIGHTS_DATA_KEY: key,
          RIGHTS_POLICY_SHA256: createHash("sha256")
            .update(JSON.stringify(conf))
            .digest("hex"),
          RIGHTS_ACCEPTANCE_ENABLED: "true",
          RIGHTS_PRIVACY_APPROVED: "true",
          RIGHTS_RECUSAL_POLICY_APPROVED: "true",
          RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
        };
        d.database
          .prepare(
            "UPDATE rights_config SET requested_open=1,notice_version=?,privacy_notice=?,retention_days=?,allowed_handler_ids=?,conflict_screener_ids=?,approved_policy_reference=?,revision=2 WHERE id=1",
          )
          .run(
            conf.notice_version,
            conf.privacy_notice,
            conf.retention_days,
            JSON.stringify(conf.allowed_handler_ids),
            JSON.stringify(conf.conflict_screener_ids),
            conf.approved_policy_reference,
          );
        d.database.exec(
          `INSERT INTO characters(id,name) VALUES(1,'SYNTHETIC-OWN'),(2,'SYNTHETIC-OTHER'); INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','SYNTHETIC-OWN',datetime('now')); UPDATE users SET roster_exam_no='0424251501' WHERE id=2; INSERT INTO roster_character_bindings(exam_no,character_id,verified_by) VALUES('0424251501',1,1); UPDATE records SET related_character_ids='[1,2]' WHERE id=10; UPDATE records SET access_level=6,title='SYNTHETIC-HIDDEN' WHERE id=11; UPDATE record_versions SET status='published', access_level=6 WHERE record_id=11; UPDATE record_versions SET status='draft' WHERE record_id=12;`,
        );
        const token = {
          2: await signJWT({ userId: 2 }, SECRET),
          3: await signJWT({ userId: 3 }, SECRET),
        };
        async function call(
          method,
          path,
          user = null,
          body,
          idem = randomUUID(),
        ) {
          const headers = {
            "CF-Connecting-IP": "192.0.2.88",
            "X-Record-Management": "true",
          };
          if (user) headers.Authorization = "Bearer " + token[user];
          if (body) {
            headers["Content-Type"] = "application/json";
            headers["Idempotency-Key"] = idem;
          }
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
        const req = (type, form_kind, fields, extra = {}) => ({
          type,
          form_kind,
          fields,
          consent: true,
          age_confirmed_14_plus: true,
          notice_version: conf.notice_version,
          receipt_token: receipt(),
          ...extra,
        });
        const select = async (kind, user, query = "") =>
          (
            await call("POST", "/api/rights/options/" + kind, user, { query })
          ).json();
        assert.deepEqual(
          (await select("records", null)).items.map((x) => x.id),
          [10],
        );
        assert.deepEqual(
          (await select("records", 3)).items.map((x) => x.id),
          [10],
          "management flag cannot widen options",
        );
        assert.deepEqual((await select("people", 2)).items, [
          { id: 1, name: "SYNTHETIC-OWN" },
        ]);
        assert.equal((await select("people", 2, "SYNTHETIC-OTHER")).total, 0);
        const b = req(
          "privacy",
          "anonymize",
          { protection_measure: "匿名化", suggested_alias: "SYNTHETIC" },
          { person_id: 1 },
        );
        const idem = randomUUID();
        const first = await call("POST", "/api/rights/cases", 2, b, idem);
        assert.equal(first.status, 201, await first.clone().text());
        const created = await first.json();
        assert.equal(created.form_kind, "anonymize");
        const retry = await call("POST", "/api/rights/cases", 2, b, idem);
        assert.equal(retry.status, 200);
        assert.equal((await retry.json()).case_id, created.case_id);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              2,
              { ...b, form_kind: "restrict" },
              idem,
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              2,
              req(
                "privacy",
                "anonymize",
                { protection_measure: "匿名化" },
                { person_id: 2 },
              ),
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              2,
              req("privacy", "restrict", {
                protection_measure: "限制公开范围",
              }),
            )
          ).status,
          400,
        );
        const review = req("appeal", "review", {
          original_case_id: created.case_id,
          decision_objection: "synthetic",
        });
        assert.equal(
          (await call("POST", "/api/rights/cases", 3, review)).status,
          404,
        );
        const reviewResponse = await call(
          "POST",
          "/api/rights/cases",
          2,
          review,
        );
        assert.equal(
          reviewResponse.status,
          201,
          await reviewResponse.clone().text(),
        );
        const rr = await reviewResponse.json();
        const detail = await (
          await call("GET", "/api/rights/cases/" + rr.case_id, 2)
        ).json();
        assert.equal(detail.form_kind, "review");
        assert.equal(detail.related_case_id, created.case_id);
        assert.equal((await select("cases", 3)).total, 0);
        assert.equal((await select("cases", 2)).total, 2);
        const list = await (
          await call("GET", "/api/rights/mine?form_kind=anonymize", 2)
        ).json();
        assert.equal(list.total, 1);
        assert.equal(list.items[0].form_kind, "anonymize");
        const manual = await call(
          "POST",
          "/api/rights/cases",
          2,
          req("other_rights", "withdraw-consent", {
            subject: "撤回同意",
            withdrawal_scope: "synthetic manual request",
          }),
        );
        assert.equal(manual.status, 201);
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              null,
              req(
                "record_deletion",
                "delete",
                { deletion_scope: "整篇史事" },
                { record_id: 99999 },
              ),
            )
          ).status,
          201,
          "unreadable or unknown record reference is a request, never an existence leak or reason requirement",
        );
        for (const [type, kind, fields] of [
          ["record_access", "access", { scope: "synthetic" }],
          [
            "record_objection",
            "objection",
            { objection_type: "真实性", factual_basis: "synthetic" },
          ],
          [
            "record_correction",
            "correction",
            {
              original_content: "synthetic",
              proposed_correction: "synthetic corrected",
            },
          ],
          [
            "privacy",
            "restrict",
            {
              protection_measure: "限制公开范围",
              desired_scope: "停止对外公开",
              urgent_risk: "是",
            },
          ],
        ]) {
          const response = await call(
            "POST",
            "/api/rights/cases",
            2,
            req(type, kind, fields, { record_id: 10 }),
          );
          assert.equal(response.status, 201, await response.clone().text());
          assert.equal((await response.json()).form_kind, kind);
        }
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              2,
              req(
                "record_objection",
                "objection",
                { objection_type: "arbitrary" },
                { record_id: 10 },
              ),
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await call(
              "POST",
              "/api/rights/cases",
              2,
              req(
                "privacy",
                "restrict",
                {
                  protection_measure: "限制公开范围",
                  urgent_risk: "arbitrary",
                },
                { record_id: 10 },
              ),
            )
          ).status,
          400,
        );
        assert.equal(
          d.database
            .prepare("SELECT count(*) AS n FROM rights_case_forms")
            .get().n,
          8,
        );
        assert.equal(
          d.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
      } finally {
        d.close();
      }
    },
  );
test("dedicated form metadata migration is additive and repeatable", () => {
  const d = new IsolatedD1(),
    fresh = new IsolatedD1();
  try {
    const marker = "-- Independent dedicated-form metadata";
    const change = fs.readFileSync(
      new URL(
        "../worker/migration-rights-dedicated-forms.sql",
        import.meta.url,
      ),
      "utf8",
    );
    d.database.exec(schema.split(marker)[0]);
    fresh.database.exec(schema);
    d.database.exec(
      "INSERT INTO rights_cases(case_id,type,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,retention_days) VALUES('QR-00000000000000000000000000000001','record_access','old-receipt','old-key','old-digest','old','old','old',30)",
    );
    const before = d.database.prepare("SELECT * FROM rights_cases").all();
    d.database.exec(change);
    d.database.exec(change);
    assert.deepEqual(
      d.database.prepare("SELECT * FROM rights_cases").all(),
      before,
    );
    assert.deepEqual(
      d.database.prepare("PRAGMA table_info(rights_case_forms)").all(),
      fresh.database.prepare("PRAGMA table_info(rights_case_forms)").all(),
    );
    assert.equal(
      d.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    d.close();
    fresh.close();
  }
});

for (const [name, load] of roots)
  test(
    name +
      " existing rights administration list preserves verified website handler and recusal boundaries",
    async () => {
      const d = setup();
      try {
        // Existing independently approved synthetic policy fixture, no API mutation.
        const policy = {
          notice_version: "fixture-policy",
          privacy_notice: "fixture notice",
          retention_days: 30,
          allowed_handler_ids: [1, 3],
          conflict_screener_ids: [3],
          approved_policy_reference: "fixture decision",
          anonymous_submission_enabled: false,
          guardian_consent_enabled: false,
          guardian_verifier_ids: [],
        };
        const policyHash = createHash("sha256")
          .update(JSON.stringify(policy))
          .digest("hex");
        d.database
          .prepare(
            "UPDATE rights_config SET notice_version=?,privacy_notice=?,retention_days=?,allowed_handler_ids=?,conflict_screener_ids=?,approved_policy_reference=? WHERE id=1",
          )
          .run(
            policy.notice_version,
            policy.privacy_notice,
            policy.retention_days,
            JSON.stringify(policy.allowed_handler_ids),
            JSON.stringify(policy.conflict_screener_ids),
            policy.approved_policy_reference,
          );
        const stamp = Math.floor(Date.now() / 1000);
        const insert = d.database.prepare(
          "INSERT INTO rights_cases(case_id,type,status,applicant_user_id,reported_user_hint,subject_user_id,subject_verified,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,retention_days,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        );
        const fixtures = [
          {
            type: "record_objection",
            applicant: 2,
            hint: null,
            subject: null,
            verified: 0,
            expires: null,
          },
          {
            type: "record_objection",
            applicant: 1,
            hint: null,
            subject: null,
            verified: 0,
            expires: null,
          },
          {
            type: "staff_report",
            applicant: 2,
            hint: 1,
            subject: 1,
            verified: 1,
            expires: null,
          },
          {
            type: "staff_report",
            applicant: 2,
            hint: null,
            subject: null,
            verified: 0,
            expires: null,
          },
          {
            type: "record_objection",
            applicant: 2,
            hint: null,
            subject: null,
            verified: 0,
            expires: stamp - 1,
          },
        ];
        for (const fixture of fixtures) {
          fixture.id = "QR-" + randomUUID().replaceAll("-", "");
          insert.run(
            fixture.id,
            fixture.type,
            "pending",
            fixture.applicant,
            fixture.hint,
            fixture.subject,
            fixture.verified,
            "fixture-receipt-" + fixture.id,
            "fixture-key-" + fixture.id,
            "fixture-hash-" + fixture.id,
            "private fixture payload",
            policy.notice_version,
            policyHash,
            30,
            fixture.expires,
          );
        }
        const app = await load();
        const env = {
          DB: d,
          JWT_SECRET: SECRET,
          RIGHTS_DATA_KEY: key,
          RIGHTS_PRIVACY_APPROVED: "true",
          RIGHTS_RECUSAL_POLICY_APPROVED: "true",
          RIGHTS_POLICY_SHA256: policyHash,
          AUTH_UNIFIED_ENABLED: "true",
        };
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
          ordinary = await issue(2),
          screener = await issue(3),
          unlisted = await issue(4);
        const legacy = (id) => signJWT({ userId: id }, SECRET);
        const read = (headers = {}, runtime = env) => {
          const request = new Request(
            "https://synthetic.invalid/api/rights/admin/cases",
            { headers },
          );
          return name === "Worker"
            ? app.fetch(request, runtime, {})
            : app.onRequest({
                request,
                env: runtime,
                params: { path: ["rights", "admin", "cases"] },
              });
        };
        const cookie = (session) => ({
          Cookie: session.cookie.split(";")[0],
          "X-Expected-Session": session.session.id,
        });
        const chairToken = await legacy(1),
          ordinaryToken = await legacy(2),
          screenerToken = await legacy(3);
        const old = await read({ Authorization: "Bearer " + chairToken });
        assert.equal(old.status, 200);
        const existing = await old.json();
        assert.deepEqual(
          existing.items.map((item) => item.case_id),
          [fixtures[0].id],
        );
        assert.ok(
          !JSON.stringify(existing).includes("private fixture payload"),
        );
        const current = await read(cookie(chair));
        assert.equal(current.status, 200);
        assert.deepEqual(await current.json(), existing);
        const oldScreener = await read({
          Authorization: "Bearer " + screenerToken,
        });
        assert.equal(oldScreener.status, 200);
        const screenerExisting = await oldScreener.json();
        assert.ok(
          screenerExisting.items.some(
            (item) => item.case_id === fixtures[3].id,
          ),
        );
        const currentScreener = await read(cookie(screener));
        assert.equal(currentScreener.status, 200);
        assert.deepEqual(await currentScreener.json(), screenerExisting);
        assert.equal((await read()).status, 401);
        assert.equal((await read(cookie(ordinary))).status, 403);
        assert.equal(
          (await read({ Authorization: "Bearer " + ordinaryToken })).status,
          403,
        );
        assert.equal((await read(cookie(unlisted))).status, 403);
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
        d.database.prepare("UPDATE users SET is_active=0 WHERE id=1").run();
        assert.equal((await read(cookie(inactive))).status, 401);
        assert.equal(
          (await read({ Authorization: "Bearer " + chairToken })).status,
          401,
        );
      } finally {
        d.close();
      }
    },
  );

for (const [name, load] of roots) {
  test(`${name} independent anonymous policy preserves existing cases and guardian policy`, async () => {
    const db = setup();
    try {
      const app = await load();
      const env = {
        DB: db,
        JWT_SECRET: SECRET,
        RIGHTS_DATA_KEY: key,
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
      };
      const tokens = {};
      for (let i = 1; i <= 5; i++)
        tokens[i] = await signJWT({ userId: i }, SECRET);
      async function call(
        method,
        path,
        user = null,
        body = undefined,
        revision = null,
        idem = null,
      ) {
        const headers = { "CF-Connecting-IP": "192.0.2.4" };
        if (user) headers.Authorization = "Bearer " + tokens[user];
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (revision !== null) headers["If-Match"] = `"${revision}"`;
        if (idem !== null) headers["Idempotency-Key"] = idem;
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
      const conf = {
        requested_open: true,
        notice_version: "synthetic-continuity-v1",
        privacy_notice: "synthetic approved privacy and recusal",
        retention_days: 30,
        allowed_handler_ids: [1, 3, 4, 5],
        conflict_screener_ids: [3],
        approved_policy_reference: "synthetic base decision",
        anonymous_submission_enabled: false,
        confirmed_contact: null,
      };
      const { requested_open, confirmed_contact, ...policy } = conf;
      const hash = (v) =>
        createHash("sha256").update(JSON.stringify(v)).digest("hex");
      const base = {
        ...policy,
        guardian_consent_enabled: false,
        guardian_verifier_ids: [],
      };
      env.RIGHTS_POLICY_SHA256 = hash(base);
      env.RIGHTS_TICKET_LIFECYCLE_APPROVED_SHA256 = env.RIGHTS_POLICY_SHA256;
      assert.equal(
        (await call("PUT", "/api/rights/admin/config", 1, conf, 1)).status,
        200,
      );
      const request = (type, extra = {}) => ({
        type,
        description: "synthetic matter",
        consent: true,
        age_confirmed_14_plus: true,
        notice_version: conf.notice_version,
        receipt_token: receipt(),
        ...extra,
      });
      const oldBody = request("other_rights");
      const old = await call(
        "POST",
        "/api/rights/cases",
        2,
        oldBody,
        null,
        randomUUID(),
      );
      assert.equal(old.status, 201);
      const oldId = (await old.json()).case_id;
      const prior = db.database
        .prepare("SELECT * FROM rights_cases WHERE case_id=?")
        .get(oldId);
      const priorReport = await call(
        "POST",
        "/api/rights/reports",
        2,
        request("staff_report", {
          anonymous: false,
          reported_user_id: 4,
          fields: {
            report_category: "other",
            reported_object: "synthetic prior named report",
          },
        }),
        null,
        randomUUID(),
      );
      assert.equal(priorReport.status, 201, await priorReport.clone().text());
      const priorReportId = (await priorReport.json()).case_id;
      const priorReportRow = db.database
        .prepare("SELECT * FROM rights_cases WHERE case_id=?")
        .get(priorReportId);
      const report = request("staff_report", {
        anonymous: true,
        reported_user_id: 4,
        fields: {
          report_category: "other",
          reported_object: "synthetic staff",
          alleged_behavior: "synthetic matter",
        },
      });
      const submit = (body) =>
        call("POST", "/api/rights/reports", null, body, null, randomUUID());
      assert.equal((await submit(report)).status, 409);
      env.RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE =
        "synthetic independent anonymous approval";
      env.RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED = "true";
      env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256 = "a".repeat(64);
      assert.equal(
        (await (await call("GET", "/api/rights")).json())
          .anonymous_submission_enabled,
        false,
      );
      const amendmentHash = hash({
        kind: "rights-anonymous-report-policy-v1",
        base_policy_sha256: env.RIGHTS_POLICY_SHA256,
        anonymous_candidate_sha256: hash({
          ...base,
          anonymous_submission_enabled: true,
        }),
        approved_policy_reference: env.RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE,
      });
      env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256 = amendmentHash;
      const current = await (await call("GET", "/api/rights")).json();
      assert.equal(current.open, true);
      assert.equal(current.anonymous_submission_enabled, true);
      assert.equal(current.notice_version, conf.notice_version);
      assert.deepEqual(
        db.database
          .prepare("SELECT * FROM rights_cases WHERE case_id=?")
          .get(oldId),
        prior,
      );
      assert.deepEqual(
        db.database
          .prepare("SELECT * FROM rights_cases WHERE case_id=?")
          .get(priorReportId),
        priorReportRow,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT count(*) AS n FROM rights_case_anonymous_policies WHERE case_id=?",
          )
          .get(priorReportId).n,
        0,
      );
      const blockedMinor = await submit({
        ...report,
        receipt_token: receipt(),
        age_confirmed_14_plus: false,
      });
      assert.notEqual(blockedMinor.status, 201);
      const created = await submit(report);
      assert.equal(created.status, 201, await created.clone().text());
      const id = (await created.json()).case_id;
      const actual = db.database
        .prepare(
          "SELECT policy_sha256,applicant_user_id FROM rights_cases WHERE case_id=?",
        )
        .get(id);
      assert.deepEqual(
        { ...actual },
        {
          policy_sha256: env.RIGHTS_POLICY_SHA256,
          applicant_user_id: null,
        },
      );
      const bound = db.database
        .prepare(
          "SELECT base_policy_sha256,approval_sha256,notice_version FROM rights_case_anonymous_policies WHERE case_id=?",
        )
        .get(id);
      assert.deepEqual(
        { ...bound },
        {
          base_policy_sha256: env.RIGHTS_POLICY_SHA256,
          approval_sha256: amendmentHash,
          notice_version: conf.notice_version,
        },
      );
      const det = (id, user) =>
        call("GET", `/api/rights/admin/cases/${id}`, user);
      assert.equal((await det(id, 4)).status, 404);
      assert.equal((await det(oldId, 1)).status, 200);
      const action = async (id, user, body) => {
        const r = await det(id, user);
        assert.equal(r.status, 200);
        const row = await r.json();
        return call(
          "PUT",
          `/api/rights/admin/cases/${id}/action`,
          user,
          body,
          row.revision,
          randomUUID(),
        );
      };
      const pendingReport = { ...report, receipt_token: receipt() };
      const pending = await submit(pendingReport);
      assert.equal(pending.status, 201);
      const pendingId = (await pending.json()).case_id;
      env.RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED = "false";
      assert.equal(
        (await (await call("GET", "/api/rights")).json())
          .anonymous_submission_enabled,
        false,
      );
      assert.equal(
        (await submit({ ...report, receipt_token: receipt() })).status,
        409,
      );
      const resolved = await action(id, 3, {
        action: "resolve_subject",
        subject_user_ids: [4],
        decision_reference: "synthetic independent recusal",
      });
      assert.equal(resolved.status, 200, await resolved.clone().text());
      const accepted = await action(id, 5, {
        action: "accept",
        public_message: "synthetic acknowledgement",
      });
      assert.equal(accepted.status, 200, await accepted.clone().text());
      assert.equal(
        (
          await action(oldId, 1, {
            action: "accept",
            public_message: "synthetic old case continued",
          })
        ).status,
        200,
      );
      const priorResolved = await action(priorReportId, 3, {
        action: "resolve_subject",
        subject_user_ids: [4],
        decision_reference: "synthetic prior case recusal",
      });
      assert.equal(
        priorResolved.status,
        200,
        await priorResolved.clone().text(),
      );
      assert.equal(
        (
          await action(priorReportId, 5, {
            action: "accept",
            public_message: "synthetic prior report accepted",
          })
        ).status,
        200,
      );
      const track = () =>
        call("POST", `/api/rights/cases/${id}/track`, null, {
          receipt_token: report.receipt_token,
        });
      const tracked = await track();
      assert.equal(tracked.status, 200);
      assert.equal((await tracked.json()).status, "accepted");
      for (const operation of [
        { action: "process" },
        {
          action: "decision",
          decision_action: "none",
          decision_reference: "synthetic review outcome",
        },
        { action: "feedback", public_message: "synthetic outcome" },
        { action: "close" },
      ]) {
        const response = await action(id, 5, operation);
        assert.equal(response.status, 200, await response.clone().text());
      }
      const finalTrack = await track();
      assert.equal(finalTrack.status, 200);
      const final = await finalTrack.json();
      assert.equal(final.status, "closed");
      assert.ok(
        final.timeline.some((event) => event.message === "synthetic outcome"),
      );
      delete env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256;
      assert.equal((await det(id, 5)).status, 404);
      assert.equal((await det(pendingId, 5)).status, 404);
      const list = await (
        await call("GET", "/api/rights/admin/cases?category=report", 5)
      ).json();
      assert.ok(!list.items.some((x) => [id, pendingId].includes(x.case_id)));
      const notifications = await (
        await call("GET", "/api/rights/admin/notifications", 5)
      ).json();
      assert.ok(
        !notifications.items.some((x) => [id, pendingId].includes(x.case_id)),
      );
      assert.equal((await det(oldId, 1)).status, 200);
      assert.equal(
        (await action(priorReportId, 5, { action: "process" })).status,
        200,
      );
      const revokedTrack = await call(
        "POST",
        `/api/rights/cases/${pendingId}/track`,
        null,
        { receipt_token: pendingReport.receipt_token },
      );
      assert.equal(revokedTrack.status, 200);
      const result = await revokedTrack.json();
      assert.equal(result.supplements_allowed, false);
      assert.equal(result.withdraw_allowed, true);
      assert.equal(
        (
          await call(
            "POST",
            `/api/rights/cases/${pendingId}/withdraw`,
            null,
            { receipt_token: pendingReport.receipt_token },
            null,
            randomUUID(),
          )
        ).status,
        200,
      );
    } finally {
      db.close();
    }
  });
}

test("anonymous policy migration is additive, repeatable and bound to case lifetime", () => {
  const db = new IsolatedD1();
  try {
    const migration = fs.readFileSync(
      new URL(
        "../worker/migration-rights-anonymous-policy.sql",
        import.meta.url,
      ),
      "utf8",
    );
    assert.ok(schema.includes(migration));
    db.database.exec(schema.replace(migration, ""));
    const old = "QR-" + "1".repeat(32),
      fresh = "QR-" + "2".repeat(32),
      base = "a".repeat(64),
      approval = "b".repeat(64);
    const insert = db.database.prepare(
      "INSERT INTO rights_cases(case_id,type,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,retention_days) VALUES(?,?,?,?,?,'synthetic','synthetic-v1',?,30)",
    );
    insert.run(old, "other_rights", "a", "b", "c", base);
    const before = db.database.prepare("SELECT * FROM rights_cases").all();
    db.database.exec(migration);
    db.database.exec(migration);
    assert.deepEqual(
      db.database.prepare("SELECT * FROM rights_cases").all(),
      before,
    );
    assert.equal(
      db.database
        .prepare("SELECT count(*) AS n FROM rights_case_anonymous_policies")
        .get().n,
      0,
    );
    const bind = db.database.prepare(
      "INSERT INTO rights_case_anonymous_policies(case_id,base_policy_sha256,approval_sha256,notice_version) VALUES(?,?,?,'synthetic-v1')",
    );
    assert.throws(() => bind.run(old, base, approval));
    insert.run(fresh, "staff_report", "d", "e", "f", base);
    db.database
      .prepare(
        "INSERT INTO rights_ticket_meta(case_id,supervision) VALUES(?,1)",
      )
      .run(fresh);
    bind.run(fresh, base, approval);
    assert.throws(() =>
      db.database
        .prepare(
          "UPDATE rights_case_anonymous_policies SET approval_sha256=? WHERE case_id=?",
        )
        .run("c".repeat(64), fresh),
    );
    assert.throws(() =>
      db.database
        .prepare("DELETE FROM rights_case_anonymous_policies WHERE case_id=?")
        .run(fresh),
    );
    db.database.prepare("DELETE FROM rights_cases WHERE case_id=?").run(fresh);
    assert.equal(
      db.database
        .prepare("SELECT count(*) AS n FROM rights_case_anonymous_policies")
        .get().n,
      0,
    );
    assert.deepEqual(
      db.database.prepare("SELECT * FROM rights_cases").all(),
      before,
    );
    assert.equal(
      db.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    db.close();
  }
});
