import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  isolatedArchiveNpmEnv,
  reviewedBaselines,
  visualPages,
  verifyBaselineProvenance,
} from "./visual-reviewed-baselines.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontend = path.join(root, "frontend");
const visual = path.join(root, "scripts/ci/compare-react-visual.mjs");
const pages = visualPages(process.env.VISUAL_PAGES);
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
  // One immutable archive per selected baseline commit, with only its React frontend.
  // No arbitrary ref or current PR commit can become a reviewed baseline.
  const archives = {};
  for (const commit of new Set(pages.map((page) => reviewedBaselines[page]))) {
    command("git", ["merge-base", "--is-ancestor", commit, "HEAD"]);
    const directory = path.join(temp, commit);
    await fs.mkdir(directory);
    const archive = path.join(directory, "baseline.tar");
    command("git", [
      "archive",
      "--format=tar",
      "--output",
      archive,
      commit,
      "frontend",
    ]);
    command("tar", ["-xf", archive, "-C", directory]);
    await fs.rm(archive);
    const baseline = path.join(directory, "frontend");
    const archiveEnv = isolatedArchiveNpmEnv(process.env);
    command("npm", ["ci", "--include=dev", "--no-audit", "--no-fund"], {
      cwd: baseline,
      env: archiveEnv,
    });
    command("npm", ["run", "build:pages:deployment"], {
      cwd: baseline,
      env: { ...archiveEnv, GITHUB_SHA: commit },
    });
    verifyBaselineProvenance(
      await fs.readFile(
        path.join(baseline, "dist", "RELEASE-ARTIFACT-APPROVAL.txt"),
        "utf8",
      ),
      commit,
    );
    archives[commit] = baseline;
  }
  command(process.execPath, [
    path.join(frontend, "scripts/check-react-only-artifact.mjs"),
  ]);
  // Vite preview may set NODE_ENV=production; build every archive before serving.
  const origins = {};
  for (const [commit, baseline] of Object.entries(archives))
    origins[commit] = await serve(baseline);
  const after = await serve(frontend);
  const output =
    process.env.HISTORY_SCREENSHOT_DIR ||
    (process.env.CI
      ? path.join(root, "visual-regression-artifacts")
      : path.join(os.tmpdir(), "history-react-visual"));
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(
    path.join(output, "reviewed-baseline-provenance.json"),
    JSON.stringify(
      {
        reviewedBaselines: Object.fromEntries(
          pages.map((page) => [page, reviewedBaselines[page]]),
        ),
        verification: "archived-frontend-build-and-source-commit",
        browserComparisonRecordedSeparately: true,
      },
      null,
      2,
    ) + "\n",
  );
  const status = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [visual], {
      cwd: root,
      env: {
        ...process.env,
        VISUAL_BASELINE_ORIGINS: JSON.stringify(origins),
        HISTORY_SCREENSHOT_DIR: output,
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
