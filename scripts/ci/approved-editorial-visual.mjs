import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

const registrations = [
  {
    name: "editorial-pr81-hosted-chromium-light-desktop-recheck",
    keys: ["editorial-1440x900-light"],
    audit:
      "editorial-pr81-hosted-chromium-light-desktop-recheck/comparison-report.json.raw",
  },
  {
    name: "editorial-pr81-hosted-firefox-recapture",
    keys: ["editorial-390x900-dark"],
    audit: "editorial-pr81-hosted-firefox-recapture/comparison-report.json.raw",
  },
  {
    name: "admin-pr81-hosted-chromium-l2",
    keys: [
      "admin-320x900-light",
      "admin-320x900-dark",
      "admin-375x900-light",
      "admin-375x900-dark",
      "admin-390x900-light",
      "admin-390x900-dark",
      "admin-430x900-light",
      "admin-430x900-dark",
      "admin-768x900-light",
      "admin-768x900-dark",
    ],
    audit: "admin-pr81-hosted-chromium-l2/comparison-report.json.raw",
  },
  {
    name: "editorial-pr81-hosted-chromium-l2",
    keys: [
      "editorial-320x900-light",
      "editorial-320x900-dark",
      "editorial-375x900-light",
      "editorial-375x900-dark",
      "editorial-390x900-light",
      "editorial-390x900-dark",
      "editorial-430x900-light",
      "editorial-430x900-dark",
      "editorial-768x900-light",
      "editorial-768x900-dark",
      "editorial-1440x900-dark",
    ],
    audit: "editorial-pr81-hosted-chromium-l2/comparison-report.json.raw",
  },
  {
    name: "admin-pr81-hosted-firefox-l2",
    keys: [
      "admin-320x900-light",
      "admin-320x900-dark",
      "admin-375x900-light",
      "admin-375x900-dark",
      "admin-390x900-light",
      "admin-390x900-dark",
      "admin-430x900-light",
      "admin-430x900-dark",
      "admin-768x900-light",
      "admin-768x900-dark",
    ],
    audit: "admin-pr81-hosted-firefox-l2/comparison-report.json.raw",
  },
  {
    name: "editorial-pr81-hosted-firefox-l2",
    keys: [
      "editorial-320x900-light",
      "editorial-320x900-dark",
      "editorial-375x900-light",
      "editorial-375x900-dark",
      "editorial-390x900-light",
      "editorial-430x900-light",
      "editorial-430x900-dark",
      "editorial-768x900-light",
      "editorial-768x900-dark",
    ],
    audit: "editorial-pr81-hosted-firefox-l2/comparison-report.json.raw",
  },
  {
    name: "admin-pr81-hosted-webkit-l2",
    keys: [
      "admin-320x900-light",
      "admin-320x900-dark",
      "admin-375x900-light",
      "admin-375x900-dark",
      "admin-390x900-light",
      "admin-390x900-dark",
      "admin-430x900-light",
      "admin-430x900-dark",
      "admin-768x900-light",
      "admin-768x900-dark",
    ],
    audit: "admin-pr81-hosted-webkit-l2/comparison-report.json.raw",
  },
  {
    name: "editorial-pr81-hosted-webkit-l2",
    keys: [
      "editorial-320x900-light",
      "editorial-320x900-dark",
      "editorial-375x900-light",
      "editorial-375x900-dark",
      "editorial-390x900-light",
      "editorial-390x900-dark",
      "editorial-430x900-light",
      "editorial-430x900-dark",
      "editorial-768x900-light",
      "editorial-768x900-dark",
    ],
    audit: "editorial-pr81-hosted-webkit-l2/comparison-report.json.raw",
  },
  {
    name: "admin-pr81-pinned-full-l2",
    keys: [
      "admin-360x900-light",
      "admin-360x900-dark",
      "admin-430x900-light",
      "admin-430x900-dark",
      "admin-1024x900-light",
      "admin-1024x900-dark",
    ],
    audit: "admin-pr81-pinned-full-l2/comparison-report.json.raw",
  },
  {
    name: "editorial-pr81-pinned-full-l2",
    keys: [
      "editorial-360x900-light",
      "editorial-360x900-dark",
      "editorial-430x900-light",
      "editorial-430x900-dark",
      "editorial-1024x900-light",
      "editorial-1024x900-dark",
    ],
    audit: "editorial-pr81-pinned-full-l2/comparison-report.json.raw",
  },
  {
    name: "admin-pr81-pinned-mobile-tablet",
    keys: [320, 390, 768].flatMap((width) =>
      ["light", "dark"].map((theme) => `admin-${width}x900-${theme}`),
    ),
    audit: "admin-editorial-pr81-ci-review-audit.json.raw",
  },
  {
    name: "editorial-pr81-pinned-mobile-tablet",
    widths: [320, 390, 768],
    audit: "admin-editorial-pr81-ci-review-audit.json.raw",
    supersedes: "editorial-pr49",
  },
  { name: "editorial-pr49", widths: [320, 390, 768] },
  {
    name: "editorial-pr49-matrix-diagnostic",
    widths: [320, 390, 768],
    audit: "editorial-pr49-diagnostic-review-audit.json.raw",
  },
  {
    name: "editorial-pr49-firefox",
    widths: [320, 375, 390, 430, 768],
    audit: "editorial-pr49-l2-review-audit.json.raw",
  },
  {
    name: "editorial-pr49-webkit",
    widths: [320, 375, 390, 430, 768],
    audit: "editorial-pr49-l2-review-audit.json.raw",
  },
  {
    name: "editorial-pr49-matrix",
    widths: [375, 430],
    audit: "editorial-pr49-l2-review-audit.json.raw",
  },
  {
    name: "editorial-pr66-chromium-dark-desktop",
    keys: ["editorial-1440x900-dark"],
    audit: "editorial-pr66-chromium-dark-desktop-review-audit.json.raw",
  },
  {
    name: "editorial-e9-chromium-light-desktop",
    keys: ["editorial-1440x900-light"],
    audit: "editorial-e9-chromium-light-desktop-review-audit.json.raw",
  },
  {
    name: "editorial-pr49-full",
    widths: [360, 430, 1024],
    audit: "editorial-pr49-l2-review-audit.json.raw",
  },
];
export const approvals = registrations.map(
  ({ name, widths, keys, audit, supersedes }) => {
    const directory = new URL(
      "../../tests/fixtures/visual-reviewed/" + name + "/",
      import.meta.url,
    );
    const record = JSON.parse(
      readFileSync(new URL("approval.json", directory), "utf8"),
    );
    assert.deepEqual(
      Object.keys(record.scenes).sort(),
      (
        keys ??
        widths.flatMap((width) =>
          ["dark", "light"].map(
            (theme) => "editorial-" + width + "x900-" + theme,
          ),
        )
      ).sort(),
      "unexpected reviewed scene registration",
    );
    return { name, directory, record, audit, supersedes };
  },
);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const pinnedImage =
  "node:24.15.0-trixie-slim@sha256:291be77873bc04731968cacf82f0fcef17cee8cf200c6b6951e2bcab41560eb7";
const validKey = /^(editorial|admin)-(\d+)x900-(light|dark)$/;
const historicalByRoute = {
  "/editorial?embedded=1": "1e683f8115e61322626e9aa77bf2064f31d35244",
  "/admin": "87613ad3a3560213bf2ab974abf8c421f254baa6",
};
const exactHash = /^[0-9a-f]{64}$/;

export function validateApproval(record) {
  assert.match(record.sourceCommit, /^[0-9a-f]{40}$/);
  assert.match(record.sourceTree, /^[0-9a-f]{40}$/);
  assert.ok(Number.isSafeInteger(record.runId) && record.runId > 0);
  assert.ok(Number.isSafeInteger(record.artifactId) && record.artifactId > 0);
  assert.match(record.officialArtifactDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(
    Number.isSafeInteger(record.officialArtifactSizeBytes) &&
      record.officialArtifactSizeBytes > 0,
  );
  if ([2, 3].includes(record.schemaVersion)) {
    assert.ok(Number.isSafeInteger(record.jobId) && record.jobId > 0);
    assert.match(record.reviewAuditSha256, exactHash);
    assert.match(record.renderedSourceCommit, /^[0-9a-f]{40}$/);
    assert.equal(
      record.renderedSourceTree,
      record.sourceTree,
      "rendered CI tree must equal permanent approved source tree",
    );
  } else {
    assert.equal(record.schemaVersion, 1);
    assert.match(record.reviewEvidenceZipSha256, exactHash);
  }
  if (record.schemaVersion === 3) {
    assert.match(record.comparisonReportSha256, exactHash);
    assert.match(record.officialArtifactMetadataSha256, exactHash);
    assert.ok(typeof record.review === "string" && record.review.trim());
    assert.doesNotMatch(record.review, /^DRAFT\b/);
  }
  assert.ok(["chromium", "firefox", "webkit"].includes(record.engine));
  assert.ok(record.browserVersion);
  assert.ok(Object.hasOwn(historicalByRoute, record.route));
  assert.equal(record.role, "Chairperson");
  assert.equal(record.historicalBaseline, historicalByRoute[record.route]);
  const context = record.context;
  assert.equal(context.platform, "linux");
  assert.equal(context.architecture, "x64");
  assert.ok(
    context.osRelease.ID &&
      context.osRelease.VERSION_ID &&
      context.osRelease.VERSION_CODENAME,
  );
  if (context.profile === "pinned-node-trixie-container") {
    assert.equal(context.configuredContainerImage, pinnedImage);
    assert.deepEqual(context.osRelease, {
      ID: "debian",
      VERSION_ID: "13",
      VERSION_CODENAME: "trixie",
    });
    assert.equal(record.engine, "chromium");
  } else {
    assert.equal(context.profile, "ubuntu-hosted-runner");
    assert.equal(context.configuredContainerImage, null);
    assert.equal(context.osRelease.ID, "ubuntu");
    assert.ok(context.runnerImage && context.runnerImageVersion);
  }
  assert.ok(Object.keys(record.scenes).length);
  for (const [key, scene] of Object.entries(record.scenes)) {
    const match = key.match(validKey);
    assert.ok(match, "unapproved route/scene key");
    assert.equal(match[1], record.route === "/admin" ? "admin" : "editorial");
    assert.deepEqual(
      [scene.width, scene.height, scene.theme],
      [Number(match[2]), 900, match[3]],
    );
    for (const value of [
      scene.historicalBeforePngSha256,
      scene.historicalBeforeRgbaSha256,
      scene.approvedAfterPngSha256,
      scene.approvedAfterRgbaSha256,
    ])
      assert.match(value, exactHash);
    if (scene.referenceFailureSha256 !== undefined)
      assert.match(scene.referenceFailureSha256, exactHash);
    if (record.schemaVersion === 3) {
      assert.match(scene.comparisonDiffPngSha256, exactHash);
      assert.ok(
        Number.isFinite(scene.historicalChangedPercent) &&
          scene.historicalChangedPercent >= 0 &&
          scene.historicalChangedPercent <= 100,
      );
      assert.ok(
        Number.isFinite(scene.previousReferenceChangedPercent) &&
          scene.previousReferenceChangedPercent > 2 &&
          scene.previousReferenceChangedPercent <= 100,
      );
      if (scene.previousReference) {
        const previous = scene.previousReference;
        assert.match(previous.registration, /^[a-z0-9-]+$/);
        assert.match(previous.sourceCommit, /^[0-9a-f]{40}$/);
        assert.match(previous.approvedAfterPngSha256, exactHash);
        assert.match(previous.approvedAfterRgbaSha256, exactHash);
        assert.match(previous.capturedPngSha256, exactHash);
      } else {
        assert.equal(
          scene.previousReferenceChangedPercent,
          scene.historicalChangedPercent,
        );
        assert.ok(scene.historicalChangedPercent > 2);
      }
    } else {
      assert.equal(scene.previousReference, undefined);
      assert.ok(
        scene.historicalChangedPercent > 2,
        "reference not justified by original historical difference",
      );
    }
  }
}

for (const { record, audit, directory, supersedes } of approvals) {
  if (supersedes) {
    const prior = approvals.find(({ name }) => name === supersedes)?.record;
    assert.ok(prior, "unknown superseded scene registration");
    assert.deepEqual(
      Object.keys(record.scenes).sort(),
      Object.keys(prior.scenes).sort(),
    );
    assert.equal(record.route, prior.route);
    assert.equal(record.role, prior.role);
    assert.equal(record.engine, prior.engine);
    assert.equal(record.browserVersion, prior.browserVersion);
    assert.ok(matchesRenderContext(prior.context, record.context));
    assert.equal(record.historicalBaseline, prior.historicalBaseline);
  }
  validateApproval(record);
  if ([2, 3].includes(record.schemaVersion)) {
    for (const [key, scene] of Object.entries(record.scenes)) {
      if (scene.referenceFailureSha256)
        assert.equal(
          digest(
            readFileSync(
              new URL(key + "-reference-failure.json.raw", directory),
            ),
          ),
          scene.referenceFailureSha256,
          "reference failure evidence byte hash mismatch",
        );
    }
    assert.ok(audit, "review audit bytes are required");
    assert.equal(
      digest(
        readFileSync(
          new URL(
            "../../tests/fixtures/visual-reviewed/" + audit,
            import.meta.url,
          ),
        ),
      ),
      record.reviewAuditSha256,
      "review audit byte hash mismatch",
    );
  }
  if (record.schemaVersion === 3) {
    assert.equal(
      supersedes,
      undefined,
      "new approvals must supersede scene-by-scene",
    );
    verifyRegisteredComparison({ record, directory }, approvals);
  }
}

export function matchesRenderContext(expected, actual) {
  if (!actual) return false;
  const identity = (context) => ({
    profile: context.profile,
    configuredContainerImage: context.configuredContainerImage,
    osRelease: context.osRelease,
    platform: context.platform,
    architecture: context.architecture,
    ...(expected.profile === "ubuntu-hosted-runner"
      ? {
          runnerImage: context.runnerImage,
          runnerImageVersion: context.runnerImageVersion,
        }
      : {}),
  });
  try {
    assert.deepEqual(identity(expected), identity(actual));
    return true;
  } catch {
    return false;
  }
}

export function approvalSourceIsAncestor(cwd, approval = approvals[0].record) {
  const git = (args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const head = git(["rev-parse", "HEAD"]);
  if (head === approval.sourceCommit) return false;
  const check = spawnSync(
    "git",
    ["merge-base", "--is-ancestor", approval.sourceCommit, head],
    { cwd, encoding: "utf8" },
  );
  // Governance-only branches do not include the approved business commit.
  if (check.status !== 0) return false;
  assert.equal(
    git(["rev-parse", approval.sourceCommit + "^{tree}"]),
    approval.sourceTree,
    "approved source tree changed",
  );
  if (approval.schemaVersion === 3) {
    for (const previous of Object.values(approval.scenes)
      .map((scene) => scene.previousReference)
      .filter(Boolean)) {
      assert.notEqual(previous.sourceCommit, approval.sourceCommit);
      const checkPrior = spawnSync(
        "git",
        [
          "merge-base",
          "--is-ancestor",
          previous.sourceCommit,
          approval.sourceCommit,
        ],
        { cwd, encoding: "utf8" },
      );
      assert.equal(
        checkPrior.status,
        0,
        "predecessor must be a strict source ancestor",
      );
    }
  }
  return true;
}

// An exact scene may replace only the explicitly named predecessor. Legacy
// group-wide registrations retain their earlier, already-approved behavior.
export function supersededRegistrations(matching, key) {
  const superseded = new Set(
    matching.map(({ supersedes }) => supersedes).filter(Boolean),
  );
  for (const item of matching) {
    const previous = item.record.scenes[key]?.previousReference;
    if (!previous) continue;
    const prior = matching.find(({ name }) => name === previous.registration);
    assert.ok(prior, "scene predecessor not eligible");
    verifyPreviousRegistration(item.record, key, prior, previous);
    superseded.add(prior.name);
  }
  return superseded;
}

export function verifyPreviousRegistration(record, key, prior, previous) {
  assert.ok(
    prior && prior.name === previous.registration,
    "unknown scene predecessor",
  );
  const reference = prior.record;
  const priorScene = reference.scenes[key];
  const scene = record.scenes[key];
  assert.ok(
    priorScene && scene,
    "replacement must match exact registered scene",
  );
  for (const field of [
    "route",
    "role",
    "engine",
    "browserVersion",
    "historicalBaseline",
  ])
    assert.equal(
      record[field],
      reference[field],
      "predecessor " + field + " mismatch",
    );
  assert.ok(
    matchesRenderContext(reference.context, record.context),
    "predecessor render context mismatch",
  );
  assert.equal(
    previous.sourceCommit,
    reference.sourceCommit,
    "predecessor source mismatch",
  );
  assert.notEqual(record.sourceCommit, reference.sourceCommit);
  for (const field of [
    "width",
    "height",
    "theme",
    "historicalBeforeRgbaSha256",
  ])
    assert.equal(
      scene[field],
      priorScene[field],
      "predecessor scene " + field + " mismatch",
    );
  for (const field of ["approvedAfterPngSha256", "approvedAfterRgbaSha256"])
    assert.equal(
      previous[field],
      priorScene[field],
      "predecessor " + field + " mismatch",
    );
  return priorScene;
}

export function verifyRegisteredComparison({ record, directory }, registry) {
  if (record.officialArtifactMetadataSha256) {
    const metadataBytes = readFileSync(
      new URL("official-artifact.json.raw", directory),
    );
    assert.equal(digest(metadataBytes), record.officialArtifactMetadataSha256);
    const metadata = JSON.parse(metadataBytes);
    assert.equal(metadata.id, record.artifactId);
    assert.equal(metadata.digest, record.officialArtifactDigest);
    assert.equal(metadata.size_in_bytes, record.officialArtifactSizeBytes);
    assert.equal(metadata.workflow_run.id, record.runId);
    assert.equal(metadata.workflow_run.head_sha, record.sourceCommit);
  }
  const reportBytes = readFileSync(
    new URL("comparison-report.json.raw", directory),
  );
  assert.equal(digest(reportBytes), record.comparisonReportSha256);
  const report = JSON.parse(reportBytes);
  assert.equal(report.pixelThreshold, 0.1);
  assert.equal(report.maxChangedPercent, 2);
  assert.equal(report.injectedDefect, false);
  assert.deepEqual(report.captureFailures, []);
  assert.equal(report.browser, record.browserVersion);
  assert.equal(report.renderContext.engine, record.engine);
  assert.equal(report.renderContext.browserVersion, record.browserVersion);
  assert.equal(report.renderContext.sourceCommit, record.renderedSourceCommit);
  assert.equal(report.renderContext.sourceTree, record.renderedSourceTree);
  assert.ok(matchesRenderContext(record.context, report.renderContext));
  for (const [key, scene] of Object.entries(record.scenes)) {
    const entries = report.comparisons.filter((entry) => entry.key === key);
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.equal(entry.baselineCommit, record.historicalBaseline);
    assert.equal(entry.percent, scene.previousReferenceChangedPercent);
    assert.equal(
      entry.historicalPercent ?? entry.percent,
      scene.historicalChangedPercent,
    );
    assert.ok(
      report.failures.includes(key + ": " + entry.percent.toFixed(4) + "%"),
    );
    const read = (suffix) =>
      readFileSync(new URL(key + "-" + suffix + ".png", directory));
    const before = read("before");
    assert.equal(digest(before), scene.historicalBeforePngSha256);
    const beforeImage = PNG.sync.read(before);
    assert.deepEqual(
      [beforeImage.width, beforeImage.height],
      [scene.width, scene.height],
    );
    assert.equal(digest(beforeImage.data), scene.historicalBeforeRgbaSha256);
    const after = verifiedApprovedImage(scene, read("after"));
    const compare = (image, diff = null) =>
      pixelmatch(image.data, after.data, diff, scene.width, scene.height, {
        threshold: 0.1,
      });
    const historical = compare(beforeImage);
    assert.equal(historical, entry.historicalChanged ?? entry.changed);
    assert.equal(
      (historical / (scene.width * scene.height)) * 100,
      scene.historicalChangedPercent,
    );
    let reference = beforeImage;
    if (scene.previousReference) {
      const previous = scene.previousReference;
      const prior = registry.find(({ name }) => name === previous.registration);
      const priorScene = verifyPreviousRegistration(
        record,
        key,
        prior,
        previous,
      );
      assert.equal(entry.approvedSourceCommit, previous.sourceCommit);
      assert.equal(
        entry.approvedAfterPngSha256,
        previous.approvedAfterPngSha256,
      );
      reference = verifiedApprovedImage(
        priorScene,
        readFileSync(new URL(key + "-after.png", prior.directory)),
      );
      const captured = read("previous");
      assert.equal(digest(captured), previous.capturedPngSha256);
      const capturedImage = PNG.sync.read(captured);
      assert.deepEqual(
        [capturedImage.width, capturedImage.height],
        [scene.width, scene.height],
      );
      assert.equal(
        digest(capturedImage.data),
        previous.approvedAfterRgbaSha256,
      );
    } else {
      assert.equal(entry.approvedSourceCommit, undefined);
      assert.equal(entry.approvedAfterPngSha256, undefined);
      assert.equal(entry.historicalPercent, undefined);
    }
    const diff = new PNG({ width: scene.width, height: scene.height });
    const changed = compare(reference, diff.data);
    assert.equal(changed, entry.changed);
    assert.equal(
      (changed / (scene.width * scene.height)) * 100,
      scene.previousReferenceChangedPercent,
    );
    const diffBytes = read("diff");
    assert.equal(digest(diffBytes), scene.comparisonDiffPngSha256);
    const actualDiff = PNG.sync.read(diffBytes);
    assert.deepEqual(
      [actualDiff.width, actualDiff.height],
      [scene.width, scene.height],
    );
    assert.equal(digest(actualDiff.data), digest(diff.data));
  }
}

export function approvedSceneReference({
  key,
  width,
  height,
  theme,
  route,
  role,
  engine,
  browserVersion,
  baselineCommit,
  before,
  approvedSourceCommits,
  context,
  injecting = false,
}) {
  if (injecting) return null;
  const matching = approvals.filter(
    ({ record }) =>
      Object.hasOwn(record.scenes, key) &&
      record.engine === engine &&
      record.browserVersion === browserVersion &&
      matchesRenderContext(record.context, context) &&
      approvedSourceCommits.has(record.sourceCommit),
  );
  // A new approval may supersede only its explicitly registered predecessor,
  // and only while both exact scene/environment approvals are eligible.
  const superseded = supersededRegistrations(matching, key);
  const eligible = matching.filter(({ name }) => !superseded.has(name));
  assert.ok(eligible.length <= 1, "ambiguous approved scene");
  if (!eligible.length) return null;
  const { record: approval, directory } = eligible[0];
  assert.equal(route, approval.route, "approved route mismatch");
  assert.equal(role, approval.role, "approved role mismatch");
  assert.equal(baselineCommit, approval.historicalBaseline);
  const scene = approval.scenes[key];
  assert.deepEqual(
    [width, height, theme],
    [scene.width, scene.height, scene.theme],
  );
  assert.deepEqual([before.width, before.height], [width, height]);
  assert.equal(
    digest(before.data),
    scene.historicalBeforeRgbaSha256,
    "historical baseline pixel hash mismatch",
  );
  const image = verifiedApprovedImage(
    scene,
    readFileSync(new URL(key + "-after.png", directory)),
  );
  return {
    image,
    sourceCommit: approval.sourceCommit,
    approvedAfterPngSha256: scene.approvedAfterPngSha256,
  };
}

export function verifiedApprovedImage(scene, bytes) {
  assert.equal(
    digest(bytes),
    scene.approvedAfterPngSha256,
    "approved PNG hash mismatch",
  );
  const image = PNG.sync.read(bytes);
  assert.deepEqual([image.width, image.height], [scene.width, scene.height]);
  assert.equal(
    digest(image.data),
    scene.approvedAfterRgbaSha256,
    "approved PNG pixel hash mismatch",
  );
  return image;
}

export function verifiedCandidateAncestry(cwd, candidateApproval) {
  const ancestors = new Set(
    approvals
      .filter(({ record }) => approvalSourceIsAncestor(cwd, record))
      .map(({ record }) => record.sourceCommit),
  );
  if (!ancestors.size) return ancestors;
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
  const lines = candidateApproval.split(/\r?\n/);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + head],
    "candidate artifact source must match actual Git HEAD",
  );
  assert.deepEqual(
    lines.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
  );
  return ancestors;
}
