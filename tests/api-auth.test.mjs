import { test } from "node:test";
import assert from "node:assert/strict";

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
          canReadLevel({ access_level: viewer, role: "user" }, required),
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
      canReadLevel({ access_level: 5, role: "user" }, 5),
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
                      role,
                      access_level: accessLevel,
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

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(`${root} only administrators can directly update published records`, async () => {
    const { handleUpdateRecord } = await import(root + "routes/records.js");
    const { signJWT } = await import(root + "utils.js");
    const JWT_SECRET = "test-only";
    const token = await signJWT({ userId: 1 }, JWT_SECRET);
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
      const queries = [];
      const env = {
        JWT_SECRET,
        DB: {
          batch(statements) {
            return Promise.all(statements.map((statement) => statement.run()));
          },
          prepare(sql) {
            return {
              bind() {
                return {
                  async first() {
                    if (sql.includes("revoked_session_tokens")) return null;
                    if (sql.includes("FROM users"))
                      return { id: 1, username: "test", role };
                    return {
                      id: 71,
                      author_id: 1,
                      status: "approved",
                      title: "old",
                      grade: "八上",
                      type: "zhengshi",
                      content: "old",
                      revision: 0,
                    };
                  },
                  async run() {
                    queries.push(sql);
                    return {
                      meta: {
                        changes: sql.startsWith("UPDATE records") ? 1 : 0,
                      },
                    };
                  },
                };
              },
            };
          },
        },
      };
      const request = new Request("https://test.invalid/api/records/71", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "new" }),
      });
      const response = await handleUpdateRecord(request, env, 71);
      const allowed = [
        "SupervisorGeneral",
        "DeputySupervisor",
        "Chairperson",
        "ExecutiveDeputyChair",
      ].includes(role);
      assert.equal(response.status, allowed ? 200 : 403, role);
      assert.equal(
        queries.some((sql) => sql.includes("UPDATE records")),
        allowed,
      );
      assert.equal(
        queries.some((sql) => sql.includes("INSERT INTO audit_logs")),
        allowed,
      );
    }
  });
}

for (const root of ["../worker/src/", "../functions/_lib/"]) {
  test(`${root} validates and persists manual character IDs`, async () => {
    const { handleUpdateRecord } = await import(root + "routes/records.js");
    const { signJWT } = await import(root + "utils.js");
    const JWT_SECRET = "test-only";
    const token = await signJWT({ userId: 1 }, JWT_SECRET);
    for (const [ids, expected, stored] of [
      [[2, 2], 200, "[2]"],
      [[], 200, "[]"],
      [null, 200, null],
      [[99], 400, undefined],
      [["2"], 400, undefined],
      ["[2]", 400, undefined],
    ]) {
      const updates = [];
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
                    if (sql.includes("FROM users"))
                      return { id: 1, role: "Chairperson" };
                    return {
                      id: 71,
                      author_id: 1,
                      status: "approved",
                      title: "old",
                      grade: "八上",
                      type: "zhengshi",
                      content: "old",
                      revision: 1,
                    };
                  },
                  async all() {
                    assert.match(sql, /json_each\(\?\)/);
                    assert.equal(args.length, 1);
                    return {
                      results: JSON.parse(args[0])
                        .filter((id) => id === 2)
                        .map((id) => ({ id })),
                    };
                  },
                  async run() {
                    if (sql.startsWith("UPDATE records"))
                      updates.push({ sql, args });
                    return {
                      meta: {
                        changes: sql.startsWith("UPDATE records") ? 1 : 0,
                      },
                    };
                  },
                };
              },
            };
          },
        },
      };
      const request = new Request("https://test.invalid/api/records/71", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ related_character_ids: ids }),
      });
      assert.equal(
        (await handleUpdateRecord(request, env, 71)).status,
        expected,
      );
      if (expected === 200) {
        assert.equal(updates.length, 1);
        assert.match(updates[0].sql, /related_character_ids=\?/);
        assert.match(updates[0].sql, /revision=revision\+1/);
        assert.equal(updates[0].args[9], stored);
      } else assert.equal(updates.length, 0);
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
