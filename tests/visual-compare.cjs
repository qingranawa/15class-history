// Compare each static page against its reviewed, committed Chromium snapshot.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { PNG } = require("pngjs");

const baseURL = process.env.HISTORY_TEST_URL || "http://127.0.0.1:8765";
const baselineRoot = path.join(__dirname, "visual-baselines");
const output =
  process.env.HISTORY_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), "history-visual");
const pageRoutes = {
  home: "/index.html",
  guide: "/guide.html",
  contribute: "/contribute.html",
  joinus: "/joinus.html",
  disclaimer: "/disclaimer.html",
  login: "/login.html",
  account: "/account.html",
  submit: "/submit.html",
  admin: "/admin.html",
  editorial: "/editorial.html?embedded=1",
};
const parseList = (value, fallback) =>
  (value || fallback)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
const requestedPages = parseList(process.env.VISUAL_PAGES, "all");
const pages = requestedPages.includes("all")
  ? Object.keys(pageRoutes)
  : requestedPages;
const widths = parseList(
  process.env.VISUAL_WIDTHS,
  "320,360,390,430,768,1024,1440,1920",
).map(Number);
const themes = parseList(process.env.VISUAL_THEMES, "light,dark");
const updateBaselines = process.env.VISUAL_BASELINES_UPDATE === "1";
const injectDefect = process.env.VISUAL_INJECT_DEFECT === "1";
const maxDiffPercent = Number(process.env.VISUAL_DIFF_MAX_PERCENT || 2);
const diffThreshold = Number(process.env.VISUAL_PIXEL_THRESHOLD || 0.1);
const testDependencies = process.env.HISTORY_TEST_DEPS || "/tmp/history-deps";

assert.ok(pages.length, "select at least one visual page");
assert.ok(
  pages.every((name) => Object.hasOwn(pageRoutes, name)),
  "unknown page in VISUAL_PAGES",
);
assert.ok(
  widths.length &&
    widths.every(
      (width) => Number.isInteger(width) && width >= 240 && width <= 3000,
    ),
  "invalid VISUAL_WIDTHS",
);
assert.ok(
  themes.length && themes.every((theme) => ["light", "dark"].includes(theme)),
  "VISUAL_THEMES must contain light and/or dark",
);
assert.ok(
  Number.isFinite(maxDiffPercent) &&
    maxDiffPercent >= 0 &&
    maxDiffPercent <= 100,
  "invalid VISUAL_DIFF_MAX_PERCENT",
);
assert.ok(
  Number.isFinite(diffThreshold) && diffThreshold >= 0 && diffThreshold <= 1,
  "invalid VISUAL_PIXEL_THRESHOLD",
);
assert.ok(
  !(updateBaselines && injectDefect),
  "cannot update visual baselines while injecting a defect",
);
if (injectDefect)
  assert.equal(
    pages.length * widths.length * themes.length,
    1,
    "visual defect probe must cover exactly one matrix case",
  );

const record = {
  id: 1,
  title: "视觉回归合成史事",
  summary: "仅用于隔离视觉测试的固定合成内容。",
  content: "视觉回归使用的隔离合成史事正文。".repeat(40),
  commentary: "这段文字是史评，与史事正文分栏显示。",
  notes: "测试注记",
  date: "2026-12-01",
  grade: "八上",
  type: "zhengshi",
  status: "approved",
  access_level: 0,
  revision: 1,
};
const character = {
  id: 1,
  name: "视觉测试人物",
  nicknames: ["合成人物"],
  desc: "仅用于截图的固定人物简介。",
  access_level: 0,
  revision: 1,
};

function routeAPI(route, role) {
  const url = new URL(route.request().url());
  const endpoint = url.pathname.replace(/^\/api/, "");
  let body = [];
  if (endpoint === "/auth/me") {
    if (role === "guest")
      return route.fulfill({
        status: 401,
        json: { error: "synthetic unauthenticated viewer" },
      });
    body = {
      id: 1,
      username: "quality-visual-fixture",
      role: role === "admin" ? "Chairperson" : "user",
      accessLevel: role === "admin" ? 5 : 1,
      rosterVerified: true,
    };
  } else if (["/config", "/config/public", "/roster/meta"].includes(endpoint)) {
    body = {};
  } else if (endpoint === "/records" || endpoint.startsWith("/records?")) {
    body = [record];
  } else if (/^\/records\/\d+$/.test(endpoint)) {
    body = record;
  } else if (
    endpoint === "/characters" ||
    endpoint.startsWith("/characters?")
  ) {
    body = [character];
  }
  return route.fulfill({ status: 200, json: body });
}

async function main() {
  const { default: pixelmatch } = await import("pixelmatch");
  const executable = process.env.CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({
    headless: true,
    ...(executable ? { executablePath: executable } : {}),
    args: ["--no-sandbox"],
  });
  const failures = [];
  fs.mkdirSync(output, { recursive: true });

  try {
    for (const pageName of pages)
      for (const width of widths)
        for (const theme of themes) {
          const key = `${pageName}-${width}-${theme}`;
          const baselinePath = path.join(baselineRoot, `${key}.png`);
          const context = await browser.newContext({
            viewport: { width, height: 900 },
            deviceScaleFactor: 1,
            colorScheme: theme,
            reducedMotion: "reduce",
            timezoneId: "UTC",
          });
          await context.clock.install({
            time: new Date("2026-12-12T12:00:00.000Z"),
          });
          const fixtureRole = ["admin", "editorial"].includes(pageName)
            ? "admin"
            : pageName === "account"
              ? "member"
              : "guest";
          await context.addInitScript((role) => {
            if (role === "admin")
              localStorage.setItem(
                "admin_token",
                "synthetic-visual-fixture-token",
              );
            if (role === "member")
              localStorage.setItem(
                "site_token",
                "synthetic-visual-fixture-token",
              );
          }, fixtureRole);
          const page = await context.newPage();
          try {
            await page.route("**/api/**", (route) =>
              routeAPI(route, fixtureRole),
            );
            await page.route("https://cdn.jsdelivr.net/**", (route) => {
              const url = route.request().url();
              const file = url.includes("chart.js")
                ? "chart.js"
                : url.includes("vis-network")
                  ? "vis.js"
                  : url.includes("html2canvas")
                    ? "html2canvas.js"
                    : null;
              if (!file)
                return route.fulfill({
                  status: 200,
                  contentType: "text/javascript",
                  body: "",
                });
              const asset = path.join(testDependencies, file);
              assert.ok(
                fs.existsSync(asset),
                `pinned test CDN fixture missing: ${asset}`,
              );
              return route.fulfill({
                status: 200,
                contentType: "text/javascript",
                body: fs.readFileSync(asset),
              });
            });
            await page.route("https://fonts.googleapis.com/**", (route) =>
              route.fulfill({ status: 200, contentType: "text/css", body: "" }),
            );
            await page.goto(`${baseURL}${pageRoutes[pageName]}`, {
              waitUntil: "domcontentloaded",
            });
            await page
              .waitForLoadState("networkidle", { timeout: 3000 })
              .catch(() => {});
            await page.evaluate(() => document.fonts.ready);
            await page.addStyleTag({
              content:
                "*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important;caret-color:transparent!important}",
            });
            if (injectDefect)
              await page.addStyleTag({
                content: "html{filter:invert(1)!important}",
              });
            const screenshot = await page.screenshot({
              animations: "disabled",
              fullPage: false,
            });
            const current = PNG.sync.read(screenshot);
            assert.equal(
              current.width,
              width,
              `${key}: screenshot width mismatch`,
            );
            assert.equal(
              current.height,
              900,
              `${key}: screenshot height mismatch`,
            );

            if (updateBaselines) {
              fs.mkdirSync(baselineRoot, { recursive: true });
              fs.writeFileSync(baselinePath, PNG.sync.write(current));
              process.stdout.write(`UPDATED ${key}\n`);
              continue;
            }

            assert.ok(
              fs.existsSync(baselinePath),
              `missing reviewed visual baseline ${baselinePath}; review the current screenshot, then run npm run test:visual:update`,
            );
            const baseline = PNG.sync.read(fs.readFileSync(baselinePath));
            assert.equal(
              baseline.width,
              current.width,
              `${key}: baseline width mismatch`,
            );
            assert.equal(
              baseline.height,
              current.height,
              `${key}: baseline height mismatch`,
            );
            const diff = new PNG({ width, height: 900 });
            const changedPixels = pixelmatch(
              baseline.data,
              current.data,
              diff.data,
              width,
              900,
              { threshold: diffThreshold },
            );
            const diffPercent = (changedPixels / (width * 900)) * 100;
            if (diffPercent > maxDiffPercent) {
              for (const [suffix, image] of [
                ["baseline", baseline],
                ["current", current],
                ["diff", diff],
              ])
                fs.writeFileSync(
                  path.join(output, `${key}-${suffix}.png`),
                  PNG.sync.write(image),
                );
              failures.push(
                `${key}: ${diffPercent.toFixed(2)}% pixels changed (budget ${maxDiffPercent}%; see ${output})`,
              );
              process.stderr.write(
                `FAIL ${key}: ${diffPercent.toFixed(2)}% pixels changed\n`,
              );
            } else {
              process.stdout.write(
                `PASS ${key}: ${diffPercent.toFixed(2)}% pixels changed\n`,
              );
            }
          } catch (error) {
            if (!updateBaselines) {
              await page
                .screenshot({
                  path: path.join(output, `${key}-error.png`),
                  fullPage: false,
                })
                .catch(() => {});
            }
            throw new Error(`${key}: ${error.message}`, { cause: error });
          } finally {
            await context.close();
          }
        }
  } finally {
    await browser.close();
  }

  if (failures.length) {
    process.stderr.write(
      `Visual regression budget exceeded for ${failures.length} case(s):\n${failures.map((failure) => `- ${failure}`).join("\n")}\n`,
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
