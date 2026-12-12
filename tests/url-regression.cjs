const fs = require("node:fs");
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const baseURL = process.env.HISTORY_TEST_URL || "http://127.0.0.1:8765";
(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ||
    (process.platform === "linux" && fs.existsSync("/usr/bin/chromium"))
      ? { executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium" }
      : {}),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    await page.route("**/api/**", (route) => {
      const url = route.request().url();
      return route.fulfill({
        json: url.includes("/records?type=zhengshi")
          ? [
              {
                id: 1,
                title: "测试",
                content: "正文",
                date: "2026-11-20",
                grade: "八上",
              },
            ]
          : url.includes("/characters")
            ? [{ name: "测试人物", nicknames: [], desc: "档案" }]
            : url.includes("/config/public")
              ? {}
              : [],
      });
    });
    await page.goto(`${baseURL}/index.html?view=grade&grade=八上`);
    await page.locator(".timeline-event-copy").first().waitFor();
    await page.locator("#layoutToggleBtn").click();
    assert.equal(new URL(page.url()).searchParams.get("layout"), "grid");
    assert.equal(
      await page.locator("#layoutToggleBtn").getAttribute("aria-pressed"),
      "true",
    );
    await page.reload();
    assert.equal(
      await page.locator("#layoutToggleBtn").getAttribute("aria-pressed"),
      "true",
    );
    const filterSummary = page.locator("#viewFilterToggle");
    if (await filterSummary.isVisible()) await filterSummary.click();
    await page.locator('[data-type="characters"]').click();
    await page.locator("#characterSortSelect").selectOption("alphabet");
    assert.equal(new URL(page.url()).searchParams.get("sort"), "alphabet");
    await page.goBack();
    assert.equal(
      await page.locator("#characterSortSelect").inputValue(),
      "popularity",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
  } finally {
    await browser.close();
  }
  console.log("URL and layout regressions passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
