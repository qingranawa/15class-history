import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
    assert.equal(
      createHash("sha256").update(read(name)).digest("hex"),
      digest,
      "reviewed business performance input changed: " + name,
    );
  }
  const config = JSON.parse(read("performance-business-budget.candidate.json"));
  // Validate the original graph, scanner, shell checker and both baseline
  // reports *before* running the archived evaluator with those dependencies.
  for (const [name, blob] of Object.entries(config.protectedGitBlobs)) {
    const bytes = read("../" + name);
    const hash = createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes);
    assert.equal(hash.digest("hex"), blob, "frozen input changed: " + name);
  }
  return config;
}

// 发布配置只能进一步收紧已审核的上限。
export function applyReleaseSizeLimits(report, candidate, frozen, release) {
  assert.equal(release.schemaVersion, 1);
  const limits = { ...frozen.artifact, ...candidate.artifactLimits };
  const authenticatedLimits = {
    ...frozen.sessionStartup.authenticatedJavaScript,
  };
  for (const [target, overrides] of [
    [limits, release.artifactLimits],
    [authenticatedLimits, release.authenticatedJavaScriptLimits],
  ]) {
    assert.ok(overrides && typeof overrides === "object");
    for (const [metric, value] of Object.entries(overrides)) {
      assert.ok(
        Object.hasOwn(target, metric),
        `unknown release size metric: ${metric}`,
      );
      assert.ok(
        Number.isSafeInteger(value) && value > 0,
        `invalid release size limit: ${metric}`,
      );
      assert.ok(
        value <= target[metric],
        `cannot raise release limit: ${metric}`,
      );
      target[metric] = value;
    }
  }
  assert.ok(
    Number.isSafeInteger(release.browserAnonymousJavaScriptRawBytes) &&
      release.browserAnonymousJavaScriptRawBytes > 0 &&
      release.browserAnonymousJavaScriptRawBytes <=
        frozen.sessionStartup.anonymousInitialJavaScriptRawBytes,
  );
  assert.deepEqual(
    Object.keys(report.actual).sort(),
    Object.keys(limits).sort(),
  );
  assert.deepEqual(
    Object.keys(report.authenticatedStartup).sort(),
    Object.keys(authenticatedLimits).sort(),
  );
  const failures = [];
  const compare = (scope, metric, actual, limit) => {
    assert.ok(
      Number.isSafeInteger(actual) && actual >= 0,
      `invalid measurement: ${scope}.${metric}`,
    );
    if (actual > limit) failures.push({ scope, metric, actual, limit });
  };
  for (const [metric, limit] of Object.entries(limits))
    compare("artifact", metric, report.actual[metric], limit);
  compare(
    "anonymous-startup",
    "rawBytes",
    report.actual.initialJavaScriptRawBytes,
    frozen.sessionStartup.anonymousInitialJavaScriptRawBytes,
  );
  for (const [metric, limit] of Object.entries(authenticatedLimits))
    compare(
      "authenticated-startup",
      metric,
      report.authenticatedStartup[metric],
      limit,
    );
  return { failures, limits };
}

export function checkCompleteBusinessBudget(directory = frontend) {
  assert.equal(
    fs.realpathSync(directory),
    fs.realpathSync(frontend),
    "the verifier must run in this checkout",
  );
  const config = reviewedBusinessPolicy(directory);
  const source =
    process.env.GITHUB_SHA ||
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: directory,
      encoding: "utf8",
    }).trim();
  assert.match(source, /^[a-f0-9]{40}$/);
  if (fs.existsSync(path.resolve(directory, "../.git"))) {
    assert.equal(
      execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
        cwd: directory,
        encoding: "utf8",
      }).trim(),
      source,
      "checkout SHA mismatch",
    );
  }
  // 保留原校验器的全部失败信息，包括冻结的启动预算。
  const measurement = spawnSync(
    process.execPath,
    [
      "scripts/check-business-performance-candidate.mjs",
      "--candidate",
      "--expect-source",
      source,
    ],
    { cwd: directory, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  assert.ifError(measurement.error);
  assert.ok(
    measurement.status === 0 || measurement.status === 1,
    `制品测量失败：${measurement.stderr}`,
  );
  const report = JSON.parse(measurement.stdout);
  assert.equal(
    report.status,
    measurement.status === 0
      ? "candidate_within_limits"
      : "candidate_over_budget",
  );
  assert.equal(report.sourceCommit, source);
  assert.equal(report.productionApproval, false);
  assert.deepEqual(report.failures, [], "完整制品超过已审核的预算");
  assert.equal(measurement.status, 0);
  const frozen = JSON.parse(
    fs.readFileSync(path.join(directory, "performance-budget.json"), "utf8"),
  );
  const release = JSON.parse(
    fs.readFileSync(
      path.join(directory, "performance-release-budget.json"),
      "utf8",
    ),
  );
  const { failures, limits } = applyReleaseSizeLimits(
    report,
    config,
    frozen,
    release,
  );
  assert.deepEqual(failures, [], "发布制品超过大小预算");
  return {
    ...report,
    status: "candidate_within_limits",
    failures,
    profile,
    maxTotalBytes: limits.totalOutputBytes,
    maxSingleAssetBytes: limits.largestAsyncChunkRawBytes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  assert.equal(
    process.argv.length,
    2,
    "no flag overrides for the business gate",
  );
  console.log(JSON.stringify(checkCompleteBusinessBudget(), null, 2));
}
