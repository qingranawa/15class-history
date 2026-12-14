import { readFile, stat, writeFile, realpath } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { chromium } from "@playwright/test";

const origin = new URL(process.env.PHASE4_MEASURE_ORIGIN ?? "http://127.0.0.1:4192");
if (!["127.0.0.1", "[::1]", "localhost"].includes(origin.hostname) ||
    origin.protocol !== "http:" || origin.username || origin.password || origin.href !== origin.origin + "/") {
  throw new Error("Only a local loopback origin is supported.");
}
const [planFile, output, dist = "dist"] = process.argv.slice(2);
if (!planFile || !output) throw new Error("Usage: node scripts/measure-phase4-surfaces.mjs plan.json report.json [dist]");
const root = await realpath(dist);
await stat(resolve(root, "index.html"));
const plan = JSON.parse(await readFile(planFile, "utf8"));
const sameOrigin = (value) => {
  const target = new URL(value, origin);
  if (target.origin !== origin.origin) throw new Error("Non-local navigation");
  return target.href;
};

const measurements = new Map();
async function measure(pathname) {
  if (measurements.has(pathname)) return measurements.get(pathname);
  const filename = await realpath(resolve(root, "." + decodeURIComponent(pathname)));
  const rel = relative(root, filename);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Path outside dist");
  const payload = await readFile(filename);
  const value = { path: pathname, kind: pathname.endsWith(".css") ? "css" : "js",
    raw: payload.length, gzip: gzipSync(payload, { level: 9 }).length, brotli: brotliCompressSync(payload).length };
  measurements.set(pathname, value);
  return value;
}
function totals(rows) {
  const out = {};
  for (const kind of ["js", "css"]) {
    out[kind] = { raw: 0, gzip: 0, brotli: 0 };
    for (const row of rows.filter((entry) => entry.kind === kind)) {
      for (const unit of ["raw", "gzip", "brotli"]) out[kind][unit] += row[unit];
    }
  }
  return out;
}
async function step(page, action) {
  if (action.goto) {
    const response = await page.goto(sameOrigin(action.goto));
    if (!response?.ok()) throw new Error("Initial/local navigation failed");
    return;
  }
  const target = action.text ? page.getByText(action.text, { exact: action.exact ?? true })
    : page.getByRole(action.role, { name: action.name, exact: action.exact ?? true });
  if (action.fill !== undefined) await target.fill(action.fill);
  else if (action.click) await target.click();
  else await target.waitFor({ state: "visible" });
}
const requestedSamples = Number(process.env.PHASE4_MEASURE_SAMPLES ?? "5");
if (!Number.isSafeInteger(requestedSamples) || requestedSamples < 1 || requestedSamples > 10) {
  throw new Error("Configure between one and ten paired samples per scene.");
}
const browser = await chromium.launch(process.env.CHROMIUM_PATH
  ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const version = browser.version();
async function waitForQuiet(inflight, lastEvent) {
  const limit = performance.now() + 5000;
  while (inflight.size || performance.now() - lastEvent() < 500) {
    if (performance.now() > limit) throw new Error("Local asset requests did not settle");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
const results = [];
try {
  for (let sample = 1; sample <= requestedSamples; sample++) {
  for (const scenario of plan.scenarios) {
    const context = await browser.newContext({
      serviceWorkers: "block", viewport: plan.viewport ?? { width: 1440, height: 900 },
    });
    try {
      const seen = new Set();
      const problems = [];
      const inflight = new Set();
      let lastAssetEvent = performance.now();
      await context.route("**/*", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin.origin) {
          if (["script", "stylesheet", "document"].includes(request.resourceType())) problems.push("External executable asset or navigation");
          return route.abort();
        }
        if (url.pathname.startsWith("/api/")) {
          if (request.method() !== "GET") {
            problems.push("Unexpected write attempted");
            return route.abort();
          }
          const key = request.method() + " " + url.pathname + url.search;
          const fixture = scenario.api?.[key] ?? plan.api?.[key];
          if (!fixture) {
            problems.push("Unmocked API: " + key);
            return route.fulfill({ status: 501, json: {} });
          }
          return route.fulfill({ status: fixture.status ?? 200, json: fixture.json });
        }
        if (request.method() !== "GET") {
          problems.push("Non-GET local asset request");
          return route.abort();
        }
        return route.continue();
      });
      await context.addInitScript(({ storage, origin }) => {
        if (window.location.origin === origin) {
          for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
        }
      }, { storage: scenario.storage ?? {}, origin: origin.origin });
      const page = await context.newPage();
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.origin === origin.origin && /\.(?:m?js|css)$/.test(url.pathname)) {
          inflight.add(request);
          lastAssetEvent = performance.now();
        }
      });
      page.on("response", (response) => {
        if (!inflight.has(response.request())) return;
        const url = new URL(response.url());
        const type = response.headers()["content-type"] ?? "";
        if (response.ok() && /javascript|text\/css/.test(type)) seen.add(url.pathname);
        else problems.push("Invalid asset response: " + url.pathname);
      });
      page.on("requestfinished", (request) => { if (inflight.delete(request)) lastAssetEvent = performance.now(); });
      page.on("requestfailed", (request) => {
        if (inflight.delete(request)) {
          lastAssetEvent = performance.now();
          problems.push("Failed asset request");
        }
      });
      page.on("pageerror", () => problems.push("Unhandled page error"));
      const phases = {};
      for (const [phase, actions] of [["initial", scenario.initial], ["action", scenario.action]]) {
        if (!Array.isArray(actions) || !actions.length ||
            !(actions.at(-1)?.role || actions.at(-1)?.text) || actions.at(-1).click ||
            actions.at(-1).fill !== undefined) throw new Error("Each phase needs a visible readiness check");
        const baseline = new Set(seen);
        const started = performance.now();
        for (const action of actions) await step(page, action);
        const visibleMs = Math.round(performance.now() - started);
        await waitForQuiet(inflight, () => Math.max(lastAssetEvent, started));
        if (inflight.size || problems.length) throw new Error(scenario.name + ": " + problems.join("; "));
        const files = await Promise.all([...seen].filter((path) => !baseline.has(path)).sort().map(measure));
        phases[phase] = { visibleMs, totals: totals(files), files };
      }
      results.push({ name: scenario.name, sample, ...phases });
    } finally {
      await context.close();
    }
  }
  }
} finally {
  await browser.close();
}
await writeFile(output, JSON.stringify({ schemaVersion: 1, browser: version, node: process.version,
  viewport: plan.viewport ?? { width: 1440, height: 900 }, samplesPerScenario: requestedSamples, accounting: "Browser observed same-origin, per-context distinct JS/CSS; local dist raw and independent compression; action excludes initial", results }, null, 2) + "\n");
