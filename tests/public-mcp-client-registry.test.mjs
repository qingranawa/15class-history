import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const script = new URL(
  "../scripts/tools/public-mcp-client-registry.mjs",
  import.meta.url,
);
const run = (...args) =>
  spawnSync(process.execPath, [fileURLToPath(script), ...args], {
    encoding: "utf8",
  });

test("operator registry generates unique IDs, validates exact callbacks and emits a safe config", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-mcp-registry-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = run(
    "register",
    "--name",
    "Synthetic Agent",
    "--callback",
    "https://agent.invalid/cb",
  );
  assert.equal(first.status, 0, first.stderr);
  const one = JSON.parse(first.stdout);
  assert.match(one[0].id, /^agent_[0-9a-f]{36}$/);
  assert.equal(one[0].redirect_uri, "https://agent.invalid/cb");
  const file = path.join(dir, "registered.json");
  fs.writeFileSync(file, first.stdout);
  for (const bad of [
    "http://agent.invalid/cb",
    "https://agent.invalid/cb?target=bad",
    "https://agent.invalid/cb#bad",
    "https://name:pw@agent.invalid/cb",
  ]) {
    assert.notEqual(
      run("register", "--registry", file, "--name", "bad", "--callback", bad)
        .status,
      0,
    );
  }
  assert.notEqual(
    run(
      "register",
      "--registry",
      file,
      "--name",
      "Duplicate",
      "--callback",
      "https://other.invalid/cb",
      "--client-id",
      one[0].id,
    ).status,
    0,
  );
  const second = run(
    "register",
    "--registry",
    file,
    "--name",
    "Agent two",
    "--callback",
    "https://other.invalid/cb",
    "--client-id",
    "fixed-example",
  );
  assert.equal(second.status, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).length, 2);
  fs.writeFileSync(file, second.stdout);
  const validated = run("validate", "--registry", file);
  assert.equal(validated.status, 0);
  assert.deepEqual(JSON.parse(validated.stdout), JSON.parse(second.stdout));
  const removed = run(
    "remove",
    "--registry",
    file,
    "--client-id",
    "fixed-example",
  );
  assert.equal(removed.status, 0);
  assert.deepEqual(JSON.parse(removed.stdout), one);
});
