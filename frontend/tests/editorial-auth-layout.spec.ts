import { expect, test, type Page } from "@playwright/test";

async function geometry(page: Page) {
  return page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    viewportWidth: document.documentElement.clientWidth,
    viewportHeight: document.documentElement.clientHeight,
    footerBottom:
      document
        .querySelector(".editorial-auth__colophon")!
        .getBoundingClientRect().bottom + window.scrollY,
  }));
}
async function inputVisual(page: Page, name: string) {
  return page.locator(`input[name=${name}]`).evaluate((input) => {
    const style = getComputedStyle(input);
    const rect = input.getBoundingClientRect();
    return {
      background: style.backgroundColor,
      color: style.color,
      caret: style.caretColor,
      border: style.borderBottomColor,
      outline: style.outlineStyle,
      width: rect.width,
      height: rect.height,
    };
  });
}
for (const colorScheme of ["light", "dark"] as const) {
  test(`账户入口输入状态及视口布局：${colorScheme}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) =>
      route.fulfill({ status: 401, json: { error: "synthetic signed out" } }),
    );
    for (const [width, height] of [
      [1440, 900],
      [1280, 720],
      [1280, 795],
      [1024, 600],
      [390, 844],
      [390, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      await page.goto("/login");
      await expect(
        page.getByRole("tab", { name: "登录账户", exact: true }),
      ).toBeVisible();
      const user = page.getByLabel("用户名", { exact: true });
      const password = page.getByLabel("密码", { exact: true });
      await expect(user).toBeVisible();
      await expect(user).toHaveValue("");
      const empty = await inputVisual(page, "username");
      expect(empty.background).toBe("rgba(0, 0, 0, 0)");
      await user.fill("synthetic_editor");
      const filledFocus = await inputVisual(page, "username");
      expect(filledFocus.background).toBe(empty.background);
      expect(filledFocus.width).toBe(empty.width);
      expect(filledFocus.height).toBe(empty.height);
      expect(filledFocus.border).not.toBe(empty.border);
      expect(filledFocus.outline).toBe("none");
      await password.fill("SyntheticPass-123");
      expect(await inputVisual(page, "username")).toEqual(empty);
      expect((await inputVisual(page, "password")).background).toBe(
        empty.background,
      );
      const eye = page.getByRole("button", { name: "显示密码" });
      const frameBorder = await page
        .locator(".password-input")
        .evaluate((e) => getComputedStyle(e).borderBottomColor);
      expect(frameBorder).toBe(filledFocus.border);
      const eyeBackground = await eye.evaluate(
        (e) => getComputedStyle(e).backgroundColor,
      );
      expect(eyeBackground).toBe(empty.background);
      if (width === 1440 || (width === 390 && height === 844)) {
        await page.screenshot({
          path: info.outputPath(
            `after-login-${width}x${height}-${colorScheme}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
      }
      await eye.click();
      await expect(password).toHaveAttribute("type", "text");
      await expect(password).toHaveValue("SyntheticPass-123");
      await page.getByRole("button", { name: "隐藏密码" }).click();
      await expect(password).toHaveAttribute("type", "password");
      await user.focus();
      await page.keyboard.press("Tab");
      await expect(password).toBeFocused();
      const login = await geometry(page);
      console.log(
        "AUTH_GEOMETRY",
        colorScheme,
        width,
        height,
        "login",
        JSON.stringify(login),
      );
      expect(login.width).toBe(login.viewportWidth);
      if (width >= 851 || height === 844)
        expect(login.height).toBe(login.viewportHeight);
      await page.getByRole("tab", { name: "注册账户", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "注册账户", exact: true }),
      ).toBeVisible();
      await expect(user).toHaveValue("");
      await expect(password).toHaveValue("");
      await user.fill("synthetic_register");
      await password.fill("SyntheticPass-123");
      if (width === 1440 || (width === 390 && height === 844)) {
        await page.screenshot({
          path: info.outputPath(
            `after-register-${width}x${height}-${colorScheme}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
      }
      const register = await geometry(page);
      console.log(
        "AUTH_GEOMETRY",
        colorScheme,
        width,
        height,
        "register",
        JSON.stringify(register),
      );
      expect(register.width).toBe(register.viewportWidth);
      if (width >= 851 || height === 844)
        expect(register.height).toBe(register.viewportHeight);
      if (width === 390 && height === 560) {
        expect(register.height).toBeGreaterThan(register.viewportHeight);
        const button = page.getByRole("button", {
          name: "注册账户",
          exact: true,
        });
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport();
        expect(register.footerBottom).toBeLessThanOrEqual(register.height);
      }
    }
    expect(errors).toEqual([]);
  });
}
