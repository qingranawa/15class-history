import { expect, test } from "@playwright/test";

const links = [
  ["/", "首页"],
  ["/announcements", "公告"],
  ["/submit", "提交草稿"],
  ["/principle", "编纂宪章"],
  ["/guide", "指南"],
] as const;

for (const state of ["anonymous", "reader", "staff", "expired"] as const) {
  test(`shared top navigation: ${state}, themes, width and menu semantics`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    const username = "synthetic_header_reader";
    if (state !== "anonymous") {
      await page.addInitScript(() =>
        localStorage.setItem("site_token", "synthetic-header-token"),
      );
    }
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/auth/me") {
          return route.fulfill(
            state === "expired" || state === "anonymous"
              ? { status: 401, json: { error: "synthetic expired session" } }
              : {
                  json: {
                    id: 91,
                    username,
                    role: state === "staff" ? "Reviewer" : "User",
                    accessLevel: 1,
                    rosterVerified: true,
                  },
                },
          );
        }
        return route.fulfill({
          json:
            pathname === "/api/config/public" ? { defaultGrade: "八上" } : [],
        });
      },
    );
    await page.goto("/");
    const header = page.locator(".site-header");
    const brand = header.getByRole("link", { name: "15班史记", exact: true });
    const nav = header.getByRole("navigation", { name: "班史辅助导航" });
    const session = header.locator(".site-session-notice--compact");
    const signedIn = state === "reader" || state === "staff";
    const account = signedIn
      ? header.getByLabel(`账户菜单：${username}`)
      : header.getByRole("link", { name: "登录", exact: true });
    await expect(account).toBeVisible();
    await expect(brand).toHaveText("15班史记");
    await expect(header.locator(".site-brand__mark")).toHaveCount(0);
    await expect(session).toHaveCount(state === "expired" ? 1 : 0);

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [320, 390, 768, 1088, 1089, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const g = await header.evaluate((element) => {
          const r = element.getBoundingClientRect();
          const inner = element
            .querySelector(".site-header__inner")!
            .getBoundingClientRect();
          const nav = element
            .querySelector(".site-navigation")!
            .getBoundingClientRect();
          const target = element
            .querySelector(".site-login-link, .account-menu > summary")!
            .getBoundingClientRect();
          return {
            height: r.height,
            width: r.width,
            scrollWidth: element.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            docWidth: document.documentElement.scrollWidth,
            navCenter: nav.left + nav.width / 2,
            innerCenter: inner.left + inner.width / 2,
            targetHeight: target.height,
            targetWidth: target.width,
          };
        });
        expect(g.scrollWidth).toBeLessThanOrEqual(g.width);
        expect(g.docWidth).toBeLessThanOrEqual(g.clientWidth);
        expect(g.targetHeight).toBeGreaterThanOrEqual(44);
        expect(g.targetWidth).toBeGreaterThanOrEqual(44);
        if (width > 1088) {
          expect(g.height).toBeGreaterThanOrEqual(64);
          expect(g.height).toBeLessThanOrEqual(68);
          expect(Math.abs(g.navCenter - g.innerCenter)).toBeLessThanOrEqual(1);
          await expect(nav.getByRole("link")).toHaveCount(5);
        } else {
          const trigger = header.getByRole("button", { name: "打开导航菜单" });
          await expect(trigger).toBeVisible();
          const b = await trigger.boundingBox();
          expect(b?.height).toBeGreaterThanOrEqual(44);
          expect(b?.width).toBeGreaterThanOrEqual(44);
        }
        if (width === 390 || width === 1440) {
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement)
              document.activeElement.blur();
          });
          await header.screenshot({
            path: info.outputPath(`topbar-${state}-${theme}-${width}.png`),
          });
        }
        if (signedIn && (width === 320 || width === 1440)) {
          await account.focus();
          await page.keyboard.press("Enter");
          await expect(account).toHaveCSS("outline-width", "2px");
          await expect(account).toHaveCSS(
            "outline-color",
            theme === "dark" ? "rgb(240, 156, 138)" : "rgb(148, 62, 52)",
          );
          const panel = header.locator(".account-menu__panel");
          await expect(panel).toBeVisible();
          let box = await panel.boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width);
          await expect(
            panel.getByRole("link", { name: "管理后台" }),
          ).toHaveCount(state === "staff" ? 1 : 0);
          await expect(
            panel.getByRole("link", { name: "账户设置" }),
          ).toBeVisible();
          await expect(
            panel.getByRole("button", { name: "退出登录" }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(panel).toBeHidden();
          await expect(account).toBeFocused();
        }
        if (state === "expired" && (width === 320 || width === 1440)) {
          const summary = session.locator("summary");
          await summary.focus();
          await page.keyboard.press("Enter");
          await expect(summary).toHaveCSS("outline-width", "2px");
          await expect(summary).toHaveCSS(
            "outline-color",
            theme === "dark" ? "rgb(240, 156, 138)" : "rgb(148, 62, 52)",
          );
          const panel = session.locator(".site-session-notice__popover");
          await expect(panel).toBeVisible();
          const box = await panel.boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width);
          await expect(
            panel.getByRole("link", { name: "重新登录" }),
          ).toHaveAttribute("href", "/login");
          await expect(panel.getByRole("link", { name: "重新登录" })).toHaveCSS(
            "color",
            theme === "dark" ? "rgb(240, 156, 138)" : "rgb(148, 62, 52)",
          );
          await page.screenshot({
            path: info.outputPath(`notice-${theme}-${width}.png`),
            clip: { x: 0, y: 0, width, height: 260 },
          });
          await page.keyboard.press("Escape");
          await expect(panel).toBeHidden();
          await expect(summary).toBeFocused();
        }
      }
    }
    // Each actual page determines its own selected item, never copied from the reference illustration.
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [path, label] of links) {
      await page.goto(path);
      const active = nav.getByRole("link", { name: label, exact: true });
      await expect(active).toHaveAttribute("aria-current", "page");
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      const underline = await active
        .locator(".site-navigation__link-label")
        .evaluate((el) => {
          const style = getComputedStyle(el, "::after");
          return {
            width: parseFloat(style.width),
            labelWidth: el.getBoundingClientRect().width,
            height: parseFloat(style.height),
            color: style.backgroundColor,
          };
        });
      expect(
        Math.abs(underline.width - underline.labelWidth),
      ).toBeLessThanOrEqual(1);
      expect(underline.height).toBe(2);
      expect(underline.color).toBe("rgb(240, 156, 138)");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const trigger = header.getByRole("button", { name: "打开导航菜单" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "指南" })).toBeFocused();
    await expect(nav.getByRole("link", { name: "指南" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await nav.getByRole("link", { name: "公告" }).click();
    await expect(page).toHaveURL(/\/announcements$/);
    await expect(nav).toBeHidden();
  });
}
