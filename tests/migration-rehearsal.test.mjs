import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = value => createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');

function legacyArchiveRecords() {
  const context = {};
  const source = fs.readFileSync(path.join(root, 'history/data.js'), 'utf8');
  vm.runInNewContext(`${source}\n;globalThis.__archive = { historyData, extraHistory, dramaHistory };`, context, { timeout: 5000 });
  return Object.values(context.__archive).flatMap(group => group.records);
}

test('isolated D1 migration restores a pre-migration backup and preserves every legacy archive body', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-migration-rehearsal-'));
  const databasePath = path.join(temporaryRoot, 'isolated-d1.sqlite');
  const backupPath = path.join(temporaryRoot, 'before-migration.sqlite');
  const legacySchema = fs.readFileSync(path.join(root, 'tests/fixtures/class-history-legacy-schema.sql'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'worker/migration-class-history-2.sql'), 'utf8');
  const archive = legacyArchiveRecords();
  const mapping = [];
  let database;

  try {
    database = new DatabaseSync(databasePath);
    database.exec('PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON;');
    database.exec(legacySchema);
    const user = database.prepare("INSERT INTO users (username, password_hash, role) VALUES ('synthetic-migration-user', 'test-only', 'SupervisorGeneral')").run();
    const authorId = Number(user.lastInsertRowid);
    const insert = database.prepare(`INSERT INTO records
      (title, grade, content, honorific, notes, date, type, status, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?)`);
    for (const [index, record] of archive.entries()) {
      const type = record.grade === '外史' ? 'waishi' : record.grade === '戏史' ? 'xishi' : 'zhengshi';
      const result = insert.run(record.title, record.grade || '七上', record.content || '', record.honorific || '',
        record.notes || '', record.date || '', type, authorId);
      mapping.push({ id: Number(result.lastInsertRowid), index, content: record.content || '', notes: record.notes || '', commentary: record.honorific || '' });
    }
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM records').get().count, 16,
      'isolated legacy D1 starts with all 16 public static archive records');
    database.close();
    database = undefined;
    fs.copyFileSync(databasePath, backupPath);

    database = new DatabaseSync(databasePath);
    const firstStatement = 'ALTER TABLE users ADD COLUMN access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 5);';
    database.exec(firstStatement);
    assert.throws(() => database.exec(migration), /duplicate column name/i,
      'the rehearsal deliberately stops after partial DDL to exercise the documented restore path');
    database.close();
    database = undefined;
    fs.copyFileSync(backupPath, databasePath);

    database = new DatabaseSync(databasePath);
    database.exec('PRAGMA foreign_keys=ON;');
    database.exec(migration);

    const counts = database.prepare(`SELECT
      (SELECT COUNT(*) FROM records) AS records,
      (SELECT COUNT(*) FROM record_versions WHERE is_original=1) AS originals,
      (SELECT COUNT(*) FROM class_roster) AS roster,
      (SELECT COUNT(*) FROM commemorations WHERE month=4 AND day=2 AND event_year=2026 AND enabled=1) AS founding_commemoration`).get();
    assert.equal(counts.records, 16);
    assert.equal(counts.originals, 16);
    assert.equal(counts.roster, 0);
    assert.equal(counts.founding_commemoration, 1);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM records WHERE access_level<>0').get().count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM users WHERE access_level<>0').get().count, 0);

    const migrated = database.prepare(`SELECT r.id, r.content, r.notes, r.honorific, v.body, v.notes AS version_notes,
      v.commentary, r.access_level, v.access_level AS version_access_level
      FROM records r JOIN record_versions v ON v.record_id=r.id AND v.is_original=1 ORDER BY r.id`).all();
    assert.equal(migrated.length, mapping.length);
    for (const expected of mapping) {
      const row = migrated.find(candidate => candidate.id === expected.id);
      assert.ok(row, `legacy record ${expected.index} has a migrated row`);
      assert.equal(sha256(row.content), sha256(expected.content), `legacy record ${expected.index} body remains unchanged`);
      assert.equal(sha256(row.body), sha256(expected.content), `legacy record ${expected.index} original version preserves full body`);
      assert.equal(sha256(row.notes), sha256(expected.notes), `legacy record ${expected.index} notes remain unchanged`);
      assert.equal(sha256(row.version_notes), sha256(expected.notes), `legacy record ${expected.index} original notes are preserved`);
      assert.equal(sha256(row.honorific), sha256(expected.commentary), `legacy record ${expected.index} commentary remains unchanged`);
      assert.equal(sha256(row.commentary), sha256(expected.commentary), `legacy record ${expected.index} original commentary is preserved`);
      assert.equal(row.access_level, 0, `legacy record ${expected.index} migrates as public`);
      assert.equal(row.version_access_level, 0, `legacy original version ${expected.index} migrates as public`);
    }
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    if (database) database.close();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
