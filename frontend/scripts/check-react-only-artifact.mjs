import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyFinalizedArtifact } from "./scan-artifact.mjs";

// Supplemental architecture gate. The original frozen artifact scanner and
// performance-validation inputs remain unchanged.
export function verifyReactOnlyArtifact(directory) {
  const files = verifyFinalizedArtifact(directory);
  const legacyPaths = files
    .map(({ relative }) => relative)
    .filter((relative) => {
      const basename = path.basename(relative);
      return (
        /^data\.js$/i.test(basename) ||
        /^(?:auth|login|account|submit)\.js$/i.test(relative) ||
        /^(?:history|js|css)\//i.test(relative) ||
        (/\.html$/i.test(basename) && relative !== "index.html")
      );
    });
  assert.deepEqual(legacyPaths, [], "legacy frontend artifact is forbidden");
  return files;
}

export function assertSameReactArtifact(source, staged) {
  const identity = (directory) =>
    verifyReactOnlyArtifact(directory).map(({ relative, sha256 }) => [
      relative,
      sha256,
    ]);
  assert.deepEqual(
    identity(staged),
    identity(source),
    "staged Pages artifact must match the React build byte-for-byte",
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const files = verifyReactOnlyArtifact();
  process.stdout.write(
    `Single React frontend verified (${files.length} files)\n`,
  );
}
