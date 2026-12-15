import assert from "node:assert/strict";
import { brotliCompressSync, gzipSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeViteBuild } from "./performance-graph.mjs";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const outputRoot = path.join(projectRoot, "dist");
const budgetPath = path.join(projectRoot, "performance-budget.json");
const reportOnly = process.argv[2] === "--report";
const budget = reportOnly
  ? null
  : JSON.parse(fs.readFileSync(budgetPath, "utf8"));
if (!reportOnly)
  assert.equal(
    budget.status,
    "frozen",
    "performance budget must be based on the checked-in baseline report",
  );

function compressionSizes(buffer) {
  return {
    rawBytes: buffer.byteLength,
    gzipBytes: gzipSync(buffer, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(buffer).byteLength,
  };
}

function addSizes(target, sizes) {
  target.rawBytes += sizes.rawBytes;
  target.gzipBytes += sizes.gzipBytes;
  target.brotliBytes += sizes.brotliBytes;
}

const graph = analyzeViteBuild(outputRoot);
assert.deepEqual(
  graph.unreferencedJavaScriptFiles,
  [],
  "every emitted JavaScript file must belong to the initial static graph or a manifest-declared dynamic route",
);

const sizeCache = new Map(
  graph.artifactFiles.map((file) => [
    file,
    compressionSizes(fs.readFileSync(path.join(outputRoot, file))),
  ]),
);
const sumFiles = (files) =>
  files.reduce(
    (sum, file) => {
      addSizes(sum, sizeCache.get(file));
      return sum;
    },
    { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 },
  );
const maxSingleFile = (files) =>
  files.reduce(
    (maximum, file) => {
      const size = sizeCache.get(file);
      return {
        rawBytes: Math.max(maximum.rawBytes, size.rawBytes),
        gzipBytes: Math.max(maximum.gzipBytes, size.gzipBytes),
        brotliBytes: Math.max(maximum.brotliBytes, size.brotliBytes),
      };
    },
    { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 },
  );

const initialHtml = sumFiles(["index.html"]);
const initialJavaScript = sumFiles(graph.initialJavaScriptFiles);
const initialCss = sumFiles(graph.initialCssFiles);
const initialOtherAssets = sumFiles(graph.initialOtherAssetFiles);
const initialResources = sumFiles(graph.initialFiles);
const sessionEntry = "src/session/session-manager.ts";
const sessionPaths = graph.dynamicRoutes.filter((route) =>
  route.path.includes(sessionEntry),
);
const ordinaryRoutes = graph.dynamicRoutes.filter(
  (route) => !route.path.includes(sessionEntry),
);
const ordinaryRouteFiles = new Set(ordinaryRoutes.flatMap((route) => route.files));
const ordinaryAsyncJavaScript = graph.dynamicJavaScriptFiles.filter(
  (file) => ordinaryRouteFiles.has(file),
);
const largestAsyncChunk = maxSingleFile(ordinaryAsyncJavaScript);
const maxPathBytes = (routes, { includeInitial = false } = {}) =>
  routes.reduce(
    (largest, route) => {
      const files = includeInitial
        ? [
            ...new Set([
              ...graph.initialJavaScriptFiles,
              ...route.files.filter((file) =>
                graph.dynamicJavaScriptFiles.includes(file),
              ),
            ]),
          ]
        : route.files;
      const sizes = sumFiles(files);
      return {
        rawBytes: Math.max(largest.rawBytes, sizes.rawBytes),
        gzipBytes: Math.max(largest.gzipBytes, sizes.gzipBytes),
        brotliBytes: Math.max(largest.brotliBytes, sizes.brotliBytes),
      };
    },
    { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 },
  );
const largestDynamicRoute = maxPathBytes(ordinaryRoutes);
const authenticatedStartup = maxPathBytes(sessionPaths, { includeInitial: true });
const totalOutputBytes = graph.artifactFiles.reduce(
  (sum, file) => sum + fs.statSync(path.join(outputRoot, file)).size,
  0,
);

const actual = {
  initialHtmlRawBytes: initialHtml.rawBytes,
  initialHtmlGzipBytes: initialHtml.gzipBytes,
  initialHtmlBrotliBytes: initialHtml.brotliBytes,
  initialJavaScriptRawBytes: initialJavaScript.rawBytes,
  initialJavaScriptGzipBytes: initialJavaScript.gzipBytes,
  initialJavaScriptBrotliBytes: initialJavaScript.brotliBytes,
  initialCssRawBytes: initialCss.rawBytes,
  initialCssGzipBytes: initialCss.gzipBytes,
  initialCssBrotliBytes: initialCss.brotliBytes,
  initialOtherAssetsRawBytes: initialOtherAssets.rawBytes,
  initialOtherAssetsGzipBytes: initialOtherAssets.gzipBytes,
  initialOtherAssetsBrotliBytes: initialOtherAssets.brotliBytes,
  initialResourcesRawBytes: initialResources.rawBytes,
  initialResourcesGzipBytes: initialResources.gzipBytes,
  initialResourcesBrotliBytes: initialResources.brotliBytes,
  largestAsyncChunkRawBytes: largestAsyncChunk.rawBytes,
  largestAsyncChunkGzipBytes: largestAsyncChunk.gzipBytes,
  largestAsyncChunkBrotliBytes: largestAsyncChunk.brotliBytes,
  largestDynamicRouteRawBytes: largestDynamicRoute.rawBytes,
  largestDynamicRouteGzipBytes: largestDynamicRoute.gzipBytes,
  largestDynamicRouteBrotliBytes: largestDynamicRoute.brotliBytes,
  totalOutputBytes,
};

function resultByLabel(report, label) {
  const result = report.results.find((item) => item.label === label);
  assert.ok(result, `performance report is missing result ${label}`);
  return result;
}

function percentile(value) {
  return value?.p75 ?? null;
}

function assertMetric(actualValue, expectedValue, label) {
  assert.equal(
    actualValue,
    expectedValue,
    `${label} must match the checked-in measurement report p75`,
  );
}

function verifyReportConsistency() {
  const reportPath = path.resolve(projectRoot, budget.measurementReport);
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const artifactBaseline = budget.artifactBaseline;
  assert.ok(
    artifactBaseline && typeof artifactBaseline === "object",
    "performance budget is missing the frozen artifact baseline",
  );
  assert.match(
    artifactBaseline.sourceCommit,
    /^[a-f0-9]{40}$/i,
    "artifact baseline must identify its source commit",
  );
  assert.equal(
    artifactBaseline.sourceCommit,
    report.sourceCommit,
    "artifact baseline and runtime report must identify the same source commit",
  );
  assert.equal(
    artifactBaseline.runtime.node,
    report.runtime.node,
    "artifact baseline and runtime report must use the same Node.js version",
  );
  const packageManifest = JSON.parse(
    fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"),
  );
  assert.equal(
    artifactBaseline.runtime.vite,
    packageManifest.devDependencies.vite,
    "artifact baseline must match the locked Vite version",
  );
  const baselineMeasurements = artifactBaseline.measurements;
  assert.deepEqual(
    Object.keys(baselineMeasurements).sort(),
    Object.keys(actual).sort(),
    "artifact baseline must record every measured build metric",
  );
  for (const [name, value] of Object.entries(baselineMeasurements)) {
    assert.ok(
      Number.isInteger(value) && value >= 0,
      `artifactBaseline.measurements.${name} must be a non-negative integer`,
    );
    assert.ok(
      value <= budget.artifact[name],
      `artifact baseline ${name} ${value} exceeds frozen budget ${budget.artifact[name]}`,
    );
  }
  const markdown = fs.readFileSync(
    reportPath.replace(/\.json$/i, ".md"),
    "utf8",
  );
  assertMetric(
    budget.measurement.browser,
    `Chromium ${report.runtime.chromium}`,
    "measurement.browser",
  );
  assertMetric(
    budget.measurement.playwright,
    report.runtime.playwright,
    "measurement.playwright",
  );
  assertMetric(
    budget.measurement.coldWarmSamplesPerSurface,
    report.methodology.rounds,
    "measurement.coldWarmSamplesPerSurface",
  );

  const legacyDesktop = resultByLabel(report, "legacy-home-desktop");
  const legacyMobile = resultByLabel(report, "legacy-home-mobile-emulated");
  const foundationDesktop = resultByLabel(report, "react-foundation-desktop");
  const foundationMobile = resultByLabel(
    report,
    "react-foundation-mobile-emulated",
  );
  const metric = (result, name, cache = "cold") =>
    percentile(result.cache[cache].metrics[name]);
  const resource = (result, name, cache = "cold") =>
    percentile(result.cache[cache].resources[name]);

  const legacyComparisons = [
    [
      budget.legacyP75RegressionCaps.desktop.coldFcpMs,
      metric(legacyDesktop, "fcpMs"),
      "legacy desktop FCP",
    ],
    [
      budget.legacyP75RegressionCaps.desktop.coldLcpMs,
      metric(legacyDesktop, "lcpMs"),
      "legacy desktop LCP",
    ],
    [
      budget.legacyP75RegressionCaps.desktop.cls,
      metric(legacyDesktop, "cls"),
      "legacy desktop CLS",
    ],
    [
      budget.legacyP75RegressionCaps.desktop.inpMs,
      percentile(legacyDesktop.measuredInpMs),
      "legacy desktop INP",
    ],
    [
      budget.legacyP75RegressionCaps.desktop.longTaskTotalMs,
      metric(legacyDesktop, "longTaskTotalMs"),
      "legacy desktop long task",
    ],
    [
      budget.legacyP75RegressionCaps.desktop.searchToNextPaintMs,
      percentile(legacyDesktop.interactionToNextPaintMs.searchOpen),
      "legacy desktop search feedback",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.coldFcpMs,
      metric(legacyMobile, "fcpMs"),
      "legacy mobile FCP",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.coldLcpMs,
      metric(legacyMobile, "lcpMs"),
      "legacy mobile LCP",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.cls,
      metric(legacyMobile, "cls"),
      "legacy mobile CLS",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.inpMs,
      percentile(legacyMobile.measuredInpMs),
      "legacy mobile INP",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.longTaskTotalMs,
      metric(legacyMobile, "longTaskTotalMs"),
      "legacy mobile long task",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.searchToNextPaintMs,
      percentile(legacyMobile.interactionToNextPaintMs.searchOpen),
      "legacy mobile search feedback",
    ],
    [
      budget.legacyP75RegressionCaps.mobileEmulated.filterToNextPaintMs,
      percentile(legacyMobile.interactionToNextPaintMs.filterToggle),
      "legacy mobile filter feedback",
    ],
  ];
  for (const [actualValue, expectedValue, label] of legacyComparisons)
    assertMetric(actualValue, expectedValue, label);

  const mobile = report.methodology.mobileEmulation;
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.viewport,
    mobile.viewport,
    "mobile viewport",
  );
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.cpuSlowdown,
    mobile.cpuSlowdown,
    "mobile CPU throttle",
  );
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.rttMs,
    mobile.rttMs,
    "mobile RTT",
  );
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.downloadBytesPerSecond,
    mobile.downloadBytesPerSecond,
    "mobile download throttle",
  );
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.uploadBytesPerSecond,
    mobile.uploadBytesPerSecond,
    "mobile upload throttle",
  );
  assertMetric(
    budget.legacyP75RegressionCaps.mobileEmulated.physicalDevice,
    mobile.physicalDevice,
    "mobile physical device flag",
  );

  for (const [surface, result] of [
    ["desktop", foundationDesktop],
    ["mobileEmulated", foundationMobile],
  ]) {
    const actualRuntime = budget.foundationMeasuredRuntime[surface];
    const values = {
      coldFcpMs: metric(result, "fcpMs"),
      coldLcpMs: metric(result, "lcpMs"),
      cls: metric(result, "cls"),
      longTaskTotalMs: metric(result, "longTaskTotalMs"),
      transferBytes: resource(result, "transferBytes"),
      javascriptTransferBytes: resource(result, "javascriptTransferBytes"),
      cssTransferBytes: resource(result, "cssTransferBytes"),
    };
    assert.deepEqual(
      actualRuntime,
      values,
      `foundationMeasuredRuntime.${surface} must match the machine-readable report`,
    );
  }

  const shellCaps = budget.reactShellP75Caps;
  assert.ok(shellCaps, "performance budget is missing React shell p75 caps");
  const shellChecks = [
    [
      shellCaps.desktop.coldFcpMs,
      metric(foundationDesktop, "fcpMs"),
      "React shell desktop cold FCP p75",
    ],
    [
      shellCaps.desktop.coldLcpMs,
      metric(foundationDesktop, "lcpMs"),
      "React shell desktop cold LCP p75",
    ],
    [
      shellCaps.desktop.cls,
      metric(foundationDesktop, "cls"),
      "React shell desktop CLS p75",
    ],
    [
      shellCaps.desktop.longTaskTotalMs,
      metric(foundationDesktop, "longTaskTotalMs"),
      "React shell desktop long-task total p75",
    ],
    [
      shellCaps.desktop.viewNavigationToNextPaintMs,
      percentile(foundationDesktop.interactionToNextPaintMs.viewNavigation),
      "React shell desktop view-navigation to next paint p75",
    ],
    [
      shellCaps.mobileEmulated.coldFcpMs,
      metric(foundationMobile, "fcpMs"),
      "React shell emulated mobile cold FCP p75",
    ],
    [
      shellCaps.mobileEmulated.coldLcpMs,
      metric(foundationMobile, "lcpMs"),
      "React shell emulated mobile cold LCP p75",
    ],
    [
      shellCaps.mobileEmulated.cls,
      metric(foundationMobile, "cls"),
      "React shell emulated mobile CLS p75",
    ],
    [
      shellCaps.mobileEmulated.longTaskTotalMs,
      metric(foundationMobile, "longTaskTotalMs"),
      "React shell emulated mobile long-task total p75",
    ],
    [
      shellCaps.mobileEmulated.viewNavigationToNextPaintMs,
      percentile(foundationMobile.interactionToNextPaintMs.viewNavigation),
      "React shell emulated mobile view-navigation to next paint p75",
    ],
  ];
  for (const [maximum, value, label] of shellChecks) {
    assert.ok(
      Number.isFinite(maximum) && maximum >= 0,
      `${label} must have a frozen non-negative cap`,
    );
    assert.ok(
      Number.isFinite(value) && value <= maximum,
      `${label} ${value} exceeds frozen cap ${maximum}`,
    );
  }

  const markdownRow = (label) => {
    const cells = markdown
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith("|") && line.endsWith("|"))
      .map((line) =>
        line
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim()),
      )
      .find((row) => row[0] === label);
    assert.ok(cells, `performance Markdown is missing table row: ${label}`);
    return cells.slice(1);
  };
  const numberCell = (value) => {
    if (value === "—") return null;
    const match = value.match(/^(\d[\d,]*(?:\.\d+)?)(?:\s*(?:ms|B))?$/);
    assert.ok(match, `invalid numeric performance Markdown cell: ${value}`);
    return Number(match[1].replaceAll(",", ""));
  };
  const assertMarkdownRow = (label, expected) => {
    assert.deepEqual(
      markdownRow(label).map(numberCell),
      expected,
      `performance Markdown row ${label} must match the machine-readable data`,
    );
  };
  const warmMetric = (result, name) => metric(result, name, "warm");
  const coldResource = (result, name) => resource(result, name, "cold");
  const warmResource = (result, name) => resource(result, name, "warm");
  for (const [label, name] of [
    ["FCP", "fcpMs"],
    ["LCP", "lcpMs"],
    ["CLS", "cls"],
    ["长任务总时长", "longTaskTotalMs"],
  ]) {
    assertMarkdownRow(label, [
      metric(legacyDesktop, name),
      warmMetric(legacyDesktop, name),
      metric(legacyMobile, name),
      warmMetric(legacyMobile, name),
    ]);
  }
  assertMarkdownRow("INP（可观测 Event Timing）", [
    percentile(legacyDesktop.measuredInpMs),
    null,
    percentile(legacyMobile.measuredInpMs),
    null,
  ]);
  assertMarkdownRow("搜索入口至下一帧", [
    percentile(legacyDesktop.interactionToNextPaintMs.searchOpen),
    null,
    percentile(legacyMobile.interactionToNextPaintMs.searchOpen),
    null,
  ]);
  assertMarkdownRow("移动筛选按钮至下一帧", [
    null,
    null,
    percentile(legacyMobile.interactionToNextPaintMs.filterToggle),
    null,
  ]);
  assertMarkdownRow(
    "Resource Timing 冷加载子资源传输量（不含 HTML navigation）",
    [
      coldResource(legacyDesktop, "transferBytes"),
      warmResource(legacyDesktop, "transferBytes"),
      coldResource(legacyMobile, "transferBytes"),
      warmResource(legacyMobile, "transferBytes"),
    ],
  );

  const foundationMatch = markdown.match(
    /冷加载 Resource Timing 子资源传输 p75 为 ([\d,]+) B[\s\S]*?JS 为 ([\d,]+) B，CSS 为 ([\d,]+) B。[\s\S]*?长任务 p75 为桌面 \*\*([\d,]+) ms\*\*、模拟移动端 \*\*([\d,]+) ms\*\*/,
  );
  assert.ok(
    foundationMatch,
    "performance Markdown is missing the React foundation runtime summary",
  );
  assert.deepEqual(
    foundationMatch.slice(1).map((value) => Number(value.replaceAll(",", ""))),
    [
      resource(foundationDesktop, "transferBytes"),
      resource(foundationDesktop, "javascriptTransferBytes"),
      resource(foundationDesktop, "cssTransferBytes"),
      metric(foundationDesktop, "longTaskTotalMs"),
      metric(foundationMobile, "longTaskTotalMs"),
    ],
    "React foundation Markdown runtime metrics must match the machine-readable report",
  );

  const navigationMatch = markdown.match(
    /React 栏目导航点击到下一帧 p75 为桌面 \*\*([\d.]+) ms\*\*、模拟移动端 \*\*([\d.]+) ms\*\*/,
  );
  assert.ok(
    navigationMatch,
    "performance Markdown is missing React shell navigation feedback",
  );
  assert.deepEqual(
    navigationMatch.slice(1).map(Number),
    [
      percentile(foundationDesktop.interactionToNextPaintMs.viewNavigation),
      percentile(foundationMobile.interactionToNextPaintMs.viewNavigation),
    ],
    "React shell navigation feedback must match the machine-readable report",
  );

  for (const [label, keys] of [
    [
      "HTML",
      ["initialHtmlRawBytes", "initialHtmlGzipBytes", "initialHtmlBrotliBytes"],
    ],
    [
      "初始 JavaScript",
      [
        "initialJavaScriptRawBytes",
        "initialJavaScriptGzipBytes",
        "initialJavaScriptBrotliBytes",
      ],
    ],
    [
      "初始 CSS",
      ["initialCssRawBytes", "initialCssGzipBytes", "initialCssBrotliBytes"],
    ],
    [
      "首屏其它静态资源",
      [
        "initialOtherAssetsRawBytes",
        "initialOtherAssetsGzipBytes",
        "initialOtherAssetsBrotliBytes",
      ],
    ],
    [
      "所有初始文件合计",
      [
        "initialResourcesRawBytes",
        "initialResourcesGzipBytes",
        "initialResourcesBrotliBytes",
      ],
    ],
  ])
    assertMarkdownRow(
      label,
      keys.map((key) => baselineMeasurements[key]),
    );
  assertMarkdownRow(
    "Vite 完整 release 输出（含依赖 manifest、扫描清单和审批记录）",
    [baselineMeasurements.totalOutputBytes, null, null],
  );

  const timestamp = (result) => result.measuredAt || report.measuredAt;
  const formatTimestamp = (value) =>
    `${value.slice(0, 19).replace("T", " ")} UTC`;
  assert.ok(
    markdown.includes(
      `React 两组样本时间为 ${formatTimestamp(timestamp(foundationDesktop))}`,
    ),
    "performance Markdown must show the React sample time",
  );
  assert.ok(
    markdown.includes(
      `legacy 两组沿用 ${formatTimestamp(timestamp(legacyDesktop))}`,
    ),
    "performance Markdown must show the retained legacy sample time",
  );
}

if (budget) {
  assert.equal(
    Object.keys(budget.artifact).length,
    Object.keys(actual).length,
    "every calculated artifact metric must have exactly one frozen budget",
  );
  for (const [metric, maximum] of Object.entries(budget.artifact)) {
    assert.ok(
      Object.hasOwn(actual, metric),
      `unknown budget.artifact metric: ${metric}`,
    );
    assert.ok(
      Number.isInteger(maximum) && maximum >= 0,
      `budget.artifact.${metric} must be a frozen non-negative integer`,
    );
    assert.ok(
      actual[metric] <= maximum,
      `${metric} ${actual[metric]} exceeds frozen budget ${maximum}`,
    );
  }
  const sessionBudget = budget.sessionStartup;
  assert.ok(sessionBudget, "an explicit session startup budget is required");
  assert.ok(
    sessionPaths.some((route) => route.path.length === 1 && route.entry === sessionEntry),
    "the public entry must declare session startup as a dynamic import",
  );
  assert.ok(
    Number.isInteger(sessionBudget.anonymousInitialJavaScriptRawBytes) &&
      sessionBudget.anonymousInitialJavaScriptRawBytes > 0 &&
      initialJavaScript.rawBytes <= sessionBudget.anonymousInitialJavaScriptRawBytes,
    "anonymous JavaScript exceeds the pre-session limit",
  );
  for (const [metric, artifactSuffix] of [
    ["rawBytes", "RawBytes"],
    ["gzipBytes", "GzipBytes"],
    ["brotliBytes", "BrotliBytes"],
  ]) {
    const maximum = sessionBudget.authenticatedJavaScript[metric];
    assert.ok(
      Number.isInteger(maximum) &&
        maximum > 0 &&
        maximum <= budget.artifact[`initialJavaScript${artifactSuffix}`],
      `session startup ${metric} cap must not exceed the existing full-entry cap`,
    );
    assert.ok(
      authenticatedStartup[metric] <= maximum,
      `authenticated startup ${metric} ${authenticatedStartup[metric]} exceeds cap ${maximum}`,
    );
  }
  verifyReportConsistency();
}

process.stdout.write(
  `${JSON.stringify(
    {
      actual,
      authenticatedStartup,
      budgets: budget?.artifact || null,
      initialFiles: graph.initialFiles,
      dynamicRoutes: graph.dynamicRoutes,
      dynamicJavaScriptFiles: graph.dynamicJavaScriptFiles,
    },
    null,
    2,
  )}\n`,
);
