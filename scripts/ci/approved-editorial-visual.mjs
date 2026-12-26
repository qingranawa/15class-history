import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";

const directory = new URL(
  "../../tests/fixtures/visual-reviewed/editorial-pr49/",
  import.meta.url,
);
const approval = JSON.parse(
  readFileSync(new URL("approval.json", directory), "utf8"),
);
const keys = [320, 390, 768].flatMap((width) =>
  ["light", "dark"].map((theme) => `editorial-${width}x900-${theme}`),
);
const digest = (data) => createHash("sha256").update(data).digest("hex");

export function approvalSourceIsAncestor(cwd) {
  const git = (args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const head = git(["rev-parse", "HEAD"]);
  if (head === approval.sourceCommit) return false;
  const check = spawnSync(
    "git",
    ["merge-base", "--is-ancestor", approval.sourceCommit, head],
    { cwd, encoding: "utf8" },
  );
  // The governance-only branch does not include the approved business commit.
  // No exception is available there; the historical comparison still applies.
  if (check.status !== 0) return false;
  assert.equal(
    git(["rev-parse", approval.sourceCommit + "^{tree}"]),
    approval.sourceTree,
    "approved source tree changed",
  );
  return true;
}

export function approvedSceneReference({
  key,
  width,
  height,
  theme,
  route,
  role,
  engine,
  browserVersion,
  baselineCommit,
  before,
  sourceIsAncestor,
  injecting = false,
}) {
  assert.deepEqual(Object.keys(approval.scenes).sort(), [...keys].sort());
  if (
    injecting ||
    !sourceIsAncestor ||
    !keys.includes(key) ||
    engine !== approval.engine ||
    browserVersion !== approval.browserVersion
  )
    return null;
  assert.equal(route, approval.route, "approved route mismatch");
  assert.equal(role, approval.role, "approved role mismatch");
  assert.equal(baselineCommit, approval.historicalBaseline);
  const scene = approval.scenes[key];
  assert.deepEqual(
    [width, height, theme],
    [scene.width, scene.height, scene.theme],
  );
  assert.deepEqual([before.width, before.height], [width, height]);
  assert.equal(
    digest(before.data),
    scene.historicalBeforeRgbaSha256,
    "historical baseline pixel hash mismatch",
  );
  const image = verifiedApprovedImage(
    scene,
    readFileSync(new URL(key + "-after.png", directory)),
  );
  return {
    image,
    sourceCommit: approval.sourceCommit,
    approvedAfterPngSha256: scene.approvedAfterPngSha256,
  };
}

export function verifiedApprovedImage(scene, bytes) {
  assert.equal(
    digest(bytes),
    scene.approvedAfterPngSha256,
    "approved PNG hash mismatch",
  );
  const image = PNG.sync.read(bytes);
  assert.deepEqual([image.width, image.height], [scene.width, scene.height]);
  assert.equal(
    digest(image.data),
    scene.approvedAfterRgbaSha256,
    "approved PNG pixel hash mismatch",
  );
  return image;
}

export function verifiedCandidateAncestry(cwd, candidateApproval) {
  if (!approvalSourceIsAncestor(cwd)) return false;
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
  const lines = candidateApproval.split(/\r?\n/);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + head],
    "candidate artifact source must match actual Git HEAD",
  );
  assert.deepEqual(
    lines.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
  );
  return true;
}
