import { gzipSync, brotliCompressSync } from "node:zlib";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyFinalizedArtifact } from "./scan-artifact.mjs";

const root = new URL("../../", import.meta.url);
const frontend = new URL("../", import.meta.url);
const dist = new URL("../dist/", import.meta.url);
const candidateFile = new URL(
  "../performance-business-budget.candidate.json",
  import.meta.url,
);
const historyFiles = [
  "frontend/performance-budget.json",
  "frontend/scripts/check-performance-budget.mjs",
  "frontend/scripts/performance-graph.mjs",
  "frontend/scripts/scan-artifact.mjs",
  "docs/qa/react-foundation-performance-baseline.json",
  "docs/qa/react-foundation-performance-baseline.md",
];
const businessMetrics = [
  "initialCssRawBytes",
  "initialCssGzipBytes",
  "initialCssBrotliBytes",
  "largestAsyncChunkRawBytes",
  "largestAsyncChunkGzipBytes",
  "largestAsyncChunkBrotliBytes",
  "largestDynamicRouteRawBytes",
  "largestDynamicRouteGzipBytes",
  "largestDynamicRouteBrotliBytes",
  "totalOutputBytes",
];
const sessionEntry = "src/session/session-manager.ts";
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const sameKeys = (obj, keys, label) =>
  assert.deepEqual(Object.keys(obj).sort(), [...keys].sort(), label);
const gitBlob = (bytes) =>
  createHash("sha1")
    .update("blob " + bytes.byteLength + "\0")
    .update(bytes)
    .digest("hex");

function check(evidenceSource) {
  const config = readJson(candidateFile);
  assert.equal(config.schemaVersion, 1);
  assert.equal(config.profile, "complete-business-release");
  assert.equal(config.status, "candidate-not-enabled");
  assert.equal(
    process.version,
    config.measurement.node,
    "candidate requires the measured Node version",
  );
  assert.equal(
    readJson(new URL("package.json", frontend)).devDependencies.vite,
    config.measurement.vite,
    "candidate requires the measured Vite version",
  );
  sameKeys(
    config.protectedGitBlobs,
    historyFiles,
    "protected history scope differs",
  );
  for (const file of historyFiles)
    assert.equal(
      gitBlob(readFileSync(new URL(file, root))),
      config.protectedGitBlobs[file],
      "protected input changed: " + file,
    );

  const frozen = readJson(new URL("performance-budget.json", frontend));
  assert.equal(frozen.status, "frozen");
  sameKeys(
    config.artifactLimits,
    businessMetrics,
    "business limit scope differs",
  );
  assert.ok(
    Object.values(config.artifactLimits).every((n) => count(n) && n > 0),
    "missing candidate limit",
  );

  const files = verifyFinalizedArtifact(fileURLToPath(dist));
  const metadata = readFileSync(
    new URL("RELEASE-ARTIFACT-APPROVAL.txt", dist),
    "utf8",
  ).split("\n");
  assert.deepEqual(
    metadata.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + evidenceSource],
    "finalized artifact source does not match the explicit SHA",
  );
  assert.deepEqual(
    metadata.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
    "candidate requires a non-approved release artifact",
  );

  // Use the unchanged calculator, including its graph and unreferenced-JS checks.
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("./check-performance-budget.mjs", import.meta.url),
        ),
        "--report",
      ],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    ),
  );
  sameKeys(
    report.actual,
    Object.keys(frozen.artifact),
    "candidate artifact measurements are incomplete",
  );
  const routes = report.dynamicRoutes;
  const entries = new Set(routes.map((route) => route.entry));
  assert.ok(
    config.requiredBusinessEntries.length &&
      config.requiredBusinessEntries.every((key) => entries.has(key)),
    "missing required complete-business dynamic entry",
  );
  assert.ok(
    config.requiredNestedBusinessPaths.length &&
      config.requiredNestedBusinessPaths.every((path) =>
        routes.some(
          (route) => JSON.stringify(route.path) === JSON.stringify(path),
        ),
      ),
    "missing required nested business path",
  );
  assert.ok(
    routes.some(
      (route) => route.path.length === 1 && route.entry === sessionEntry,
    ),
    "missing direct authenticated startup path",
  );

  const failures = [];
  function compare(scope, metric, actual, limit) {
    assert.ok(
      count(actual) && count(limit),
      "missing or invalid metric: " + scope + "." + metric,
    );
    if (actual > limit) failures.push({ scope, metric, actual, limit });
  }
  for (const [metric, actual] of Object.entries(report.actual)) {
    const business = Object.hasOwn(config.artifactLimits, metric);
    compare(
      business ? "business-candidate" : "frozen-shared-shell",
      metric,
      actual,
      business ? config.artifactLimits[metric] : frozen.artifact[metric],
    );
  }
  // The global maxima above still include the PDF reader. Also guard smaller routes.
  const sizes = new Map();
  function measure(file) {
    if (!sizes.has(file)) {
      const data = readFileSync(new URL(file, dist));
      sizes.set(file, [
        data.length,
        gzipSync(data, { level: 9 }).length,
        brotliCompressSync(data).length,
      ]);
    }
    return sizes.get(file);
  }
  const scripts = new Set(report.dynamicJavaScriptFiles);
  for (const route of routes) {
    if (
      route.path.includes(sessionEntry) ||
      route.path.includes("src/features/principle/PrincipleViewer.tsx")
    )
      continue;
    const totals = [0, 0, 0];
    for (const file of route.files) {
      measure(file).forEach((bytes, i) => {
        totals[i] += bytes;
        if (scripts.has(file)) {
          const metric =
            "largestAsyncChunk" + ["Raw", "Gzip", "Brotli"][i] + "Bytes";
          compare(file, metric, bytes, config.nonReaderLimits[metric]);
        }
      });
    }
    totals.forEach((bytes, i) => {
      const metric =
        "largestDynamicRoute" + ["Raw", "Gzip", "Brotli"][i] + "Bytes";
      compare(
        route.path.join(">"),
        metric,
        bytes,
        config.nonReaderLimits[metric],
      );
    });
  }
  compare(
    "frozen-anonymous-startup",
    "rawBytes",
    report.actual.initialJavaScriptRawBytes,
    frozen.sessionStartup.anonymousInitialJavaScriptRawBytes,
  );
  sameKeys(
    report.authenticatedStartup,
    Object.keys(frozen.sessionStartup.authenticatedJavaScript),
    "authenticated metrics missing",
  );
  for (const [metric, limit] of Object.entries(
    frozen.sessionStartup.authenticatedJavaScript,
  ))
    compare(
      "frozen-authenticated-startup",
      metric,
      report.authenticatedStartup[metric],
      limit,
    );
  return {
    sourceCommit: evidenceSource,
    artifactFileCount: files.length,
    actual: report.actual,
    authenticatedStartup: report.authenticatedStartup,
    failures,
  };
}

const usage =
  "Usage: node scripts/check-business-performance-candidate.mjs --candidate --expect-source <full-source-sha>";
try {
  assert.ok(
    process.argv.length === 5 &&
      process.argv[2] === "--candidate" &&
      process.argv[3] === "--expect-source" &&
      /^[0-9a-f]{40}$/.test(process.argv[4]),
    usage,
  );
  const result = check(process.argv[4]);
  console.log(
    JSON.stringify(
      {
        status: result.failures.length
          ? "candidate_over_budget"
          : "candidate_within_limits",
        productionApproval: false,
        ...result,
      },
      null,
      2,
    ),
  );
  if (result.failures.length) process.exitCode = 1;
} catch (error) {
  console.error(
    JSON.stringify({
      status: "candidate_invalid",
      productionApproval: false,
      reason: error.message,
    }),
  );
  process.exitCode = 2;
}
