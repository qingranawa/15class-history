#!/usr/bin/env node
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const contract = JSON.parse(
  readFileSync("docs/qa/feature-parity-contract.json", "utf8"),
);
assert.equal(contract.version, 1);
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
  if (feature.reactStatus === "implemented") {
    assert.ok(
      feature.reactEvidence && existsSync(feature.reactEvidence),
      `${feature.id} must add React behavior evidence before claiming parity`,
    );
  } else {
    assert.equal(
      feature.reactStatus,
      "not-migrated",
      `${feature.id} has an unsupported migration state`,
    );
    assert.equal(
      feature.reactEvidence,
      null,
      `${feature.id} cannot claim React evidence before implementation`,
    );
  }
}

function hasReactBusinessRoutes(directory) {
  if (!existsSync(directory)) return false;
  return readdirSync(directory, { withFileTypes: true }).some((entry) => {
    const child = path.join(directory, entry.name);
    return entry.isDirectory()
      ? hasReactBusinessRoutes(child)
      : /\.(?:tsx|jsx)$/.test(entry.name) &&
          !/^(?:__root|index)\./.test(entry.name);
  });
}
if (
  hasReactBusinessRoutes("frontend/src/routes") ||
  hasReactBusinessRoutes("frontend/src/features")
) {
  assert.ok(
    contract.features.every(
      (feature) =>
        feature.reactStatus === "implemented" ||
        feature.reactStatus === "not-migrated",
    ),
    "each React area must remain explicitly tracked while migration is underway",
  );
  process.stdout.write(
    "React routes detected; parity inventory remains explicit per feature.\n",
  );
} else {
  process.stdout.write(
    "React foundation has no business routes; every product feature remains explicitly not migrated.\n",
  );
}
process.stdout.write(
  `Feature parity contract passed (${contract.features.length} capabilities).\n`,
);
