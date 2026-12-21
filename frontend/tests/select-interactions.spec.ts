import { expect, test } from "@playwright/test";

const localFixtureBaseURL = "http://127.0.0.1:4174";
const productionHosts = new Set([
  "history.qingran.vip",
  "history.qing-ran.cn",
  "15class-history.pages.dev",
]);

function resolveFixtureBaseURL(configuredBaseURL?: string) {
  const url = new URL(configuredBaseURL?.trim() || localFixtureBaseURL);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("选择器夹具服务地址必须使用 HTTP 或 HTTPS。");
  }
  if (url.username || url.password) {
    throw new Error("选择器夹具服务地址不得包含凭据。");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (productionHosts.has(hostname)) {
    throw new Error(
      "选择器夹具不得使用班史生产站点；请提供本地或预览测试服务。",
    );
  }
  return url.origin;
}

// 默认 Playwright 配置会启动 4174 开发服务供夹具使用。设置
// REACT_TEST_BASE_URL 后 webServer 被关闭；此时外部测试服务必须提供
// /tests/fixtures/select-interactions.html，且不得使用班史生产域名。
const fixtureBaseURL = resolveFixtureBaseURL(process.env.REACT_TEST_BASE_URL);

test("选择器夹具地址遵循 Playwright 默认服务及外部测试服务约定", () => {
  expect(resolveFixtureBaseURL()).toBe("http://127.0.0.1:4174");
  expect(resolveFixtureBaseURL("http://127.0.0.1:4175")).toBe(
    "http://127.0.0.1:4175",
  );
  for (const productionHost of productionHosts) {
    expect(() => resolveFixtureBaseURL(`https://${productionHost}`)).toThrow(
      "不得使用班史生产站点",
    );
  }
  expect(() => resolveFixtureBaseURL("https://history.qingran.vip.")).toThrow(
    "不得使用班史生产站点",
  );
});

test("共享选择器在触屏、受控与非受控状态及弹窗 Portal 中保持一致", async ({
  browser,
  browserName,
}) => {
  test.skip(browserName === "firefox", "本回归验证 Chromium/WebKit 的移动触屏输入");
  const context = await browser.newContext({
    baseURL: fixtureBaseURL,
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
