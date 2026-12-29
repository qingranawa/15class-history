import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";

const registrations = [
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
const approvals = registrations.map(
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
  if (record.schemaVersion === 2) {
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
    assert.ok(
      scene.historicalChangedPercent > 2,
      "reference not justified by original historical difference",
    );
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
  if (record.schemaVersion === 2) {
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
  return true;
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
  const superseded = new Set(
    matching.map(({ supersedes }) => supersedes).filter(Boolean),
  );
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
