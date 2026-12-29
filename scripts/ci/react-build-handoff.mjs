#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertSameReactArtifact,
  verifyReactOnlyArtifact,
} from "../../frontend/scripts/check-react-only-artifact.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const fullSha = /^[a-f0-9]{40}$/;
const image =
  "node:24.15.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7";
const lockfiles = ["package-lock.json", "frontend/package-lock.json"];
function git(root, ...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}
function regular(file) {
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), "expected regular file");
}
function directory(dir) {
  const stat = fs.lstatSync(dir);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), "expected directory");
}
export function sourceIdentity(root, env = process.env) {
  const commit = git(root, "rev-parse", "--verify", "HEAD");
  const tree = git(root, "rev-parse", "--verify", "HEAD^{tree}");
  assert.match(commit, fullSha);
  assert.match(tree, fullSha);
  if (env.GITHUB_ACTIONS === "true") {
    assert.ok(
      env.GITHUB_SHA && env.GITHUB_RUN_ID,
      "CI source and run are required",
    );
  }
  if (env.GITHUB_SHA)
    assert.equal(commit, env.GITHUB_SHA, "GitHub checkout mismatch");
  if (env.GITHUB_RUN_ID) assert.match(env.GITHUB_RUN_ID, /^\d+$/);
  const locks = Object.fromEntries(
    lockfiles.map((file) => {
      const local = path.join(root, file);
      regular(local);
      const frozen = execFileSync("git", ["show", "HEAD:" + file], {
        cwd: root,
      });
      const localHash = sha256(fs.readFileSync(local));
      assert.equal(
        localHash,
        sha256(frozen),
        "lockfile differs from checked-out source",
      );
      return [file, localHash];
    }),
  );
  return {
    commit,
    tree,
    runId: env.GITHUB_RUN_ID ?? null,
    lockSha256: locks,
    node: process.version,
    buildImage: env.GITHUB_ACTIONS === "true" ? image : null,
  };
}
function inventory(root, identity) {
  directory(root);
  const files = verifyReactOnlyArtifact(root).map(
    ({ relative, sha256, size }) => ({
      relative,
      sha256,
      size,
    }),
  );
  const approval = fs.readFileSync(
    path.join(root, "RELEASE-ARTIFACT-APPROVAL.txt"),
    "utf8",
  );
  const lines = approval.split(/\r?\n/);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + identity.commit],
    "artifact source mismatch",
  );
  assert.deepEqual(
    lines.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
    "artifact must not carry production approval",
  );
  assert.ok(
    files.some(({ relative }) => relative === ".vite/manifest.json"),
    "Vite manifest missing",
  );
  return files;
}
export function sealBuild(root, bundle, env = process.env) {
  const identity = sourceIdentity(root, env);
  if (env.GITHUB_ACTIONS === "true")
    assert.equal(env.CI_BUILD_IMAGE, image, "strict producer image mismatch");
  const dist = path.join(root, "frontend", "dist");
  const files = inventory(dist, identity);
  assert.ok(!fs.existsSync(bundle), "bundle must be new");
  fs.mkdirSync(bundle);
  fs.cpSync(dist, path.join(bundle, "dist"), {
    recursive: true,
    dereference: false,
  });
  assertSameReactArtifact(dist, path.join(bundle, "dist"));
  fs.writeFileSync(
    path.join(bundle, "manifest.json"),
    JSON.stringify({ schemaVersion: 1, source: identity, files }, null, 2) +
      "\n",
    { flag: "wx" },
  );
  return { source: identity, files: files.length };
}
export function installBuild(root, bundle, env = process.env) {
  const identity = sourceIdentity(root, env);
  directory(bundle);
  assert.deepEqual(
    fs.readdirSync(bundle).sort(),
    ["dist", "manifest.json"],
    "unexpected artifact payload",
  );
  const manifest = path.join(bundle, "manifest.json");
  regular(manifest);
  const actual = JSON.parse(fs.readFileSync(manifest, "utf8"));
  assert.equal(actual.schemaVersion, 1, "unknown handoff schema");
  assert.deepEqual(
    actual.source,
    identity,
    "artifact SHA/tree/run/lock/runtime mismatch",
  );
  const source = path.join(bundle, "dist");
  const files = inventory(source, identity);
  assert.deepEqual(actual.files, files, "artifact inventory/hash mismatch");
  const dist = path.join(root, "frontend", "dist");
  assert.ok(
    !fs.existsSync(dist),
    "consumer must start without an existing build",
  );
  fs.cpSync(source, dist, { recursive: true, dereference: false });
  assertSameReactArtifact(source, dist);
  return { source: identity, files: files.length };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = process.cwd();
  const bundle = path.join(root, "ci-react-artifact");
  const mode = process.argv[2];
  assert.ok(
    mode === "seal" || mode === "install",
    "usage: react-build-handoff.mjs seal|install",
  );
  const result =
    mode === "seal" ? sealBuild(root, bundle) : installBuild(root, bundle);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
