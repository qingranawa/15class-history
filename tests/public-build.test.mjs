import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPublicArtifact } from '../scripts/public-artifact.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test("production Pages command builds the React artifact instead of history/", () => {
  const rootPackage = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  assert.equal(
    rootPackage.scripts["build:pages:react"],
    "npm --prefix frontend ci && npm --prefix frontend run build:pages:deployment",
  );
  const frontendPackage = JSON.parse(
    fs.readFileSync(path.join(root, "frontend/package.json"), "utf8"),
  );
  const deploymentBuild = frontendPackage.scripts["build:pages:deployment"];
  assert.match(deploymentBuild, /\bvite build\b/);
  assert.match(deploymentBuild, /\bnpm run check:artifact\b/);
  assert.match(
    frontendPackage.scripts.build,
    /\bnpm run check:performance-budget\b/,
  );
  const viteConfig = fs.readFileSync(
    path.join(root, "frontend/vite.config.ts"),
    "utf8",
  );
  assert.match(viteConfig, /outDir:\s*["']dist["']/);
  assert.equal(fs.existsSync(path.join(root, "frontend/index.html")), true);
});

function build(profile, outputRoot) {
  const result = spawnSync(process.execPath, ['scripts/build-pages.mjs', profile], {
    cwd: root,
    env: { ...process.env, PAGES_BUILD_OUTPUT_ROOT: outputRoot },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${profile} build failed: ${result.stderr}`);
  return result.stdout.trim();
}

test('Pages development and release profiles are separate, repeatable, and scan-gated', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), '15class-pages-build-'));
  try {
    const developmentOutput = build('development', temporaryRoot);
    const development = path.join(temporaryRoot, 'development');
    assert.match(developmentOutput, /development artifact/);
    assert.equal(scanPublicArtifact(development).recordCount, 16);
    assert.equal(fs.existsSync(path.join(development, 'RELEASE-ARTIFACT-APPROVAL.txt')), false);

    const releaseOutput = build('release', temporaryRoot);
    const release = path.join(temporaryRoot, 'release');
    assert.match(releaseOutput, /release artifact/);
    assert.equal(scanPublicArtifact(release).recordCount, 0);
    assert.equal(fs.readFileSync(path.join(release, '.build-profile'), 'utf8').trim(), 'release');
    assert.match(fs.readFileSync(path.join(release, 'data.js'), 'utf8'), /historyData = \{ records: \[\] \}/);
    assert.doesNotMatch(fs.readFileSync(path.join(release, 'data.js'), 'utf8'), /historyData\.records\s*=\s*\[/);
    assert.match(fs.readFileSync(path.join(release, 'RELEASE-ARTIFACT-APPROVAL.txt'), 'utf8'), /legacy-public-records=0/);
    assert.match(fs.readFileSync(path.join(release, 'RELEASE-ARTIFACT-APPROVAL.txt'), 'utf8'), /d1-migration=not-attested/);
    assert.equal(fs.existsSync(path.join(release, 'migration-class-history-2.sql')), false,
      'private database migration material is outside the Pages build root');

    const firstManifest = fs.readFileSync(path.join(release, 'BUILD-MANIFEST.txt'), 'utf8');
    build('release', temporaryRoot);
    assert.equal(fs.readFileSync(path.join(release, 'BUILD-MANIFEST.txt'), 'utf8'), firstManifest,
      'the same source produces the same release manifest');
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
