import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import {
  verifiedCandidateAncestry,
  approvedSceneReference,
} from "./approved-editorial-visual.mjs";
import {
  renderContext,
  referenceWithFailureEvidence,
} from "./visual-failure-evidence.mjs";
import { inspectLayout } from "./react-layout-probe.mjs";
import { browserEngines } from "../../frontend/scripts/browser-engines.mjs";
import { nativeClockBrowserEnv } from "./visual-native-clock.mjs";
import {
  baselineOrigins,
  historicalBaseline,
  localOrigin,
  reviewedBaselines,
  visualPages,
} from "./visual-reviewed-baselines.mjs";
const engineName = process.env.REACT_VISUAL_ENGINE || "chromium";
assert.ok(["chromium", "firefox", "webkit"].includes(engineName));

const candidate = localOrigin(
  process.env.VISUAL_CANDIDATE_URL,
  "VISUAL_CANDIDATE_URL",
);
const output =
  process.env.HISTORY_SCREENSHOT_DIR ??
  path.join(os.tmpdir(), "history-react-visual");
const inject = process.env.VISUAL_INJECT_DEFECT === "1";
const layout = process.env.REACT_VISUAL_CHECK_LAYOUT === "1";
const captureFailures = [];
const pixelThreshold = 0.1;
const maxChangedPercent = 2;

// Baseline paths are the established React entry points on main; candidate
// paths are the canonical post-migration pages. This is not a legacy HTML baseline.
const routes = {
  home: ["/?view=zhengshi", "/?view=zhengshi", "guest", /15班史记/],
  guide: ["/guide.html", "/guide", "guest", /新手指南/],
  contribute: ["/contribute.html", "/contribute", "guest", /如何投稿/],
  joinus: ["/joinus.html", "/joinus", "guest", /加入我们/],
  login: ["/login", "/login", "guest", /15班史记/],
  account: ["/account", "/account", "member", /账户设置/],
  submit: ["/submit.html", "/submit", "guest", /提交草稿/],
  admin: ["/admin", "/admin", "admin", null],
  editorial: [
    "/editorial.html?embedded=1",
    "/editorial?embedded=1",
    "admin",
    /编纂工作台/,
  ],
  principle: ["/principle", "/principle", "guest", /编纂宪章/],
};

function list(name, fallback) {
  return (process.env[name] ?? fallback)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
const pages = visualPages(process.env.VISUAL_PAGES);
assert.deepEqual(
  Object.keys(routes).sort(),
  Object.keys(reviewedBaselines).sort(),
);
const origins = baselineOrigins(pages, process.env.VISUAL_BASELINE_ORIGINS);
const widths = list("VISUAL_WIDTHS", "320,360,390,430,768,1024,1440,1920").map(
  Number,
);
const themes = list("VISUAL_THEMES", "light,dark");
assert.ok(
  pages.length && pages.every((name) => Object.hasOwn(routes, name)),
  "invalid VISUAL_PAGES",
);
assert.ok(
  widths.length &&
    widths.every(
      (width) => Number.isInteger(width) && width >= 240 && width <= 3000,
    ),
  "invalid VISUAL_WIDTHS",
);
assert.ok(
  themes.length &&
    themes.every((theme) => theme === "light" || theme === "dark"),
  "invalid VISUAL_THEMES",
);
if (inject)
  assert.equal(
    pages.length * widths.length * themes.length,
    1,
    "one case per negative control",
  );

const fixture = {
  id: 1,
  title: "合成视觉样本",
  summary: "仅供本地视觉回归。",
  content: "这是虚构的班史阅读正文，不对应任何真实人物或事件。".repeat(16),
  honorific: "合成史评",
  notes: "合成备注",
  date: "2026-11-20",
  grade: "八上",
  type: "zhengshi",
  status: "approved",
  access_level: 0,
  revision: 1,
  related_character_ids: [],
};

const viewports =
  layout && process.env.LAYOUT_VIEWPORTS
    ? list("LAYOUT_VIEWPORTS", "").map((value) => {
        assert.match(value, /^\d+x\d+$/);
        const [width, height] = value.split("x").map(Number);
        assert.ok(
          width >= 240 && width <= 3000 && height >= 240 && height <= 3000,
          "layout viewport dimensions must be between 240 and 3000",
        );
        return { width, height };
      })
    : widths.map((width) => ({ width, height: 900 }));
assert.ok(viewports.length);

function routeAPI(route, role, url) {
  if (route.request().method() !== "GET")
    return route.fulfill({
      status: 405,
      json: { error: "read-only visual fixture" },
    });
  const api = url.pathname;
  let data = [];
  if (api === "/api/auth/me") {
    if (role === "guest") return route.fulfill({ status: 401, json: {} });
    data = {
      id: 901,
      username: "synthetic-visual",
      role: role === "admin" ? "Chairperson" : "user",
      accessLevel: role === "admin" ? 5 : 1,
      rosterVerified: true,
    };
  } else if (api === "/api/mcp/public/grants") {
    data = { enabled: true, grants: [] };
  } else if (api === "/api/config/public") {
    data = { defaultGrade: "八上" };
  } else if (api === "/api/config" || api === "/api/roster/meta") {
    data = {};
  } else if (api === "/api/records") {
    data =
      !url.searchParams.has("type") ||
      url.searchParams.get("type") === "zhengshi"
        ? [fixture]
        : [];
  } else if (api === "/api/records/1") {
    data = fixture;
  }
  return route.fulfill({ status: 200, json: data });
}

// A tiny local, self-contained PDF for identical rendering in both builds.
function testPdf() {
  const stream = "BT /F1 16 Tf 24 255 Td (Synthetic constitution page) Tj ET\n";
  const entries = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const [i, entry] of entries.entries()) {
    offsets.push(`${String(body.length).padStart(10, "0")} 00000 n `);
    body += `${i + 1} 0 obj\n${entry}\nendobj\n`;
  }
  const startXref = body.length;
  body += `xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;
  return Buffer.from(body);
}

async function capture(
  browser,
  origin,
  url,
  width,
  height,
  theme,
  role,
  heading,
  name,
  defect,
  candidateCapture = false,
) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    timezoneId: "UTC",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    // Keep random test inputs out of screenshots and don't contact any external origin.
    await context.clock.setFixedTime(new Date("2026-12-22T12:00:00Z"));
    await context.addInitScript((selected) => {
      if (selected === "member")
        localStorage.setItem("site_token", "synthetic-visual-site");
      if (selected === "admin")
        localStorage.setItem("admin_token", "synthetic-visual-admin");
    }, role);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const requested = new URL(route.request().url());
      if (requested.origin !== origin) return route.abort();
      if (requested.pathname.startsWith("/api/"))
        return routeAPI(route, role, requested);
      if (requested.pathname === "/documents/principle.pdf") {
        return route.fulfill({
          status: 200,
          contentType: "application/pdf",
          body: testPdf(),
        });
      }
      return route.continue();
    });
    const response = await page.goto(origin + url, {
      waitUntil: "domcontentloaded",
    });
    assert.ok(response?.ok(), `failed to load ${name}`);
    if (heading)
      await page
        .getByRole("heading", { level: 1, name: heading })
        .first()
        .waitFor({ state: "visible" });
    if (name === "home")
      await page
        .getByText(fixture.title, { exact: true })
        .first()
        .waitFor({ state: "visible" });
    if (name === "admin")
      await page
        .getByRole("main", { name: "管理工作区" })
        .waitFor({ state: "visible" });
    if (name === "editorial") {
      const create = page.getByRole("button", {
        name: "新增条目",
        exact: true,
      });
      // Candidate workspaces explicitly expose the creation action after
      // hydration. Waiting for it prevents a race where the screenshot is
      // captured before the editor has been opened. Historical render paths
      // remain unchanged to preserve the exact frozen reference pixels.
      if (candidateCapture) {
        await create.waitFor({ state: "visible" });
        await create.click();
        await page
          .getByRole("heading", { name: "新增委员会史", exact: true })
          .waitFor({ state: "visible" });
      } else if (await create.isVisible()) await create.click();
      await page.evaluate(() => {
        const main = document.querySelector(".admin-main");
        if (main) main.scrollTop = 0;
        else window.scrollTo(0, 0);
      });
    }
    if (name === "principle")
      await page
        .locator('[data-document-state="ready"]')
        .waitFor({ state: "visible", timeout: 45_000 });
    if (name === "home" && width >= 768) {
      await page
        .locator(".archive-sort__direction")
        .first()
        .waitFor({ state: "visible" });
      await page
        .locator(".archive-sort__layout")
        .first()
        .waitFor({ state: "attached" });
    }
    await page.waitForLoadState("networkidle");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    // Static contact strings are irrelevant to geometry and must never enter test artifacts.
    await page
      .locator(".info-contact-card__wechat, .info-page__mono")
      .evaluateAll((elements) =>
        elements.forEach((element) => {
          element.textContent = "合成联络标识 V-001";
        }),
      );
    if (defect)
      await page.addStyleTag({
        content: "html { filter: invert(1) !important; }",
      });
    const data = await page.screenshot({
      animations: "disabled",
      caret: "hide",
      fullPage: false,
    });
    assert.deepEqual(errors, [], `${name} raised browser errors`);
    const geometry = layout ? await page.evaluate(inspectLayout) : null;
    return { data, geometry };
  } finally {
    await context.close();
  }
}

await fs.mkdir(output, { recursive: true });
const approvedSourceCommits = verifiedCandidateAncestry(
  new URL("../../", import.meta.url),
  await fs.readFile(
    new URL(
      "../../frontend/dist/RELEASE-ARTIFACT-APPROVAL.txt",
      import.meta.url,
    ),
    "utf8",
  ),
);
const nativeClockEnv = nativeClockBrowserEnv(engineName);
const browser = await browserEngines[engineName].launch({
  headless: true,
  ...(nativeClockEnv ? { env: nativeClockEnv } : {}),
  ...(engineName === "chromium" && process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
    : {}),
});
const context = await renderContext(
  new URL("../../", import.meta.url),
  engineName,
  browser.version(),
);
const comparisons = [];
const failures = [];
try {
  for (const name of pages)
    for (const { width, height } of viewports)
      for (const theme of themes) {
        const key = `${name}-${width}x${height}-${theme}`;
        const [beforePath, afterPath, role, heading] = routes[name];
        const baselineCommit = reviewedBaselines[name];
        try {
          const previous = await capture(
            browser,
            origins[baselineCommit],
            baselineCommit === historicalBaseline ? beforePath : afterPath,
            width,
            height,
            theme,
            role,
            heading,
            name,
            false,
          );
          const current = await capture(
            browser,
            candidate,
            afterPath,
            width,
            height,
            theme,
            role,
            heading,
            name,
            inject,
            true,
          );
          const before = PNG.sync.read(previous.data);
          const after = PNG.sync.read(current.data);
          if (layout) {
            if (
              current.geometry.documentWidth >
              current.geometry.viewportWidth + 1
            )
              captureFailures.push(
                `${key}: canvas exceeds viewport width (${current.geometry.documentWidth})`,
              );
            for (const metric of [
              "offenders",
              "containerOverflows",
              "clippedText",
              "invisibleControls",
              "obscuredControls",
              "unexpectedOverlaps",
            ]) {
              const previousIdentifiers = new Set(
                previous.geometry[metric].map((item) => JSON.stringify(item)),
              );
              const newDefects = current.geometry[metric].filter(
                (item) => !previousIdentifiers.has(JSON.stringify(item)),
              );
              if (newDefects.length)
                captureFailures.push(
                  `${key}: new ${metric}: ${JSON.stringify(newDefects.slice(0, 4))}`,
                );
            }
          }
          assert.deepEqual([before.width, before.height], [width, height]);
          assert.deepEqual([after.width, after.height], [width, height]);
          const diff = new PNG({ width, height });
          const historicalChanged = pixelmatch(
            before.data,
            after.data,
            diff.data,
            width,
            height,
            { threshold: pixelThreshold },
          );
          const reference = await referenceWithFailureEvidence({
            output,
            key,
            before,
            after,
            historicalDiff: diff,
            context,
            resolveReference: () =>
              approvedSceneReference({
                key,
                width,
                height,
                theme,
                route: afterPath,
                role: role === "admin" ? "Chairperson" : role,
                engine: engineName,
                browserVersion: browser.version(),
                baselineCommit,
                before,
                approvedSourceCommits,
                context,
                injecting: inject,
              }),
          });
          const changed = reference
            ? pixelmatch(
                reference.image.data,
                after.data,
                diff.data,
                width,
                height,
                { threshold: pixelThreshold },
              )
            : historicalChanged;
          const percent = (changed / (width * height)) * 100;
          comparisons.push({
            key,
            baselineCommit,
            changed,
            percent,
            ...(reference
              ? {
                  historicalChanged,
                  historicalPercent:
                    (historicalChanged / (width * height)) * 100,
                  approvedSourceCommit: reference.sourceCommit,
                  approvedAfterPngSha256: reference.approvedAfterPngSha256,
                }
              : {}),
          });
          if (
            percent > maxChangedPercent ||
            process.env.VISUAL_SAVE_ALL === "1"
          ) {
            for (const [suffix, image] of [
              ["before", before],
              ...(reference ? [["approved", reference.image]] : []),
              ["after", after],
              ["diff", diff],
            ]) {
              await fs.writeFile(
                path.join(output, `${key}-${suffix}.png`),
                PNG.sync.write(image),
              );
            }
          }
          if (percent > maxChangedPercent)
            failures.push(`${key}: ${percent.toFixed(4)}%`);
          console.log(`${key}: ${changed} px (${percent.toFixed(4)}%)`);
        } catch (error) {
          captureFailures.push(`${key}: ${error.message}`);
        }
      }
} finally {
  await browser.close();
}
await fs.writeFile(
  path.join(output, "react-visual-comparison.json"),
  JSON.stringify(
    {
      browser: browser.version(),
      renderContext: context,
      reviewedBaselines: Object.fromEntries(
        pages.map((name) => [name, reviewedBaselines[name]]),
      ),
      pixelThreshold,
      maxChangedPercent,
      comparisons,
      failures,
      captureFailures,
      injectedDefect: inject,
    },
    null,
    2,
  ) + "\n",
);
assert.deepEqual(captureFailures, [], "Visual screenshot/layout case failed");
assert.deepEqual(failures, [], "Visual regression budget exceeded");
console.log(`React visual comparison passed: ${comparisons.length} cases`);
