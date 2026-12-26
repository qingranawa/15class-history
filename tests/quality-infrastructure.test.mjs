import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePaths } from "../scripts/ci/quality-scope.mjs";
import { evaluateAcceptance } from "../scripts/ci/pr-acceptance.mjs";
import { isFormatCheckSupported } from "../scripts/ci/format-check-policy.mjs";

test("format check only selects files with a configured Prettier parser", () => {
  assert.equal(isFormatCheckSupported("worker/migration.sql"), false);
  assert.equal(
    isFormatCheckSupported(
      "frontend/src/features/editorial/EditorialEntry.tsx",
    ),
    true,
  );
  assert.equal(isFormatCheckSupported("docs/quality.md"), true);
});

test("typecheck fails when the required React TypeScript project is absent", () => {
  const directory = mkdtempSync(join(tmpdir(), "class-history-typecheck-"));
  try {
    const wrapper = fileURLToPath(
      new URL("../scripts/ci/typecheck.mjs", import.meta.url),
    );
    const run = () =>
      spawnSync(process.execPath, [wrapper], {
        cwd: directory,
        encoding: "utf8",
      });
    const missing = run();
    assert.equal(missing.status, 1);
    assert.match(
      missing.stderr,
      /Required React TypeScript project is missing/,
    );
    mkdirSync(join(directory, "frontend"));
    writeFileSync(join(directory, "frontend", "tsconfig.json"), "{}");
    writeFileSync(join(directory, "frontend", "package.json"), "{}");
    const noScript = run();
    assert.equal(noScript.status, 1);
    assert.match(noScript.stderr, /has no typecheck script/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("documentation-only changes skip code suites", () => {
  const plan = analyzePaths([
    "docs/project-knowledge/ci-cd-quality-assurance.md",
    "README.md",
  ]);
  assert.equal(plan.docsOnly, true);
  assert.equal(plan.l1Frontend, false);
  assert.equal(plan.l1Backend, false);
  assert.equal(plan.l2Required, false);
});

test("UI changes schedule front-end suites and formal PR acceptance", () => {
  const plan = analyzePaths(["frontend/src/styles/controls.css"]);
  assert.equal(plan.frontend, true);
  assert.equal(plan.backend, false);
  assert.equal(plan.l1Frontend, true);
  assert.equal(plan.l2Required, true);
  assert.deepEqual(plan.frontendPages, [
    "account",
    "admin",
    "contribute",
    "editorial",
    "guide",
    "home",
    "joinus",
    "login",
    "principle",
    "submit",
  ]);
});

test("page, workflow, and quality-data changes include indirect test consumers", () => {
  assert.deepEqual(analyzePaths(["history/login.html"]).frontendPages, [
    "login",
  ]);
  for (const path of [
    ".github/workflows/ci.yml",
    "docs/qa/ci-budgets.json",
    "scripts/ci/quality-scope.mjs",
  ]) {
    const plan = analyzePaths([path]);
    assert.equal(plan.frontend, true, `${path} must schedule frontend suites`);
    assert.equal(plan.backend, true, `${path} must schedule backend suites`);
    assert.equal(plan.infrastructure, true, `${path} must be high scope`);
    assert.equal(plan.frontendPages.length, 10);
    assert.equal(plan.docsOnly, false);
  }
});

test("database, authorization, MCP, and lockfile changes expand impact", () => {
  const plan = analyzePaths([
    "worker/migration-add-material-decision.sql",
    "worker/src/middleware.js",
    "worker/src/routes/plugin-credentials.js",
    "package-lock.json",
  ]);
  assert.equal(plan.database, true);
  assert.equal(plan.authorization, true);
  assert.equal(plan.mcp, true);
  assert.equal(plan.dependencies, true);
  assert.equal(plan.frontend, true);
  assert.equal(plan.backend, true);
  assert.equal(plan.risk, "high");
});

test("unknown paths expand to both application suites", () => {
  const plan = analyzePaths(["new-root-config.toml"]);
  assert.equal(plan.frontend, true);
  assert.equal(plan.backend, true);
  assert.equal(plan.infrastructure, true);
  assert.equal(plan.risk, "high");
});

test("acceptance distinguishes pass, failure, cancellation, skip, and not applicable", () => {
  const plan = analyzePaths(["worker/src/routes/records.js"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "secret-scan": { result: "success" },
    "l1-frontend": { result: "skipped" },
    "l1-backend": { result: "success" },
    "dependency-review": { result: "skipped" },
    "l2-frontend": { result: "skipped" },
    "l2-backend": { result: "success" },
    "l2-cross-browser": { result: "success" },
  };
  const passed = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: false,
  });
  assert.equal(passed.passed, true);
  assert.equal(
    passed.checks.find((check) => check.name === "l1-frontend").state,
    "not-applicable",
  );
  needs["l2-backend"].result = "skipped";
  const skippedRequired = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: false,
  });
  assert.equal(skippedRequired.passed, false);
  assert.equal(
    skippedRequired.checks.find((check) => check.name === "l2-backend").state,
    "skipped",
  );
  needs["l2-backend"].result = "cancelled";
  assert.equal(
    evaluateAcceptance(plan, needs, { eventName: "pull_request", draft: false })
      .passed,
    false,
  );
  needs["l2-backend"].result = "failure";
  assert.equal(
    evaluateAcceptance(plan, needs, { eventName: "pull_request", draft: false })
      .passed,
    false,
  );
});

test("documentation-only acceptance records code suites as not applicable", () => {
  const plan = analyzePaths(["docs/project-knowledge/index.md"]);
  const result = evaluateAcceptance(
    plan,
    {
      scope: { result: "success" },
      l0: { result: "skipped" },
      "secret-scan": { result: "success" },
      "l1-frontend": { result: "skipped" },
      "l1-backend": { result: "skipped" },
      "dependency-review": { result: "skipped" },
      "l2-frontend": { result: "skipped" },
      "l2-backend": { result: "skipped" },
      "l2-cross-browser": { result: "skipped" },
    },
    { eventName: "pull_request", draft: false },
  );
  assert.equal(result.passed, true);
  assert.equal(
    result.checks.find((check) => check.name === "secret-scan").state,
    "passed",
  );
  assert.ok(
    result.checks
      .filter((check) => !["scope", "secret-scan"].includes(check.name))
      .every((check) => check.state === "not-applicable"),
  );
});

test("acceptance rejects missing required states and leaves draft L2 suites not applicable", () => {
  const plan = analyzePaths(["worker/src/routes/records.js"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "secret-scan": { result: "success" },
    "l1-frontend": { result: "skipped" },
    "l1-backend": { result: "success" },
    "dependency-review": { result: "skipped" },
    "l2-frontend": { result: "skipped" },
    "l2-backend": { result: "skipped" },
    "l2-cross-browser": { result: "skipped" },
  };
  const draftResult = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: true,
  });
  assert.equal(draftResult.passed, true);
  assert.equal(
    draftResult.checks.find((check) => check.name === "l2-backend").state,
    "not-applicable",
  );

  delete needs["l1-backend"];
  const missingResult = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: false,
  });
  assert.equal(missingResult.passed, false);
  assert.equal(
    missingResult.checks.find((check) => check.name === "l1-backend").state,
    "missing",
  );
});
