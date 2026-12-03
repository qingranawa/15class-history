import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPublicArtifact } from './public-artifact.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = process.argv[2];
assert.ok(['development', 'release'].includes(profile), 'usage: node scripts/build-pages.mjs development|release');

const outputBase = path.resolve(process.env.PAGES_BUILD_OUTPUT_ROOT || path.join(root, 'dist'));
const output = path.join(outputBase, profile);
fs.mkdirSync(outputBase, { recursive: true });
if (fs.existsSync(output) && fs.lstatSync(output).isSymbolicLink()) {
  throw new Error(`Refusing to write through a symbolic link: ${path.relative(root, output)}`);
}
fs.rmSync(output, { recursive: true, force: true });
fs.cpSync(path.join(root, 'history'), output, { recursive: true, dereference: false });
fs.writeFileSync(path.join(output, '.build-profile'), `${profile}\n`, 'utf8');

if (profile === 'release') {
  fs.writeFileSync(path.join(output, 'data.js'), [
    'var historyData = { records: [] };',
    'var extraHistory = { records: [] };',
    'var dramaHistory = { records: [] };',
    'var characters = [];',
    '',
  ].join('\n'), 'utf8');
}

const scan = scanPublicArtifact(output);
if (profile === 'development') assert.equal(scan.recordCount, 16, 'development profile must retain the current 16 public legacy entries');
if (profile === 'release') assert.equal(scan.recordCount, 0, 'release profile must not publish legacy archive entries');

function artifactFiles(directory, relative = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const childRelative = path.join(relative, entry.name);
    const childAbsolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return artifactFiles(childAbsolute, childRelative);
    return [childRelative.split(path.sep).join('/')];
  }).sort();
}

const manifestLines = artifactFiles(output)
  .filter(file => !['BUILD-MANIFEST.txt', 'RELEASE-ARTIFACT-APPROVAL.txt'].includes(file))
  .map(file => `${createHash('sha256').update(fs.readFileSync(path.join(output, file))).digest('hex')}  ${file}`);
const manifest = [`profile=${profile}`, ...manifestLines, ''].join('\n');
fs.writeFileSync(path.join(output, 'BUILD-MANIFEST.txt'), manifest, 'utf8');

if (profile === 'release') {
  const manifestHash = createHash('sha256').update(manifest).digest('hex');
  fs.writeFileSync(path.join(output, 'RELEASE-ARTIFACT-APPROVAL.txt'), [
    'profile=release',
    'legacy-public-records=0',
    'public-artifact-scan=passed',
    `manifest-sha256=${manifestHash}`,
    'd1-migration=not-attested',
    '',
  ].join('\n'), 'utf8');
}

const finalScan = scanPublicArtifact(output);
if (profile === 'release') assert.equal(finalScan.recordCount, 0, 'final release artifact must remain archive-free');
process.stdout.write(`Built Pages ${profile} artifact: ${path.relative(root, output)} (${finalScan.files} files, ${finalScan.recordCount} legacy records)\n`);
