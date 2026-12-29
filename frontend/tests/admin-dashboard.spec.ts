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
    let releaseModule!: () => void;
    const moduleDelay = new Promise<void>((resolve) => {
      releaseModule = resolve;
    });
    let moduleRequested = false;
    let recordsRequested = false;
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
      // Capture the lazy-module fallback separately from the records-loading
      // fallback. The module gate makes a missing skeleton style observable.
      await page.route(
        /\/(?:assets\/Dashboard-[^/]+\.js|src\/features\/admin\/Dashboard\.tsx)(?:\?.*)?$/,
        async (route) => {
          moduleRequested = true;
          await moduleDelay;
          await route.continue();
        },
      );
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/records") {
          if (!url.search) recordsRequested = true;
          await delay;
        }
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      });
      await page.goto("/admin?tab=dashboard", {
        waitUntil: "domcontentloaded",
      });
      await expect.poll(() => moduleRequested).toBe(true);
      const skeleton = page.getByRole("status", { name: "正在加载工作台" });
      await expect(skeleton).toBeVisible();
      await expect(skeleton.locator(".dashboard-metric")).toHaveCount(6);
      await expect(skeleton.locator(".dashboard-grid > section")).toHaveCount(
        4,
      );
      const grid = skeleton.locator(".dashboard-grid");
      const columnPattern = width > 720 ? /^[\d.]+px [\d.]+px$/ : /^[\d.]+px$/;
      await expect(grid).toHaveCSS("display", "grid");
      const columns = () =>
        grid.evaluate(
          (element) => getComputedStyle(element).gridTemplateColumns,
        );
      // Do not release the lazy module until its visible fallback has the
      // expected responsive columns; a detached or unstyled node is invalid.
      await expect.poll(columns).toMatch(columnPattern);
      const loadingColumns = await columns();
      expect(loadingColumns).toMatch(columnPattern);
      await page.screenshot({
        path: testInfo.outputPath("dashboard-loading-module.png"),
      });
      releaseModule();
      await expect.poll(() => recordsRequested).toBe(true);
      await expect(skeleton).toBeVisible();
      await expect(grid).toHaveCSS("display", "grid");
      await expect.poll(columns).toBe(loadingColumns);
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
      if (width <= 560) {
        const metrics = dashboard.locator(".dashboard-metrics");
        const geometry = await metrics.evaluate((element) =>
          Array.from(element.children, (child) => {
            const { x, y, width, height } = child.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
        expect(new Set(geometry.map((box) => box.y)).size).toBe(2);
        const widths = geometry.map((box) => box.width);
        // Grid tracks divide physical pixels; one subpixel difference is normal.
        expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(
          1,
        );
        const tasks = await dashboard
          .locator(".dashboard-panel--tasks")
          .boundingBox();
        const grades = await dashboard
          .locator(".dashboard-panel--grades")
          .boundingBox();
        expect(tasks!.y).toBeLessThan(grades!.y);
        expect(tasks!.y).toBeLessThan(height);
        await expect(
          dashboard.getByRole("link", { name: /待审核稿件/ }),
        ).toBeInViewport();
      }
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
      await expect(
        page.getByRole("heading", { name: "稿件审核" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "合成待审", exact: true }),
      ).toBeVisible();
    } finally {
      releaseModule();
      release();
      // Navigation may enqueue a final backlog request. Keep the local
      // synthetic server alive until every intercepted request has settled.
      try {
        await page.unrouteAll({ behavior: "wait" });
      } finally {
        await fixture.close();
      }
    }
  });
}
