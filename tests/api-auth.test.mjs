import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

for (const root of ["../worker/src/routes/", "../functions/_lib/routes/"]) {
  test(`${root} rejects unauthenticated protected operations before database access`, async () => {
    const records = await import(root + "records.js");
    const materials = await import(root + "materials.js");
    const characters = await import(root + "characters.js");
    const users = await import(root + "users.js");
    const auth = await import(root + "auth.js");
    const env = {
      DB: {
        prepare() {
          throw new Error("unauthenticated request accessed database");
        },
      },
      JWT_SECRET: "test-only",
    };
    const request = new Request("https://test.invalid/api/test", {
      method: "PUT",
    });
    const operations = [
      () => records.handleCreateRecord(request, env),
      () => records.handleUpdateRecord(request, env, 1),
      () => records.handleDeleteRecord(request, env, 1),
      () => records.handleSubmitReview(request, env, 1),
      () => records.handleReview(request, env, 1),
      () => materials.handleListMaterials(request, env),
      () => materials.handleCreateMaterial(request, env),
      () => materials.handleUpdateMaterial(request, env, 1),
      () => materials.handleUpdateMaterialDecision(request, env, 1),
      () => materials.handleDeleteMaterial(request, env, 1),
      () => characters.handleCreateCharacter(request, env),
      () => characters.handleUpdateCharacter(request, env, 1),
      () => characters.handleDeleteCharacter(request, env, 1),
      () => users.handleListUsers(request, env),
      () => users.handleUpdateUserRole(request, env, 1),
      () => users.handleDeleteUser(request, env, 1),
      () => users.handleListLogs(request, env),
      () => users.handleGetConfig(request, env),
      () => auth.handleChangePassword(request, env),
      () => auth.handleMe(request, env),
      () => auth.handleActivateRosterIdentity(request, env),
      () => auth.handleGetRosterIdentity(request, env),
    ];
    for (const op of operations) assert.equal((await op()).status, 401);
  });
}

for (const root of ["../worker/src/routes/", "../functions/_lib/routes/"]) {
  test(`${root} prevents a reading version from being more public than its parent record`, async () => {
    const { handleEditorialRoute } = await import(root + "editorial.js");
    const { signJWT } = await import(root.replace("routes/", "") + "utils.js");
    const JWT_SECRET = "test-only";
    const token = await signJWT({ userId: 1 }, JWT_SECRET);
    const inserts = [];
    const env = {
      JWT_SECRET,
      DB: {
        prepare(sql) {
          return {
            bind(...args) {
              return {
                async first() {
                  if (sql.includes("FROM users"))
                    return {
                      id: 1,
                      username: "editor",
                      auth_policy_marker: "0",
                      voluntary_passkey_marker: "0",
                      voluntary_totp_marker: "0",
                      role: "Chairperson",
                      access_level: 5,
                    };
                  if (sql.includes("FROM records"))
                    return {
                      id: 9,
                      access_level: 2,
                      status: "approved",
                      title: "parent",
                      date: "2026-04-02",
                    };
                  return null;
                },
                async run() {
                  if (!sql.includes("editorial_mutations"))
                    inserts.push({ sql, args });
                  return { meta: { last_row_id: 10, changes: 1 } };
                },
              };
            },
          };
        },
      },
    };
    const response = await handleEditorialRoute(
      new Request("https://test.invalid/api/records/9/versions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "test-version-access-0001",
        },
        body: JSON.stringify({
          name: "更公开版本",
          accessLevel: 1,
          body: "content",
        }),
      }),
      env,
      "/api/records/9/versions",
    );
    assert.equal(response.status, 400);
    assert.equal(inserts.length, 0);
  });
}

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(`${root} enforces the Lv.0–5 access matrix independently from management roles`, async () => {
    const { canReadLevel, getAccessLevel } = await import(
      root + "middleware.js"
    );
    for (let viewer = 0; viewer <= 5; viewer++) {
      for (let required = 0; required <= 5; required++) {
        assert.equal(
          canReadLevel(
            { access_level: viewer, role: "user", roster_verified: true },
            required,
          ),
          viewer >= required,
          `viewer Lv.${viewer}, content Lv.${required}`,
        );
      }
    }
    for (const role of ["Chairperson", "ExecutiveDeputyChair"]) {
      assert.equal(
        getAccessLevel({ access_level: 0, role }),
        5,
        `${role} receives committee content access without changing the stored member level`,
      );
      assert.equal(
        canReadLevel({ access_level: 0, role }, 5),
        true,
        `${role} can inspect level 5 content for committee management`,
      );
    }
    assert.equal(
      canReadLevel({ access_level: 0, role: "SupervisorGeneral" }, 1),
      false,
      "non-supreme committee roles retain their member content level",
    );
    assert.equal(
      canReadLevel({ access_level: 5, role: "user", roster_verified: true }, 5),
      true,
      "content access does not grant management authority",
    );
    assert.equal(canReadLevel({ access_level: 6 }, 1), false);
  });

  test(`${root} filters record lists by effective committee permissions`, async () => {
    const { handleListRecords } = await import(root + "routes/records.js");
    const { signJWT } = await import(root + "utils.js");
    const JWT_SECRET = "test-only";
    const token = await signJWT({ userId: 1 }, JWT_SECRET);
    for (const [role, accessLevel, expectedLevel] of [
      ["user", 0, 0],
      ["user", 1, 1],
      ["user", 3, 3],
      ["user", 5, 5],
      ["ExecutiveDeputyChair", 0, 5],
      ["Chairperson", 0, 5],
    ]) {
      let listQuery;
      const env = {
        JWT_SECRET,
        DB: {
          batch(statements) {
            return Promise.all(statements.map((statement) => statement.run()));
          },
          prepare(sql) {
            return {
              bind(...args) {
                return {
                  async first() {
                    if (sql.includes("revoked_session_tokens")) return null;
                    return {
                      id: 1,
                      username: "test",
                      auth_policy_marker: "0",
                      voluntary_passkey_marker: "0",
                      voluntary_totp_marker: "0",
                      role,
                      access_level: accessLevel,
                      roster_verified: accessLevel > 0 ? 1 : 0,
                    };
                  },
                  async all() {
                    listQuery = { sql, args };
                    return { results: [] };
                  },
                };
              },
            };
          },
        },
      };
      const request = new Request("https://test.invalid/api/records", {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal((await handleListRecords(request, env)).status, 200);
      assert.match(listQuery.sql, /r\.access_level <= \?/);
      assert.equal(listQuery.args[0], expectedLevel);
    }
  });
}

for (const root of ["../worker/src/routes/", "../functions/_lib/routes/"]) {
  test(`${root} keeps roster management and activation authenticated`, async () => {
    const roster = await import(root + "roster.js");
    const auth = await import(root + "auth.js");
    const env = {
      DB: {
        prepare() {
          throw new Error("unauthenticated request accessed database");
        },
      },
      JWT_SECRET: "test-only",
    };
    const request = new Request("https://test.invalid/api/roster", {
      method: "POST",
      body: "{}",
    });
    assert.equal(
      (await roster.handleRosterRoute(request, env, "/api/roster")).status,
      401,
    );
    assert.equal(
      (await roster.handleUpdateAccessLevel(request, env, 1)).status,
      401,
    );
    assert.equal((await auth.handleActivate(request, env)).status, 400);
  });
}

// These former SQL mocks could not represent a real independently approved
// formal revision. Retain the same role and field assertions against both
// actual handlers and an isolated SQLite database.
async function editorialFixture(root, role, run) {
  const db = new IsolatedD1();
  const JWT_SECRET = "synthetic-auth-governance";
  const { signJWT } = await import(root + "utils.js");
  const worker = root === "../worker/src/";
  const app = worker
    ? (await import("../worker/src/index.js")).default
    : await import("../functions/api/[[path]].js");
  try {
    db.database.exec(
      readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
    );
    const user = db.database.prepare(
      "INSERT INTO users(id,username,password_hash,role,access_level) VALUES(?,?,?, ?,0)",
    );
    user.run(1, "synthetic-actor", "synthetic", role);
    user.run(2, "synthetic-independent-reviewer", "synthetic", "Reviewer");
    db.database.exec(
      "INSERT INTO characters(id,name) VALUES(2,'synthetic character'),(3,'synthetic original relation'); INSERT INTO records(id,title,grade,content,type,status,author_id,related_character_ids) VALUES(71,'old','八上','old','zhengshi','approved',1,'[3]'); INSERT INTO record_versions(record_id,name,body,is_original,status) VALUES(71,'synthetic original','old',1,'published');",
    );
    const tokens = [
      null,
      await signJWT({ userId: 1 }, JWT_SECRET),
      await signJWT({ userId: 2 }, JWT_SECRET),
    ];
    const env = { DB: db, JWT_SECRET };
    async function call(method, path, userId, body, revision = 0) {
      const request = new Request("https://test.invalid/api" + path, {
        method,
        headers: {
          Authorization: "Bearer " + tokens[userId],
          "X-Record-Management": "true",
          "Content-Type": "application/json",
          "If-Match": '"' + revision + '"',
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return worker
        ? app.fetch(request, env, {})
        : app.onRequest({
            request,
            env,
            params: { path: path.slice(1).split("/") },
          });
    }
    async function approve(changes) {
      const requested = await call("POST", "/records/71/governance", 1, {
        operation: "revise",
        changes,
        reason: "synthetic formal change",
        major_dispute: false,
      });
      assert.equal(requested.status, 201, await requested.clone().text());
      const item = await requested.json();
      const reviewed = await call(
        "PUT",
        "/records/71/governance/" + item.id + "/review",
        2,
        {
          action: "approve",
          decision_reference: "synthetic independent decision",
          review_confirmed: true,
          collective_confirmed: false,
        },
        item.revision,
      );
      assert.equal(reviewed.status, 200, await reviewed.clone().text());
      return { ...changes, governance_request_id: item.id };
    }
    await run(db, call, approve);
  } finally {
    db.close();
  }
}

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(`${root} only administrators can execute independently approved published record revisions`, async () => {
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
      await editorialFixture(root, role, async (db, call, approve) => {
        const changes = { title: "new" };
        const allowed = [
          "SupervisorGeneral",
          "DeputySupervisor",
          "Chairperson",
          "ExecutiveDeputyChair",
        ].includes(role);
        const direct = await call("PUT", "/records/71", 1, changes);
        assert.equal(direct.status, allowed ? 409 : 403, role);
        assert.equal(
          db.database.prepare("SELECT title FROM records WHERE id=71").get()
            .title,
          "old",
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) n FROM audit_logs WHERE action='update_record' AND target_id=71",
            )
            .get().n,
          0,
        );
        if (allowed) {
          const body = await approve(changes);
          const response = await call("PUT", "/records/71", 1, body);
          assert.equal(response.status, 200, await response.clone().text());
          assert.equal(
            db.database.prepare("SELECT title FROM records WHERE id=71").get()
              .title,
            "new",
          );
          assert.equal(
            db.database
              .prepare(
                "SELECT COUNT(*) n FROM audit_logs WHERE action='update_record' AND target_id=71",
              )
              .get().n,
            1,
          );
          assert.equal(
            db.database
              .prepare("SELECT status FROM editorial_governance WHERE id=?")
              .get(body.governance_request_id).status,
            "executed",
          );
        }
      });
    }
  });

  test(`${root} validates and persists manual character IDs`, async () => {
    for (const [ids, expected, stored] of [
      [[2, 2], 200, "[2]"],
      [[], 200, "[]"],
      [null, 200, null],
      [[99], 400, undefined],
      [["2"], 400, undefined],
      ["[2]", 400, undefined],
    ]) {
      await editorialFixture(root, "Chairperson", async (db, call, approve) => {
        const changes = { related_character_ids: ids };
        const direct = await call("PUT", "/records/71", 1, changes);
        assert.equal(direct.status, expected === 200 ? 409 : 400);
        assert.deepEqual(
          {
            ...db.database
              .prepare(
                "SELECT related_character_ids,revision FROM records WHERE id=71",
              )
              .get(),
          },
          { related_character_ids: "[3]", revision: 0 },
        );
        if (expected === 200) {
          const response = await call(
            "PUT",
            "/records/71",
            1,
            await approve(changes),
          );
          assert.equal(
            response.status,
            expected,
            await response.clone().text(),
          );
          assert.deepEqual(
            {
              ...db.database
                .prepare(
                  "SELECT related_character_ids,revision FROM records WHERE id=71",
                )
                .get(),
            },
            { related_character_ids: stored, revision: 1 },
          );
          assert.equal(
            db.database
              .prepare(
                "SELECT COUNT(*) n FROM audit_logs WHERE action='update_record' AND target_id=71",
              )
              .get().n,
            1,
          );
        } else {
          assert.equal(
            db.database
              .prepare(
                "SELECT COUNT(*) n FROM audit_logs WHERE action='update_record' AND target_id=71",
              )
              .get().n,
            0,
          );
        }
      });
    }
  });
}

for (const root of ["../worker/src/routes/", "../functions/_lib/routes/"]) {
  test(`${root} keeps DraftWriter lists and detail reads within the author's drafts`, async () => {
    const records = await import(root + "records.js");
    const { signJWT } = await import(root.replace("routes/", "") + "utils.js");
    const JWT_SECRET = "test-only";
    const token = await signJWT({ userId: 1 }, JWT_SECRET);
    let listQuery;
    const listEnv = {
      JWT_SECRET,
      DB: {
        prepare(sql) {
          return {
            bind(...args) {
              return {
                async first() {
                  if (sql.includes("FROM users"))
                    return {
                      id: 1,
                      username: "writer",
                      auth_policy_marker: "0",
                      voluntary_passkey_marker: "0",
                      voluntary_totp_marker: "0",
                      role: "DraftWriter",
                      access_level: 0,
                    };
                  return null;
                },
                async all() {
                  listQuery = { sql, args };
                  return { results: [] };
                },
              };
            },
          };
        },
      },
    };
    const listResponse = await records.handleListRecords(
      new Request("https://test.invalid/api/records", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      listEnv,
    );
    assert.equal(listResponse.status, 200);
    assert.match(listQuery.sql, /r\.status = 'approved' OR r\.author_id = \?/);
    assert.equal(listQuery.args.includes(1), true);

    const detail = async (authorId) => {
      const env = {
        JWT_SECRET,
        DB: {
          prepare(sql) {
            return {
              bind() {
                return {
                  async first() {
                    if (sql.includes("FROM users"))
                      return {
                        id: 1,
                        username: "writer",
                        auth_policy_marker: "0",
                        voluntary_passkey_marker: "0",
                        voluntary_totp_marker: "0",
                        role: "DraftWriter",
                        access_level: 0,
                      };
                    if (sql.includes("FROM records"))
                      return {
                        id: 9,
                        author_id: authorId,
                        access_level: 0,
                        status: "draft",
                        content: "raw",
                      };
                    return null;
                  },
                  async all() {
                    return {
                      results: [
                        {
                          record_id: 9,
                          body: "draft body",
                          notes: "",
                          commentary: "",
                        },
                      ],
                    };
                  },
                };
              },
            };
          },
        },
      };
      return records.handleGetRecord(
        new Request("https://test.invalid/api/records/9", {
          headers: { Authorization: `Bearer ${token}` },
        }),
        env,
        9,
      );
    };
    const ownDetail = await detail(1);
    assert.equal(ownDetail.status, 200);
    assert.equal((await ownDetail.json()).content, "draft body");
    assert.equal((await detail(2)).status, 404);
  });

  test(`${root} does not return raw record content when no readable version exists`, async () => {
    const records = await import(root + "records.js");
    let versionQuery = "";
    const env = {
      DB: {
        prepare(sql) {
          return {
            bind() {
              return {
                async first() {
                  if (sql.includes("FROM records"))
                    return {
                      id: 9,
                      access_level: 0,
                      status: "approved",
                      content: "raw restricted version",
                      notes: "raw note",
                      honorific: "raw comment",
                    };
                  return null;
                },
                async all() {
                  versionQuery = sql;
                  return { results: [] };
                },
              };
            },
          };
        },
      },
    };
    const response = await records.handleGetRecord(
      new Request("https://test.invalid/api/records/9"),
      env,
      9,
    );
    assert.equal(response.status, 200);
    const record = await response.json();
    assert.equal(record.content, "");
    assert.equal(record.notes, "");
    assert.equal(record.honorific, "");
    assert.match(versionQuery, /v\.access_level>=r\.access_level/);
    assert.match(versionQuery, /v\.access_level<=\?/);
    assert.match(versionQuery, /status='published'/);
  });
}
