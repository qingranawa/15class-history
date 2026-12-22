#!/usr/bin/env node
import assert from "node:assert/strict";
import path from "node:path";
import { assertSameReactArtifact } from "../../frontend/scripts/check-react-only-artifact.mjs";
import { checkReactBundleBudget } from "./react-bundle-budget.mjs";

// The legacy entry's size thresholds applied only to its old static artifact.
// Keep the existing CI command, but gate the only published runtime using
// the unchanged, reviewed React performance profile.
const release = path.resolve("dist/release");
assertSameReactArtifact(path.resolve("frontend/dist"), release);
const result = checkReactBundleBudget();
assert.ok(result.applicable, "the React release budget must be applicable");
process.stdout.write(
  `Staged React Pages budget passed: ${result.totalBytes} / ${result.budget.maxTotalBytes} bytes across ${result.assets} assets.\n`,
);
