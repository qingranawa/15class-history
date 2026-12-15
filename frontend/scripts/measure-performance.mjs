import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repositoryRoot = path.dirname(projectRoot);
const legacyRoot = path.join(repositoryRoot, "dist", "release");
const reactRoot = path.join(projectRoot, "dist");
const reportPath = path.join(
  repositoryRoot,
  "docs",
  "qa",
  "react-foundation-performance-baseline.json",
);
const rounds = Number(process.env.PERF_ROUNDS || 5);
assert.ok(
  Number.isInteger(rounds) && rounds >= 1 && rounds <= 20,
  "PERF_ROUNDS must be an integer from 1 to 20",
);
const scope = process.env.PERF_SCOPE || "all";
assert.ok(
  ["all", "react-foundation"].includes(scope),
  "PERF_SCOPE must be all or react-foundation",
);
const previousReport =
  scope === "all" ? null : JSON.parse(fs.readFileSync(reportPath, "utf8"));
if (previousReport) {
  assert.equal(
    previousReport.methodology.rounds,
    rounds,
    "partial measurement refresh must preserve the existing sample count",
  );
}

function contentType(file) {
  const extension = path.extname(file).toLowerCase();
  return (
    {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".webp": "image/webp",
      ".woff2": "font/woff2",
    }[extension] || "application/octet-stream"
  );
}

async function serveStatic(root) {
  const realRoot = fs.realpathSync(root);
  const server = createServer((request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent(
        new URL(request.url || "/", "http://127.0.0.1").pathname,
      );
    } catch {
      response.writeHead(400).end();
      return;
    }
    const relative =
      pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const absolute = path.resolve(realRoot, relative);
    if (absolute !== realRoot && !absolute.startsWith(realRoot + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      response.writeHead(404).end();
      return;
    }
    const body = fs.readFileSync(absolute);
    const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
    response.setHeader("Content-Type", contentType(absolute));
    response.setHeader(
      "Cache-Control",
      absolute.endsWith(".html")
        ? "no-cache"
        : "public, max-age=31536000, immutable",
    );
    response.setHeader("ETag", etag);
    if (request.headers["if-none-match"] === etag) {
      response.writeHead(304).end();
      return;
    }
    response.writeHead(200, { "Content-Length": body.byteLength }).end(body);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function summarize(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const percentile = (rate) =>
    sorted[Math.max(0, Math.ceil(rate * sorted.length) - 1)];
  const round = (value) => Math.round(value * 100) / 100;
  return {
    samples: sorted.length,
    p50: round(percentile(0.5)),
    p75: round(percentile(0.75)),
    p95: round(percentile(0.95)),
    max: round(sorted.at(-1)),
  };
}

async function takeNavigationSample(page, url, selector, warm, assetRoot) {
  if (warm) await page.reload({ waitUntil: "load" });
  else await page.goto(url, { waitUntil: "load" });
  await page.locator(selector).waitFor({ state: "attached", timeout: 15_000 });
  await page.waitForTimeout(250);
  const sample = await page.evaluate(() => {
    const navigation = performance.getEntriesByType("navigation")[0];
    const paints = performance.getEntriesByType("paint");
    const resources = performance.getEntriesByType("resource");
    const js = resources.filter((item) => /\.m?js(?:[?#]|$)/i.test(item.name));
    const css = resources.filter((item) => /\.css(?:[?#]|$)/i.test(item.name));
    const state = window.__foundationPerf;
    return {
      responseStartMs: navigation?.responseStart || 0,
      domContentLoadedMs: navigation?.domContentLoadedEventEnd || 0,
      loadMs: navigation?.loadEventEnd || 0,
      fcpMs:
        paints.find((item) => item.name === "first-contentful-paint")
          ?.startTime ?? null,
      lcpMs: state?.lcp > 0 ? state.lcp : null,
      cls: state?.cls || 0,
      longTaskTotalMs: (state?.longTasks || []).reduce(
        (sum, duration) => sum + duration,
        0,
      ),
      maxLongTaskMs: Math.max(0, ...(state?.longTasks || [])),
      resources: {
        requestCount: resources.length,
        transferBytes: resources.reduce(
          (sum, item) => sum + item.transferSize,
          0,
        ),
        encodedBodyBytes: resources.reduce(
          (sum, item) => sum + item.encodedBodySize,
          0,
        ),
        javascriptTransferBytes: js.reduce(
          (sum, item) => sum + item.transferSize,
          0,
        ),
        cssTransferBytes: css.reduce((sum, item) => sum + item.transferSize, 0),
      },
      resourcePaths: [
        ...new Set([
          location.pathname,
          ...resources.flatMap((item) => {
            const resource = new URL(item.name);
            return resource.origin === location.origin &&
              !resource.pathname.startsWith("/api/")
              ? [resource.pathname]
              : [];
          }),
        ]),
      ],
      interactionFrames: state?.interactionFrames || [],
    };
  });

  const assetFiles = new Set();
  let rawBytes = 0;
  let gzipBytes = 0;
  let brotliBytes = 0;
  for (const resourcePath of sample.resourcePaths) {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(resourcePath);
    } catch {
      continue;
    }
    const relativePath =
      decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
    const absolute = path.resolve(assetRoot, relativePath);
    if (absolute !== assetRoot && !absolute.startsWith(assetRoot + path.sep))
      continue;
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) continue;
    const normalized = relativePath.split(path.sep).join("/");
    if (assetFiles.has(normalized)) continue;
    assetFiles.add(normalized);
    const content = fs.readFileSync(absolute);
    rawBytes += content.byteLength;
    gzipBytes += gzipSync(content, { level: 9 }).byteLength;
    brotliBytes += brotliCompressSync(content).byteLength;
  }
  delete sample.resourcePaths;
  sample.compressedAssets = {
    fileCount: assetFiles.size,
    rawBytes,
    gzipBytes,
    brotliBytes,
  };
  return sample;
}

async function measureSurface(browser, { label, root, entry, mobile, legacy }) {
  const { server, origin } = await serveStatic(root);
  const url = new URL(entry, `${origin}/`).toString();
  const coldSamples = [];
  const warmSamples = [];
  const interactionFrames = {
    searchOpen: [],
    filterToggle: [],
    viewNavigation: [],
  };
  const inpSamples = [];
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1365, height: 900 };

  try {
    for (let index = 0; index < rounds; index += 1) {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 1,
        isMobile: mobile,
        hasTouch: mobile,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5_000);
      page.setDefaultNavigationTimeout(15_000);
      await page.addInitScript(() => {
        window.__foundationPerf = {
          lcp: 0,
          cls: 0,
          longTasks: [],
          interactionFrames: [],
          eventDurations: [],
        };
        const originalFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const target = input instanceof Request ? input.url : String(input);
          const requested = new URL(target, location.href);
          if (requested.origin !== location.origin)
            return Promise.reject(
              new Error(
                "External request blocked by local performance harness",
              ),
            );
          if (requested.pathname.startsWith("/api/")) {
            const unauthorized = /\/api\/auth\/me$/.test(requested.pathname);
            const body = unauthorized
              ? { error: "synthetic unauthenticated session" }
              : requested.pathname.endsWith("/config/public")
                ? {}
                : [];
            return Promise.resolve(
              new Response(JSON.stringify(body), {
                status: unauthorized ? 401 : 200,
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": "no-store",
                },
              }),
            );
          }
          return originalFetch(input, init);
        };
        if (
          PerformanceObserver.supportedEntryTypes.includes(
            "largest-contentful-paint",
          )
        ) {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            if (entries.length)
              window.__foundationPerf.lcp = entries.at(-1).startTime;
          }).observe({ type: "largest-contentful-paint", buffered: true });
        }
        if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput)
                window.__foundationPerf.cls += entry.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        }
        if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
          new PerformanceObserver((list) => {
            window.__foundationPerf.longTasks.push(
              ...list.getEntries().map((entry) => entry.duration),
            );
          }).observe({ type: "longtask", buffered: true });
        }
        if (PerformanceObserver.supportedEntryTypes.includes("event")) {
          new PerformanceObserver((list) => {
            window.__foundationPerf.eventDurations.push(
              ...list
                .getEntries()
                .filter((entry) => entry.interactionId > 0)
                .map((entry) => ({
                  interactionId: entry.interactionId,
                  duration: entry.duration,
                })),
            );
          }).observe({ type: "event", buffered: true, durationThreshold: 16 });
        }
        document.addEventListener(
          "click",
          (event) => {
            if (!(event.target instanceof Element)) return;
            const target = event.target.closest(
              "#searchTrigger, #viewFilterToggle, .site-navigation__link",
            );
            if (!target) return;
            const name =
              target.id === "searchTrigger" ? "searchOpen" : "filterToggle";
            const interactionName = target.matches(".site-navigation__link")
              ? "viewNavigation"
              : name;
            const started = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                window.__foundationPerf.interactionFrames.push({
                  name: interactionName,
                  duration: performance.now() - started,
                });
              }),
            );
          },
          true,
        );
      });

      if (mobile) {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 150,
          downloadThroughput: 200_000,
          uploadThroughput: 93_750,
          connectionType: "cellular4g",
        });
      }

      const stableSelector = legacy ? "#mainContent" : "#app-root";
      if (index === 0)
        process.stdout.write(
          `Measuring ${label} (${rounds} cold/warm samples)\n`,
        );
      const cold = await takeNavigationSample(
        page,
        url,
        stableSelector,
        false,
        root,
      );
      coldSamples.push(cold);
      const warm = await takeNavigationSample(
        page,
        url,
        stableSelector,
        true,
        root,
      );
      warmSamples.push(warm);

      if (legacy) {
        const searchTrigger = page.locator("#searchTrigger");
        if (await searchTrigger.isVisible()) {
          await searchTrigger.click();
          await page.waitForTimeout(80);
          await page.keyboard.press("Escape");
        }
        const filterToggle = page.locator("#viewFilterToggle");
        if (mobile && (await filterToggle.isVisible())) {
          await filterToggle.click();
          await page.waitForTimeout(80);
          await filterToggle.click();
        }
        const frames = await page.evaluate(
          () => window.__foundationPerf.interactionFrames,
        );
        for (const frame of frames)
          interactionFrames[frame.name].push(frame.duration);
        const inpMs = await page.evaluate(() => {
          const interactions = new Map();
          for (const entry of window.__foundationPerf.eventDurations) {
            interactions.set(
              entry.interactionId,
              Math.max(
                interactions.get(entry.interactionId) || 0,
                entry.duration,
              ),
            );
          }
          return interactions.size ? Math.max(...interactions.values()) : null;
        });
        if (Number.isFinite(inpMs)) inpSamples.push(inpMs);
      } else {
        const viewLink = page.getByRole("link", {
          name: "人物",
          exact: true,
        });
        if (mobile) await viewLink.tap();
        else await viewLink.click();
        await page.waitForTimeout(80);
        const frames = await page.evaluate(
          () => window.__foundationPerf.interactionFrames,
        );
        for (const frame of frames)
          if (frame.name === "viewNavigation")
            interactionFrames.viewNavigation.push(frame.duration);
      }

      await context.close();
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const metricSummary = (values) =>
    Object.fromEntries(
      [
        "responseStartMs",
        "domContentLoadedMs",
        "loadMs",
        "fcpMs",
        "lcpMs",
        "cls",
        "longTaskTotalMs",
        "maxLongTaskMs",
      ].map((metric) => [
        metric,
        summarize(values.map((sample) => sample[metric])),
      ]),
    );
  const resourceSummary = (values) => ({
    ...Object.fromEntries(
      [
        "requestCount",
        "transferBytes",
        "encodedBodyBytes",
        "javascriptTransferBytes",
        "cssTransferBytes",
      ].map((metric) => [
        metric,
        summarize(values.map((sample) => sample.resources[metric])),
      ]),
    ),
    ...Object.fromEntries(
      [
        ["assetFileCount", "fileCount"],
        ["assetRawBytes", "rawBytes"],
        ["assetGzipBytes", "gzipBytes"],
        ["assetBrotliBytes", "brotliBytes"],
      ].map(([metric, field]) => [
        metric,
        summarize(values.map((sample) => sample.compressedAssets[field])),
      ]),
    ),
  });
  return {
    label,
    viewport,
    rounds,
    cache: {
      cold: {
        metrics: metricSummary(coldSamples),
        resources: resourceSummary(coldSamples),
      },
      warm: {
        metrics: metricSummary(warmSamples),
        resources: resourceSummary(warmSamples),
      },
    },
    interactionToNextPaintMs: Object.fromEntries(
      Object.entries(interactionFrames).map(([name, values]) => [
        name,
        summarize(values),
      ]),
    ),
    measuredInpMs: summarize(inpSamples),
    interactiveContentAvailable: true,
  };
}

assert.ok(
  fs.existsSync(path.join(legacyRoot, "index.html")),
  "Run the existing release build first: npm run build:pages:release",
);
assert.ok(
  fs.existsSync(path.join(reactRoot, "index.html")),
  "Run the React release build first: npm run build",
);
assert.match(
  fs.readFileSync(path.join(legacyRoot, "data.js"), "utf8"),
  /records:\s*\[\s*\]/,
  "legacy measurements must use the sanitized release artifact",
);

const executablePath =
  process.env.CHROMIUM_PATH ||
  (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ["--no-sandbox"],
});
const chromiumVersion = browser.version();
const surfaces = [
  {
    label: "legacy-home-desktop",
    root: legacyRoot,
    entry: "/index.html",
    mobile: false,
    legacy: true,
  },
  {
    label: "legacy-home-mobile-emulated",
    root: legacyRoot,
    entry: "/index.html",
    mobile: true,
    legacy: true,
  },
  {
    label: "react-foundation-desktop",
    root: reactRoot,
    entry: "/",
    mobile: false,
    legacy: false,
  },
  {
    label: "react-foundation-mobile-emulated",
    root: reactRoot,
    entry: "/",
    mobile: true,
    legacy: false,
  },
];
const selectedSurfaces =
  scope === "all"
    ? surfaces
    : surfaces.filter((surface) =>
        surface.label.startsWith("react-foundation-"),
      );
const results = [];
try {
  for (const surface of selectedSurfaces)
    results.push(await measureSurface(browser, surface));
} finally {
  await browser.close();
}

const cpus = os.cpus();
const packageManifest = JSON.parse(
  fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"),
);
const measuredAt = new Date().toISOString();
const measuredResults = results.map((result) => ({ ...result, measuredAt }));
let reportResults = measuredResults;
if (previousReport) {
  assert.equal(
    previousReport.runtime.chromium,
    chromiumVersion,
    "partial measurement refresh requires the same Chromium build",
  );
  assert.equal(
    previousReport.runtime.playwright,
    packageManifest.devDependencies["@playwright/test"],
    "partial measurement refresh requires the same Playwright version",
  );
  const resultByLabel = new Map(
    previousReport.results.map((result) => [
      result.label,
      { ...result, measuredAt: result.measuredAt || previousReport.measuredAt },
    ]),
  );
  for (const result of measuredResults) resultByLabel.set(result.label, result);
  reportResults = surfaces.map((surface) => {
    const result = resultByLabel.get(surface.label);
    assert.ok(
      result,
      `existing performance report is missing ${surface.label}`,
    );
    return result;
  });
}
const report = {
  sourceCommit:
    process.env.GITHUB_SHA ||
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim(),
  measuredAt,
  refreshScope: scope,
  runtime: {
    node: process.version,
    platform: `${os.type()} ${os.release()} (${process.arch})`,
    cpuModel: cpus[0]?.model || "unknown",
    logicalCores: cpus.length,
    reportedMemoryBytes: os.totalmem(),
    chromium: chromiumVersion,
    playwright: packageManifest.devDependencies["@playwright/test"],
    executablePath: executablePath || "Playwright-managed Chromium",
  },
  methodology: {
    rounds,
    coldAndWarm: `${rounds} fresh contexts per surface; one initial navigation and one reload per context.`,
    mobileEmulation: {
      viewport: "390x844",
      deviceScaleFactor: 1,
      cpuSlowdown: 4,
      rttMs: 150,
      downloadBytesPerSecond: 200000,
      uploadBytesPerSecond: 93750,
      physicalDevice: false,
    },
    desktopViewport: "1365x900",
    data: "Local sanitized legacy release files; fetch requests to /api/** return empty synthetic responses or a synthetic 401, external fetches are rejected, and no production API or data is used.",
    measures: [
      "navigation response start",
      "DOMContentLoaded",
      "load",
      "FCP",
      "LCP",
      "CLS",
      "long tasks",
      "resource transfer bytes",
      "Event Timing INP",
      "click-to-next-paint for available legacy controls",
    ],
  },
  results: reportResults,
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(
  `Wrote reproducible performance sample to ${path.relative(repositoryRoot, reportPath)}\n`,
);
process.stdout.write(
  `${JSON.stringify({ runtime: report.runtime, refreshScope: scope, results: measuredResults }, null, 2)}\n`,
);
