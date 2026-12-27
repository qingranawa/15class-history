import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  syntheticCharacters,
  syntheticLegacyRecords,
} from "./fixtures/class-history-legacy-synthetic.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (value) =>
  createHash("sha256")
    .update(String(value ?? ""), "utf8")
    .digest("hex");

test("isolated D1 migration restores a pre-migration backup and preserves every synthetic legacy archive body and access boundary", () => {
  const temporaryRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "15class-migration-rehearsal-"),
  );
  const databasePath = path.join(temporaryRoot, "isolated-d1.sqlite");
  const backupPath = path.join(temporaryRoot, "before-migration.sqlite");
  const legacySchema = fs.readFileSync(
    path.join(root, "tests/fixtures/class-history-legacy-schema.sql"),
    "utf8",
  );
  const migration = fs.readFileSync(
    path.join(root, "worker/migration-class-history-2.sql"),
    "utf8",
  );
  const archive = syntheticLegacyRecords;
  const mapping = [];
  let database;

  try {
    database = new DatabaseSync(databasePath);
    database.exec("PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON;");
    database.exec(legacySchema);
    const user = database
      .prepare(
        "INSERT INTO users (username, password_hash, role) VALUES ('synthetic-migration-user', 'test-only', 'SupervisorGeneral')",
      )
      .run();
    const authorId = Number(user.lastInsertRowid);
    const insertCharacter = database.prepare(
      "INSERT INTO characters (name) VALUES (?)",
    );
    const characterIds = syntheticCharacters.map((name) =>
      Number(insertCharacter.run(name).lastInsertRowid),
    );
    const insert = database.prepare(`INSERT INTO records
      (title, grade, content, honorific, notes, date, type, status, related_character_ids, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [index, record] of archive.entries()) {
      const type =
        record.grade === "外史"
          ? "waishi"
          : record.grade === "戏史"
            ? "xishi"
            : "zhengshi";
      const relations = JSON.stringify(
        record.persons.map((i) => characterIds[i]),
      );
      const result = insert.run(
        record.title,
        record.grade,
        record.content,
        record.honorific,
        record.notes,
        record.date,
        type,
        record.status,
        relations,
        authorId,
      );
      mapping.push({
        ...record,
        id: Number(result.lastInsertRowid),
        index,
        type,
        relations,
        commentary: record.honorific,
      });
    }
    assert.throws(
      () =>
        insert.run(
          "合成非法状态",
          "七上",
          "",
          "",
          "",
          "",
          "zhengshi",
          "invalid-fixture-status",
          "[]",
          authorId,
        ),
      /CHECK constraint failed/i,
    );
    assert.equal(
      archive.length,
      16,
      "the fixture retains the previous 16-record rehearsal size",
    );
    assert.equal(
      database.prepare("SELECT COUNT(*) AS count FROM records").get().count,
      archive.length,
      "the isolation database must neither drop fixtures nor accept an invalid status",
    );
    database.close();
    database = undefined;
    fs.copyFileSync(databasePath, backupPath);

    database = new DatabaseSync(databasePath);
    const firstStatement =
      "ALTER TABLE users ADD COLUMN access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5);";
    database.exec(firstStatement);
    assert.throws(
      () => database.exec(migration),
      /duplicate column name/i,
      "the rehearsal deliberately stops after partial DDL to exercise the documented restore path",
    );
    database.close();
    database = undefined;
    fs.copyFileSync(backupPath, databasePath);

    database = new DatabaseSync(databasePath);
    database.exec("PRAGMA foreign_keys=ON;");
    assert.ok(
      !database
        .prepare("PRAGMA table_info(users)")
        .all()
        .some((column) => column.name === "access_level"),
      "backup restoration removes the partially applied DDL before a second attempt",
    );
    database.exec(migration);

    const counts = database
      .prepare(
        `SELECT
      (SELECT COUNT(*) FROM records) AS records,
      (SELECT COUNT(*) FROM record_versions WHERE is_original=1) AS originals,
      (SELECT COUNT(*) FROM class_roster) AS roster,
      (SELECT COUNT(*) FROM commemorations WHERE month=4 AND day=2 AND event_year=2026 AND enabled=1) AS founding_commemoration`,
      )
      .get();
    assert.equal(counts.records, archive.length);
    assert.equal(counts.originals, archive.length);
    assert.equal(counts.roster, 0);
    assert.equal(counts.founding_commemoration, 1);
    assert.equal(
      database
        .prepare("SELECT COUNT(*) AS count FROM records WHERE access_level<>0")
        .get().count,
      0,
    );
    assert.equal(
      database
        .prepare("SELECT COUNT(*) AS count FROM users WHERE access_level<>0")
        .get().count,
      0,
    );

    const migrated = database
      .prepare(
        `SELECT r.id, r.title, r.grade, r.date, r.type, r.status,
      r.related_character_ids, r.content, r.notes, r.honorific, v.body, v.notes AS version_notes,
      v.commentary, v.status AS version_status, r.access_level, v.access_level AS version_access_level
      FROM records r JOIN record_versions v ON v.record_id=r.id AND v.is_original=1 ORDER BY r.id`,
      )
      .all();
    assert.equal(migrated.length, mapping.length);
    for (const expected of mapping) {
      const row = migrated.find((candidate) => candidate.id === expected.id);
      assert.ok(row, `legacy record ${expected.index} has a migrated row`);
      assert.equal(row.title, expected.title);
      assert.equal(row.grade, expected.grade);
      assert.equal(row.date, expected.date);
      assert.equal(row.type, expected.type);
      assert.equal(row.status, expected.status);
      assert.equal(row.related_character_ids, expected.relations);
      assert.equal(
        row.content,
        expected.content,
        "legacy content preserves null versus empty",
      );
      assert.equal(
        row.notes,
        expected.notes,
        "legacy notes preserve null versus empty",
      );
      assert.equal(
        row.honorific,
        expected.commentary,
        "legacy commentary preserves null versus empty",
      );
      for (const [column, value] of [
        ["body", expected.content],
        ["version_notes", expected.notes],
        ["commentary", expected.commentary],
      ]) {
        if (value === null)
          assert.equal(
            row[column],
            "",
            `original version normalizes null ${column} to an empty string`,
          );
      }
      assert.equal(
        row.version_status,
        expected.status === "approved" ? "published" : "draft",
      );
      assert.equal(
        sha256(row.content),
        sha256(expected.content),
        `legacy record ${expected.index} body remains unchanged`,
      );
      assert.equal(
        sha256(row.body),
        sha256(expected.content),
        `legacy record ${expected.index} original version preserves full body`,
      );
      assert.equal(
        sha256(row.notes),
        sha256(expected.notes),
        `legacy record ${expected.index} notes remain unchanged`,
      );
      assert.equal(
        sha256(row.version_notes),
        sha256(expected.notes),
        `legacy record ${expected.index} original notes are preserved`,
      );
      assert.equal(
        sha256(row.honorific),
        sha256(expected.commentary),
        `legacy record ${expected.index} commentary remains unchanged`,
      );
      assert.equal(
        sha256(row.commentary),
        sha256(expected.commentary),
        `legacy record ${expected.index} original commentary is preserved`,
      );
      assert.equal(
        row.access_level,
        0,
        `legacy record ${expected.index} migrates as public`,
      );
      assert.equal(
        row.version_access_level,
        0,
        `legacy original version ${expected.index} migrates as public`,
      );
    }
    const publicList = database.prepare(
      "SELECT id FROM records WHERE status='approved' AND access_level<=? ORDER BY id",
    );
    assert.deepEqual(
      publicList.all(0).map((r) => Number(r.id)),
      mapping.filter((x) => x.status === "approved").map((x) => x.id),
      "drafts and pending records remain non-public",
    );
    const publicRow = mapping.find((x) => x.status === "approved");
    const protect = database.prepare(
      "UPDATE records SET access_level=? WHERE id=?",
    );
    protect.run(5, publicRow.id);
    assert.ok(
      !publicList.all(0).some((r) => Number(r.id) === publicRow.id),
      "protected synthetic record is absent from the public selection",
    );
    assert.ok(publicList.all(5).some((r) => Number(r.id) === publicRow.id));
    for (const invalidLevel of [-1, 6]) {
      assert.throws(
        () => protect.run(invalidLevel, publicRow.id),
        /CHECK constraint failed/i,
      );
    }
    assert.equal(
      database
        .prepare("SELECT access_level FROM records WHERE id=?")
        .get(publicRow.id).access_level,
      5,
    );
    assert.equal(
      database.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    if (database) database.close();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("editorial archival migration preserves old rows, edges, and revision history", () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys=ON;");
    const fresh = fs.readFileSync(path.join(root, "worker/schema.sql"), "utf8");
    const previous = fresh.replaceAll("    deleted_at TEXT,\n", "");
    database.exec(previous);
    database.exec(`INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic','test-only','Chairperson');
      INSERT INTO committee_history(id,title,body) VALUES(1,'synthetic','original');
      INSERT INTO biographies(id,owner_user_id,title,body) VALUES(1,1,'synthetic','original');
      INSERT INTO biography_revisions(biography_id,editor_user_id,editor_kind,snapshot) VALUES(1,1,'owner','{"accessLevel":0}');
      INSERT INTO topics(id,title,summary) VALUES(1,'synthetic','original');
      INSERT INTO commemorations(id,title,month,day,description,related_topic_ids) VALUES(901,'synthetic',1,1,'original','[1]');
      INSERT INTO timeline_entries(source_type,source_id,summary) VALUES('committee_history',1,'original');`);
    const tables = [
      "committee_history",
      "biographies",
      "topics",
      "commemorations",
      "biography_revisions",
      "timeline_entries",
    ];
    const before = tables.map((table) =>
      database.prepare(`SELECT * FROM ${table}`).all(),
    );
    database.exec(
      fs.readFileSync(
        path.join(root, "worker/migration-editorial-deletion.sql"),
        "utf8",
      ),
    );
    for (const [index, table] of tables.entries()) {
      const rows = database.prepare(`SELECT * FROM ${table}`).all();
      for (const row of rows)
        if (Object.hasOwn(row, "deleted_at")) {
          assert.equal(row.deleted_at, null);
          delete row.deleted_at;
        }
      assert.deepEqual(rows, before[index]);
    }
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    database.close();
  }
});
