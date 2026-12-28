import { expect, test } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";

const documentPath = "**/documents/principle.pdf";
const samplePath = process.env.PRINCIPLE_TEST_PDF;
const captureDirectory = process.env.PRINCIPLE_CAPTURE_DIR;

test("正式宪章 PDF 可从站内加载并翻页检索", async ({ page, request }) => {
  test.setTimeout(90_000);
  const document = await request.get("/documents/principle.pdf");
  expect(document.ok()).toBe(true);
  expect(document.headers()["content-type"]).toContain("application/pdf");
  expect((await document.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/principle");
  await expect(page.locator('[data-document-state="ready"]')).toBeVisible({
    timeout: 60_000,
  });
  const pageNumber = page.getByRole("button", { name: /\d+ \/ \d+/ }).first();
  await expect(pageNumber).toBeVisible();
  await page
    .getByRole("button", { name: "下一页", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "搜索", exact: true }).first().click();
  const search = page.getByRole("textbox", { name: "搜索文档…" });
  await search.fill("编纂");
  await search.press("Enter");
  await expect(page.getByRole("region", { name: "搜索" })).toBeVisible();
});

test("旧入口跳转并更新导航和页面标题", async ({ page }) => {
  await page.route(documentPath, (route) => route.fulfill({ status: 404 }));
  await page.goto("/disclaimer.html");
  await expect(page).toHaveURL(/\/principle$/);
  await expect(page).toHaveTitle("编纂宪章 · 15班史记");
  await expect(
    page.getByRole("heading", { name: "编纂宪章", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "班史辅助导航" })
      .getByRole("link", { name: "编纂宪章", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const source = page.getByRole("link", { name: "在腾讯文档中打开" });
  await expect(source).toHaveAttribute(
    "href",
    "https://docs.qq.com/pdf/DR01pR3Zac1Z6SVhr",
  );
  await expect(source).toHaveAttribute("target", "_blank");
  await expect(page.getByText("站内宪章文件尚未提供")).toBeVisible();
  if (captureDirectory) {
    await mkdir(captureDirectory, { recursive: true });
    await page.screenshot({
      path: path.join(captureDirectory, "正式文件缺失状态.png"),
    });
  }
  await page.goto("/history/disclaimer.html");
  await expect(page).toHaveURL(/\/principle$/);
});

test("首页不加载 PDF 引擎和文档", async ({ page }) => {
  const readerRequests: string[] = [];
  page.on("request", (request) => {
    if (
      /embedpdf|PrincipleViewer|\/documents\/principle\.pdf/i.test(
        request.url(),
      )
    ) {
      readerRequests.push(request.url());
    }
  });
  await page.goto("/");
  await expect(
    page
      .getByRole("navigation", { name: "班史辅助导航" })
      .getByRole("link", { name: "编纂宪章", exact: true }),
  ).toBeVisible();
  expect(readerRequests).toEqual([]);
});

test("区分缺失、无效文件和请求失败，支持重试", async ({ page }) => {
  let requests = 0;
  await page.route(documentPath, (route) => {
    requests += 1;
    if (requests === 1)
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html></html>",
      });
    if (requests === 2)
      return route.fulfill({
        status: 200,
        contentType: "application/pdf",
        body: "invalid",
      });
    return route.abort("failed");
  });
  await page.goto("/principle");
  await expect(page.getByText("站内宪章文件尚未提供")).toBeVisible();
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText("宪章阅读器加载失败")).toBeVisible();
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText("宪章阅读器加载失败")).toBeVisible();
});

test("正式路径的 HTTP 永久重定向规则", async () => {
  const rules = await readFile(
    new URL("../public/_redirects", import.meta.url),
    "utf8",
  );
  expect(rules).toContain("/disclaimer.html /principle 301");
  expect(rules).toContain("/history/disclaimer.html /principle 301");
});

test("只读阅读器提供翻页、缩放和搜索", async ({ page }) => {
  test.skip(!samplePath, "需提供独立的 EmbedPDF 官方测试样本");
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(documentPath, async (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      body: await readFile(samplePath!),
    }),
  );
  await page.goto("/principle");
  await expect(page.locator('[data-document-state="ready"]')).toBeVisible({
    timeout: 60_000,
  });
  await page
    .getByRole("button", { name: "下一页", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: /\d+ \/ \d+/ })
    .first()
    .click();
  const pageNumber = page.getByRole("textbox", { name: "转到页面" });
  await pageNumber.fill("2");
  await pageNumber.press("Enter");
  await expect(
    page.getByRole("button", { name: "2 / 4", exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "放大", exact: true }).first().click();
  await page.getByRole("button", { name: "搜索", exact: true }).first().click();
  const search = page.getByRole("textbox", { name: "搜索文档…" });
  await expect(search).toBeVisible();
  await search.fill("Documents");
  await search.press("Enter");
  await expect(page.getByRole("region", { name: "搜索" })).toBeVisible();
});

test("阅读器菜单提供下载、打印和全屏，主题随系统切换", async ({ page }) => {
  test.skip(!samplePath, "需提供独立的 EmbedPDF 官方测试样本");
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(documentPath, async (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      body: await readFile(samplePath!),
    }),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/principle");
  await expect(page.locator('[data-document-state="ready"]')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "菜单", exact: true }).first().click();
  await expect(page.getByText(/^下载/).first()).toBeVisible();
  await expect(page.getByText(/^打印/).first()).toBeVisible();
  await expect(page.getByText(/^全屏/).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByText(/^下载/).first().click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/i);
});

test("自托管阅读器可在限制性 CSP 下初始化", async ({ page }) => {
  test.skip(!samplePath, "需提供独立的 EmbedPDF 官方测试样本");
  test.setTimeout(90_000);
  await page.route("**/principle", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob:",
      },
    });
  });
  await page.route(documentPath, async (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      body: await readFile(samplePath!),
    }),
  );
  await page.goto("/principle");
  await expect(page.locator('[data-document-state="ready"]')).toBeVisible({
    timeout: 60_000,
  });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`本地 PDF 阅读器 ${viewport.width} ${colorScheme}`, async ({
      page,
      baseURL,
    }) => {
      test.skip(
        !samplePath,
        "需提供独立的 EmbedPDF 官方测试样本，正式宪章未提供",
      );
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      const bytes = await readFile(samplePath!);
      await page.route(documentPath, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/pdf",
          body: bytes,
        }),
      );
      const external: string[] = [];
      page.on("request", (request) => {
        if (
          /^https?:/.test(request.url()) &&
          new URL(request.url()).origin !== new URL(baseURL!).origin
        ) {
          external.push(request.url());
        }
      });
      await page.goto("/principle");
      await expect(page.locator('[data-document-state="ready"]')).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.locator("embedpdf-viewer")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      expect(external).toEqual([]);
      if (captureDirectory) {
        await mkdir(captureDirectory, { recursive: true });
        await page.screenshot({
          path: path.join(
            captureDirectory,
            `测试样本-${viewport.width}-${colorScheme}.png`,
          ),
        });
      }
    });
  }
}
