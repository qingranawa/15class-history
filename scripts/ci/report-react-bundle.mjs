import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeViteBuild } from "../../frontend/scripts/performance-graph.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dist = path.join(root, "frontend", "dist");
const graph = analyzeViteBuild(dist);
const files = graph.artifactFiles
  .map((file) => {
    const bytes = readFileSync(path.join(dist, file));
    return {
      file,
      rawBytes: bytes.length,
      gzipBytes: gzipSync(bytes, { level: 9 }).length,
      brotliBytes: brotliCompressSync(bytes).length,
    };
  })
  .sort((a, b) => b.rawBytes - a.rawBytes);
const byFile = new Map(files.map((file) => [file.file, file]));
const routes = graph.dynamicRoutes
  .map((route) => ({
    path: route.path,
    rawBytes: route.files.reduce(
      (total, file) => total + byFile.get(file).rawBytes,
      0,
    ),
  }))
  .sort((a, b) => b.rawBytes - a.rawBytes);
console.log(
  JSON.stringify(
    {
      sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
      }).trim(),
      totalRawBytes: files.reduce((total, file) => total + file.rawBytes, 0),
      files,
      largestRoutes: routes.slice(0, 10),
    },
    null,
    2,
  ),
);
