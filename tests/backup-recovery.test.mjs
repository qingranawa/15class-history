import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

test("synthetic D1 backup restores records, versions, pointers and audit history", () => {
  const directory = mkdtempSync(
    path.join(tmpdir(), "15class-backup-recovery-"),
  );
  const backupFile = path.join(directory, "history.sqlite");
  const source = new DatabaseSync(":memory:");
  let restored;
  try {
    source.exec("PRAGMA foreign_keys=ON;");
    source.exec(readFileSync("worker/schema.sql", "utf8"));
    source
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, access_level)
      VALUES (90001, 'synthetic-backup-owner', 'synthetic-only', 'Chairperson', 5)`,
      )
      .run();
    source
      .prepare(
        `INSERT INTO records (id, title, author_id, grade, date, type, content, status, access_level)
      VALUES (90001, 'SYNTHETIC-BACKUP-RECORD', 90001, '八上', '2026-04-02', 'zhengshi', 'SYNTHETIC-BODY', 'approved', 0)`,
      )
      .run();
    source
      .prepare(
        `INSERT INTO record_versions (id, record_id, name, body, commentary, status, is_original)
      VALUES (90001, 90001, '原文', 'SYNTHETIC-BODY', 'SYNTHETIC-CRITICISM', 'published', 1)`,
      )
      .run();
    source
      .prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (90001, 'backup_fixture', 'record', 90001, 'synthetic-only')`,
      )
      .run();
    source.exec(`VACUUM INTO '${backupFile.replaceAll("'", "''")}'`);
    restored = new DatabaseSync(backupFile);
    restored.exec("PRAGMA foreign_keys=ON;");
    assert.equal(
      restored.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
    const record = restored
      .prepare(
        `SELECT r.content, v.body, v.commentary, d.version_id FROM records r
      JOIN record_versions v ON v.record_id=r.id AND v.is_original=1
      JOIN record_default_versions d ON d.record_id=r.id WHERE r.id=90001`,
      )
      .get();
    assert.deepEqual(Object.fromEntries(Object.entries(record)), {
      content: "SYNTHETIC-BODY",
      body: "SYNTHETIC-BODY",
      commentary: "SYNTHETIC-CRITICISM",
      version_id: 90001,
    });
    assert.equal(
      restored
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE target_id=90001",
        )
        .get().count,
      1,
    );
  } finally {
    restored?.close();
    source.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
