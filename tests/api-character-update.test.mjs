import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

globalThis.crypto ??= webcrypto;

const JWT_SECRET = "synthetic-isolated-character-update-secret";
const roots = [
  { name: "Worker", load: () => import("../worker/src/routes/characters.js") },
  {
    name: "Pages Functions",
    load: () => import("../functions/_lib/routes/characters.js"),
  },
];

for (const root of roots) {
  test(`${root.name}: character update trusts the conditional audit result, replays once, and preserves conflicts`, async () => {
    const adapter = new IsolatedD1();
    adapter.database.exec(
      fs.readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
    );
    adapter.database
      .exec(`ALTER TABLE characters ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
      CREATE TRIGGER characters_revision_after_update AFTER UPDATE ON characters
      WHEN NEW.revision = OLD.revision BEGIN
        UPDATE characters SET revision = OLD.revision + 1 WHERE id = NEW.id;
      END;`);
    adapter.database
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, access_level)
      VALUES (1, 'synthetic-character-editor', 'synthetic-only', 'DraftWriter', 5)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO characters (id, name, description)
      VALUES (701, 'SYNTHETIC-CHARACTER-701', 'SYNTHETIC-ORIGINAL')`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (1, 'create_character', 'character', 701, 'synthetic fixture')`,
      )
      .run();

    const prepare = adapter.prepare.bind(adapter);
    adapter.prepare = (sql) => {
      const statement = prepare(sql);
      const bind = statement.bind;
      statement.sql = sql;
      statement.bind = (...values) => Object.assign(bind(...values), { sql });
      return statement;
    };
    const batch = adapter.batch.bind(adapter);
    let characterUpdateBatches = 0;
    adapter.batch = async (statements) => {
      const results = await batch(statements);
      if (statements[0]?.sql?.includes("UPDATE characters SET")) {
        characterUpdateBatches += 1;
        // The audit insert is guarded by changes() in this same atomic batch.
        // The production revision trigger changes the row once more inside the update statement.
        results[0].meta.changes = 2;
      }
      return results;
    };

    try {
      const { signJWT } = await import("../worker/src/utils.js");
      const { handleCharactersRoute } = await root.load();
      const token = await signJWT({ userId: 1 }, JWT_SECRET);
      const makeRequest = (operationId, expectedRevision, description) =>
        new Request("https://history.test/api/characters/701", {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "If-Match": `"${expectedRevision}"`,
            "Idempotency-Key": operationId,
          },
          body: JSON.stringify({ desc: description }),
        });
      const env = { DB: adapter, JWT_SECRET };

      const first = await handleCharactersRoute(
        makeRequest(
          "synthetic-character-update-operation-001",
          1,
          "SYNTHETIC-UPDATED",
        ),
        env,
        "/api/characters/701",
      );
      assert.equal(
        first.status,
        200,
        "a committed conditional audit insert confirms the update succeeded",
      );
      assert.deepEqual(await first.json(), {
        message: "人物更新成功",
        revision: 2,
      });
      assert.equal(
        adapter.database
          .prepare("SELECT description FROM characters WHERE id=701")
          .get().description,
        "SYNTHETIC-UPDATED",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='character' AND target_id=701",
          )
          .get().count,
        2,
      );

      const replay = await handleCharactersRoute(
        makeRequest(
          "synthetic-character-update-operation-001",
          1,
          "SYNTHETIC-UPDATED",
        ),
        env,
        "/api/characters/701",
      );
      assert.equal(replay.status, 200);
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(characterUpdateBatches, 1);
      assert.equal(
        adapter.database
          .prepare("SELECT description FROM characters WHERE id=701")
          .get().description,
        "SYNTHETIC-UPDATED",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='character' AND target_id=701",
          )
          .get().count,
        2,
      );

      const stale = await handleCharactersRoute(
        makeRequest(
          "synthetic-character-stale-operation-001",
          1,
          "SYNTHETIC-STALE",
        ),
        env,
        "/api/characters/701",
      );
      assert.equal(
        stale.status,
        409,
        "an actual stale revision remains a conflict",
      );
      assert.equal((await stale.json()).currentRevision, 2);
      assert.equal(
        characterUpdateBatches,
        1,
        "the stale revision is rejected before the write batch",
      );
      assert.equal(
        adapter.database
          .prepare("SELECT description FROM characters WHERE id=701")
          .get().description,
        "SYNTHETIC-UPDATED",
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='character' AND target_id=701",
          )
          .get().count,
        2,
      );
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name}: material update, decision, and delete use their guarded audit results`, async () => {
    const adapter = new IsolatedD1();
    adapter.database.exec(
      fs.readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
    );
    adapter.database
      .exec(`ALTER TABLE materials ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
      CREATE TRIGGER materials_revision_after_update AFTER UPDATE ON materials
      WHEN NEW.revision = OLD.revision BEGIN
        UPDATE materials SET revision = OLD.revision + 1 WHERE id = NEW.id;
      END;`);
    adapter.database
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, access_level)
      VALUES (1, 'synthetic-material-editor', 'synthetic-only', 'MaterialCollector', 5)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO materials (id, title, submitter_id)
      VALUES (702, 'SYNTHETIC-MATERIAL-702', 1)`,
      )
      .run();
    adapter.database
      .prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (1, 'create_material', 'material', 702, 'synthetic fixture')`,
      )
      .run();

    const prepare = adapter.prepare.bind(adapter);
    adapter.prepare = (sql) => {
      const statement = prepare(sql);
      const bind = statement.bind;
      statement.sql = sql;
      statement.bind = (...values) => Object.assign(bind(...values), { sql });
      return statement;
    };
    const batch = adapter.batch.bind(adapter);
    let materialWriteBatches = 0;
    adapter.batch = async (statements) => {
      const results = await batch(statements);
      if (statements[0]?.sql?.includes("UPDATE materials SET")) {
        materialWriteBatches += 1;
        // The production revision trigger changes the row once more inside the update statement.
        results[0].meta.changes = 2;
      } else if (statements[0]?.sql?.includes("DELETE FROM materials")) {
        materialWriteBatches += 1;
      }
      return results;
    };

    try {
      const { signJWT } = await import("../worker/src/utils.js");
      const { handleMaterialsRoute } = await import(
        root.name === "Worker"
          ? "../worker/src/routes/materials.js"
          : "../functions/_lib/routes/materials.js"
      );
      const token = await signJWT({ userId: 1 }, JWT_SECRET);
      const env = { DB: adapter, JWT_SECRET };
      const makeRequest = (path, method, operationId, expectedRevision, body) =>
        new Request(`https://history.test${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "If-Match": `"${expectedRevision}"`,
            "Idempotency-Key": operationId,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });

      const first = await handleMaterialsRoute(
        makeRequest(
          "/api/materials/702",
          "PUT",
          "synthetic-material-update-operation-001",
          1,
          { title: "SYNTHETIC-UPDATED" },
        ),
        env,
        "/api/materials/702",
      );
      assert.equal(first.status, 200);
      assert.equal((await first.json()).revision, 2);
      const replay = await handleMaterialsRoute(
        makeRequest(
          "/api/materials/702",
          "PUT",
          "synthetic-material-update-operation-001",
          1,
          { title: "SYNTHETIC-UPDATED" },
        ),
        env,
        "/api/materials/702",
      );
      assert.equal(replay.status, 200);
      assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='material' AND target_id=702",
          )
          .get().count,
        2,
      );

      const decision = await handleMaterialsRoute(
        makeRequest(
          "/api/materials/702/decision",
          "PUT",
          "synthetic-material-decision-operation-001",
          2,
          { decision: "accepted" },
        ),
        env,
        "/api/materials/702/decision",
      );
      assert.equal(decision.status, 200);
      assert.equal((await decision.json()).revision, 3);

      const deletion = await handleMaterialsRoute(
        makeRequest(
          "/api/materials/702",
          "DELETE",
          "synthetic-material-delete-operation-001",
          3,
        ),
        env,
        "/api/materials/702",
      );
      assert.equal(deletion.status, 200);
      assert.equal(
        adapter.database.prepare("SELECT id FROM materials WHERE id=702").get(),
        undefined,
      );
      assert.equal(
        adapter.database
          .prepare(
            "SELECT COUNT(*) AS count FROM audit_logs WHERE target_type='material' AND target_id=702",
          )
          .get().count,
        4,
      );
      assert.equal(materialWriteBatches, 3);
    } finally {
      adapter.close();
    }
  });
}
