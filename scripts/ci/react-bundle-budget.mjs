#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkCompleteBusinessBudget } from "../../frontend/scripts/check-complete-business-budget.mjs";

export function checkReactBundleBudget(repositoryRoot = process.cwd()) {
  const frontendRoot = path.resolve(repositoryRoot, "frontend");
  if (!fs.existsSync(path.join(frontendRoot, "package.json")))
    return { applicable: false, reason: "React foundation is not present" };

  const budgetPath = path.join(frontendRoot, "performance-budget.json");
  assert.ok(
    fs.existsSync(budgetPath),
    "frontend/performance-budget.json is required when the React foundation is present",
  );
  const budget = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  const artifactDirectory = budget.artifactDirectory || "dist";
  assert.ok(
    typeof artifactDirectory === "string" && artifactDirectory.length > 0,
    "artifactDirectory must be a non-empty relative path",
  );
  const artifactRoot = path.resolve(frontendRoot, artifactDirectory);
  assert.ok(
    artifactRoot.startsWith(`${frontendRoot}${path.sep}`),
    "artifactDirectory must stay inside frontend/",
  );
  assert.equal(
    path.relative(frontendRoot, artifactRoot),
    "dist",
    "React CI artifact contract currently requires frontend/dist",
  );
  const artifactBudget = budget.artifact || {};
  const singleAssetCandidates = [
    artifactBudget.initialHtmlRawBytes,
    artifactBudget.initialJavaScriptRawBytes,
    artifactBudget.initialCssRawBytes,
    artifactBudget.initialOtherAssetsRawBytes,
    artifactBudget.largestAsyncChunkRawBytes,
    artifactBudget.largestDynamicRouteRawBytes,
  ].filter((bytes) => Number.isSafeInteger(bytes) && bytes > 0);
  // The full-tree limit only applies after the complete profile, exact source,
  // graph and unchanged frozen inputs have independently passed.
  const { performanceProfile } = JSON.parse(
    fs.readFileSync(path.join(frontendRoot, "package.json"), "utf8"),
  );
  const completeBudget =
    performanceProfile === undefined
      ? null
      : checkCompleteBusinessBudget(frontendRoot);
  const maxTotalBytes =
    performanceProfile === undefined
      ? (budget.maxTotalBytes ?? artifactBudget.totalOutputBytes)
      : completeBudget.maxTotalBytes;
  const maxSingleAssetBytes =
    completeBudget?.maxSingleAssetBytes ??
    budget.maxSingleAssetBytes ??
    Math.max(0, ...singleAssetCandidates);
  assert.ok(
    Number.isSafeInteger(maxTotalBytes) && maxTotalBytes > 0,
    "maxTotalBytes or artifact.totalOutputBytes must be a positive integer",
  );
  assert.ok(
    Number.isSafeInteger(maxSingleAssetBytes) && maxSingleAssetBytes > 0,
    "maxSingleAssetBytes or a positive artifact raw-byte metric is required",
  );
  const extensions = budget.extensions || [".css", ".html", ".js"];
  assert.ok(
    Array.isArray(extensions) &&
      extensions.length > 0 &&
      extensions.every((extension) => /^\.[a-z0-9]+$/i.test(extension)),
    "extensions must contain file extensions such as .js and .css",
  );
  assert.ok(
    fs.existsSync(artifactRoot) &&
      fs.lstatSync(artifactRoot).isDirectory() &&
      !fs.lstatSync(artifactRoot).isSymbolicLink(),
    `React build artifact directory is missing: ${path.relative(repositoryRoot, artifactRoot)}`,
  );

  const assets = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.ok(
        !entry.isSymbolicLink(),
        `symlink not allowed in build: ${file}`,
      );
      if (entry.isDirectory()) walk(file);
      else if (
        entry.isFile() &&
        extensions.includes(path.extname(entry.name).toLowerCase())
      ) {
        assets.push({ file, bytes: fs.statSync(file).size });
      }
    }
  }
  walk(artifactRoot);
  assert.ok(assets.length, "React build contains no budgeted assets");
  const totalBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  const byFile = new Map();
  if (completeBudget) {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(artifactRoot, ".vite/manifest.json"), "utf8"),
    );
    for (const [key, limit] of Object.entries(
      completeBudget.singleAssetLimits,
    )) {
      if (manifest[key])
        byFile.set(path.resolve(artifactRoot, manifest[key].file), limit);
    }
  }
  const oversizedAssets = assets.filter(
    (asset) => asset.bytes > (byFile.get(asset.file) ?? maxSingleAssetBytes),
  );
  assert.ok(
    totalBytes <= maxTotalBytes,
    `React assets total ${totalBytes} bytes exceeds ${maxTotalBytes}`,
  );
  assert.deepEqual(
    oversizedAssets,
    [],
    `React asset exceeds ${maxSingleAssetBytes} bytes`,
  );
  return {
    applicable: true,
    assets: assets.length,
    totalBytes,
    budget: { ...budget, maxTotalBytes, maxSingleAssetBytes },
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const result = checkReactBundleBudget();
  process.stdout.write(
    result.applicable
      ? `React bundle budget passed: ${result.totalBytes} / ${result.budget.maxTotalBytes} bytes across ${result.assets} assets.\n`
      : `React bundle budget not applicable: ${result.reason}.\n`,
  );
}
