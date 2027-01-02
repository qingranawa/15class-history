import { gzipSync, brotliCompressSync } from "node:zlib";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, relative, sep } from "node:path";
import { verifyFinalizedArtifact } from "./scan-artifact.mjs";

const root = new URL("../../", import.meta.url);
const frontend = new URL("../", import.meta.url);
const dist = new URL("../dist/", import.meta.url);
const candidateFile = new URL(
  "../performance-business-budget.candidate.json",
  import.meta.url,
);
const historyFiles = [
  "frontend/performance-budget.json",
  "frontend/scripts/check-performance-budget.mjs",
  "frontend/scripts/performance-graph.mjs",
  "frontend/scripts/scan-artifact.mjs",
  "docs/qa/react-foundation-performance-baseline.json",
  "docs/qa/react-foundation-performance-baseline.md",
];
const businessMetrics = [
  "initialCssRawBytes",
  "initialCssGzipBytes",
  "initialCssBrotliBytes",
  "largestAsyncChunkRawBytes",
  "largestAsyncChunkGzipBytes",
  "largestAsyncChunkBrotliBytes",
  "largestDynamicRouteRawBytes",
  "largestDynamicRouteGzipBytes",
  "largestDynamicRouteBrotliBytes",
  "totalOutputBytes",
];
const sessionEntry = "src/session/session-manager.ts";
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const sameKeys = (obj, keys, label) =>
  assert.deepEqual(Object.keys(obj).sort(), [...keys].sort(), label);
const gitBlob = (bytes) =>
  createHash("sha1")
    .update("blob " + bytes.byteLength + "\0")
    .update(bytes)
    .digest("hex");

const reviewedEditorialPath = [
  "src/routes/admin.tsx",
  "src/features/admin/AdminPage.tsx",
  "src/features/editorial/EditorialEntry.tsx",
  "src/features/editorial/RecordWorkspace.tsx",
  "src/features/editorial/RecordComposerForm.tsx",
];
const samePath = (left, right) =>
  JSON.stringify(left) === JSON.stringify(right);
const reviewedGzipMetric = "largestDynamicRouteGzipBytes";
const reviewedBrotliMetric = "largestDynamicRouteBrotliBytes";

const sdkPath = "node_modules/@simplewebauthn/browser/esm/index.js";
const sdkPackage = "node_modules/@simplewebauthn/browser";
// Vite records paths from the project root. Accept only the exact installed
// lockfile-pinned ESM entry and its equivalent resolved symlink path.
export function normalizeReviewedRoute(path) {
  const location = fileURLToPath(frontend);
  const pkg = readJson(new URL(sdkPackage + "/package.json", frontend));
  const locked = readJson(new URL("package-lock.json", frontend)).packages[
    sdkPackage
  ];
  assert.equal(pkg.name, "@simplewebauthn/browser");
  assert.equal(pkg.version, "14.2.0");
  assert.equal(locked.version, pkg.version);
  assert.equal(pkg.exports["."].import, "./esm/index.js");
  const installed = realpathSync(resolve(location, sdkPath));
  assert.equal(
    installed,
    realpathSync(fileURLToPath(import.meta.resolve("@simplewebauthn/browser"))),
  );
  const actualPath = relative(location, installed).split(sep).join("/");
  return path.map((node) =>
    node === actualPath || node === sdkPath ? sdkPath : node,
  );
}
const reviewedPublicationRoutes = [
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordComposerForm.tsx",
    ],
    observed: {
      largestDynamicRouteGzipBytes: 134772,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135000,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
    ],
    observed: {
      largestDynamicRouteGzipBytes: 135082,
      largestDynamicRouteBrotliBytes: 118357,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135250,
      largestDynamicRouteBrotliBytes: 118500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    observed: {
      largestDynamicRouteGzipBytes: 138358,
      largestDynamicRouteBrotliBytes: 121071,
    },
    limits: {
      largestDynamicRouteGzipBytes: 138500,
      largestDynamicRouteBrotliBytes: 121250,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    observed: {
      largestDynamicRouteRawBytes: 401115,
      largestDynamicRouteGzipBytes: 142070,
      largestDynamicRouteBrotliBytes: 124264,
    },
    limits: {
      largestDynamicRouteRawBytes: 401250,
      largestDynamicRouteGzipBytes: 142250,
      largestDynamicRouteBrotliBytes: 124500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    observed: {
      largestDynamicRouteGzipBytes: 136571,
      largestDynamicRouteBrotliBytes: 119530,
    },
    limits: {
      largestDynamicRouteGzipBytes: 136750,
      largestDynamicRouteBrotliBytes: 119750,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    observed: {
      largestDynamicRouteRawBytes: 396928,
      largestDynamicRouteGzipBytes: 140283,
      largestDynamicRouteBrotliBytes: 122723,
    },
    limits: {
      largestDynamicRouteRawBytes: 397150,
      largestDynamicRouteGzipBytes: 140500,
      largestDynamicRouteBrotliBytes: 122950,
    },
  },
  {
    path: [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicEditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    observed: {
      largestDynamicRouteGzipBytes: 136685,
      largestDynamicRouteBrotliBytes: 119493,
    },
    limits: {
      largestDynamicRouteGzipBytes: 136900,
      largestDynamicRouteBrotliBytes: 119700,
    },
  },
];
function validatePublicationRevision(config) {
  const revision = config.reviewedPublicationRouteHeadroom;
  sameKeys(
    revision,
    ["baseCommit", "measuredPatchSha256", "scope", "routes"],
    "unexpected publication route revision",
  );
  assert.equal(revision.baseCommit, "28139af52e423243228b9ba5f45c91c25f1e37a9");
  assert.equal(
    revision.measuredPatchSha256,
    "75c4ae3137f4a897c8a4d969c594be2bf2346ace16850c51c8aa951a47ba324a",
  );
  assert.deepEqual(
    revision.routes,
    reviewedPublicationRoutes,
    "unreviewed publication route or metric",
  );
  // Rights-owner read-only delivery approved a later global raw ceiling. Keep
  // the earlier authentication route approvals anchored to their 394000 base.
  const rightsOwner = config.reviewedRightsOwnerRouteHeadroomRevision;
  assert.deepEqual(rightsOwner, {
    recordedAt: "2027-01-01T21:49:58+08:00",
    approvalSource:
      "User-authorized narrowly scoped headroom adjustment coordinated by project lead on 2027-01-01",
    reviewedMain: "d03532d8f8681a2bf212dee66aca633dec69c9b4",
    measuredCandidate:
      "Uncommitted local rights-owner read-only candidate on reviewedMain",
    observedRouteRawBytes: 397595,
    observedRouteGzipBytes: 132660,
    observedRouteBrotliBytes: 116327,
    previousLimits: { largestDynamicRouteRawBytes: 394000 },
    scope:
      "Only non-reader dynamic route raw bytes ceiling increased from 394000 to 398000; gzip, Brotli, all other limits, protected input and security checks unchanged; final joint release must independently pass complete policy.",
  });
  assert.equal(config.nonReaderLimits.largestDynamicRouteRawBytes, 398000);
  return revision.routes;
}

const reviewedRestorationRoutes = [
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 138500,
    },
    observed: {
      largestDynamicRouteGzipBytes: 138541,
    },
    limits: {
      largestDynamicRouteGzipBytes: 138750,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 401250,
      largestDynamicRouteGzipBytes: 142250,
    },
    observed: {
      largestDynamicRouteRawBytes: 401558,
      largestDynamicRouteGzipBytes: 142253,
    },
    limits: {
      largestDynamicRouteRawBytes: 401800,
      largestDynamicRouteGzipBytes: 142500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 136750,
    },
    observed: {
      largestDynamicRouteGzipBytes: 136753,
    },
    limits: {
      largestDynamicRouteGzipBytes: 137000,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 397150,
    },
    observed: {
      largestDynamicRouteRawBytes: 397371,
    },
    limits: {
      largestDynamicRouteRawBytes: 397600,
    },
  },
];
function validateRestorationRevision(config, publicationRoutes) {
  const revision = config.reviewedRoleRestorationHeadroom;
  sameKeys(
    revision,
    ["baseCommit", "measuredPatchSha256", "scope", "routes"],
    "unexpected role restoration budget revision",
  );
  assert.equal(revision.baseCommit, "e14e86c6aaa71bb3b8d035c6bbd8546867817f08");
  assert.equal(
    revision.measuredPatchSha256,
    "0e33f3138c8814eddd551dcd154b7383cd3b919185250fa20a0cd36013de7434",
  );
  assert.deepEqual(
    revision.routes,
    reviewedRestorationRoutes,
    "unreviewed role restoration route or metric",
  );
  for (const route of revision.routes) {
    const previous = publicationRoutes.find((candidate) =>
      samePath(candidate.path, route.path),
    );
    assert.ok(previous, "restoration cannot add a new route");
    for (const [metric, limit] of Object.entries(route.limits)) {
      assert.equal(previous.limits[metric], route.previousLimits[metric]);
      assert.ok(
        route.observed[metric] > route.previousLimits[metric] &&
          limit >= route.observed[metric] &&
          limit - route.observed[metric] <= 250,
      );
    }
  }
  return revision.routes;
}

function priorReviewedRouteLimit(config, path, metric, historical = false) {
  const revision = config.reviewedAuthEditorialCompressionRevision;
  sameKeys(
    revision,
    [
      "path",
      "baseCommit",
      "observedRouteGzipBytes",
      "previousLimit",
      "gzipLimit",
      "observedRouteBrotliBytes",
      "previousBrotliLimit",
      "brotliLimit",
      "scope",
    ],
    "unexpected editorial compression revision",
  );
  assert.deepEqual(
    revision.path,
    reviewedEditorialPath,
    "unreviewed editorial path",
  );
  assert.equal(config.nonReaderLimits[reviewedGzipMetric], 134500);
  assert.equal(revision.previousLimit, 134500);
  assert.equal(revision.observedRouteGzipBytes, 134645);
  assert.equal(revision.gzipLimit, 134750);
  assert.equal(config.nonReaderLimits[reviewedBrotliMetric], 118000);
  assert.equal(revision.previousBrotliLimit, 118000);
  assert.equal(revision.observedRouteBrotliBytes, 118090);
  assert.equal(revision.brotliLimit, 118250);
  const publicationRoutes = validatePublicationRevision(config);
  const restoration = validateRestorationRevision(
    config,
    publicationRoutes,
  ).find((route) => samePath(path, route.path));
  if (restoration && Object.hasOwn(restoration.limits, metric))
    return restoration.limits[metric];
  const publication = publicationRoutes.find((route) =>
    samePath(path, route.path),
  );
  if (publication && Object.hasOwn(publication.limits, metric))
    return publication.limits[metric];
  if (samePath(path, reviewedEditorialPath)) {
    if (metric === reviewedGzipMetric) return revision.gzipLimit;
    if (metric === reviewedBrotliMetric) return revision.brotliLimit;
  }
  if (historical && metric === "largestDynamicRouteRawBytes")
    return config.reviewedRightsOwnerRouteHeadroomRevision.previousLimits[
      metric
    ];
  return config.nonReaderLimits[metric];
}

const reviewedFormalDeletionRoutes = [
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordComposerForm.tsx",
    ],
    previousLimits: {
      largestDynamicRouteBrotliBytes: 118250,
    },
    observed: {
      largestDynamicRouteBrotliBytes: 118259,
    },
    limits: {
      largestDynamicRouteBrotliBytes: 118500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 135250,
      largestDynamicRouteBrotliBytes: 118500,
    },
    observed: {
      largestDynamicRouteGzipBytes: 136015,
      largestDynamicRouteBrotliBytes: 119181,
    },
    limits: {
      largestDynamicRouteGzipBytes: 136200,
      largestDynamicRouteBrotliBytes: 119250,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 138750,
      largestDynamicRouteBrotliBytes: 121250,
    },
    observed: {
      largestDynamicRouteGzipBytes: 139501,
      largestDynamicRouteBrotliBytes: 122027,
    },
    limits: {
      largestDynamicRouteGzipBytes: 139700,
      largestDynamicRouteBrotliBytes: 122250,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 401800,
      largestDynamicRouteGzipBytes: 142500,
      largestDynamicRouteBrotliBytes: 124500,
    },
    observed: {
      largestDynamicRouteRawBytes: 404259,
      largestDynamicRouteGzipBytes: 143118,
      largestDynamicRouteBrotliBytes: 125220,
    },
    limits: {
      largestDynamicRouteRawBytes: 404500,
      largestDynamicRouteGzipBytes: 143250,
      largestDynamicRouteBrotliBytes: 125250,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteGzipBytes: 137279,
      largestDynamicRouteBrotliBytes: 120219,
    },
    limits: {
      largestDynamicRouteGzipBytes: 137450,
      largestDynamicRouteBrotliBytes: 120250,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 394000,
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteRawBytes: 399869,
      largestDynamicRouteGzipBytes: 141009,
      largestDynamicRouteBrotliBytes: 123412,
    },
    limits: {
      largestDynamicRouteRawBytes: 400000,
      largestDynamicRouteGzipBytes: 141200,
      largestDynamicRouteBrotliBytes: 123500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/SectionWorkspace.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteGzipBytes: 135010,
      largestDynamicRouteBrotliBytes: 118282,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135250,
      largestDynamicRouteBrotliBytes: 118500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 137000,
      largestDynamicRouteBrotliBytes: 119750,
    },
    observed: {
      largestDynamicRouteGzipBytes: 137621,
      largestDynamicRouteBrotliBytes: 120483,
    },
    limits: {
      largestDynamicRouteGzipBytes: 137750,
      largestDynamicRouteBrotliBytes: 120500,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 397600,
      largestDynamicRouteGzipBytes: 140500,
      largestDynamicRouteBrotliBytes: 122950,
    },
    observed: {
      largestDynamicRouteRawBytes: 400072,
      largestDynamicRouteGzipBytes: 141333,
      largestDynamicRouteBrotliBytes: 123676,
    },
    limits: {
      largestDynamicRouteRawBytes: 400250,
      largestDynamicRouteGzipBytes: 141500,
      largestDynamicRouteBrotliBytes: 123750,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteGzipBytes: 135504,
      largestDynamicRouteBrotliBytes: 118675,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135700,
      largestDynamicRouteBrotliBytes: 118750,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 394000,
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteRawBytes: 395682,
      largestDynamicRouteGzipBytes: 139136,
      largestDynamicRouteBrotliBytes: 121868,
    },
    limits: {
      largestDynamicRouteRawBytes: 395750,
      largestDynamicRouteGzipBytes: 139250,
      largestDynamicRouteBrotliBytes: 122000,
    },
  },
  {
    path: [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicEditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 136900,
      largestDynamicRouteBrotliBytes: 119700,
    },
    observed: {
      largestDynamicRouteGzipBytes: 137803,
      largestDynamicRouteBrotliBytes: 120475,
    },
    limits: {
      largestDynamicRouteGzipBytes: 137950,
      largestDynamicRouteBrotliBytes: 120500,
    },
  },
  {
    path: [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicEditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 134500,
      largestDynamicRouteBrotliBytes: 118000,
    },
    observed: {
      largestDynamicRouteGzipBytes: 135538,
      largestDynamicRouteBrotliBytes: 118667,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135750,
      largestDynamicRouteBrotliBytes: 118750,
    },
  },
];
function validateFormalDeletionRevision(config) {
  const revision = config.reviewedFormalDeletionHeadroom;
  sameKeys(
    revision,
    ["baseCommit", "measuredPatchSha256", "scope", "routes"],
    "unexpected formal deletion budget revision",
  );
  assert.equal(revision.baseCommit, "6d5e0720d1a0b4dbe2d7ce94e435ffc32fd1107b");
  assert.equal(
    revision.measuredPatchSha256,
    "89b4d0ce7f35cfca4c871aff5900a75b99abd843648c4bd293fe7a9f7e006b7d",
  );
  assert.deepEqual(
    revision.routes,
    reviewedFormalDeletionRoutes,
    "unreviewed formal deletion route or metric",
  );
  return revision.routes;
}
export function beforeMcpAuthorizationRouteLimit(config, path, metric) {
  const deletion = validateFormalDeletionRevision(config).find((route) =>
    samePath(path, route.path),
  );
  const specific = deletion && Object.hasOwn(deletion.limits, metric);
  const previous = priorReviewedRouteLimit(config, path, metric, specific);
  if (specific) {
    assert.equal(previous, deletion.previousLimits[metric]);
    const measured = deletion.observed[metric],
      limit = deletion.limits[metric];
    assert.ok(
      measured > previous && limit >= measured && limit - measured <= 250,
    );
    return limit;
  }
  return previous;
}

const reviewedMcpAuthorizationRoutes = [
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 139700,
    },
    observed: {
      largestDynamicRouteGzipBytes: 139762,
    },
    limits: {
      largestDynamicRouteGzipBytes: 139800,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 404500,
      largestDynamicRouteGzipBytes: 143250,
      largestDynamicRouteBrotliBytes: 125250,
    },
    observed: {
      largestDynamicRouteRawBytes: 404653,
      largestDynamicRouteGzipBytes: 143474,
      largestDynamicRouteBrotliBytes: 125372,
    },
    limits: {
      largestDynamicRouteRawBytes: 404700,
      largestDynamicRouteGzipBytes: 143500,
      largestDynamicRouteBrotliBytes: 125400,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 137450,
      largestDynamicRouteBrotliBytes: 120250,
    },
    observed: {
      largestDynamicRouteGzipBytes: 137530,
      largestDynamicRouteBrotliBytes: 120344,
    },
    limits: {
      largestDynamicRouteGzipBytes: 137550,
      largestDynamicRouteBrotliBytes: 120350,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/EditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 400000,
      largestDynamicRouteGzipBytes: 141200,
      largestDynamicRouteBrotliBytes: 123500,
    },
    observed: {
      largestDynamicRouteRawBytes: 400214,
      largestDynamicRouteGzipBytes: 141242,
      largestDynamicRouteBrotliBytes: 123537,
    },
    limits: {
      largestDynamicRouteRawBytes: 400250,
      largestDynamicRouteGzipBytes: 141250,
      largestDynamicRouteBrotliBytes: 123550,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 137750,
      largestDynamicRouteBrotliBytes: 120500,
    },
    observed: {
      largestDynamicRouteGzipBytes: 137964,
      largestDynamicRouteBrotliBytes: 120661,
    },
    limits: {
      largestDynamicRouteGzipBytes: 138000,
      largestDynamicRouteBrotliBytes: 120700,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 400250,
      largestDynamicRouteGzipBytes: 141500,
      largestDynamicRouteBrotliBytes: 123750,
    },
    observed: {
      largestDynamicRouteRawBytes: 400466,
      largestDynamicRouteGzipBytes: 141676,
      largestDynamicRouteBrotliBytes: 123854,
    },
    limits: {
      largestDynamicRouteRawBytes: 400500,
      largestDynamicRouteGzipBytes: 141700,
      largestDynamicRouteBrotliBytes: 123900,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 135700,
      largestDynamicRouteBrotliBytes: 118750,
    },
    observed: {
      largestDynamicRouteGzipBytes: 135732,
      largestDynamicRouteBrotliBytes: 118826,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135750,
      largestDynamicRouteBrotliBytes: 118850,
    },
  },
  {
    path: [
      "src/routes/admin.tsx",
      "src/features/admin/AdminPage.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteRawBytes: 395750,
      largestDynamicRouteGzipBytes: 139250,
      largestDynamicRouteBrotliBytes: 122000,
    },
    observed: {
      largestDynamicRouteRawBytes: 396027,
      largestDynamicRouteGzipBytes: 139444,
      largestDynamicRouteBrotliBytes: 122019,
    },
    limits: {
      largestDynamicRouteRawBytes: 396050,
      largestDynamicRouteGzipBytes: 139450,
      largestDynamicRouteBrotliBytes: 122050,
    },
  },
  {
    path: [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicEditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationForm.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 137950,
      largestDynamicRouteBrotliBytes: 120500,
    },
    observed: {
      largestDynamicRouteGzipBytes: 138097,
      largestDynamicRouteBrotliBytes: 120574,
    },
    limits: {
      largestDynamicRouteGzipBytes: 138100,
      largestDynamicRouteBrotliBytes: 120600,
    },
  },
  {
    path: [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicEditorialEntry.tsx",
      "src/features/editorial/RecordWorkspace.tsx",
      "src/features/editorial/RecordDetails.tsx",
      "src/features/editorial/PublicationReauth.tsx",
      "node_modules/@simplewebauthn/browser/esm/index.js",
    ],
    previousLimits: {
      largestDynamicRouteGzipBytes: 135750,
    },
    observed: {
      largestDynamicRouteGzipBytes: 135865,
    },
    limits: {
      largestDynamicRouteGzipBytes: 135900,
    },
  },
];
function validateMcpAuthorizationRevision(config) {
  const revision = config.reviewedMcpAuthorizationHeadroom;
  sameKeys(
    revision,
    ["baseCommit", "measuredPatchSha256", "scope", "routes"],
    "unexpected MCP authorization budget revision",
  );
  assert.equal(revision.baseCommit, "36c5ee403b1a24344b8abd134f123041276e4b48");
  assert.equal(
    revision.measuredPatchSha256,
    "85e56978de1935b690db3d50ab53f7e6dcf50da2e2aa999de5049393e57b2817",
  );
  assert.deepEqual(
    revision.routes,
    reviewedMcpAuthorizationRoutes,
    "unreviewed MCP authorization route or metric",
  );
  return revision.routes;
}
export function beforeJointSyncRouteLimit(config, path, metric) {
  const previous = beforeMcpAuthorizationRouteLimit(config, path, metric);
  const revision = validateMcpAuthorizationRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous <= 500 &&
      limit >= measured &&
      limit - measured <= 49 &&
      (limit - previous) / previous < 0.01,
  );
  return limit;
}

const reviewedJointSync = {
  authCommit: "ae60fa7286d75175bf4c006c0d6f0f260b992d6d",
  mainCommit: "82e98160e24d7cad8a29479d814ae5b8bbff7884",
  measuredSourceTree: "0a1b1c32ac0a67345797fc4ebe2b25ed07bd33b7",
  scope:
    "Exact merged existing dynamic path compressed metrics only; Node 24.24.0 actual build; no generic limit change.",
  routes: [
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 139800,
        largestDynamicRouteBrotliBytes: 122250,
      },
      observed: {
        largestDynamicRouteGzipBytes: 139859,
        largestDynamicRouteBrotliBytes: 122289,
      },
      limits: {
        largestDynamicRouteGzipBytes: 139900,
        largestDynamicRouteBrotliBytes: 122300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 143500,
        largestDynamicRouteBrotliBytes: 125400,
      },
      observed: {
        largestDynamicRouteGzipBytes: 143571,
        largestDynamicRouteBrotliBytes: 125482,
      },
      limits: {
        largestDynamicRouteGzipBytes: 143600,
        largestDynamicRouteBrotliBytes: 125500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137550,
        largestDynamicRouteBrotliBytes: 120350,
      },
      observed: {
        largestDynamicRouteGzipBytes: 137676,
        largestDynamicRouteBrotliBytes: 120487,
      },
      limits: {
        largestDynamicRouteGzipBytes: 137700,
        largestDynamicRouteBrotliBytes: 120500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 141250,
        largestDynamicRouteBrotliBytes: 123550,
      },
      observed: {
        largestDynamicRouteGzipBytes: 141388,
        largestDynamicRouteBrotliBytes: 123680,
      },
      limits: {
        largestDynamicRouteGzipBytes: 141400,
        largestDynamicRouteBrotliBytes: 123700,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138000,
        largestDynamicRouteBrotliBytes: 120700,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138060,
        largestDynamicRouteBrotliBytes: 120754,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120800,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 141700,
        largestDynamicRouteBrotliBytes: 123900,
      },
      observed: {
        largestDynamicRouteGzipBytes: 141772,
        largestDynamicRouteBrotliBytes: 123947,
      },
      limits: {
        largestDynamicRouteGzipBytes: 141800,
        largestDynamicRouteBrotliBytes: 123950,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135750,
        largestDynamicRouteBrotliBytes: 118850,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135877,
        largestDynamicRouteBrotliBytes: 118952,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135900,
        largestDynamicRouteBrotliBytes: 119000,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 139450,
        largestDynamicRouteBrotliBytes: 122050,
      },
      observed: {
        largestDynamicRouteGzipBytes: 139589,
        largestDynamicRouteBrotliBytes: 122145,
      },
      limits: {
        largestDynamicRouteGzipBytes: 139600,
        largestDynamicRouteBrotliBytes: 122150,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120600,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138187,
        largestDynamicRouteBrotliBytes: 120699,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138200,
        largestDynamicRouteBrotliBytes: 120700,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135900,
        largestDynamicRouteBrotliBytes: 118750,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136004,
        largestDynamicRouteBrotliBytes: 118897,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136050,
        largestDynamicRouteBrotliBytes: 118900,
      },
    },
  ],
};
function validateJointSyncRevision(config) {
  const revision = config.reviewedJointSyncHeadroom;
  assert.deepEqual(
    revision,
    reviewedJointSync,
    "unreviewed joint sync route or metric",
  );
  return revision.routes;
}
export function beforeVoluntaryPasskeyRouteLimit(config, path, metric) {
  const previous = beforeJointSyncRouteLimit(config, path, metric);
  const revision = validateJointSyncRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous < 200 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.01,
  );
  return limit;
}

const reviewedVoluntaryPasskey = {
  baseCommit: "c822f8191e4679e6dd5e2eb662da9b678eadede5",
  measuredSourceTree: "83bf226a0b5fbd80c890cbc6d7ebe8c957febff8",
  scope:
    "Voluntary passkey recent password confirmation UI; exact existing dynamic paths only; Node 24.24.0 measured, no generic limit change.",
  routes: [
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 139900,
        largestDynamicRouteBrotliBytes: 122300,
      },
      observed: {
        largestDynamicRouteGzipBytes: 139981,
        largestDynamicRouteBrotliBytes: 122436,
      },
      limits: {
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122450,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 404700,
        largestDynamicRouteGzipBytes: 143600,
        largestDynamicRouteBrotliBytes: 125500,
      },
      observed: {
        largestDynamicRouteRawBytes: 404825,
        largestDynamicRouteGzipBytes: 143693,
        largestDynamicRouteBrotliBytes: 125629,
      },
      limits: {
        largestDynamicRouteRawBytes: 404850,
        largestDynamicRouteGzipBytes: 143700,
        largestDynamicRouteBrotliBytes: 125650,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137700,
        largestDynamicRouteBrotliBytes: 120500,
      },
      observed: {
        largestDynamicRouteGzipBytes: 137800,
        largestDynamicRouteBrotliBytes: 120633,
      },
      limits: {
        largestDynamicRouteGzipBytes: 137800,
        largestDynamicRouteBrotliBytes: 120650,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400250,
        largestDynamicRouteGzipBytes: 141400,
        largestDynamicRouteBrotliBytes: 123700,
      },
      observed: {
        largestDynamicRouteRawBytes: 400431,
        largestDynamicRouteGzipBytes: 141512,
        largestDynamicRouteBrotliBytes: 123826,
      },
      limits: {
        largestDynamicRouteRawBytes: 400450,
        largestDynamicRouteGzipBytes: 141550,
        largestDynamicRouteBrotliBytes: 123850,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120800,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138183,
        largestDynamicRouteBrotliBytes: 120890,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138200,
        largestDynamicRouteBrotliBytes: 120900,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400500,
        largestDynamicRouteGzipBytes: 141800,
        largestDynamicRouteBrotliBytes: 123950,
      },
      observed: {
        largestDynamicRouteRawBytes: 400637,
        largestDynamicRouteGzipBytes: 141895,
        largestDynamicRouteBrotliBytes: 124083,
      },
      limits: {
        largestDynamicRouteRawBytes: 400650,
        largestDynamicRouteGzipBytes: 141900,
        largestDynamicRouteBrotliBytes: 124100,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135900,
        largestDynamicRouteBrotliBytes: 119000,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136002,
        largestDynamicRouteBrotliBytes: 119087,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136050,
        largestDynamicRouteBrotliBytes: 119100,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 396050,
        largestDynamicRouteGzipBytes: 139600,
        largestDynamicRouteBrotliBytes: 122150,
      },
      observed: {
        largestDynamicRouteRawBytes: 396243,
        largestDynamicRouteGzipBytes: 139714,
        largestDynamicRouteBrotliBytes: 122280,
      },
      limits: {
        largestDynamicRouteRawBytes: 396250,
        largestDynamicRouteGzipBytes: 139750,
        largestDynamicRouteBrotliBytes: 122300,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134500,
      },
      observed: {
        largestDynamicRouteGzipBytes: 134593,
      },
      limits: {
        largestDynamicRouteGzipBytes: 134600,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138200,
        largestDynamicRouteBrotliBytes: 120700,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138305,
        largestDynamicRouteBrotliBytes: 120842,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138350,
        largestDynamicRouteBrotliBytes: 120850,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136050,
        largestDynamicRouteBrotliBytes: 118900,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136124,
        largestDynamicRouteBrotliBytes: 119039,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136150,
        largestDynamicRouteBrotliBytes: 119050,
      },
    },
  ],
};
function validateVoluntaryPasskeyRevision(config) {
  const revision = config.reviewedVoluntaryPasskeyHeadroom;
  assert.deepEqual(
    revision,
    reviewedVoluntaryPasskey,
    "unreviewed voluntary passkey route or metric",
  );
  return revision.routes;
}
export function beforeVoluntaryTotpRouteLimit(config, path, metric) {
  const previous = beforeVoluntaryPasskeyRouteLimit(config, path, metric);
  const revision = validateVoluntaryPasskeyRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous < 200 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.01,
  );
  return limit;
}

const reviewedVoluntaryTotp = {
  baseCommit: "fbd6748014f6b86da04109f425c1a5813a10d961",
  measuredSourceTree: "491dc1aeddaa6b2ef3ba9b062a10c9b51c8de107",
  scope:
    "Voluntary TOTP security-detail capabilities; four existing dynamic raw metrics only; Node 24.24.0 actual measurement; no compression or generic limit change.",
  routes: [
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 404850,
      },
      observed: {
        largestDynamicRouteRawBytes: 404887,
      },
      limits: {
        largestDynamicRouteRawBytes: 404900,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400450,
      },
      observed: {
        largestDynamicRouteRawBytes: 400493,
      },
      limits: {
        largestDynamicRouteRawBytes: 400500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400650,
      },
      observed: {
        largestDynamicRouteRawBytes: 400699,
      },
      limits: {
        largestDynamicRouteRawBytes: 400700,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 396250,
      },
      observed: {
        largestDynamicRouteRawBytes: 396305,
      },
      limits: {
        largestDynamicRouteRawBytes: 396350,
      },
    },
  ],
};
function validateVoluntaryTotpRevision(config) {
  const revision = config.reviewedVoluntaryTotpHeadroom;
  assert.deepEqual(
    revision,
    reviewedVoluntaryTotp,
    "unreviewed voluntary TOTP route or metric",
  );
  return revision.routes;
}
export function beforePublicHeaderRouteLimit(config, path, metric) {
  const previous = beforeVoluntaryTotpRouteLimit(config, path, metric);
  const revision = validateVoluntaryTotpRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(metric, "largestDynamicRouteRawBytes");
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous < 200 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.01,
  );
  return limit;
}

const reviewedPublicHeader = {
  baseCommit: "51efc6cc46b13731744b62658fe25897eb3e85cf",
  measuredSourceTree: "f7f04242a36974cdb0d535f9b845108a33314763",
  scope:
    "Shared public header, Node 24.24.0 actual measurement; 30 existing dynamic route metrics across 15 exact paths; no generic, single-asset, or historical limit change.",
  routes: [
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordComposerForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135000,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135161,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135200,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136200,
        largestDynamicRouteBrotliBytes: 119250,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136387,
        largestDynamicRouteBrotliBytes: 119441,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136400,
        largestDynamicRouteBrotliBytes: 119450,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122450,
      },
      observed: {
        largestDynamicRouteGzipBytes: 140277,
        largestDynamicRouteBrotliBytes: 122673,
      },
      limits: {
        largestDynamicRouteGzipBytes: 140300,
        largestDynamicRouteBrotliBytes: 122700,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 404900,
        largestDynamicRouteGzipBytes: 143700,
        largestDynamicRouteBrotliBytes: 125650,
      },
      observed: {
        largestDynamicRouteRawBytes: 405350,
        largestDynamicRouteGzipBytes: 143989,
        largestDynamicRouteBrotliBytes: 125866,
      },
      limits: {
        largestDynamicRouteRawBytes: 405350,
        largestDynamicRouteGzipBytes: 144000,
        largestDynamicRouteBrotliBytes: 125900,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137800,
        largestDynamicRouteBrotliBytes: 120650,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138069,
        largestDynamicRouteBrotliBytes: 120847,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120850,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400500,
        largestDynamicRouteGzipBytes: 141550,
        largestDynamicRouteBrotliBytes: 123850,
      },
      observed: {
        largestDynamicRouteRawBytes: 400907,
        largestDynamicRouteGzipBytes: 141781,
        largestDynamicRouteBrotliBytes: 124040,
      },
      limits: {
        largestDynamicRouteRawBytes: 400950,
        largestDynamicRouteGzipBytes: 141800,
        largestDynamicRouteBrotliBytes: 124050,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/SectionWorkspace.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135250,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135410,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135450,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134500,
      },
      observed: {
        largestDynamicRouteGzipBytes: 134559,
      },
      limits: {
        largestDynamicRouteGzipBytes: 134600,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138200,
        largestDynamicRouteBrotliBytes: 120900,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138449,
        largestDynamicRouteBrotliBytes: 121108,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138450,
        largestDynamicRouteBrotliBytes: 121150,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400700,
        largestDynamicRouteGzipBytes: 141900,
        largestDynamicRouteBrotliBytes: 124100,
      },
      observed: {
        largestDynamicRouteRawBytes: 401101,
        largestDynamicRouteGzipBytes: 142161,
        largestDynamicRouteBrotliBytes: 124301,
      },
      limits: {
        largestDynamicRouteRawBytes: 401150,
        largestDynamicRouteGzipBytes: 142200,
        largestDynamicRouteBrotliBytes: 124350,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136050,
        largestDynamicRouteBrotliBytes: 119100,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136241,
        largestDynamicRouteBrotliBytes: 119282,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136250,
        largestDynamicRouteBrotliBytes: 119300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 396350,
        largestDynamicRouteGzipBytes: 139750,
        largestDynamicRouteBrotliBytes: 122300,
      },
      observed: {
        largestDynamicRouteRawBytes: 396658,
        largestDynamicRouteGzipBytes: 139953,
        largestDynamicRouteBrotliBytes: 122475,
      },
      limits: {
        largestDynamicRouteRawBytes: 396700,
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122500,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134600,
      },
      observed: {
        largestDynamicRouteGzipBytes: 134880,
      },
      limits: {
        largestDynamicRouteGzipBytes: 134900,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138350,
        largestDynamicRouteBrotliBytes: 120850,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138592,
        largestDynamicRouteBrotliBytes: 121081,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138600,
        largestDynamicRouteBrotliBytes: 121100,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136150,
        largestDynamicRouteBrotliBytes: 119050,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136384,
        largestDynamicRouteBrotliBytes: 119255,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136400,
        largestDynamicRouteBrotliBytes: 119300,
      },
    },
  ],
};
function validatePublicHeaderRevision(config) {
  const revision = config.reviewedPublicHeaderHeadroom;
  assert.deepEqual(
    revision,
    reviewedPublicHeader,
    "unreviewed public header route or metric",
  );
  return revision.routes;
}

export function publicHeaderReviewedRouteLimit(config, path, metric) {
  const previous = beforePublicHeaderRouteLimit(config, path, metric);
  const revision = validatePublicHeaderRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous <= 0.003,
    "public header route cap is not the minimum reviewed measured limit",
  );
  return limit;
}

export function beforeAccountSecurityUxRouteLimit(config, path, metric) {
  const previous = beforeVoluntaryTotpRouteLimit(config, path, metric);
  const revision = validateVoluntaryTotpRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(metric, "largestDynamicRouteRawBytes");
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous < 200 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.01,
  );
  return limit;
}

const reviewedAccountSecurityUx = {
  baseCommit: "51efc6cc46b13731744b62658fe25897eb3e85cf",
  measuredSourceTree: "5b0ce2d855c7dd3867242867fd43df5c27726635",
  productManifestSha256:
    "ef0e8bc966f63f188eb29bbc5dcd769f7abe3d066dba436b712afb81675781d0",
  scope:
    "Account security UX and auto challenge: exact Node 24.24.0 measurement of 12 route paths and 26 metrics after real deferred loading; no generic, startup, artifact or single-asset cap changes.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134500,
      },
      observed: {
        largestDynamicRouteGzipBytes: 134531,
      },
      limits: {
        largestDynamicRouteGzipBytes: 134550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122450,
      },
      observed: {
        largestDynamicRouteGzipBytes: 140244,
        largestDynamicRouteBrotliBytes: 122645,
      },
      limits: {
        largestDynamicRouteGzipBytes: 140250,
        largestDynamicRouteBrotliBytes: 122650,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 404900,
        largestDynamicRouteGzipBytes: 143700,
        largestDynamicRouteBrotliBytes: 125650,
      },
      observed: {
        largestDynamicRouteRawBytes: 405385,
        largestDynamicRouteGzipBytes: 143956,
        largestDynamicRouteBrotliBytes: 125838,
      },
      limits: {
        largestDynamicRouteRawBytes: 405400,
        largestDynamicRouteGzipBytes: 144000,
        largestDynamicRouteBrotliBytes: 125850,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137800,
        largestDynamicRouteBrotliBytes: 120650,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138063,
        largestDynamicRouteBrotliBytes: 120841,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120850,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400500,
        largestDynamicRouteGzipBytes: 141550,
        largestDynamicRouteBrotliBytes: 123850,
      },
      observed: {
        largestDynamicRouteRawBytes: 400991,
        largestDynamicRouteGzipBytes: 141775,
        largestDynamicRouteBrotliBytes: 124034,
      },
      limits: {
        largestDynamicRouteRawBytes: 401000,
        largestDynamicRouteGzipBytes: 141800,
        largestDynamicRouteBrotliBytes: 124050,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138200,
        largestDynamicRouteBrotliBytes: 120900,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138448,
        largestDynamicRouteBrotliBytes: 121094,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138450,
        largestDynamicRouteBrotliBytes: 121100,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 400700,
        largestDynamicRouteGzipBytes: 141900,
        largestDynamicRouteBrotliBytes: 124100,
      },
      observed: {
        largestDynamicRouteRawBytes: 401197,
        largestDynamicRouteGzipBytes: 142160,
        largestDynamicRouteBrotliBytes: 124287,
      },
      limits: {
        largestDynamicRouteRawBytes: 401200,
        largestDynamicRouteGzipBytes: 142200,
        largestDynamicRouteBrotliBytes: 124300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136050,
        largestDynamicRouteBrotliBytes: 119100,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136267,
        largestDynamicRouteBrotliBytes: 119290,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136300,
        largestDynamicRouteBrotliBytes: 119300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 396350,
        largestDynamicRouteGzipBytes: 139750,
        largestDynamicRouteBrotliBytes: 122300,
      },
      observed: {
        largestDynamicRouteRawBytes: 396803,
        largestDynamicRouteGzipBytes: 139979,
        largestDynamicRouteBrotliBytes: 122483,
      },
      limits: {
        largestDynamicRouteRawBytes: 396850,
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122500,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134600,
      },
      observed: {
        largestDynamicRouteGzipBytes: 134841,
      },
      limits: {
        largestDynamicRouteGzipBytes: 134850,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138350,
        largestDynamicRouteBrotliBytes: 120850,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138553,
        largestDynamicRouteBrotliBytes: 121046,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138600,
        largestDynamicRouteBrotliBytes: 121050,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136150,
        largestDynamicRouteBrotliBytes: 119050,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136372,
        largestDynamicRouteBrotliBytes: 119242,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136400,
        largestDynamicRouteBrotliBytes: 119250,
      },
    },
  ],
};
function validateAccountSecurityUxRevision(config) {
  const revision = config.reviewedAccountSecurityUxHeadroom;
  assert.deepEqual(
    revision,
    reviewedAccountSecurityUx,
    "unreviewed account security UX route or metric",
  );
  return revision.routes;
}
export function accountSecurityUxReviewedRouteLimit(config, path, metric) {
  const previous = beforeAccountSecurityUxRouteLimit(config, path, metric);
  const revision = validateAccountSecurityUxRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      measured - previous <= 500 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.003,
  );
  return limit;
}

// These revisions were independently measured from the same historical baseline.
// Preserve their individual evidence without summing headroom on overlapping routes.
export function beforeJointVisualRouteLimit(config, path, metric) {
  return Math.max(
    publicHeaderReviewedRouteLimit(config, path, metric),
    accountSecurityUxReviewedRouteLimit(config, path, metric),
  );
}

const reviewedJointVisual = {
  baseCommit: "75f12906ae72020d1cd7dd777c031a02ced5ced8",
  priorAccountUiCommit: "7f7b7a448e5d16029973d51e2002bd71dfb2444f",
  measuredSourceTree: "602643bcfcbf24b642f83145feb75b8ea5c40b70",
  productManifestSha256:
    "6414987ba7c1a280b56a07e4a5bcc602d1e4ef6f8091219f5cbc1c3b50401670",
  scope:
    "Joint public header and account confirmation/OTP visual changes; Node 24.24.0 actual measurement at the independently approved maximum prior cap; 14 exact routes and 32 measured metrics only, no generic, startup, artifact or single-asset cap changes.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 398000,
        largestDynamicRouteGzipBytes: 134500,
        largestDynamicRouteBrotliBytes: 118000,
      },
      observed: {
        largestDynamicRouteRawBytes: 398691,
        largestDynamicRouteGzipBytes: 134944,
        largestDynamicRouteBrotliBytes: 118036,
      },
      limits: {
        largestDynamicRouteRawBytes: 398700,
        largestDynamicRouteGzipBytes: 134950,
        largestDynamicRouteBrotliBytes: 118050,
      },
    },
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134550,
        largestDynamicRouteBrotliBytes: 118000,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135654,
        largestDynamicRouteBrotliBytes: 118932,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135700,
        largestDynamicRouteBrotliBytes: 118950,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119450,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119473,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 140300,
        largestDynamicRouteBrotliBytes: 122700,
      },
      observed: {
        largestDynamicRouteGzipBytes: 140729,
        largestDynamicRouteBrotliBytes: 123113,
      },
      limits: {
        largestDynamicRouteGzipBytes: 140750,
        largestDynamicRouteBrotliBytes: 123150,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 405400,
        largestDynamicRouteGzipBytes: 144000,
        largestDynamicRouteBrotliBytes: 125900,
      },
      observed: {
        largestDynamicRouteRawBytes: 406400,
        largestDynamicRouteGzipBytes: 144441,
        largestDynamicRouteBrotliBytes: 126306,
      },
      limits: {
        largestDynamicRouteRawBytes: 406400,
        largestDynamicRouteGzipBytes: 144450,
        largestDynamicRouteBrotliBytes: 126350,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138100,
        largestDynamicRouteBrotliBytes: 120850,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138520,
        largestDynamicRouteBrotliBytes: 121285,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138550,
        largestDynamicRouteBrotliBytes: 121300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 401000,
        largestDynamicRouteGzipBytes: 141800,
        largestDynamicRouteBrotliBytes: 124050,
      },
      observed: {
        largestDynamicRouteRawBytes: 401957,
        largestDynamicRouteGzipBytes: 142232,
        largestDynamicRouteBrotliBytes: 124478,
      },
      limits: {
        largestDynamicRouteRawBytes: 402000,
        largestDynamicRouteGzipBytes: 142250,
        largestDynamicRouteBrotliBytes: 124500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138450,
        largestDynamicRouteBrotliBytes: 121150,
      },
      observed: {
        largestDynamicRouteGzipBytes: 138902,
        largestDynamicRouteBrotliBytes: 121555,
      },
      limits: {
        largestDynamicRouteGzipBytes: 138950,
        largestDynamicRouteBrotliBytes: 121600,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 401200,
        largestDynamicRouteGzipBytes: 142200,
        largestDynamicRouteBrotliBytes: 124350,
      },
      observed: {
        largestDynamicRouteRawBytes: 402151,
        largestDynamicRouteGzipBytes: 142614,
        largestDynamicRouteBrotliBytes: 124748,
      },
      limits: {
        largestDynamicRouteRawBytes: 402200,
        largestDynamicRouteGzipBytes: 142650,
        largestDynamicRouteBrotliBytes: 124750,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136300,
        largestDynamicRouteBrotliBytes: 119300,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136693,
        largestDynamicRouteBrotliBytes: 119727,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136700,
        largestDynamicRouteBrotliBytes: 119750,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 396850,
        largestDynamicRouteGzipBytes: 140000,
        largestDynamicRouteBrotliBytes: 122500,
      },
      observed: {
        largestDynamicRouteRawBytes: 397708,
        largestDynamicRouteGzipBytes: 140405,
        largestDynamicRouteBrotliBytes: 122920,
      },
      limits: {
        largestDynamicRouteRawBytes: 397750,
        largestDynamicRouteGzipBytes: 140450,
        largestDynamicRouteBrotliBytes: 122950,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 134900,
        largestDynamicRouteBrotliBytes: 118000,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135318,
        largestDynamicRouteBrotliBytes: 118308,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135350,
        largestDynamicRouteBrotliBytes: 118350,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 138600,
        largestDynamicRouteBrotliBytes: 121100,
      },
      observed: {
        largestDynamicRouteGzipBytes: 139030,
        largestDynamicRouteBrotliBytes: 121501,
      },
      limits: {
        largestDynamicRouteGzipBytes: 139050,
        largestDynamicRouteBrotliBytes: 121550,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136400,
        largestDynamicRouteBrotliBytes: 119300,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136821,
        largestDynamicRouteBrotliBytes: 119673,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136850,
        largestDynamicRouteBrotliBytes: 119700,
      },
    },
  ],
};
function validateJointVisualRevision(config) {
  const revision = config.reviewedJointVisualHeadroom;
  assert.deepEqual(
    revision,
    reviewedJointVisual,
    "unreviewed joint visual route or metric",
  );
  return revision.routes;
}
export function beforeSessionPerformanceRouteLimit(config, path, metric) {
  const previous = beforeJointVisualRouteLimit(config, path, metric);
  const revision = validateJointVisualRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit - previous <= 1150 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.009,
  );
  return limit;
}

const reviewedSessionPerformance = {
  baseCommit: "9dd2ac26cf92a2238b60506e64cf7af59b15cdfa",
  measuredSourceTree: "2d9afcbb172fe6234abc57a0dc2384574be0ab19",
  productManifestSha256:
    "2f822a0b01757dc73a8570a814a5be0997489b765d6d785582450153c0b9bcc5",
  scope:
    "Authentication request and render continuity performance candidate; Node24.24.0 actual measurement of precisely one existing deferred TOTP QR route, gzip and Brotli only. Other and historical caps preserved.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135700,
        largestDynamicRouteBrotliBytes: 118950,
      },
      observed: {
        largestDynamicRouteGzipBytes: 135784,
        largestDynamicRouteBrotliBytes: 118971,
      },
      limits: {
        largestDynamicRouteGzipBytes: 135800,
        largestDynamicRouteBrotliBytes: 119000,
      },
    },
  ],
};
function validateSessionPerformanceRevision(config) {
  const revision = config.reviewedSessionPerformanceHeadroom;
  assert.deepEqual(
    revision,
    reviewedSessionPerformance,
    "unreviewed session performance route or metric",
  );
  return revision.routes;
}
export function beforeAccountScrollRouteLimit(config, path, metric) {
  const previous = beforeSessionPerformanceRouteLimit(config, path, metric);
  const revision = validateSessionPerformanceRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit - previous <= 100 &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (limit - previous) / previous < 0.001,
  );
  return limit;
}
const reviewedAccountScroll = {
  baseCommit: "0643c57812a4051740ce7c93ad57190b7bc29da8",
  measuredSourceTree: "6a153c93595ceed2cf1f5e48bbe7340bb0fe60ce",
  productManifestSha256:
    "4878f7f57222a6bc2cbf19b935ba2a26d4f796d1554bca7903741a5fe06ef35b",
  scope:
    "Account-local history and asynchronous scroll restoration; Node 24.24.0 actual measurement of exactly two existing deferred account routes and six metrics, ceiling rounded up to 50 bytes. All previous revisions, generic, startup, artifact and single-asset limits remain unchanged.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 398700,
        largestDynamicRouteGzipBytes: 134950,
        largestDynamicRouteBrotliBytes: 118050,
      },
      observed: {
        largestDynamicRouteRawBytes: 401394,
        largestDynamicRouteGzipBytes: 135929,
        largestDynamicRouteBrotliBytes: 118882,
      },
      limits: {
        largestDynamicRouteRawBytes: 401400,
        largestDynamicRouteGzipBytes: 135950,
        largestDynamicRouteBrotliBytes: 118900,
      },
    },
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 398000,
        largestDynamicRouteGzipBytes: 135800,
        largestDynamicRouteBrotliBytes: 119000,
      },
      observed: {
        largestDynamicRouteRawBytes: 398278,
        largestDynamicRouteGzipBytes: 136805,
        largestDynamicRouteBrotliBytes: 119901,
      },
      limits: {
        largestDynamicRouteRawBytes: 398300,
        largestDynamicRouteGzipBytes: 136850,
        largestDynamicRouteBrotliBytes: 119950,
      },
    },
  ],
};
function validateAccountScrollRevision(config) {
  const revision = config.reviewedAccountScrollHeadroom;
  assert.deepEqual(
    revision,
    reviewedAccountScroll,
    "unreviewed account scroll route or metric",
  );
  return revision.routes;
}
export function beforeResponsiveLoginRouteLimit(config, path, metric) {
  const previous = beforeAccountScrollRouteLimit(config, path, metric);
  const revision = validateAccountScrollRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      (measured - previous) / previous < 0.0076 &&
      (limit - previous) / previous < 0.008,
  );
  return limit;
}
const reviewedResponsiveLogin = {
  baseCommit: "3e7df51bd92c73c65f49b7612e8caa0f8f6f12d1",
  measuredSourceTree: "53c9329d2bdda09bf1b735916a9bee802102d36c",
  productManifestSha256:
    "335296be3a4a42ff5c92d449b6fff8218680b23eac67238dd83d0a3b99bbeb20",
  scope:
    "Responsive login stage layout; Node 24.24.0 actual locked local artifact measurement of two existing deferred route Brotli metrics. Only the ceiling rounded up to 50 bytes; all historical, generic and other limits unchanged.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118900,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118902,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118950,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/SectionWorkspace.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118515,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118550,
      },
    },
  ],
};
function validateResponsiveLoginRevision(config) {
  assert.deepEqual(
    config.reviewedResponsiveLoginHeadroom,
    reviewedResponsiveLogin,
    "unreviewed responsive login route or metric",
  );
  return reviewedResponsiveLogin.routes;
}
export function beforeArchiveTitleRouteLimit(config, path, metric) {
  const previous = beforeResponsiveLoginRouteLimit(config, path, metric);
  const revision = validateResponsiveLoginRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      limit - previous <= 50,
  );
  return limit;
}
const reviewedArchiveTitle = {
  baseCommit: "194e3ed721a93f11ef2b2dce14220ee683bbde14",
  measuredSourceTree: "890b00bf31a18588aefc2ba0e7e879294c333082",
  productManifestSha256:
    "c7c7f0f44752042f51d52c8ee511af367d50bb3a9dc739d52817b33615a66533",
  scope:
    "Mirrored archive timeline titles; Node 24.24.0 actual locked local artifact measurement of two existing deferred route gzip metrics. Only the ceiling rounded up to 50 bytes; all historical, generic and other limits unchanged.",
  routes: [
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 144450,
      },
      observed: {
        largestDynamicRouteGzipBytes: 144454,
      },
      limits: {
        largestDynamicRouteGzipBytes: 144500,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 136700,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136707,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136750,
      },
    },
  ],
};
function validateArchiveTitleRevision(config) {
  assert.deepEqual(
    config.reviewedArchiveTitleHeadroom,
    reviewedArchiveTitle,
    "unreviewed archive title route or metric",
  );
  return reviewedArchiveTitle.routes;
}
export function beforePublicLayoutRouteLimit(config, path, metric) {
  const previous = beforeArchiveTitleRouteLimit(config, path, metric);
  const revision = validateArchiveTitleRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      limit - previous <= 50,
  );
  return limit;
}
const reviewedPublicLayout = {
  baseCommit: "ef18fdc5934b652b569b4324f69088e5a6e5c6a3",
  measuredSourceTree: "2add96f5f59c1ae236c9448484ea6ecd9ba3cea3",
  productManifestSha256:
    "b827dfcd8c70698f0b2b5d5c0b2250fe56822469d96b3161a24da5b73cc2a58b",
  scope:
    "Public layout and shared brand numeral typography; Node 24.24.0 actual locked artifact measurement of exactly eleven existing deferred Brotli route metrics, ceiling rounded up to 50 bytes. All historical, generic, startup, other metrics and single-asset limits preserved.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119950,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119955,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 120000,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordComposerForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118531,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119536,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 123150,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 123164,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 123200,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 126350,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 126357,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 126400,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 121300,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 121339,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 121350,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 124500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 124532,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 124550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/SectionWorkspace.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118550,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118556,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118600,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 124750,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 124784,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 124800,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119750,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119766,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119800,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 122950,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 122959,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 123000,
      },
    },
  ],
};
function validatePublicLayoutRevision(config) {
  assert.deepEqual(
    config.reviewedPublicLayoutHeadroom,
    reviewedPublicLayout,
    "unreviewed public layout route or metric",
  );
  return reviewedPublicLayout.routes;
}
export function beforePublicLayoutCiRouteLimit(config, path, metric) {
  const previous = beforePublicLayoutRouteLimit(config, path, metric);
  const revision = validatePublicLayoutRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      limit - previous === 50,
  );
  return limit;
}
const reviewedPublicLayoutCi = {
  baseCommit: "6561b4a239941e9926884161ada2d5108d300884",
  measuredCommit: "bf7b9ab63fba3cf48afd838c2c3e5ccc0aa4b2ca",
  measuredSourceTree: "f23949b44a401b5e29ad7ca36fba6e8c24f80ad9",
  measurementRun: "53258821608/job/164932972156",
  scope:
    "Public layout synchronized to current main; the exact formal Strict artifact and frontend job measured only one additional existing OwnTickets Brotli route at 118961 bytes. Ceiling rounded up to 50 bytes; all eleven previously reviewed public layout entries and all other historical and global limits preserved.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118950,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118961,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119000,
      },
    },
  ],
};
function validatePublicLayoutCiRevision(config) {
  assert.deepEqual(
    config.reviewedPublicLayoutCiHeadroom,
    reviewedPublicLayoutCi,
    "unreviewed public layout CI route or metric",
  );
  return reviewedPublicLayoutCi.routes;
}
export function beforeRecentVerificationRouteLimit(config, path, metric) {
  const previous = beforePublicLayoutCiRouteLimit(config, path, metric);
  const revision = validatePublicLayoutCiRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50 &&
      limit - previous === 50,
  );
  return limit;
}
const reviewedRecentVerification = {
  baseCommit: "ef18fdc5934b652b569b4324f69088e5a6e5c6a3",
  measuredSourceTree: "82464ad844fbf9c7c6fabf441b50293c3d4a665e",
  measurementSha256:
    "1a5a88951a869b738db7380f0e3ca94bc1a438343a2a87d1c8ba338f31f2164e",
  scope:
    "User-approved candidate-only calibration of 21 measured existing route metrics after lazy recent verification isolation, Node 24.24.0. Round each observed value to the next 50 bytes only. All other limits, historical checks, and the mandatory new lazy path remain unchanged.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 401400,
      },
      observed: {
        largestDynamicRouteRawBytes: 401429,
      },
      limits: {
        largestDynamicRouteRawBytes: 401450,
      },
    },
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 398300,
        largestDynamicRouteGzipBytes: 136850,
        largestDynamicRouteBrotliBytes: 119950,
      },
      observed: {
        largestDynamicRouteRawBytes: 399659,
        largestDynamicRouteGzipBytes: 137176,
        largestDynamicRouteBrotliBytes: 120298,
      },
      limits: {
        largestDynamicRouteRawBytes: 399700,
        largestDynamicRouteGzipBytes: 137200,
        largestDynamicRouteBrotliBytes: 120300,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordComposerForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118542,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119500,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119536,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 123150,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 123193,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 123200,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 406400,
        largestDynamicRouteBrotliBytes: 126350,
      },
      observed: {
        largestDynamicRouteRawBytes: 406454,
        largestDynamicRouteBrotliBytes: 126386,
      },
      limits: {
        largestDynamicRouteRawBytes: 406500,
        largestDynamicRouteBrotliBytes: 126400,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 121300,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 121356,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 121400,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 402000,
        largestDynamicRouteBrotliBytes: 124500,
      },
      observed: {
        largestDynamicRouteRawBytes: 402011,
        largestDynamicRouteBrotliBytes: 124549,
      },
      limits: {
        largestDynamicRouteRawBytes: 402050,
        largestDynamicRouteBrotliBytes: 124550,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 121600,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 121630,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 121650,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 402200,
        largestDynamicRouteBrotliBytes: 124750,
      },
      observed: {
        largestDynamicRouteRawBytes: 402205,
        largestDynamicRouteBrotliBytes: 124823,
      },
      limits: {
        largestDynamicRouteRawBytes: 402250,
        largestDynamicRouteBrotliBytes: 124850,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119750,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119793,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119800,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteRawBytes: 397750,
        largestDynamicRouteBrotliBytes: 122950,
      },
      observed: {
        largestDynamicRouteRawBytes: 397762,
        largestDynamicRouteBrotliBytes: 122986,
      },
      limits: {
        largestDynamicRouteRawBytes: 397800,
        largestDynamicRouteBrotliBytes: 123000,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 118350,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 118383,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 118400,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 121550,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 121576,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 121600,
      },
    },
    {
      path: [
        "src/routes/editorial.tsx",
        "src/features/editorial/PublicEditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteBrotliBytes: 119700,
      },
      observed: {
        largestDynamicRouteBrotliBytes: 119739,
      },
      limits: {
        largestDynamicRouteBrotliBytes: 119750,
      },
    },
  ],
};

function validateRecentVerificationRevision(config) {
  assert.deepEqual(
    config.reviewedRecentVerificationHeadroom,
    reviewedRecentVerification,
    "unreviewed recent verification route or metric",
  );
  assert.equal(
    reviewedRecentVerification.routes.reduce(
      (count, route) => count + Object.keys(route.limits).length,
      0,
    ),
    21,
  );
  return reviewedRecentVerification.routes;
}
export function beforeFflateMaintenanceRouteLimit(config, path, metric) {
  const layoutLimit = beforeRecentVerificationRouteLimit(config, path, metric);
  const previous = beforePublicLayoutRouteLimit(config, path, metric);
  const revision = validateRecentVerificationRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return layoutLimit;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - measured < 50,
  );
  // Parallel reviews are absolute ceilings, not additive adjustments.
  return Math.max(layoutLimit, limit);
}
const reviewedFflateMaintenance = {
  baseCommit: "8c03f5bfa594f717b4b61cdca80993a8813569ee",
  measuredSourceTree: "d2d8ab9831482548668610042ae138e8e528be7f",
  measurementSha256:
    "f7a24a08716688b2a4e8fcb9c1fe117e6a87655c4a51bf0e7ccc52ad051d62a7",
  scope:
    "User-approved three existing gzip-only route calibrations from exact fflate 0.8.4 candidate in GitHub Actions run 53269358017, strict job 164966330193. Round each observed value to the next 50 bytes only; preserve every prior review and other metric or route.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137200,
      },
      observed: {
        largestDynamicRouteGzipBytes: 137202,
      },
      limits: {
        largestDynamicRouteGzipBytes: 137250,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationForm.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 140750,
      },
      observed: {
        largestDynamicRouteGzipBytes: 140754,
      },
      limits: {
        largestDynamicRouteGzipBytes: 140800,
      },
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
        "node_modules/@simplewebauthn/browser/esm/index.js",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 142250,
      },
      observed: {
        largestDynamicRouteGzipBytes: 142261,
      },
      limits: {
        largestDynamicRouteGzipBytes: 142300,
      },
    },
  ],
};
function validateFflateMaintenanceRevision(config) {
  assert.deepEqual(
    config.reviewedFflateMaintenanceHeadroom,
    reviewedFflateMaintenance,
    "unreviewed fflate maintenance route or metric",
  );
  assert.equal(reviewedFflateMaintenance.routes.length, 3);
  for (const route of reviewedFflateMaintenance.routes) {
    sameKeys(
      route.previousLimits,
      ["largestDynamicRouteGzipBytes"],
      "fflate previous metric",
    );
    sameKeys(
      route.observed,
      ["largestDynamicRouteGzipBytes"],
      "fflate observed metric",
    );
    sameKeys(
      route.limits,
      ["largestDynamicRouteGzipBytes"],
      "fflate reviewed metric",
    );
  }
  return reviewedFflateMaintenance.routes;
}
export function beforeAccountMotionRouteLimit(config, path, metric) {
  const previous = beforeFflateMaintenanceRouteLimit(config, path, metric);
  const revision = validateFflateMaintenanceRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous &&
      limit === Math.ceil(measured / 50) * 50 &&
      limit - previous === 50 &&
      limit - measured < 50,
  );
  return limit;
}
const reviewedAccountMotion = {
  baseCommit: "506cd14108274a06ed340d6a11a078a9e7f597f5",
  measuredSourceTree: "11efb9103f25265098db1e92498d6b8fcde6191c",
  productManifestSha256:
    "bca2cab9140418615a5b6f21c875fcd856b375e1f1a8ad5c24b5529ed75045bc",
  measurementSha256:
    "6bf93e3a135ab08e9ebaaf4f581cd9641871dca8dab54f5e545731a51cb9a9d7",
  scope:
    "User-approved exact +150 byte ceilings on three measured existing account route metrics, after lazy Motion navigation and equivalent label deduplication; Node 24.24.0. All other existing paths, metrics, startup and artifact limits remain unchanged.",
  routes: [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/OwnTickets.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 135950,
      },
      observed: {
        largestDynamicRouteGzipBytes: 136064,
      },
      limits: {
        largestDynamicRouteGzipBytes: 136100,
      },
    },
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previousLimits: {
        largestDynamicRouteGzipBytes: 137250,
        largestDynamicRouteBrotliBytes: 120300,
      },
      observed: {
        largestDynamicRouteGzipBytes: 137328,
        largestDynamicRouteBrotliBytes: 120372,
      },
      limits: {
        largestDynamicRouteGzipBytes: 137400,
        largestDynamicRouteBrotliBytes: 120450,
      },
    },
  ],
};
function validateAccountMotionRevision(config) {
  assert.deepEqual(
    config.reviewedAccountMotionHeadroom,
    reviewedAccountMotion,
    "unreviewed account Motion route or metric",
  );
  return reviewedAccountMotion.routes;
}
export function reviewedRouteLimit(config, path, metric) {
  const previous = beforeAccountMotionRouteLimit(config, path, metric);
  const revision = validateAccountMotionRevision(config).find((route) =>
    samePath(path, route.path),
  );
  if (!revision || !Object.hasOwn(revision.limits, metric)) return previous;
  assert.equal(previous, revision.previousLimits[metric]);
  const measured = revision.observed[metric],
    limit = revision.limits[metric];
  assert.ok(
    measured > previous && measured <= limit && limit - previous === 150,
  );
  return limit;
}
const reviewedReaderTopology = {
  baseCommit: "90fe66add29ef67f6d58dc983411068a4638d5ef",
  scope:
    "Actual reader entry starts the selected data request while the reader and its optional people module load. Require both full new nested routes; original required paths are preserved as historical evidence. No size limit change.",
  paths: [
    {
      historical: [
        "src/features/records/ArchiveHome.tsx",
        "src/features/records/ArchiveReader.tsx",
        "src/features/admin/QuickRecordEdit.tsx",
      ],
      actual: [
        "src/features/records/ArchiveHome.tsx",
        "src/features/records/ArchiveReaderEntry.tsx",
        "src/features/records/ArchiveReader.tsx",
        "src/features/admin/QuickRecordEdit.tsx",
      ],
    },
    {
      historical: [
        "src/features/records/ArchiveHome.tsx",
        "src/features/records/ArchiveReader.tsx",
        "src/features/admin/CharactersWorkspace.tsx",
      ],
      actual: [
        "src/features/records/ArchiveHome.tsx",
        "src/features/records/ArchiveReaderEntry.tsx",
        "src/features/records/ArchiveReader.tsx",
        "src/features/records/People.tsx",
        "src/features/admin/CharactersWorkspace.tsx",
      ],
    },
  ],
};
export function validateReaderTopology(config, routes) {
  assert.deepEqual(
    config.reviewedReaderTopology,
    reviewedReaderTopology,
    "unreviewed reader topology mapping",
  );
  assert.deepEqual(
    config.requiredNestedBusinessPaths,
    reviewedReaderTopology.paths.map((mapping) => mapping.historical),
    "historical required nested paths changed",
  );
  assert.ok(
    config.requiredBusinessEntries.includes(
      "src/features/records/ArchiveReaderEntry.tsx",
    ),
    "missing required reader entry",
  );
  for (const mapping of reviewedReaderTopology.paths)
    assert.ok(
      routes.some((route) => samePath(route.path, mapping.actual)),
      "missing required full reader path: " + mapping.actual.join(">"),
    );
  return reviewedReaderTopology.paths.map((mapping) => mapping.actual);
}
const headerMotionModule = "src/components/shared/header-motion-dom-layout.ts";
const headerMotionPath = [
  "src/components/shared/AppShell.tsx",
  "src/components/shared/HeaderMotionIndicator.tsx",
  headerMotionModule,
];
const headerMotionLimits = {
  largestAsyncChunkRawBytes: 114000,
  largestAsyncChunkGzipBytes: 40000,
  largestAsyncChunkBrotliBytes: 36500,
};

function validateHeaderMotionRevision(config) {
  const revision = config.reviewedHeaderMotionChunk;
  sameKeys(
    revision,
    [
      "baseCommit",
      "module",
      "path",
      "lockedMotion",
      "moduleSha256",
      "observed",
      "limits",
      "scope",
    ],
    "unexpected header Motion revision",
  );
  assert.equal(revision.baseCommit, "d886bc83255119ea988c4e1fb54569c13c53ebfb");
  assert.equal(revision.module, headerMotionModule);
  assert.deepEqual(revision.path, headerMotionPath);
  assert.equal(revision.lockedMotion, "15.1.0");
  assert.equal(
    revision.moduleSha256,
    "9ce316a7d013af798103f1cf3b24815d3bc6e53eaafa2e2d2f828798fe6944c8",
  );
  assert.deepEqual(revision.observed, {
    largestAsyncChunkRawBytes: 113476,
    largestAsyncChunkGzipBytes: 39579,
    largestAsyncChunkBrotliBytes: 35909,
  });
  assert.deepEqual(revision.limits, headerMotionLimits);
  assert.equal(
    config.singleAssetLimits[headerMotionModule],
    headerMotionLimits.largestAsyncChunkRawBytes,
  );
  return revision;
}

export function reviewedHeaderMotionChunkLimit(config, manifest, file, metric) {
  const revision = validateHeaderMotionRevision(config);
  const entry = manifest[revision.module];
  if (
    entry?.src === revision.module &&
    entry.isDynamicEntry === true &&
    entry.file === file &&
    Object.values(manifest).filter((node) => node.file === file).length === 1 &&
    Object.hasOwn(revision.limits, metric)
  )
    return revision.limits[metric];
  return config.nonReaderLimits[metric];
}

function check(evidenceSource) {
  const config = readJson(candidateFile);
  assert.equal(config.schemaVersion, 1);
  assert.equal(config.profile, "complete-business-release");
  assert.equal(config.status, "candidate-not-enabled");
  assert.equal(
    process.version,
    config.measurement.node,
    "candidate requires the measured Node version",
  );
  assert.equal(
    readJson(new URL("package.json", frontend)).devDependencies.vite,
    config.measurement.vite,
    "candidate requires the measured Vite version",
  );
  sameKeys(
    config.protectedGitBlobs,
    historyFiles,
    "protected history scope differs",
  );
  for (const file of historyFiles)
    assert.equal(
      gitBlob(readFileSync(new URL(file, root))),
      config.protectedGitBlobs[file],
      "protected input changed: " + file,
    );

  const frozen = readJson(new URL("performance-budget.json", frontend));
  assert.equal(frozen.status, "frozen");
  sameKeys(
    config.artifactLimits,
    businessMetrics,
    "business limit scope differs",
  );
  assert.ok(
    Object.values(config.artifactLimits).every((n) => count(n) && n > 0),
    "missing candidate limit",
  );

  const files = verifyFinalizedArtifact(fileURLToPath(dist));
  const metadata = readFileSync(
    new URL("RELEASE-ARTIFACT-APPROVAL.txt", dist),
    "utf8",
  ).split("\n");
  assert.deepEqual(
    metadata.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + evidenceSource],
    "finalized artifact source does not match the explicit SHA",
  );
  assert.deepEqual(
    metadata.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
    "candidate requires a non-approved release artifact",
  );

  // Use the unchanged calculator, including its graph and unreferenced-JS checks.
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("./check-performance-budget.mjs", import.meta.url),
        ),
        "--report",
      ],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
    ),
  );
  sameKeys(
    report.actual,
    Object.keys(frozen.artifact),
    "candidate artifact measurements are incomplete",
  );
  const routes = report.dynamicRoutes;
  const headerMotion = validateHeaderMotionRevision(config);
  assert.equal(
    createHash("sha256")
      .update(readFileSync(new URL(headerMotion.module, frontend)))
      .digest("hex"),
    headerMotion.moduleSha256,
  );
  const lock = readJson(new URL("package-lock.json", frontend));
  const packageJson = readJson(new URL("package.json", frontend));
  for (const name of ["motion", "framer-motion", "motion-dom"]) {
    assert.equal(
      lock.packages[`node_modules/${name}`].version,
      headerMotion.lockedMotion,
    );
    assert.equal(
      readJson(new URL(`node_modules/${name}/package.json`, frontend)).version,
      headerMotion.lockedMotion,
    );
  }
  assert.equal(packageJson.dependencies.motion, headerMotion.lockedMotion);
  assert.equal(lock.packages["node_modules/motion-utils"].version, "15.0.4");
  assert.equal(
    readJson(new URL("node_modules/motion-utils/package.json", frontend))
      .version,
    "15.0.4",
  );
  const manifest = readJson(new URL(".vite/manifest.json", dist));
  assert.equal(
    routes.filter((route) => samePath(route.path, headerMotion.path)).length,
    1,
    "header Motion feature must have exactly one reviewed route",
  );
  assert.equal(
    routes.filter((route) => route.path.includes(headerMotion.module)).length,
    1,
    "header Motion feature must not be loaded by another route",
  );
  const feature = manifest[headerMotion.module];
  assert.equal(feature.src, headerMotion.module);
  assert.equal(feature.isDynamicEntry, true);
  assert.equal(
    Object.values(manifest).filter((entry) => entry.file === feature.file)
      .length,
    1,
  );
  assert.ok(
    routes
      .find((route) => samePath(route.path, headerMotion.path))
      .files.includes(feature.file),
  );
  const entries = new Set(routes.map((route) => route.entry));
  // This optional account capability has a real nested chunk. Its complete
  // path must be present exactly once and is subject to the unchanged
  // non-reader route limits below, just like every other non-reader route.
  const recentVerificationPath = [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
    "src/features/account/security/SecurityWorkspace.tsx",
    "src/features/account/security/RecentVerificationStatus.tsx",
  ];
  assert.equal(
    routes.filter((route) => samePath(route.path, recentVerificationPath))
      .length,
    1,
    "required recent verification route missing or duplicated",
  );

  for (const reviewed of validateAccountMotionRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed account Motion route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }

  for (const reviewed of validateFflateMaintenanceRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed fflate maintenance route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateRecentVerificationRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed recent verification route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateArchiveTitleRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed archive title route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateResponsiveLoginRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed responsive login route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateAccountScrollRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed account scroll route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateSessionPerformanceRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed session performance route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }

  for (const reviewed of validateJointVisualRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed joint visual route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateAccountSecurityUxRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed account security UX route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validatePublicHeaderRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed public header route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateVoluntaryTotpRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed voluntary TOTP route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateVoluntaryPasskeyRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed voluntary passkey route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateJointSyncRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed joint sync route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validateFormalDeletionRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed formal deletion route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  for (const reviewed of validatePublicationRevision(config)) {
    assert.equal(
      routes.filter((route) =>
        samePath(normalizeReviewedRoute(route.path), reviewed.path),
      ).length,
      1,
      "reviewed publication route missing or duplicated: " +
        reviewed.path.join(">"),
    );
  }
  assert.ok(
    config.requiredBusinessEntries.length &&
      config.requiredBusinessEntries.every((key) => entries.has(key)),
    "missing required complete-business dynamic entry",
  );
  validateReaderTopology(config, routes);
  assert.ok(
    routes.some(
      (route) => route.path.length === 1 && route.entry === sessionEntry,
    ),
    "missing direct authenticated startup path",
  );

  const failures = [];
  function compare(scope, metric, actual, limit) {
    assert.ok(
      count(actual) && count(limit),
      "missing or invalid metric: " + scope + "." + metric,
    );
    if (actual > limit) failures.push({ scope, metric, actual, limit });
  }
  for (const [metric, actual] of Object.entries(report.actual)) {
    const business = Object.hasOwn(config.artifactLimits, metric);
    compare(
      business ? "business-candidate" : "frozen-shared-shell",
      metric,
      actual,
      business ? config.artifactLimits[metric] : frozen.artifact[metric],
    );
  }
  // The global maxima above still include the PDF reader. Also guard smaller routes.
  const sizes = new Map();
  function measure(file) {
    if (!sizes.has(file)) {
      const data = readFileSync(new URL(file, dist));
      sizes.set(file, [
        data.length,
        gzipSync(data, { level: 9 }).length,
        brotliCompressSync(data).length,
      ]);
    }
    return sizes.get(file);
  }
  const scripts = new Set(report.dynamicJavaScriptFiles);
  for (const route of routes) {
    if (
      route.path.includes(sessionEntry) ||
      route.path.includes("src/features/principle/PrincipleViewer.tsx")
    )
      continue;
    const totals = [0, 0, 0];
    for (const file of route.files) {
      measure(file).forEach((bytes, i) => {
        totals[i] += bytes;
        if (scripts.has(file)) {
          const metric =
            "largestAsyncChunk" + ["Raw", "Gzip", "Brotli"][i] + "Bytes";
          compare(
            file,
            metric,
            bytes,
            reviewedHeaderMotionChunkLimit(config, manifest, file, metric),
          );
        }
      });
    }
    totals.forEach((bytes, i) => {
      const metric =
        "largestDynamicRoute" + ["Raw", "Gzip", "Brotli"][i] + "Bytes";
      compare(
        route.path.join(">"),
        metric,
        bytes,
        reviewedRouteLimit(config, normalizeReviewedRoute(route.path), metric),
      );
    });
  }
  compare(
    "frozen-anonymous-startup",
    "rawBytes",
    report.actual.initialJavaScriptRawBytes,
    frozen.sessionStartup.anonymousInitialJavaScriptRawBytes,
  );
  sameKeys(
    report.authenticatedStartup,
    Object.keys(frozen.sessionStartup.authenticatedJavaScript),
    "authenticated metrics missing",
  );
  for (const [metric, limit] of Object.entries(
    frozen.sessionStartup.authenticatedJavaScript,
  ))
    compare(
      "frozen-authenticated-startup",
      metric,
      report.authenticatedStartup[metric],
      limit,
    );
  return {
    sourceCommit: evidenceSource,
    artifactFileCount: files.length,
    actual: report.actual,
    authenticatedStartup: report.authenticatedStartup,
    failures,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage =
    "Usage: node scripts/check-business-performance-candidate.mjs --candidate --expect-source <full-source-sha>";
  try {
    assert.ok(
      process.argv.length === 5 &&
        process.argv[2] === "--candidate" &&
        process.argv[3] === "--expect-source" &&
        /^[0-9a-f]{40}$/.test(process.argv[4]),
      usage,
    );
    const result = check(process.argv[4]);
    console.log(
      JSON.stringify(
        {
          status: result.failures.length
            ? "candidate_over_budget"
            : "candidate_within_limits",
          productionApproval: false,
          ...result,
        },
        null,
        2,
      ),
    );
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    console.error(
      JSON.stringify({
        status: "candidate_invalid",
        productionApproval: false,
        reason: error.message,
      }),
    );
    process.exitCode = 2;
  }
}
