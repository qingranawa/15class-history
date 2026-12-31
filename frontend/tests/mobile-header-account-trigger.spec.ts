import { expect, test } from "@playwright/test";
const username = "synthetic_long_committee_member_name_2026_test";
for (const theme of ["light", "dark"] as const) {
  test(`移动顶栏账户图标不截断用户名，菜单及桌面不变（${theme}）`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.addInitScript(() =>
      localStorage.setItem("site_token", "synthetic-header-trigger"),
    );
    await page.route("**/api/**", (route) =>
      new URL(route.request().url()).pathname === "/api/auth/me"
        ? route.fulfill({
            json: {
              id: 71,
              username,
              role: "Reviewer",
              accessLevel: 3,
              rosterVerified: true,
            },
          })
        : route.fulfill({
            status: 401,
            json: { error: "synthetic signed out" },
          }),
    );
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/joinus");
    const trigger = page.getByLabel(`账户菜单：${username}`);
    await expect(trigger).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const label = trigger.locator(":scope > span");
    const details = page.locator(".account-menu");
    const panel = page.locator(".account-menu__panel");
    const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
    for (const width of [320, 390, 768, 1088, 1089, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(trigger).toHaveAccessibleName(`账户菜单：${username}`);
      if (width <= 1088) {
        await expect(label).toBeHidden();
        await expect(
          page.getByRole("button", { name: "打开导航菜单" }),
        ).toBeVisible();
      } else {
        await expect(label).toBeVisible();
        await expect(label).toHaveText(username);
        await expect(navigation.getByRole("link")).toHaveCount(5);
      }
      const g = await trigger.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          width: box.width,
          height: box.height,
          icons: [...el.querySelectorAll("svg")].map(
            (svg) => svg.getBoundingClientRect().width,
          ),
          docWidth: document.documentElement.scrollWidth,
          visibleWidth: document.documentElement.clientWidth,
          headerWidth: document.querySelector(".site-header")!.scrollWidth,
          labelDisplay: getComputedStyle(el.querySelector("span")!).display,
        };
      });
      console.log("HEADER_TRIGGER", width, theme, JSON.stringify(g));
      expect(g.width).toBeGreaterThanOrEqual(44);
      expect(g.height).toBeGreaterThanOrEqual(44);
      expect(g.icons).toEqual([18, 16]);
      expect(g.docWidth).toBeLessThanOrEqual(g.visibleWidth);
      expect(g.headerWidth).toBeLessThanOrEqual(width);
      if (width <= 1088) expect(g.width).toBeLessThan(70);
      if (width === 390 || width === 1440) {
        await page.screenshot({
          path: info.outputPath(`header-${width}-${theme}.png`),
          clip: { x: 0, y: 0, width, height: 330 },
          animations: "disabled",
        });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await expect(details).toHaveAttribute("open", "");
        await expect(panel).toBeVisible();
        await expect(
          panel.locator(".account-menu__identity strong"),
        ).toHaveText(username);
        await expect(
          panel.getByRole("link", { name: "账户设置" }),
        ).toHaveAttribute("href", "/account");
        await expect(
          panel.getByRole("link", { name: "管理后台" }),
        ).toHaveAttribute("href", "/admin");
        await expect(
          panel.getByRole("button", { name: "退出登录" }),
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath(`header-menu-${width}-${theme}.png`),
          clip: { x: 0, y: 0, width, height: 420 },
          animations: "disabled",
        });
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        await expect(trigger).toBeFocused();
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "打开导航菜单" }).click();
    await expect(navigation).toBeVisible();
    await page.getByRole("button", { name: "关闭导航菜单" }).click();
    await expect(navigation).toBeHidden();
    await trigger.click();
    await panel.getByRole("link", { name: "账户设置" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(panel).toBeHidden();
  });
}
