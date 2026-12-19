import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

globalThis.crypto ??= webcrypto;
const secret = "synthetic-record-edit-test-only";

for (const [name, load] of [
  ["Worker", () => import("../worker/src/index.js")],
  ["Pages Functions", () => import("../functions/api/[[path]].js")],
]) {
  test(`${name} 允许委员会按角色编辑已发布史事并保护审核、修订与审计`, async () => {
    const module = await load();
    const { signJWT } = await import("../worker/src/utils.js");
    const db = new IsolatedD1();
    try {
      db.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const insert = db.database.prepare(
        "INSERT INTO users (id,username,password_hash,role,access_level) VALUES (?,?,'test',?,?)",
      );
      insert.run(1, "synthetic-leader", "ExecutiveDeputyChair", 1);
      insert.run(2, "synthetic-user", "user", 5);
      insert.run(3, "synthetic-supervisor", "SupervisorGeneral", 1);
      insert.run(4, "synthetic-reviewer", "Reviewer", 5);
      insert.run(5, "synthetic-writer", "DraftWriter", 5);
      db.database
        .exec(`INSERT INTO records (id,title,grade,content,honorific,notes,date,type,status,access_level,author_id)
        VALUES (10,'合成史事','八上','原正文','原评语','原注释','2026-04-02','zhengshi','approved',5,3);
        INSERT INTO record_versions (record_id,name,body,notes,commentary,access_level,status,is_original)
        VALUES (10,'原文','原正文','原注释','原评语',5,'published',1);`);
      const tokens = await Promise.all(
        [1, 2, 3, 4, 5].map((userId) => signJWT({ userId }, secret)),
      );
      const env = {
        DB: db,
        JWT_SECRET: secret,
        ALLOW_RESTRICTED_RECORD_ACCESS: "true",
        PUBLIC_ARTIFACT_RELEASE_APPROVED: "true",
      };
      let operation = 0;
      async function call(
        user,
        method,
        path,
        body,
        revision,
        management = true,
      ) {
        const headers = { Authorization: `Bearer ${tokens[user - 1]}` };
        if (management) headers["X-Record-Management"] = "true";
        if (body) headers["Content-Type"] = "application/json";
        if (revision !== undefined) headers["If-Match"] = `"${revision}"`;
        if (method !== "GET")
          headers["Idempotency-Key"] =
            `synthetic-edit-operation-${++operation}`;
        const request = new Request(`https://test.invalid/api${path}`, {
          method,
          headers,
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return name === "Worker"
          ? module.default.fetch(request, env)
          : module.onRequest({
              request,
              env,
              params: { path: path.slice(1).split("/") },
            });
      }
      assert.equal((await call(1, "GET", "/records/10")).status, 200);
      assert.equal(
        (await call(2, "PUT", "/records/10", { title: "越权" }, 0)).status,
        403,
      );
      assert.equal(
        (await call(4, "PUT", "/records/10", { title: "审定越权" }, 0)).status,
        403,
      );
      assert.equal(
        (await call(5, "POST", "/records/10/versions", { name: "越权版本" }))
          .status,
        403,
      );
      const payload = {
        title: "修改标题",
        grade: "九下",
        date: "2026-05-03",
        type: "xishi",
        content: "新正文",
        honorific: "新史评",
        notes: "史料来源",
        accessLevel: 6,
        related_character_ids: [],
      };
      const saved = await call(1, "PUT", "/records/10", payload, 0);
      assert.equal(saved.status, 200, await saved.clone().text());
      const stored = db.database
        .prepare("SELECT * FROM records WHERE id=10")
        .get();
      assert.equal(stored.status, "approved");
      for (const [key, value] of Object.entries({
        title: payload.title,
        grade: payload.grade,
        date: payload.date,
        type: payload.type,
        content: payload.content,
        honorific: payload.honorific,
        notes: payload.notes,
        access_level: 6,
      })) {
        assert.equal(stored[key], value);
      }
      const original = db.database
        .prepare(
          "SELECT * FROM record_versions WHERE record_id=10 AND is_original=1",
        )
        .get();
      assert.equal(original.access_level, 6);
      assert.equal(original.status, "published");
      assert.equal(original.body, payload.content);
      assert.equal((await call(2, "GET", "/records/10")).status, 404);
      assert.equal((await call(3, "GET", "/records/10")).status, 200);
      assert.equal(
        (await call(1, "PUT", "/records/10", { title: "过期修改" }, 0)).status,
        409,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT count(*) AS n FROM audit_logs WHERE action='change_access_level' AND target_id=10",
          )
          .get().n,
        1,
      );
      assert.equal(
        (await call(1, "PUT", "/records/10", { status: "draft" }, 1)).status,
        403,
      );
      const concurrent = await Promise.all([
        call(1, "PUT", "/records/10", { title: "并发甲" }, 1),
        call(1, "PUT", "/records/10", { title: "并发乙" }, 1),
      ]);
      assert.deepEqual(
        concurrent.map((response) => response.status).sort(),
        [200, 409],
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT count(*) AS n FROM audit_logs WHERE action='update_record' AND target_id=10",
          )
          .get().n,
        2,
      );
      assert.equal(
        (await call(3, "PUT", "/users/1/access-level", { accessLevel: 2 }, 1))
          .status,
        403,
      );
      assert.equal(
        (await call(3, "PUT", "/users/3/access-level", { accessLevel: 2 }, 1))
          .status,
        403,
      );
      assert.equal(
        (await call(1, "PUT", "/users/2/access-level", { accessLevel: 1 }, 1))
          .status,
        409,
      );
      assert.equal(
        (await call(1, "PUT", "/users/2/access-level", { accessLevel: 2 }, 1))
          .status,
        200,
      );
      assert.equal(
        db.database
          .prepare("SELECT access_level,revision FROM users WHERE id=2")
          .get().access_level,
        2,
      );
      assert.equal(
        (
          await call(
            3,
            "PUT",
            "/records/access-level",
            { recordIds: [10], accessLevel: 6 },
            undefined,
            false,
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await call(1, "PUT", "/records/access-level", {
            recordIds: [10],
            accessLevel: 4,
          })
        ).status,
        200,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT revision,access_level,status FROM records WHERE id=10",
          )
          .get().revision,
        3,
      );
      assert.equal(
        db.database
          .prepare(
            "SELECT access_level FROM record_versions WHERE record_id=10 AND is_original=1",
          )
          .get().access_level,
        4,
      );
    } finally {
      db.close();
    }
  });
}

test("等级迁移保留史事、版本、默认版本、关系、专题和自增序列", () => {
  const db = new IsolatedD1();
  try {
    const schema = readFileSync(
      new URL("../worker/schema.sql", import.meta.url),
      "utf8",
    )
      .replaceAll("BETWEEN 0 AND 6", "BETWEEN 0 AND 5")
      .replace("    last_mutation_token TEXT,\n    date TEXT", "    date TEXT");
    db.database.exec(schema);
    db.database
      .exec(`INSERT INTO users (id,username,password_hash) VALUES (1,'synthetic','test');
      INSERT INTO records (id,title,grade,author_id,access_level) VALUES (10,'甲','八上',1,5),(11,'乙','八上',1,0),(99,'删除','八上',1,0);
      DELETE FROM records WHERE id=99;
      INSERT INTO record_versions (id,record_id,name,access_level,is_original) VALUES (20,10,'原文',5,1),(21,10,'另版',5,0);
      UPDATE record_default_versions SET version_id=21,revision=3 WHERE record_id=10;
      INSERT INTO record_relations (id,source_record_id,target_record_id,relation_type,description,created_by)
        VALUES (30,10,11,'补充','说明',1);
      INSERT INTO topics (id,title) VALUES (40,'专题');
      INSERT INTO topic_records VALUES (40,10,2);`);
    const tables = [
      "records",
      "record_versions",
      "record_default_versions",
      "record_relations",
      "topic_records",
    ];
    const before = tables.map((table) =>
      db.database.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(),
    );
    const migration = readFileSync(
      new URL(
        "../worker/migration-record-access-level-six.sql",
        import.meta.url,
      ),
      "utf8",
    );
    // 在已重建表后模拟迁移事务失败，验证原有数据与结构都能恢复。
    db.database.exec("BEGIN");
    try {
      db.database.exec(migration);
      assert.throws(
        () => db.database.exec("UPDATE records SET access_level=7 WHERE id=10"),
        /CHECK constraint failed/,
      );
    } finally {
      db.database.exec("ROLLBACK");
    }
    for (const [index, table] of tables.entries()) {
      assert.deepEqual(
        db.database.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(),
        before[index],
      );
    }
    assert.throws(
      () => db.database.exec("UPDATE records SET access_level=6 WHERE id=10"),
      /CHECK constraint failed/,
    );
    db.database.exec("BEGIN");
    db.database.exec(migration);
    db.database.exec("COMMIT");
    assert.equal(
      db.database.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    for (let index = 0; index < tables.length; index++) {
      const after = db.database
        .prepare(`SELECT * FROM ${tables[index]} ORDER BY 1`)
        .all();
      if (index === 0) for (const row of after) delete row.last_mutation_token;
      assert.deepEqual(after, before[index]);
    }
    assert.deepEqual(db.database.prepare("PRAGMA foreign_key_check").all(), []);
    db.database.exec(
      "UPDATE records SET access_level=6 WHERE id=10; UPDATE record_versions SET access_level=6 WHERE id=20;",
    );
    const inserted = db.database
      .prepare(
        "INSERT INTO records (title,grade,author_id) VALUES ('新','八上',1)",
      )
      .run();
    assert.ok(Number(inserted.lastInsertRowid) > 99);
  } finally {
    db.close();
  }
});
