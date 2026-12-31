import { expect, test } from "@playwright/test";

test("public footer groups real routes and rights has an independent, pending entry", async ({
  page,
}) => {
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill({
      status: pathname === "/api/auth/me" ? 401 : 200,
      json: pathname === "/api/config/public" ? { defaultGrade: "八上" } : [],
    });
  });
  await page.goto("/guide");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByText("十五班史记", { exact: true })).toBeVisible();
  const editorial = footer.getByRole("list", { name: "编纂事务" });
  const support = footer.getByRole("list", { name: "服务与支持" });
  for (const [label, href] of [
    ["编纂宪章", "/principle"],
    ["投稿指南", "/contribute"],
    ["加入我们", "/joinus"],
  ]) {
    await expect(
      editorial.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("href", href);
  }
  for (const [label, href] of [
    ["使用指南", "/guide"],
    ["权利保障", "/rights"],
    ["MCP 接入", "/mcp-connect"],
  ]) {
    await expect(
      support.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("href", href);
  }
  await expect(
    footer.getByRole("link", { name: "GitHub", exact: true }),
  ).toHaveAttribute("href", "https://github.com/qingranawa/15class-history");
  const rights = support.getByRole("link", { name: "权利保障" });
  await rights.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/rights$/);
  await expect(
    page.getByRole("heading", { name: "权利保障", exact: true }),
  ).toBeVisible();
  await page
    .locator(".rights-hero")
    .getByRole("link", { name: "提交权利保障工单" })
    .click();
  await expect(page.getByText(/线上受理所需的正式配置尚未满足/)).toBeVisible();
  await expect(page.getByRole("button", { name: "提交工单" })).toBeDisabled();
  await page
    .getByRole("navigation", { name: "面包屑" })
    .getByRole("link", { name: "权利保障" })
    .click();
  await expect(
    page.getByRole("main").getByRole("link", { name: "查阅完整编纂宪章" }),
  ).toHaveAttribute("href", "/principle");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "权利保障", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "首页" }),
  ).toHaveAttribute("href", "/");
});

test("footer maintains the editorial grid, mobile targets and both themes", async ({
  page,
}, testInfo) => {
  await page.route("**/api/**", async (route) => {
    await route.fulfill({ status: 401, json: {} });
  });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/rights");
      const footer = page.getByRole("contentinfo");
      await expect(footer).toBeVisible();
      await expect(footer.getByRole("list")).toHaveCount(2);
      const geometry = await footer.evaluate((element) => {
        const footerRect = element.getBoundingClientRect();
        const brandRect = element
          .querySelector(".site-footer__identity")!
          .getBoundingClientRect();
        const navRect = element
          .querySelector(".site-footer__navigation")!
          .getBoundingClientRect();
        const links = Array.from(
          element.querySelectorAll("a"),
          (link) => link.getBoundingClientRect().height,
        );
        return {
          width: document.documentElement.scrollWidth,
          viewport: window.innerWidth,
          footerLeft: footerRect.left,
          navLeft: navRect.left,
          brandBottom: brandRect.bottom,
          navTop: navRect.top,
          minLinkHeight: Math.min(...links),
        };
      });
      expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
      if (width < 640) {
        expect(geometry.navLeft).toBe(geometry.footerLeft);
        expect(geometry.navTop).toBeGreaterThan(geometry.brandBottom);
        expect(geometry.minLinkHeight).toBeGreaterThanOrEqual(44);
      } else {
        expect(geometry.navLeft).toBeGreaterThan(geometry.footerLeft);
      }
      if (process.env.SITE_FOOTER_SCREENSHOTS === "1") {
        await page.evaluate(() => document.fonts.ready);
        await footer.screenshot({
          path: testInfo.outputPath(`footer-${width}-${colorScheme}.png`),
          animations: "disabled",
        });
      }
    }
  }
});
