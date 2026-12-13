import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeViteBuild } from "./performance-graph.mjs";

function createBuildFixture() {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "react-performance-graph-"),
  );
  const files = {
    "index.html":
      '<!doctype html><link rel="stylesheet" href="/assets/app.css"><body style="background-image: url(\'/assets/inline-bg.webp\')"><img srcset="data:image/svg+xml,%3Csvg%3E 0.5x, /assets/small.webp 1x, /assets/large.webp 2x"><script type="module" src="/assets/entry.js"></script>',
    ".vite/manifest.json": JSON.stringify({
      "index.html": {
        file: "assets/entry.js",
        src: "index.html",
        isEntry: true,
        imports: ["chunks/shared.js"],
        dynamicImports: ["routes/records.js"],
        css: ["assets/app.css"],
        assets: ["assets/logo.svg"],
      },
      "chunks/shared.js": {
        file: "assets/shared.js",
        imports: ["chunks/static-leaf.js"],
        css: ["assets/shared.css"],
        assets: ["assets/font.woff2"],
      },
      "chunks/static-leaf.js": { file: "assets/static-leaf.js" },
      "routes/records.js": {
        file: "assets/records.js",
        imports: ["chunks/shared.js", "routes/record-detail.js"],
        css: ["assets/records.css"],
        assets: ["assets/record-cover.webp"],
      },
      "routes/record-detail.js": {
        file: "assets/record-detail.js",
        imports: ["chunks/detail-shared.js"],
        dynamicImports: ["routes/history.js"],
      },
      "chunks/detail-shared.js": { file: "assets/detail-shared.js" },
      "routes/history.js": {
        file: "assets/history.js",
        css: ["assets/history.css"],
      },
    }),
    "assets/entry.js": "entry",
    "assets/shared.js": "shared",
    "assets/static-leaf.js": "leaf",
    "assets/records.js": "records",
    "assets/record-detail.js": "detail",
    "assets/detail-shared.js": "detail shared",
    "assets/history.js": "history",
    "assets/app.css":
      'app css; .hero { background-image: url("./background.webp?v=1"); }',
    "assets/shared.css": "shared css",
    "assets/records.css":
      "records css; .record { background-image: url('./record-texture.webp'); }",
    "assets/history.css": "history css",
    "assets/logo.svg": "<svg />",
    "assets/font.woff2": "font",
    "assets/record-cover.webp": "cover",
    "assets/background.webp": "background",
    "assets/inline-bg.webp": "inline background",
    "assets/small.webp": "small",
    "assets/large.webp": "large",
    "assets/record-texture.webp": "record texture",
  };
  for (const [file, content] of Object.entries(files)) {
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content);
  }
  return root;
}

test("initial budget includes transitive static imports, CSS, and assets", () => {
  const root = createBuildFixture();
  try {
    const graph = analyzeViteBuild(root);
    assert.deepEqual(graph.initialJavaScriptFiles, [
      "assets/entry.js",
      "assets/shared.js",
      "assets/static-leaf.js",
    ]);
    assert.deepEqual(graph.initialCssFiles, [
      "assets/app.css",
      "assets/shared.css",
    ]);
    assert.deepEqual(graph.initialOtherAssetFiles, [
      "assets/background.webp",
      "assets/font.woff2",
      "assets/inline-bg.webp",
      "assets/large.webp",
      "assets/logo.svg",
      "assets/small.webp",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("dynamic route budgets include its static dependency closure and nested route entries", () => {
  const root = createBuildFixture();
  try {
    const graph = analyzeViteBuild(root);
    assert.deepEqual(graph.dynamicRoutes, [
      {
        entry: "routes/records.js",
        path: ["routes/records.js"],
        files: [
          "assets/detail-shared.js",
          "assets/record-cover.webp",
          "assets/record-detail.js",
          "assets/record-texture.webp",
          "assets/records.css",
          "assets/records.js",
        ],
      },
      {
        entry: "routes/history.js",
        path: ["routes/records.js", "routes/history.js"],
        files: [
          "assets/detail-shared.js",
          "assets/history.css",
          "assets/history.js",
          "assets/record-cover.webp",
          "assets/record-detail.js",
          "assets/record-texture.webp",
          "assets/records.css",
          "assets/records.js",
        ],
      },
    ]);
    assert.deepEqual(graph.dynamicJavaScriptFiles, [
      "assets/detail-shared.js",
      "assets/history.js",
      "assets/record-detail.js",
      "assets/records.js",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("unreferenced JavaScript remains visible for the budget checker to fail closed", () => {
  const root = createBuildFixture();
  try {
    fs.writeFileSync(path.join(root, "assets/orphan.js"), "orphan");
    const graph = analyzeViteBuild(root);
    assert.deepEqual(graph.unreferencedJavaScriptFiles, ["assets/orphan.js"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
