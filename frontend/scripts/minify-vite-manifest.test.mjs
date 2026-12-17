import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { minifyViteManifest } from "./minify-vite-manifest.mjs";

test("manifest minification preserves Vite graph data and removes formatting", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vite-manifest-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "manifest.json");
  const manifest = {
    "src/routes/account.tsx": {
      file: "assets/AccountPage.js",
      imports: ["_shared.js"],
      dynamicImports: [],
    },
    "_shared.js": { file: "assets/shared.js" },
  };
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2));

  minifyViteManifest(file);

  const result = fs.readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(result), manifest);
  assert.equal(result, JSON.stringify(manifest) + "\n");
});
