#!/usr/bin/env node
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const contract = JSON.parse(
  readFileSync("docs/qa/feature-parity-contract.json", "utf8"),
);
assert.equal(contract.version, 2);
assert.ok(
  Array.isArray(contract.features) && contract.features.length >= 8,
  "the feature inventory must cover the current product surface",
);
const ids = new Set();
for (const feature of contract.features) {
  assert.ok(
    feature.id && !ids.has(feature.id),
    `missing or duplicate feature id: ${feature.id}`,
  );
  ids.add(feature.id);
  assert.ok(
    existsSync(feature.legacyEntry),
    `${feature.id} lost its legacy entry ${feature.legacyEntry}`,
  );
  assert.ok(
    feature.legacyEvidence.length,
    `${feature.id} needs legacy behavior evidence`,
  );
  for (const evidence of feature.legacyEvidence)
    assert.ok(
      existsSync(evidence),
      `${feature.id} references missing evidence ${evidence}`,
    );
  if (feature.scope === "react-ui") {
    assert.equal(
      feature.reactStatus,
      "implemented",
      `${feature.id} must be migrated into the React UI`,
    );
    assert.ok(
      Array.isArray(feature.reactEvidence) && feature.reactEvidence.length,
      `${feature.id} needs React behavior evidence`,
    );
    for (const evidence of feature.reactEvidence)
      assert.ok(
        existsSync(evidence),
        `${feature.id} references missing React evidence ${evidence}`,
      );
  } else if (feature.scope === "api-contract") {
    assert.equal(
      feature.reactStatus,
      "preserved-api",
      `${feature.id} must remain explicitly scoped to the existing API`,
    );
    assert.equal(
      feature.reactEvidence,
      null,
      `${feature.id} has no React UI because it is an API contract`,
    );
  } else {
    assert.fail(`${feature.id} has an unsupported scope: ${feature.scope}`);
  }
}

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
