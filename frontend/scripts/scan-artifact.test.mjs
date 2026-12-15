import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  scanArtifactDirectory,
  verifyFinalizedArtifact,
} from "./scan-artifact.mjs";

function withArtifact(callback) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "15class-react-artifact-"),
  );
  fs.writeFileSync(
    path.join(root, "index.html"),
    "<!doctype html><title>Foundation</title>",
  );
  fs.mkdirSync(path.join(root, "assets"));
  fs.writeFileSync(
    path.join(root, "assets", "entry.js"),
    "export const ready = true;",
  );
  try {
    callback(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("scanner inspects nested JavaScript and calculates a file inventory", () => {
  withArtifact((root) => {
    const files = scanArtifactDirectory(root);
    assert.deepEqual(
      files.map((file) => file.relative),
      ["assets/entry.js", "index.html"],
    );
    assert.ok(files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256)));
  });
});

test("scanner catches sensitive canaries in entry, dynamic chunk, and source-map files", () => {
  for (const relative of [
    "assets/entry.js",
    "assets/lazy-chunk.js",
    "assets/lazy-chunk.js.map",
  ]) {
    withArtifact((root) => {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        `const marker = "REACT_PRIVATE_ARTIFACT_CANARY_${relative.replaceAll(/[^a-z]/gi, "_")}";`,
      );
      assert.throws(
        () => scanArtifactDirectory(root),
        /private synthetic canary/,
      );
    });
  }
});

test("scanner rejects a clean public source map in a production artifact", () => {
  withArtifact((root) => {
    fs.writeFileSync(
      path.join(root, "assets", "entry.js.map"),
      JSON.stringify({ sources: ["src/main.tsx"], mappings: "" }),
    );
    assert.throws(
      () => scanArtifactDirectory(root),
      /production source maps are disabled/,
    );
  });
});

test("scanner rejects serialized roster fields and restricted access values", () => {
  for (const content of [
    '{"rosterExamNo":"0000000000"}',
    '{"access_level":2}',
  ]) {
    withArtifact((root) => {
      fs.writeFileSync(
        path.join(root, "assets", "entry.js"),
        `const record = ${content};`,
      );
      assert.throws(
        () => scanArtifactDirectory(root),
        /roster value|restricted access level data/,
      );
    });
  }
});

test("scanner includes the Vite dependency manifest and applies sensitive-data checks to it", () => {
  withArtifact((root) => {
    const viteManifest = path.join(root, ".vite", "manifest.json");
    fs.mkdirSync(path.dirname(viteManifest), { recursive: true });
    fs.writeFileSync(
      viteManifest,
      JSON.stringify({
        "index.html": { file: "assets/entry.js", isEntry: true },
      }),
    );
    assert.ok(
      scanArtifactDirectory(root).some(
        (file) => file.relative === ".vite/manifest.json",
      ),
    );
    fs.writeFileSync(
      viteManifest,
      '{"credential":{"api_key":"sensitive-value"}}',
    );
    assert.throws(() => scanArtifactDirectory(root), /credential assignment/);
  });
});

test("manifest verification detects any output mutation", () => {
  withArtifact((root) => {
    const files = scanArtifactDirectory(root);
    const manifest = [
      "profile=react-release",
      ...files.map((file) => `${file.sha256}  ${file.relative}`),
      "",
    ].join("\n");
    fs.writeFileSync(path.join(root, "BUILD-MANIFEST.txt"), manifest);
    const digest = createHash("sha256").update(manifest).digest("hex");
    fs.writeFileSync(
      path.join(root, "RELEASE-ARTIFACT-APPROVAL.txt"),
      [
        "profile=react-release",
        "source-commit=0000000000000000000000000000000000000000",
        "source-maps=disabled",
        "private-data-scan=passed",
        `manifest-sha256=${digest}`,
        "production-approval=not-granted",
        "",
      ].join("\n"),
    );
    assert.doesNotThrow(() => verifyFinalizedArtifact(root));
    fs.appendFileSync(path.join(root, "assets", "entry.js"), "\n// changed");
    assert.throws(
      () => verifyFinalizedArtifact(root),
      /BUILD-MANIFEST\.txt does not match current output hashes/,
    );
  });
});
