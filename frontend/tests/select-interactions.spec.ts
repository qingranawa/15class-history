import { expect, test } from "@playwright/test";

const devBaseURL = process.env.REACT_TEST_DEV_SERVER === "1"
  ? process.env.REACT_TEST_BASE_URL ?? "http://127.0.0.1:4174"
  : "http://127.0.0.1:4174";

test("共享选择器在触屏、受控与非受控状态及弹窗 Portal 中保持一致", async ({
  browser,
  browserName,
}) => {
  test.skip(browserName === "firefox", "本回归验证 Chromium/WebKit 的移动触屏输入");
  const context = await browser.newContext({
    baseURL: devBaseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    await page.goto("/tests/fixtures/select-interactions.html");
    await expect(page.getByRole("heading", { name: "合成选择器交互测试" })).toBeVisible();

    const tap = async (locator: import("@playwright/test").Locator) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error("触屏目标未渲染");
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };
    const uncontrolled = page.locator('button[aria-label="非受控选择器"]');
    const controlled = page.locator('button[aria-label="受控选择器"]');
    await tap(uncontrolled);
    await expect(page.locator("html")).toHaveAttribute("data-last-pointer-type", "touch");
    await expect(uncontrolled).toHaveAttribute("aria-expanded", "true");
    await tap(controlled);
    await expect(uncontrolled).toHaveAttribute("aria-expanded", "false");
    await expect(controlled).toHaveAttribute("aria-expanded", "true");
    await tap(controlled);
    await expect(controlled).toHaveAttribute("aria-expanded", "false");

    await tap(page.getByRole("button", { name: "打开弹窗选择器" }));
    const dialog = page.getByRole("dialog", { name: "合成弹窗表单" });
    const portalSelect = page.locator('button[aria-label="弹窗 Portal 选择器"]');
    await expect(dialog).toBeVisible();
    await tap(portalSelect);
    await expect(portalSelect).toHaveAttribute("aria-expanded", "true");
    await tap(page.getByRole("option", { name: "第二项" }));
    await expect(portalSelect).toHaveAttribute("aria-expanded", "false");
    await expect(portalSelect).toContainText("第二项");
  } finally {
    await context.close();
  }
});
