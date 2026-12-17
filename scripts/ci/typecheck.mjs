#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const frontendPackagePath = "frontend/package.json";
if (!existsSync("frontend/tsconfig.json") || !existsSync(frontendPackagePath)) {
  process.stdout.write(
    "Type Check: not applicable (the tracked application is JavaScript; no TypeScript project exists).\n",
  );
  process.exit(0);
}
const manifest = JSON.parse(readFileSync(frontendPackagePath, "utf8"));
if (!manifest.scripts?.typecheck) {
  process.stderr.write(
    "TypeScript project exists but frontend/package.json has no typecheck script.\n",
  );
  process.exit(1);
}
const result = spawnSync("npm", ["run", "typecheck", "--prefix", "frontend"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
