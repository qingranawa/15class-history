// Local candidate preparation only. Never registers a reference or changes
// approved fixtures. Promotion requires independent, scene-specific approval,
// raw ZIP integrity, exact explicit registration, and ordinary signed review.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import {
  approvals,
  matchesRenderContext,
  supersededRegistrations,
  verifyRegisteredComparison,
} from "./approved-editorial-visual.mjs";
import { reviewedBaselines } from "./visual-reviewed-baselines.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const exactHash = /^[0-9a-f]{64}$/;
const exactCommit = /^[0-9a-f]{40}$/;
const git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const isAncestor = (before, after, cwd) =>
  before !== after &&
  spawnSync("git", ["merge-base", "--is-ancestor", before, after], { cwd })
    .status === 0;

// The caller supplies the reviewed keys, explicitly naming the expected prior
// registry (or null for a scene that previously used its historical baseline).
// No inference from the list of CI failures is accepted as user approval.
export function prepareVisualReferenceDraft(config, cwd = process.cwd()) {
  const {
    sourceCommit,
    artifactZip,
    artifactMetadata,
    artifactDirectory,
    outputDirectory,
    runId,
    jobId,
    artifactId,
    officialArtifactDigest,
    officialArtifactSizeBytes,
    scenes,
  } = config;
  assert.match(sourceCommit, exactCommit);
  assert.ok(scenes && typeof scenes === "object" && !Array.isArray(scenes));
  const keys = Object.keys(scenes);
  assert.ok(keys.length);
  const routes = new Set(keys.map((key) => key.split("-")[0]));
  assert.equal(
    routes.size,
    1,
    "admin and editorial must be registered separately",
  );
  const kind = [...routes][0];
  assert.ok(["admin", "editorial"].includes(kind));
  const route = kind === "admin" ? "/admin" : "/editorial?embedded=1";
  const role = "Chairperson";
  const target = resolve(outputDirectory);
  const fixtureRoot = resolve(cwd, "tests/fixtures/visual-reviewed");
  assert.ok(
    target !== fixtureRoot && !target.startsWith(fixtureRoot + "/"),
    "draft must remain outside approved fixtures",
  );
  // In inspect mode, extracted CI evidence can be checked without claiming
  // the official ZIP was verified. Its draft is deliberately nonpromotable.
  const verifiedZip = Boolean(artifactZip);
  let read;
  let metadataBytes;
  if (verifiedZip) {
    for (const id of [runId, jobId, artifactId, officialArtifactSizeBytes])
      assert.ok(Number.isSafeInteger(id) && id > 0);
    assert.match(officialArtifactDigest, /^sha256:[0-9a-f]{64}$/);
    metadataBytes = readFileSync(artifactMetadata);
    const metadata = JSON.parse(metadataBytes);
    assert.equal(metadata.id, artifactId);
    assert.equal(metadata.digest, officialArtifactDigest);
    assert.equal(metadata.size_in_bytes, officialArtifactSizeBytes);
    assert.equal(metadata.workflow_run.id, runId);
    assert.equal(metadata.workflow_run.head_sha, sourceCommit);
    const zipBytes = readFileSync(artifactZip);
    assert.equal(
      zipBytes.length,
      officialArtifactSizeBytes,
      "official ZIP size mismatch",
    );
    assert.equal(
      "sha256:" + sha(zipBytes),
      officialArtifactDigest,
      "official ZIP SHA mismatch",
    );
    const entries = execFileSync("unzip", ["-Z1", artifactZip], {
      encoding: "utf8",
    }).split(/\r?\n/);
    const reportEntries = entries.filter((name) =>
      name.endsWith("/react-visual-comparison.json"),
    );
    assert.equal(reportEntries.length, 1, "ambiguous artifact report");
    const directory = reportEntries[0].slice(
      0,
      -"react-visual-comparison.json".length,
    );
    read = (name) => {
      const member = directory + name;
      assert.equal(
        entries.filter((entry) => entry === member).length,
        1,
        "missing or duplicate archive member " + member,
      );
      return execFileSync("unzip", ["-p", artifactZip, member], {
        maxBuffer: 32 * 1024 * 1024,
      });
    };
  } else {
    assert.equal(
      config.inspectOnly,
      true,
      "official raw ZIP required for promotable candidate",
    );
    read = (name) => readFileSync(resolve(artifactDirectory, name));
  }
  const reportBytes = read("react-visual-comparison.json");
  const report = JSON.parse(reportBytes);
  assert.equal(report.pixelThreshold, 0.1);
  assert.equal(report.maxChangedPercent, 2);
  assert.equal(report.injectedDefect, false);
  assert.deepEqual(report.captureFailures, []);
  assert.deepEqual(report.reviewedBaselines, reviewedBaselines);
  const { renderContext: context } = report;
  assert.match(context.sourceCommit, exactCommit);
  assert.match(context.sourceTree, exactCommit);
  assert.equal(report.browser, context.browserVersion);
  const sourceTree = git(["rev-parse", sourceCommit + "^{tree}"], cwd);
  assert.equal(
    context.sourceTree,
    sourceTree,
    "rendered report tree differs from permanent canonical source",
  );
  assert.ok(["chromium", "firefox", "webkit"].includes(context.engine));
  if (
    spawnSync("git", ["cat-file", "-e", context.sourceCommit + "^{commit}"], {
      cwd,
    }).status === 0
  )
    assert.equal(
      git(["rev-parse", context.sourceCommit + "^{tree}"], cwd),
      sourceTree,
    );
  const record = {
    schemaVersion: 3,
    sourceCommit,
    sourceTree,
    renderedSourceCommit: context.sourceCommit,
    renderedSourceTree: context.sourceTree,
    runId,
    jobId,
    artifactId,
    officialArtifactDigest,
    officialArtifactSizeBytes,
    ...(metadataBytes
      ? { officialArtifactMetadataSha256: sha(metadataBytes) }
      : {}),
    reviewAuditSha256: sha(reportBytes),
    comparisonReportSha256: sha(reportBytes),
    review:
      "DRAFT — no new approval; " +
      (verifiedZip ? "raw ZIP verified" : "raw ZIP not verified; inspect only"),
    route,
    role,
    engine: context.engine,
    browserVersion: context.browserVersion,
    context,
    historicalBaseline: reviewedBaselines[kind],
    scenes: {},
  };
  // Never overwrite an earlier draft. Staging all original bytes allows the
  // verifier to recalculate both comparisons independently of the CI JSON.
  mkdirSync(target);
  writeFileSync(resolve(target, "comparison-report.json.raw"), reportBytes);
  if (metadataBytes)
    writeFileSync(resolve(target, "official-artifact.json.raw"), metadataBytes);
  for (const key of keys) {
    const match = key.match(/^(admin|editorial)-(\d+)x900-(light|dark)$/);
    assert.ok(match && match[1] === kind, "invalid exact scene key");
    const [width, height, theme] = [Number(match[2]), 900, match[3]];
    const entries = report.comparisons.filter((entry) => entry.key === key);
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.equal(entry.baselineCommit, record.historicalBaseline);
    assert.ok(
      entry.percent > 2 &&
        report.failures.includes(key + ": " + entry.percent.toFixed(4) + "%"),
    );
    const candidates = approvals.filter(
      ({ record: prior }) =>
        Object.hasOwn(prior.scenes, key) &&
        prior.route === route &&
        prior.role === role &&
        prior.engine === context.engine &&
        prior.browserVersion === context.browserVersion &&
        prior.historicalBaseline === record.historicalBaseline &&
        matchesRenderContext(prior.context, context) &&
        isAncestor(prior.sourceCommit, sourceCommit, cwd),
    );
    const superseded = supersededRegistrations(candidates, key);
    const eligible = candidates.filter(({ name }) => !superseded.has(name));
    assert.ok(eligible.length <= 1, "ambiguous prior scene");
    const old = eligible[0];
    assert.equal(
      old?.name ?? null,
      scenes[key],
      "scene predecessor differs from explicit review scope",
    );
    const files = Object.fromEntries(
      ["before", "after", "diff"].map((suffix) => [
        suffix,
        read(key + "-" + suffix + ".png"),
      ]),
    );
    const imageHash = (bytes) => {
      const image = PNG.sync.read(bytes);
      assert.deepEqual([image.width, image.height], [width, height]);
      return sha(image.data);
    };
    const scene = {
      width,
      height,
      theme,
      historicalBeforePngSha256: sha(files.before),
      historicalBeforeRgbaSha256: imageHash(files.before),
      approvedAfterPngSha256: sha(files.after),
      approvedAfterRgbaSha256: imageHash(files.after),
      comparisonDiffPngSha256: sha(files.diff),
      historicalChangedPercent: entry.historicalPercent ?? entry.percent,
      previousReferenceChangedPercent: entry.percent,
    };
    if (old) {
      const oldScene = old.record.scenes[key];
      files.previous = read(key + "-approved.png");
      assert.equal(entry.approvedSourceCommit, old.record.sourceCommit);
      assert.equal(
        entry.approvedAfterPngSha256,
        oldScene.approvedAfterPngSha256,
      );
      assert.equal(imageHash(files.previous), oldScene.approvedAfterRgbaSha256);
      scene.previousReference = {
        registration: old.name,
        sourceCommit: old.record.sourceCommit,
        approvedAfterPngSha256: oldScene.approvedAfterPngSha256,
        approvedAfterRgbaSha256: oldScene.approvedAfterRgbaSha256,
        capturedPngSha256: sha(files.previous),
      };
    }
    for (const [suffix, bytes] of Object.entries(files))
      writeFileSync(resolve(target, key + "-" + suffix + ".png"), bytes);
    record.scenes[key] = scene;
  }
  verifyRegisteredComparison(
    { record, directory: pathToFileURL(target + "/") },
    approvals,
  );
  writeFileSync(
    resolve(target, "approval.candidate.json"),
    JSON.stringify(record, null, 2) + "\n",
  );
  return { verifiedZip, outputDirectory: target, record };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  assert.equal(process.argv.length, 3, "supply exact JSON configuration path");
  const draft = prepareVisualReferenceDraft(
    JSON.parse(readFileSync(process.argv[2])),
  );
  console.log(
    JSON.stringify({
      status: "draft-not-approved",
      verifiedZip: draft.verifiedZip,
      scenes: Object.keys(draft.record.scenes),
      outputDirectory: draft.outputDirectory,
    }),
  );
}
