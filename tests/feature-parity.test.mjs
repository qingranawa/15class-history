import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("the feature parity inventory points to current legacy behavior evidence", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/ci/feature-parity-check.mjs"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /9 capabilities/);
});
