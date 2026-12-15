import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../", import.meta.url));
const script = fileURLToPath(import.meta.url);
const profile = "complete-business-v1";

// Pin the approved data and verifier together. Neither the historical candidate
// nor the original shell checker is edited or allowed to select its own limits.
const pins = {
  "performance-business-budget.candidate.json":
    "3961b18c0574840a8419dedac9338fca745abf193c9e8af02b8b12b47e9b0d14",
  "scripts/check-business-performance-candidate.mjs":
    "fc2a25492ca93ac3f36a1807d3b2b6802ae7f69a36746bc43202be2feaa01b63",
};

export function reviewedBusinessPolicy(directory) {
  const read = (name) => fs.readFileSync(path.resolve(directory, name));
  assert.equal(JSON.parse(read("package.json")).performanceProfile, profile);
  for (const [name, digest] of Object.entries(pins)) {
    assert.equal(createHash("sha256").update(read(name)).digest("hex"), digest,
      "reviewed business performance input changed: " + name);
  }
  const config = JSON.parse(read("performance-business-budget.candidate.json"));
  // Validate the original graph, scanner, shell checker and both baseline
  // reports *before* running the archived evaluator with those dependencies.
  for (const [name, blob] of Object.entries(config.protectedGitBlobs)) {
    const bytes = read("../" + name);
    const hash = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes);
    assert.equal(hash.digest("hex"), blob, "frozen input changed: " + name);
  }
  return config;
}

export function checkCompleteBusinessBudget(directory = frontend) {
  assert.equal(fs.realpathSync(directory), fs.realpathSync(frontend),
    "the verifier must run in this checkout");
  const config = reviewedBusinessPolicy(directory);
  const source = process.env.GITHUB_SHA || execFileSync(
    "git", ["rev-parse", "--verify", "HEAD"], { cwd: directory, encoding: "utf8" },
  ).trim();
  assert.match(source, /^[a-f0-9]{40}$/);
  if (fs.existsSync(path.resolve(directory, "../.git"))) {
    assert.equal(execFileSync("git", ["rev-parse", "--verify", "HEAD"],
      { cwd: directory, encoding: "utf8" }).trim(), source, "checkout SHA mismatch");
  }
  // This pins Node/Vite, checks the finalized tree and exact source, requires
  // all business entries/nested paths, and enforces unchanged startup caps.
  const report = JSON.parse(execFileSync(process.execPath, [
    "scripts/check-business-performance-candidate.mjs", "--candidate", "--expect-source", source,
  ], { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }));
  assert.equal(report.status, "candidate_within_limits");
  assert.equal(report.sourceCommit, source);
  assert.equal(report.productionApproval, false);
  assert.deepEqual(report.failures, []);
  return { ...report, profile, maxTotalBytes: config.artifactLimits.totalOutputBytes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  assert.equal(process.argv.length, 2, "no flag overrides for the business gate");
  console.log(JSON.stringify(checkCompleteBusinessBudget(), null, 2));
}
