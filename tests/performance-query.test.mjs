import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

test("high-volume history and material lookup plans use the declared indexes", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys=ON;");
    database.exec(readFileSync("worker/schema.sql", "utf8"));
    const insertUser =
      database.prepare(`INSERT INTO users (id, username, password_hash, role, access_level)
      VALUES (1, 'synthetic-query-user', 'synthetic-only', 'Chairperson', 5)`);
    insertUser.run();
    const insertRecord =
      database.prepare(`INSERT INTO records (id, title, author_id, grade, date, type, content, status, access_level)
      VALUES (?, ?, 1, '八上', '2026-04-02', 'zhengshi', 'synthetic', ?, 0)`);
    const insertMaterial =
      database.prepare(`INSERT INTO materials (id, title, content, material_type, submitter_id)
      VALUES (?, ?, 'synthetic', 'text', 1)`);
    database.exec("BEGIN");
    for (let id = 1; id <= 2000; id += 1) {
      insertRecord.run(
        id,
        `SYNTHETIC-RECORD-${id}`,
        id % 2 ? "approved" : "draft",
      );
      insertMaterial.run(id, `SYNTHETIC-MATERIAL-${id}`);
    }
    database.exec("COMMIT");

    const recordPlan = database
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM records
      WHERE status='approved' AND access_level<=2 ORDER BY date DESC LIMIT 50`,
      )
      .all();
    const materialPlan = database
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM materials WHERE submitter_id=1 ORDER BY id DESC`,
      )
      .all();
    const recordDetails = recordPlan.map((row) => row.detail).join(" ");
    const materialDetails = materialPlan.map((row) => row.detail).join(" ");
    assert.match(
      recordDetails,
      /idx_records_visibility/,
      `history query should use visibility index: ${recordDetails}`,
    );
    assert.match(
      materialDetails,
      /idx_materials_submitter/,
      `submitter query should use submitter index: ${materialDetails}`,
    );
  } finally {
    database.close();
  }
});
