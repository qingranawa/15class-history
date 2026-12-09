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

test('Pages artifact scan enforces record rules in every legacy archive group', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-record-rules-'));
  const groups = ['historyData', 'extraHistory', 'dramaHistory'];
  const writeArchive = (group, record) => {
    const source = groups.map(name => `var ${name} = ${JSON.stringify({ records: name === group ? [record] : [] })};`).join('\n');
    fs.writeFileSync(path.join(temporaryRoot, 'data.js'), source);
  };
  const cases = [
    [{ accessLevel: 1 }, /restricted level/],
    [{ access_level: 5 }, /restricted level/],
    [{ status: 'pending' }, /unpublished records/],
    ...['activationCredential', 'activation_token_hash', 'legalName', 'legal_name', 'examNo', 'exam_no', 'rosterExamNo', 'roster_exam_no']
      .map(key => [{ [key]: null }, /roster and activation fields/]),
  ];
  try {
    for (const group of groups) {
      for (const status of ['approved', 'published']) {
        writeArchive(group, { id: 1, accessLevel: 0, access_level: 0, status });
        assert.equal(scanPublicArtifact(temporaryRoot).recordCount, 1);
      }
      for (const [record, expected] of cases) {
        writeArchive(group, { id: 1, ...record });
        assert.throws(() => scanPublicArtifact(temporaryRoot), expected, `${group}: ${JSON.stringify(record)}`);
      }
    }
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('Pages artifact scan rejects nested private files and directory links', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-artifact-paths-'));
  try {
    const artifact = path.join(temporaryRoot, 'artifact');
    const nested = path.join(artifact, 'assets');
    const outside = path.join(temporaryRoot, 'outside');
    fs.mkdirSync(nested, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'fixture.txt'), 'synthetic-only');
    fs.writeFileSync(path.join(nested, 'public.txt'), 'synthetic-only');
    assert.equal(scanPublicArtifact(artifact).files, 1);
    for (const name of ['fixture.SQL', 'roster.txt', 'activation.txt']) {
      const file = path.join(nested, name);
      fs.writeFileSync(file, 'synthetic-only');
      assert.throws(() => scanPublicArtifact(artifact), /private migration, roster, credential, and import/);
      fs.unlinkSync(file);
    }
    fs.symlinkSync(outside, path.join(nested, 'linked-assets'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => scanPublicArtifact(artifact), /symbolic links/);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
