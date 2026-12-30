import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  baselineOrigins,
  historicalBaseline,
  isolatedArchiveNpmEnv,
  reviewedBaselines,
  visualPages,
  verifyBaselineProvenance,
} from "../../scripts/ci/visual-reviewed-baselines.mjs";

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
  assert.match(ci, /REACT_TEST_ENGINES: firefox,webkit/);
  assert.match(ci, /REACT_TEST_ENGINES: chromium/);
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

test("reviewed visual baselines advance only explicitly accepted routes", () => {
  assert.deepEqual(visualPages(), [
    "home",
    "guide",
    "contribute",
    "joinus",
    "login",
    "account",
    "submit",
    "admin",
    "editorial",
    "principle",
  ]);
  assert.deepEqual(visualPages("guide,contribute,guide"), [
    "guide",
    "contribute",
  ]);
  assert.deepEqual(visualPages("disclaimer"), ["principle"]);
  for (const route of visualPages()) {
    if (route === "home") {
      assert.equal(
        reviewedBaselines.home,
        "165319916650b48151e9266d3c42bce931a7590d",
      );
      continue;
    }
    if (route === "login") {
      assert.equal(
        reviewedBaselines.login,
        "2b0934fc253246c49fcd7f8cfce9b345a646f336",
      );
      continue;
    }
    const expected =
      route === "admin"
        ? "87613ad3a3560213bf2ab974abf8c421f254baa6"
        : route === "account"
          ? "e9cc5e60ef061cb935e41eb4975a189d4dfb86f7"
          : route === "joinus"
            ? "e9cc5e60ef061cb935e41eb4975a189d4dfb86f7"
            : route === "submit"
              ? "79e9a62c2c761522ca4a9a3877b4995963a27676"
              : route === "contribute"
                ? "f4df58eaa7f9bef4b29d32650a194d26d7a7639b"
                : route === "guide"
                  ? "f4df58eaa7f9bef4b29d32650a194d26d7a7639b"
                  : route === "principle"
                    ? "f4df58eaa7f9bef4b29d32650a194d26d7a7639b"
                    : historicalBaseline;
    assert.equal(reviewedBaselines[route], expected);
  }
  assert.throws(() => visualPages("all,admin"), /invalid VISUAL_PAGES/);
  const selected = visualPages("guide,admin");
  const guide = reviewedBaselines.guide,
    admin = reviewedBaselines.admin;
  const origins = {
    [guide]: "http://127.0.0.1:4173",
    [admin]: "http://127.0.0.1:4174",
  };
  assert.deepEqual(baselineOrigins(selected, JSON.stringify(origins)), origins);
  for (const invalid of [
    { [guide]: origins[guide] },
    { ...origins, [historicalBaseline]: "http://127.0.0.1:4175" },
    { ...origins, [admin]: "https://example.com" },
    { ...origins, [admin]: "http://127.0.0.1:4174/path" },
    { [guide]: origins[guide], ["0".repeat(40)]: origins[admin] },
  ])
    assert.throws(() => baselineOrigins(selected, JSON.stringify(invalid)));
  const approval =
    "source-commit=" + admin + "\nproduction-approval=not-granted\n";
  verifyBaselineProvenance(approval, admin);
  assert.throws(() => verifyBaselineProvenance(approval, guide));
  assert.throws(() =>
    verifyBaselineProvenance(approval + "source-commit=" + guide, admin),
  );
  assert.throws(() =>
    verifyBaselineProvenance(approval.replace("not-granted", "granted"), admin),
  );
  assert.throws(() => verifyBaselineProvenance(approval, "0".repeat(40)));
  const comparator = read("scripts/ci/compare-react-visual.mjs");
  assert.match(comparator, /const pixelThreshold = 0\.1;/);
  assert.match(comparator, /const maxChangedPercent = 2;/);
  assert.match(
    comparator,
    /assert\.deepEqual\(failures, \[\], "Visual regression budget exceeded"\);/,
  );
});

test("archived installs ignore the parent npm script workspace and prefix", () => {
  const inherited = {
    npm_config_local_prefix: "/candidate",
    npm_config_prefix: "/candidate",
    npm_config_workspace: "frontend",
    NPM_CONFIG_WORKSPACES: "true",
    npm_config_include_workspace_root: "true",
    npm_package_json: "/candidate/package.json",
    INIT_CWD: "/candidate",
    PATH: "/bin",
    npm_config_registry: "https://registry.npmjs.org",
    CI: "true",
  };
  assert.deepEqual(isolatedArchiveNpmEnv(inherited), {
    PATH: inherited.PATH,
    npm_config_registry: inherited.npm_config_registry,
    CI: inherited.CI,
  });
  const runner = read("scripts/ci/run-react-visual-regression.mjs");
  assert.match(
    runner,
    /const archiveEnv = isolatedArchiveNpmEnv\(process.env\)/,
  );
  assert.match(runner, /cwd: baseline,\s*env: archiveEnv/);
  assert.match(
    runner,
    /cwd: baseline,\s*env: \{ \.\.\.archiveEnv, GITHUB_SHA: commit \}/,
  );
});

test("L2 installs, probes and runs every browser under the same HOME", () => {
  const source = read(".github/workflows/ci.yml")
    .split("  l2-frontend:\n")[1]
    .split("\n  l2-")[0];
  assert.ok(source);
  assert.doesNotMatch(source, /^\s*HOME:/m);
  const configure = source.indexOf("Use the browser process owner's home");
  const install = source.indexOf(
    "playwright install --with-deps chromium firefox webkit",
  );
  const probe = source.indexOf("Verify every installed browser launches");
  const full = source.indexOf(
    "Full React E2E in Firefox and WebKit (Chromium verified in L1)",
  );
  const visual = source.indexOf("Run full visual regression comparison");
  assert.ok(
    configure >= 0 &&
      configure < install &&
      install < probe &&
      probe < full &&
      full < visual,
  );
  assert.match(source, /userInfo\(\)\.homedir/);
  assert.match(source, /! -O "\$browser_home"/);
  assert.match(
    source,
    /printf 'HOME=%s\\n' "\$browser_home" >> "\$GITHUB_ENV"/,
  );
  assert.match(
    source,
    /HOME="\$browser_home" git config --global --add safe.directory "\$GITHUB_WORKSPACE"/,
  );
  assert.match(
    source,
    /test -O "\$HOME"\s+npm exec --prefix frontend -- playwright install/,
  );
  assert.match(source, /test -O "\$HOME"\s+node --input-type=module/);
  assert.match(
    source,
    /for \(const \[name, engine\] of Object.entries\(browserEngines\)\)/,
  );
  assert.match(source, /engine.launch\(\{ headless: true \}\)/);
  assert.match(source, /REACT_TEST_ENGINES: firefox,webkit/);
});

test("L2 refuses a missing browser home and persists only an exact trusted workspace", () => {
  const step = read(".github/workflows/ci.yml")
    .split("Use the browser process owner's home for all L2 browser steps")[1]
    .split("- name: Install all three browsers")[0]
    .split("run: |")[1];
  const dir = mkdtempSync(path.join(os.tmpdir(), "l2-browser-home-test-"));
  try {
    const environmentFile = path.join(dir, "env");
    const functions = [
      'node() { printf "%s\\n" "$TEST_HOME"; }',
      'git() { printf "%s|%s\\n" "$HOME" "$*"; }',
    ].join("\n");
    const workspace = "/synthetic/checked-out/workspace";
    const run = (home) =>
      spawnSync("bash", ["-e", "-c", functions + "\n" + step], {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: "/synthetic/runner-home",
          TEST_HOME: home,
          GITHUB_WORKSPACE: workspace,
          GITHUB_ENV: environmentFile,
        },
      });
    const invalid = run(path.join(dir, "missing"));
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /needs an owned home directory/);
    assert.equal(invalid.stdout, "");
    assert.throws(() => readFileSync(environmentFile), /ENOENT/);
    const valid = run(dir);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(readFileSync(environmentFile, "utf8"), "HOME=" + dir + "\n");
    assert.equal(
      valid.stdout,
      dir +
        "|config --global --add safe.directory " +
        workspace +
        "\n" +
        dir +
        "|rev-parse --verify HEAD\n",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("six exact independently approved static references do not relax other visual cases", async () => {
  const {
    approvedSceneReference,
    verifiedApprovedImage,
    approvalSourceIsAncestor,
  } = await import("../../scripts/ci/approved-editorial-visual.mjs");
  const folder = new URL(
    "../fixtures/visual-reviewed/editorial-pr49/",
    import.meta.url,
  );
  const record = JSON.parse(readFileSync(new URL("approval.json", folder)));
  const { default: pixelmatch } = await import("pixelmatch");
  assert.equal(Object.keys(record.scenes).length, 6);
  for (const [key, scene] of Object.entries(record.scenes)) {
    const bytes = readFileSync(new URL(key + "-after.png", folder));
    const verified = verifiedApprovedImage(scene, bytes);
    assert.equal(
      pixelmatch(
        verified.data,
        verified.data,
        null,
        scene.width,
        scene.height,
        { threshold: 0.1 },
      ),
      0,
    );
    const corrupt = Buffer.from(bytes);
    corrupt[corrupt.length - 1] ^= 1;
    assert.throws(
      () => verifiedApprovedImage(scene, corrupt),
      /approved PNG hash mismatch/,
    );
    const changed = Buffer.from(verified.data);
    for (let i = 0; i < changed.length; i += 4) {
      changed[i] = verified.data[i] > 127 ? 0 : 255;
      changed[i + 1] = verified.data[i + 1] > 127 ? 0 : 255;
      changed[i + 2] = verified.data[i + 2] > 127 ? 0 : 255;
    }
    assert.ok(
      (pixelmatch(verified.data, changed, null, scene.width, scene.height, {
        threshold: 0.1,
      }) /
        (scene.width * scene.height)) *
        100 >
        2,
    );
    const args = {
      key,
      width: scene.width,
      height: scene.height,
      theme: scene.theme,
      route: record.route,
      role: record.role,
      engine: record.engine,
      browserVersion: record.browserVersion,
      baselineCommit: record.historicalBaseline,
      before: verified,
      approvedSourceCommits: new Set([record.sourceCommit]),
      context: record.context,
    };
    assert.throws(
      () => approvedSceneReference(args),
      /historical baseline pixel hash mismatch/,
    );
    assert.equal(
      approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
      null,
    );
    assert.equal(
      approvedSceneReference({ ...args, key: "editorial-1440x900-light" }),
      null,
    );
    assert.equal(approvedSceneReference({ ...args, engine: "webkit" }), null);
    for (const context of [
      undefined,
      { ...record.context, profile: "ubuntu-hosted-runner" },
      { ...record.context, configuredContainerImage: "different" },
      { ...record.context, architecture: "arm64" },
      { ...record.context, osRelease: { ID: "ubuntu", VERSION_ID: "26.04" } },
    ])
      assert.equal(approvedSceneReference({ ...args, context }), null);
    assert.equal(
      approvedSceneReference({ ...args, browserVersion: "different" }),
      null,
    );
    assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
    assert.throws(
      () => approvedSceneReference({ ...args, role: "user" }),
      /role mismatch/,
    );
    assert.throws(
      () => approvedSceneReference({ ...args, route: "/" }),
      /route mismatch/,
    );
  }
  assert.equal(
    typeof approvalSourceIsAncestor(new URL("../../", import.meta.url)),
    "boolean",
  );
  const comparator = read("scripts/ci/compare-react-visual.mjs");
  assert.match(comparator, /const pixelThreshold = 0\.1;/);
  assert.match(comparator, /const maxChangedPercent = 2;/);
  assert.match(comparator, /reference\.image\.data/);
  assert.match(comparator, /: historicalChanged/);
  assert.match(comparator, /if \(percent > maxChangedPercent\)/);
});

test("a failed reference integrity assertion preserves actual screenshots and still rejects", async () => {
  const { referenceWithFailureEvidence, renderContext } =
    await import("../../scripts/ci/visual-failure-evidence.mjs");
  const { PNG } = await import("pngjs");
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "visual-reference-failure-"),
  );
  try {
    const before = new PNG({ width: 1, height: 1 });
    const after = new PNG({ width: 1, height: 1 });
    const historicalDiff = new PNG({ width: 1, height: 1 });
    before.data.fill(1);
    after.data.fill(2);
    historicalDiff.data.fill(3);
    const context = await renderContext(
      new URL("../../", import.meta.url),
      "chromium",
      "synthetic-test",
    );
    assert.match(context.sourceCommit, /^[0-9a-f]{40}$/);
    assert.match(context.sourceTree, /^[0-9a-f]{40}$/);
    const key = "editorial-320x900-light";
    const error = new Error("historical baseline pixel hash mismatch");
    const inputs = {
      output: directory,
      key,
      before,
      after,
      historicalDiff,
      context,
    };
    await assert.rejects(
      referenceWithFailureEvidence({
        ...inputs,
        resolveReference() {
          throw error;
        },
      }),
      (actual) => actual === error,
    );
    for (const [suffix, image] of [
      ["before", before],
      ["after", after],
      ["diff", historicalDiff],
    ]) {
      assert.deepEqual(
        PNG.sync.read(
          readFileSync(path.join(directory, key + "-" + suffix + ".png")),
        ).data,
        image.data,
      );
    }
    assert.deepEqual(
      JSON.parse(
        readFileSync(
          path.join(directory, key + "-reference-failure.json"),
          "utf8",
        ),
      ),
      { key, context, error: error.message },
    );
    assert.equal(
      await referenceWithFailureEvidence({
        ...inputs,
        resolveReference() {
          return null;
        },
      }),
      null,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reviewed source must be a strict ancestor with the recorded tree", async () => {
  const { approvalSourceIsAncestor } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const dir = mkdtempSync(path.join(os.tmpdir(), "visual-source-ancestry-"));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git("init", "-q");
    git("config", "user.name", "Synthetic CI");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "commit.gpgsign", "false");
    git("commit", "--allow-empty", "-qm", "source");
    const sourceCommit = git("rev-parse", "HEAD");
    const sourceTree = git("rev-parse", "HEAD^{tree}");
    const source = { sourceCommit, sourceTree };
    assert.equal(approvalSourceIsAncestor(dir, source), false);
    git("commit", "--allow-empty", "-qm", "descendant");
    assert.equal(approvalSourceIsAncestor(dir, source), true);
    assert.throws(
      () =>
        approvalSourceIsAncestor(dir, {
          ...source,
          sourceTree: "0".repeat(40),
        }),
      /approved source tree changed/,
    );
    assert.equal(
      approvalSourceIsAncestor(dir, {
        ...source,
        sourceCommit: "0".repeat(40),
      }),
      false,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pinned render profiles are applied to layout as well as visual comparison", () => {
  for (const [file, job] of [
    [".github/workflows/ci.yml", "l1-frontend"],
    [".github/workflows/ci.yml", "l2-frontend"],
    [".github/workflows/quality-manual.yml", "manual-validation"],
    [".github/workflows/quality-inspection.yml", "recurring-visual-regression"],
  ]) {
    const body = read(file)
      .split("  " + job + ":\n")[1]
      .split(/^  [a-z][a-z0-9-]+:\s*$/m)[0];
    assert.match(
      body,
      /\n    env:\n      VISUAL_RENDER_PROFILE: pinned-node-trixie-container\n      VISUAL_CONTAINER_IMAGE: node:24\.15\.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7\n/,
    );
    assert.match(
      body,
      /container:\n      image: node:24\.15\.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7/,
    );
  }
  assert.match(
    read(".github/workflows/editorial-cross-engine.yml"),
    /VISUAL_RENDER_PROFILE: ubuntu-hosted-runner/,
  );
});

test("extended reviewed scenes retain exact image and environment identity", async () => {
  const { approvedSceneReference, validateApproval, verifiedApprovedImage } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { default: pixelmatch } = await import("pixelmatch");
  for (const [group, count] of [
    ["editorial-pr49-full", 6],
    ["editorial-pr49-firefox", 10],
    ["editorial-pr49-webkit", 10],
    ["editorial-pr49-matrix", 4],
    ["editorial-pr49-matrix-diagnostic", 6],
    ["editorial-pr66-chromium-dark-desktop", 1],
    ["editorial-e9-chromium-light-desktop", 1],
  ]) {
    const folder = new URL(
      "../fixtures/visual-reviewed/" + group + "/",
      import.meta.url,
    );
    const record = JSON.parse(readFileSync(new URL("approval.json", folder)));
    validateApproval(record);
    assert.equal(Object.keys(record.scenes).length, count);
    assert.throws(() => validateApproval({ ...record, sourceCommit: "HEAD" }));
    assert.throws(() =>
      validateApproval({ ...record, officialArtifactDigest: "wrong" }),
    );
    for (const [key, scene] of Object.entries(record.scenes)) {
      const actual = verifiedApprovedImage(
        scene,
        readFileSync(new URL(key + "-after.png", folder)),
      );
      const args = {
        key,
        width: scene.width,
        height: scene.height,
        theme: scene.theme,
        route: record.route,
        role: record.role,
        engine: record.engine,
        browserVersion: record.browserVersion,
        baselineCommit: record.historicalBaseline,
        before: actual,
        approvedSourceCommits: new Set([record.sourceCommit]),
        context: record.context,
      };
      assert.throws(
        () => approvedSceneReference(args),
        /historical baseline pixel hash mismatch/,
      );
      assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
      assert.equal(
        approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
        null,
      );
      assert.equal(
        approvedSceneReference({ ...args, key: "editorial-1920x900-light" }),
        null,
      );
      assert.equal(
        approvedSceneReference({ ...args, browserVersion: "wrong" }),
        null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          context: { ...record.context, profile: "wrong" },
        }),
        null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          context: { ...record.context, architecture: "arm64" },
        }),
        null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          context: { ...record.context, configuredContainerImage: "wrong" },
        }),
        null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          context: { ...record.context, osRelease: { ID: "wrong" } },
        }),
        null,
      );
      const changed = Buffer.from(actual.data);
      for (let i = 0; i < changed.length; i += 4) {
        for (let channel = 0; channel < 3; channel++)
          changed[i + channel] = actual.data[i + channel] > 127 ? 0 : 255;
      }
      assert.ok(
        (pixelmatch(actual.data, changed, null, scene.width, scene.height, {
          threshold: 0.1,
        }) *
          100) /
          (scene.width * scene.height) >
          2,
      );
    }
  }
});

test("PR66 exact desktop dark reference retains historical integrity and other scene gates", async () => {
  const { approvedSceneReference } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const { default: pixelmatch } = await import("pixelmatch");
  const folder = new URL(
    "../fixtures/visual-reviewed/editorial-pr66-chromium-dark-desktop/",
    import.meta.url,
  );
  const record = JSON.parse(readFileSync(new URL("approval.json", folder)));
  const key = "editorial-1440x900-dark";
  assert.deepEqual(Object.keys(record.scenes), [key]);
  const scene = record.scenes[key];
  const before = PNG.sync.read(
    readFileSync(new URL(key + "-before.png", folder)),
  );
  const after = PNG.sync.read(
    readFileSync(new URL(key + "-after.png", folder)),
  );
  assert.equal(
    pixelmatch(before.data, after.data, null, 1440, 900, { threshold: 0.1 }),
    26089,
  );
  const args = {
    key,
    width: 1440,
    height: 900,
    theme: "dark",
    route: record.route,
    role: record.role,
    engine: record.engine,
    browserVersion: record.browserVersion,
    baselineCommit: record.historicalBaseline,
    before,
    approvedSourceCommits: new Set([record.sourceCommit]),
    context: record.context,
  };
  const reference = approvedSceneReference(args);
  assert.equal(reference.sourceCommit, record.sourceCommit);
  assert.equal(reference.approvedAfterPngSha256, scene.approvedAfterPngSha256);
  assert.equal(
    pixelmatch(reference.image.data, after.data, null, 1440, 900, {
      threshold: 0.1,
    }),
    0,
  );
  assert.equal(
    approvedSceneReference({
      ...args,
      key: "editorial-1440x900-light",
      theme: "light",
    }),
    null,
  );
  assert.equal(approvedSceneReference({ ...args, engine: "firefox" }), null);
  assert.equal(
    approvedSceneReference({
      ...args,
      context: { ...record.context, runnerImageVersion: "different" },
    }),
    null,
  );
  assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
  assert.throws(
    () => approvedSceneReference({ ...args, before: after }),
    /historical baseline pixel hash mismatch/,
  );
});

test("e9 exact desktop light reference preserves both official comparisons and other scene gates", async () => {
  const { approvedSceneReference } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { createHash } = await import("node:crypto");
  const { PNG } = await import("pngjs");
  const { default: pixelmatch } = await import("pixelmatch");
  const folder = new URL(
    "../fixtures/visual-reviewed/editorial-e9-chromium-light-desktop/",
    import.meta.url,
  );
  const record = JSON.parse(readFileSync(new URL("approval.json", folder)));
  const audit = JSON.parse(
    readFileSync(
      new URL(
        "../editorial-e9-chromium-light-desktop-review-audit.json.raw",
        folder,
      ),
    ),
  );
  const key = "editorial-1440x900-light";
  assert.deepEqual(Object.keys(record.scenes), [key]);
  const scene = record.scenes[key];
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const originals = {};
  for (const name of [
    "e9-official-comparison.json.raw",
    "pr80-official-comparison.json.raw",
  ]) {
    const bytes = readFileSync(new URL(name, folder));
    assert.equal(sha(bytes), audit.preservedEvidenceSha256[name]);
    originals[name] = JSON.parse(bytes);
  }
  const deployed = originals["e9-official-comparison.json.raw"];
  const candidate = originals["pr80-official-comparison.json.raw"];
  const renderIdentity = ({ sourceCommit, sourceTree, ...identity }) =>
    identity;
  assert.equal(deployed.renderContext.sourceCommit, record.sourceCommit);
  assert.equal(deployed.renderContext.sourceTree, record.sourceTree);
  assert.deepEqual(
    renderIdentity(deployed.renderContext),
    renderIdentity(candidate.renderContext),
  );
  assert.deepEqual(
    deployed.comparisons[0],
    candidate.comparisons.find((entry) => entry.key === key),
  );
  assert.equal(deployed.comparisons[0].changed, 26091);
  for (const report of [deployed, candidate]) {
    assert.equal(report.pixelThreshold, 0.1);
    assert.equal(report.maxChangedPercent, 2);
    assert.deepEqual(report.captureFailures, []);
  }
  const readPng = (suffix) => {
    const bytes = readFileSync(new URL(key + "-" + suffix + ".png", folder));
    const png = PNG.sync.read(bytes);
    assert.deepEqual([png.width, png.height], [1440, 900]);
    assert.equal(
      sha(bytes),
      audit.comparisonOfOfficialImages[suffix].pngSha256,
    );
    assert.equal(
      sha(png.data),
      audit.comparisonOfOfficialImages[suffix].rgbaSha256,
    );
    assert.equal(audit.comparisonOfOfficialImages[suffix].byteIdentical, true);
    assert.equal(audit.comparisonOfOfficialImages[suffix].rgbaChangedPixels, 0);
    return png;
  };
  const before = readPng("before");
  const after = readPng("after");
  readPng("diff");
  assert.equal(
    pixelmatch(before.data, after.data, null, 1440, 900, { threshold: 0.1 }),
    26091,
  );
  const args = {
    key,
    width: 1440,
    height: 900,
    theme: "light",
    route: record.route,
    role: record.role,
    engine: record.engine,
    browserVersion: record.browserVersion,
    baselineCommit: record.historicalBaseline,
    before,
    approvedSourceCommits: new Set([record.sourceCommit]),
    context: record.context,
  };
  const reference = approvedSceneReference(args);
  assert.equal(reference.sourceCommit, record.sourceCommit);
  assert.equal(reference.approvedAfterPngSha256, scene.approvedAfterPngSha256);
  assert.equal(
    pixelmatch(reference.image.data, after.data, null, 1440, 900, {
      threshold: 0.1,
    }),
    0,
  );
  assert.equal(
    approvedSceneReference({
      ...args,
      key: "editorial-1440x900-dark",
      theme: "dark",
    }),
    null,
  );
  assert.equal(approvedSceneReference({ ...args, engine: "firefox" }), null);
  assert.equal(
    approvedSceneReference({
      ...args,
      context: { ...record.context, runnerImageVersion: "different" },
    }),
    null,
  );
  assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
  assert.throws(
    () => approvedSceneReference({ ...args, before: after }),
    /historical baseline pixel hash mismatch/,
  );
});

test("only Linux hosted WebKit visual browser receives the native date anchor", async () => {
  const { nativeClockBrowserEnv } =
    await import("../../scripts/ci/visual-native-clock.mjs");
  const env = {
    PATH: "/usr/bin",
    VISUAL_RENDER_PROFILE: "ubuntu-hosted-runner",
  };
  const calls = [];
  const readable = (file) => calls.push(file);
  const fixed = nativeClockBrowserEnv("webkit", env, "linux", "x64", readable);
  assert.deepEqual(calls, [
    "/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1",
  ]);
  assert.deepEqual(fixed, {
    ...env,
    LD_PRELOAD: calls[0],
    FAKETIME: "@2026-12-26 12:00:00",
    FAKETIME_DONT_FAKE_MONOTONIC: "1",
    NO_FAKE_STAT: "1",
    TZ: "UTC",
  });
  assert.equal(env.LD_PRELOAD, undefined);
  for (const [engine, platform, arch, profile] of [
    ["chromium", "linux", "x64", "ubuntu-hosted-runner"],
    ["firefox", "linux", "x64", "ubuntu-hosted-runner"],
    ["webkit", "darwin", "x64", "ubuntu-hosted-runner"],
    ["webkit", "linux", "arm64", "ubuntu-hosted-runner"],
    ["webkit", "linux", "x64", "pinned-node-trixie-container"],
  ])
    assert.equal(
      nativeClockBrowserEnv(
        engine,
        { ...env, VISUAL_RENDER_PROFILE: profile },
        platform,
        arch,
        () => {
          throw new Error("must not load library");
        },
      ),
      undefined,
    );
  assert.throws(
    () =>
      nativeClockBrowserEnv("webkit", env, "linux", "x64", () => {
        throw new Error("libfaketime missing");
      }),
    /libfaketime missing/,
  );
  const workflow = read(".github/workflows/editorial-cross-engine.yml");
  assert.ok(workflow.includes('if [[ "$REACT_ENGINE" == webkit ]]; then'));
  assert.ok(
    workflow.includes(
      "sudo apt-get install --quiet --yes --no-install-recommends libfaketime",
    ),
  );
  assert.match(
    read("scripts/ci/compare-react-visual.mjs"),
    /nativeClockEnv \? \{ env: nativeClockEnv \} : \{\}/,
  );
});

test("stage one preserves each required browser profile and shares one verified strict artifact", () => {
  const ci = read(".github/workflows/ci.yml");
  const section = (id) =>
    ci.split("\n  " + id + ":\n")[1].split(/^  [a-z][a-z0-9-]+:\s*$/m)[0];
  assert.equal((ci.match(/npm run build:pages:release/g) || []).length, 1);
  assert.match(section("react-build"), /npm run build:pages:release/);
  assert.match(section("react-build"), /react-build-handoff\.mjs seal/);
  for (const job of ["l1-component-states", "l1-frontend", "l2-frontend"]) {
    assert.match(section(job), /react-build-handoff\.mjs install/);
    assert.match(section(job), /ci-react-build-\$\{\{ github\.run_id \}\}/);
    assert.doesNotMatch(section(job), /npm run build(?::| --)/);
  }
  assert.match(
    section("l1-component-states"),
    /REACT_TEST_ENGINES: chromium[\s\S]*npm run test:browser/,
  );
  assert.match(
    section("l1-frontend"),
    /npm run test:layout[\s\S]*REACT_TEST_ENGINES: chromium[\s\S]*npm run test:browser/,
  );
  assert.match(
    section("l2-frontend"),
    /REACT_TEST_ENGINES: firefox,webkit[\s\S]*npm run test:browser/,
  );
  assert.match(
    section("l2-frontend"),
    /VISUAL_WIDTHS: 320,360,390,430,768,1024,1440,1920/,
  );
  assert.match(section("l2-cross-browser"), /shared_build: true/);
  assert.match(
    read(".github/workflows/editorial-cross-engine.yml"),
    /if: inputs.shared_build[\s\S]*react-build-handoff\.mjs install/,
  );
  assert.doesNotMatch(
    read(".github/workflows/react-foundation.yml"),
    /^\s{2}(push|pull_request):/m,
  );
  assert.match(
    section("l1-backend"),
    /npm run test:integration && node --test tests\/performance-query\.test\.mjs/,
  );
  assert.doesNotMatch(ci, /^  l2-backend:/m);
  assert.match(section("pr-acceptance"), /react-build,/);
  const rootPackage = JSON.parse(read("package.json"));
  const componentFiles = rootPackage.scripts["test:components"].match(
    /tests\/[^ ]+\.spec\.ts/g,
  );
  assert.ok(componentFiles.length >= 4);
  assert.equal(
    rootPackage.scripts["test:browser"],
    "npm --prefix frontend run test:e2e --",
  );
  for (const file of componentFiles)
    assert.ok(read("frontend/" + file).length > 0);
});

test("fixed-container Chromium reused by L2 has the identical owned HOME setup and engine lock", () => {
  const ci = read(".github/workflows/ci.yml");
  const section = (id) =>
    ci.split("\n  " + id + ":\n")[1].split(/^  [a-z][a-z0-9-]+:\s*$/m)[0];
  const script = (job) =>
    section(job)
      .split("browser process owner's home for all ")[1]
      .split("\n      - name:")[0]
      .split("        run: |\n")[1]
      .replace(/The L[12] browser process/g, "The browser process");
  assert.equal(script("l1-frontend"), script("l2-frontend"));
  for (const job of ["l1-frontend", "l2-frontend"]) {
    assert.match(
      section(job),
      /test -O "\$HOME"\s+npm exec --prefix frontend -- playwright install --with-deps chromium/,
    );
    assert.match(section(job), /node-version: 24\.24\.0/);
    assert.match(
      section(job),
      /node:24\.15\.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7/,
    );
  }
});

test("PR81 only twelve approved responsive scenes replace the exact reference", async () => {
  const { approvedSceneReference, validateApproval, verifiedApprovedImage } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const { default: pixelmatch } = await import("pixelmatch");
  for (const kind of ["admin", "editorial"]) {
    const folder = new URL(
      "../fixtures/visual-reviewed/" + kind + "-pr81-pinned-mobile-tablet/",
      import.meta.url,
    );
    const record = JSON.parse(readFileSync(new URL("approval.json", folder)));
    validateApproval(record);
    assert.deepEqual(
      Object.keys(record.scenes).sort(),
      [320, 390, 768]
        .flatMap((w) =>
          ["dark", "light"].map((theme) => kind + "-" + w + "x900-" + theme),
        )
        .sort(),
    );
    for (const [key, scene] of Object.entries(record.scenes)) {
      const before = PNG.sync.read(
        readFileSync(new URL(key + "-before.png", folder)),
      );
      const after = verifiedApprovedImage(
        scene,
        readFileSync(new URL(key + "-after.png", folder)),
      );
      const args = {
        key,
        width: scene.width,
        height: scene.height,
        theme: scene.theme,
        route: record.route,
        role: record.role,
        engine: record.engine,
        browserVersion: record.browserVersion,
        baselineCommit: record.historicalBaseline,
        before,
        context: record.context,
        approvedSourceCommits: new Set([
          record.sourceCommit,
          "37f63ed0a0b536fb78789c1a740f4710a3528f98",
        ]),
      };
      const selected = approvedSceneReference(args);
      assert.equal(selected.sourceCommit, record.sourceCommit);
      assert.equal(
        pixelmatch(
          selected.image.data,
          after.data,
          null,
          scene.width,
          scene.height,
          { threshold: 0.1 },
        ),
        0,
      );
      assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
      assert.equal(
        approvedSceneReference({ ...args, engine: "firefox" }),
        null,
      );
      assert.equal(
        approvedSceneReference({ ...args, key: kind + "-1440x900-light" }),
        null,
      );
      assert.equal(
        approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
        null,
      );
      assert.throws(
        () => approvedSceneReference({ ...args, route: "/" }),
        /route mismatch/,
      );
      assert.throws(
        () => approvedSceneReference({ ...args, before: after }),
        /historical baseline pixel hash mismatch/,
      );
      const oldOnly = approvedSceneReference({
        ...args,
        approvedSourceCommits: new Set([
          "37f63ed0a0b536fb78789c1a740f4710a3528f98",
        ]),
      });
      assert.equal(
        oldOnly?.sourceCommit ?? null,
        kind === "editorial"
          ? "37f63ed0a0b536fb78789c1a740f4710a3528f98"
          : null,
      );
      const defect = Buffer.from(after.data);
      for (let i = 0; i < defect.length; i += 4) {
        defect[i] = after.data[i] > 127 ? 0 : 255;
        defect[i + 1] = after.data[i + 1] > 127 ? 0 : 255;
        defect[i + 2] = after.data[i + 2] > 127 ? 0 : 255;
      }
      assert.ok(
        (pixelmatch(
          selected.image.data,
          defect,
          null,
          scene.width,
          scene.height,
          { threshold: 0.1 },
        ) *
          100) /
          (scene.width * scene.height) >
          2,
      );
    }
  }
});

test("scene-based replacement handles several prior groups without broadening scope", async () => {
  const {
    approvals,
    supersededRegistrations,
    validateApproval,
    verifyPreviousRegistration,
  } = await import("../../scripts/ci/approved-editorial-visual.mjs");
  const a = approvals.find(
    ({ name }) => name === "editorial-pr49-matrix-diagnostic",
  );
  const b = approvals.find(
    ({ name }) => name === "editorial-pr66-chromium-dark-desktop",
  );
  const keys = ["editorial-320x900-dark", "editorial-1440x900-dark"];
  const record = {
    ...a.record,
    schemaVersion: 3,
    sourceCommit: "8".repeat(40),
    sourceTree: "9".repeat(40),
    renderedSourceCommit: "7".repeat(40),
    renderedSourceTree: "9".repeat(40),
    jobId: 1,
    comparisonReportSha256: "0".repeat(64),
    officialArtifactMetadataSha256: "3".repeat(64),
    review: "Synthetic unit fixture only; never registered.",
    scenes: Object.fromEntries(
      [a, b].map((prior, index) => {
        const key = keys[index];
        const old = prior.record.scenes[key];
        return [
          key,
          {
            ...old,
            historicalChangedPercent: index === 1 ? 1.968 : 7,
            previousReferenceChangedPercent: index === 1 ? 2.291 : 3,
            comparisonDiffPngSha256: "1".repeat(64),
            previousReference: {
              registration: prior.name,
              sourceCommit: prior.record.sourceCommit,
              approvedAfterPngSha256: old.approvedAfterPngSha256,
              approvedAfterRgbaSha256: old.approvedAfterRgbaSha256,
              capturedPngSha256: "2".repeat(64),
            },
          },
        ];
      }),
    ),
  };
  validateApproval(record);
  const current = { name: "synthetic-new", record };
  assert.deepEqual(
    [...supersededRegistrations([a, current], keys[0])],
    [a.name],
  );
  assert.deepEqual(
    [...supersededRegistrations([b, current], keys[1])],
    [b.name],
  );
  assert.deepEqual(
    [...supersededRegistrations([a], "editorial-390x900-light")],
    [],
  );
  assert.throws(
    () => supersededRegistrations([current], keys[0]),
    /predecessor not eligible/,
  );
  const scene = record.scenes[keys[1]];
  for (const [field, invalid] of [
    ["sourceCommit", "0".repeat(40)],
    ["approvedAfterPngSha256", "0".repeat(64)],
    ["approvedAfterRgbaSha256", "0".repeat(64)],
    ["registration", a.name],
  ]) {
    assert.throws(
      () =>
        verifyPreviousRegistration(record, keys[1], b, {
          ...scene.previousReference,
          [field]: invalid,
        }),
      /predecessor|replacement/,
    );
  }
  for (const [field, invalid] of [
    ["engine", "firefox"],
    ["browserVersion", "invalid"],
    ["role", "user"],
    ["route", "/"],
    ["context", { ...record.context, runnerImageVersion: "wrong" }],
  ])
    assert.throws(
      () =>
        verifyPreviousRegistration(
          { ...record, [field]: invalid },
          keys[1],
          b,
          scene.previousReference,
        ),
      /predecessor/,
    );
  assert.throws(
    () =>
      validateApproval({
        ...record,
        review: "DRAFT — not approved",
      }),
    /DRAFT/,
  );
  assert.throws(() =>
    validateApproval({
      ...record,
      scenes: { [keys[1]]: { ...scene, previousReference: undefined } },
    }),
  );
  assert.throws(() =>
    validateApproval({
      ...record,
      scenes: { [keys[1]]: { ...scene, previousReferenceChangedPercent: 1.9 } },
    }),
  );
  assert.throws(
    () =>
      validateApproval({
        ...record,
        renderedSourceTree: "0".repeat(40),
      }),
    /tree must equal/,
  );
});

test("schema3 comparison recomputes original and previous pixels; detects raw report and PNG tamper", async () => {
  const { createHash } = await import("node:crypto");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const { PNG } = await import("pngjs");
  const { default: pixelmatch } = await import("pixelmatch");
  const { approvals, verifyRegisteredComparison, validateApproval } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const base = approvals.find(
    ({ name }) => name === "editorial-pr66-chromium-dark-desktop",
  ).record;
  const folder = mkdtempSync(path.join(os.tmpdir(), "visual-schema3-"));
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  try {
    const priorDir = path.join(folder, "prior"),
      candidateDir = path.join(folder, "candidate");
    mkdirSync(priorDir);
    mkdirSync(candidateDir);
    const key = "editorial-2x900-dark",
      width = 2,
      height = 900,
      theme = "dark";
    const before = new PNG({ width, height }),
      after = new PNG({ width, height }),
      previous = new PNG({ width, height }),
      diff = new PNG({ width, height });
    before.data.fill(255);
    after.data.fill(255);
    previous.data.fill(0);
    for (let p = 3; p < previous.data.length; p += 4) previous.data[p] = 255;
    const historical = pixelmatch(
      before.data,
      after.data,
      null,
      width,
      height,
      { threshold: 0.1 },
    );
    const changed = pixelmatch(
      previous.data,
      after.data,
      diff.data,
      width,
      height,
      { threshold: 0.1 },
    );
    assert.equal(historical, 0);
    assert.equal(changed, width * height);
    const images = Object.fromEntries(
      Object.entries({ before, after, previous, diff }).map(([key, image]) => [
        key,
        PNG.sync.write(image),
      ]),
    );
    for (const [suffix, bytes] of Object.entries(images))
      writeFileSync(
        path.join(candidateDir, key + "-" + suffix + ".png"),
        bytes,
      );
    writeFileSync(path.join(priorDir, key + "-after.png"), images.previous);
    const priorScene = {
      width,
      height,
      theme,
      historicalBeforePngSha256: hash(images.before),
      historicalBeforeRgbaSha256: hash(before.data),
      approvedAfterPngSha256: hash(images.previous),
      approvedAfterRgbaSha256: hash(previous.data),
      historicalChangedPercent: 100,
      previousReferenceChangedPercent: 100,
    };
    const prior = {
      name: "synthetic-previous",
      record: { ...base, scenes: { [key]: priorScene } },
      directory: pathToFileURL(priorDir + "/"),
    };
    const scene = {
      ...priorScene,
      approvedAfterPngSha256: hash(images.after),
      approvedAfterRgbaSha256: hash(after.data),
      comparisonDiffPngSha256: hash(images.diff),
      historicalChangedPercent: 0,
      previousReference: {
        registration: prior.name,
        sourceCommit: base.sourceCommit,
        approvedAfterPngSha256: priorScene.approvedAfterPngSha256,
        approvedAfterRgbaSha256: priorScene.approvedAfterRgbaSha256,
        capturedPngSha256: hash(images.previous),
      },
    };
    const report = {
      pixelThreshold: 0.1,
      maxChangedPercent: 2,
      injectedDefect: false,
      captureFailures: [],
      browser: base.browserVersion,
      renderContext: {
        ...base.context,
        engine: base.engine,
        browserVersion: base.browserVersion,
        sourceCommit: "7".repeat(40),
        sourceTree: "9".repeat(40),
      },
      comparisons: [
        {
          key,
          baselineCommit: base.historicalBaseline,
          changed,
          percent: 100,
          historicalChanged: 0,
          historicalPercent: 0,
          approvedSourceCommit: base.sourceCommit,
          approvedAfterPngSha256: priorScene.approvedAfterPngSha256,
        },
      ],
      failures: [key + ": 100.0000%"],
    };
    const reportBytes = Buffer.from(JSON.stringify(report));
    const metadataBytes = Buffer.from(
      JSON.stringify({
        id: base.artifactId,
        digest: base.officialArtifactDigest,
        size_in_bytes: base.officialArtifactSizeBytes,
        workflow_run: { id: base.runId, head_sha: "8".repeat(40) },
      }),
    );
    writeFileSync(
      path.join(candidateDir, "official-artifact.json.raw"),
      metadataBytes,
    );
    const record = {
      ...base,
      schemaVersion: 3,
      sourceCommit: "8".repeat(40),
      sourceTree: "9".repeat(40),
      renderedSourceCommit: "7".repeat(40),
      renderedSourceTree: "9".repeat(40),
      jobId: 1,
      reviewAuditSha256: hash(reportBytes),
      comparisonReportSha256: hash(reportBytes),
      officialArtifactMetadataSha256: hash(metadataBytes),
      review: "Synthetic unit fixture only; never registered.",
      scenes: { [key]: scene },
    };
    writeFileSync(
      path.join(candidateDir, "comparison-report.json.raw"),
      reportBytes,
    );
    const candidate = { record, directory: pathToFileURL(candidateDir + "/") };
    validateApproval(record);
    verifyRegisteredComparison(candidate, [prior]);
    for (const [suffix, bytes] of Object.entries(images)) {
      const file = path.join(candidateDir, key + "-" + suffix + ".png");
      writeFileSync(file, Buffer.from("tampered"));
      assert.throws(() => verifyRegisteredComparison(candidate, [prior]));
      writeFileSync(file, bytes);
    }
    writeFileSync(
      path.join(candidateDir, "comparison-report.json.raw"),
      Buffer.from("tampered"),
    );
    assert.throws(() => verifyRegisteredComparison(candidate, [prior]));
    writeFileSync(
      path.join(candidateDir, "comparison-report.json.raw"),
      reportBytes,
    );
    assert.throws(
      () => verifyRegisteredComparison(candidate, []),
      /predecessor/,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("PR81 hosted L2 selects exactly sixty stable approved scenes and retains excluded references", async () => {
  const {
    approvals,
    approvedSceneReference,
    matchesRenderContext,
    supersededRegistrations,
  } = await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const selected = approvals.filter(
    ({ name }) => name.includes("pr81-hosted-") && name.endsWith("-l2"),
  );
  assert.deepEqual(
    selected.map(({ record }) => Object.keys(record.scenes).length),
    [10, 11, 10, 9, 10, 10],
  );
  const source = "8b233a7bfd11875edb1b813f606ddffaa0e2fbd8";
  const allSources = new Set(
    approvals.map(({ record }) => record.sourceCommit),
  );
  let count = 0;
  for (const { record, directory } of selected) {
    assert.equal(record.sourceCommit, source);
    for (const [key, scene] of Object.entries(record.scenes)) {
      const before = PNG.sync.read(
        readFileSync(new URL(key + "-before.png", directory)),
      );
      const args = {
        key,
        width: scene.width,
        height: scene.height,
        theme: scene.theme,
        route: record.route,
        role: record.role,
        engine: record.engine,
        browserVersion: record.browserVersion,
        baselineCommit: record.historicalBaseline,
        before,
        context: record.context,
        approvedSourceCommits: allSources,
      };
      const reference = approvedSceneReference(args);
      assert.equal(reference.sourceCommit, source);
      assert.equal(
        reference.approvedAfterPngSha256,
        scene.approvedAfterPngSha256,
      );
      const fallback = approvedSceneReference({
        ...args,
        approvedSourceCommits: new Set(
          [...allSources].filter((commit) => commit !== source),
        ),
      });
      assert.equal(
        fallback?.sourceCommit ?? null,
        scene.previousReference?.sourceCommit ?? null,
      );
      assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
      assert.equal(
        approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
        null,
      );
      assert.notEqual(
        approvedSceneReference({ ...args, browserVersion: "wrong" })
          ?.sourceCommit,
        source,
      );
      assert.notEqual(
        approvedSceneReference({
          ...args,
          context: { ...record.context, runnerImageVersion: "wrong" },
        })?.sourceCommit,
        source,
      );
      if (scene.previousReference)
        assert.throws(
          () =>
            approvedSceneReference({
              ...args,
              approvedSourceCommits: new Set([source]),
            }),
          /predecessor not eligible/,
        );
      count++;
    }
  }
  assert.equal(count, 60);
  const firefox = approvals.find(
    ({ name }) => name === "editorial-pr49-firefox",
  );
  const excludedKey = "editorial-390x900-dark";
  const matching = approvals.filter(
    ({ record }) =>
      Object.hasOwn(record.scenes, excludedKey) &&
      record.route === firefox.record.route &&
      record.engine === firefox.record.engine &&
      record.browserVersion === firefox.record.browserVersion &&
      matchesRenderContext(firefox.record.context, record.context) &&
      allSources.has(record.sourceCommit) &&
      record.sourceCommit !== "d7b1f8f52d37bf78a8b3e1cde44e46e025075006",
  );
  const superseded = supersededRegistrations(matching, excludedKey);
  assert.deepEqual(
    matching
      .filter(({ name }) => !superseded.has(name))
      .map(({ record }) => record.sourceCommit),
    [firefox.record.sourceCommit],
  );
});

test("PR81 Firefox 390 dark recapture supersedes only the independently verified stable scene", async () => {
  const { approvals, approvedSceneReference } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const { record, directory } = approvals.find(
    ({ name }) => name === "editorial-pr81-hosted-firefox-recapture",
  );
  const key = "editorial-390x900-dark";
  assert.deepEqual(Object.keys(record.scenes), [key]);
  const scene = record.scenes[key];
  const before = PNG.sync.read(
    readFileSync(new URL(key + "-before.png", directory)),
  );
  const allSources = new Set(
    approvals.map(({ record }) => record.sourceCommit),
  );
  const args = {
    key,
    width: scene.width,
    height: scene.height,
    theme: scene.theme,
    route: record.route,
    role: record.role,
    engine: record.engine,
    browserVersion: record.browserVersion,
    baselineCommit: record.historicalBaseline,
    before,
    context: record.context,
    approvedSourceCommits: allSources,
  };
  assert.equal(record.sourceCommit, "d7b1f8f52d37bf78a8b3e1cde44e46e025075006");
  assert.equal(record.sourceTree, "837644bd350e11cccb5bdaa1def293f0af29893b");
  assert.equal(scene.previousReference.registration, "editorial-pr49-firefox");
  assert.equal(approvedSceneReference(args).sourceCommit, record.sourceCommit);
  assert.equal(
    approvedSceneReference({
      ...args,
      approvedSourceCommits: new Set(
        [...allSources].filter((commit) => commit !== record.sourceCommit),
      ),
    }).sourceCommit,
    scene.previousReference.sourceCommit,
  );
  assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
  assert.equal(
    approvedSceneReference({ ...args, browserVersion: "different" }),
    null,
  );
  assert.equal(
    approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
    null,
  );
  assert.throws(
    () =>
      approvedSceneReference({
        ...args,
        approvedSourceCommits: new Set([record.sourceCommit]),
      }),
    /predecessor not eligible/,
  );
  for (const other of [
    "admin-390x900-dark",
    "editorial-390x900-light",
    "editorial-375x900-dark",
  ])
    assert.equal(
      approvedSceneReference({
        ...args,
        key: other,
        approvedSourceCommits: new Set([record.sourceCommit]),
      }),
      null,
    );
});

test("PR81 pinned full L2 selects twelve exact stable scenes without replacing mobile-tablet approvals", async () => {
  const { approvals, approvedSceneReference } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const groups = approvals.filter(({ name }) =>
    name.endsWith("-pr81-pinned-full-l2"),
  );
  assert.equal(groups.length, 2);
  const allSources = new Set(
    approvals.map(({ record }) => record.sourceCommit),
  );
  let count = 0;
  for (const { record, directory } of groups) {
    const kind = record.route === "/admin" ? "admin" : "editorial";
    assert.deepEqual(
      Object.keys(record.scenes).sort(),
      [360, 430, 1024]
        .flatMap((width) =>
          ["light", "dark"].map(
            (theme) => kind + "-" + width + "x900-" + theme,
          ),
        )
        .sort(),
    );
    for (const [key, scene] of Object.entries(record.scenes)) {
      const before = PNG.sync.read(
        readFileSync(new URL(key + "-before.png", directory)),
      );
      const args = {
        key,
        width: scene.width,
        height: scene.height,
        theme: scene.theme,
        route: record.route,
        role: record.role,
        engine: record.engine,
        browserVersion: record.browserVersion,
        baselineCommit: record.historicalBaseline,
        before,
        context: record.context,
        approvedSourceCommits: allSources,
      };
      assert.equal(
        record.sourceCommit,
        "8b233a7bfd11875edb1b813f606ddffaa0e2fbd8",
      );
      assert.equal(
        record.sourceTree,
        "9c572bfb15d48a401809c8aa0fd5ff0b4b216a8e",
      );
      assert.equal(
        approvedSceneReference(args).sourceCommit,
        record.sourceCommit,
      );
      assert.equal(
        approvedSceneReference(args).approvedAfterPngSha256,
        scene.approvedAfterPngSha256,
      );
      assert.equal(
        scene.previousReference?.registration ?? null,
        kind === "editorial" ? "editorial-pr49-full" : null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          approvedSourceCommits: new Set(
            [...allSources].filter((commit) => commit !== record.sourceCommit),
          ),
        })?.sourceCommit ?? null,
        scene.previousReference?.sourceCommit ?? null,
      );
      assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
      assert.equal(
        approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
        null,
      );
      assert.equal(
        approvedSceneReference({ ...args, browserVersion: "wrong" }),
        null,
      );
      assert.equal(
        approvedSceneReference({
          ...args,
          key: kind + "-390x900-dark",
          approvedSourceCommits: new Set([record.sourceCommit]),
        }),
        null,
      );
      if (scene.previousReference)
        assert.throws(
          () =>
            approvedSceneReference({
              ...args,
              approvedSourceCommits: new Set([record.sourceCommit]),
            }),
          /predecessor not eligible/,
        );
      count++;
    }
  }
  assert.equal(count, 12);
});

test("PR81 final Chromium 1440 light replaces only the exact old light desktop scene", async () => {
  const { approvals, approvedSceneReference } =
    await import("../../scripts/ci/approved-editorial-visual.mjs");
  const { PNG } = await import("pngjs");
  const { record, directory } = approvals.find(
    ({ name }) =>
      name === "editorial-pr81-hosted-chromium-light-desktop-recheck",
  );
  const key = "editorial-1440x900-light";
  assert.deepEqual(Object.keys(record.scenes), [key]);
  const scene = record.scenes[key];
  const before = PNG.sync.read(
    readFileSync(new URL(key + "-before.png", directory)),
  );
  const allSources = new Set(
    approvals.map(({ record }) => record.sourceCommit),
  );
  const args = {
    key,
    width: scene.width,
    height: scene.height,
    theme: scene.theme,
    route: record.route,
    role: record.role,
    engine: record.engine,
    browserVersion: record.browserVersion,
    baselineCommit: record.historicalBaseline,
    before,
    context: record.context,
    approvedSourceCommits: allSources,
  };
  assert.equal(record.sourceCommit, "635f0732b74a470c41f2570b41d229f185a35a34");
  assert.equal(record.sourceTree, "d92af1c830ddd1e413a71fcc9870ae78fc84b4d7");
  assert.equal(
    scene.previousReference.registration,
    "editorial-e9-chromium-light-desktop",
  );
  assert.ok(scene.historicalChangedPercent < 2);
  assert.ok(scene.previousReferenceChangedPercent > 2);
  assert.equal(approvedSceneReference(args).sourceCommit, record.sourceCommit);
  assert.equal(
    approvedSceneReference(args).approvedAfterPngSha256,
    scene.approvedAfterPngSha256,
  );
  assert.equal(
    approvedSceneReference({
      ...args,
      approvedSourceCommits: new Set(
        [...allSources].filter((commit) => commit !== record.sourceCommit),
      ),
    }).sourceCommit,
    scene.previousReference.sourceCommit,
  );
  assert.throws(
    () =>
      approvedSceneReference({
        ...args,
        approvedSourceCommits: new Set([record.sourceCommit]),
      }),
    /predecessor not eligible/,
  );
  assert.equal(approvedSceneReference({ ...args, injecting: true }), null);
  assert.equal(
    approvedSceneReference({ ...args, browserVersion: "wrong" }),
    null,
  );
  assert.equal(
    approvedSceneReference({ ...args, approvedSourceCommits: new Set() }),
    null,
  );
  for (const other of [
    "editorial-1440x900-dark",
    "admin-1440x900-light",
    "editorial-1024x900-light",
  ])
    assert.equal(
      approvedSceneReference({
        ...args,
        key: other,
        approvedSourceCommits: new Set([record.sourceCommit]),
      }),
      null,
    );
});
