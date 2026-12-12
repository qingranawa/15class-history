#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const budget = JSON.parse(
  fs.readFileSync("docs/qa/ci-budgets.json", "utf8"),
).pagesRelease;
const root = path.resolve("dist/release");
assert.ok(
  fs.existsSync(root),
  "release build must exist before bundle budget evaluation",
);
const assets = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (budget.extensions.includes(path.extname(entry.name).toLowerCase()))
      assets.push({ file, bytes: fs.statSync(file).size });
  }
}
walk(root);
const total = assets.reduce((sum, asset) => sum + asset.bytes, 0);
const largeScripts = assets.filter(
  (asset) =>
    path.extname(asset.file).toLowerCase() === ".js" &&
    asset.bytes > budget.maxSingleScriptBytes,
);
assert.ok(
  total <= budget.maxTotalBytes,
  `release assets total ${total} bytes exceeds ${budget.maxTotalBytes}`,
);
assert.deepEqual(
  largeScripts,
  [],
  `script size exceeds ${budget.maxSingleScriptBytes} bytes`,
);
process.stdout.write(
  `Pages release budget passed: ${total} / ${budget.maxTotalBytes} bytes across ${assets.length} assets.\n`,
);
