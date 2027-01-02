import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyReleaseSizeLimits,
  reviewedBusinessPolicy,
} from "../frontend/scripts/check-complete-business-budget.mjs";
import { checkReactBundleBudget } from "../scripts/ci/react-bundle-budget.mjs";
import {
  beforeJointSyncRouteLimit as reviewedRouteLimit,
  beforeVoluntaryPasskeyRouteLimit as finalReviewedRouteLimit,
  beforeVoluntaryTotpRouteLimit as voluntaryReviewedRouteLimit,
  beforePublicHeaderRouteLimit as totpReviewedRouteLimit,
  publicHeaderReviewedRouteLimit as headerReviewedRouteLimit,
  accountSecurityUxReviewedRouteLimit,
  beforeJointVisualRouteLimit as combinedReviewedRouteLimit,
  beforeSessionPerformanceRouteLimit as jointVisualReviewedRouteLimit,
  beforeAccountScrollRouteLimit as sessionPerformanceReviewedRouteLimit,
  beforeResponsiveLoginRouteLimit as accountScrollReviewedRouteLimit,
  beforeArchiveTitleRouteLimit as responsiveLoginReviewedRouteLimit,
  beforePublicLayoutRouteLimit as archiveTitleReviewedRouteLimit,
  beforePublicLayoutCiRouteLimit as publicLayoutReviewedRouteLimit,
  beforeRecentVerificationRouteLimit as finalPublicLayoutReviewedRouteLimit,
  beforeFflateMaintenanceRouteLimit as recentVerificationReviewedRouteLimit,
  beforeAccountMotionRouteLimit as fflateMaintenanceReviewedRouteLimit,
  reviewedRouteLimit as accountMotionReviewedRouteLimit,
  beforeMcpAuthorizationRouteLimit,
  normalizeReviewedRoute,
  validateReaderTopology,
} from "../frontend/scripts/check-business-performance-candidate.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "react-budget-"));
  const frontend = path.join(root, "frontend");
  fs.mkdirSync(path.join(frontend, "dist", "assets"), { recursive: true });
  fs.writeFileSync(path.join(frontend, "package.json"), '{"private":true}');
  fs.writeFileSync(
    path.join(frontend, "performance-budget.json"),
    JSON.stringify({
      artifactDirectory: "dist",
      maxTotalBytes: 100,
      maxSingleAssetBytes: 70,
      extensions: [".js", ".css", ".html"],
    }),
  );
  return root;
}

test("React bundle budget measures only in-tree production assets", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "index.html"),
    "x".repeat(10),
  );
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "assets", "app.js"),
    "x".repeat(60),
  );

  assert.equal(checkReactBundleBudget(root).totalBytes, 70);
});

test("React bundle budget rejects a single oversized asset", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "assets", "app.js"),
    "x".repeat(71),
  );

  assert.throws(() => checkReactBundleBudget(root), /exceeds 70 bytes/);
});

test("React bundle budget reads the frozen performance report schema", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const budgetPath = path.join(root, "frontend", "performance-budget.json");
  fs.writeFileSync(
    budgetPath,
    JSON.stringify({
      artifactDirectory: "dist",
      artifact: {
        initialHtmlRawBytes: 10,
        initialJavaScriptRawBytes: 70,
        initialCssRawBytes: 20,
        largestAsyncChunkRawBytes: 30,
        largestDynamicRouteRawBytes: 40,
        totalOutputBytes: 120,
      },
      extensions: [".js", ".css", ".html"],
    }),
  );
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "index.html"),
    "x".repeat(10),
  );
  fs.writeFileSync(
    path.join(root, "frontend", "dist", "assets", "app.js"),
    "x".repeat(60),
  );

  const result = checkReactBundleBudget(root);
  assert.equal(result.totalBytes, 70);
  assert.equal(result.budget.maxTotalBytes, 120);
  assert.equal(result.budget.maxSingleAssetBytes, 70);
});

test("React bundle budget rejects artifact paths outside frontend", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const budgetPath = path.join(root, "frontend", "performance-budget.json");
  fs.writeFileSync(
    budgetPath,
    JSON.stringify({
      artifactDirectory: "../dist",
      maxTotalBytes: 100,
      maxSingleAssetBytes: 100,
    }),
  );

  assert.throws(
    () => checkReactBundleBudget(root),
    /must stay inside frontend/,
  );
});

test("React bundle budget is not applicable before the foundation exists", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "react-budget-empty-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.equal(checkReactBundleBudget(root).applicable, false);
});

test("complete budget requires the reviewed checker, policy and shell baselines", (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const front = path.join(root, "frontend");
  const copy = (file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(
      new URL("../" + file, import.meta.url),
      path.join(root, file),
    );
  };
  const policy = "frontend/performance-business-budget.candidate.json";
  const checker = "frontend/scripts/check-business-performance-candidate.mjs";
  const config = JSON.parse(
    fs.readFileSync(new URL("../" + policy, import.meta.url), "utf8"),
  );
  const files = [policy, checker, ...Object.keys(config.protectedGitBlobs)];
  for (const file of [...files, "frontend/package.json"]) copy(file);
  assert.equal(
    reviewedBusinessPolicy(front).artifactLimits.totalOutputBytes,
    20000000,
  );
  for (const file of files) {
    fs.appendFileSync(path.join(root, file), " ");
    assert.throws(() => reviewedBusinessPolicy(front), /input changed/);
    copy(file);
  }
  fs.writeFileSync(
    path.join(front, "package.json"),
    '{"performanceProfile":"unreviewed"}',
  );
  assert.throws(() => reviewedBusinessPolicy(front), {
    code: "ERR_ASSERTION",
    actual: "unreviewed",
    expected: "complete-business-v1",
  });
});

test("release size limits retain every metric and reject excess in each scope", () => {
  const read = (file) =>
    JSON.parse(
      fs.readFileSync(new URL("../frontend/" + file, import.meta.url), "utf8"),
    );
  const candidate = read("performance-business-budget.candidate.json");
  const frozen = read("performance-budget.json");
  const release = read("performance-release-budget.json");
  const actual = {
    ...frozen.artifact,
    ...candidate.artifactLimits,
    ...release.artifactLimits,
  };
  actual.initialJavaScriptRawBytes =
    frozen.sessionStartup.anonymousInitialJavaScriptRawBytes;
  const authenticatedStartup = {
    ...frozen.sessionStartup.authenticatedJavaScript,
    ...release.authenticatedJavaScriptLimits,
  };
  const report = { actual, authenticatedStartup };
  assert.deepEqual(
    applyReleaseSizeLimits(report, candidate, frozen, release).failures,
    [],
  );
  actual.totalOutputBytes++;
  actual.initialCssGzipBytes++;
  authenticatedStartup.brotliBytes++;
  assert.deepEqual(
    applyReleaseSizeLimits(report, candidate, frozen, release).failures.map(
      ({ metric }) => metric,
    ),
    ["initialCssGzipBytes", "totalOutputBytes", "brotliBytes"],
  );
  assert.throws(
    () =>
      applyReleaseSizeLimits(report, candidate, frozen, {
        ...release,
        artifactLimits: { unknownMetric: 1 },
      }),
    /unknown release size metric/,
  );
  for (const override of [
    { artifactLimits: { totalOutputBytes: 20000001 } },
    { authenticatedJavaScriptLimits: { gzipBytes: 138065 } },
    { authenticatedJavaScriptLimits: { brotliBytes: 119243 } },
    { browserAnonymousJavaScriptRawBytes: 474601 },
  ]) {
    assert.throws(() =>
      applyReleaseSizeLimits(report, candidate, frozen, {
        ...release,
        ...override,
      }),
    );
  }
});

test("complete budget keeps static, login and ordinary JS caps separate", () => {
  const directory = path.resolve("frontend");
  const policy = reviewedBusinessPolicy(directory);
  const frozen = JSON.parse(
    fs.readFileSync(path.join(directory, "performance-budget.json"), "utf8"),
  );
  assert.equal(policy.artifactLimits.totalOutputBytes, 20000000);
  assert.equal(policy.browserAnonymousJavaScriptRawBytes, 474600);
  assert.equal(policy.nonReaderLimits.largestAsyncChunkRawBytes, 88064);
  assert.deepEqual(
    [
      policy.nonReaderLimits.largestDynamicRouteRawBytes,
      policy.nonReaderLimits.largestDynamicRouteGzipBytes,
      policy.nonReaderLimits.largestDynamicRouteBrotliBytes,
    ],
    [398000, 134500, 118000],
  );
  const rightsOwner = policy.reviewedRightsOwnerRouteHeadroomRevision;
  assert.deepEqual(rightsOwner.previousLimits, {
    largestDynamicRouteRawBytes: 394000,
  });
  assert.ok(
    rightsOwner.observedRouteRawBytes >
      rightsOwner.previousLimits.largestDynamicRouteRawBytes,
  );
  assert.ok(
    policy.nonReaderLimits.largestDynamicRouteRawBytes >=
      rightsOwner.observedRouteRawBytes,
  );
  assert.ok(
    policy.nonReaderLimits.largestDynamicRouteRawBytes -
      rightsOwner.observedRouteRawBytes <
      500,
  );
  assert.ok(
    rightsOwner.observedRouteGzipBytes <
      policy.nonReaderLimits.largestDynamicRouteGzipBytes,
  );
  assert.ok(
    rightsOwner.observedRouteBrotliBytes <
      policy.nonReaderLimits.largestDynamicRouteBrotliBytes,
  );
  const breadcrumb = policy.reviewedBreadcrumbRouteHeadroomRevision;
  assert.deepEqual(
    Object.values(breadcrumb.previousLimits),
    [391900, 133600, 117100],
  );
  for (const [observed, key] of [
    [breadcrumb.observedRouteRawBytes, "largestDynamicRouteRawBytes"],
    [breadcrumb.observedRouteGzipBytes, "largestDynamicRouteGzipBytes"],
    [breadcrumb.observedRouteBrotliBytes, "largestDynamicRouteBrotliBytes"],
  ]) {
    const previous = breadcrumb.previousLimits[key];
    const current =
      rightsOwner.previousLimits[key] ?? policy.nonReaderLimits[key];
    assert.ok(observed > previous);
    assert.ok(current >= observed && current - observed < 500);
    assert.ok(current < previous * 1.01);
  }
  const p1 = policy.reviewedInitialPublicationRouteHeadroomRevision;
  assert.deepEqual(Object.values(p1.previousLimits), [391900, 133000, 116800]);
  assert.equal(
    breadcrumb.previousLimits.largestDynamicRouteRawBytes,
    p1.previousLimits.largestDynamicRouteRawBytes,
  );
  for (const [observed, key] of [
    [p1.observedRouteGzipBytes, "largestDynamicRouteGzipBytes"],
    [p1.observedRouteBrotliBytes, "largestDynamicRouteBrotliBytes"],
  ]) {
    assert.ok(
      observed > p1.previousLimits[key] &&
        breadcrumb.previousLimits[key] >= observed &&
        breadcrumb.previousLimits[key] - observed < 200,
    );
  }
  const approved = policy.reviewedEditorialRouteHeadroomRevision;
  assert.deepEqual(
    Object.values(approved.previousLimits),
    [390000, 132000, 116000],
  );
  for (const [observed, key] of [
    [approved.observedRouteRawBytes, "largestDynamicRouteRawBytes"],
    [approved.observedRouteGzipBytes, "largestDynamicRouteGzipBytes"],
    [approved.observedRouteBrotliBytes, "largestDynamicRouteBrotliBytes"],
  ]) {
    assert.ok(observed > approved.previousLimits[key]);
    assert.ok(
      observed <= p1.previousLimits[key] &&
        p1.previousLimits[key] - observed < 300,
    );
  }
  assert.equal(
    approved.scope,
    "Only non-reader dynamic route size; actual post-modularization measurements and narrowly rounded ceilings; preserve all other limits, startup, total artifact and security checks",
  );
  assert.equal(frozen.artifact.initialHtmlRawBytes, 472);
  assert.equal(frozen.artifact.initialHtmlGzipBytes, 333);
  assert.equal(frozen.artifact.initialHtmlBrotliBytes, 214);
  assert.equal(policy.singleAssetLimits["index.html"], 340000);
  assert.equal(policy.nonReaderLimits.largestAsyncChunkGzipBytes, 28850);
  assert.equal(policy.nonReaderLimits.largestAsyncChunkBrotliBytes, 25970);
  assert.equal(
    frozen.sessionStartup.anonymousInitialJavaScriptRawBytes,
    344553,
  );
  assert.equal(frozen.sessionStartup.authenticatedJavaScript.gzipBytes, 138064);
  assert.equal(
    frozen.sessionStartup.authenticatedJavaScript.brotliBytes,
    119242,
  );
  assert.ok(
    policy.singleAssetLimits["src/features/principle/PrincipleViewer.tsx"],
  );
  assert.ok(
    !Object.hasOwn(
      policy.singleAssetLimits,
      "src/features/admin/AdminPage.tsx",
    ),
  );
});

test("reviewed editorial compression headroom is exact and preserves every other route cap", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const route = policy.reviewedAuthEditorialCompressionRevision.path;
  const metric = "largestDynamicRouteGzipBytes";
  const brotli = "largestDynamicRouteBrotliBytes";
  const exceeds = (bytes, candidatePath, candidateMetric = metric) =>
    bytes > reviewedRouteLimit(policy, candidatePath, candidateMetric);
  assert.equal(exceeds(134645, route), false);
  assert.equal(exceeds(135000, route), false);
  assert.equal(exceeds(135001, route), true);
  assert.equal(exceeds(118090, route, brotli), false);
  assert.equal(exceeds(118500, route, brotli), false);
  assert.equal(exceeds(118501, route, brotli), true);
  for (const unrelated of [
    route.slice(1),
    route.slice(0, -1),
    [...route, "unreviewed"],
    ["unreviewed", ...route],
    ["different"],
    [...route.slice(0, -1), "src/features/editorial/OtherForm.tsx"],
  ]) {
    assert.equal(exceeds(134500, unrelated), false);
    assert.equal(exceeds(134501, unrelated), true);
    assert.equal(exceeds(118000, unrelated, brotli), false);
    assert.equal(exceeds(118001, unrelated, brotli), true);
  }
  for (const [key, value] of Object.entries(policy.nonReaderLimits)) {
    if (key !== metric && key !== brotli)
      assert.equal(reviewedRouteLimit(policy, route, key), value);
  }
  const unknown = structuredClone(policy);
  unknown.reviewedAuthEditorialCompressionRevision.path = ["unreviewed"];
  assert.throws(
    () => reviewedRouteLimit(unknown, ["unreviewed"], metric),
    /unreviewed editorial path/,
  );
  const raised = structuredClone(policy);
  raised.reviewedAuthEditorialCompressionRevision.gzipLimit = 134751;
  assert.throws(() => reviewedRouteLimit(raised, route, metric));
  const raisedBrotli = structuredClone(policy);
  raisedBrotli.reviewedAuthEditorialCompressionRevision.brotliLimit = 118251;
  assert.throws(() => reviewedRouteLimit(raisedBrotli, route, brotli));
  const extra = structuredClone(policy);
  extra.reviewedAuthEditorialCompressionRevision.otherPath = ["unreviewed"];
  assert.throws(
    () => reviewedRouteLimit(extra, route, metric),
    /unexpected editorial compression revision/,
  );
});

test("publication route headroom applies only to seven full paths and fifteen reviewed metrics", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const routes = policy.reviewedPublicationRouteHeadroom.routes;
  assert.equal(routes.length, 7);
  assert.equal(
    routes.reduce((n, route) => n + Object.keys(route.limits).length, 0),
    15,
  );
  const restorations = policy.reviewedRoleRestorationHeadroom.routes;
  assert.equal(restorations.length, 4);
  assert.equal(
    restorations.reduce((n, route) => n + Object.keys(route.limits).length, 0),
    5,
  );
  for (const { path: route, observed, limits } of routes) {
    const restoration = restorations.find(
      (candidate) => JSON.stringify(candidate.path) === JSON.stringify(route),
    );
    for (const [metric, value] of Object.entries(limits)) {
      const restoredLimit = restoration?.limits[metric] ?? value;
      const deletion = policy.reviewedFormalDeletionHeadroom.routes.find(
        (candidate) => JSON.stringify(candidate.path) === JSON.stringify(route),
      );
      const current = deletion?.limits[metric] ?? restoredLimit;
      if (restoration && Object.hasOwn(restoration.limits, metric)) {
        assert.equal(restoration.previousLimits[metric], value);
        assert.ok(restoration.observed[metric] > value);
        assert.ok(restoredLimit >= restoration.observed[metric]);
        assert.ok(restoredLimit - restoration.observed[metric] <= 250);
        const changed = structuredClone(policy);
        changed.reviewedRoleRestorationHeadroom.routes.find(
          (candidate) =>
            JSON.stringify(candidate.path) === JSON.stringify(route),
        ).limits[metric] = restoredLimit + 1;
        assert.throws(
          () => beforeMcpAuthorizationRouteLimit(changed, route, metric),
          /unreviewed role restoration route or metric/,
        );
      }
      assert.equal(
        beforeMcpAuthorizationRouteLimit(policy, route, metric),
        current,
      );
      assert.ok(observed[metric] <= value);
      assert.ok(
        current + 1 > beforeMcpAuthorizationRouteLimit(policy, route, metric),
      );
      for (const other of [
        ["unknown", ...route],
        [...route, "unknown"],
        [...route.slice(0, -1), "unknown"],
        ["unknown", ...route.slice(1)],
      ]) {
        assert.equal(
          beforeMcpAuthorizationRouteLimit(policy, other, metric),
          policy.nonReaderLimits[metric],
        );
        assert.ok(
          policy.nonReaderLimits[metric] + 1 >
            beforeMcpAuthorizationRouteLimit(policy, other, metric),
        );
      }
    }
    for (const [metric, original] of Object.entries(policy.nonReaderLimits)) {
      if (Object.hasOwn(limits, metric)) continue;
      const deletion = policy.reviewedFormalDeletionHeadroom.routes.find(
        (candidate) => JSON.stringify(candidate.path) === JSON.stringify(route),
      );
      if (deletion && Object.hasOwn(deletion.limits, metric)) {
        assert.equal(
          beforeMcpAuthorizationRouteLimit(policy, route, metric),
          deletion.limits[metric],
        );
        continue;
      }
      if (
        JSON.stringify(route) ===
          JSON.stringify(
            policy.reviewedAuthEditorialCompressionRevision.path,
          ) &&
        metric === "largestDynamicRouteBrotliBytes"
      ) {
        assert.equal(
          beforeMcpAuthorizationRouteLimit(policy, route, metric),
          118250,
        );
      } else
        assert.equal(
          beforeMcpAuthorizationRouteLimit(policy, route, metric),
          original,
        );
    }
    const unknown = structuredClone(policy);
    unknown.reviewedPublicationRouteHeadroom.routes.push({
      path: ["unknown"],
      observed: {},
      limits: {},
    });
    assert.throws(
      () =>
        beforeMcpAuthorizationRouteLimit(
          unknown,
          route,
          "largestDynamicRouteGzipBytes",
        ),
      /unreviewed publication route or metric/,
    );
    for (const [metric, value] of Object.entries(limits)) {
      const raised = structuredClone(policy);
      raised.reviewedPublicationRouteHeadroom.routes.find(
        (candidate) => JSON.stringify(candidate.path) === JSON.stringify(route),
      ).limits[metric] = value + 1;
      assert.throws(
        () => beforeMcpAuthorizationRouteLimit(raised, route, metric),
        /unreviewed publication route or metric/,
      );
    }
  }
  const unknownRestoration = structuredClone(policy);
  unknownRestoration.reviewedRoleRestorationHeadroom.routes[0].path = [
    "unknown",
  ];
  assert.throws(
    () =>
      beforeMcpAuthorizationRouteLimit(
        unknownRestoration,
        ["unknown"],
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed role restoration route or metric/,
  );
  const unknownRestorationMetric = structuredClone(policy);
  unknownRestorationMetric.reviewedRoleRestorationHeadroom.routes[0].limits.unreviewed = 200000;
  assert.throws(
    () =>
      beforeMcpAuthorizationRouteLimit(
        unknownRestorationMetric,
        routes[0].path,
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed role restoration route or metric/,
  );
  const unknownMetric = structuredClone(policy);
  unknownMetric.reviewedPublicationRouteHeadroom.routes[0].limits.unreviewed = 200000;
  assert.throws(
    () =>
      beforeMcpAuthorizationRouteLimit(
        unknownMetric,
        routes[0].path,
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed publication route or metric/,
  );
});

test("only exact locked SDK entry aliases normalize in reviewed route identity", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const sdk = "node_modules/@simplewebauthn/browser/esm/index.js";
  const resolved = path
    .relative(
      path.resolve("frontend"),
      fs.realpathSync(path.resolve("frontend", sdk)),
    )
    .split(path.sep)
    .join("/");
  const route = policy.reviewedPublicationRouteHeadroom.routes.find(
    (item) => item.path.at(-1) === sdk,
  );
  const alias = [...route.path.slice(0, -1), resolved];
  assert.deepEqual(normalizeReviewedRoute(route.path), route.path);
  assert.deepEqual(normalizeReviewedRoute(alias), route.path);
  for (const unknown of [
    "unknown/" + sdk,
    sdk + ".unknown",
    "unknown/" + resolved,
    resolved + ".unknown",
  ]) {
    const candidate = [...route.path.slice(0, -1), unknown];
    assert.deepEqual(normalizeReviewedRoute(candidate), candidate);
    assert.equal(
      reviewedRouteLimit(
        policy,
        normalizeReviewedRoute(candidate),
        "largestDynamicRouteGzipBytes",
      ),
      134500,
    );
  }
});

test("formal deletion revision calibrates only thirteen measured paths and twenty-nine metrics", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const entries = policy.reviewedFormalDeletionHeadroom.routes;
  assert.equal(entries.length, 13);
  assert.equal(
    entries.reduce((n, item) => n + Object.keys(item.limits).length, 0),
    29,
  );
  const find = (entries, route) =>
    entries.find(
      (entry) => JSON.stringify(entry.path) === JSON.stringify(route),
    );
  for (const { path: route, previousLimits, observed, limits } of entries) {
    const publication = find(
      policy.reviewedPublicationRouteHeadroom.routes,
      route,
    );
    const restoration = find(
      policy.reviewedRoleRestorationHeadroom.routes,
      route,
    );
    for (const [metric, value] of Object.entries(limits)) {
      const earlier =
        restoration?.limits[metric] ??
        publication?.limits[metric] ??
        (JSON.stringify(route) ===
          JSON.stringify(
            policy.reviewedAuthEditorialCompressionRevision.path,
          ) && metric === "largestDynamicRouteBrotliBytes"
          ? 118250
          : (policy.reviewedRightsOwnerRouteHeadroomRevision.previousLimits[
              metric
            ] ?? policy.nonReaderLimits[metric]));
      assert.equal(previousLimits[metric], earlier);
      assert.ok(
        observed[metric] > earlier &&
          value >= observed[metric] &&
          value - observed[metric] <= 250,
      );
      assert.equal(
        beforeMcpAuthorizationRouteLimit(policy, route, metric),
        value,
      );
      assert.ok(
        value + 1 > beforeMcpAuthorizationRouteLimit(policy, route, metric),
      );
      const raised = structuredClone(policy);
      find(raised.reviewedFormalDeletionHeadroom.routes, route).limits[metric] =
        value + 1;
      assert.throws(
        () => beforeMcpAuthorizationRouteLimit(raised, route, metric),
        /unreviewed formal deletion route or metric/,
      );
      for (const unrelated of [
        ["unknown", ...route],
        [...route, "unknown"],
        [...route.slice(0, -1), "unknown"],
      ]) {
        assert.equal(
          beforeMcpAuthorizationRouteLimit(policy, unrelated, metric),
          policy.nonReaderLimits[metric],
        );
        assert.ok(
          policy.nonReaderLimits[metric] + 1 >
            beforeMcpAuthorizationRouteLimit(policy, unrelated, metric),
        );
      }
    }
    for (const [metric, original] of Object.entries(policy.nonReaderLimits)) {
      if (Object.hasOwn(limits, metric)) continue;
      assert.equal(
        beforeMcpAuthorizationRouteLimit(policy, route, metric),
        restoration?.limits[metric] ?? publication?.limits[metric] ?? original,
      );
    }
  }
  const unknownPath = structuredClone(policy);
  unknownPath.reviewedFormalDeletionHeadroom.routes[0].path = ["unknown"];
  assert.throws(
    () =>
      beforeMcpAuthorizationRouteLimit(
        unknownPath,
        ["unknown"],
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed formal deletion route or metric/,
  );
  const unknownMetric = structuredClone(policy);
  unknownMetric.reviewedFormalDeletionHeadroom.routes[0].limits.unknown = 123;
  assert.throws(
    () =>
      beforeMcpAuthorizationRouteLimit(
        unknownMetric,
        entries[0].path,
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed formal deletion route or metric/,
  );
});

test("MCP authorization revision calibrates only ten measured paths and twenty-two exact metrics", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedMcpAuthorizationHeadroom;
  const entries = revision.routes;
  assert.equal(revision.baseCommit, "36c5ee403b1a24344b8abd134f123041276e4b48");
  assert.equal(
    revision.measuredPatchSha256,
    "85e56978de1935b690db3d50ab53f7e6dcf50da2e2aa999de5049393e57b2817",
  );
  assert.equal(entries.length, 10);
  assert.equal(
    entries.reduce((n, route) => n + Object.keys(route.limits).length, 0),
    22,
  );
  for (const { path: route, previousLimits, observed, limits } of entries) {
    for (const [metric, value] of Object.entries(limits)) {
      const historical = beforeMcpAuthorizationRouteLimit(
        policy,
        route,
        metric,
      );
      assert.equal(previousLimits[metric], historical);
      assert.ok(
        observed[metric] > historical && observed[metric] - historical <= 277,
      );
      assert.ok(
        value >= observed[metric] &&
          value - observed[metric] <= 49 &&
          (value - historical) / historical < 0.01,
      );
      assert.equal(reviewedRouteLimit(policy, route, metric), value);
      assert.ok(value + 1 > reviewedRouteLimit(policy, route, metric));
      const raised = structuredClone(policy);
      raised.reviewedMcpAuthorizationHeadroom.routes.find(
        (entry) => JSON.stringify(entry.path) === JSON.stringify(route),
      ).limits[metric] = value + 1;
      assert.throws(
        () => reviewedRouteLimit(raised, route, metric),
        /unreviewed MCP authorization route or metric/,
      );
      for (const unrelated of [
        ["unknown", ...route],
        [...route, "unknown"],
        [...route.slice(0, -1), "unknown"],
      ]) {
        assert.equal(
          reviewedRouteLimit(policy, unrelated, metric),
          beforeMcpAuthorizationRouteLimit(policy, unrelated, metric),
        );
      }
    }
    for (const metric of Object.keys(policy.nonReaderLimits)) {
      if (!Object.hasOwn(limits, metric)) {
        assert.equal(
          reviewedRouteLimit(policy, route, metric),
          beforeMcpAuthorizationRouteLimit(policy, route, metric),
        );
      }
    }
  }
  const unknownPath = structuredClone(policy);
  unknownPath.reviewedMcpAuthorizationHeadroom.routes[0].path = ["unknown"];
  assert.throws(
    () =>
      reviewedRouteLimit(
        unknownPath,
        ["unknown"],
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed MCP authorization route or metric/,
  );
  const unknownMetric = structuredClone(policy);
  unknownMetric.reviewedMcpAuthorizationHeadroom.routes[0].limits.unreviewed = 123;
  assert.throws(
    () =>
      reviewedRouteLimit(
        unknownMetric,
        entries[0].path,
        "largestDynamicRouteGzipBytes",
      ),
    /unreviewed MCP authorization route or metric/,
  );
});

test("joint review preserves approved rights raw limit and prior authentication route caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const metric = "largestDynamicRouteRawBytes";
  assert.equal(reviewedRouteLimit(policy, ["unrelated"], metric), 398000);
  const unauthorized = structuredClone(policy);
  unauthorized.nonReaderLimits[metric]++;
  assert.throws(() => reviewedRouteLimit(unauthorized, ["unrelated"], metric));
  const alteredHistory = structuredClone(policy);
  alteredHistory.reviewedRightsOwnerRouteHeadroomRevision.previousLimits[
    metric
  ]++;
  assert.throws(() =>
    reviewedRouteLimit(alteredHistory, ["unrelated"], metric),
  );
});

test("joint sync exact existing compressed paths retain historical and generic caps", () => {
  const policy = JSON.parse(
    fs.readFileSync(
      new URL(
        "../frontend/performance-business-budget.candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const revision = policy.reviewedJointSyncHeadroom;
  assert.equal(revision.routes.length, 10);
  let metrics = 0;
  for (const route of revision.routes)
    for (const [metric, limit] of Object.entries(route.limits)) {
      metrics++;
      assert.equal(
        reviewedRouteLimit(policy, route.path, metric),
        route.previousLimits[metric],
      );
      assert.equal(finalReviewedRouteLimit(policy, route.path, metric), limit);
      assert.ok(route.observed[metric] - route.previousLimits[metric] < 200);
      assert.equal(limit, Math.ceil(route.observed[metric] / 50) * 50);
      const tampered = structuredClone(policy);
      tampered.reviewedJointSyncHeadroom.routes.find(
        (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
      ).limits[metric] += 50;
      assert.throws(() =>
        finalReviewedRouteLimit(tampered, route.path, metric),
      );
    }
  assert.equal(metrics, 20);
  for (const metric of Object.keys(revision.routes[0].limits))
    assert.equal(
      finalReviewedRouteLimit(policy, ["unrelated"], metric),
      reviewedRouteLimit(policy, ["unrelated"], metric),
    );
});

test("voluntary passkey confirmation only calibrates measured existing paths and retains original thresholds", () => {
  const policy = JSON.parse(
    fs.readFileSync(
      new URL(
        "../frontend/performance-business-budget.candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const revision = policy.reviewedVoluntaryPasskeyHeadroom;
  assert.equal(revision.routes.length, 11);
  let metrics = 0;
  for (const route of revision.routes)
    for (const [metric, limit] of Object.entries(route.limits)) {
      metrics++;
      assert.equal(
        finalReviewedRouteLimit(policy, route.path, metric),
        route.previousLimits[metric],
      );
      assert.equal(
        voluntaryReviewedRouteLimit(policy, route.path, metric),
        limit,
      );
      assert.equal(limit, Math.ceil(route.observed[metric] / 50) * 50);
      assert.ok(route.observed[metric] - route.previousLimits[metric] < 200);
      const tampered = structuredClone(policy);
      tampered.reviewedVoluntaryPasskeyHeadroom.routes.find(
        (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
      ).limits[metric] += 50;
      assert.throws(() =>
        voluntaryReviewedRouteLimit(tampered, route.path, metric),
      );
    }
  assert.equal(metrics, 25);
  for (const metric of Object.keys(revision.routes[0].limits))
    assert.equal(
      voluntaryReviewedRouteLimit(policy, ["unrelated"], metric),
      finalReviewedRouteLimit(policy, ["unrelated"], metric),
    );
});

test("voluntary TOTP applies only four measured raw caps and preserves all compressed and generic limits", () => {
  const policy = JSON.parse(
    fs.readFileSync(
      new URL(
        "../frontend/performance-business-budget.candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const revision = policy.reviewedVoluntaryTotpHeadroom;
  assert.equal(revision.routes.length, 4);
  const metric = "largestDynamicRouteRawBytes";
  for (const route of revision.routes) {
    assert.deepEqual(Object.keys(route.limits), [metric]);
    assert.equal(
      voluntaryReviewedRouteLimit(policy, route.path, metric),
      route.previousLimits[metric],
    );
    assert.equal(
      totpReviewedRouteLimit(policy, route.path, metric),
      Math.ceil(route.observed[metric] / 50) * 50,
    );
    assert.ok(route.observed[metric] - route.previousLimits[metric] < 200);
    for (const compressed of [
      "largestDynamicRouteGzipBytes",
      "largestDynamicRouteBrotliBytes",
    ])
      assert.equal(
        totpReviewedRouteLimit(policy, route.path, compressed),
        voluntaryReviewedRouteLimit(policy, route.path, compressed),
      );
    const tampered = structuredClone(policy);
    tampered.reviewedVoluntaryTotpHeadroom.routes.find(
      (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
    ).limits[metric] += 50;
    assert.throws(() => totpReviewedRouteLimit(tampered, route.path, metric));
  }
  assert.equal(
    totpReviewedRouteLimit(policy, ["unrelated"], metric),
    voluntaryReviewedRouteLimit(policy, ["unrelated"], metric),
  );
});

test("public header applies only 30 measured metrics on 15 exact existing routes", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedPublicHeaderHeadroom;
  assert.equal(revision.routes.length, 15);
  const metrics = [
    "largestDynamicRouteRawBytes",
    "largestDynamicRouteGzipBytes",
    "largestDynamicRouteBrotliBytes",
  ];
  let measuredMetrics = 0;
  for (const route of revision.routes) {
    for (const metric of metrics) {
      const previous = totpReviewedRouteLimit(policy, route.path, metric);
      if (!Object.hasOwn(route.limits, metric)) {
        assert.equal(
          headerReviewedRouteLimit(policy, route.path, metric),
          previous,
        );
        continue;
      }
      measuredMetrics++;
      assert.equal(route.previousLimits[metric], previous);
      assert.ok(route.observed[metric] > previous);
      const minimum = Math.ceil(route.observed[metric] / 50) * 50;
      assert.equal(
        headerReviewedRouteLimit(policy, route.path, metric),
        minimum,
      );
      assert.ok((minimum - previous) / previous <= 0.003);
      const tampered = structuredClone(policy);
      tampered.reviewedPublicHeaderHeadroom.routes.find(
        (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
      ).limits[metric] += 50;
      assert.throws(() =>
        headerReviewedRouteLimit(tampered, route.path, metric),
      );
    }
  }
  assert.equal(measuredMetrics, 30);
  for (const metric of metrics)
    assert.equal(
      headerReviewedRouteLimit(policy, ["unrelated"], metric),
      totpReviewedRouteLimit(policy, ["unrelated"], metric),
    );
  const extra = structuredClone(policy);
  extra.reviewedPublicHeaderHeadroom.routes.push({
    path: ["unrelated"],
    limits: {},
  });
  assert.throws(() =>
    headerReviewedRouteLimit(extra, ["unrelated"], metrics[0]),
  );
});

test("account security UX admits only the twelve measured paths and twenty-six measured caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedAccountSecurityUxHeadroom;
  assert.equal(revision.routes.length, 12);
  let metrics = 0;
  const raw = "largestDynamicRouteRawBytes",
    gzip = "largestDynamicRouteGzipBytes",
    brotli = "largestDynamicRouteBrotliBytes";
  for (const route of revision.routes) {
    for (const metric of [raw, gzip, brotli]) {
      const previous = totpReviewedRouteLimit(policy, route.path, metric);
      if (!Object.hasOwn(route.limits, metric)) {
        assert.equal(
          accountSecurityUxReviewedRouteLimit(policy, route.path, metric),
          previous,
        );
        continue;
      }
      metrics++;
      assert.equal(previous, route.previousLimits[metric]);
      const observed = route.observed[metric];
      const expected = Math.ceil(observed / 50) * 50;
      assert.ok(observed > previous && observed - previous <= 500);
      assert.ok(
        expected - observed < 50 && (expected - previous) / previous < 0.003,
      );
      assert.equal(
        accountSecurityUxReviewedRouteLimit(policy, route.path, metric),
        expected,
      );
      assert.ok(
        expected + 1 >
          accountSecurityUxReviewedRouteLimit(policy, route.path, metric),
      );
      for (const field of ["limits", "observed", "previousLimits"]) {
        const tampered = structuredClone(policy);
        const record = tampered.reviewedAccountSecurityUxHeadroom.routes.find(
          (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
        );
        record[field][metric]++;
        assert.throws(
          () =>
            accountSecurityUxReviewedRouteLimit(tampered, route.path, metric),
          /unreviewed/,
        );
      }
    }
  }
  assert.equal(metrics, 26);
  for (const metric of [raw, gzip, brotli]) {
    assert.equal(
      accountSecurityUxReviewedRouteLimit(policy, ["unrelated"], metric),
      totpReviewedRouteLimit(policy, ["unrelated"], metric),
    );
  }
  for (const mutate of [
    (r) => r.routes.push({ ...r.routes[0], path: ["unrelated"] }),
    (r) => r.routes.pop(),
    (r) => {
      r.routes[0].limits[raw] = 999999;
    },
    (r) => {
      r.productManifestSha256 = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedAccountSecurityUxHeadroom);
    assert.throws(
      () => accountSecurityUxReviewedRouteLimit(tampered, ["unrelated"], raw),
      /unreviewed/,
    );
  }
});

test("independently reviewed header and account routes compose without accumulating overlapping headroom", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const paths = new Map();
  for (const revision of [
    policy.reviewedPublicHeaderHeadroom,
    policy.reviewedAccountSecurityUxHeadroom,
  ])
    for (const route of revision.routes)
      paths.set(JSON.stringify(route.path), route.path);
  paths.set("unrelated", ["unrelated"]);
  for (const route of paths.values()) {
    for (const metric of [
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteGzipBytes",
      "largestDynamicRouteBrotliBytes",
    ]) {
      const header = headerReviewedRouteLimit(policy, route, metric);
      const account = accountSecurityUxReviewedRouteLimit(
        policy,
        route,
        metric,
      );
      const effective = combinedReviewedRouteLimit(policy, route, metric);
      assert.equal(effective, Math.max(header, account));
      assert.ok(effective + 1 > Math.max(header, account));
    }
  }
  for (const name of [
    "reviewedPublicHeaderHeadroom",
    "reviewedAccountSecurityUxHeadroom",
  ]) {
    const tampered = structuredClone(policy);
    tampered[name].routes.push({ path: ["unrelated"], limits: {} });
    assert.throws(
      () =>
        combinedReviewedRouteLimit(
          tampered,
          ["unrelated"],
          "largestDynamicRouteRawBytes",
        ),
      /unreviewed/,
    );
  }
});

test("joint visual revision admits only 32 measured caps on 14 exact routes", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedJointVisualHeadroom;
  assert.equal(revision.routes.length, 14);
  let measuredCount = 0;
  const metrics = [
    "largestDynamicRouteRawBytes",
    "largestDynamicRouteGzipBytes",
    "largestDynamicRouteBrotliBytes",
  ];
  for (const route of revision.routes) {
    for (const metric of metrics) {
      const previous = combinedReviewedRouteLimit(policy, route.path, metric);
      if (!Object.hasOwn(route.limits, metric)) {
        assert.equal(
          jointVisualReviewedRouteLimit(policy, route.path, metric),
          previous,
        );
        continue;
      }
      measuredCount++;
      assert.equal(previous, route.previousLimits[metric]);
      const observed = route.observed[metric],
        expected = Math.ceil(observed / 50) * 50;
      assert.ok(
        observed > previous &&
          expected - previous <= 1150 &&
          (expected - previous) / previous < 0.009,
      );
      assert.equal(
        jointVisualReviewedRouteLimit(policy, route.path, metric),
        expected,
      );
      assert.ok(
        expected + 1 >
          jointVisualReviewedRouteLimit(policy, route.path, metric),
      );
      for (const field of ["limits", "observed", "previousLimits"]) {
        const tampered = structuredClone(policy);
        tampered.reviewedJointVisualHeadroom.routes.find(
          (other) => JSON.stringify(other.path) === JSON.stringify(route.path),
        )[field][metric]++;
        assert.throws(
          () => jointVisualReviewedRouteLimit(tampered, route.path, metric),
          /unreviewed/,
        );
      }
    }
  }
  assert.equal(measuredCount, 32);
  for (const metric of metrics)
    assert.equal(
      jointVisualReviewedRouteLimit(policy, ["unrelated"], metric),
      combinedReviewedRouteLimit(policy, ["unrelated"], metric),
    );
  for (const mutate of [
    (r) => r.routes.push({ ...r.routes[0], path: ["unrelated"] }),
    (r) => r.routes.pop(),
    (r) => {
      r.routes[0].limits.unreviewed = 1;
    },
    (r) => {
      r.measuredSourceTree = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedJointVisualHeadroom);
    assert.throws(
      () => jointVisualReviewedRouteLimit(tampered, ["unrelated"], metrics[0]),
      /unreviewed/,
    );
  }
});

test("session performance admits only two precisely measured QR route compressed caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedSessionPerformanceHeadroom;
  assert.equal(revision.routes.length, 1);
  const route = revision.routes[0],
    gzip = "largestDynamicRouteGzipBytes",
    brotli = "largestDynamicRouteBrotliBytes",
    raw = "largestDynamicRouteRawBytes";
  assert.deepEqual(route.path, [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
    "src/features/account/security/SecurityWorkspace.tsx",
    "src/features/account/security/TotpQr.tsx",
  ]);
  assert.deepEqual(route.previousLimits, { [gzip]: 135700, [brotli]: 118950 });
  assert.deepEqual(route.observed, { [gzip]: 135784, [brotli]: 118971 });
  assert.deepEqual(route.limits, { [gzip]: 135800, [brotli]: 119000 });
  for (const metric of [gzip, brotli]) {
    assert.equal(
      jointVisualReviewedRouteLimit(policy, route.path, metric),
      route.previousLimits[metric],
    );
    assert.equal(
      sessionPerformanceReviewedRouteLimit(policy, route.path, metric),
      route.limits[metric],
    );
    assert.ok(
      route.limits[metric] + 1 >
        sessionPerformanceReviewedRouteLimit(policy, route.path, metric),
    );
    for (const field of ["limits", "observed", "previousLimits"]) {
      const tampered = structuredClone(policy);
      tampered.reviewedSessionPerformanceHeadroom.routes[0][field][metric]++;
      assert.throws(
        () =>
          sessionPerformanceReviewedRouteLimit(tampered, route.path, metric),
        /unreviewed/,
      );
    }
  }
  assert.equal(
    sessionPerformanceReviewedRouteLimit(policy, route.path, raw),
    jointVisualReviewedRouteLimit(policy, route.path, raw),
  );
  for (const metric of [raw, gzip, brotli])
    assert.equal(
      sessionPerformanceReviewedRouteLimit(policy, ["unrelated"], metric),
      jointVisualReviewedRouteLimit(policy, ["unrelated"], metric),
    );
  for (const mutate of [
    (r) => r.routes.push({ ...r.routes[0], path: ["unrelated"] }),
    (r) => {
      r.routes[0].limits[raw] = 999999;
    },
    (r) => {
      r.measuredSourceTree = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedSessionPerformanceHeadroom);
    assert.throws(
      () => sessionPerformanceReviewedRouteLimit(tampered, ["unrelated"], raw),
      /unreviewed/,
    );
  }
});

test("account scroll admits only six measured caps on two exact account routes", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedAccountScrollHeadroom;
  const metrics = [
    "largestDynamicRouteRawBytes",
    "largestDynamicRouteGzipBytes",
    "largestDynamicRouteBrotliBytes",
  ];
  const base = [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
  ];
  const routes = [
    {
      path: [...base, "src/features/account/OwnTickets.tsx"],
      previous: [398700, 134950, 118050],
      observed: [401394, 135929, 118882],
      limits: [401400, 135950, 118900],
    },
    {
      path: [
        ...base,
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previous: [398000, 135800, 119000],
      observed: [398278, 136805, 119901],
      limits: [398300, 136850, 119950],
    },
  ];
  assert.equal(revision.routes.length, 2);
  for (const [index, expected] of routes.entries()) {
    const route = revision.routes[index];
    assert.deepEqual(route.path, expected.path);
    for (const [i, metric] of metrics.entries()) {
      assert.equal(route.previousLimits[metric], expected.previous[i]);
      assert.equal(route.observed[metric], expected.observed[i]);
      assert.equal(route.limits[metric], expected.limits[i]);
      assert.equal(
        sessionPerformanceReviewedRouteLimit(policy, route.path, metric),
        expected.previous[i],
      );
      assert.equal(
        accountScrollReviewedRouteLimit(policy, route.path, metric),
        expected.limits[i],
      );
      assert.ok(
        expected.limits[i] + 1 >
          accountScrollReviewedRouteLimit(policy, route.path, metric),
      );
      for (const field of ["previousLimits", "observed", "limits"]) {
        const tampered = structuredClone(policy);
        tampered.reviewedAccountScrollHeadroom.routes[index][field][metric]++;
        assert.throws(
          () => accountScrollReviewedRouteLimit(tampered, route.path, metric),
          /unreviewed/,
        );
      }
    }
  }
  for (const route of [
    ["unrelated"],
    [...base],
    [...routes[0].path, "unrelated"],
  ]) {
    for (const metric of metrics)
      assert.equal(
        accountScrollReviewedRouteLimit(policy, route, metric),
        sessionPerformanceReviewedRouteLimit(policy, route, metric),
      );
  }
  for (const mutate of [
    (r) => r.routes.push({ ...r.routes[0], path: ["unrelated"] }),
    (r) => r.routes.pop(),
    (r) => {
      r.routes[0].limits.unreviewed = 1;
    },
    (r) => {
      r.measuredSourceTree = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedAccountScrollHeadroom);
    assert.throws(
      () =>
        accountScrollReviewedRouteLimit(tampered, ["unrelated"], metrics[0]),
      /unreviewed/,
    );
  }
});

test("responsive login admits only two measured Brotli caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedResponsiveLoginHeadroom;
  const metric = "largestDynamicRouteBrotliBytes";
  assert.equal(revision.routes.length, 2);
  const expected = [
    [118900, 118902, 118950],
    [118500, 118515, 118550],
  ];
  for (const [index, route] of revision.routes.entries()) {
    assert.deepEqual(
      [
        route.previousLimits[metric],
        route.observed[metric],
        route.limits[metric],
      ],
      expected[index],
    );
    assert.equal(
      accountScrollReviewedRouteLimit(policy, route.path, metric),
      expected[index][0],
    );
    assert.equal(
      responsiveLoginReviewedRouteLimit(policy, route.path, metric),
      expected[index][2],
    );
    for (const field of ["previousLimits", "observed", "limits"]) {
      const tampered = structuredClone(policy);
      tampered.reviewedResponsiveLoginHeadroom.routes[index][field][metric]++;
      assert.throws(
        () => responsiveLoginReviewedRouteLimit(tampered, route.path, metric),
        /unreviewed/,
      );
    }
    for (const other of [
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteGzipBytes",
    ])
      assert.equal(
        responsiveLoginReviewedRouteLimit(policy, route.path, other),
        accountScrollReviewedRouteLimit(policy, route.path, other),
      );
  }
  for (const route of [
    ["unrelated"],
    [...revision.routes[0].path, "unrelated"],
  ])
    assert.equal(
      responsiveLoginReviewedRouteLimit(policy, route, metric),
      accountScrollReviewedRouteLimit(policy, route, metric),
    );
});

test("archive title admits only two measured gzip caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedArchiveTitleHeadroom;
  const metric = "largestDynamicRouteGzipBytes";
  assert.equal(revision.routes.length, 2);
  const expected = [
    [144450, 144454, 144500],
    [136700, 136707, 136750],
  ];
  for (const [index, route] of revision.routes.entries()) {
    assert.deepEqual(
      [
        route.previousLimits[metric],
        route.observed[metric],
        route.limits[metric],
      ],
      expected[index],
    );
    assert.equal(
      responsiveLoginReviewedRouteLimit(policy, route.path, metric),
      expected[index][0],
    );
    assert.equal(
      archiveTitleReviewedRouteLimit(policy, route.path, metric),
      expected[index][2],
    );
    for (const field of ["previousLimits", "observed", "limits"]) {
      const tampered = structuredClone(policy);
      tampered.reviewedArchiveTitleHeadroom.routes[index][field][metric]++;
      assert.throws(
        () => archiveTitleReviewedRouteLimit(tampered, route.path, metric),
        /unreviewed/,
      );
    }
    for (const other of [
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteBrotliBytes",
    ])
      assert.equal(
        archiveTitleReviewedRouteLimit(policy, route.path, other),
        responsiveLoginReviewedRouteLimit(policy, route.path, other),
      );
  }
  for (const route of [
    ["unrelated"],
    [...revision.routes[0].path, "unrelated"],
  ])
    assert.equal(
      archiveTitleReviewedRouteLimit(policy, route, metric),
      responsiveLoginReviewedRouteLimit(policy, route, metric),
    );
  const tampered = structuredClone(policy);
  tampered.reviewedArchiveTitleHeadroom.routes.push({
    ...revision.routes[0],
    path: ["unrelated"],
  });
  assert.throws(
    () => archiveTitleReviewedRouteLimit(tampered, ["unrelated"], metric),
    /unreviewed/,
  );
});

test("recent verification admits exactly the 21 approved existing route metrics", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedRecentVerificationHeadroom;
  const expected = [
    [401400, 401429, 401450],
    [398300, 399659, 399700],
    [136850, 137176, 137200],
    [119950, 120298, 120300],
    [118500, 118542, 118550],
    [119500, 119536, 119550],
    [123150, 123193, 123200],
    [406400, 406454, 406500],
    [126350, 126386, 126400],
    [121300, 121356, 121400],
    [402000, 402011, 402050],
    [124500, 124549, 124550],
    [121600, 121630, 121650],
    [402200, 402205, 402250],
    [124750, 124823, 124850],
    [119750, 119793, 119800],
    [397750, 397762, 397800],
    [122950, 122986, 123000],
    [118350, 118383, 118400],
    [121550, 121576, 121600],
    [119700, 119739, 119750],
  ];
  const metrics = [
    "largestDynamicRouteRawBytes",
    "largestDynamicRouteGzipBytes",
    "largestDynamicRouteBrotliBytes",
  ];
  const measured = [];
  for (const [index, route] of revision.routes.entries()) {
    for (const metric of metrics) {
      const previous = archiveTitleReviewedRouteLimit(
        policy,
        route.path,
        metric,
      );
      if (!Object.hasOwn(route.limits, metric)) {
        assert.equal(
          recentVerificationReviewedRouteLimit(policy, route.path, metric),
          finalPublicLayoutReviewedRouteLimit(policy, route.path, metric),
        );
        continue;
      }
      assert.equal(previous, route.previousLimits[metric]);
      const observed = route.observed[metric],
        limit = route.limits[metric];
      measured.push([previous, observed, limit]);
      assert.equal(
        recentVerificationReviewedRouteLimit(policy, route.path, metric),
        Math.max(
          limit,
          finalPublicLayoutReviewedRouteLimit(policy, route.path, metric),
        ),
      );
      for (const field of ["previousLimits", "observed", "limits"]) {
        const tampered = structuredClone(policy);
        tampered.reviewedRecentVerificationHeadroom.routes[index][field][
          metric
        ]++;
        assert.throws(
          () =>
            recentVerificationReviewedRouteLimit(tampered, route.path, metric),
          /unreviewed/,
        );
      }
    }
  }
  assert.deepEqual(measured, expected);
  const recentCaps = new Map(
    revision.routes.flatMap((route) =>
      Object.entries(route.limits).map(([metric, limit]) => [
        JSON.stringify([route.path, metric]),
        limit,
      ]),
    ),
  );
  const layoutCaps = [
    ...policy.reviewedPublicLayoutHeadroom.routes,
    ...policy.reviewedPublicLayoutCiHeadroom.routes,
  ];
  let overlap = 0;
  for (const route of layoutCaps)
    for (const [metric, layoutLimit] of Object.entries(route.limits)) {
      const recent = recentCaps.get(JSON.stringify([route.path, metric]));
      if (recent !== undefined) overlap++;
      assert.equal(
        recentVerificationReviewedRouteLimit(policy, route.path, metric),
        Math.max(layoutLimit, recent ?? 0),
      );
    }
  assert.equal(overlap, 10);
  // The newly mandatory optional UI chunk receives no exception. Its entire
  // route remains under the ordinary limits checked by the strict artifact job.
  const lazyPath = [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
    "src/features/account/security/SecurityWorkspace.tsx",
    "src/features/account/security/RecentVerificationStatus.tsx",
  ];
  for (const route of [
    ["unrelated"],
    lazyPath,
    [...revision.routes[0].path, "unrelated"],
  ]) {
    for (const metric of metrics) {
      assert.equal(
        recentVerificationReviewedRouteLimit(policy, route, metric),
        finalPublicLayoutReviewedRouteLimit(policy, route, metric),
      );
    }
  }
  for (const metric of metrics) {
    assert.equal(
      recentVerificationReviewedRouteLimit(policy, lazyPath, metric),
      policy.nonReaderLimits[metric],
    );
  }
  const tampered = structuredClone(policy);
  tampered.reviewedRecentVerificationHeadroom.routes.push({
    ...revision.routes[0],
    path: lazyPath,
  });
  assert.throws(
    () => recentVerificationReviewedRouteLimit(tampered, lazyPath, metrics[0]),
    /unreviewed/,
  );
});

test("fflate maintenance admits exactly three approved existing gzip caps and preserves every other reviewed metric", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedFflateMaintenanceHeadroom;
  const gzip = "largestDynamicRouteGzipBytes";
  const metrics = [
    "largestDynamicRouteRawBytes",
    gzip,
    "largestDynamicRouteBrotliBytes",
  ];
  const adminPrefix = [
    "src/routes/admin.tsx",
    "src/features/admin/AdminPage.tsx",
    "src/features/editorial/EditorialEntry.tsx",
    "src/features/editorial/RecordWorkspace.tsx",
    "src/features/editorial/RecordDetails.tsx",
  ];
  const publicationForm = "src/features/editorial/PublicationForm.tsx";
  const reauth = "src/features/editorial/PublicationReauth.tsx";
  const sdk = "node_modules/@simplewebauthn/browser/esm/index.js";
  const expected = [
    [
      [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      137200,
      137202,
      137250,
    ],
    [[...adminPrefix, publicationForm, reauth], 140750, 140754, 140800],
    [[...adminPrefix, reauth, sdk], 142250, 142261, 142300],
  ];
  assert.deepEqual(
    revision.routes.map((route) => [
      route.path,
      route.previousLimits[gzip],
      route.observed[gzip],
      route.limits[gzip],
    ]),
    expected,
  );
  for (const route of revision.routes) {
    for (const field of ["previousLimits", "observed", "limits"])
      assert.deepEqual(Object.keys(route[field]), [gzip]);
  }
  const paths = new Map();
  function collect(value) {
    if (value === null || typeof value !== "object") return;
    if (
      Array.isArray(value.path) &&
      value.path.every((part) => typeof part === "string")
    )
      paths.set(JSON.stringify(value.path), value.path);
    for (const child of Object.values(value)) collect(child);
  }
  collect(policy);
  for (const route of [
    ["unrelated"],
    [...adminPrefix, publicationForm, reauth, sdk],
    ...expected.map(([route]) => [...route, "unrelated"]),
  ])
    paths.set(JSON.stringify(route), route);
  const approved = new Map(
    expected.map(([route, previous, , limit]) => [
      JSON.stringify(route),
      { previous, limit },
    ]),
  );
  let changed = 0;
  for (const [key, route] of paths) {
    for (const metric of metrics) {
      const previous = recentVerificationReviewedRouteLimit(
        policy,
        route,
        metric,
      );
      const current = fflateMaintenanceReviewedRouteLimit(
        policy,
        route,
        metric,
      );
      const cap = approved.get(key);
      if (cap && metric === gzip) {
        assert.equal(previous, cap.previous);
        assert.equal(current, cap.limit);
        assert.equal(current - previous, 50);
        changed++;
      } else assert.equal(current, previous);
    }
  }
  assert.equal(changed, 3);
  assert.equal(
    fflateMaintenanceReviewedRouteLimit(
      policy,
      [...adminPrefix, publicationForm, reauth, sdk],
      gzip,
    ),
    144500,
  );
  for (const [index, route] of revision.routes.entries()) {
    for (const field of ["previousLimits", "observed", "limits"]) {
      const tampered = structuredClone(policy);
      tampered.reviewedFflateMaintenanceHeadroom.routes[index][field][gzip]++;
      assert.throws(
        () => fflateMaintenanceReviewedRouteLimit(tampered, route.path, gzip),
        /unreviewed/,
      );
    }
  }
  for (const mutate of [
    (review) => review.routes[2].path.splice(5, 0, publicationForm),
    (review) => {
      review.routes[0].limits.largestDynamicRouteRawBytes = 1;
    },
    (review) =>
      review.routes.push({ ...review.routes[0], path: ["unrelated"] }),
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedFflateMaintenanceHeadroom);
    assert.throws(
      () => fflateMaintenanceReviewedRouteLimit(tampered, expected[0][0], gzip),
      /unreviewed/,
    );
  }
});

test("reader topology retains both historical paths and requires the full actual nested entries", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const mappings = policy.reviewedReaderTopology.paths;
  const routes = mappings.map((mapping) => ({ path: mapping.actual }));
  assert.equal(mappings.length, 2);
  assert.deepEqual(
    validateReaderTopology(policy, routes),
    mappings.map((mapping) => mapping.actual),
  );
  for (const index of [0, 1]) {
    const wrong = structuredClone(policy);
    wrong.reviewedReaderTopology.paths[index].actual.pop();
    assert.throws(
      () => validateReaderTopology(wrong, routes),
      /unreviewed reader topology/,
    );
    const removed = routes.filter((_, i) => i !== index);
    assert.throws(
      () => validateReaderTopology(policy, removed),
      /missing required full reader path/,
    );
  }
  const old = structuredClone(policy);
  old.requiredNestedBusinessPaths.pop();
  assert.throws(
    () => validateReaderTopology(old, routes),
    /historical required nested paths changed/,
  );
  const entry = structuredClone(policy);
  entry.requiredBusinessEntries = entry.requiredBusinessEntries.filter(
    (item) => !item.endsWith("ArchiveReaderEntry.tsx"),
  );
  assert.throws(
    () => validateReaderTopology(entry, routes),
    /missing required reader entry/,
  );
  assert.throws(
    () =>
      validateReaderTopology(
        policy,
        mappings.map((mapping) => ({ path: mapping.historical })),
      ),
    /missing required full reader path/,
  );
});

test("public layout admits only eleven exact measured Brotli caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedPublicLayoutHeadroom;
  const metric = "largestDynamicRouteBrotliBytes";
  const expected = [
    {
      path: [
        "src/routes/account.tsx",
        "src/features/account/AccountPage.tsx",
        "src/features/account/security/SecurityWorkspace.tsx",
        "src/features/account/security/TotpQr.tsx",
      ],
      previous: 119950,
      observed: 119955,
      limit: 120000,
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordComposerForm.tsx",
      ],
      previous: 118500,
      observed: 118531,
      limit: 118550,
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
      previous: 119500,
      observed: 119536,
      limit: 119550,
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
      previous: 123150,
      observed: 123164,
      limit: 123200,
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
      previous: 126350,
      observed: 126357,
      limit: 126400,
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
      previous: 121300,
      observed: 121339,
      limit: 121350,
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
      previous: 124500,
      observed: 124532,
      limit: 124550,
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/EditorialEntry.tsx",
        "src/features/editorial/SectionWorkspace.tsx",
      ],
      previous: 118550,
      observed: 118556,
      limit: 118600,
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
      previous: 124750,
      observed: 124784,
      limit: 124800,
    },
    {
      path: [
        "src/routes/admin.tsx",
        "src/features/admin/AdminPage.tsx",
        "src/features/editorial/RecordWorkspace.tsx",
        "src/features/editorial/RecordDetails.tsx",
        "src/features/editorial/PublicationReauth.tsx",
      ],
      previous: 119750,
      observed: 119766,
      limit: 119800,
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
      previous: 122950,
      observed: 122959,
      limit: 123000,
    },
  ];
  assert.equal(revision.routes.length, 11);
  for (const [index, entry] of expected.entries()) {
    const route = revision.routes[index];
    assert.deepEqual(route.path, entry.path);
    assert.deepEqual(route.previousLimits, { [metric]: entry.previous });
    assert.deepEqual(route.observed, { [metric]: entry.observed });
    assert.deepEqual(route.limits, { [metric]: entry.limit });
    assert.equal(
      archiveTitleReviewedRouteLimit(policy, route.path, metric),
      entry.previous,
    );
    assert.equal(
      publicLayoutReviewedRouteLimit(policy, route.path, metric),
      entry.limit,
    );
    assert.equal(entry.limit - entry.previous, 50);
    for (const field of ["previousLimits", "observed", "limits"]) {
      const tampered = structuredClone(policy);
      tampered.reviewedPublicLayoutHeadroom.routes[index][field][metric]++;
      assert.throws(
        () => publicLayoutReviewedRouteLimit(tampered, route.path, metric),
        /unreviewed/,
      );
    }
    for (const otherMetric of [
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteGzipBytes",
    ])
      assert.equal(
        publicLayoutReviewedRouteLimit(policy, route.path, otherMetric),
        archiveTitleReviewedRouteLimit(policy, route.path, otherMetric),
      );
    for (const otherPath of [
      route.path.slice(0, -1),
      [...route.path, "unreviewed"],
    ]) {
      if (
        !expected.some(
          (item) => JSON.stringify(item.path) === JSON.stringify(otherPath),
        )
      )
        assert.equal(
          publicLayoutReviewedRouteLimit(policy, otherPath, metric),
          archiveTitleReviewedRouteLimit(policy, otherPath, metric),
        );
    }
  }
  for (const mutate of [
    (r) => r.routes.push({ ...r.routes[0], path: ["unreviewed"] }),
    (r) => r.routes.pop(),
    (r) => {
      r.routes[0].limits.largestDynamicRouteGzipBytes = 1;
    },
    (r) => {
      r.measuredSourceTree = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedPublicLayoutHeadroom);
    assert.throws(
      () => publicLayoutReviewedRouteLimit(tampered, ["unreviewed"], metric),
      /unreviewed/,
    );
  }
  for (const route of [
    ["unreviewed"],
    [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicSubmissionEntry.tsx",
    ],
  ])
    for (const m of [
      metric,
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteGzipBytes",
    ])
      assert.equal(
        publicLayoutReviewedRouteLimit(policy, route, m),
        archiveTitleReviewedRouteLimit(policy, route, m),
      );
});

test("public layout formal CI adds exactly one measured Brotli cap and preserves eleven previous caps", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const revision = policy.reviewedPublicLayoutCiHeadroom;
  const metric = "largestDynamicRouteBrotliBytes";
  const route = [
    "src/routes/account.tsx",
    "src/features/account/AccountPage.tsx",
    "src/features/account/OwnTickets.tsx",
  ];
  assert.deepEqual(revision.routes, [
    {
      path: route,
      previousLimits: { [metric]: 118950 },
      observed: { [metric]: 118961 },
      limits: { [metric]: 119000 },
    },
  ]);
  assert.equal(revision.measurementRun, "53258821608/job/164932972156");
  assert.equal(publicLayoutReviewedRouteLimit(policy, route, metric), 118950);
  assert.equal(
    finalPublicLayoutReviewedRouteLimit(policy, route, metric),
    119000,
  );
  const prior = policy.reviewedPublicLayoutHeadroom.routes;
  assert.equal(prior.length + revision.routes.length, 12);
  assert.equal(
    new Set(
      [...prior, ...revision.routes].map((entry) => JSON.stringify(entry.path)),
    ).size,
    12,
  );
  for (const old of prior) {
    assert.equal(
      finalPublicLayoutReviewedRouteLimit(policy, old.path, metric),
      old.limits[metric],
    );
    assert.equal(
      finalPublicLayoutReviewedRouteLimit(policy, old.path, metric),
      publicLayoutReviewedRouteLimit(policy, old.path, metric),
    );
  }
  for (const otherMetric of [
    "largestDynamicRouteRawBytes",
    "largestDynamicRouteGzipBytes",
  ])
    for (const candidate of [route, ...prior.map((entry) => entry.path)])
      assert.equal(
        finalPublicLayoutReviewedRouteLimit(policy, candidate, otherMetric),
        publicLayoutReviewedRouteLimit(policy, candidate, otherMetric),
      );
  for (const other of [
    route.slice(0, -1),
    [...route, "unreviewed"],
    ["unreviewed"],
    [
      "src/routes/editorial.tsx",
      "src/features/editorial/PublicSubmissionEntry.tsx",
    ],
  ])
    for (const m of [
      metric,
      "largestDynamicRouteRawBytes",
      "largestDynamicRouteGzipBytes",
    ])
      assert.equal(
        finalPublicLayoutReviewedRouteLimit(policy, other, m),
        publicLayoutReviewedRouteLimit(policy, other, m),
      );
  for (const mutate of [
    (r) => {
      r.routes[0].previousLimits[metric]++;
    },
    (r) => {
      r.routes[0].observed[metric]++;
    },
    (r) => {
      r.routes[0].limits[metric]++;
    },
    (r) => {
      r.routes[0].limits.largestDynamicRouteGzipBytes = 1;
    },
    (r) => {
      r.routes[0].path.push("unreviewed");
    },
    (r) => {
      r.routes.push({ ...r.routes[0], path: ["unreviewed"] });
    },
    (r) => {
      r.routes.pop();
    },
    (r) => {
      r.measuredCommit = "unreviewed";
    },
    (r) => {
      r.measurementRun = "unreviewed";
    },
  ]) {
    const tampered = structuredClone(policy);
    mutate(tampered.reviewedPublicLayoutCiHeadroom);
    assert.throws(
      () => finalPublicLayoutReviewedRouteLimit(tampered, route, metric),
      /unreviewed/,
    );
  }
});

test("account Motion changes exactly the three approved cumulative metrics and no prior ceilings", () => {
  const policy = reviewedBusinessPolicy(path.resolve("frontend"));
  const approved = policy.reviewedAccountMotionHeadroom.routes;
  const gzip = "largestDynamicRouteGzipBytes";
  const br = "largestDynamicRouteBrotliBytes";
  const raw = "largestDynamicRouteRawBytes";
  assert.deepEqual(
    approved.map((route) => route.limits),
    [{ [gzip]: 136100 }, { [gzip]: 137400, [br]: 120450 }],
  );
  const paths = new Map();
  function collect(value) {
    if (value === null || typeof value !== "object") return;
    if (
      Array.isArray(value.path) &&
      value.path.every((part) => typeof part === "string")
    )
      paths.set(JSON.stringify(value.path), value.path);
    for (const child of Object.values(value)) collect(child);
  }
  collect(policy);
  for (const route of [
    ...approved.map(({ path }) => [...path, "unrelated"]),
    ["unrelated"],
  ])
    paths.set(JSON.stringify(route), route);
  let changed = 0;
  for (const [key, route] of paths) {
    for (const metric of [raw, gzip, br]) {
      const previous = fflateMaintenanceReviewedRouteLimit(
        policy,
        route,
        metric,
      );
      const current = accountMotionReviewedRouteLimit(policy, route, metric);
      const exact = approved.find(({ path }) => JSON.stringify(path) === key);
      if (exact && Object.hasOwn(exact.limits, metric)) {
        assert.equal(previous, exact.previousLimits[metric]);
        assert.equal(current, exact.limits[metric]);
        assert.equal(current - previous, 150);
        changed++;
      } else assert.equal(current, previous);
    }
  }
  assert.equal(changed, 3);
});
