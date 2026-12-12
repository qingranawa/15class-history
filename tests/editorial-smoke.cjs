const fs = require("node:fs");
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const baseURL = process.env.HISTORY_TEST_URL || "http://127.0.0.1:8765";

(async () => {
  const executable =
    process.env.CHROMIUM_PATH ||
    (process.platform === "linux" && fs.existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : undefined);
  const browser = await chromium.launch({
    headless: true,
    ...(executable ? { executablePath: executable } : {}),
    args: ["--no-sandbox"],
  });
  try {
    for (const width of [320, 390, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      page.setDefaultTimeout(8000);
      await page.addInitScript(() =>
        localStorage.setItem("admin_token", "test-token"),
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/**", (route) =>
        route.fulfill({
          json: route.request().url().includes("/auth/me")
            ? {
                id: 1,
                username: "synthetic-committee",
                role: "SupervisorGeneral",
                accessLevel: 4,
                rosterVerified: false,
              }
            : [],
        }),
      );
      await page.goto(`${baseURL}/editorial.html?embedded=1`);
      const embeddedTab = page.locator('[data-tab="committee"]');
      await embeddedTab.waitFor({ state: "attached" });
      assert.equal(
        await embeddedTab.isVisible(),
        false,
        "embedded admin tab strip stays hidden",
      );
      await page.locator("#editorForm").waitFor();

      await page.goto(`${baseURL}/admin.html`);
      await page.locator("#adminApp").waitFor({ state: "visible" });
      const accessNav = page.locator('#sidebarNav [data-nav="access"]');
      await accessNav.waitFor({ state: "attached" });
      if (width <= 768) await page.locator("[data-sidebar-toggle]").click();
      await accessNav.click();
      await page.getByText("批量调整史事等级").waitFor();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `page overflow at ${width}px`,
      );
      assert.deepEqual(errors, []);
      console.log(`editorial ${width}: passed`);
      await page.close();
    }
    const publicPage = await browser.newPage({
      viewport: { width: 320, height: 850 },
    });
    publicPage.setDefaultTimeout(8000);
    await publicPage.addInitScript(() =>
      localStorage.setItem("site_token", "synthetic-member"),
    );
    await publicPage.route("**/api/**", (route) => {
      const url = route.request().url();
      const data = url.includes("/auth/me")
        ? { id: 2, username: "synthetic-member", role: "user", accessLevel: 0 }
        : url.includes("/biographies/me")
          ? {
              id: 1,
              revision: 1,
              title: "Synthetic own biography",
              body: "private test biography",
              related_record_ids: [],
              character_id: null,
              access_level: 0,
              status: "published",
            }
          : [];
      return route.fulfill({ json: data });
    });
    await publicPage.goto(`${baseURL}/editorial.html?own=1&tab=biography`);
    const ownForm = publicPage.locator("#editorForm");
    await ownForm.waitFor();
    assert.equal(
      await publicPage.locator("#tabs").isHidden(),
      true,
      "own mode hides redundant editorial tabs",
    );
    assert.equal(
      await publicPage.locator("[data-tab]").count(),
      0,
      "own mode does not render a redundant tab strip",
    );
    assert.equal(
      await ownForm.locator('input[name="title"]').inputValue(),
      "Synthetic own biography",
    );
    assert.equal(
      await ownForm.locator('textarea[name="body"]').inputValue(),
      "private test biography",
    );
    assert.equal(
      await ownForm.count(),
      1,
      "authenticated member reaches their own biography editor",
    );
    await publicPage.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
