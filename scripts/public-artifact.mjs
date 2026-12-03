import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function readLegacyRecords(root) {
  const scriptPath = path.join(root, 'data.js');
  if (!fs.existsSync(scriptPath)) return null;
  const source = fs.readFileSync(scriptPath, 'utf8');
  const context = {};
  vm.runInNewContext(`${source}\n;globalThis.__archive = { historyData, extraHistory, dramaHistory };`, context, { timeout: 5000 });
  return context.__archive;
}

export function scanPublicArtifact(root) {
  const files = [];
  const symbolicLinks = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else {
        files.push(path.relative(root, absolute));
        if (entry.isSymbolicLink()) symbolicLinks.push(path.relative(root, absolute));
      }
    }
  };
  visit(root);

  const prohibitedExtension = /\.(?:sql|sqlite3?|db|dump|bak|backup|csv|tsv|json|jsonl|ndjson|pem|key|zip|gz|7z)$/i;
  const prohibitedName = /(?:^|[._-])(?:roster|activation|credential|credentials|migration|import|backup|export|seed)(?:[._-]|$)/i;
  const unsafeFiles = files.filter(file => prohibitedExtension.test(file) || prohibitedName.test(path.basename(file)));
  assert.deepEqual(unsafeFiles, [], 'private migration, roster, credential, and import materials must not be in Pages output');
  assert.deepEqual(symbolicLinks, [], 'Pages output must not use symbolic links to bypass artifact inspection');

  const archive = readLegacyRecords(root);
  if (archive === null) return { files: files.length, recordCount: 0, dataArchivePresent: false };
  let recordCount = 0;
  for (const group of Object.values(archive)) {
    assert.ok(Array.isArray(group.records), 'legacy archive groups must expose a records array');
    for (const record of group.records) {
      recordCount += 1;
      for (const key of ['accessLevel', 'access_level']) {
        if (Object.hasOwn(record, key)) assert.equal(Number(record[key]), 0, 'public legacy records cannot carry a restricted level');
      }
      if (Object.hasOwn(record, 'status')) assert.ok(['approved', 'published'].includes(record.status), 'unpublished records cannot enter Pages data');
      for (const key of ['activationCredential', 'activation_token_hash', 'legalName', 'legal_name', 'examNo', 'exam_no', 'rosterExamNo', 'roster_exam_no']) {
        assert.equal(Object.hasOwn(record, key), false, 'roster and activation fields must not be embedded in the static archive');
      }
    }
  }
  return { files: files.length, recordCount, dataArchivePresent: true };
}
