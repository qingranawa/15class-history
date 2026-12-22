import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyReactOnlyArtifact } from "../frontend/scripts/check-react-only-artifact.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = process.argv[2];
assert.ok(
  ["development", "release"].includes(profile),
  "usage: node scripts/build-pages.mjs development|release",
);

// Retain the historical local/CI output paths, not the historical runtime.
// Both profiles use the same strict Vite build and privacy gate.
const source = path.join(root, "frontend", "dist");
const outputBase = path.resolve(
  process.env.PAGES_BUILD_OUTPUT_ROOT || path.join(root, "dist"),
);
fs.mkdirSync(outputBase, { recursive: true });
const output = path.join(fs.realpathSync(outputBase), profile);
assert.ok(
  !output.startsWith(`${source}${path.sep}`) &&
    !source.startsWith(`${output}${path.sep}`) &&
    source !== output,
  "Pages staging path must not overlap the React build output",
);
const current = fs.lstatSync(output, { throwIfNoEntry: false });
assert.ok(
  !current || current.isDirectory(),
  `Refusing to replace a non-directory output: ${path.relative(root, output)}`,
);

execFileSync("npm", ["--prefix", "frontend", "run", "build"], {
  cwd: root,
  stdio: "inherit",
});
verifyReactOnlyArtifact(source);

const temporary = fs.mkdtempSync(
  path.join(path.dirname(output), `.react-${profile}-`),
);
try {
  fs.cpSync(source, temporary, { recursive: true, dereference: false });
  const files = verifyReactOnlyArtifact(temporary);
  fs.rmSync(output, { recursive: true, force: true });
  fs.renameSync(temporary, output);
  process.stdout.write(
    `Built React Pages ${profile} artifact: ${path.relative(root, output)} (${files.length} verified files)\n`,
  );
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
