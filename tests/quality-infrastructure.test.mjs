import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
    "react-build": { result: "success" },
    "secret-scan": { result: "success" },
    "l1-frontend": { result: "skipped" },
    "l1-backend": { result: "success" },
    "dependency-review": { result: "skipped" },
    "l2-frontend": { result: "skipped" },
    "l2-cross-browser": { result: "success" },
  };
  const passed = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: false,
  });
  assert.equal(passed.passed, true);
  assert.equal(
    passed.checks.find((check) => check.name === "l2-backend").reusedFrom,
    "l1-backend",
  );
  assert.equal(
    passed.checks.find((check) => check.name === "l1-frontend").state,
    "not-applicable",
  );
  needs["l1-backend"].result = "skipped";
  const skippedRequired = evaluateAcceptance(plan, needs, {
    eventName: "pull_request",
    draft: false,
  });
  assert.equal(skippedRequired.passed, false);
  assert.equal(
    skippedRequired.checks.find((check) => check.name === "l2-backend").state,
    "skipped",
  );
  needs["l1-backend"].result = "cancelled";
  assert.equal(
    evaluateAcceptance(plan, needs, { eventName: "pull_request", draft: false })
      .passed,
    false,
  );
  needs["l1-backend"].result = "failure";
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
      "react-build": { result: "skipped" },
      "secret-scan": { result: "success" },
      "l1-frontend": { result: "skipped" },
      "l1-backend": { result: "skipped" },
      "dependency-review": { result: "skipped" },
      "l2-frontend": { result: "skipped" },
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
    "react-build": { result: "success" },
    "secret-scan": { result: "success" },
    "l1-frontend": { result: "skipped" },
    "l1-backend": { result: "success" },
    "dependency-review": { result: "skipped" },
    "l2-frontend": { result: "skipped" },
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

test("admin UI quality evidence cannot be classified as ordinary documentation", () => {
  const plan = analyzePaths(["docs/qa/admin-usability-2026-12-27.md"]);
  assert.equal(plan.docsOnly, false);
  assert.equal(plan.infrastructure, true);
  assert.equal(plan.l1Frontend, true);
  assert.equal(plan.l2Required, true);
  assert.equal(
    analyzePaths(["docs/project-knowledge/index.md"]).docsOnly,
    true,
  );
});

test("component state and stress results are directly required on frontend acceptance", () => {
  const plan = analyzePaths(["frontend/tests/admin-usability.spec.ts"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "react-build": { result: "success" },
    "secret-scan": { result: "success" },
    "l1-frontend": { result: "success" },
    "l1-backend": { result: "skipped" },
    "dependency-review": { result: "skipped" },
    "l2-frontend": { result: "success" },
    "l2-cross-browser": { result: "success" },
  };
  const context = { eventName: "pull_request", draft: false };
  for (const result of ["missing", "failure", "cancelled", "skipped"]) {
    if (result === "missing") delete needs["l1-component-states"];
    else needs["l1-component-states"] = { result };
    const outcome = evaluateAcceptance(plan, needs, context);
    assert.equal(outcome.passed, false, result);
    assert.equal(
      outcome.checks.find((check) => check.name === "l1-component-states")
        .result,
      result,
    );
  }
  needs["l1-component-states"] = { result: "success" };
  assert.equal(evaluateAcceptance(plan, needs, context).passed, true);
});

test("PR acceptance reads the existing component state job directly without adding a job", () => {
  const source = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const acceptance = source.split("\n  pr-acceptance:\n")[1];
  assert.ok(acceptance);
  const needs = acceptance.split("\n    runs-on:")[0];
  assert.match(needs, /(?:^|\n)\s*l1-component-states,\s*(?:\n|$)/);
  assert.equal((source.match(/^  l1-component-states:$/gm) || []).length, 1);
});

test("missing or internally inconsistent scope plans cannot waive a quality check", () => {
  const plan = analyzePaths(["frontend/tests/admin-usability.spec.ts"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "react-build": { result: "success" },
    "secret-scan": { result: "success" },
    "l1-component-states": { result: "success" },
    "l1-frontend": { result: "success" },
    "l2-frontend": { result: "success" },
    "l2-cross-browser": { result: "success" },
  };
  const context = { eventName: "pull_request", draft: false };
  const partial = { ...plan };
  delete partial.frontend;
  const badPlans = [
    { docsOnly: true },
    partial,
    { ...plan, l1Frontend: false },
    { ...plan, l2Required: false },
    { ...plan, docsOnly: true },
    { ...plan, frontend: "true" },
  ];
  for (const candidate of badPlans) {
    const result = evaluateAcceptance(candidate, needs, context);
    assert.equal(result.passed, false, JSON.stringify(candidate));
    assert.ok(result.planErrors.length, JSON.stringify(candidate));
  }
});

test("failure screenshots use the managed fixture preview, never an external base URL", () => {
  const config = new URL("../frontend/playwright.config.ts", import.meta.url)
    .href;
  const readPolicy = (external) => {
    const env = { ...process.env };
    delete env.REACT_TEST_BASE_URL;
    if (external) env.REACT_TEST_BASE_URL = external;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        "const {default: config} = await import(" +
          JSON.stringify(config) +
          "); console.log(JSON.stringify({screenshot: config.use.screenshot, trace: config.use.trace}));",
      ],
      { env, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(readPolicy(), {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  });
  assert.deepEqual(readPolicy("https://example.invalid"), {
    screenshot: "off",
    trace: "retain-on-failure",
  });
  assert.deepEqual(readPolicy("http://127.0.0.1:19001"), {
    screenshot: "off",
    trace: "retain-on-failure",
  });
});

test("the single strict artifact result is mandatory wherever the original L0 build was required", () => {
  const plan = analyzePaths(["worker/src/routes/records.js"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "secret-scan": { result: "success" },
    "l1-backend": { result: "success" },
  };
  const context = { eventName: "pull_request", draft: false };
  for (const result of ["failure", "cancelled", "skipped", "missing"]) {
    if (result === "missing") delete needs["react-build"];
    else needs["react-build"] = { result };
    const outcome = evaluateAcceptance(plan, needs, context);
    assert.equal(outcome.passed, false, result);
    assert.equal(
      outcome.checks.find((check) => check.name === "react-build").result,
      result,
    );
  }
  needs["react-build"] = { result: "success" };
  assert.equal(evaluateAcceptance(plan, needs, context).passed, true);
});
