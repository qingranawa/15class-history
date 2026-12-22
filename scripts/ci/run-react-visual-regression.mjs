import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontend = path.join(root, "frontend");
const visual = path.join(root, "scripts/ci/compare-react-visual.mjs");
const reviewedBaseline = "1e683f8115e61322626e9aa77bf2064f31d35244";
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "react-ci-visual-"));
const sessions = [];
function command(program, args, options = {}) {
  execFileSync(program, args, { cwd: root, stdio: "inherit", ...options });
}
async function serve(directory) {
  const byProject = createRequire(path.join(directory, "package.json"));
  const { preview } = await import(pathToFileURL(byProject.resolve("vite")));
  const server = await preview({
    root: directory,
    configFile: path.join(directory, "vite.config.ts"),
    preview: { host: "127.0.0.1", port: 0, strictPort: true, open: false },
  });
  sessions.push(server);
  const info = server.httpServer.address();
  assert.equal(typeof info, "object");
  assert.ok(info?.port);
  return `http://127.0.0.1:${info.port}`;
}
try {
  // Archive only the reviewed React frontend. Never materialize legacy records.
  const archive = path.join(temp, "baseline.tar");
  command("git", [
    "archive",
    "--format=tar",
    "--output",
    archive,
    reviewedBaseline,
    "frontend",
  ]);
  command("tar", ["-xf", archive, "-C", temp]);
  await fs.rm(archive);
  const baseline = path.join(temp, "frontend");
  command("npm", ["ci", "--prefix", baseline, "--no-audit", "--no-fund"]);
  command("npm", ["--prefix", baseline, "run", "build:pages:deployment"], {
    env: { ...process.env, GITHUB_SHA: reviewedBaseline },
  });
  command(process.execPath, [
    path.join(frontend, "scripts/check-react-only-artifact.mjs"),
  ]);
  const [before, after] = await Promise.all([serve(baseline), serve(frontend)]);
  const status = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [visual], {
      cwd: root,
      env: {
        ...process.env,
        VISUAL_BASELINE_URL: before,
        VISUAL_CANDIDATE_URL: after,
      },
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  process.exitCode = status;
} finally {
  await Promise.all(
    sessions.map(
      (server) => new Promise((resolve) => server.httpServer.close(resolve)),
    ),
  );
  await fs.rm(temp, { recursive: true, force: true });
}
