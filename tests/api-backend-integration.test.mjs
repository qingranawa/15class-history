import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

globalThis.crypto ??= webcrypto;

const JWT_SECRET = "synthetic-isolated-test-secret";
const roots = [
  { name: "Worker", load: () => import("../worker/src/index.js") },
  {
    name: "Pages Functions",
    load: () => import("../functions/api/[[path]].js"),
  },
];

test("史事关联说明迁移保留历史关联及修订号", () => {
  const adapter = new IsolatedD1();
  try {
    adapter.database.exec(`CREATE TABLE record_relations (
      id INTEGER PRIMARY KEY, source_record_id INTEGER, target_record_id INTEGER,
      relation_type TEXT, revision INTEGER);
      INSERT INTO record_relations VALUES (7, 10, 11, '前因', 3);`);
    adapter.database.exec(
      fs.readFileSync(
        new URL(
          "../worker/migration-record-relation-description.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const row = adapter.database
      .prepare("SELECT * FROM record_relations WHERE id=7")
      .get();
    assert.equal(row.source_record_id, 10);
    assert.equal(row.target_record_id, 11);
    assert.equal(row.relation_type, "前因");
    assert.equal(row.revision, 3);
    assert.equal(row.description, "");
  } finally {
    adapter.close();
  }
});

for (const root of roots) {
  test(`${root.name} edits relations with revision and access checks`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 5])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, user, body, options) =>
      appCall(implementation, env, method, path, user, body, options);
    try {
      const relation = adapter.database
        .prepare(
          `SELECT id,revision FROM record_relations
        WHERE source_record_id=10 AND target_record_id=11`,
        )
        .get();
      const path = `/relations/${relation.id}`;
      const body = { relationType: "补充", description: "合成关联说明" };
      assert.equal(
        (await call("PUT", path, 2, body, { ifMatch: relation.revision }))
          .status,
        403,
      );
      assert.equal(
        (await call("PUT", path, 5, body, { ifMatch: relation.revision }))
          .status,
        404,
      );
      assert.equal(
        (await call("PUT", path, 1, body, { ifMatch: relation.revision + 1 }))
          .status,
        409,
      );
      const updated = await call("PUT", path, 1, body, {
        ifMatch: relation.revision,
        idempotencyKey: "synthetic-relation-update",
      });
      assert.equal(updated.status, 200);
      const replay = await call("PUT", path, 1, body, {
        ifMatch: relation.revision,
        idempotencyKey: "synthetic-relation-update",
      });
      assert.equal(replay.status, 200);
      const stored = adapter.database
        .prepare(
          "SELECT relation_type,description,revision FROM record_relations WHERE id=?",
        )
        .get(relation.id);
      assert.equal(stored.relation_type, body.relationType);
      assert.equal(stored.description, body.description);
      assert.equal(stored.revision, relation.revision + 1);
      const created = await call("POST", "/records/10/relations", 1, {
        targetRecordId: 11,
        relationType: "合成补充",
        description: "新增说明",
      });
      assert.equal(created.status, 201);
      const listed = await call("GET", "/records/10/relations", 1);
      assert.ok(
        (await listed.json()).some(
          (item) =>
            item.relation_type === "合成补充" &&
            item.description === "新增说明",
        ),
      );
      assert.equal(
        (
          await call("POST", "/records/10/relations", 1, {
            targetRecordId: 10,
            relationType: "自关联",
          })
        ).status,
        400,
      );
    } finally {
      adapter.close();
    }
  });
}
let nextSyntheticMutation = 0;

function isEditorialWrite(method, apiPath) {
  const path = apiPath.split("?")[0];
  return (
    (method === "POST" &&
      /^\/(?:committee-history|topics|timeline|commemorations|records)$/.test(
        path,
      )) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/records\/\d+$/.test(path)) ||
    ((method === "POST" || method === "PUT") &&
      /^\/(?:records|committee-history|record-versions)\/\d+\/governance(?:\/[^/]+\/(?:review|follow-up))?$/.test(
        path,
      )) ||
    (method === "PUT" && path === "/records/access-level") ||
    (method === "PUT" && path === "/config") ||
    (method === "POST" &&
      /^\/records\/\d+\/(?:submit-review|review)$/.test(path)) ||
    (method === "POST" && /^\/(?:characters|materials)$/.test(path)) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/(?:characters|materials)\/\d+$/.test(path)) ||
    (method === "PUT" && /^\/materials\/\d+\/decision$/.test(path)) ||
    (method === "POST" &&
      /^\/(?:biographies\/me|records\/\d+\/(?:versions|relations))$/.test(
        path,
      )) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/(?:committee-history|topics|biographies|commemorations)\/\d+$/.test(
        path,
      )) ||
    (method === "POST" && /^\/commemorations\/\d+$/.test(path)) ||
    (method === "POST" &&
      /^\/roster(?:\/\d+\/(?:revoke|character))?$/.test(path)) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/(?:record-versions|relations|timeline)\/\d+$/.test(path)) ||
    (method === "PUT" && /^\/records\/\d+\/default-version$/.test(path)) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/users\/\d+(?:\/(?:role|access-level))?$/.test(path))
  );
}

function initializeDatabase() {
  const adapter = new IsolatedD1();
  adapter.database.exec(
    fs.readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
  );
  const insertUser = adapter.database
    .prepare(`INSERT INTO users (id, username, password_hash, role, access_level, roster_exam_no)
    VALUES (?, ?, 'synthetic-only', ?, ?, ?)`);
  insertUser.run(1, "synthetic-chair", "Chairperson", 0, null);
  insertUser.run(2, "synthetic-public", "user", 0, null);
  insertUser.run(3, "synthetic-lv2", "user", 2, "0424251559");
  insertUser.run(4, "synthetic-lv1", "user", 1, "0424251558");
  insertUser.run(5, "synthetic-supervisor", "SupervisorGeneral", 0, null);
  insertUser.run(
    6,
    "synthetic-lv2-supervisor",
    "SupervisorGeneral",
    2,
    "0424251554",
  );
  adapter.database.exec(
    `INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251559','Synthetic person',datetime('now')),('0424251558','Synthetic person',datetime('now')),('0424251554','Synthetic supervisor',datetime('now'));`,
  );

  const insertRecord = adapter.database.prepare(`INSERT INTO records
    (id, title, grade, content, honorific, notes, date, type, status, access_level, author_id)
    VALUES (?, ?, '八上', ?, '', '', '2026-04-02', 'zhengshi', 'approved', ?, 5)`);
  insertRecord.run(10, "SYNTHETIC-PUBLIC-RECORD", "SYNTHETIC-PUBLIC-BODY", 0);
  insertRecord.run(
    11,
    "SYNTHETIC-RESTRICTED-RECORD",
    "SYNTHETIC-RESTRICTED-BODY",
    2,
  );
  const insertVersion = adapter.database.prepare(`INSERT INTO record_versions
    (record_id, name, body, access_level, status, is_original) VALUES (?, ?, ?, ?, 'published', ?)`);
  insertVersion.run(10, "原文", "SYNTHETIC-PUBLIC-BODY", 0, 1);
  insertVersion.run(
    10,
    "SYNTHETIC-RESTRICTED-VERSION",
    "SYNTHETIC-RESTRICTED-VERSION-BODY",
    2,
    0,
  );
  insertVersion.run(11, "原文", "SYNTHETIC-RESTRICTED-BODY", 2, 1);
  adapter.database
    .prepare(
      `INSERT INTO record_relations (source_record_id, target_record_id, relation_type, created_by)
    VALUES (10, 11, 'synthetic-related', 5), (11, 10, 'synthetic-related', 5)`,
    )
    .run();
  adapter.database
    .prepare(
      `INSERT INTO timeline_entries (source_type, source_id, summary, created_by)
    VALUES ('record', 10, 'SYNTHETIC-PUBLIC-SUMMARY', 5), ('record', 11, 'SYNTHETIC-RESTRICTED-SUMMARY', 5)`,
    )
    .run();
  adapter.database
    .prepare(
      `INSERT INTO topics (id, title, summary, access_level, status, created_by)
    VALUES (20, 'SYNTHETIC-PUBLIC-TOPIC', '', 0, 'published', 5), (21, 'SYNTHETIC-RESTRICTED-TOPIC', '', 2, 'published', 5)`,
    )
    .run();
  adapter.database
    .prepare(
      `INSERT INTO topic_records (topic_id, record_id, display_order)
    VALUES (20, 10, 0), (20, 11, 1), (21, 11, 0)`,
    )
    .run();
  adapter.database
    .prepare(
      `INSERT INTO commemorations
    (id, title, month, day, event_year, description, related_record_ids, related_topic_ids, access_level, enabled)
    VALUES (30, 'SYNTHETIC-PUBLIC-COMMEMORATION', 4, 2, 2026, '', '[10,11]', '[20,21]', 0, 1),
      (31, 'SYNTHETIC-RESTRICTED-COMMEMORATION', 4, 2, 2026, '', '[11]', '[21]', 2, 1)`,
    )
    .run();
  return adapter;
}

async function appCall(
  implementation,
  env,
  method,
  apiPath,
  userId,
  body,
  options = {},
) {
  const headers = new Headers();
  if (options.management) headers.set("X-Record-Management", "true");
  if (userId !== null)
    headers.set("Authorization", `Bearer ${implementation.tokens[userId]}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (isEditorialWrite(method, apiPath)) {
    if (options.idempotencyKey !== null) {
      headers.set(
        "Idempotency-Key",
        options.idempotencyKey ||
          `synthetic-mutation-${++nextSyntheticMutation}`,
      );
    }
    if (options.ifMatch !== undefined)
      headers.set("If-Match", `"${options.ifMatch}"`);
    else if (
      method === "POST" &&
      ["/timeline", "/records"].includes(apiPath.split("?")[0])
    )
      headers.set("If-Match", '"0"');
    else if (
      method === "PUT" &&
      apiPath.split("?")[0] === "/records/access-level"
    )
      headers.set("If-Match", '"0"');
    else if (method === "POST" && apiPath.split("?")[0] === "/roster") {
      const state = await env.DB.prepare(
        "SELECT revision FROM roster_state WHERE id=1",
      ).first();
      headers.set("If-Match", `"${state.revision}"`);
    } else if (
      method === "POST" &&
      /^\/roster\/\d+\/(?:revoke|character)$/.test(apiPath.split("?")[0])
    ) {
      const examNo = apiPath.split("/")[2];
      const roster = await env.DB.prepare(
        "SELECT revision FROM class_roster WHERE exam_no=?",
      )
        .bind(examNo)
        .first();
      headers.set("If-Match", `"${roster.revision}"`);
    } else if (
      /^\/users\/\d+\/(?:role|access-level)$/.test(apiPath.split("?")[0])
    ) {
      const id = Number(apiPath.split("/")[2]);
      const user = await env.DB.prepare("SELECT revision FROM users WHERE id=?")
        .bind(id)
        .first();
      headers.set("If-Match", `"${user.revision}"`);
    } else if (
      (method === "PUT" || method === "DELETE") &&
      /^\/records\/\d+$/.test(apiPath.split("?")[0])
    ) {
      const id = Number(apiPath.split("/")[2]);
      const record = await env.DB.prepare(
        "SELECT revision FROM records WHERE id=?",
      )
        .bind(id)
        .first();
      if (record) headers.set("If-Match", `"${record.revision}"`);
    } else if (
      method === "POST" &&
      /^\/records\/\d+\/(?:submit-review|review)$/.test(apiPath.split("?")[0])
    ) {
      const id = Number(apiPath.split("/")[2]);
      const record = await env.DB.prepare(
        "SELECT revision FROM records WHERE id=?",
      )
        .bind(id)
        .first();
      if (record) headers.set("If-Match", `"${record.revision}"`);
    } else if (method === "PUT" && apiPath.split("?")[0] === "/config") {
      const revision = await env.DB.prepare(
        `SELECT COUNT(*) AS revision FROM audit_logs
        WHERE target_type='config' AND action='update_config'`,
      ).first();
      headers.set("If-Match", `"${options.ifMatch ?? revision.revision}"`);
    } else if (
      (method === "PUT" || method === "DELETE") &&
      /^\/(?:characters|materials)\/\d+(?:\/decision)?$/.test(
        apiPath.split("?")[0],
      )
    ) {
      const [, resource, id] = apiPath.split("/");
      const table = resource === "characters" ? "characters" : "materials";
      const row = await env.DB.prepare(`SELECT id FROM ${table} WHERE id=?`)
        .bind(Number(id))
        .first();
      if (row) {
        const revision =
          resource === "characters"
            ? await env.DB.prepare(
                `SELECT COUNT(*) AS revision FROM audit_logs WHERE target_type='character' AND target_id=? AND action IN ('create_character','update_character','delete_character')`,
              )
                .bind(Number(id))
                .first()
            : await env.DB.prepare(
                `SELECT COUNT(*) AS revision FROM audit_logs WHERE target_type='material' AND target_id=? AND action IN ('create_material','update_material','update_material_decision','delete_material')`,
              )
                .bind(Number(id))
                .first();
        headers.set("If-Match", `"${revision.revision}"`);
      }
    } else if (method === "PUT" || method === "DELETE")
      headers.set("If-Match", '"1"');
  }
  const request = new Request(`https://test.invalid/api${apiPath}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (implementation.kind === "worker")
    return implementation.app.fetch(request, env, {});
  const path = apiPath
    .split("?")[0]
    .replace(/^\//, "")
    .split("/")
    .filter(Boolean);
  return implementation.app.onRequest({ request, env, params: { path } });
}

async function approveGovernance(
  call,
  base,
  actor,
  reviewer,
  operation,
  changes,
  ifMatch,
) {
  const requested = await call(
    "POST",
    base + "/governance",
    actor,
    {
      operation,
      changes,
      reason: "SYNTHETIC formal decision fixture",
      major_dispute: false,
    },
    { ifMatch, idempotencyKey: crypto.randomUUID(), management: true },
  );
  assert.equal(requested.status, 201, await requested.clone().text());
  const item = await requested.json();
  const reviewed = await call(
    "PUT",
    base + "/governance/" + item.id + "/review",
    reviewer,
    {
      action: "approve",
      decision_reference: "SYNTHETIC independent decision fixture",
      review_confirmed: true,
      collective_confirmed: false,
    },
    {
      ifMatch: item.revision,
      idempotencyKey: crypto.randomUUID(),
      management: true,
    },
  );
  assert.equal(reviewed.status, 200, await reviewed.clone().text());
  return { ...changes, governance_request_id: item.id };
}

for (const root of roots) {
  test(`${root.name} selects only an accessible explicit default reading version`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      const alternate = adapter.database
        .prepare(
          `INSERT INTO record_versions
        (record_id, name, body, sort_order, access_level, status) VALUES (10, ?, ?, -1, 0, 'published')`,
        )
        .run("SYNTHETIC-PUBLIC-ALTERNATE", "SYNTHETIC-PUBLIC-ALTERNATE-BODY");
      const alternateId = Number(alternate.lastInsertRowid);
      const versionsBefore = await (
        await call("GET", "/records/10/versions", 2)
      ).json();
      assert.deepEqual(versionsBefore.map((row) => row.name).sort(), [
        "SYNTHETIC-PUBLIC-ALTERNATE",
        "原文",
      ]);
      assert.equal(
        versionsBefore.find((row) => row.is_default).name,
        "原文",
        "migration/default trigger selects the original initially",
      );
      assert.equal(
        JSON.stringify(versionsBefore).includes("SYNTHETIC-RESTRICTED-VERSION"),
        false,
        "the version list never returns an inaccessible version",
      );

      const setBody = { versionId: alternateId, versionRevision: 1 };
      const first = await call(
        "PUT",
        "/records/10/default-version",
        5,
        setBody,
        {
          idempotencyKey: "synthetic-default-version-operation-001",
          ifMatch: 1,
        },
      );
      assert.equal(first.status, 200);
      assert.deepEqual(await first.json(), {
        recordId: 10,
        versionId: alternateId,
        revision: 2,
      });
      const replay = await call(
        "PUT",
        "/records/10/default-version",
        5,
        setBody,
        {
          idempotencyKey: "synthetic-default-version-operation-001",
          ifMatch: 1,
        },
      );
      assert.equal(replay.status, 200);
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'",
          )
          .get().count,
        1,
        "a same-key retry creates one audit row",
      );

      const stale = await call(
        "PUT",
        "/records/10/default-version",
        5,
        { versionId: 1, versionRevision: 1 },
        { idempotencyKey: "synthetic-default-version-stale-001", ifMatch: 1 },
      );
      assert.equal(
        stale.status,
        409,
        "a competing default selection cannot reuse a stale mapping revision",
      );
      assert.equal((await stale.json()).currentRevision, 2);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'",
          )
          .get().count,
        1,
      );

      const restrictedVersion = adapter.database
        .prepare(
          "SELECT id, revision FROM record_versions WHERE record_id=10 AND name='SYNTHETIC-RESTRICTED-VERSION'",
        )
        .get();
      const restrictedDefault = await call(
        "PUT",
        "/records/10/default-version",
        6,
        {
          versionId: restrictedVersion.id,
          versionRevision: restrictedVersion.revision,
        },
        {
          idempotencyKey: "synthetic-default-version-restricted-001",
          ifMatch: 2,
        },
      );
      assert.equal(
        restrictedDefault.status,
        200,
        "an authorized higher-level manager can select the restricted version",
      );

      const publicVersions = await (
        await call("GET", "/records/10/versions", 2)
      ).json();
      assert.deepEqual(publicVersions.map((row) => row.name).sort(), [
        "SYNTHETIC-PUBLIC-ALTERNATE",
        "原文",
      ]);
      assert.equal(
        publicVersions.some((row) => row.is_default),
        false,
        "a hidden default is not identified to an account that cannot read it",
      );
      const publicRecord = await (await call("GET", "/records/10", 2)).json();
      assert.equal(
        publicRecord.content,
        "SYNTHETIC-PUBLIC-ALTERNATE-BODY",
        "a restricted default falls back to a readable version",
      );
      assert.equal(
        JSON.stringify(publicRecord).includes("SYNTHETIC-RESTRICTED-VERSION"),
        false,
      );

      const withdrawApproval = await approveGovernance(
        call,
        `/record-versions/${restrictedVersion.id}`,
        6,
        1,
        "revise",
        { status: "withdrawn" },
        1,
      );
      const withdraw = await call(
        "PUT",
        `/record-versions/${restrictedVersion.id}`,
        6,
        withdrawApproval,
        { idempotencyKey: "fixture-withdraw-default-version", ifMatch: 1 },
      );
      assert.equal(withdraw.status, 200);
      const level2Record = await (await call("GET", "/records/10", 3)).json();
      assert.equal(
        level2Record.content,
        "SYNTHETIC-PUBLIC-ALTERNATE-BODY",
        "a withdrawn default also falls back without exposing the withdrawn body",
      );
      assert.equal(
        JSON.stringify(level2Record).includes("SYNTHETIC-RESTRICTED-VERSION"),
        false,
      );

      const setVisibleDefault = await call(
        "PUT",
        "/records/10/default-version",
        5,
        setBody,
        { idempotencyKey: "fixture-set-visible-default", ifMatch: 3 },
      );
      assert.equal(setVisibleDefault.status, 200);
      const deletingApproval = await approveGovernance(
        call,
        `/record-versions/${alternateId}`,
        5,
        1,
        "delete",
        {},
        1,
      );
      const deletingDefault = await call(
        "DELETE",
        `/record-versions/${alternateId}`,
        5,
        deletingApproval,
        { idempotencyKey: "synthetic-delete-default-001", ifMatch: 1 },
      );
      assert.equal(
        deletingDefault.status,
        200,
        "deleting the selected version atomically restores original as default",
      );
      const restoredDefault = adapter.database
        .prepare(
          "SELECT d.version_id, d.revision, v.is_original FROM record_default_versions d JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=10",
        )
        .get();
      assert.equal(restoredDefault.is_original, 1);
      assert.equal(restoredDefault.revision, 5);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_record_version'",
          )
          .get().count,
        1,
      );

      const denied = await call(
        "PUT",
        "/records/10/default-version",
        2,
        { versionId: 1, versionRevision: 1 },
        { idempotencyKey: "synthetic-default-version-denied-001", ifMatch: 5 },
      );
      assert.equal(denied.status, 403, "a non-manager cannot set the default");
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'",
          )
          .get().count,
        3,
        "authorization failures and stale writes do not create audit rows",
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} enforces event revisions, idempotency, publication and deletion links`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      const createdBody = {
        title: "SYNTHETIC-MCP-2.0-LIFECYCLE",
        grade: "八上",
        date: "2026-04-02",
        type: "waishi",
        content: "SYNTHETIC ORIGINAL BODY",
        notes: "SYNTHETIC NOTES",
        honorific: "SYNTHETIC HONORIFIC",
      };
      const created = await call("POST", "/records", 1, createdBody, {
        idempotencyKey: "synthetic-create-event-0001",
      });
      assert.equal(created.status, 201);
      const createdResult = await created.json();
      const recordId = createdResult.id;
      assert.equal(createdResult.revision, 0);
      const repeatedCreate = await call("POST", "/records", 1, createdBody, {
        idempotencyKey: "synthetic-create-event-0001",
      });
      assert.equal(repeatedCreate.status, 201);
      assert.equal(repeatedCreate.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await repeatedCreate.json()).id, recordId);
      const reusedKey = await call(
        "POST",
        "/records",
        1,
        { ...createdBody, title: "DIFFERENT SYNTHETIC BODY" },
        { idempotencyKey: "synthetic-create-event-0001" },
      );
      assert.equal(reusedKey.status, 409);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='record' AND target_id=? AND action='create_record'",
          )
          .get(recordId).count,
        1,
      );

      const originalBefore = adapter.database
        .prepare(
          "SELECT id,revision,status,body,notes,commentary FROM record_versions WHERE record_id=? AND is_original=1",
        )
        .get(recordId);
      const defaultBefore = adapter.database
        .prepare(
          "SELECT version_id,revision FROM record_default_versions WHERE record_id=?",
        )
        .get(recordId);
      assert.ok(originalBefore?.id);
      assert.equal(defaultBefore.version_id, originalBefore.id);
      assert.equal(defaultBefore.revision, 1);
      const originalRead = await call(
        "GET",
        `/record-versions/${originalBefore.id}`,
        5,
      );
      assert.equal(originalRead.status, 200);
      assert.equal((await originalRead.json()).is_original, 1);
      const invalidOriginalEdit = await call(
        "PUT",
        `/record-versions/${originalBefore.id}`,
        5,
        { body: "SYNTHETIC-UNSYNCHRONIZED-ORIGINAL" },
        { idempotencyKey: "synthetic-original-version-edit-001", ifMatch: 1 },
      );
      assert.equal(
        invalidOriginalEdit.status,
        409,
        "the original version can only be edited through the event API",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT body FROM record_versions WHERE id=?")
          .get(originalBefore.id).body,
        "SYNTHETIC ORIGINAL BODY",
      );

      const updatedBody = {
        content: "SYNTHETIC REVISED BODY",
        notes: "SYNTHETIC REVISED NOTES",
        honorific: "SYNTHETIC REVISED HONORIFIC",
      };
      const updated = await call(
        "PUT",
        `/records/${recordId}`,
        1,
        updatedBody,
        { idempotencyKey: "synthetic-update-event-0001", ifMatch: 0 },
      );
      assert.equal(updated.status, 200);
      assert.equal((await updated.json()).revision, 1);
      const repeatedUpdate = await call(
        "PUT",
        `/records/${recordId}`,
        1,
        updatedBody,
        { idempotencyKey: "synthetic-update-event-0001", ifMatch: 0 },
      );
      assert.equal(repeatedUpdate.status, 200);
      assert.equal(repeatedUpdate.headers.get("Idempotency-Replayed"), "true");
      const staleUpdate = await call(
        "PUT",
        `/records/${recordId}`,
        1,
        { content: "STALE SYNTHETIC BODY" },
        { idempotencyKey: "synthetic-stale-update-event-0001", ifMatch: 0 },
      );
      assert.equal(staleUpdate.status, 409);
      assert.equal((await staleUpdate.json()).currentRevision, 1);

      let original = adapter.database
        .prepare(
          "SELECT id,revision,status,body,notes,commentary FROM record_versions WHERE record_id=? AND is_original=1",
        )
        .get(recordId);
      assert.deepEqual(
        [
          original.revision,
          original.status,
          original.body,
          original.notes,
          original.commentary,
        ],
        [
          2,
          "draft",
          "SYNTHETIC REVISED BODY",
          "SYNTHETIC REVISED NOTES",
          "SYNTHETIC REVISED HONORIFIC",
        ],
      );
      const submitted = await call(
        "POST",
        `/records/${recordId}/submit-review`,
        1,
        {},
        { idempotencyKey: "synthetic-submit-event-0001", ifMatch: 1 },
      );
      assert.equal(submitted.status, 200);
      assert.equal((await submitted.json()).revision, 2);
      const approved = await call(
        "POST",
        `/records/${recordId}/review`,
        5,
        { action: "approve", comment: "synthetic approval" },
        { idempotencyKey: "synthetic-review-event-0001", ifMatch: 2 },
      );
      assert.equal(approved.status, 200);
      assert.equal((await approved.json()).revision, 3);
      original = adapter.database
        .prepare(
          "SELECT id,revision,status FROM record_versions WHERE record_id=? AND is_original=1",
        )
        .get(recordId);
      assert.deepEqual([original.revision, original.status], [3, "published"]);
      const publicRecord = await (
        await call("GET", `/records/${recordId}`, 2)
      ).json();
      assert.deepEqual(
        [
          publicRecord.status,
          publicRecord.type,
          publicRecord.content,
          publicRecord.notes,
          publicRecord.honorific,
        ],
        [
          "approved",
          "waishi",
          "SYNTHETIC REVISED BODY",
          "SYNTHETIC REVISED NOTES",
          "SYNTHETIC REVISED HONORIFIC",
        ],
      );

      const alternateResponse = await call(
        "POST",
        `/records/${recordId}/versions`,
        5,
        {
          name: "Synthetic reading version",
          body: "SYNTHETIC ALTERNATE BODY",
          notes: "SYNTHETIC ALTERNATE NOTES",
          commentary: "SYNTHETIC ALTERNATE HONORIFIC",
          status: "draft",
          accessLevel: 0,
        },
      );
      assert.equal(alternateResponse.status, 201);
      const alternate = await alternateResponse.json();
      assert.equal(
        (
          await call(
            "PUT",
            "/record-versions/" + alternate.id,
            5,
            { status: "published" },
            { ifMatch: 1 },
          )
        ).status,
        409,
      );
      const publish = await approveGovernance(
        call,
        "/record-versions/" + alternate.id,
        5,
        6,
        "publish",
        { status: "published" },
        1,
      );
      const published = await call(
        "PUT",
        "/record-versions/" + alternate.id,
        5,
        publish,
        { ifMatch: 1 },
      );
      assert.equal(published.status, 200, await published.clone().text());
      const switchDefault = await call(
        "PUT",
        `/records/${recordId}/default-version`,
        5,
        { versionId: alternate.id, versionRevision: 2 },
        { idempotencyKey: "fixture-switch-default-alt", ifMatch: 1 },
      );
      assert.equal(switchDefault.status, 200);
      const alternateRead = await (
        await call("GET", `/records/${recordId}`, 2)
      ).json();
      assert.equal(alternateRead.content, "SYNTHETIC ALTERNATE BODY");
      const restoreDefault = await call(
        "PUT",
        `/records/${recordId}/default-version`,
        5,
        { versionId: original.id, versionRevision: original.revision },
        { idempotencyKey: "fixture-restore-default", ifMatch: 2 },
      );
      assert.equal(restoreDefault.status, 200);
      assert.equal(
        (await (await call("GET", `/records/${recordId}`, 2)).json()).content,
        "SYNTHETIC REVISED BODY",
      );

      adapter.database
        .prepare(
          `INSERT INTO biographies (owner_user_id,title,related_record_ids) VALUES (3,'SYNTHETIC-LINKED-BIO',?)`,
        )
        .run(JSON.stringify([recordId]));
      adapter.database
        .prepare(
          `INSERT INTO committee_history (title,body,related_record_ids,status,author_id)
        VALUES ('SYNTHETIC-LINKED-COMMITTEE','synthetic',?,'published',1)`,
        )
        .run(JSON.stringify([recordId]));
      adapter.database
        .prepare(
          `INSERT INTO commemorations (title,month,day,related_record_ids,enabled)
        VALUES ('SYNTHETIC-LINKED-COMMEMORATION',4,2,?,1)`,
        )
        .run(JSON.stringify([recordId]));
      adapter.database
        .prepare(
          "INSERT INTO topic_records (topic_id,record_id,display_order) VALUES (20,?,0)",
        )
        .run(recordId);
      adapter.database
        .prepare(
          `INSERT INTO record_relations (source_record_id,target_record_id,relation_type,created_by)
        VALUES (?,10,'synthetic deletion relation',5)`,
        )
        .run(recordId);
      adapter.database
        .prepare(
          `INSERT INTO timeline_entries (source_type,source_id,summary,created_by)
        VALUES ('record',?,'SYNTHETIC-LINKED-TIMELINE',5)`,
        )
        .run(recordId);

      assert.equal(
        (await call("DELETE", `/records/${recordId}`, 5, {}, { ifMatch: 3 }))
          .status,
        409,
      );
      const deletionDecision = await approveGovernance(
        call,
        `/records/${recordId}`,
        5,
        1,
        "delete",
        {},
        3,
      );
      const deletion = await call(
        "DELETE",
        `/records/${recordId}`,
        5,
        deletionDecision,
        { idempotencyKey: "synthetic-delete-event-0001", ifMatch: 3 },
      );
      assert.equal(deletion.status, 200);
      assert.equal((await deletion.json()).deleted, true);
      const repeatedDeletion = await call(
        "DELETE",
        `/records/${recordId}`,
        5,
        deletionDecision,
        { idempotencyKey: "synthetic-delete-event-0001", ifMatch: 3 },
      );
      assert.equal(repeatedDeletion.status, 200);
      assert.equal(
        repeatedDeletion.headers.get("Idempotency-Replayed"),
        "true",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT COUNT(*) AS count FROM records WHERE id=?")
          .get(recordId).count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM record_versions WHERE record_id=?",
          )
          .get(recordId).count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM record_default_versions WHERE record_id=?",
          )
          .get(recordId).count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT related_record_ids FROM biographies WHERE owner_user_id=3",
          )
          .get().related_record_ids,
        "[]",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM biography_revisions WHERE biography_id=(SELECT id FROM biographies WHERE owner_user_id=3)",
          )
          .get().count,
        0,
        "formal deletion must not create a new snapshot containing a deleted association",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM biographies WHERE owner_user_id=3")
          .get().revision,
        2,
        "clearing the related record still advances the linked biography revision",
      );
      const formalDeletion = adapter.database
        .prepare(
          "SELECT status,changes_json FROM editorial_governance WHERE id=?",
        )
        .get(deletionDecision.governance_request_id);
      assert.equal(formalDeletion.status, "executed");
      assert.equal(formalDeletion.changes_json, null);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT related_record_ids FROM committee_history WHERE title='SYNTHETIC-LINKED-COMMITTEE'",
          )
          .get().related_record_ids,
        "[]",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT related_record_ids FROM commemorations WHERE title='SYNTHETIC-LINKED-COMMEMORATION'",
          )
          .get().related_record_ids,
        "[]",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM topic_records WHERE record_id=?",
          )
          .get(recordId).count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT removed_at FROM timeline_entries WHERE source_type='record' AND source_id=?",
          )
          .get(recordId).removed_at !== null,
        true,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM record_relations WHERE source_record_id=? OR target_record_id=?",
          )
          .get(recordId, recordId).count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_record' AND target_id=?",
          )
          .get(String(recordId)).count,
        1,
      );
      assert.deepEqual(
        adapter.database.prepare("PRAGMA foreign_key_check").all(),
        [],
      );

      const concurrentCreate = await call(
        "POST",
        "/records",
        1,
        {
          title: "SYNTHETIC-CONCURRENT-REVISION",
          grade: "八上",
          content: "SYNTHETIC BASE",
        },
        { idempotencyKey: "synthetic-concurrent-create-0001" },
      );
      const concurrentId = (await concurrentCreate.json()).id;
      const concurrentResults = await Promise.all([
        call(
          "PUT",
          `/records/${concurrentId}`,
          1,
          { content: "SYNTHETIC CONCURRENT A" },
          { idempotencyKey: "synthetic-concurrent-write-0001", ifMatch: 0 },
        ),
        call(
          "PUT",
          `/records/${concurrentId}`,
          1,
          { content: "SYNTHETIC CONCURRENT B" },
          { idempotencyKey: "synthetic-concurrent-write-0002", ifMatch: 0 },
        ),
      ]);
      assert.deepEqual(
        concurrentResults.map((response) => response.status).sort(),
        [200, 409],
      );
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM records WHERE id=?")
          .get(concurrentId).revision,
        1,
      );
      const winnerIndex = concurrentResults.findIndex(
        (response) => response.status === 200,
      );
      const expectedConcurrentBody =
        winnerIndex === 0 ? "SYNTHETIC CONCURRENT A" : "SYNTHETIC CONCURRENT B";
      assert.equal(
        adapter.database
          .prepare(
            "SELECT body FROM record_versions WHERE record_id=? AND is_original=1",
          )
          .get(concurrentId).body,
        expectedConcurrentBody,
      );
      const conflict = await concurrentResults
        .find((response) => response.status === 409)
        .json();
      assert.equal(conflict.currentRevision, 1);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} protects system-config updates with revision checks and idempotency`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = { 1: await tokenModule.signJWT({ userId: 1 }, JWT_SECRET) };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, body, options) =>
      appCall(implementation, env, method, path, 1, body, options);
    try {
      const before = await call("GET", "/config");
      assert.equal(before.status, 200);
      assert.equal((await before.json()).configRevision, 0);

      const missingKey = await call(
        "PUT",
        "/config",
        { defaultGrade: "八下" },
        { idempotencyKey: null, ifMatch: 0 },
      );
      assert.equal(missingKey.status, 428);

      const saved = await call(
        "PUT",
        "/config",
        { defaultGrade: "八下" },
        {
          idempotencyKey: "synthetic-config-update-001",
          ifMatch: 0,
        },
      );
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).revision, 1);
      const replay = await call(
        "PUT",
        "/config",
        { defaultGrade: "八下" },
        {
          idempotencyKey: "synthetic-config-update-001",
          ifMatch: 0,
        },
      );
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await replay.json()).revision, 1);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='update_config'",
          )
          .get().count,
        1,
      );

      const stale = await call(
        "PUT",
        "/config",
        { defaultGrade: "九上" },
        {
          idempotencyKey: "synthetic-config-stale-001",
          ifMatch: 0,
        },
      );
      assert.equal(stale.status, 409);
      assert.equal((await stale.json()).currentRevision, 1);
      const after = await call("GET", "/config");
      const finalConfig = await after.json();
      assert.equal(finalConfig.defaultGrade, "八下");
      assert.equal(finalConfig.configRevision, 1);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} returns auditable revisions for character and material writes`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    adapter.database
      .prepare(
        `INSERT INTO users (id,username,password_hash,role,access_level)
      VALUES (7,'synthetic-lv5-chair','synthetic-only','Chairperson',5)`,
      )
      .run();
    tokens[7] = await tokenModule.signJWT({ userId: 7 }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      const characterBody = {
        name: "SYNTHETIC-CHARACTER",
        nicknames: ["synthetic alias"],
        gender: "未注明",
        firstAge: "",
        traits: "",
        desc: "SYNTHETIC-DESCRIPTION",
      };
      const characterCreate = await call(
        "POST",
        "/characters",
        1,
        characterBody,
        { idempotencyKey: "synthetic-character-create-001" },
      );
      assert.equal(characterCreate.status, 201);
      const character = await characterCreate.json();
      assert.equal(character.revision, 1);
      const characterReplay = await call(
        "POST",
        "/characters",
        1,
        characterBody,
        { idempotencyKey: "synthetic-character-create-001" },
      );
      assert.equal(characterReplay.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await characterReplay.json()).id, character.id);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='create_character' AND target_id=?",
          )
          .get(character.id).count,
        1,
      );
      assert.equal(
        (await (await call("GET", "/characters", null)).json()).find(
          (row) => row.id === character.id,
        ).revision,
        1,
      );

      const characterUpdate = await call(
        "PUT",
        `/characters/${character.id}`,
        1,
        { desc: "SYNTHETIC-UPDATED-DESCRIPTION" },
        { idempotencyKey: "synthetic-character-update-001", ifMatch: 1 },
      );
      assert.equal(characterUpdate.status, 200);
      assert.equal((await characterUpdate.json()).revision, 2);
      const staleCharacter = await call(
        "PUT",
        `/characters/${character.id}`,
        1,
        { desc: "STALE-CHARACTER-DESCRIPTION" },
        { idempotencyKey: "fixture-stale-character-update", ifMatch: 1 },
      );
      assert.equal(staleCharacter.status, 409);
      assert.equal((await staleCharacter.json()).currentRevision, 2);
      adapter.database
        .prepare(
          `INSERT INTO records
        (title, grade, content, honorific, notes, date, type, status, access_level, author_id, related_character_ids)
        VALUES ('SYNTHETIC-CHARACTER-LINK', '八上', 'SYNTHETIC-BODY', '', '', '2026-04-02', 'zhengshi', 'approved', 0, 5, ?)`,
        )
        .run(JSON.stringify([character.id]));
      adapter.database
        .prepare(
          `INSERT INTO committee_history (title, related_character_ids, author_id)
        VALUES ('SYNTHETIC-COMMITTEE-LINK', ?, 5)`,
        )
        .run(JSON.stringify([character.id]));
      const linkedCharacterDelete = await call(
        "DELETE",
        `/characters/${character.id}`,
        7,
        undefined,
        { idempotencyKey: "synthetic-character-linked-delete-001", ifMatch: 2 },
      );
      assert.equal(
        linkedCharacterDelete.status,
        409,
        "linked people cannot be deleted and leave dangling ids",
      );
      assert.match(
        (await linkedCharacterDelete.json()).error,
        /史事或委员会史/,
      );
      adapter.database
        .prepare("UPDATE records SET related_character_ids=? WHERE title=?")
        .run("[]", "SYNTHETIC-CHARACTER-LINK");
      adapter.database
        .prepare(
          "UPDATE committee_history SET related_character_ids=? WHERE title=?",
        )
        .run("[]", "SYNTHETIC-COMMITTEE-LINK");
      const characterDelete = await call(
        "DELETE",
        `/characters/${character.id}`,
        7,
        undefined,
        { idempotencyKey: "synthetic-character-delete-001", ifMatch: 2 },
      );
      assert.equal(characterDelete.status, 200);
      const characterDeleteReplay = await call(
        "DELETE",
        `/characters/${character.id}`,
        7,
        undefined,
        { idempotencyKey: "synthetic-character-delete-001", ifMatch: 2 },
      );
      assert.equal(
        characterDeleteReplay.headers.get("Idempotency-Replayed"),
        "true",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_character' AND target_id=?",
          )
          .get(character.id).count,
        1,
      );

      const materialBody = {
        title: "SYNTHETIC-MATERIAL",
        content: "SYNTHETIC-MATERIAL-CONTENT",
        materialType: "text",
      };
      const materialCreate = await call("POST", "/materials", 2, materialBody, {
        idempotencyKey: "synthetic-material-create-001",
      });
      assert.equal(materialCreate.status, 201);
      const material = await materialCreate.json();
      assert.equal(material.revision, 1);
      const materialReplay = await call("POST", "/materials", 2, materialBody, {
        idempotencyKey: "synthetic-material-create-001",
      });
      assert.equal(materialReplay.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await materialReplay.json()).id, material.id);
      assert.equal(
        (await (await call("GET", "/materials?mine=1", 2)).json()).find(
          (row) => row.id === material.id,
        ).revision,
        1,
      );

      const materialUpdate = await call(
        "PUT",
        `/materials/${material.id}`,
        2,
        { content: "SYNTHETIC-MATERIAL-UPDATED" },
        { idempotencyKey: "synthetic-material-update-001", ifMatch: 1 },
      );
      assert.equal(materialUpdate.status, 200);
      assert.equal((await materialUpdate.json()).revision, 2);
      const decision = await call(
        "PUT",
        `/materials/${material.id}/decision`,
        1,
        { decision: "accepted" },
        { idempotencyKey: "fixture-material-decision", ifMatch: 2 },
      );
      assert.equal(decision.status, 200);
      assert.deepEqual(
        [
          (await decision.json()).decision,
          (
            await call("GET", "/materials?mine=1", 2).then((response) =>
              response.json(),
            )
          ).find((row) => row.id === material.id).revision,
        ],
        ["accepted", 3],
      );
      const materialDelete = await call(
        "DELETE",
        `/materials/${material.id}`,
        2,
        undefined,
        { idempotencyKey: "synthetic-material-delete-001", ifMatch: 3 },
      );
      assert.equal(materialDelete.status, 200);
      const materialDeleteReplay = await call(
        "DELETE",
        `/materials/${material.id}`,
        2,
        undefined,
        { idempotencyKey: "synthetic-material-delete-001", ifMatch: 3 },
      );
      assert.equal(
        materialDeleteReplay.headers.get("Idempotency-Replayed"),
        "true",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='material' AND target_id=?",
          )
          .get(material.id).count,
        4,
      );
      assert.deepEqual(
        adapter.database.prepare("PRAGMA foreign_key_check").all(),
        [],
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} batches readable versions for multi-row record lists`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    const insertRecord = adapter.database.prepare(`INSERT INTO records
      (id, title, grade, content, honorific, notes, date, type, status, access_level, author_id)
      VALUES (?, ?, '八上', '', '', '', '2026-04-02', 'zhengshi', 'approved', 0, 5)`);
    const insertVersion = adapter.database.prepare(`INSERT INTO record_versions
      (record_id, name, body, access_level, status, is_original) VALUES (?, ?, ?, ?, ?, ?)`);
    const insertCommittee = adapter.database
      .prepare(`INSERT INTO committee_history
      (title, body, event_date, related_record_ids, access_level, status, author_id)
      VALUES (?, '', '2026-04-02', '[10,11]', 0, 'published', 5)`);
    const insertTopic = adapter.database.prepare(`INSERT INTO topics
      (id, title, summary, access_level, status, sort_mode, created_by)
      VALUES (?, ?, '', 0, 'published', 'chronology', 5)`);
    const insertTopicRecord = adapter.database.prepare(
      `INSERT INTO topic_records (topic_id, record_id, display_order) VALUES (?, ?, ?)`,
    );
    try {
      for (let id = 100; id < 120; id++) {
        insertRecord.run(id, `SYNTHETIC-LIST-${id}`);
        insertVersion.run(
          id,
          "原文",
          `SYNTHETIC-ORIGINAL-${id}`,
          0,
          "published",
          1,
        );
        insertCommittee.run(`SYNTHETIC-COMMITTEE-${id}`);
        insertTopic.run(id, `SYNTHETIC-TOPIC-${id}`);
        insertTopicRecord.run(id, 10, 0);
        insertTopicRecord.run(id, 11, 1);
        if (id === 100 || id === 101 || id === 102) {
          const level = id === 101 ? 2 : 0;
          const status = id === 102 ? "withdrawn" : "published";
          const body =
            id === 101
              ? "SYNTHETIC-RESTRICTED-DEFAULT"
              : `SYNTHETIC-ALTERNATE-${id}`;
          const inserted = insertVersion.run(
            id,
            `alternate-${id}`,
            body,
            level,
            status,
            0,
          );
          adapter.database
            .prepare(
              `UPDATE record_default_versions SET version_id=? WHERE record_id=?`,
            )
            .run(Number(inserted.lastInsertRowid), id);
        }
      }

      let prepareCalls = 0;
      const originalPrepare = adapter.prepare.bind(adapter);
      adapter.prepare = (sql) => {
        prepareCalls++;
        return originalPrepare(sql);
      };
      const response = await call("GET", "/records", 2);
      const rows = await response.json();
      assert.equal(response.status, 200);
      assert.equal(
        prepareCalls,
        4,
        "auth, revocation, list, and one batched version query replace per-row reads",
      );
      assert.deepEqual(
        rows
          .filter((row) => row.id >= 100)
          .map((row) => row.id)
          .sort((a, b) => a - b),
        Array.from({ length: 20 }, (_, index) => index + 100),
      );
      assert.equal(
        rows.find((row) => row.id === 100).content,
        "SYNTHETIC-ALTERNATE-100",
        "the selected default is retained in the list response",
      );
      assert.equal(
        rows.find((row) => row.id === 101).content,
        "SYNTHETIC-ORIGINAL-101",
        "an inaccessible default falls back to a readable original",
      );
      assert.equal(
        rows.find((row) => row.id === 102).content,
        "SYNTHETIC-ORIGINAL-102",
        "a withdrawn default falls back to a readable original",
      );
      assert.equal(
        JSON.stringify(rows).includes("SYNTHETIC-RESTRICTED-DEFAULT"),
        false,
        "the batch path does not expose a restricted version body",
      );

      prepareCalls = 0;
      const committeeResponse = await call("GET", "/committee-history", 2);
      const committeeRows = await committeeResponse.json();
      assert.equal(
        prepareCalls,
        4,
        "auth, revocation, list, and one visibility query replace per-row reads",
      );
      assert.equal(committeeRows.length, 20);
      assert.equal(
        committeeRows.every(
          (row) =>
            row.related_record_ids.length === 1 &&
            row.related_record_ids[0] === 10,
        ),
        true,
        "committee history keeps visible relations and filters restricted records",
      );

      prepareCalls = 0;
      const topicsResponse = await call("GET", "/topics", 2);
      const topicRows = await topicsResponse.json();
      assert.equal(
        prepareCalls,
        4,
        "auth, revocation, list, and one joined read replace per-topic reads",
      );
      const syntheticTopics = topicRows.filter(
        (topic) => topic.id >= 100 && topic.id < 120,
      );
      assert.equal(syntheticTopics.length, 20);
      assert.equal(
        syntheticTopics.every(
          (topic) => topic.records.length === 1 && topic.records[0].id === 10,
        ),
        true,
        "topic ordering and public visibility remain correct while restricted memberships are omitted",
      );
      assert.equal(
        JSON.stringify(topicRows).includes("SYNTHETIC-RESTRICTED-RECORD"),
        false,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} API filters every derived read by access level and gates restricted record writes`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = {
      DB: adapter,
      JWT_SECRET,
      ROSTER_CREDENTIAL_SECRET:
        "synthetic-only-roster-credential-secret-32-bytes-minimum",
    };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      for (const userId of [2]) {
        const listResponse = await call("GET", "/records", userId);
        assert.equal(listResponse.status, 200);
        assert.equal(
          listResponse.headers.get("Cache-Control"),
          "private, no-store",
        );
        const list = await listResponse.json();
        assert.deepEqual(
          list.map((row) => row.id),
          [10],
          `Lv.0 user ${userId} sees only the public record`,
        );
        assert.equal(
          JSON.stringify(list).includes("SYNTHETIC-RESTRICTED"),
          false,
        );
        assert.equal(
          (await call("GET", "/records/11", userId)).status,
          404,
          "management role alone cannot open a restricted record",
        );
        const versions = await (
          await call("GET", "/records/10/versions", userId)
        ).json();
        assert.deepEqual(
          versions.map((version) => version.name),
          ["原文"],
        );
        assert.equal(
          JSON.stringify(versions).includes("SYNTHETIC-RESTRICTED"),
          false,
        );
        assert.deepEqual(
          await (await call("GET", "/records/10/relations", userId)).json(),
          [],
          "a relation is hidden when its other endpoint is restricted",
        );
        assert.equal(
          (await call("GET", "/records/11/relations", userId)).status,
          404,
        );

        const timeline = await (await call("GET", "/timeline", userId)).json();
        assert.deepEqual(
          timeline.map((row) => row.source_id),
          [10],
        );
        assert.equal(
          JSON.stringify(timeline).includes("SYNTHETIC-RESTRICTED"),
          false,
        );

        const topics = await (await call("GET", "/topics", userId)).json();
        assert.deepEqual(
          topics.map((topic) => topic.id),
          [20],
        );
        assert.deepEqual(
          topics[0].records.map((record) => record.id),
          [10],
          "topic membership omits restricted records even if the stored association is stale",
        );

        const commemorations = await (
          await call("GET", "/commemorations?date=2026-04-02", userId)
        ).json();
        assert.deepEqual(
          commemorations.map((item) => item.id),
          [1, 30],
          "built-in committee anniversary and synthetic public anniversary are visible",
        );
        const syntheticCommemoration = commemorations.find(
          (item) => item.id === 30,
        );
        assert.deepEqual(syntheticCommemoration.related_record_ids, [10]);
        assert.deepEqual(syntheticCommemoration.related_topic_ids, [20]);
      }

      const chairList = await (await call("GET", "/records", 1)).json();
      assert.deepEqual(
        chairList.map((row) => row.id).sort((a, b) => a - b),
        [10, 11],
        "Chairperson can inspect level 2 records with stored class level 0",
      );
      const managerStats = await (await call("GET", "/config", 1)).json();
      assert.equal(
        managerStats.records,
        2,
        "committee leadership statistics include all internal content levels",
      );
      const lv1 = await (await call("GET", "/records", 4)).json();
      assert.deepEqual(
        lv1.map((record) => record.id),
        [10],
        "Lv.1 cannot inherit access to Lv.2 records",
      );
      const lv2 = await (await call("GET", "/records", 3)).json();
      assert.deepEqual(
        lv2.map((record) => record.id).sort((left, right) => left - right),
        [10, 11],
      );
      assert.equal((await call("GET", "/records/11", 3)).status, 200);

      const restrictedRecord = {
        title: "SYNTHETIC-GATED-CREATE",
        grade: "八上",
        content: "test-only",
        accessLevel: 2,
      };
      assert.equal(
        (await call("POST", "/records", 6, restrictedRecord)).status,
        409,
        "nonzero record levels remain disabled with the binding absent",
      );
      assert.equal(
        (await call("PUT", "/records/10", 6, { accessLevel: 2 })).status,
        409,
      );
      assert.equal(
        (
          await call("PUT", "/records/access-level", 6, {
            recordIds: [10],
            accessLevel: 2,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await call("POST", "/records/10/relations", 2, {
            targetRecordId: 11,
            relationType: "synthetic-hidden-link",
          })
        ).status,
        403,
        "ordinary accounts cannot manage restricted relations",
      );
      assert.equal(
        (
          await call("POST", "/topics", 2, {
            title: "SYNTHETIC-INVALID-TOPIC",
            recordIds: [10, 11],
            status: "published",
          })
        ).status,
        403,
        "ordinary accounts cannot manage restricted topics",
      );
      env.ALLOW_RESTRICTED_RECORD_ACCESS = "TRUE";
      assert.equal(
        (await call("POST", "/records", 6, restrictedRecord)).status,
        409,
        "the opt-in must be the exact lowercase string true",
      );

      env.ALLOW_RESTRICTED_RECORD_ACCESS = "true";
      assert.equal(
        (await call("POST", "/records", 6, restrictedRecord)).status,
        409,
        "the runtime write switch alone cannot bypass release artifact approval",
      );
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED = "TRUE";
      assert.equal(
        (await call("POST", "/records", 6, restrictedRecord)).status,
        409,
        "release artifact approval also requires exact lowercase true",
      );
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED = "true";
      const createdResponse = await call(
        "POST",
        "/records",
        6,
        restrictedRecord,
      );
      assert.equal(createdResponse.status, 201);
      assert.ok((await createdResponse.json()).id > 0);
      const updatedResponse = await call("PUT", "/records/10", 6, {
        accessLevel: 2,
      });
      assert.equal(updatedResponse.status, 200);
      const bulkTargetResponse = await call("POST", "/records", 1, {
        title: "SYNTHETIC-BULK-TARGET",
        grade: "八上",
        content: "test-only",
        accessLevel: 0,
      });
      assert.equal(bulkTargetResponse.status, 201);
      const bulkTarget = await bulkTargetResponse.json();
      const bulkResponse = await call("PUT", "/records/access-level", 1, {
        recordIds: [bulkTarget.id],
        accessLevel: 2,
      });
      assert.equal(bulkResponse.status, 200);
      assert.equal(
        (await call("GET", "/records/10", 1)).status,
        200,
        "Chairperson retains record access after increasing its class level",
      );
      assert.equal((await call("GET", "/records/10", 4)).status, 404);
      assert.equal(
        (await call("GET", "/records/10", 5)).status,
        404,
        "SupervisorGeneral at stored Lv.0 remains limited by the member content level",
      );
      assert.equal((await call("GET", "/records/10", 3)).status, 200);
      assert.equal(
        (await call("GET", "/records/10", 6)).status,
        200,
        "management permission does not substitute for the required access level",
      );
      assert.equal(
        (
          await call("POST", "/records/10/versions", 6, {
            name: "SYNTHETIC-TOO-PUBLIC",
            body: "test-only",
            accessLevel: 1,
            status: "published",
          })
        ).status,
        400,
        "a child reading version cannot be more public than its parent",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'",
          )
          .get().count,
        2,
        "single and bulk level changes create audit rows",
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} grants ExecutiveDeputyChair server permissions before and after class identity activation`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = {
      DB: adapter,
      JWT_SECRET,
      ROSTER_CREDENTIAL_SECRET:
        "synthetic-only-roster-credential-secret-32-bytes-minimum",
    };
    const tokenModule = await import("../worker/src/utils.js");
    adapter.database
      .prepare(
        "UPDATE users SET role='ExecutiveDeputyChair', access_level=0 WHERE id=2",
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO records
      (id,title,grade,content,honorific,notes,date,type,status,access_level,author_id)
      VALUES (12,'SYNTHETIC-EXECUTIVE-PRIVATE','八上','SYNTHETIC-PRIVATE-BODY','','','2026-04-02','zhengshi','approved',5,5)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO committee_history (id,title,body,access_level,status,author_id)
         VALUES (80,'SYNTHETIC-EXECUTIVE-COMMITTEE-PRIVATE','private',5,'draft',5)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO topics (id,title,summary,access_level,status,created_by)
         VALUES (80,'SYNTHETIC-EXECUTIVE-TOPIC-PRIVATE','private',5,'draft',5)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO class_roster (exam_no,legal_name,bound_at)
         VALUES ('0424251555','Synthetic Private Biography',datetime('now'))`,
      )
      .run();
    adapter.database
      .prepare("UPDATE users SET roster_exam_no='0424251555' WHERE id=5")
      .run();
    adapter.database
      .prepare(
        `INSERT INTO biographies (owner_user_id,title,body,access_level)
         VALUES (5,'SYNTHETIC-EXECUTIVE-BIOGRAPHY-PRIVATE','private',5)`,
      )
      .run();
    const tokens = {};
    for (const id of [2, 3, 5])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      assert.equal(
        (await call("GET", "/users", 2)).status,
        200,
        "management API works without roster verification",
      );
      assert.equal(
        (
          await call("PUT", "/users/3/role", 2, {
            role: "ExecutiveDeputyChair",
          })
        ).status,
        200,
        "committee leadership may manage another highest-tier account",
      );
      assert.equal(
        (await call("PUT", "/users/2/role", 2, { role: "user" })).status,
        403,
        "committee leadership cannot change its own role",
      );
      assert.equal(
        (
          await call("PUT", "/users/3/role", 3, {
            role: "ExecutiveDeputyChair",
          })
        ).status,
        403,
        "ordinary accounts cannot assign committee roles",
      );
      assert.equal(
        (await call("PUT", "/users/3/role", 2, { role: "user" })).status,
        200,
        "committee leadership can restore the managed account role",
      );
      const config = await call("GET", "/config", 2);
      assert.equal(
        config.status,
        200,
        "highest-only configuration API works without roster verification",
      );
      assert.equal(
        (await config.json()).records,
        3,
        "private records are visible to committee leadership",
      );
      const records = await (
        await call("GET", "/records?status=approved", 2)
      ).json();
      assert.ok(
        records.some((row) => row.id === 12),
        "level 5 record is visible at stored class access level 0",
      );
      const committeeHistory = await (
        await call("GET", "/committee-history", 2)
      ).json();
      assert.ok(
        committeeHistory.some((row) => row.id === 80),
        "committee leadership can read level 5 unpublished committee history",
      );
      const topics = await (await call("GET", "/topics", 2)).json();
      assert.ok(
        topics.some((row) => row.id === 80),
        "committee leadership can read level 5 unpublished topics",
      );
      const roster = await (await call("GET", "/roster", 2)).json();
      assert.ok(
        roster.some((row) => row.exam_no === "0424251555" && row.biography_id),
        "committee leadership can inspect level 5 biographies in roster reads",
      );
      assert.equal(
        (await call("PUT", "/config", 2, { defaultGrade: "七下" })).status,
        200,
        "committee configuration can be changed server-side",
      );
      assert.equal(
        (await call("GET", "/config", 3)).status,
        403,
        "ordinary accounts cannot access admin APIs",
      );
      assert.equal(
        (await call("PUT", "/config", 3, { defaultGrade: "九上" })).status,
        403,
        "forged frontend state cannot authorize a management write",
      );
      assert.equal(
        (
          await call("POST", "/roster", 3, {
            entries: [
              { examNo: "0424251556", legalName: "Synthetic Executive" },
            ],
          })
        ).status,
        403,
        "ordinary accounts cannot mint activation credentials",
      );

      const issued = await call("POST", "/roster", 5, {
        entries: [{ examNo: "0424251556", legalName: "Synthetic Executive" }],
      });
      assert.equal(issued.status, 200);
      assert.equal((await issued.json()).issued.length, 1);
      adapter.database
        .prepare(
          `UPDATE class_roster
          SET activation_expires_at=datetime('now','-1 day') WHERE exam_no=?`,
        )
        .run("0424251556");
      const unavailable = await call("POST", "/auth/roster/activate", 2, {});
      assert.equal(unavailable.status, 503, "online verifier is unavailable");
      assert.equal(
        adapter.database
          .prepare("SELECT roster_exam_no FROM users WHERE id=2")
          .get().roster_exam_no,
        null,
      );
      // Construct a previously formally verified synthetic member for the
      // existing independent leadership continuity assertions below.
      adapter.database
        .prepare(
          "UPDATE class_roster SET bound_at=datetime('now'),activation_token_hash=NULL,activation_expires_at=NULL WHERE exam_no=?",
        )
        .run("0424251556");
      adapter.database
        .prepare("UPDATE users SET roster_exam_no=?,access_level=1 WHERE id=2")
        .run("0424251556");
      const bound = adapter.database
        .prepare(
          "SELECT role,access_level,roster_exam_no FROM users WHERE id=2",
        )
        .get();
      assert.deepEqual(
        { ...bound },
        {
          role: "ExecutiveDeputyChair",
          access_level: 1,
          roster_exam_no: "0424251556",
        },
      );
      const identity = await (await call("GET", "/auth/me", 2)).json();
      assert.equal(identity.rosterVerified, true);
      assert.deepEqual(
        Object.keys(identity).sort(),
        ["accessLevel", "id", "role", "rosterVerified", "username"],
        "the existing /auth/me contract remains unchanged",
      );
      const rosterIdentityResponse = await call(
        "GET",
        "/auth/roster/identity",
        2,
      );
      assert.equal(
        rosterIdentityResponse.headers.get("Cache-Control"),
        "private, no-store",
      );
      const rosterIdentity = await rosterIdentityResponse.json();
      assert.deepEqual(rosterIdentity, {
        rosterVerified: true,
        attemptsRemaining: 5,
        retryAt: null,
        cooldownUntil: null,
        rosterIdentity: {
          examNo: "0424251556",
          legalName: "Synthetic Executive",
        },
      });
      assert.equal(
        (await call("GET", "/users", 2)).status,
        200,
        "management remains available after identity activation",
      );
      assert.equal(
        (await call("GET", "/config", 2)).status,
        200,
        "highest-only routes remain available after activation",
      );
      assert.equal(
        (
          await call("POST", "/auth/roster/activate", 2, {
            examNo: "0424251556",
            legalName: "Synthetic Executive",
          })
        ).status,
        409,
        "bound identity cannot be activated again",
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} protects roster activation and biography ownership using isolated D1`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = {
      DB: adapter,
      JWT_SECRET,
      ROSTER_CREDENTIAL_SECRET:
        "synthetic-only-roster-credential-secret-32-bytes-minimum",
    };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      for (const examNo of ["0424251500", "0424251561"]) {
        const outOfRange = await call("POST", "/roster", 5, {
          entries: [{ examNo, legalName: "Synthetic Invalid Range" }],
        });
        assert.equal(
          outOfRange.status,
          400,
          `${examNo} falls outside the candidate interval`,
        );
      }
      const boundaryImport = await call("POST", "/roster", 5, {
        entries: [
          { examNo: "0424251501", legalName: "Synthetic Lower Boundary" },
          { examNo: "0424251560", legalName: "Synthetic Upper Boundary" },
        ],
      });
      assert.equal(boundaryImport.status, 200);
      const boundaryCredentials = (await boundaryImport.json()).issued;
      assert.equal(
        boundaryCredentials.length,
        2,
        "both candidate interval endpoints are accepted",
      );
      for (const [index, entry] of boundaryCredentials.entries()) {
        const boundaryActivation = await call("POST", "/auth/activate", null, {
          examNo: entry.examNo,
          legalName:
            entry.examNo === "0424251501"
              ? "Synthetic Lower Boundary"
              : "Synthetic Upper Boundary",
          activationCredential: entry.activationCredential,
          username: `synthetic-boundary-${index}`,
          password: "synthetic-boundary-password",
        });
        assert.equal(
          boundaryActivation.status,
          201,
          `${entry.examNo} passes exact activation validation`,
        );
      }

      const importResponse = await call("POST", "/roster", 5, {
        entries: [{ examNo: "0424251557", legalName: "Synthetic Student" }],
      });
      assert.equal(importResponse.status, 200);
      const issuance = await importResponse.json();
      assert.equal(issuance.issued.length, 1);
      const activationCredential = issuance.issued[0].activationCredential;
      assert.equal(typeof activationCredential, "string");
      const roster = await (await call("GET", "/roster", 5)).json();
      assert.equal(
        JSON.stringify(roster).includes(activationCredential),
        false,
        "credential is returned once and never from roster reads",
      );
      assert.equal(
        JSON.stringify(roster).includes("activation_token_hash"),
        false,
      );

      const activation = {
        examNo: "0424251557",
        legalName: "Synthetic Student",
        activationCredential,
        username: "synthetic-activated",
        password: "synthetic-test-password",
      };
      const activationAttempts = await Promise.all([
        call("POST", "/auth/activate", null, activation),
        call("POST", "/auth/activate", null, {
          ...activation,
          username: "synthetic-racing-account",
        }),
      ]);
      assert.deepEqual(
        activationAttempts.map((response) => response.status).sort(),
        [201, 400],
        "concurrent activation attempts atomically consume the one-time credential once",
      );
      const activatedResponse = activationAttempts.find(
        (response) => response.status === 201,
      );
      const failedRace = activationAttempts.find(
        (response) => response.status === 400,
      );
      assert.equal((await activatedResponse.json()).user.accessLevel, 1);
      const genericActivationError = (await failedRace.json()).error;
      const boundUser = adapter.database
        .prepare(
          "SELECT id, access_level, roster_exam_no FROM users WHERE roster_exam_no='0424251557'",
        )
        .get();
      assert.equal(boundUser.access_level, 1);
      assert.equal(boundUser.roster_exam_no, "0424251557");
      const activatedUserId = boundUser.id;

      const accessRevision = adapter.database
        .prepare("SELECT revision FROM users WHERE id=?")
        .get(activatedUserId).revision;
      const accessMutation = {
        idempotencyKey: "synthetic-access-level-op-001",
        ifMatch: accessRevision,
      };
      const accessBefore = adapter.database
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'",
        )
        .get().count;
      const accessUpdate = await call(
        "PUT",
        `/users/${activatedUserId}/access-level`,
        1,
        { accessLevel: 2 },
        accessMutation,
      );
      assert.equal(accessUpdate.status, 200);
      assert.equal((await accessUpdate.json()).revision, accessRevision + 1);
      const accessReplay = await call(
        "PUT",
        `/users/${activatedUserId}/access-level`,
        1,
        { accessLevel: 2 },
        accessMutation,
      );
      assert.equal(accessReplay.status, 200);
      assert.equal(accessReplay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM users WHERE id=?")
          .get(activatedUserId).revision,
        accessRevision + 1,
        "same access-level operation replays without incrementing revision twice",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'",
          )
          .get().count,
        accessBefore + 1,
        "same access-level operation creates exactly one audit row",
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/users/${activatedUserId}/access-level`,
            2,
            { accessLevel: 3 },
            {
              idempotencyKey: "synthetic-access-denied-001",
              ifMatch: accessRevision + 1,
            },
          )
        ).status,
        403,
        "API rejects an unauthorized access-level change before the mutation journal",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'",
          )
          .get().count,
        accessBefore + 1,
      );

      const reuse = await call("POST", "/auth/activate", null, {
        ...activation,
        username: "synthetic-replay",
      });
      const unknown = await call("POST", "/auth/activate", null, {
        ...activation,
        examNo: "0424251556",
        username: "synthetic-unknown",
      });
      assert.equal(reuse.status, 400);
      assert.equal(unknown.status, 400);
      const reuseError = (await reuse.json()).error;
      const unknownError = (await unknown.json()).error;
      assert.equal(
        reuseError,
        unknownError,
        "invalid, unknown and already-consumed activation attempts share one error",
      );
      assert.equal(
        genericActivationError,
        unknownError,
        "concurrent replay failure uses the same non-enumerating error",
      );
      tokens[activatedUserId] = await tokenModule.signJWT(
        { userId: activatedUserId },
        JWT_SECRET,
      );

      const createBio = await call("POST", "/biographies/me", activatedUserId, {
        title: "Synthetic Biography",
        body: "synthetic-only biography body",
        relatedRecordIds: [10],
      });
      assert.equal(createBio.status, 201);
      const biographyId = (await createBio.json()).id;
      assert.equal(
        (
          await call("POST", "/biographies/me", activatedUserId, {
            body: "duplicate",
          })
        ).status,
        409,
        "one authenticated account can create at most one biography",
      );
      assert.equal(
        (
          await call("PUT", `/biographies/${biographyId}`, 4, {
            body: "wrong-owner-write",
          })
        ).status,
        403,
      );
      const ownEdit = await call(
        "PUT",
        `/biographies/${biographyId}`,
        activatedUserId,
        { body: "synthetic owner revision", status: "hidden" },
      );
      assert.equal(ownEdit.status, 200);
      assert.equal(
        (await ownEdit.json()).status,
        "published",
        "owner edits publish directly and cannot hide their biography",
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/biographies/${biographyId}`,
            5,
            {
              body: "synthetic committee revision",
              status: "hidden",
            },
            { ifMatch: 2 },
          )
        ).status,
        200,
      );
      const revisions = await (
        await call("GET", `/biographies/${biographyId}/revisions`, 5)
      ).json();
      assert.deepEqual(
        revisions.map((revision) => revision.editor_kind).sort(),
        ["committee", "owner", "owner"],
      );
      const ownerView = await (
        await call("GET", "/biographies/me", activatedUserId)
      ).json();
      assert.equal(
        ownerView.status,
        "hidden",
        "committee can hide the biography after owner publication",
      );
      assert.deepEqual(
        await (await call("GET", "/biographies", 4)).json(),
        [],
        "hidden biography does not appear in the published reader list",
      );

      const rosterRevision = adapter.database
        .prepare("SELECT revision FROM class_roster WHERE exam_no='0424251557'")
        .get().revision;
      const revokeMutation = {
        idempotencyKey: "fixture-roster-revoke",
        ifMatch: rosterRevision,
      };
      const revokeBefore = adapter.database
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE action='roster_revoke'",
        )
        .get().count;
      const revoke = await call(
        "POST",
        "/roster/0424251557/revoke",
        5,
        {},
        revokeMutation,
      );
      assert.equal(revoke.status, 200);
      const revokeReplay = await call(
        "POST",
        "/roster/0424251557/revoke",
        5,
        {},
        revokeMutation,
      );
      assert.equal(revokeReplay.status, 200);
      assert.equal(revokeReplay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='roster_revoke'",
          )
          .get().count,
        revokeBefore + 1,
        "same revoke operation writes only one audit row",
      );
      const staleRevoke = await call(
        "POST",
        "/roster/0424251557/revoke",
        5,
        {},
        {
          idempotencyKey: "fixture-roster-stale-revoke",
          ifMatch: rosterRevision,
        },
      );
      assert.equal(
        staleRevoke.status,
        409,
        "a new operation cannot reuse the old roster revision",
      );
      const revokedUser = adapter.database
        .prepare("SELECT access_level, roster_exam_no FROM users WHERE id=?")
        .get(activatedUserId);
      assert.equal(revokedUser.access_level, 0);
      assert.equal(revokedUser.roster_exam_no, null);
      const revokedEntry = adapter.database
        .prepare(
          "SELECT bound_at, revoked_at FROM class_roster WHERE exam_no='0424251557'",
        )
        .get();
      assert.equal(revokedEntry.bound_at, null);
      assert.ok(revokedEntry.revoked_at);

      const reissueResponse = await call("POST", "/roster", 5, {
        entries: [{ examNo: "0424251557", legalName: "Synthetic Student" }],
      });
      assert.equal(
        reissueResponse.status,
        200,
        "an explicitly revoked unbound entry can be reissued by an administrator",
      );
      const reissuedCredential = (await reissueResponse.json()).issued[0]
        .activationCredential;
      assert.notEqual(reissuedCredential, activationCredential);
      const rebound = await call("POST", "/auth/activate", null, {
        ...activation,
        activationCredential: reissuedCredential,
        username: "synthetic-rebound",
      });
      assert.equal(rebound.status, 201);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM users WHERE roster_exam_no='0424251557'",
          )
          .get().count,
        1,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} preserves inaccessible associations while editing visible content`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      const created = await call("POST", "/committee-history", 6, {
        title: "关联测试",
        relatedRecordIds: [10, 11],
      });
      const id = (await created.json()).id;
      const visible = await (
        await call("GET", `/committee-history/${id}`, 5)
      ).json();
      assert.deepEqual(visible.related_record_ids, [10]);
      assert.equal(
        (
          await call("PUT", `/committee-history/${id}`, 5, {
            body: "edited",
            relatedRecordIds: [],
          })
        ).status,
        200,
      );
      assert.deepEqual(
        JSON.parse(
          adapter.database
            .prepare(
              "SELECT related_record_ids FROM committee_history WHERE id=?",
            )
            .get(id).related_record_ids,
        ),
        [11],
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/committee-history/${id}`,
            5,
            { relatedRecordIds: [11] },
            { ifMatch: 2 },
          )
        ).status,
        400,
      );
      adapter.database
        .prepare(
          "INSERT INTO biographies (id, owner_user_id, title, related_record_ids) VALUES (50, 3, '列传', '[10,11]')",
        )
        .run();
      const bioBefore = await (await call("GET", "/biographies", 5)).json();
      assert.deepEqual(
        bioBefore.find((row) => row.id === 50).related_record_ids,
        [10],
      );
      assert.equal(
        (
          await call("PUT", "/biographies/50", 5, {
            body: "edited",
            relatedRecordIds: [],
          })
        ).status,
        200,
      );
      assert.deepEqual(
        JSON.parse(
          adapter.database
            .prepare("SELECT related_record_ids FROM biographies WHERE id=50")
            .get().related_record_ids,
        ),
        [11],
      );
      const revisions = await (
        await call("GET", "/biographies/50/revisions", 5)
      ).json();
      assert.ok(revisions.length > 0);
      assert.ok(
        revisions.every(
          (row) => !JSON.parse(row.snapshot).relatedRecordIds.includes(11),
        ),
      );
      assert.equal(
        (await call("PUT", "/topics/20", 5, { recordIds: [] })).status,
        200,
      );
      assert.deepEqual(
        adapter.database
          .prepare("SELECT record_id FROM topic_records WHERE topic_id=20")
          .all()
          .map((row) => row.record_id),
        [11],
      );
      adapter.database
        .prepare(
          "INSERT INTO topics (id,title,access_level,status,created_by) VALUES (22,'已撤回',0,'withdrawn',5)",
        )
        .run();
      adapter.database
        .prepare(
          "UPDATE commemorations SET related_topic_ids='[20,21,22]' WHERE id=30",
        )
        .run();
      const commemoration = (
        await (await call("GET", "/commemorations?all=1", 5)).json()
      ).find((row) => row.id === 30);
      assert.deepEqual(commemoration.related_topic_ids, [20]);
      assert.equal(
        (
          await call("PUT", "/commemorations/30", 5, {
            title: "纪念",
            month: 4,
            day: 2,
            relatedRecordIds: [],
            relatedTopicIds: [],
            enabled: true,
          })
        ).status,
        200,
      );
      const row = adapter.database
        .prepare(
          "SELECT related_record_ids, related_topic_ids FROM commemorations WHERE id=30",
        )
        .get();
      assert.deepEqual(JSON.parse(row.related_record_ids), [11]);
      assert.deepEqual(JSON.parse(row.related_topic_ids), [21, 22]);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} biography owner cannot read or associate inaccessible drafts`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [4, 5])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO records (id,title,grade,content,date,type,status,access_level,author_id) VALUES (12,'draft','八上','private','2026-04-02','zhengshi','draft',0,5)",
        )
        .run();
      assert.equal(
        (await call("POST", "/biographies/me", 4, { title: {}, body: "text" }))
          .status,
        400,
        "malformed titles are rejected without an internal error",
      );
      assert.equal(
        (
          await call("POST", "/biographies/me", 4, {
            body: "text",
            relatedRecordIds: [12],
          })
        ).status,
        400,
      );
      const created = await call("POST", "/biographies/me", 4, {
        body: "text",
        relatedRecordIds: [10],
      });
      assert.equal(created.status, 201);
      const id = (await created.json()).id;
      assert.equal(
        (await call("PUT", `/biographies/${id}`, 4, { title: {} })).status,
        400,
      );
      adapter.database
        .prepare(
          "UPDATE biographies SET related_record_ids='[10,12]' WHERE id=?",
        )
        .run(id);
      const addRevision = adapter.database.prepare(
        "INSERT INTO biography_revisions (biography_id,editor_user_id,editor_kind,snapshot) VALUES (?,5,'committee',?)",
      );
      addRevision.run(
        id,
        JSON.stringify({ accessLevel: 0, relatedRecordIds: [10, 12] }),
      );
      addRevision.run(
        id,
        JSON.stringify({
          accessLevel: 2,
          body: "SYNTHETIC-RESTRICTED-REVISION",
          relatedRecordIds: [],
        }),
      );
      addRevision.run(
        id,
        JSON.stringify({
          body: "SYNTHETIC-UNKNOWN-LEVEL",
          relatedRecordIds: [],
        }),
      );
      assert.deepEqual(
        (await (await call("GET", "/biographies/me", 4)).json())
          .related_record_ids,
        [10],
      );
      const revisions = await (
        await call("GET", `/biographies/${id}/revisions`, 4)
      ).json();
      assert.ok(
        revisions.every(
          (row) => !JSON.parse(row.snapshot).relatedRecordIds.includes(12),
        ),
      );
      assert.ok(
        revisions.some((row) =>
          JSON.parse(row.snapshot).relatedRecordIds.includes(10),
        ),
      );
      assert.ok(
        !JSON.stringify(revisions).includes("SYNTHETIC-RESTRICTED-REVISION"),
      );
      assert.ok(!JSON.stringify(revisions).includes("SYNTHETIC-UNKNOWN-LEVEL"));
      adapter.database
        .prepare("UPDATE users SET access_level=2 WHERE id=4")
        .run();
      const elevatedRevisions = await (
        await call("GET", `/biographies/${id}/revisions`, 4)
      ).json();
      assert.ok(
        JSON.stringify(elevatedRevisions).includes(
          "SYNTHETIC-RESTRICTED-REVISION",
        ),
      );
      assert.ok(
        !JSON.stringify(elevatedRevisions).includes("SYNTHETIC-UNKNOWN-LEVEL"),
      );
      assert.equal(
        (await call("PUT", `/biographies/${id}`, 4, { relatedRecordIds: [12] }))
          .status,
        400,
      );
      assert.equal(
        (await call("PUT", `/biographies/${id}`, 4, { relatedRecordIds: [] }))
          .status,
        200,
      );
      assert.deepEqual(
        JSON.parse(
          adapter.database
            .prepare("SELECT related_record_ids FROM biographies WHERE id=?")
            .get(id).related_record_ids,
        ),
        [12],
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} scopes idempotent editorial writes and rejects stale revisions`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      const createKey = "synthetic-editor-create-key-001";
      const createBody = {
        title: "SYNTHETIC-IDEMPOTENT-CREATE",
        body: "synthetic body",
        accessLevel: 0,
      };
      const first = await call("POST", "/committee-history", 5, createBody, {
        idempotencyKey: createKey,
      });
      const firstJson = await first.json();
      assert.equal(first.status, 201);
      const replay = await call("POST", "/committee-history", 5, createBody, {
        idempotencyKey: createKey,
      });
      assert.equal(replay.status, 201);
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.deepEqual(await replay.json(), firstJson);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM committee_history WHERE title='SYNTHETIC-IDEMPOTENT-CREATE'",
          )
          .get().count,
        1,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='create_committee_history'",
          )
          .get().count,
        1,
        "same-key replay does not create a second audit record",
      );

      assert.equal(
        (
          await call(
            "POST",
            "/committee-history",
            5,
            { ...createBody, title: "SYNTHETIC-DIFFERENT-BODY" },
            { idempotencyKey: createKey },
          )
        ).status,
        409,
        "one key cannot be reused for a different request body",
      );
      assert.equal(
        (
          await call(
            "POST",
            "/topics",
            5,
            { title: "SYNTHETIC-CROSS-SCOPE" },
            { idempotencyKey: createKey },
          )
        ).status,
        409,
        "the path and operation are part of the idempotency scope",
      );
      assert.equal(
        (
          await call("POST", "/committee-history", 5, createBody, {
            idempotencyKey: null,
          })
        ).status,
        428,
        "editorial writes require a caller-supplied idempotency key",
      );

      const otherActor = await call(
        "POST",
        "/committee-history",
        6,
        createBody,
        { idempotencyKey: createKey },
      );
      assert.equal(
        otherActor.status,
        201,
        "the same key is isolated by authenticated actor",
      );
      assert.notEqual((await otherActor.json()).id, firstJson.id);

      const concurrentTarget = await call(
        "POST",
        "/committee-history",
        5,
        {
          title: "SYNTHETIC-CONCURRENT-TARGET",
          body: "before",
          accessLevel: 0,
        },
        { idempotencyKey: "synthetic-concurrent-create-key" },
      );
      const concurrentId = (await concurrentTarget.json()).id;
      const concurrentWrites = [
        {
          key: "synthetic-concurrent-update-key-a",
          body: { title: "SYNTHETIC-CONCURRENT-A" },
        },
        {
          key: "synthetic-concurrent-update-key-b",
          body: { title: "SYNTHETIC-CONCURRENT-B" },
        },
      ];
      const concurrentResponses = await Promise.all(
        concurrentWrites.map((write) =>
          call("PUT", `/committee-history/${concurrentId}`, 5, write.body, {
            idempotencyKey: write.key,
            ifMatch: 1,
          }),
        ),
      );
      assert.deepEqual(
        concurrentResponses.map((response) => response.status).sort(),
        [200, 409],
        "two different writes using one revision cannot both commit",
      );
      const winnerIndex = concurrentResponses.findIndex(
        (response) => response.status === 200,
      );
      const winnerResponseBody = await concurrentResponses[winnerIndex].json();
      const winner = concurrentWrites[winnerIndex];
      const updateAudits = adapter.database
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE action='update_committee_history'",
        )
        .get().count;
      assert.equal(
        updateAudits,
        1,
        "a stale concurrent write does not add an audit record",
      );
      const winnerReplay = await call(
        "PUT",
        `/committee-history/${concurrentId}`,
        5,
        winner.body,
        { idempotencyKey: winner.key, ifMatch: 1 },
      );
      assert.equal(
        winnerReplay.status,
        200,
        "same-key retry is replayed before the now-stale revision check",
      );
      assert.deepEqual(await winnerReplay.json(), winnerResponseBody);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='update_committee_history'",
          )
          .get().count,
        1,
        "same-key retry does not duplicate update audit rows",
      );

      const levelTarget = await call(
        "POST",
        "/committee-history",
        6,
        { title: "SYNTHETIC-LEVEL-RETRY", body: "public", accessLevel: 0 },
        { idempotencyKey: "synthetic-level-create-key" },
      );
      const levelId = (await levelTarget.json()).id;
      const levelChange = { accessLevel: 2, title: "SYNTHETIC-LEVEL-CHANGED" };
      assert.equal(
        (
          await call("PUT", `/committee-history/${levelId}`, 6, levelChange, {
            idempotencyKey: "synthetic-level-change-key",
            ifMatch: 1,
          })
        ).status,
        200,
      );
      adapter.database
        .prepare("UPDATE users SET access_level=0 WHERE id=6")
        .run();
      assert.equal(
        (
          await call("PUT", `/committee-history/${levelId}`, 6, levelChange, {
            idempotencyKey: "synthetic-level-change-key",
            ifMatch: 1,
          })
        ).status,
        404,
        "a retry cannot return a cached result after the actor loses access to the target",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level' AND target_type='committee_history'",
          )
          .get().count,
        1,
        "authorization-failing replay creates no second audit event",
      );

      const timelineEntry = adapter.database
        .prepare(
          "SELECT id, revision FROM timeline_entries WHERE source_type='record' AND source_id=10",
        )
        .get();
      const timelineDelete = {
        idempotencyKey: "synthetic-timeline-remove-key-001",
        ifMatch: timelineEntry.revision,
      };
      const timelineAuditBefore = adapter.database
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_timeline_entry'",
        )
        .get().count;
      const timelineRemove = await call(
        "DELETE",
        `/timeline/${timelineEntry.id}`,
        5,
        undefined,
        timelineDelete,
      );
      assert.equal(timelineRemove.status, 200);
      const timelineRemoveBody = await timelineRemove.json();
      const timelineReplay = await call(
        "DELETE",
        `/timeline/${timelineEntry.id}`,
        5,
        undefined,
        timelineDelete,
      );
      assert.equal(
        timelineReplay.status,
        200,
        "same-key timeline removal replays after soft removal",
      );
      assert.equal(timelineReplay.headers.get("Idempotency-Replayed"), "true");
      assert.deepEqual(await timelineReplay.json(), timelineRemoveBody);
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM timeline_entries WHERE id=?")
          .get(timelineEntry.id).revision,
        timelineEntry.revision + 1,
        "a replay does not increment the mapping revision twice",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_timeline_entry'",
          )
          .get().count,
        timelineAuditBefore + 1,
        "a replay creates exactly one removal audit",
      );
      assert.equal(
        (await (await call("GET", "/timeline", 5)).json()).some(
          (entry) => entry.id === timelineEntry.id,
        ),
        false,
        "removed timeline mappings are excluded from reads",
      );
      assert.ok(
        adapter.database.prepare("SELECT id FROM records WHERE id=10").get(),
        "removing a mapping preserves its source history",
      );

      const timelineRestore = await call(
        "POST",
        "/timeline",
        5,
        {
          sourceType: "record",
          sourceId: 10,
          summary: "SYNTHETIC-RESTORED-MAPPING",
        },
        { idempotencyKey: "synthetic-timeline-restore-key-001", ifMatch: 0 },
      );
      assert.equal(
        timelineRestore.status,
        201,
        "an editor can re-add a removed mapping without recreating the source",
      );
      const restoredBody = await timelineRestore.json();
      assert.equal(restoredBody.id, timelineEntry.id);
      assert.equal(
        restoredBody.revision,
        timelineEntry.revision + 2,
        "restoring a soft-removed timeline mapping returns its latest revision",
      );
      assert.equal(
        (await (await call("GET", "/timeline", 5)).json()).some(
          (entry) => entry.id === timelineEntry.id,
        ),
        true,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} filters committee events by verified term dates and access`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {
      2: await signJWT({ userId: 2 }, JWT_SECRET),
      5: await signJWT({ userId: 5 }, JWT_SECRET),
    };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (path, userId = null) =>
      appCall(implementation, env, "GET", path, userId);
    try {
      const insert = adapter.database.prepare(
        "INSERT INTO committee_history (id,title,event_date,status,access_level) VALUES (?,?,?,?,?)",
      );
      const future = adapter.database
        .prepare("SELECT date('now', '+8 hours', '+1 day') AS day")
        .get().day;
      const entries = [
        [40, "2025-09-03", "published", 0],
        [41, "2025-09-04", "published", 0],
        [42, "2026-01-21", "published", 0],
        [43, "2026-01-22", "published", 0],
        [44, "2026-03-02", "published", 0],
        [45, "2026-06-26", "published", 0],
        [46, "2026-06-27", "published", 0],
        [47, "2026-09-01", "published", 0],
        [48, "2026-04-02", "draft", 0],
        [49, "2026-04-02", "published", 2],
        [50, "", "published", 0],
        [51, future, "published", 0],
      ];
      for (const [id, date, status, level] of entries)
        insert.run(id, `Synthetic ${id}`, date, status, level);
      const map = adapter.database.prepare(
        "INSERT INTO timeline_entries (source_type,source_id,summary,created_by) VALUES ('committee_history',?,'synthetic',5)",
      );
      for (const [id] of entries) map.run(id);
      const ids = (rows) =>
        rows
          .filter((row) => row.source_type === "committee_history")
          .map((row) => row.source_id)
          .sort((a, b) => a - b);
      assert.deepEqual(
        ids(await (await call("/timeline?semester=七上")).json()),
        [41, 42],
      );
      assert.deepEqual(
        ids(await (await call("/timeline?semester=七上&year=2025")).json()),
        [41],
      );
      assert.deepEqual(
        ids(await (await call("/timeline?semester=七下&year=2026")).json()),
        [44, 45],
      );
      assert.deepEqual(
        ids(await (await call("/timeline?semester=七下&year=2026", 5)).json()),
        [44, 45, 48],
      );
      const committeeOnly = await (
        await call("/timeline?semester=八上&year=2026&source=committee_history")
      ).json();
      assert.deepEqual(
        committeeOnly.map((row) => row.source_type),
        ["committee_history"],
      );
      assert.deepEqual(ids(committeeOnly), [47]);
      const recordOnly = await (
        await call("/timeline?semester=八上&year=2026&source=record")
      ).json();
      assert.ok(
        recordOnly.length > 0 &&
          recordOnly.every((row) => row.source_type === "record"),
      );
      assert.equal((await call("/timeline?source=unknown")).status, 400);
      assert.deepEqual(
        ids(await (await call("/timeline?semester=八上")).json()),
        [47],
      );
      assert.deepEqual(
        ids(await (await call("/timeline?semester=八下")).json()),
        [],
      );
      assert.ok(
        (await (await call("/timeline?semester=八上")).json()).some(
          (row) => row.source_type === "record" && row.source_id === 10,
        ),
        "record semester remains based on its explicit grade",
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} requires independent roster verification for character associations`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [2, 4, 5])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO characters (id,name) VALUES (70,'Synthetic person'),(71,'Wrong person')",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO biographies (id,owner_user_id,character_id,title,body,related_record_ids) VALUES (80,4,71,'Synthetic biography','body','malformed')",
        )
        .run();
      const path = "/roster/0424251558/character";
      assert.equal(
        (await call("POST", path, 5, { characterId: 70, biographyRevision: 1 }))
          .status,
        403,
        "roster managers below Lv.5 cannot probe restricted character assignments",
      );
      adapter.database
        .prepare("UPDATE users SET access_level=5 WHERE id IN (2,4,5)")
        .run();
      adapter.database.exec(
        `INSERT OR IGNORE INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251525','Synthetic authorized manager',datetime('now')),('0424251526','Synthetic authorized member',datetime('now')); UPDATE users SET roster_exam_no='0424251525' WHERE id=5 AND roster_exam_no IS NULL; UPDATE users SET roster_exam_no='0424251526' WHERE id=2 AND roster_exam_no IS NULL;`,
      );
      for (const role of [
        "user",
        "MaterialCollector",
        "DraftWriter",
        "Reviewer",
        "SupervisorGeneral",
        "DeputySupervisor",
        "Chairperson",
        "ExecutiveDeputyChair",
      ]) {
        adapter.database
          .prepare("UPDATE users SET role=? WHERE id=2")
          .run(role);
        const attempt = await call("POST", path, 2, {
          characterId: 71,
          biographyRevision: 1,
        });
        assert.equal(
          attempt.status,
          [
            "SupervisorGeneral",
            "DeputySupervisor",
            "Chairperson",
            "ExecutiveDeputyChair",
          ].includes(role)
            ? 400
            : 403,
          `${role} follows the roster-management boundary`,
        );
      }
      assert.equal(
        (await call("POST", path, 4, { characterId: 70, biographyRevision: 1 }))
          .status,
        403,
      );
      adapter.database
        .prepare("UPDATE users SET role='SupervisorGeneral' WHERE id=4")
        .run();
      assert.equal(
        (await call("POST", path, 4, { characterId: 70, biographyRevision: 1 }))
          .status,
        403,
        "a privileged owner cannot verify their own identity",
      );
      adapter.database.prepare("UPDATE users SET role='user' WHERE id=4").run();
      assert.equal(
        (await call("POST", path, 5, { characterId: 71, biographyRevision: 1 }))
          .status,
        400,
      );
      const before = await (await call("GET", "/biographies", null)).json();
      assert.equal(
        before.find((row) => row.id === 80).character_id,
        null,
        "legacy association is not trusted",
      );
      assert.equal(
        before.find((row) => row.id === 80).person_name,
        null,
        "a mismatched legacy association is not attributed to a person",
      );
      const response = await call(
        "POST",
        path,
        5,
        { characterId: 70, biographyRevision: 1 },
        { ifMatch: 1 },
      );
      assert.equal(response.status, 200);
      const corrected = adapter.database
        .prepare("SELECT character_id,revision FROM biographies WHERE id=80")
        .get();
      assert.equal(corrected.character_id, 70);
      assert.equal(corrected.revision, 2);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM biography_revisions WHERE biography_id=80",
          )
          .get().count,
        1,
      );
      assert.equal(
        JSON.parse(
          adapter.database
            .prepare(
              "SELECT snapshot FROM biography_revisions WHERE biography_id=80",
            )
            .get().snapshot,
        ).relatedRecordIdsRaw,
        "malformed",
        "a malformed legacy association is retained for recovery",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='verify_biography_identity'",
          )
          .get().count,
        1,
      );
      const identityAudit = JSON.parse(
        adapter.database
          .prepare(
            "SELECT details FROM audit_logs WHERE action='verify_biography_identity'",
          )
          .get().details,
      );
      assert.equal(identityAudit.characterId, 70);
      assert.equal(identityAudit.biographyCharacterId, 71);
      assert.match(identityAudit.rosterHash, /^[a-f0-9]{64}$/);
      const after = await (await call("GET", "/biographies", null)).json();
      assert.equal(after.find((row) => row.id === 80).character_id, 70);
      assert.equal(
        after.find((row) => row.id === 80).person_name,
        "Synthetic person",
      );
      assert.equal(
        (await call("PUT", "/characters/70", 5, { name: "Changed" })).status,
        409,
        "verified characters cannot be renamed behind the roster administrator",
      );
      assert.equal(
        (await call("DELETE", "/characters/70", 5)).status,
        409,
        "deleting a character cannot cascade-delete its biography",
      );
      assert.equal(
        (
          await call(
            "PUT",
            "/biographies/80",
            4,
            { characterId: 71 },
            { ifMatch: 2 },
          )
        ).status,
        403,
      );
      adapter.database
        .prepare("UPDATE biographies SET access_level=5 WHERE id=80")
        .run();
      adapter.database
        .prepare("UPDATE users SET access_level=0 WHERE id=5")
        .run();
      const limitedRoster = await (await call("GET", "/roster", 5)).json();
      assert.equal(
        limitedRoster.find((row) => row.exam_no === "0424251558").biography_id,
        null,
        "a roster administrator cannot read a biography above their access level",
      );
      assert.equal(
        (await call("DELETE", "/characters/70", 5)).status,
        403,
        "a lower-level administrator cannot probe restricted character associations by deletion",
      );
      assert.equal(
        (await call("PUT", "/characters/70", 5, { name: "Probe" })).status,
        403,
        "a lower-level editor cannot probe roster bindings by renaming",
      );
      assert.equal(
        (
          await call("PUT", "/characters/70", 5, {
            name: "Synthetic person",
            desc: "updated synthetic description",
          })
        ).status,
        200,
        "other character details remain editable at the existing role level",
      );
      adapter.database
        .prepare("UPDATE biographies SET access_level=0 WHERE id=80")
        .run();
      adapter.database
        .prepare("UPDATE users SET access_level=5 WHERE id=5")
        .run();
      adapter.database.exec(
        `INSERT OR IGNORE INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251525','Synthetic authorized manager',datetime('now')); UPDATE users SET roster_exam_no='0424251525' WHERE id=5 AND roster_exam_no IS NULL;`,
      );
      assert.equal(
        (
          await call(
            "POST",
            path,
            5,
            { characterId: null, biographyRevision: 1 },
            { ifMatch: 2 },
          )
        ).status,
        409,
      );
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251559','Synthetic person',datetime('now'))",
        )
        .run();
      assert.equal(
        (
          await call("POST", "/roster/0424251559/character", 5, {
            characterId: 70,
            biographyRevision: null,
          })
        ).status,
        409,
        "the same character cannot be claimed by a second authenticated person",
      );
      adapter.database
        .prepare("UPDATE characters SET name='Renamed' WHERE id=70")
        .run();
      assert.equal(
        (await (await call("GET", "/biographies", null)).json()).find(
          (row) => row.id === 80,
        ).character_id,
        null,
        "a changed character name invalidates the verified association",
      );
      assert.equal(
        (await call("POST", "/roster/0424251558/revoke", 5, {}, { ifMatch: 2 }))
          .status,
        200,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT COUNT(*) AS count FROM roster_character_bindings")
          .get().count,
        0,
      );
      assert.equal(
        (
          await call(
            "PUT",
            "/biographies/80",
            5,
            { characterId: null },
            { ifMatch: 2 },
          )
        ).status,
        200,
        "a supervisor can release an orphaned association after revocation",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT character_id FROM biographies WHERE id=80")
          .get().character_id,
        null,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} rejects an owner write when identity is revoked during the request`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [4, 5])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO biographies (id,owner_user_id,title,body) VALUES (80,4,'Synthetic','before')",
        )
        .run();
      let release, reached;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const paused = new Promise((resolve) => {
        reached = resolve;
      });
      const prepare = adapter.prepare.bind(adapter);
      adapter.prepare = (sql) => {
        const statement = prepare(sql);
        if (sql !== "SELECT * FROM biographies WHERE id=?") return statement;
        return {
          ...statement,
          bind(...values) {
            const bound = statement.bind(...values);
            return {
              ...bound,
              async first() {
                const result = await bound.first();
                reached();
                await gate;
                return result;
              },
            };
          },
        };
      };
      const pending = call(
        "PUT",
        "/biographies/80",
        4,
        { body: "after" },
        { ifMatch: 1 },
      );
      await paused;
      assert.equal(
        (await call("POST", "/roster/0424251558/revoke", 5, {}, { ifMatch: 1 }))
          .status,
        200,
      );
      release();
      assert.equal((await pending).status, 409);
      assert.equal(
        adapter.database
          .prepare("SELECT body FROM biographies WHERE id=80")
          .get().body,
        "before",
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} rejects biography creation when access is revoked during the request`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = { 4: await tokenModule.signJWT({ userId: 4 }, JWT_SECRET) };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    try {
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      let release, reached;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const paused = new Promise((resolve) => {
        reached = resolve;
      });
      const batch = adapter.batch.bind(adapter);
      adapter.batch = async (statements) => {
        reached();
        await gate;
        return batch(statements);
      };
      const pending = appCall(
        implementation,
        env,
        "POST",
        "/biographies/me",
        4,
        { body: "synthetic" },
      );
      await paused;
      adapter.database
        .prepare("UPDATE users SET access_level=0 WHERE id=4")
        .run();
      release();
      assert.equal((await pending).status, 409);
      assert.equal(
        adapter.database
          .prepare("SELECT COUNT(*) AS count FROM biographies")
          .get().count,
        0,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} a stale revoke does not partially change identity after character verification`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = { 5: await signJWT({ userId: 5 }, JWT_SECRET) };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, body, options) =>
      appCall(implementation, env, method, path, 5, body, options);
    try {
      adapter.database
        .prepare("UPDATE users SET access_level=5 WHERE id=5")
        .run();
      adapter.database.exec(
        `INSERT OR IGNORE INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251525','Synthetic authorized manager',datetime('now')); UPDATE users SET roster_exam_no='0424251525' WHERE id=5 AND roster_exam_no IS NULL;`,
      );
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO characters (id,name) VALUES (70,'Synthetic person')",
        )
        .run();
      let release, reached;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const paused = new Promise((resolve) => {
        reached = resolve;
      });
      const prepare = adapter.prepare.bind(adapter);
      adapter.prepare = (sql) => {
        const statement = prepare(sql);
        if (sql !== "SELECT revision FROM roster_state WHERE id=1")
          return statement;
        return {
          ...statement,
          async first() {
            const result = await statement.first();
            reached();
            await gate;
            return result;
          },
        };
      };
      const pending = call(
        "POST",
        "/roster/0424251558/revoke",
        {},
        { ifMatch: 1 },
      );
      await paused;
      assert.equal(
        (
          await call(
            "POST",
            "/roster/0424251558/character",
            { characterId: 70, biographyRevision: null },
            { ifMatch: 1 },
          )
        ).status,
        200,
      );
      release();
      assert.equal((await pending).status, 409);
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM roster_state WHERE id=1")
          .get().revision,
        1,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT roster_exam_no FROM users WHERE id=4")
          .get().roster_exam_no,
        "0424251558",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT character_id FROM roster_character_bindings WHERE exam_no=?",
          )
          .get("0424251558").character_id,
        70,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} rejects character verification if the administrator loses authority mid-request`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = { 5: await signJWT({ userId: 5 }, JWT_SECRET) };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    try {
      adapter.database
        .prepare("UPDATE users SET access_level=5 WHERE id=5")
        .run();
      adapter.database.exec(
        `INSERT OR IGNORE INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251525','Synthetic authorized manager',datetime('now')); UPDATE users SET roster_exam_no='0424251525' WHERE id=5 AND roster_exam_no IS NULL;`,
      );
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO characters (id,name) VALUES (70,'Synthetic person')",
        )
        .run();
      let release, reached;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const paused = new Promise((resolve) => {
        reached = resolve;
      });
      const prepare = adapter.prepare.bind(adapter);
      adapter.prepare = (sql) => {
        const statement = prepare(sql);
        if (sql !== "SELECT id FROM characters WHERE id=? AND name=?")
          return statement;
        return {
          ...statement,
          bind(...values) {
            const bound = statement.bind(...values);
            return {
              ...bound,
              async first() {
                const result = await bound.first();
                reached();
                await gate;
                return result;
              },
            };
          },
        };
      };
      const pending = appCall(
        implementation,
        env,
        "POST",
        "/roster/0424251558/character",
        5,
        { characterId: 70, biographyRevision: null },
        { ifMatch: 1 },
      );
      await paused;
      adapter.database
        .prepare("UPDATE users SET role='user', access_level=0 WHERE id=5")
        .run();
      release();
      assert.equal((await pending).status, 409);
      assert.equal(
        adapter.database
          .prepare("SELECT COUNT(*) AS count FROM roster_character_bindings")
          .get().count,
        0,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} biography ownership and timeline semester regressions`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body, options) =>
      appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database
        .prepare(
          "INSERT OR IGNORE INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic character',datetime('now'))",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO characters (id, name) VALUES (70, 'Synthetic character')",
        )
        .run();
      assert.equal(
        (
          await call("POST", "/biographies/me", 4, {
            body: "synthetic",
            characterId: 70,
          })
        ).status,
        403,
      );
      const created = await call("POST", "/biographies/me", 4, {
        title: "Synthetic biography",
        body: "synthetic body",
      });
      assert.equal(created.status, 201);
      const id = (await created.json()).id;
      assert.equal(
        adapter.database
          .prepare("SELECT character_id FROM biographies WHERE id=?")
          .get(id).character_id,
        null,
      );
      adapter.database
        .prepare("UPDATE biographies SET character_id=70 WHERE id=?")
        .run(id);
      assert.equal(
        (
          await call(
            "PUT",
            `/biographies/${id}`,
            5,
            { status: "hidden" },
            { ifMatch: 1 },
          )
        ).status,
        200,
      );
      const ownBody = { body: "synthetic edit", status: "published" };
      const ownOptions = {
        ifMatch: 2,
        idempotencyKey: "synthetic-biography-owner-retry-001",
      };
      const owner = await call(
        "PUT",
        `/biographies/${id}`,
        4,
        ownBody,
        ownOptions,
      );
      assert.equal(owner.status, 200);
      assert.equal((await owner.json()).status, "hidden");
      const replay = await call(
        "PUT",
        `/biographies/${id}`,
        4,
        ownBody,
        ownOptions,
      );
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await replay.json()).status, "hidden");
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE action='edit_own_biography' AND target_id=?",
          )
          .get(id).count,
        1,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/biographies/${id}`,
            5,
            { status: "withdrawn" },
            { ifMatch: 3 },
          )
        ).status,
        200,
      );
      adapter.database
        .prepare("UPDATE users SET role='SupervisorGeneral' WHERE id=4")
        .run();
      const privilegedOwner = await call(
        "PUT",
        `/biographies/${id}`,
        4,
        { body: "synthetic self edit", status: "published" },
        { ifMatch: 4 },
      );
      assert.equal(privilegedOwner.status, 200);
      assert.equal((await privilegedOwner.json()).status, "withdrawn");
      assert.equal(
        (
          await call(
            "PUT",
            `/biographies/${id}`,
            4,
            { body: "stale" },
            { ifMatch: 4 },
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await call(
            "PUT",
            `/biographies/${id}`,
            5,
            { status: "published" },
            { ifMatch: 5 },
          )
        ).status,
        200,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT status FROM biographies WHERE id=?")
          .get(id).status,
        "published",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT character_id FROM biographies WHERE id=?")
          .get(id).character_id,
        70,
        "an existing association is retained without reassignment",
      );
      assert.deepEqual(
        adapter.database
          .prepare(
            "SELECT editor_kind FROM biography_revisions WHERE biography_id=? ORDER BY id",
          )
          .all(id)
          .map((row) => row.editor_kind),
        ["owner", "committee", "owner", "committee", "owner", "committee"],
      );
      adapter.database
        .prepare(
          "INSERT INTO committee_history (id,title,event_date,status,access_level) VALUES (40,'SYNTHETIC COMMITTEE','2026-04-02','published',0)",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO timeline_entries (source_type,source_id,summary,created_by) VALUES ('committee_history',40,'synthetic',5)",
        )
        .run();
      const all = await (await call("GET", "/timeline", 2)).json();
      assert.ok(
        all.some(
          (row) =>
            row.source_type === "committee_history" && row.source_id === 40,
        ),
      );
      const semester = await (
        await call("GET", "/timeline?semester=八上", 2)
      ).json();
      assert.ok(
        semester.some(
          (row) => row.source_type === "record" && row.source_id === 10,
        ),
      );
      assert.equal(
        semester.some((row) => row.source_type === "committee_history"),
        false,
      );
      const spring = await (
        await call("GET", "/timeline?semester=七下&year=2026", 2)
      ).json();
      assert.ok(
        spring.some(
          (row) =>
            row.source_type === "committee_history" && row.source_id === 40,
        ),
        "the committee event of 2026-04-02 belongs to the seventh-grade spring term",
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} recovers orphaned legacy bodies without bypassing reading-version permissions`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6])
      tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId, body) =>
      appCall(implementation, env, method, path, userId, body);
    try {
      const insert = adapter.database.prepare(`INSERT INTO records
        (id,title,grade,content,honorific,notes,status,access_level,author_id)
        VALUES (?, ?, '八上', ?, 'synthetic commentary', 'synthetic notes', ?, ?, 5)`);
      insert.run(
        80,
        "synthetic orphan published",
        "synthetic orphan body",
        "approved",
        0,
      );
      insert.run(
        81,
        "synthetic orphan pending",
        "synthetic pending body",
        "pending_review",
        0,
      );
      insert.run(
        82,
        "synthetic orphan restricted",
        "synthetic restricted orphan body",
        "approved",
        2,
      );
      insert.run(
        83,
        "synthetic withdrawn",
        "synthetic stale legacy body",
        "approved",
        0,
      );
      insert.run(84, "synthetic empty legacy", "", "approved", 0);
      insert.run(
        85,
        "synthetic alternate only",
        "synthetic stale alternate legacy body",
        "approved",
        0,
      );
      adapter.database
        .prepare(
          `INSERT INTO record_versions
        (record_id,name,body,status,is_original) VALUES (83,'原文','synthetic withdrawn body','withdrawn',1),
        (85,'其他版本','synthetic alternate body','published',0)`,
        )
        .run();
      const before = await (await call("GET", "/records/80", 2)).json();
      assert.equal(
        before.content,
        "",
        "missing versions fail closed before repair",
      );
      const beforePending = await (
        await call("GET", "/records?status=pending_review", 5)
      ).json();
      assert.equal(beforePending.find((r) => r.id === 81).content, "");
      const repair = fs.readFileSync(
        new URL(
          "../worker/migration-repair-missing-original-versions.sql",
          import.meta.url,
        ),
        "utf8",
      );
      adapter.database.exec(repair);
      const repaired = adapter.database
        .prepare(
          `SELECT v.record_id,v.body,v.notes,v.commentary,v.status,v.access_level,v.is_original,d.version_id
        FROM record_versions v JOIN record_default_versions d ON d.record_id=v.record_id AND d.version_id=v.id
        WHERE v.record_id BETWEEN 80 AND 82 ORDER BY v.record_id`,
        )
        .all();
      assert.equal(repaired.length, 3);
      assert.deepEqual(
        repaired.map((v) => [
          v.record_id,
          v.status,
          v.access_level,
          v.is_original,
        ]),
        [
          [80, "published", 0, 1],
          [81, "draft", 0, 1],
          [82, "published", 2, 1],
        ],
      );
      assert.equal(repaired[0].notes, "synthetic notes");
      assert.equal(repaired[0].commentary, "synthetic commentary");
      const snapshot = JSON.stringify(
        adapter.database
          .prepare("SELECT * FROM record_versions ORDER BY id")
          .all(),
      );
      adapter.database.exec(repair);
      assert.equal(
        JSON.stringify(
          adapter.database
            .prepare("SELECT * FROM record_versions ORDER BY id")
            .all(),
        ),
        snapshot,
        "repeated repair does not alter existing versions",
      );
      const published = await (await call("GET", "/records/80", 2)).json();
      assert.equal(published.content, "synthetic orphan body");
      assert.equal(published.notes, "synthetic notes");
      assert.equal(published.honorific, "synthetic commentary");
      const pending = await (
        await call("GET", "/records?status=pending_review", 5)
      ).json();
      assert.equal(
        pending.find((r) => r.id === 81).content,
        "synthetic pending body",
      );
      assert.equal((await call("GET", "/records/81", 2)).status, 404);
      assert.equal((await call("GET", "/records/82", 2)).status, 404);
      assert.equal(
        (await (await call("GET", "/records/82", 3)).json()).content,
        "synthetic restricted orphan body",
      );
      assert.equal(
        (await (await call("GET", "/records/83", 2)).json()).content,
        "",
      );
      assert.equal(
        (await (await call("GET", "/records/85", 2)).json()).content,
        "synthetic alternate body",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM record_versions WHERE record_id=84",
          )
          .get().count,
        0,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM record_versions WHERE record_id=85",
          )
          .get().count,
        1,
      );
      const approved = await call("POST", "/records/81/review", 1, {
        action: "approve",
      });
      assert.equal(approved.status, 200);
      assert.equal(
        (await (await call("GET", "/records/81", 2)).json()).content,
        "synthetic pending body",
      );
      const created = await call("POST", "/records", 5, {
        title: "synthetic API submission",
        grade: "八上",
        content: "synthetic new API body",
        status: "pending_review",
      });
      assert.equal(created.status, 201);
      const createdId = (await created.json()).id;
      const createdRow = adapter.database
        .prepare(
          "SELECT body,status FROM record_versions WHERE record_id=? AND is_original=1",
        )
        .get(createdId);
      assert.equal(createdRow.body, "synthetic new API body");
      assert.equal(createdRow.status, "draft");
      assert.equal((await call("GET", `/records/${createdId}`, 2)).status, 404);
      assert.equal(
        (
          await call("POST", `/records/${createdId}/review`, 1, {
            action: "approve",
          })
        ).status,
        200,
      );
      assert.equal(
        (await (await call("GET", `/records/${createdId}`, 2)).json()).content,
        "synthetic new API body",
      );
      assert.deepEqual(
        adapter.database.prepare("PRAGMA foreign_key_check").all(),
        [],
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} editorial archival deletion preserves roles, revisions, replay and relations`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 5, 6])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, user, body, options) =>
      appCall(implementation, env, method, path, user, body, options);
    try {
      adapter.database
        .exec(`INSERT INTO committee_history(id,title,body,access_level,status) VALUES (70,'SYNTHETIC','ARCHIVE',0,'published');
        INSERT INTO timeline_entries(source_type,source_id,summary,created_by) VALUES ('committee_history',70,'SYNTHETIC',5);
        INSERT INTO biographies(id,owner_user_id,title,body) VALUES (80,4,'SYNTHETIC','ARCHIVE');
        INSERT INTO biography_revisions(biography_id,editor_user_id,editor_kind,snapshot) VALUES (80,4,'owner','{"accessLevel":0}');`);
      assert.equal(
        (
          await call("DELETE", "/committee-history/70", 2, undefined, {
            ifMatch: 1,
          })
        ).status,
        403,
      );
      assert.equal(
        (await call("DELETE", "/topics/21", 5, undefined, { ifMatch: 1 }))
          .status,
        404,
      );
      assert.equal(
        (
          await call("DELETE", "/committee-history/70", 5, undefined, {
            ifMatch: 2,
          })
        ).status,
        409,
      );
      const committeeDecision = await approveGovernance(
        call,
        "/committee-history/70",
        5,
        1,
        "delete",
        {},
        1,
      );
      const key = "synthetic-committee-delete";
      const result = await call(
        "DELETE",
        "/committee-history/70",
        5,
        committeeDecision,
        { ifMatch: 1, idempotencyKey: key },
      );
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {
        id: 70,
        revision: 2,
        deleted: true,
      });
      const replay = await call(
        "DELETE",
        "/committee-history/70",
        5,
        committeeDecision,
        { ifMatch: 1, idempotencyKey: key },
      );
      assert.equal(replay.status, 200);
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(
        (
          await call("DELETE", "/committee-history/70", 5, undefined, {
            ifMatch: 2,
          })
        ).status,
        404,
      );
      assert.equal((await call("GET", "/committee-history/70", 1)).status, 404);
      assert.equal(
        adapter.database
          .prepare("SELECT body FROM committee_history WHERE id=70")
          .get().body,
        "ARCHIVE",
      );
      assert.ok(
        adapter.database
          .prepare(
            "SELECT removed_at FROM timeline_entries WHERE source_id=70 AND source_type='committee_history'",
          )
          .get().removed_at,
      );
      assert.equal(
        (
          await call("POST", "/timeline", 1, {
            sourceType: "committee_history",
            sourceId: 70,
          })
        ).status,
        404,
      );
      assert.equal(
        (await call("DELETE", "/topics/20", 5, undefined, { ifMatch: 1 }))
          .status,
        200,
      );
      assert.deepEqual(
        JSON.parse(
          adapter.database
            .prepare("SELECT related_topic_ids FROM commemorations WHERE id=30")
            .get().related_topic_ids,
        ),
        [21],
      );
      assert.equal(
        adapter.database
          .prepare("SELECT revision FROM commemorations WHERE id=30")
          .get().revision,
        2,
      );
      assert.equal(
        (
          await call("DELETE", "/commemorations/30", 5, undefined, {
            ifMatch: 2,
          })
        ).status,
        200,
      );
      assert.equal(
        (await call("DELETE", "/biographies/80", 5, undefined, { ifMatch: 1 }))
          .status,
        200,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) n FROM biography_revisions WHERE biography_id=80",
          )
          .get().n,
        1,
      );
      assert.equal(
        (await call("GET", "/biographies/80/revisions", 1)).status,
        404,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) n FROM audit_logs WHERE action='delete_committee_history' AND target_id=70",
          )
          .get().n,
        1,
      );
      for (const path of [
        "/committee-history",
        "/biographies",
        "/topics",
        "/commemorations?all=1",
      ]) {
        const json = await (await call("GET", path, 1)).json();
        assert.ok(!json.some((r) => [70, 80, 20, 30].includes(r.id)));
      }
    } finally {
      adapter.close();
    }
  });
  test(`${root.name} server pagination counts only visible rows and revisions past 100`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = { 5: await signJWT({ userId: 5 }, JWT_SECRET) };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, user) =>
      appCall(implementation, env, method, path, user);
    try {
      const q = adapter.database.prepare(
        "INSERT INTO committee_history(title,event_date,status,access_level) VALUES ('SYNTHETIC','2026-01-01','published',?)",
      );
      for (let i = 0; i < 5; i++) q.run(i === 4 ? 2 : 0);
      const first = await (
        await call("GET", "/committee-history?page=1&pageSize=2", null)
      ).json();
      const next = await (
        await call("GET", "/committee-history?page=2&pageSize=2", null)
      ).json();
      assert.equal(first.total, 4);
      assert.equal(first.hasMore, true);
      assert.equal(next.total, 4);
      assert.equal(next.hasMore, false);
      assert.ok(first.items[1].id > next.items[0].id);
      for (const query of [
        "page=0",
        "pageSize=101",
        "page=1&page=2",
        "page=1e3",
      ])
        assert.equal(
          (await call("GET", "/committee-history?" + query, null)).status,
          400,
        );
      adapter.database.exec(
        "INSERT INTO biographies(id,owner_user_id,title,body) VALUES (80,4,'SYNTHETIC','BODY')",
      );
      const insert = adapter.database.prepare(
        "INSERT INTO biography_revisions(biography_id,editor_user_id,editor_kind,snapshot) VALUES(80,4,'owner',?)",
      );
      for (let i = 0; i < 125; i++)
        insert.run(
          JSON.stringify({
            accessLevel: i % 5 === 0 ? 2 : 0,
            relatedRecordIds: [],
          }),
        );
      insert.run("broken");
      insert.run('{"accessLevel":"0"}');
      insert.run('{"accessLevel":0,"accessLevel":2}');
      insert.run('{"accessLevel":2,"accessLevel":0}');
      insert.run('[{"accessLevel":0}]');
      // A published authenticated website review can display roster-derived
      // names; a plugin list must omit that raw identity field entirely.
      adapter.database
        .exec(`UPDATE class_roster SET legal_name='SYNTHETIC-PRIVATE-NAME' WHERE exam_no='0424251558';
        UPDATE biographies SET status='published' WHERE id=80`);
      const plugin = "hpc_" + "b".repeat(64);
      const pluginHash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(plugin),
      );
      adapter.database
        .prepare(
          `INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at)
        VALUES('fixture-private-bio',?,5,'["editorial:read"]',?,?)`,
        )
        .run(
          Buffer.from(pluginHash).toString("hex"),
          Math.floor(Date.now() / 1000) + 600,
          Math.floor(Date.now() / 1000),
        );
      tokens.plugin = plugin;
      const websiteBio = await (
        await call("GET", "/biographies?page=1", 5)
      ).json();
      assert.equal(
        websiteBio.items.find((row) => row.id === 80).person_name,
        "SYNTHETIC-PRIVATE-NAME",
      );
      const pluginBio = await (
        await call("GET", "/biographies?page=1", "plugin")
      ).json();
      assert.equal(pluginBio.total, websiteBio.total);
      assert.ok(
        !Object.hasOwn(
          pluginBio.items.find((row) => row.id === 80),
          "person_name",
        ),
      );
      tokens.expired = "hpc_" + "c".repeat(64);
      const expiredBio = await (
        await call("GET", "/biographies?page=1", "expired")
      ).json();
      assert.ok(
        !Object.hasOwn(
          expiredBio.items.find((row) => row.id === 80),
          "person_name",
        ),
      );
      const revisions = await (
        await call("GET", "/biographies/80/revisions?page=2&pageSize=60", 5)
      ).json();
      assert.equal(revisions.total, 100);
      assert.equal(revisions.items.length, 40);
      assert.equal(revisions.hasMore, false);
      // Another 20 visible snapshots prove pagination reaches beyond original fixed limit.
      for (let i = 0; i < 20; i++)
        insert.run('{"accessLevel":0,"relatedRecordIds":[]}');
      const last = await (
        await call("GET", "/biographies/80/revisions?page=3&pageSize=50", 5)
      ).json();
      assert.equal(last.total, 120);
      assert.equal(last.items.length, 20);
      assert.equal(last.hasMore, false);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} all model-facing collections page the authorized server rows`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 3, 5])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const token = "hpc_" + "e".repeat(64);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    adapter.database
      .prepare(
        `INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at)
        VALUES('fixture-audit',?,1,'["audit:read","users:read"]',?,?)`,
      )
      .run(
        Buffer.from(digest).toString("hex"),
        Math.floor(Date.now() / 1000) + 600,
        Math.floor(Date.now() / 1000),
      );
    tokens.audit = token;
    const weakToken = "hpc_" + "f".repeat(64);
    const weakDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(weakToken),
    );
    adapter.database
      .prepare(
        `INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at)
        VALUES('fixture-weak',?,2,'["records:delete"]',?,?)`,
      )
      .run(
        Buffer.from(weakDigest).toString("hex"),
        Math.floor(Date.now() / 1000) + 600,
        Math.floor(Date.now() / 1000),
      );
    tokens.weak = weakToken;
    const impl = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (path, user) => appCall(impl, env, "GET", path, user);
    try {
      adapter.database.exec(`
        INSERT INTO characters(name,nicknames) VALUES ('SYNTHETIC-A','["ALIAS-A"]'),('SYNTHETIC-B','[]');
        INSERT INTO materials(title,submitter_id,status) VALUES('OWN',2,'submitted'),('OTHER',1,'submitted'),('OWN-2',2,'organized');
        INSERT INTO audit_logs(user_id,action,details) VALUES(1,'synthetic','PRIVATE-DETAIL'),(2,'synthetic','PRIVATE-DETAIL2');
        INSERT INTO committee_history(id,title,access_level,status) VALUES (99,'SYNTHETIC',0,'published');`);
      const collections = [
        ["/records", null, 1],
        ["/records", 3, 2],
        ["/records?status=approved", 5, 1],
        ["/records?keyword=public-body", null, 1],
        ["/records?keyword=restricted-version-body", null, 0],
        ["/records?date=2026-04-02&id=10", null, 1],
        ["/records?mine=1", 5, 1],
        ["/characters", null, 2],
        ["/characters?keyword=alias-a", null, 1],
        ["/materials", 2, 2],
        ["/materials?status=submitted", 2, 1],
        ["/users", 1, 6],
        ["/logs", "audit", 2],
        ["/records/10/versions", null, 1],
        ["/records/10/versions", 3, 2],
        ["/records/10/relations", null, 0],
        ["/records/10/relations", 3, 2],
        ["/timeline", null, 1],
        ["/topics", null, 1],
        ["/commemorations?date=2026-04-02", null, 2],
      ];
      for (const [path, user, total] of collections) {
        const sep = path.includes("?") ? "&" : "?";
        const response = await call(path + sep + "page=1&pageSize=1", user);
        assert.equal(response.status, 200, path);
        const p = await response.json();
        assert.equal(p.total, total, path);
        assert.equal(p.items.length, Math.min(total, 1), path);
        assert.equal(p.hasMore, total > 1, path);
        const p2 = await (
          await call(path + sep + "page=2&pageSize=1", user)
        ).json();
        assert.equal(p2.total, total, path);
        if (total > 1) assert.notEqual(p.items[0].id, p2.items[0].id, path);
        else assert.equal(p2.items.length, 0, path);
        assert.equal(
          (await call(path + sep + "pageSize=0", user)).status,
          400,
          path,
        );
      }
      const users = await (
        await call("/users?page=1&pageSize=100", "audit")
      ).json();
      assert.equal(users.total, 6);
      assert.ok(
        users.items.every((row) => !Object.hasOwn(row, "roster_exam_no")),
      );
      const logs = await (
        await call("/logs?page=1&pageSize=100", "audit")
      ).json();
      assert.ok(
        logs.items.every(
          (row) => row.details === "原始审计详情仅在网站私有会话可见",
        ),
      );
      assert.equal((await call("/users?page=1", 2)).status, 403);
      assert.equal((await call("/logs?page=1", 5)).status, 403);
      assert.equal((await call("/logs?page=1&limit=1", "audit")).status, 400);
      assert.equal((await call("/logs?limit=-1", "audit")).status, 400);
      assert.equal((await call("/logs?limit=1&offset=0", "audit")).status, 200);
      for (const path of [
        "/committee-history/99",
        "/topics/20",
        "/commemorations/30",
      ]) {
        assert.equal(
          (
            await appCall(impl, env, "DELETE", path, "weak", undefined, {
              ifMatch: 1,
            })
          ).status,
          403,
          path,
        );
      }
      assert.equal(
        adapter.database
          .prepare("SELECT deleted_at FROM committee_history WHERE id=99")
          .get().deleted_at,
        null,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS n FROM audit_logs WHERE action LIKE 'delete_%'",
          )
          .get().n,
        0,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} maximum page and linked collections respect real D1 bind limit`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = { 1: await signJWT({ userId: 1 }, JWT_SECRET) };
    const impl = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (path, user = null) => appCall(impl, env, "GET", path, user);
    try {
      assert.throws(
        () => adapter.prepare("SELECT 1").bind(...Array(101).fill(1)),
        /maximum 100 bound/,
      );
      const insertRecord = adapter.database
        .prepare(`INSERT INTO records(id,title,grade,content,date,type,status,access_level,author_id)
        VALUES(?,'SYNTHETIC','八上','SYNTHETIC','2026-04-02','zhengshi','approved',?,1)`);
      const insertVersion = adapter.database
        .prepare(`INSERT INTO record_versions(record_id,name,body,access_level,status,is_original)
        VALUES(?,'原文','SYNTHETIC',?,'published',1)`);
      const insertTopic = adapter.database.prepare(
        `INSERT INTO topics(id,title,status,access_level) VALUES(?,'SYNTHETIC','published',?)`,
      );
      const insertRelation = adapter.database.prepare(
        "INSERT INTO topic_records(topic_id,record_id,display_order) VALUES(?,?,0)",
      );
      const ids = [];
      for (let i = 0; i < 110; i++) {
        const recordId = 1000 + i,
          topicId = 2000 + i,
          level = i === 109 ? 2 : 0;
        insertRecord.run(recordId, level);
        insertVersion.run(recordId, level);
        insertTopic.run(topicId, level);
        insertRelation.run(topicId, recordId);
        ids.push(recordId);
      }
      adapter.database
        .prepare(
          "INSERT INTO committee_history(id,title,related_record_ids,access_level,status) VALUES(53,'SYNTHETIC',?,0,'published')",
        )
        .run(JSON.stringify(ids));
      for (const [path, total] of [
        ["/records", 110],
        ["/topics", 110],
      ]) {
        const response = await call(path + "?page=1&pageSize=100");
        assert.equal(response.status, 200, path);
        const first = await response.json();
        assert.equal(first.total, total, path);
        assert.equal(first.items.length, 100, path);
        assert.ok(first.hasMore, path);
        assert.ok(
          first.items.every((row) =>
            path === "/records"
              ? typeof row.content === "string"
              : Array.isArray(row.records),
          ),
          path,
        );
        const second = await (await call(path + "?page=2&pageSize=100")).json();
        assert.equal(second.total, total, path);
        assert.equal(second.items.length, 10, path);
        assert.ok(!second.hasMore, path);
        assert.equal(
          new Set([...first.items, ...second.items].map((x) => x.id)).size,
          total,
          path,
        );
      }
      const committee = await (
        await call("/committee-history?page=1&pageSize=100")
      ).json();
      assert.deepEqual(
        committee.items.find((row) => row.id === 53).related_record_ids,
        ids.slice(0, 109),
      );
      const oldList = await (await call("/records")).json();
      assert.equal(oldList.length, 110);
      env.ALLOW_RESTRICTED_RECORD_ACCESS = "true";
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED = "true";
      const rejected = await appCall(
        impl,
        env,
        "PUT",
        "/records/access-level",
        1,
        { recordIds: ids, accessLevel: 1 },
      );
      assert.equal(rejected.status, 409);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS n FROM records WHERE id>=1000 AND access_level=1",
          )
          .get().n,
        0,
      );
      const updated = await appCall(
        impl,
        env,
        "PUT",
        "/records/access-level",
        1,
        { recordIds: ids, accessLevel: 3 },
      );
      assert.equal(updated.status, 200);
      assert.equal((await updated.json()).updated, 110);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS n FROM audit_logs WHERE action='change_access_level' AND target_type='record'",
          )
          .get().n,
        110,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS n FROM record_versions WHERE record_id>=1000 AND access_level=3",
          )
          .get().n,
        110,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} audit log pagination and scoped search preserve authorization and never search private details`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens: {
        1: await signJWT({ userId: 1 }, JWT_SECRET),
        5: await signJWT({ userId: 5 }, JWT_SECRET),
      },
    };
    const call = (query, user = 1) =>
      appCall(implementation, env, "GET", "/logs?" + query, user);
    try {
      const insert = adapter.database.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details,created_at) VALUES(?,?,?,?,?,'2026-01-01')",
      );
      for (let i = 0; i < 205; i++)
        insert.run(
          1,
          "update_record",
          "record",
          i + 1,
          "private-synthetic-details",
        );
      insert.run(5, "approve_record", "record", 999, "unrelated");
      const query =
        "page=3&pageSize=100&q=synthetic-chair&action=update_record";
      const response = await call(query);
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.equal(page.total, 205);
      assert.equal(page.items.length, 5);
      assert.equal(page.hasMore, false);
      assert.ok(
        page.items.every(
          (r) =>
            r.username === "synthetic-chair" && r.action === "update_record",
        ),
      );
      assert.equal((await call(query, 5)).status, 403);
      assert.equal(
        (
          await (
            await call("page=1&pageSize=10&q=private-synthetic-details")
          ).json()
        ).total,
        0,
      );
      assert.equal(
        (await (await call("page=1&pageSize=10&q=%25")).json()).total,
        0,
      );
      assert.equal((await call("page=1&q=a&q=b")).status, 400);
      assert.equal((await call("page=1&action=%21")).status, 400);
      assert.ok(Array.isArray(await (await call("limit=10")).json()));
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} existing ordinary role restoration preserves actual authorization`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    try {
      adapter.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role) VALUES(7,'synthetic-managed','synthetic','SupervisorGeneral')",
        )
        .run();
      const { signJWT } = await import("../worker/src/utils.js");
      const { createInteractiveSession, revokeInteractiveSession } =
        await import(
          root.name === "Worker"
            ? "../worker/src/auth/session-store.js"
            : "../functions/_lib/auth/session-store.js"
        );
      const { completeVerifiedAuthentication } = await import(
        root.name === "Worker"
          ? "../worker/src/auth/session-policy.js"
          : "../functions/_lib/auth/session-policy.js"
      );
      const origin = "https://test.invalid";
      const call = (
        method,
        path,
        credentialHeaders,
        body,
        revision,
        key = crypto.randomUUID(),
      ) => {
        const request = new Request(origin + path, {
          method,
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            "If-Match": '"' + revision + '"',
            "Idempotency-Key": key,
            ...credentialHeaders,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return root.name === "Worker"
          ? module.default.fetch(request, env, {})
          : module.onRequest({
              request,
              env,
              params: { path: path.slice(5).split("/") },
              waitUntil() {},
            });
      };
      const revision = (id) =>
        adapter.database
          .prepare("SELECT revision FROM users WHERE id=?")
          .get(id).revision;
      const state = () => [
        adapter.database
          .prepare(
            "SELECT id,role,access_level,revision FROM users ORDER BY id",
          )
          .all(),
        adapter.database.prepare("SELECT * FROM audit_logs").all(),
      ];
      const body = { role: "user" };
      const legacy = await call(
        "PUT",
        "/api/users/6/role",
        {
          Authorization: "Bearer " + (await signJWT({ userId: 1 }, JWT_SECRET)),
        },
        body,
        revision(6),
      );
      assert.equal(legacy.status, 200);
      assert.equal(
        adapter.database.prepare("SELECT role FROM users WHERE id=6").get()
          .role,
        "user",
      );
      env.AUTH_UNIFIED_ENABLED = "true";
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
      const ordinary = await issue(2, false);
      const revoked = await issue(1, true);
      const low = await issue(1, false);
      await revokeInteractiveSession(env, {
        userId: 1,
        sessionId: revoked.session.id,
      });
      const cookie = (session) => ({ Cookie: session.cookie.split(";")[0] });
      const initial = state();
      const rev = revision(5);
      for (const session of [ordinary, revoked, low]) {
        assert.ok(
          [401, 403].includes(
            (await call("PUT", "/api/users/5/role", cookie(session), body, rev))
              .status,
          ),
        );
        assert.deepEqual(state(), initial);
      }
      const key = crypto.randomUUID();
      const checkRequired = async () => {
        const blocked = await call(
          "PUT",
          "/api/users/5/role",
          cookie(chair),
          body,
          rev,
          key,
        );
        assert.equal(blocked.status, 401);
        assert.equal((await blocked.json()).code, "REAUTH_REQUIRED");
        assert.deepEqual(state(), initial);
        assert.equal(
          adapter.database
            .prepare(
              "SELECT COUNT(*) n FROM editorial_mutations WHERE actor_user_id=? AND idempotency_key=?",
            )
            .get(1, key).n,
          0,
        );
      };
      await checkRequired();
      assert.equal(
        (
          await call(
            "POST",
            "/api/auth/reauth/start",
            cookie(chair),
            { purpose: "permission_change" },
            rev,
          )
        ).status,
        200,
      );
      await checkRequired();
      adapter.database
        .prepare(
          "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('synthetic-credential',1,'synthetic','synthetic','singleDevice','synthetic',?)",
        )
        .run(Math.floor(Date.now() / 1000));
      // Isolated server-verified result fixture; browser cryptographic ceremony is covered separately.
      const confirm = (purpose) =>
        completeVerifiedAuthentication(
          env,
          new Request(origin + "/api/auth/passkeys/reauth/verify", {
            method: "POST",
            headers: { ...cookie(chair), Origin: origin },
          }),
          {
            userId: 1,
            method: "passkey",
            userVerified: true,
            verifiedAt: Math.floor(Date.now() / 1000),
            credentialId: "synthetic-credential",
            purpose: "reauth",
            reauthPurpose: purpose,
          },
        );
      assert.equal((await confirm("publication")).status, 200);
      await checkRequired();
      assert.equal((await confirm("permission_change")).status, 200);
      assert.equal(
        (
          await call(
            "PUT",
            "/api/users/1/role",
            cookie(chair),
            body,
            revision(1),
          )
        ).status,
        403,
      );
      assert.equal(
        (await call("PUT", "/api/users/5/role", cookie(chair), body, rev + 1))
          .status,
        409,
      );
      assert.deepEqual(state(), initial);
      const restored = await call(
        "PUT",
        "/api/users/5/role",
        cookie(chair),
        body,
        rev,
        key,
      );
      assert.equal(restored.status, 200, await restored.clone().text());
      assert.deepEqual(
        {
          ...adapter.database
            .prepare("SELECT role,revision,access_level FROM users WHERE id=5")
            .get(),
        },
        { role: "user", revision: rev + 1, access_level: 0 },
      );
      const final = state();
      assert.ok(
        adapter.database
          .prepare(
            "SELECT COUNT(*) n FROM audit_logs WHERE user_id=1 AND target_id=5 AND action='change_role'",
          )
          .get().n === 1,
      );
      assert.equal(
        (await call("PUT", "/api/users/5/role", cookie(chair), body, rev, key))
          .status,
        200,
      );
      assert.deepEqual(state(), final);
      const batch = adapter.batch.bind(adapter);
      adapter.batch = async (statements) => {
        adapter.batch = batch;
        adapter.database
          .prepare("UPDATE auth_sessions SET idle_expires_at=? WHERE id=?")
          .run(Math.floor(Date.now() / 1000) - 1, chair.session.id);
        return batch(statements);
      };
      const interrupted = await call(
        "PUT",
        "/api/users/7/role",
        cookie(chair),
        body,
        revision(7),
      );
      assert.equal(interrupted.status, 409);
      assert.deepEqual(state(), final);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} public archive output preserves the authorized reader contract only`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [1, 2, 5])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId) =>
      appCall(implementation, env, method, path, userId);
    const fields = [
      "id",
      "title",
      "date",
      "grade",
      "type",
      "status",
      "access_level",
      "related_character_ids",
      "content",
      "honorific",
      "notes",
    ].sort();
    try {
      for (const userId of [null, 2]) {
        const list = await call("GET", "/records", userId);
        assert.equal(list.status, 200);
        const rows = await list.json();
        assert.equal(rows.length, 1);
        assert.deepEqual(Object.keys(rows[0]).sort(), fields);
        assert.equal(rows[0].content, "SYNTHETIC-PUBLIC-BODY");
        const paged = await call("GET", "/records?page=1&pageSize=1", userId);
        assert.equal(paged.status, 200);
        const page = await paged.json();
        assert.equal(page.total, 1);
        assert.deepEqual(Object.keys(page.items[0]).sort(), fields);
        const detail = await call("GET", "/records/10", userId);
        assert.equal(detail.status, 200);
        assert.deepEqual(Object.keys(await detail.json()).sort(), fields);
      }
      const editorial = await call("GET", "/records/10", 5);
      assert.equal(editorial.status, 200);
      assert.ok(Number.isInteger((await editorial.json()).revision));
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} reading version access follows the authorized parent record and author relationship`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    const tokens = {};
    for (const id of [2, 5, 7, 8, 9])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, userId) =>
      appCall(implementation, env, method, path, userId);
    try {
      adapter.database
        .prepare(
          "INSERT INTO users(id,username,password_hash,role,access_level) VALUES (7,'synthetic-writer-a','fixture','DraftWriter',0),(8,'synthetic-writer-b','fixture','DraftWriter',0),(9,'synthetic-reviewer','fixture','Reviewer',0)",
        )
        .run();
      adapter.database
        .prepare(
          "INSERT INTO records(id,title,grade,content,honorific,notes,date,type,status,access_level,author_id) VALUES(12,'SYNTHETIC-DRAFT','八上','','','','2026-04-02','zhengshi','draft',0,7)",
        )
        .run();
      const v = adapter.database
        .prepare(
          "INSERT INTO record_versions(record_id,name,body,access_level,status,is_original) VALUES(12,'Synthetic draft','fixture draft text',0,'draft',1)",
        )
        .run();
      const draftId = Number(v.lastInsertRowid);
      const alternate = adapter.database
        .prepare(
          "INSERT INTO record_versions(record_id,name,body,access_level,status,is_original) VALUES(10,'Synthetic unpublished reading','fixture unpublished text',0,'draft',0)",
        )
        .run();
      const alternateId = Number(alternate.lastInsertRowid);
      for (const userId of [7, 9]) {
        assert.equal(
          (await call("GET", "/records/12/versions", userId)).status,
          200,
        );
        assert.equal(
          (await call("GET", `/record-versions/${draftId}`, userId)).status,
          200,
        );
      }
      assert.equal((await call("GET", "/records/12/versions", 8)).status, 404);
      assert.equal(
        (await call("GET", `/record-versions/${draftId}`, 8)).status,
        404,
      );
      for (const userId of [2, 8]) {
        const response = await call("GET", "/records/10/versions", userId);
        assert.equal(response.status, 200);
        assert.ok(
          (await response.json()).every((item) => item.status === "published"),
        );
        assert.equal(
          (await call("GET", `/record-versions/${alternateId}`, userId)).status,
          404,
        );
      }
      assert.equal(
        (await call("GET", `/record-versions/${alternateId}`, 9)).status,
        200,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} self-unbinding cools down only the original account and keeps the identity available for formal verification`, async () => {
    const module = await root.load(),
      adapter = initializeDatabase();
    const env = {
      DB: adapter,
      JWT_SECRET,
      ROSTER_CREDENTIAL_SECRET:
        "synthetic-only-roster-credential-secret-32-bytes-minimum",
    };
    const { signJWT, hashPassword } = await import("../worker/src/utils.js");
    const password = "isolated synthetic account password";
    const encoded = await hashPassword(password);
    adapter.database
      .prepare(
        "INSERT INTO users(id,username,password_hash,role,access_level,roster_exam_no) VALUES (7,'synthetic-unbound-seven',?,'user',0,NULL),(8,'synthetic-bound-eight',?,'SupervisorGeneral',1,'0424251514')",
      )
      .run(encoded, encoded);
    adapter.database
      .prepare(
        "INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251514','Synthetic Identity Policy',datetime('now'))",
      )
      .run();
    adapter.database.exec(
      "INSERT INTO characters(id,name) VALUES(99,'Synthetic historical association'); INSERT INTO roster_character_bindings(exam_no,character_id,verified_by) VALUES('0424251514',99,1)",
    );
    const tokens = {};
    for (const id of [1, 7, 8])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, id, body, options) =>
      appCall(implementation, env, method, path, id, body, options);
    try {
      const now = Math.floor(Date.now() / 1000),
        insert = adapter.database.prepare(
          "INSERT INTO roster_identity_failures(operation_id,user_id,occurred_at) VALUES(?,7,?)",
        );
      for (let i = 0; i < 5; i++) insert.run(`synthetic-error-${i}`, now - i);
      assert.equal(
        (await (await call("GET", "/auth/roster/identity", 7)).json())
          .attemptsRemaining,
        0,
      );
      assert.equal(
        (await (await call("GET", "/auth/roster/identity", 8)).json())
          .attemptsRemaining,
        5,
      );
      assert.equal(
        (await call("POST", "/auth/roster/activate", 8, {})).status,
        409,
      );
      const capped = await call("POST", "/auth/roster/activate", 7, {
        examNo: "0424251514",
        legalName: "Synthetic Identity Policy",
      });
      assert.equal(capped.status, 429);
      const unbound = await call("POST", "/auth/roster/unbind", 8, {
        confirm: true,
        currentPassword: password,
      });
      assert.equal(unbound.status, 200);
      const state = await (
        await call("GET", "/auth/roster/identity", 8)
      ).json();
      assert.equal(state.rosterVerified, false);
      assert.equal(state.rosterIdentity, null);
      assert.ok(state.cooldownUntil - now >= 7 * 86400 - 10);
      assert.equal(
        adapter.database
          .prepare("SELECT access_level FROM users WHERE id=8")
          .get().access_level,
        0,
      );
      assert.equal(
        (
          await call("POST", "/auth/roster/activate", 8, {
            examNo: "0424251514",
            legalName: "Synthetic Identity Policy",
          })
        ).status,
        409,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT bound_at FROM class_roster WHERE exam_no='0424251514'",
          )
          .get().bound_at,
        null,
      );
      // The released identity is not itself restricted during the former account cooldown.
      assert.equal(
        adapter.database.prepare("SELECT role FROM users WHERE id=8").get()
          .role,
        "SupervisorGeneral",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT character_id FROM roster_character_bindings WHERE exam_no=?",
          )
          .get("0424251514").character_id,
        99,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM roster_identity_failures WHERE user_id=8",
          )
          .get().count,
        0,
      );
      const reissued = await call("POST", "/roster", 1, {
        entries: [
          { examNo: "0424251514", legalName: "Synthetic Identity Policy" },
        ],
      });
      assert.equal(reissued.status, 200);
      assert.equal((await reissued.json()).issued.length, 1);
      adapter.database
        .prepare(
          "UPDATE roster_identity_failures SET occurred_at=? WHERE user_id=7",
        )
        .run(now - 86401);
      assert.equal(
        (await (await call("GET", "/auth/roster/identity", 7)).json())
          .attemptsRemaining,
        5,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} member level grants and section visibility changes use verified authority`, async () => {
    const module = await root.load(),
      adapter = initializeDatabase(),
      env = { DB: adapter, JWT_SECRET };
    const { signJWT } = await import("../worker/src/utils.js");
    adapter.database.exec(
      `INSERT INTO users(id,username,password_hash,role,access_level,roster_exam_no) VALUES (7,'synthetic-unverified','fixture','user',2,NULL),(8,'synthetic-editor','fixture','DraftWriter',2,'0424251518'); INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251518','Synthetic Editor',datetime('now')); INSERT INTO committee_history(id,title,body,access_level,status,author_id) VALUES(90,'Synthetic Committee Draft','fixture',2,'draft',8); INSERT INTO topics(id,title,summary,access_level,status,created_by) VALUES(90,'Synthetic Topic Draft','fixture',2,'draft',8); INSERT INTO commemorations(id,title,month,day,access_level,enabled,created_by) VALUES(90,'Synthetic Commemoration',4,2,2,0,8);`,
    );
    const tokens = {};
    for (const id of [1, 3, 4, 6, 7, 8])
      tokens[id] = await signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens,
    };
    const call = (method, path, id, body, options) =>
      appCall(implementation, env, method, path, id, body, options);
    try {
      assert.equal(
        (await call("PUT", "/users/7/access-level", 1, { accessLevel: 2 }))
          .status,
        409,
      );
      assert.equal((await call("GET", "/records/11", 7)).status, 404);
      assert.equal(
        (await call("PUT", "/users/4/access-level", 6, { accessLevel: 3 }))
          .status,
        403,
      );
      assert.equal(
        (await call("PUT", "/users/4/access-level", 6, { accessLevel: 2 }))
          .status,
        200,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT access_level FROM users WHERE id=4")
          .get().access_level,
        2,
      );
      const requests = [
        ["PUT", "/committee-history/90", { accessLevel: 0 }],
        ["PUT", "/topics/90", { accessLevel: 0 }],
        [
          "POST",
          "/commemorations/90",
          {
            title: "Synthetic Commemoration",
            month: 4,
            day: 2,
            accessLevel: 0,
            enabled: false,
          },
        ],
      ];
      for (const [method, path, body] of requests) {
        assert.equal(
          (await call(method, path, 8, body, { ifMatch: 1 })).status,
          403,
        );
        assert.equal(
          (await call(method, path, 6, body, { ifMatch: 1 })).status,
          200,
        );
      }
      assert.equal(
        adapter.database
          .prepare("SELECT access_level FROM committee_history WHERE id=90")
          .get().access_level,
        0,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT access_level FROM topics WHERE id=90")
          .get().access_level,
        0,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT access_level FROM commemorations WHERE id=90")
          .get().access_level,
        0,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} unified self-unbinding requires recent permitted account confirmation`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET, AUTH_UNIFIED_ENABLED: "true" };
    const origin = "https://test.invalid";
    try {
      const { createInteractiveSession } = await import(
        root.name === "Worker"
          ? "../worker/src/auth/session-store.js"
          : "../functions/_lib/auth/session-store.js"
      );
      const { completeVerifiedAuthentication } = await import(
        root.name === "Worker"
          ? "../worker/src/auth/session-policy.js"
          : "../functions/_lib/auth/session-policy.js"
      );
      const session = await createInteractiveSession(
        env,
        new Request(origin + "/api/auth/login", {
          method: "POST",
          headers: { Origin: origin },
        }),
        {
          userId: 4,
          sessionEpoch: 0,
          methods: ["passkey"],
          assurance: "phishing_resistant",
        },
      );
      const cookies = { Cookie: session.cookie.split(";")[0], Origin: origin };
      const call = (path, method, body) => {
        const request = new Request(origin + path, {
          method,
          headers: { ...cookies, "Content-Type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return root.name === "Worker"
          ? module.default.fetch(request, env, {})
          : module.onRequest({
              request,
              env,
              params: { path: path.slice(5).split("/") },
              waitUntil() {},
            });
      };
      const before = adapter.database
        .prepare("SELECT roster_exam_no FROM users WHERE id=4")
        .get().roster_exam_no;
      const unbind = () =>
        call("/api/auth/roster/unbind", "POST", { confirm: true });
      assert.equal((await unbind()).status, 401);
      assert.equal(
        adapter.database
          .prepare("SELECT roster_exam_no FROM users WHERE id=4")
          .get().roster_exam_no,
        before,
      );
      adapter.database
        .prepare(
          "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES('synthetic-unbind-proof',4,'synthetic-unbind-proof','synthetic','singleDevice','synthetic',?)",
        )
        .run(Math.floor(Date.now() / 1000));
      // Isolated verified server-result fixture, not a real external factor enrollment.
      assert.equal(
        (
          await completeVerifiedAuthentication(
            env,
            new Request(origin + "/api/auth/passkeys/reauth/verify", {
              method: "POST",
              headers: cookies,
            }),
            {
              userId: 4,
              method: "passkey",
              userVerified: true,
              verifiedAt: Math.floor(Date.now() / 1000),
              credentialId: "synthetic-unbind-proof",
              purpose: "reauth",
              reauthPurpose: "credential_change",
            },
          )
        ).status,
        200,
      );
      assert.equal((await unbind()).status, 200);
      const after = await (await call("/api/auth/me", "GET")).json();
      assert.equal(after.rosterVerified, false);
      assert.equal(after.accessLevel, 0);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name}: commemoration default date follows Shanghai calendar boundaries`, async (t) => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens: {},
    };
    const insert = adapter.database.prepare(
      "INSERT INTO commemorations (id,title,month,day,event_year,enabled,display_from,display_until) VALUES (?,?,?,?,?,1,?,?)",
    );
    insert.run(
      100,
      "Synthetic December",
      12,
      31,
      2020,
      "2026-12-31",
      "2026-12-31",
    );
    insert.run(
      101,
      "Synthetic January",
      1,
      1,
      2020,
      "2027-01-01",
      "2027-01-01",
    );
    insert.run(
      102,
      "Synthetic January 2",
      1,
      2,
      2020,
      "2027-01-02",
      "2027-01-02",
    );
    insert.run(
      103,
      "Synthetic February",
      2,
      1,
      2020,
      "2027-02-01",
      "2027-02-01",
    );
    try {
      for (const [instant, id, years, explicit] of [
        ["2026-12-31T15:59:59Z", 100, 6, "2026-12-31"],
        ["2026-12-31T16:00:00Z", 101, 7, "2027-01-01"],
        ["2026-12-31T23:59:59Z", 101, 7, "2027-01-01"],
        ["2027-01-01T00:00:00Z", 101, 7, "2027-01-01"],
        ["2027-01-01T16:00:00Z", 102, 7, "2027-01-02"],
        ["2027-01-31T16:00:00Z", 103, 7, "2027-02-01"],
      ]) {
        t.mock.timers.enable({ apis: ["Date"], now: new Date(instant) });
        try {
          const request = (path) =>
            appCall(implementation, env, "GET", path, null);
          const response = await request("/commemorations/today");
          assert.equal(response.status, 200);
          const rows = await response.json();
          assert.deepEqual(
            rows.map(({ id, yearsSince }) => [id, yearsSince]),
            [[id, years]],
            instant,
          );
          const explicitResponse = await request(
            `/commemorations/today?date=${explicit}`,
          );
          assert.deepEqual(await explicitResponse.json(), rows);
          const alternative = await request("/commemorations?date=2027-01-02");
          assert.deepEqual(
            (await alternative.json()).map(({ id, yearsSince }) => [
              id,
              yearsSince,
            ]),
            [[102, 7]],
          );
        } finally {
          t.mock.timers.reset();
        }
      }
    } finally {
      adapter.close();
    }
  });

  test(`${root.name}: default grade distinguishes absent, valid, invalid and temporarily unavailable configuration`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const { signJWT } = await import("../worker/src/utils.js");
    const implementation = {
      app: root.name === "Worker" ? module.default : module,
      kind: root.name === "Worker" ? "worker" : "pages",
      tokens: { 1: await signJWT({ userId: 1 }, JWT_SECRET) },
    };
    const env = { DB: adapter, JWT_SECRET };
    const readBoth = async () =>
      Promise.all([
        appCall(implementation, env, "GET", "/config/public", null),
        appCall(implementation, env, "GET", "/config", 1),
      ]);
    const assertGrade = async (grade) => {
      for (const response of await readBoth()) {
        assert.equal(response.status, 200);
        assert.equal((await response.json()).defaultGrade, grade);
      }
    };
    const assertError = async (message) => {
      for (const response of await readBoth()) {
        assert.equal(response.status, 503);
        const body = await response.json();
        assert.equal(body.error, message);
        assert.equal(Object.hasOwn(body, "defaultGrade"), false);
      }
    };
    try {
      adapter.database.exec(
        "DELETE FROM system_config WHERE config_key='default_grade'",
      );
      await assertGrade("八上");
      const setGrade = adapter.database.prepare(
        "INSERT OR REPLACE INTO system_config(config_key,config_value) VALUES ('default_grade',?)",
      );
      setGrade.run("九上");
      await assertGrade("九上");
      setGrade.run("synthetic-invalid");
      await assertError("默认学期配置无效，请联系管理员");
      setGrade.run("九上");
      const prepare = adapter.prepare.bind(adapter);
      adapter.prepare = (sql) => {
        if (
          sql.trim() ===
          "SELECT config_value FROM system_config WHERE config_key = 'default_grade'"
        ) {
          return {
            first: async () => {
              throw new Error("synthetic read failure");
            },
          };
        }
        return prepare(sql);
      };
      await assertError("暂时无法读取默认学期，请稍后重试");
      adapter.prepare = prepare;
      await assertGrade("九上");
    } finally {
      adapter.close();
    }
  });
}
