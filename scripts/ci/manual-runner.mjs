#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const level = process.env.QUALITY_LEVEL || "L5";
const testType = process.env.QUALITY_TEST_TYPE || "related";
const module = process.env.QUALITY_MODULE || "all";
const browser = process.env.QUALITY_BROWSER || "chromium";
const pages = (process.env.QUALITY_PAGES || "all")
  .split(",")
  .map((value) => value.trim())
  .map((page) => (page === "disclaimer" ? "principle" : page))
  .filter(Boolean);
const theme = process.env.QUALITY_THEME || "all";
const pageNames = new Set([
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
assert.match(level, /^L[0-5]$/);
assert.ok(
  [
    "related",
    "unit",
    "integration",
    "browser",
    "layout",
    "visual",
    "full",
    "migration",
    "permission",
    "mcp",
  ].includes(testType),
);
assert.ok(
  [
    "all",
    "frontend",
    "backend",
    "records",
    "editorial",
    "authorization",
    "migrations",
    "mcp",
  ].includes(module),
);
assert.ok(["all", "chromium", "firefox", "webkit"].includes(browser));
assert.ok(["all", "light", "dark"].includes(theme));
assert.ok(
  pages.every((page) => page === "all" || pageNames.has(page)) &&
    (!pages.includes("all") || pages.length === 1),
  "pages must be comma-separated supported page IDs",
);

const viewport = process.env.QUALITY_VIEWPORT || "all";
const viewportSets = {
  all: [
    "320x720",
    "360x800",
    "390x844",
    "430x932",
    "768x1024",
    "1024x768",
    "1280x800",
    "1440x900",
  ],
  mobile: ["320x720", "375x812", "390x844"],
  tablet: ["768x1024", "1024x768"],
  desktop: ["1280x800", "1440x900"],
  custom: (process.env.QUALITY_CUSTOM_VIEWPORTS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
};
assert.ok(
  Object.hasOwn(viewportSets, viewport),
  "unsupported viewport selection",
);
const viewportValues = viewportSets[viewport];
assert.ok(
  viewportValues.length,
  "custom viewport selection requires at least one WIDTHxHEIGHT value",
);
for (const value of viewportValues) assert.match(value, /^\d{3,4}x\d{3,4}$/);
for (const value of viewportValues) {
  const [width, height] = value.split("x").map(Number);
  assert.ok(
    width >= 240 && width <= 3000,
    `viewport width out of range: ${value}`,
  );
  assert.ok(
    height >= 240 && height <= 3000,
    `viewport height out of range: ${value}`,
  );
}

const selectedPages = pages.includes("all") ? undefined : pages.join(",");
const selectedPageNames = new Set(
  selectedPages ? selectedPages.split(",") : pageNames,
);
const selectedWidths = [
  ...new Set(viewportValues.map((value) => value.split("x")[0])),
];
const baselineWidths = new Set(
  JSON.parse(
    readFileSync("docs/qa/ci-budgets.json", "utf8"),
  ).visualRegression.viewportWidths.map(String),
);
const selectedThemes = theme === "all" ? ["light", "dark"] : [theme];
const browsers =
  browser === "all" ? ["chromium", "firefox", "webkit"] : [browser];
const full = testType === "full" || level === "L2" || level === "L4";
const visualWidths =
  viewport === "all"
    ? [...baselineWidths]
    : selectedWidths.filter((width) => baselineWidths.has(width));
if (full || testType === "visual") {
  assert.ok(
    visualWidths.length,
    "selected viewport group has no width with a reviewed visual baseline",
  );
  if (viewport === "custom")
    assert.ok(
      viewportValues.every((value) => {
        const [width, height] = value.split("x");
        return baselineWidths.has(width) && height === "900";
      }),
      "visual comparison requires a reviewed baseline width at 900px height; use layout or browser validation for other custom viewports",
    );
}
const run = (command, args, env = {}) => {
  process.stdout.write(`\n$ ${command} ${args.join(" ")}\n`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};

const isFrontend = ["all", "frontend", "home", "editorial"].includes(module);
const isBackend = [
  "all",
  "backend",
  "records",
  "editorial",
  "authorization",
  "migrations",
  "mcp",
].includes(module);
let reactBuilt = false;
function ensureReactBuild() {
  if (reactBuilt) return;
  assert.ok(
    existsSync("frontend/package-lock.json"),
    "frontend dependency lock is required",
  );
  run("npm", ["run", "build", "--prefix", "frontend"]);
  run("npm", ["run", "check:react-bundle-budget"]);
  reactBuilt = true;
}
const pageSpecs = {
  home: [
    "archive-home",
    "public-insights",
    "legacy-shell",
    "local-comments-scope",
    "people-masonry",
    "stat-time-curve",
  ],
  guide: ["react-migration-routes"],
  contribute: ["react-migration-routes"],
  joinus: ["react-migration-routes"],
  login: [
    "formal-account",
    "session-shell",
    "session-recovery",
    "legacy-shell",
  ],
  account: ["formal-account", "session-shell", "session-recovery"],
  submit: ["business-lifecycle"],
  admin: [
    "business-lifecycle",
    "formal-admin-functions",
    "admin-record-edit",
    "admin-record-relations",
    "admin-all-records",
  ],
  editorial: [
    "business-lifecycle",
    "formal-record-lifecycle",
    "formal-public-chapters",
    "legacy-shell",
  ],
  principle: ["principle"],
};
function runBrowser() {
  ensureReactBuild();
  const selectedSpecs = selectedPages
    ? [
        ...new Set([...selectedPageNames].flatMap((name) => pageSpecs[name])),
      ].map((name) => `tests/${name}.spec.ts`)
    : [];
  for (const engine of browsers)
    run(
      "npm",
      [
        "run",
        "test:browser",
        ...(selectedSpecs.length ? ["--", ...selectedSpecs] : []),
      ],
      {
        REACT_TEST_ENGINES: engine,
      },
    );
}
const runL0 = async () => {
  run("npm", ["run", "check:js"]);
  run("npm", ["run", "check:css"]);
  run("npm", ["run", "check:html"]);
  run("npm", ["run", "format:check", "--", "origin/main", "HEAD"]);
  run("npm", ["run", "check:type"]);
  run("npm", ["run", "check:architecture"]);
  run("npm", ["run", "test:unit"]);
  run("npm", ["run", "build:pages:release"]);
  run("npm", ["run", "check:public-artifact"]);
  run("npm", ["run", "check:bundle-budget"]);
};
const runLayout = () => {
  ensureReactBuild();
  for (const engine of browsers) {
    run("npm", ["run", "test:layout"], {
      PLAYWRIGHT_BROWSER: engine,
      ...(selectedPages ? { LAYOUT_PAGES: selectedPages } : {}),
      LAYOUT_VIEWPORTS: viewportValues.join(","),
      LAYOUT_SCHEMES: selectedThemes.join(","),
    });
  }
};
const runFrontend = () => {
  run("npm", ["run", "test:unit", "--prefix", "frontend"]);
  ensureReactBuild();
  run("npm", ["run", "check:feature-parity"]);
  runBrowser();
  if (selectedPageNames.has("home")) run("npm", ["run", "test:components"]);
  runLayout();
};
const runBackend = () => {
  if (
    ["all", "backend", "editorial"].includes(module) ||
    testType === "full" ||
    level === "L2" ||
    level === "L4"
  ) {
    run("npm", ["run", "test:integration"]);
    run("node", ["--test", "tests/performance-query.test.mjs"]);
    return;
  }
  const files = {
    records: ["tests/api-backend-integration.test.mjs"],
    authorization: [
      "tests/api-auth.test.mjs",
      "tests/api-plugin-auth.test.mjs",
    ],
    migrations: [
      "tests/migration-rehearsal.test.mjs",
      "tests/roster-management-migration.test.mjs",
    ],
    mcp: ["tests/api-plugin-auth.test.mjs"],
  }[module];
  assert.ok(files, `No isolated backend module mapping for ${module}`);
  run("node", ["--test", ...files]);
  run("node", ["--test", "tests/performance-query.test.mjs"]);
};

if (["L0", "L2", "L4"].includes(level) || testType === "full") await runL0();
if (level === "L3") {
  run("npm", ["run", "build:pages:release"]);
  run("npm", ["run", "check:public-artifact"]);
  run("npm", ["run", "check:bundle-budget"]);
  if (existsSync("frontend/package.json")) {
    assert.ok(
      existsSync("frontend/package-lock.json"),
      "frontend/package.json requires its own package-lock.json",
    );
    run("npm", ["run", "build", "--prefix", "frontend"]);
    run("npm", ["run", "check:react-bundle-budget"]);
  }
  run("node", [
    "--test",
    "tests/migration-rehearsal.test.mjs",
    "tests/backup-recovery.test.mjs",
  ]);
}
if (level === "L4") {
  run("npm", ["audit", "--audit-level=high"]);
  if (existsSync("worker/package-lock.json"))
    run("npm", ["audit", "--prefix", "worker", "--audit-level=high"]);
  if (existsSync("frontend/package-lock.json"))
    run("npm", ["audit", "--prefix", "frontend", "--audit-level=high"]);
  run("npm", ["run", "check:dead-code"]);
  run("npm", ["run", "check:license"]);
  run("npm", ["run", "lhci", "--", "autorun"]);
  run("node", [
    "--test",
    "tests/backup-recovery.test.mjs",
    "tests/performance-query.test.mjs",
  ]);
}
if (testType === "layout") runLayout();
else if (testType === "browser") {
  assert.ok(
    isFrontend,
    "browser validation requires module all, frontend, or editorial",
  );
  runFrontend();
} else if (testType === "integration") runBackend();
else if (testType === "migration") runBackend();
else if (testType === "permission") runBackend();
else if (testType === "mcp") runBackend();
else if (full) {
  if (isFrontend) runFrontend();
  if (isBackend) runBackend();
} else if (testType === "unit" && level !== "L0") {
  run("npm", ["run", "test:unit"]);
} else if (
  testType === "related" &&
  level !== "L0" &&
  level !== "L3" &&
  testType !== "unit"
) {
  if (isFrontend) runFrontend();
  else if (selectedPages) runLayout();
  if (isBackend) runBackend();
}
if (testType === "visual" && !full) runLayout();
if ((full && isFrontend) || testType === "visual") {
  run("npm", ["run", "test:visual"], {
    VISUAL_PAGES: selectedPages || "all",
    VISUAL_WIDTHS: visualWidths.join(","),
    VISUAL_THEMES: selectedThemes.join(","),
  });
}
if (
  level === "L5" &&
  testType === "related" &&
  !isFrontend &&
  !isBackend &&
  !selectedPages
) {
  run("npm", ["run", "test:unit"]);
}
process.stdout.write(
  "Manual validation finished. No production deployment or production data write was requested or executed.\n",
);
