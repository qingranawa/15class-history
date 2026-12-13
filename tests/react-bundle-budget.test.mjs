import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkReactBundleBudget } from "../scripts/ci/react-bundle-budget.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "react-budget-"));
  const frontend = path.join(root, "frontend");
  fs.mkdirSync(path.join(frontend, "dist", "assets"), { recursive: true });
  fs.writeFileSync(path.join(frontend, "package.json"), '{"private":true}');
  fs.writeFileSync(
    path.join(frontend, "performance-budget.json"),
    JSON.stringify({
      artifactDirectory: "dist",
      maxTotalBytes: 100,
      maxSingleAssetBytes: 70,
      extensions: [".js", ".css", ".html"],
    }),
  );
  return root;
}

test("React bundle budget measures only in-tree production assets", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "index.html"),
    "x".repeat(10),
  );
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "assets", "app.js"),
    "x".repeat(60),
  );

  assert.equal(checkReactBundleBudget(root).totalBytes, 70);
});

test("React bundle budget rejects a single oversized asset", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "assets", "app.js"),
    "x".repeat(71),
  );

  assert.throws(() => checkReactBundleBudget(root), /exceeds 70 bytes/);
});

test("React bundle budget rejects artifact paths outside frontend", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const budgetPath = path.join(root, "frontend", "performance-budget.json");
  fs.writeFileSync(
    budgetPath,
    JSON.stringify({
      artifactDirectory: "../dist",
      maxTotalBytes: 100,
      maxSingleAssetBytes: 100,
    }),
  );

  assert.throws(
    () => checkReactBundleBudget(root),
    /must stay inside frontend/,
  );
});

test("React bundle budget is not applicable before the foundation exists", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "react-budget-empty-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.equal(checkReactBundleBudget(root).applicable, false);
});
