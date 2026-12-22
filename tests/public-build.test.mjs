import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertSameReactArtifact,
  verifyReactOnlyArtifact,
} from "../frontend/scripts/check-react-only-artifact.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const commit = "1e683f8115e61322626e9aa77bf2064f31d35244";

test("production Pages command builds the React artifact instead of history/", () => {
  const rootPackage = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  assert.equal(
    rootPackage.scripts["build:pages:react"],
    "npm --prefix frontend ci && npm --prefix frontend run build:pages:deployment",
  );
  const frontendPackage = JSON.parse(
    fs.readFileSync(path.join(root, "frontend/package.json"), "utf8"),
  );
  assert.match(
    frontendPackage.scripts["build:pages:deployment"],
    /\bvite build\b[\s\S]*\bnpm run check:artifact\b/,
  );
  assert.match(
    frontendPackage.scripts.build,
    /\bnpm run check:performance-budget\b/,
  );
  assert.match(
    fs.readFileSync(path.join(root, "frontend/vite.config.ts"), "utf8"),
    /outDir:\s*["']dist["']/,
  );
  assert.equal(fs.existsSync(path.join(root, "frontend/index.html")), true);
});

// Exercise the actual root entry point with a locked-down synthetic build.
// This isolates packaging from the real repository, installed npm packages and D1.
function fixture(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "react-pages-build-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const write = (file, contents) => {
    const absolute = path.join(directory, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, contents);
  };
  for (const file of [
    "scripts/build-pages.mjs",
    "scripts/public-artifact.mjs",
    "frontend/scripts/scan-artifact.mjs",
    "frontend/scripts/check-react-only-artifact.mjs",
  ]) {
    write(file, fs.readFileSync(path.join(root, file)));
  }
  write(
    "frontend/package.json",
    JSON.stringify({ scripts: { build: "node fixture-build.mjs" } }),
  );
  write(
    "frontend/fixture-build.mjs",
    [
      'import fs from "node:fs";',
      'import { execFileSync } from "node:child_process";',
      'fs.mkdirSync("dist/assets", { recursive: true });',
      'fs.writeFileSync("dist/index.html", \'<main id="root"></main>\');',
      'fs.writeFileSync("dist/assets/site-fixture.js", "export {};\\n");',
      'fs.writeFileSync("dist/_redirects", "/history/index.html / 200\\n");',
      'execFileSync(process.execPath, ["scripts/scan-artifact.mjs", "--finalize"]);',
    ].join("\n"),
  );
  write("history/index.html", "SYNTHETIC-LEGACY-BUILD-MUST-NOT-PUBLISH");
  // A dangling link also proves that packaging won't traverse the old archive.
  fs.symlinkSync(
    "absent-real-data-forbidden",
    path.join(directory, "history/data.js"),
  );
  return directory;
}

function build(
  directory,
  profile,
  outputRoot = path.join(directory, "output"),
) {
  return execFileSync(process.execPath, ["scripts/build-pages.mjs", profile], {
    cwd: directory,
    env: {
      ...process.env,
      GITHUB_SHA: commit,
      PAGES_BUILD_OUTPUT_ROOT: outputRoot,
    },
    encoding: "utf8",
  });
}

test("both compatibility build profiles publish only the verified React tree", (t) => {
  const directory = fixture(t);
  const published = [];
  for (const profile of ["development", "release"]) {
    assert.match(build(directory, profile), new RegExp(`React .* ${profile}`));
    const output = path.join(directory, "output", profile);
    const files = verifyReactOnlyArtifact(output);
    assert.equal(
      files.some(({ relative }) => relative === "assets/site-fixture.js"),
      true,
    );
    assert.equal(fs.existsSync(path.join(output, "data.js")), false);
    const html = fs.readFileSync(path.join(output, "index.html"), "utf8");
    assert.match(html, /id="root"/);
    assert.doesNotMatch(html, /SYNTHETIC-LEGACY-BUILD-MUST-NOT-PUBLISH/);
    const marker = fs.readFileSync(
      path.join(output, "RELEASE-ARTIFACT-APPROVAL.txt"),
      "utf8",
    );
    assert.match(marker, /^production-approval=not-granted$/m);
    published.push(
      fs.readFileSync(path.join(output, "BUILD-MANIFEST.txt"), "utf8"),
    );
  }
  assert.equal(published[0], published[1]);
  build(directory, "release");
  assert.equal(
    fs.readFileSync(
      path.join(directory, "output/release/BUILD-MANIFEST.txt"),
      "utf8",
    ),
    published[1],
  );
});

test("root packaging fails closed on an unverified artifact", (t) => {
  const directory = fixture(t);
  fs.appendFileSync(
    path.join(directory, "frontend/fixture-build.mjs"),
    '\nfs.writeFileSync("dist/assets/site-fixture.js", "CHANGED AFTER MANIFEST");\n',
  );
  const result = spawnSync(
    process.execPath,
    ["scripts/build-pages.mjs", "release"],
    {
      cwd: directory,
      env: {
        ...process.env,
        GITHUB_SHA: commit,
        PAGES_BUILD_OUTPUT_ROOT: path.join(directory, "output"),
      },
      encoding: "utf8",
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /does not match current output hashes/);
  assert.equal(fs.existsSync(path.join(directory, "output", "release")), false);
});

test("Pages handles historical paths without a blanket API rewrite", () => {
  const redirects = fs
    .readFileSync(path.join(root, "frontend/public/_redirects"), "utf8")
    .split("\n")
    .filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const expected = {
    "index.html": "/ 200",
    "login.html": "/ 200",
    "admin.html": "/ 200",
    "submit.html": "/ 200",
    "editorial.html": "/ 200",
    "contribute.html": "/ 200",
    "guide.html": "/ 200",
    "joinus.html": "/ 200",
    "account.html": "/account 308",
    "disclaimer.html": "/principle 301",
  };
  for (const [file, target] of Object.entries(expected)) {
    for (const prefix of ["/", "/history/"]) {
      assert.ok(redirects.includes(`${prefix}${file} ${target}`), file);
    }
  }
  assert.ok(redirects.includes("/history / 200"));
  assert.ok(redirects.includes("/history/ / 200"));
  assert.equal(redirects.length, Object.keys(expected).length * 2 + 2);
});

test("React-only packaging rejects even successfully manifested legacy files", (t) => {
  const directory = fixture(t);
  const buildPath = path.join(directory, "frontend/fixture-build.mjs");
  const original = fs.readFileSync(buildPath, "utf8");
  for (const filename of [
    "data.js",
    "auth.js",
    "login.js",
    "account.js",
    "submit.js",
    "admin.html",
    "history/login.html",
    "js/core/main.js",
    "css/login.css",
  ]) {
    const additions = [
      `fs.mkdirSync(${JSON.stringify(path.dirname("dist/" + filename))}, { recursive: true });`,
      `fs.writeFileSync(${JSON.stringify("dist/" + filename)}, "Synthetic legacy data");`,
    ].join("\n");
    fs.writeFileSync(
      buildPath,
      original.replace(
        "execFileSync(process.execPath",
        additions + "\nexecFileSync(process.execPath",
      ),
    );
    const result = spawnSync(
      process.execPath,
      ["scripts/build-pages.mjs", "release"],
      {
        cwd: directory,
        env: {
          ...process.env,
          GITHUB_SHA: commit,
          PAGES_BUILD_OUTPUT_ROOT: path.join(directory, "output"),
        },
        encoding: "utf8",
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /legacy frontend artifact is forbidden/);
    assert.equal(
      fs.existsSync(path.join(directory, "output", "release")),
      false,
    );
    fs.rmSync(path.join(directory, "frontend/dist"), {
      recursive: true,
      force: true,
    });
  }
});

test("staged release must match the checked React build even if both verify independently", (t) => {
  const directory = fixture(t);
  build(directory, "development");
  const fixtureBuild = path.join(directory, "frontend/fixture-build.mjs");
  fs.writeFileSync(
    fixtureBuild,
    fs
      .readFileSync(fixtureBuild, "utf8")
      .replace("export {};", "export const different = true;"),
  );
  build(directory, "release");
  const original = path.join(directory, "output/development");
  const staged = path.join(directory, "output/release");
  assert.doesNotThrow(() => verifyReactOnlyArtifact(original));
  assert.doesNotThrow(() => verifyReactOnlyArtifact(staged));
  assert.throws(
    () => assertSameReactArtifact(original, staged),
    /must match the React build byte-for-byte/,
  );
  assert.doesNotThrow(() =>
    assertSameReactArtifact(path.join(directory, "frontend/dist"), staged),
  );
});
