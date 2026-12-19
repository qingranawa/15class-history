import { expect, test, type Page } from "@playwright/test";

const baseURL = process.env.REACT_TEST_DEV_SERVER === "1" ? "http://127.0.0.1:4175" : "http://127.0.0.1:4173";
const record = {
  id: 1, type: "zhengshi", title: "合成正史甲", grade: "八上", date: "2026-11-20",
  content: "合成公开正文", honorific: "合成史评", status: "approved", access_level: 0,
  related_character_ids: null,
};
const biography = {
  id: 11, title: "合成人物列传", person_name: "合成人物", body: "合成列传正文",
  status: "published", access_level: 0, related_record_ids: [1],
};

async function attachPublicRoutes(page: Page) {
  await page.route((url) => url.origin !== baseURL, (route) => route.abort());
  await page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), (route) => {
    const url = new URL(route.request().url());
    const respond = (json: unknown, status = 200) => route.fulfill({ status, json });
    switch (url.pathname) {
      case "/api/config/public": return respond({ defaultGrade: "八上" });
      case "/api/commemorations/today": return respond([]);
      case "/api/characters": return respond([{ id: 72, name: "松鼠", nicknames: [] }]);
      case "/api/records": return respond(url.searchParams.get("type") === "zhengshi" ? [record] : []);
      case "/api/biographies": return respond([biography]);
      case "/api/committee-history":
      case "/api/topics":
      case "/api/timeline": return respond([]);
      default: return respond({ error: "unexpected synthetic request" }, 500);
    }
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.innerWidth);
}

for (const width of [320, 390, 640, 768, 1024, 1280, 1440]) {
  test(`public archive home has no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await attachPublicRoutes(page);
    await page.goto(baseURL + "/?view=zhengshi&source=matrix");
    await expect(page.getByRole("heading", { name: "15班史记", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "合成正史甲：阅读全文", exact: true })).toBeVisible();
    await expect(
      page.locator(
        ".archive-desktop-navigation:visible, .archive-mobile-trigger:visible",
      ),
    ).toHaveCount(1);
    const filters = page.getByRole("navigation", { name: "史事与栏目" });
    if (await filters.isVisible()) {
      await expect(
        filters.getByRole("link", { name: "正史", exact: true }),
      ).toBeInViewport();
      const box = await filters.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
    } else {
      const trigger = page.getByRole("button", { name: /打开浏览档案/ });
      const box = await trigger.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
      await trigger.click();
      const browser = page.getByRole("dialog", { name: "浏览档案" });
      await expect(
        browser.getByRole("button", { name: "正史", exact: true }),
      ).toBeVisible();
      const dialogBox = await browser.boundingBox();
      expect(dialogBox).not.toBeNull();
      expect(dialogBox!.x).toBeGreaterThanOrEqual(0);
      expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(width + 0.5);
      await browser.getByRole("button", { name: "关闭对话框" }).click();
    }
    await expectNoHorizontalOverflow(page);
  });

  test(`public biography chapter has no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await attachPublicRoutes(page);
    await page.goto(baseURL + "/?view=biographies&source=matrix");
    await expect(page.getByRole("heading", { name: "列传", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /合成人物列传/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}
