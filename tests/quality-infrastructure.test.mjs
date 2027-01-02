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

test("UI changes retain frontend impact classification and formal PR acceptance", () => {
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
    assert.equal(
      plan.frontend,
      true,
      `${path} must retain frontend impact classification`,
    );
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
  const needs = Object.fromEntries(
    ["scope", "l0", "l1-frontend"].map((name) => [name, { result: "success" }]),
  );
  const context = { eventName: "pull_request", draft: false };
  assert.equal(evaluateAcceptance(plan, needs, context).passed, true);
  for (const result of ["skipped", "cancelled", "failure", "missing"]) {
    if (result === "missing") delete needs.l0;
    else needs.l0 = { result };
    const outcome = evaluateAcceptance(plan, needs, context);
    assert.equal(outcome.passed, false);
    assert.equal(
      outcome.checks.find((check) => check.name === "l0").result,
      result,
    );
  }
});

test("documentation-only acceptance records code suites as not applicable", () => {
  const plan = analyzePaths(["docs/project-knowledge/index.md"]);
  const result = evaluateAcceptance(
    plan,
    {
      scope: { result: "success" },
      l0: { result: "skipped" },
      "l1-frontend": { result: "skipped" },
    },
    {},
  );
  assert.equal(result.passed, true);
  assert.equal(
    result.checks.find((check) => check.name === "scope").state,
    "passed",
  );
  assert.ok(
    result.checks
      .filter((check) => check.name !== "scope")
      .every((check) => check.state === "not-applicable"),
  );
});

test("draft PRs retain required consolidated core and strict artifact checks", () => {
  const plan = analyzePaths(["worker/src/routes/records.js"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "l1-frontend": { result: "success" },
  };
  assert.equal(
    evaluateAcceptance(plan, needs, { eventName: "pull_request", draft: true })
      .passed,
    true,
  );
  delete needs.l0;
  assert.equal(
    evaluateAcceptance(plan, needs, { eventName: "pull_request", draft: true })
      .passed,
    false,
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

test("frontend consolidated results cannot be missing, failed, cancelled or skipped", () => {
  const plan = analyzePaths(["frontend/tests/admin-usability.spec.ts"]);
  const needs = { scope: { result: "success" }, l0: { result: "success" } };
  for (const result of ["missing", "failure", "cancelled", "skipped"]) {
    if (result === "missing") delete needs["l1-frontend"];
    else needs["l1-frontend"] = { result };
    const outcome = evaluateAcceptance(plan, needs, {});
    assert.equal(outcome.passed, false);
    assert.equal(
      outcome.checks.find((check) => check.name === "l1-frontend").result,
      result,
    );
  }
  needs["l1-frontend"] = { result: "success" };
  assert.equal(evaluateAcceptance(plan, needs, {}).passed, true);
});

test("PR acceptance requires all three actual jobs and PR CI has four jobs", () => {
  const source = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const jobs = [
    ...source.split("jobs:\n")[1].matchAll(/^  ([a-z][a-z0-9-]+):$/gm),
  ].map((match) => match[1]);
  assert.deepEqual(jobs, ["scope", "l0", "l1-frontend", "pr-acceptance"]);
  assert.match(
    source.split("\n  pr-acceptance:\n")[1],
    /needs: \[scope, l0, l1-frontend\]/,
  );
});

test("missing or internally inconsistent scope plans cannot waive a quality check", () => {
  const plan = analyzePaths(["frontend/tests/admin-usability.spec.ts"]);
  const needs = {
    scope: { result: "success" },
    l0: { result: "success" },
    "l1-frontend": { result: "success" },
  };
  const context = { eventName: "pull_request", draft: false };
  const partial = { ...plan };
  delete partial.frontend;
  const badPlans = [
    { docsOnly: true },
    partial,
    { ...plan, l1Frontend: false },
    { ...plan, l2Required: false },
    { ...plan, risk: "low" },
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

test("strict artifact result is mandatory even for backend-only changes", () => {
  const plan = analyzePaths(["worker/src/routes/records.js"]);
  const needs = { scope: { result: "success" }, l0: { result: "success" } };
  for (const result of ["failure", "cancelled", "skipped", "missing"]) {
    if (result === "missing") delete needs["l1-frontend"];
    else needs["l1-frontend"] = { result };
    assert.equal(evaluateAcceptance(plan, needs, {}).passed, false);
  }
  needs["l1-frontend"] = { result: "success" };
  assert.equal(evaluateAcceptance(plan, needs, {}).passed, true);
});

test("scheduled data audit and release migration preflight install the locked Worker dependencies", () => {
  const scheduled = readFileSync(
    new URL("../.github/workflows/quality-inspection.yml", import.meta.url),
    "utf8",
  );
  const release = readFileSync(
    new URL(
      "../.github/workflows/quality-release-validation.yml",
      import.meta.url,
    ),
    "utf8",
  );
  for (const job of [
    scheduled
      .split("  recurring-data-integrity:")[1]
      .split("  recurring-broken-links:")[0],
    release
      .split("  local-release-preflight:")[1]
      .split("  read-only-deployment-smoke:")[0],
  ]) {
    const install = job.indexOf("npm ci --prefix worker --ignore-scripts");
    const tests = job.indexOf(
      "npm run test:integration && node --test tests/backup-recovery.test.mjs",
    );
    assert.ok(install >= 0 && install < tests);
  }
});

test("weekly link scan pins a supported lychee and preserves a scan report", () => {
  const source = readFileSync(
    new URL("../.github/workflows/quality-inspection.yml", import.meta.url),
    "utf8",
  );
  const job = source
    .split("  recurring-broken-links:")[1]
    .split("  recurring-full-browser:")[0];
  assert.match(job, /lycheeVersion: v0\.24\.2/);
  assert.doesNotMatch(job, /--exclude-mail/);
  assert.match(job, /fail: true/);
  assert.match(job, /uses: actions\/upload-artifact@v4/);
});

test("Lighthouse uses a packaged sandboxed browser and fails if reports are absent", () => {
  const source = readFileSync(
    new URL("../.github/workflows/quality-inspection.yml", import.meta.url),
    "utf8",
  );
  const job = source
    .split("  recurring-lighthouse:")[1]
    .split("  recurring-maintenance:")[0];
  assert.match(job, /command -v google-chrome-stable/);
  assert.match(job, /--headless --dump-dom about:blank/);
  assert.doesNotMatch(job, /--no-sandbox|disable-setuid-sandbox/);
  assert.match(job, /if-no-files-found: error/);
});
