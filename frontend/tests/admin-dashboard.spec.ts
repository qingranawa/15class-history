import { expect, test } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

for (const [theme, width, height] of [
  ["dark", 1440, 900],
  ["light", 390, 844],
] as const) {
  test(`工作台真实计数、图表及布局 ${theme} ${width}px`, async ({
    page,
  }, testInfo) => {
    const fixture = await startAdminRecordFixture();
    let release!: () => void;
    const delay = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(
        (token) => localStorage.setItem("admin_token", token),
        fixture.tokens[0],
      );
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/records") await delay;
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      });
      await page.goto("/admin?tab=dashboard");
      const skeleton = page.getByRole("status", { name: "正在加载工作台" });
      await expect(skeleton).toBeVisible();
      await expect(skeleton.locator(".dashboard-metric")).toHaveCount(6);
      await expect(skeleton.locator(".dashboard-grid > section")).toHaveCount(
        4,
      );
      const loadingColumns = await skeleton
        .locator(".dashboard-grid")
        .evaluate((element) => getComputedStyle(element).gridTemplateColumns);
      await page.screenshot({
        path: testInfo.outputPath("dashboard-loading.png"),
      });
      release();
      await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
      const dashboard = page.locator(".dashboard-overview");
      await expect(dashboard.locator(".dashboard-metric")).toHaveCount(6);
      await expect(
        dashboard.getByRole("link", { name: "史事总数 3" }),
      ).toBeVisible();
      await expect(dashboard.locator(".dashboard-bar dt")).toHaveText([
        "七上",
        "七下",
        "八上",
        "八下",
        "九上",
        "九下",
      ]);
      await expect(dashboard.locator(".dashboard-bar dd strong")).toHaveText([
        "0",
        "1",
        "1",
        "0",
        "1",
        "0",
      ]);
      await expect(dashboard.locator(".dashboard-legend dd")).toHaveText([
        "1",
        "1",
        "1",
      ]);
      await expect(
        dashboard.locator(".dashboard-donut__total strong"),
      ).toHaveText("3");
      expect(
        await dashboard
          .locator(".dashboard-grid")
          .evaluate((element) => getComputedStyle(element).gridTemplateColumns),
      ).toBe(loadingColumns);
      expect(
        await dashboard.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath("dashboard-ready.png"),
      });
      const review = dashboard.getByRole("link", {
        name: "待审核 1",
        exact: true,
      });
      await review.focus();
      await expect(review).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/tab=review/);
    } finally {
      release();
      await fixture.close();
    }
  });
}
