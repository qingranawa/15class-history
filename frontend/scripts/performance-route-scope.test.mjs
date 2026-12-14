import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeViteBuild } from "./performance-graph.mjs";

test("already-loaded shell imports do not turn sibling routes into nested downloads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phase4-route-scope-"));
  try {
    fs.mkdirSync(path.join(root, ".vite"));
    fs.writeFileSync(path.join(root, "index.html"), '<script type="module" src="/app.js"></script>');
    for (const entry of ["app", "archive", "editorial", "reader", "preview"]) {
      fs.writeFileSync(path.join(root, entry + ".js"), entry);
    }
    fs.writeFileSync(path.join(root, ".vite/manifest.json"), JSON.stringify({
      "index.html": { file: "app.js", isEntry: true, src: "index.html", dynamicImports: ["archive", "editorial"] },
      archive: { file: "archive.js", imports: ["index.html"], dynamicImports: ["reader"] },
      editorial: { file: "editorial.js", imports: ["index.html"], dynamicImports: ["preview"] },
      reader: { file: "reader.js", imports: ["archive"] },
      preview: { file: "preview.js", imports: ["editorial"] },
    }));
    const routes = analyzeViteBuild(root).dynamicRoutes;
    assert.deepEqual(routes.map(({ path: lineage }) => lineage), [
      ["archive"], ["archive", "reader"], ["editorial"], ["editorial", "preview"],
    ]);
    assert.deepEqual(routes[1].files, ["archive.js", "reader.js"]);
    assert.deepEqual(routes[3].files, ["editorial.js", "preview.js"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
