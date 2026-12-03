import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPublicArtifact } from '../scripts/public-artifact.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(repositoryRoot, 'history');

test('Pages artifact scan accepts the current public archive and excludes private import materials', () => {
  const result = scanPublicArtifact(publicRoot);
  assert.equal(result.recordCount, 16);
});

test('Pages artifact scan rejects import material and non-public records', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-public-artifact-'));
  try {
    fs.writeFileSync(path.join(temporaryRoot, 'data.js'), 'var historyData={records:[{id:1,accessLevel:0}]};var extraHistory={records:[]};var dramaHistory={records:[]};');
    assert.equal(scanPublicArtifact(temporaryRoot).recordCount, 1);
    fs.writeFileSync(path.join(temporaryRoot, 'roster-import.csv'), 'synthetic-only');
    assert.throws(() => scanPublicArtifact(temporaryRoot), /private migration, roster, credential, and import/);
    fs.unlinkSync(path.join(temporaryRoot, 'roster-import.csv'));
    fs.writeFileSync(path.join(temporaryRoot, 'data.js'), 'var historyData={records:[{id:1,accessLevel:2}]};var extraHistory={records:[]};var dramaHistory={records:[]};');
    assert.throws(() => scanPublicArtifact(temporaryRoot), /public legacy records cannot carry a restricted level/);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('Pages artifact scan accepts the archive after verified removal', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-empty-public-artifact-'));
  try {
    assert.equal(scanPublicArtifact(temporaryRoot).recordCount, 0);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
