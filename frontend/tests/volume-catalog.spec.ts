import { expect, test, type Page } from "@playwright/test";
async function attachPublicFixtures(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({
        status: path === "/api/auth/me" ? 401 : 200,
        json: path === "/api/config/public" ? { defaultGrade: "八上" } : [],
      });
    },
  );
}
test("卷目按真实阅读顺序分组、检索及学期与排序同一行", async ({ page }) => {
  await attachPublicFixtures(page);
  for (const width of [888, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/?view=zhengshi&source=catalog-fixture");
      await page.evaluate(
        (value) => document.documentElement.setAttribute("data-theme", value),
        theme,
      );
      const cover = page.getByRole("region", { name: "卷首" });
      const heading = page.getByRole("heading", { name: "卷目", exact: true });
      const navigation = page.getByRole("navigation", { name: "史事与栏目" });
      await expect(heading).toBeVisible();
      await expect(
        cover.getByRole("heading", { name: "15班史记" }),
      ).toBeVisible();
      const groups = await Promise.all(
        ["史事", "史书栏目", "资料与统计"].map(async (name) => {
          const group = navigation.getByRole("group", { name });
          await expect(group).toBeVisible();
          return (await group.boundingBox())!;
        }),
      );
      expect(
        Math.max(...groups.map((g) => g.y)) -
          Math.min(...groups.map((g) => g.y)),
      ).toBeLessThanOrEqual(1);
      expect(groups[0].x + groups[0].width).toBeLessThanOrEqual(
        groups[1].x + 1,
      );
      expect(groups[1].x + groups[1].width).toBeLessThanOrEqual(
        groups[2].x + 1,
      );
      const search = page.getByRole("button", { name: "检索全部史事" });
      const random = page.getByRole("button", { name: "随机品读" });
      const term = page.getByRole("group", { name: "选择学期" });
      const sort = page.getByRole("combobox", { name: "排序方式" });
      await expect(
        navigation.getByRole("link", { name: "正史", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        term.getByRole("link", { name: "全部", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(sort).toBeVisible();
      const [head, searchBox, randomBox, termBox, sortBox] = await Promise.all(
        [heading, search, random, term, sort].map((element) =>
          element.boundingBox(),
        ),
      );
      expect(head!.y + head!.height).toBeLessThan(groups[0].y);
      expect(Math.max(...groups.map((g) => g.y + g.height))).toBeLessThan(
        searchBox!.y,
      );
      expect(Math.abs(searchBox!.y - randomBox!.y)).toBeLessThanOrEqual(1);
      expect(searchBox!.width).toBeGreaterThan(randomBox!.width);
      expect(searchBox!.y + searchBox!.height).toBeLessThan(termBox!.y);
      if (width >= 1200) {
        expect(
          Math.abs(
            termBox!.y +
              termBox!.height / 2 -
              (sortBox!.y + sortBox!.height / 2),
          ),
        ).toBeLessThanOrEqual(3);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expect(
        page.getByRole("button", { name: "当前升序，切换为降序" }),
      ).toHaveAttribute("title", "当前升序，切换为降序");
      await expect(
        page.getByRole("button", { name: "单列布局" }),
      ).toHaveAttribute("aria-pressed", "true");
      if (process.env.CATALOG_QA_DIR) {
        await page.getByRole("region", { name: "卷目" }).screenshot({
          path:
            process.env.CATALOG_QA_DIR +
            "/catalog-" +
            width +
            "-" +
            theme +
            ".png",
        });
      }
    }
  }
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "史海钩沉" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "随机品读" }).click();
  await expect(page.getByRole("dialog", { name: "随机品读" })).toBeVisible();
});

test("移动端卷目保留共享浏览选择器及原学期状态", async ({ page }) => {
  await attachPublicFixtures(page);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/?view=grade&grade=八上&source=catalog-fixture");
      await page.evaluate(
        (value) => document.documentElement.setAttribute("data-theme", value),
        theme,
      );
      const catalog = page.getByRole("region", { name: "卷目" });
      await expect(
        catalog.getByRole("heading", { name: "卷目" }),
      ).toBeVisible();
      await expect(
        catalog.getByRole("button", { name: /打开浏览档案/ }),
      ).toBeVisible();
      await expect(
        catalog.getByRole("navigation", { name: "史事与栏目" }),
      ).toBeHidden();
      await expect(
        catalog.getByRole("button", { name: "检索全部史事" }),
      ).toBeVisible();
      await expect(
        catalog.getByRole("combobox", { name: "排序方式" }),
      ).toBeVisible();
      await expect(
        catalog.getByRole("button", { name: "当前升序，切换为降序" }),
      ).toBeVisible();
      const switcher = catalog.getByRole("button", { name: /切换卷目/ });
      // Rotated controls must fit their own container, not only the viewport.
      const filterOverflow = await catalog
        .locator(".archive-filter-bar")
        .evaluate((bar) => bar.scrollWidth - bar.clientWidth);
      expect(filterOverflow).toBeLessThanOrEqual(1);
      await expect(switcher).toContainText("正史");
      await expect(switcher).toContainText("八上");
      await expect(catalog.locator(".archive-catalog-context")).toHaveText(
        "正史",
      );
      const search = catalog.getByRole("button", { name: "检索全部史事" });
      const random = catalog.getByRole("button", { name: "随机品读" });
      const sort = catalog.getByRole("combobox", { name: "排序方式" });
      const direction = catalog.getByRole("button", {
        name: "当前升序，切换为降序",
      });
      for (const control of [switcher, search, random, sort, direction]) {
        await expect(control).toHaveCSS("border-radius", "0px");
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(
          44,
        );
      }
      const [selectionBox, searchBox, randomBox, sortBox] = await Promise.all(
        [switcher, search, random, sort].map((control) =>
          control.boundingBox(),
        ),
      );
      expect(selectionBox!.y + selectionBox!.height).toBeLessThan(searchBox!.y);
      expect(Math.abs(searchBox!.y - randomBox!.y)).toBeLessThanOrEqual(1);
      expect(searchBox!.y + searchBox!.height).toBeLessThan(sortBox!.y);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (process.env.CATALOG_QA_DIR) {
        await catalog.screenshot({
          path:
            process.env.CATALOG_QA_DIR +
            "/catalog-" +
            width +
            "-" +
            theme +
            ".png",
        });
      }
    }
  }
  const trigger = page.getByRole("button", { name: /打开浏览档案/ });
  await trigger.click();
  const sheet = page.getByRole("dialog", { name: "浏览档案" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "七下", exact: true }).click();
  await sheet.getByRole("button", { name: "查看七下正史" }).click();
  await expect(page).toHaveURL(/grade=%E4%B8%83%E4%B8%8B/);
  await expect(page).toHaveURL(/source=catalog-fixture/);
  await expect(trigger).toBeFocused();
});
