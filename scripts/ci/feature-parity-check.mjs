#!/usr/bin/env node
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const contract = JSON.parse(
  readFileSync("docs/qa/feature-parity-contract.json", "utf8"),
);
assert.equal(contract.version, 3);
assert.equal(
  contract.historicalBaseline,
  "1e683f8115e61322626e9aa77bf2064f31d35244",
  "historical evidence must stay pinned to the pre-migration source",
);
const requiredFeatures = [
  "history-reading-search-filter",
  "character-records-relationships",
  "editorial-record-review-publish-withdraw",
  "record-reading-versions-and-criticism",
  "biographies-and-character-associations",
  "material-submission-and-review",
  "accounts-and-role-boundaries",
  "account-class-identity-activation",
  "roster-activation-and-audit",
  "mcp-scoped-api-contract",
  "onboarding-guide",
  "contribution-instructions",
  "committee-contact",
  "constitution",
];
assert.ok(Array.isArray(contract.features));
const ids = new Set();
const canonicalRoutes = new Set([
  "/",
  "/login",
  "/account",
  "/admin",
  "/editorial",
  "/submit",
  "/contribute",
  "/guide",
  "/joinus",
  "/principle",
]);
const uiRoutes = new Set();
function validateHistoricalPath(value, id) {
  assert.ok(
    typeof value === "string" &&
      /^(?:history|tests|worker|frontend)\//.test(value) &&
      path.posix.normalize(value) === value &&
      !value.split("/").includes(".."),
    `${id} needs a repository-relative historical evidence path`,
  );
}
function validateCurrentEvidence(evidence, id) {
  assert.ok(
    Array.isArray(evidence) && evidence.length,
    `${id} needs current behavior evidence`,
  );
  for (const file of evidence) {
    assert.match(
      file,
      /^(?:frontend\/tests|tests)\/.+\.(?:spec|test)\.[cm]?[jt]s$/,
    );
    assert.ok(
      path.posix.normalize(file) === file && !file.split("/").includes(".."),
    );
    assert.ok(
      existsSync(file),
      `${id} references missing current evidence ${file}`,
    );
  }
}
for (const feature of contract.features) {
  assert.ok(
    feature.id && !ids.has(feature.id),
    `missing or duplicate feature id: ${feature.id}`,
  );
  ids.add(feature.id);
  validateHistoricalPath(feature.legacyEntry, feature.id);
  assert.ok(
    Array.isArray(feature.legacyEvidence) && feature.legacyEvidence.length,
  );
  for (const evidence of feature.legacyEvidence) {
    // The former source/test files can be deleted after parity is verified.
    // Historical evidence is still traceable at contract.historicalBaseline.
    validateHistoricalPath(evidence, feature.id);
  }
  if (feature.scope === "react-ui") {
    assert.equal(
      feature.reactStatus,
      "implemented",
      `${feature.id} must be migrated into the React UI`,
    );
    assert.ok(Array.isArray(feature.routes) && feature.routes.length);
    for (const route of feature.routes) {
      assert.ok(
        canonicalRoutes.has(route),
        `${feature.id} lists a noncanonical route: ${route}`,
      );
      uiRoutes.add(route);
    }
    validateCurrentEvidence(feature.reactEvidence, feature.id);
    assert.ok(
      feature.reactEvidence.some((file) => file.startsWith("frontend/tests/")),
      `${feature.id} must have browser-facing React evidence, not only API tests`,
    );
  } else if (feature.scope === "api-contract") {
    assert.equal(
      feature.reactStatus,
      "preserved-api",
      `${feature.id} must remain explicitly scoped to the existing API`,
    );
    assert.equal(feature.reactEvidence, null, `${feature.id} has no React UI`);
    validateCurrentEvidence(feature.apiEvidence, feature.id);
  } else {
    assert.fail(`${feature.id} has an unsupported scope: ${feature.scope}`);
  }
}
for (const id of requiredFeatures)
  assert.ok(ids.has(id), `missing parity capability: ${id}`);
assert.deepEqual(
  uiRoutes,
  canonicalRoutes,
  "parity evidence must cover every canonical page",
);

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(child) : [child];
  });
}
const routeFiles = listFiles("frontend/src/routes").filter((file) =>
  /\.(?:tsx|jsx)$/.test(file),
);
assert.ok(
  routeFiles.length >= 4,
  "the React router and compatibility routes must exist",
);
const runtimeFiles = [
  ...listFiles("frontend/src").filter((file) =>
    /\.(?:ts|tsx|js|jsx)$/.test(file),
  ),
  "frontend/index.html",
];
const runtime = runtimeFiles
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");
assert.match(runtime, /createRoot\s*\(/, "the UI must mount through React");
assert.match(
  runtime,
  /RouterProvider/,
  "routes must render through the React router",
);
assert.doesNotMatch(
  runtime,
  /<iframe\b|dangerouslySetInnerHTML|\binnerHTML\s*=|insertAdjacentHTML\s*\(/i,
  "the React runtime must not embed legacy pages or render HTML strings",
);
assert.doesNotMatch(
  runtime,
  /(?:[/"']|^)data\.js(?:[?"']|$)|\b(?:src|href)\s*=\s*["']\/?(?:history\/)?(?:js|css)\//m,
  "the React runtime must not load the retired static archive or browser scripts",
);
const createdElements = [
  ...runtime.matchAll(/document\.createElement\s*\(\s*["']([^"']+)["']/g),
].map((match) => match[1]);
assert.ok(
  createdElements.every((tag) => ["canvas", "a"].includes(tag)),
  `imperative elements must stay within canvas/download browser APIs (found: ${createdElements.join(", ")})`,
);
process.stdout.write(
  `React route and runtime checks passed; ${contract.features.filter((feature) => feature.scope === "react-ui").length} UI capabilities implemented and ${contract.features.filter((feature) => feature.scope === "api-contract").length} API-only contract preserved (${contract.features.length} capabilities).\n`,
);
