import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("the feature parity inventory requires React evidence for each UI capability", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/ci/feature-parity-check.mjs"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(
    result.stdout,
    /13 UI capabilities implemented and 1 API-only contract preserved/,
  );
  assert.match(result.stdout, /14 capabilities/);
});
