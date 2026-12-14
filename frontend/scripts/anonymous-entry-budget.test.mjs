import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { analyzeViteBuild } from "./performance-graph.mjs";

test("anonymous entry preserves the pre-session JavaScript ceiling", () => {
  const output = new URL("../dist/", import.meta.url);
  const graph = analyzeViteBuild(fileURLToPath(output));
  const bytes = graph.initialJavaScriptFiles.reduce(
    (total, path) => total + statSync(new URL(path, output)).size,
    0,
  );
  assert.ok(bytes <= 344_553, `Anonymous entry is ${bytes} B (ceiling: 344553 B)`);
});
