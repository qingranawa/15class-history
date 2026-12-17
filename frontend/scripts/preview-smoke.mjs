import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "playwright";

const base = process.env.REACT_PREVIEW_URL?.replace(/\/$/, "");
if (!base) throw new Error("REACT_PREVIEW_URL is required");
const expectedCommit = process.env.REACT_EXPECTED_COMMIT;
const engines = { chromium, firefox, webkit };
const selected = (
  process.env.REACT_PREVIEW_BROWSERS || "chromium,firefox,webkit"
)
  .split(",")
  .map((name) => name.trim());
const viewports = [
  { width: 320, height: 720 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
];

assert.ok(base.startsWith("https://"), "preview smoke requires HTTPS");
if (expectedCommit) {
  const index = await fetch(base + "/");
  assert.equal(index.status, 200, "preview index status");
}
for (const engine of selected) {
  const browser = await engines[engine].launch({ headless: true });
  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const pageErrors = [];
      const failedLocal = [];
      const badLocal = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("requestfailed", (request) => {
        if (!request.url().startsWith(base)) return;
        const reason = request.failure()?.errorText || "";
        // Closing the reader aborts optional in-flight queries; cancelled
        // same-origin requests are expected. Real network failures still fail.
        if (/ERR_ABORTED|NS_BINDING_ABORTED|cancelled|canceled/i.test(reason))
          return;
        failedLocal.push(request.url() + " (" + reason + ")");
      });
      page.on("response", (response) => {
        const url = response.url();
        if (
          !url.startsWith(base) ||
          response.status() < 400 ||
          response.status() === 304
        )
          return;
        if (url.includes("/assets/") || url.includes("/api/"))
          badLocal.push(response.status() + " " + url);
      });
      await page.goto(base + "/?view=zhengshi&source=preview-smoke", {
        waitUntil: "domcontentloaded",
      });
      await page.getByRole("heading", { name: "15班史记", level: 1 }).waitFor();
      const firstRecord = page.locator(".archive-record-link").first();
      await firstRecord.waitFor({ state: "visible", timeout: 15000 });
      const dimensions = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        dimensions.scrollWidth <= dimensions.clientWidth,
        `horizontal overflow at ${engine}/${viewport.width}: ${JSON.stringify(dimensions)}`,
      );
      const summary = page.locator("summary").filter({ hasText: "筛选" });
      const filters = page.getByRole("navigation", { name: "史事与栏目" });
      if (!(await filters.isVisible())) {
        await summary.click();
        await filters.waitFor({ state: "visible" });
      }
      await filters
        .getByRole("link", { name: "正史", exact: true })
        .waitFor({ state: "visible" });
      if (await summary.isVisible()) {
        await summary.click();
        await filters.waitFor({ state: "hidden" });
      }
      const relatedResponse = page.waitForResponse(
        (response) =>
          /\/api\/records\/\d+\/relations$/.test(
            new URL(response.url()).pathname,
          ),
        { timeout: 15000 },
      );
      const versionsResponse = page.waitForResponse(
        (response) =>
          /\/api\/records\/\d+\/versions$/.test(
            new URL(response.url()).pathname,
          ),
        { timeout: 15000 },
      );
      const peopleResponse = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/characters",
        { timeout: 15000 },
      );
      await firstRecord.click();
      const reader = page.getByRole("dialog", { name: "史事详情" });
      await reader.waitFor({ state: "visible", timeout: 15000 });
      const heading = (
        await reader.locator(".archive-reader-article h3").first().textContent()
      )?.trim();
      assert.ok(
        heading,
        `missing rendered record heading at ${engine}/${viewport.width}`,
      );
      const [related, versions, people] = await Promise.all([
        relatedResponse,
        versionsResponse,
        peopleResponse,
      ]);
      assert.ok(related.ok(), "record relations API failed");
      assert.ok(versions.ok(), "record versions API failed");
      assert.ok(people.ok(), "characters API failed");
      await reader
        .getByRole("region", { name: "本卷相关人物" })
        .waitFor({ state: "visible" });
      await reader.getByRole("button", { name: "返回", exact: true }).click();
      await reader.waitFor({ state: "detached" });
      assert.equal(
        new URL(page.url()).searchParams.get("readingRecord"),
        null,
        "readingRecord must be removed after closing",
      );
      assert.deepEqual(
        pageErrors,
        [],
        `page errors at ${engine}/${viewport.width}: ${pageErrors.join(" | ")}`,
      );
      assert.deepEqual(
        failedLocal,
        [],
        `same-origin request failures at ${engine}/${viewport.width}`,
      );
      assert.deepEqual(
        badLocal,
        [],
        `same-origin failed responses at ${engine}/${viewport.width}`,
      );
      await page.goto(
        base +
          "/history/index.html?view=grade&grade=" +
          encodeURIComponent("八上"),
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForFunction(() => location.pathname === "/", null, {
        timeout: 10000,
      });
      assert.equal(
        new URL(page.url()).searchParams.get("grade"),
        "八上",
        "legacy entry must preserve its query",
      );
      await page.goto(base + "/login.html", { waitUntil: "domcontentloaded" });
      await page.locator("h1, h2").first().waitFor({ state: "visible" });
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
        true,
        "login page overflow",
      );
      console.log(`${engine} ${viewport.width}px passed | record: ${heading}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
console.log(
  `preview smoke passed: ${selected.join(", ")} x ${viewports.length} viewports`,
);
