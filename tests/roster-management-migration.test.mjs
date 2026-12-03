import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('roster safety migration adds required revisions and timeline tombstones after 2.0 migration', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-roster-migration-'));
  let database;
  try {
    database = new DatabaseSync(path.join(temporaryRoot, 'isolated-d1.sqlite'));
    database.exec('PRAGMA foreign_keys=ON;');
    database.exec(fs.readFileSync(path.join(root, 'tests/fixtures/class-history-legacy-schema.sql'), 'utf8'));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-class-history-2.sql'), 'utf8'));
    database.exec(fs.readFileSync(path.join(root, 'worker/migration-roster-management-safety.sql'), 'utf8'));

    const columns = table => new Set(database.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name));
    for (const name of ['revision', 'last_mutation_token', 'is_active', 'deleted_at']) assert.ok(columns('users').has(name));
    for (const name of ['revision', 'last_mutation_token']) assert.ok(columns('class_roster').has(name));
    assert.ok(columns('timeline_entries').has('removed_at'));
    const rosterState = database.prepare('SELECT id, revision FROM roster_state').get();
    assert.equal(rosterState.id, 1);
    assert.equal(rosterState.revision, 1);
  } finally {
    if (database) database.close();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
