import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanPublicArtifact } from "../scripts/public-artifact.mjs";

test("historical artifact scanner accepts a synthetic public archive, never the original source", () => {
  const temporaryRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "15class-artifact-fixture-"),
  );
  try {
    const sample = (start, count) =>
      Array.from({ length: count }, (_, offset) => ({
        id: start + offset,
        title: `仅用于公开制品扫描的虚构样本 ${start + offset}`,
        accessLevel: 0,
        access_level: 0,
        status: (start + offset) % 2 ? "approved" : "published",
      }));
    fs.writeFileSync(
      path.join(temporaryRoot, "data.js"),
      [
        `var historyData = ${JSON.stringify({ records: sample(1, 8) })};`,
        `var extraHistory = ${JSON.stringify({ records: sample(9, 4) })};`,
        `var dramaHistory = ${JSON.stringify({ records: sample(13, 4) })};`,
      ].join("\n"),
    );
    const result = scanPublicArtifact(temporaryRoot);
    assert.equal(result.dataArchivePresent, true);
    assert.equal(result.recordCount, 16);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("Pages artifact scan rejects import material and non-public records", () => {
  const temporaryRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "15class-public-artifact-"),
  );
  try {
    fs.writeFileSync(
      path.join(temporaryRoot, "data.js"),
      "var historyData={records:[{id:1,accessLevel:0}]};var extraHistory={records:[]};var dramaHistory={records:[]};",
    );
    assert.equal(scanPublicArtifact(temporaryRoot).recordCount, 1);
    fs.writeFileSync(
      path.join(temporaryRoot, "roster-import.csv"),
      "synthetic-only",
    );
    assert.throws(
      () => scanPublicArtifact(temporaryRoot),
      /private migration, roster, credential, and import/,
    );
    fs.unlinkSync(path.join(temporaryRoot, "roster-import.csv"));
    fs.writeFileSync(
      path.join(temporaryRoot, "data.js"),
      "var historyData={records:[{id:1,accessLevel:2}]};var extraHistory={records:[]};var dramaHistory={records:[]};",
    );
    assert.throws(
      () => scanPublicArtifact(temporaryRoot),
      /public legacy records cannot carry a restricted level/,
    );
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("Pages artifact scan accepts the archive after verified removal", () => {
  const temporaryRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "15class-empty-public-artifact-"),
  );
  try {
    assert.equal(scanPublicArtifact(temporaryRoot).recordCount, 0);
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
