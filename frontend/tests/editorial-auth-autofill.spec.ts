import { expect, test } from "@playwright/test";

test("浏览器自动填充伪类的主题遮盖及焦点线（Chromium CSS 模拟）", async ({
  page,
  context,
  browserName,
}, info) => {
  test.setTimeout(90_000);
  // This forces the actual Chromium CSS pseudo-state, not a password-manager
  // credential save/fill flow. No real account or credential is ever used.
  test.skip(
    browserName !== "chromium",
    "DevTools CSS pseudo-state is Chromium-only",
  );
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 401, json: { error: "synthetic signed out" } }),
  );
  for (const scheme of ["light", "dark"] as const) {
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/login");
      const cdp = await context.newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      for (const mode of ["登录账户", "注册账户"]) {
        await page.getByRole("tab", { name: mode, exact: true }).click();
        const user = page.getByLabel("用户名", { exact: true });
        const password = page.getByLabel("密码", { exact: true });
        await user.fill("synthetic_editor");
        await password.fill("SyntheticPass-123");
        const { root } = await cdp.send("DOM.getDocument");
        for (const selector of [
          "input[name=username]",
          "input[name=password]",
        ]) {
          const { nodeId } = await cdp.send("DOM.querySelector", {
            nodeId: root.nodeId,
            selector,
          });
          await cdp.send("CSS.forcePseudoState", {
            nodeId,
            forcedPseudoClasses: ["autofill"],
          });
          const color = await page.locator(selector).evaluate((e) => ({
            autofill: e.matches(":autofill"),
            webkit: e.matches(":-webkit-autofill"),
            shadow: getComputedStyle(e).boxShadow,
            textFill: getComputedStyle(e).webkitTextFillColor,
            expectedText: getComputedStyle(document.documentElement).color,
            surface: getComputedStyle(
              document.querySelector(".editorial-auth")!,
            ).backgroundColor,
          }));
          expect(color.autofill).toBe(true);
          expect(color.webkit).toBe(true);
          expect(color.shadow).toContain(color.surface);
          expect(color.shadow).toContain("1000px inset");
          expect(color.textFill).toBe(color.expectedText);
        }
        await user.focus();
        const focusedShadow = await user.evaluate(
          (e) => getComputedStyle(e).boxShadow,
        );
        expect(focusedShadow).toContain("0px 1px 0px 0px");
        await password.focus();
        const frame = await page
          .locator(".password-input")
          .evaluate((e) => getComputedStyle(e).boxShadow);
        expect(frame).toContain("0px 1px 0px 0px");
        await page.screenshot({
          path: info.outputPath(
            `autofill-css-${mode === "登录账户" ? "login" : "register"}-${width}-${scheme}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
      }
      await cdp.detach();
    }
  }
});
