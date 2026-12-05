import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('follow-up migrations add roster safety and an explicit default reading version', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-roster-migration-'));
  let database;
  try {
    database = new DatabaseSync(path.join(temporaryRoot, 'isolated-d1.sqlite'));
    database.exec('PRAGMA foreign_keys=ON;');
    database.exec(fs.readFileSync(path.join(root, 'tests/fixtures/class-history-legacy-schema.sql'), 'utf8'));
    const user = database.prepare("INSERT INTO users (username, password_hash, role) VALUES ('synthetic-default-migration-user', 'test-only', 'SupervisorGeneral')").run();
    const oldRecord = database.prepare(`INSERT INTO records (title, grade, content, status, author_id)
      VALUES ('SYNTHETIC-OLD-RECORD', '八上', 'synthetic old content', 'approved', ?)`)
      .run(Number(user.lastInsertRowid));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-class-history-2.sql'), 'utf8'));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-roster-management-safety.sql'), 'utf8'));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-default-reading-version.sql'), 'utf8'));
    database.prepare("INSERT INTO class_roster (exam_no,legal_name,bound_at) VALUES ('0424251558','Synthetic person',datetime('now'))").run();
    database.prepare("UPDATE users SET roster_exam_no='0424251558' WHERE id=?").run(Number(user.lastInsertRowid));
    const person = database.prepare("INSERT INTO characters (name) VALUES ('Synthetic person')").run();
    const biography = database.prepare("INSERT INTO biographies (character_id,owner_user_id,title,body) VALUES (?,?,'Synthetic','unchanged body')")
      .run(Number(person.lastInsertRowid), Number(user.lastInsertRowid));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-roster-character-bindings.sql'), 'utf8'));
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM roster_character_bindings').get().count, 0,
      'existing identities are not automatically assigned to characters');
    const oldBio = database.prepare('SELECT character_id,body FROM biographies WHERE id=?').get(Number(biography.lastInsertRowid));
    assert.equal(oldBio.character_id, Number(person.lastInsertRowid));
    assert.equal(oldBio.body, 'unchanged body');
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);

    const columns = table => new Set(database.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name));
    for (const name of ['revision', 'last_mutation_token', 'is_active', 'deleted_at']) assert.ok(columns('users').has(name));
    for (const name of ['revision', 'last_mutation_token']) assert.ok(columns('class_roster').has(name));
    assert.ok(columns('timeline_entries').has('removed_at'));
    const rosterState = database.prepare('SELECT id, revision FROM roster_state').get();
    assert.equal(rosterState.id, 1);
    assert.equal(rosterState.revision, 1);
    const initialDefault = database.prepare(`SELECT d.version_id, d.revision, v.is_original, v.body
      FROM record_default_versions d JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=?`)
      .get(Number(oldRecord.lastInsertRowid));
    assert.equal(initialDefault.is_original, 1);
    assert.equal(initialDefault.revision, 1);
    assert.equal(initialDefault.body, 'synthetic old content');

    const newRecord = database.prepare(`INSERT INTO records (title, grade, content, status, author_id)
      VALUES ('SYNTHETIC-NEW-RECORD', '八上', 'synthetic new content', 'draft', ?)`)
      .run(Number(user.lastInsertRowid));
    database.prepare(`INSERT INTO record_versions (record_id, name, body, is_original)
      VALUES (?, '原文', 'synthetic new content', 1)`).run(Number(newRecord.lastInsertRowid));
    const newDefault = database.prepare(`SELECT v.is_original, v.body FROM record_default_versions d
      JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=?`).get(Number(newRecord.lastInsertRowid));
    assert.equal(newDefault.is_original, 1, 'the trigger selects the original for newly created records');
    assert.equal(newDefault.body, 'synthetic new content');
  } finally {
    if (database) database.close();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
