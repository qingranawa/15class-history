import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.REACT_TEST_BASE_URL ?? "http://127.0.0.1:4174",
});

test("development UI preview renders shared controls, states and theme variants", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/__ui-preview");
  await expect(page.getByRole("heading", { name: "共享界面组件" })).toBeVisible();
  await page.getByRole("button", { name: "打开对话框" }).click();
  await expect(page.getByRole("dialog", { name: "对话框示例" })).toBeVisible();
  await page.getByRole("button", { name: "关闭对话框" }).click();
  await page.getByRole("tab", { name: "状态反馈" }).click();
  await expect(page.getByRole("alert").getByRole("heading", { name: "暂时无法加载内容" })).toBeVisible();
  await page.getByRole("button", { name: "切换至浅色主题" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "test-results/ui-components-preview-light-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 395, height: 651 });
  await page.screenshot({ path: "test-results/ui-components-preview-light-mobile.png", fullPage: true });
});
