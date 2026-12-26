import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) =>
  readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("the existing CI statuses route frontend work to the React gates", () => {
  const ci = read(".github/workflows/ci.yml");
  const circle = read(".circleci/config.yml");
  for (const name of [
    "L0 core quality",
    "L1 component states and content stress",
    "L1 frontend regression",
    "L2 full frontend acceptance",
    "PR Acceptance",
  ]) {
    assert.ok(ci.includes("name: " + name), name);
  }
  for (const name of [
    "history-ci",
    "legacy-components",
    "legacy-frontend",
    "react_budget",
    "editorial-chromium",
    "editorial-firefox",
    "editorial-webkit",
  ]) {
    assert.ok(circle.includes(name), name);
  }
  for (const command of [
    "test:components",
    "test:layout",
    "test:browser",
    "test:visual",
    "check:public-artifact",
    "check:react-bundle-budget",
  ]) {
    assert.ok(ci.includes("npm run " + command), command);
  }
  assert.doesNotMatch(circle, /cd frontend\s+npm exec --prefix frontend/);
  assert.match(ci, /include-hidden-files: true/);
  assert.match(ci, /REACT_TEST_ENGINES: chromium,firefox,webkit/);
  assert.match(ci, /LAYOUT_PROBE_TEST: "1"/);
  assert.match(ci, /VISUAL_INJECT_DEFECT: "1"/);
  assert.match(ci, /Visual regression budget exceeded/);
});

test("frontend CI never serves the old tree or issues a production deploy", () => {
  for (const path of [
    ".circleci/config.yml",
    ".github/workflows/ci.yml",
    ".github/workflows/editorial-cross-engine.yml",
    ".github/workflows/quality-inspection.yml",
    ".github/workflows/quality-manual.yml",
    ".github/workflows/quality-release-validation.yml",
  ]) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /(?:--directory|staticDistDir:)\s+history(?:[/\s]|$)/,
      path,
    );
    assert.doesNotMatch(
      source,
      /python3?\s+-m\s+http\.server|cdn\.jsdelivr\.net\/npm/,
      path,
    );
    assert.doesNotMatch(source, /\bwrangler\s+(?:pages\s+)?deploy\b/, path);
  }
  assert.match(
    read(".github/workflows/quality-release-validation.yml"),
    /read-only-deployment-smoke/,
  );
  assert.match(
    read(".github/workflows/editorial-cross-engine.yml"),
    /"chromium","firefox","webkit"/,
  );
  assert.match(
    read(".github/workflows/editorial-cross-engine.yml"),
    /npm run test:editorial-cross-engine/,
  );
});

test("the Lighthouse baseline thresholds remain unchanged while testing React", () => {
  const { ci } = JSON.parse(read(".lighthouserc.json"));
  assert.match(
    ci.collect.startServerCommand,
    /npm --prefix frontend run preview -- --mode visual/,
  );
  assert.deepEqual(ci.collect.url, [
    "http://127.0.0.1:4173/",
    "http://127.0.0.1:4173/guide",
  ]);
  assert.deepEqual(ci.assert.assertions, {
    "categories:performance": ["error", { minScore: 0.6 }],
    "categories:accessibility": ["error", { minScore: 0.8 }],
    "categories:best-practices": ["error", { minScore: 0.8 }],
    "categories:seo": ["error", { minScore: 0.8 }],
  });
});

const allEditorialViewports =
  "320x900,375x900,390x900,430x900,768x900,1440x900";

function editorialCommand(engine, width, theme) {
  const source = read(".github/workflows/editorial-cross-engine.yml");
  const step = source
    .split(
      "- name: Run selected editorial workflows and responsive matrix\n",
    )[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.ok(step.includes("PLAYWRIGHT_BROWSER: ${{ matrix.browser }}"));
  assert.ok(step.includes("HISTORY_SCREENSHOT_DIR: ui-matrix-artifacts"));
  assert.match(source, /^\s+ui-matrix-artifacts\/\s*$/m);
  const script = step.split("        run: |\n")[1];
  assert.ok(script);
  return spawnSync(
    "bash",
    [
      "-eu",
      "-c",
      "npm() { printf '%s\\n' \"$2|$PLAYWRIGHT_BROWSER|$LAYOUT_VIEWPORTS|$LAYOUT_SCHEMES\"; }\n" +
        script.replace(/^ {10}/gm, ""),
    ],
    {
      env: {
        PATH: process.env.PATH,
        PLAYWRIGHT_BROWSER: engine,
        REQUESTED_LAYOUT_WIDTH: width,
        REQUESTED_LAYOUT_THEME: theme,
      },
      encoding: "utf8",
    },
  );
}

test("editorial layout runs the selected engine, viewport and theme", () => {
  for (const [engine, width, theme, matrix] of [
    ["firefox", "375", "dark", "375x900|dark"],
    ["webkit", "all", "all", allEditorialViewports + "|light,dark"],
    ["chromium", "430", "light", "430x900|light"],
  ]) {
    const result = editorialCommand(engine, width, theme);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      "test:editorial-cross-engine|" +
        engine +
        "|" +
        matrix +
        "\n" +
        "test:layout|" +
        engine +
        "|" +
        matrix +
        "\n",
    );
  }
});

test("invalid editorial dimensions and themes stop before executing tests", () => {
  for (const [width, theme] of [
    ["0", "all"],
    ["3001", "light"],
    ["375; exit 0", "dark"],
    ["375", "high-contrast"],
  ]) {
    const result = editorialCommand("webkit", width, theme);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Unsupported layout (width|theme)/);
  }
});

test("CircleCI keeps the full editorial layout matrix and uploads its evidence", () => {
  const source = read(".circleci/config.yml");
  const job = source
    .split("\n  editorial:\n")[1]
    ?.split("\n  release_checks:")[0];
  assert.ok(job);
  assert.match(job, /PLAYWRIGHT_BROWSER: << parameters.browser >>/);
  assert.ok(job.includes('LAYOUT_VIEWPORTS: "' + allEditorialViewports + '"'));
  assert.match(job, /LAYOUT_SCHEMES: "light,dark"/);
  assert.match(
    job,
    /HISTORY_SCREENSHOT_DIR: \/tmp\/history-editorial-artifacts/,
  );
  assert.match(job, /path: \/tmp\/history-editorial-artifacts/);
  assert.match(job, /path: frontend\/test-results/);
});

test("container jobs persist checkout trust in the run-step HOME", () => {
  const locations = [
    [".github/workflows/quality-manual.yml", "manual-validation"],
    [".github/workflows/ci.yml", "l1-frontend"],
    [".github/workflows/ci.yml", "l2-frontend"],
    [".github/workflows/quality-inspection.yml", "recurring-visual-regression"],
  ];
  for (const [file, job] of locations) {
    const source = read(file)
      .split(`  ${job}:\n`)[1]
      .split(/^  [a-z][a-z0-9-]+:\s*$/m)[0];
    assert.ok(source.includes("container:"), job);
    const checkout = source.indexOf("uses: actions/checkout@v4");
    const trust = source.indexOf(
      'git config --global --add safe.directory "$GITHUB_WORKSPACE"',
    );
    const gitProbe = source.indexOf("git ls-files -z > /dev/null");
    const node = source.indexOf("uses: actions/setup-node@v4");
    assert.ok(
      checkout >= 0 && checkout < trust && trust < gitProbe && gitProbe < node,
      job,
    );
    assert.doesNotMatch(source, /safe\.directory[^\n]*\*/, job);
  }
});

test("Lighthouse stops when the browser executable cannot be resolved", () => {
  const step = read(".github/workflows/quality-inspection.yml")
    .split(
      "- name: Run Lighthouse on the synthetic production React preview",
    )[1]
    .split("- name: Preserve Lighthouse reports")[0]
    .split("run: |")[1];
  const run = (functions) =>
    spawnSync("bash", ["-e", "-c", functions + "\n" + step], {
      encoding: "utf8",
    });
  const failed = run("node() { return 17; }; npm() { echo unexpected; }");
  assert.equal(failed.status, 17);
  assert.equal(failed.stdout, "");
  const passed = run(
    'node() { echo /synthetic/chromium; }; npm() { test "$CHROME_PATH" = /synthetic/chromium; }',
  );
  assert.equal(passed.status, 0);
});
