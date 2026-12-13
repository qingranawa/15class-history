#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";

const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
assert.match(
  workflow,
  /^  pull_request:/m,
  "the primary PR workflow must run without a path filter",
);
assert.doesNotMatch(
  workflow,
  /^  (?:pull_request|push):[\s\S]*?^    paths:/m,
  "required PR status must not be hidden by workflow path filters",
);
assert.match(
  workflow,
  /cancel-in-progress:\s*true/,
  "superseded PR runs must be cancelled",
);
assert.match(
  workflow,
  /pr-acceptance\.mjs/,
  "all applicable suites must flow through PR Acceptance",
);
assert.match(
  workflow,
  /contents:\s*read/,
  "CI must use least-privilege repository permissions",
);
for (const file of readdirSync(".github/workflows").filter(
  (name) => name.endsWith(".yml") || name.endsWith(".yaml"),
)) {
  const contents = readFileSync(`.github/workflows/${file}`, "utf8");
  assert.doesNotMatch(
    contents,
    /(?:wrangler\s+(?:deploy|d1\s+execute)|cloudflare\/pages-action|pages deploy)/i,
    `${file} must not deploy or execute a remote D1 migration`,
  );
}
assert.ok(
  packageJson.scripts?.["format:check"],
  "the repository must expose a format check",
);
assert.ok(
  packageJson.scripts?.["test:unit"],
  "the repository must expose core unit tests",
);
assert.ok(
  existsSync("scripts/ci/quality-scope.mjs"),
  "change scope classifier must be present",
);
assert.ok(
  existsSync("scripts/ci/pr-acceptance.mjs"),
  "acceptance aggregator must be present",
);
process.stdout.write("Architecture check passed.\n");
