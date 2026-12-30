import { expect, test } from "@playwright/test";

test("volume binding follows the current grade and leaves the catalog interactive", async ({
  page,
}) => {
  let gradeRequests = 0;
  const coverRequests: string[] = [];
  const catalogRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/DeferredVolumeFooter|VolumeFooter|VolumeHeader/.test(path))
      coverRequests.push(path);
    if (
      /ArchiveCatalog|ArchiveFilters|ArchiveSearchEntry|RecordOrdering|RandomReading/.test(
        path,
      )
    )
      catalogRequests.push(path);
  });
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/config/public") gradeRequests += 1;
      await route.fulfill({
        status: path === "/api/auth/me" ? 401 : 200,
        json: path === "/api/config/public" ? { defaultGrade: "九上" } : [],
      });
    },
  );
  const header = page.getByRole("region", { name: "卷首" });
  const end = page.getByRole("region", { name: "卷末" });
  const catalog = page.getByRole("region", { name: "卷目" });
  // Begin with a cold direct reader: none of the book-cover modules belong
  // to its initial resource graph, including the footer scheduler itself.
  await page.goto("/?view=zhengshi&readingRecord=1");
  await expect(page.getByRole("dialog", { name: "史事详情" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(header).toHaveCount(0);
  await expect(end).toHaveCount(0);
  expect(gradeRequests).toBe(0);
  expect(coverRequests).toEqual([]);
  await expect(catalog).toHaveCount(0);
  expect(catalogRequests).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(header.getByText("九上卷", { exact: true })).toBeVisible();
  await expect(
    catalog.getByRole("button", { name: "检索全部史事" }),
  ).toBeVisible();
  expect(catalogRequests.some((path) => /ArchiveCatalog/.test(path))).toBe(
    true,
  );
  gradeRequests = 0;
  await page.goto("/?view=grade&grade=七下");
  await expect(header.getByRole("heading", { name: "15班史记" })).toBeVisible();
  await expect(header.getByText("七下卷", { exact: true })).toBeVisible();
  await end.scrollIntoViewIfNeeded();
  await expect(end.getByText("七下卷", { exact: true })).toBeVisible();
  await expect(header.getByText("岁在丙午", { exact: true })).toBeVisible();
  await expect(end.getByText("岁在丙午", { exact: true })).toBeVisible();
  await expect(
    catalog.getByRole("button", { name: /检索全部史事/ }),
  ).toBeVisible();
  await expect(catalog.getByRole("button", { name: "随机品读" })).toBeVisible();
  await expect(header.getByRole("button")).toHaveCount(0);
  expect(gradeRequests).toBe(0);
  await page.goto("/?view=zhengshi");
  await expect(header.getByText("九上卷", { exact: true })).toBeVisible();
  await end.scrollIntoViewIfNeeded();
  await expect(end.getByText("九上卷", { exact: true })).toBeVisible();
  expect(gradeRequests).toBeGreaterThan(0);
  await catalog.getByRole("button", { name: /检索全部史事/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("book cover and actual footer links remain accessible in mobile and desktop themes", async ({
  page,
}) => {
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
  for (const width of [320, 390, 866, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/");
      const header = page.getByRole("region", { name: "卷首" });
      const end = page.getByRole("region", { name: "卷末" });
      await expect(header).toBeVisible();
      await expect(
        header.getByRole("heading", { name: "15班史记", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "15班史记", exact: true }),
      ).toBeVisible();
      for (const numeral of [
        page.locator(".site-brand__mark"),
        page.locator(".site-brand__number"),
        header.locator(".volume-header__number"),
      ]) {
        await expect(numeral).toHaveCSS("font-family", /Brand Numerals/);
        await expect(numeral).toHaveCSS("font-weight", "600");
        const bounds = await numeral.evaluate((element) => ({
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        }));
        expect(bounds.clientWidth).toBeGreaterThan(0);
        expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth + 1);
      }
      const loadedNumerals = await page.evaluate(async () => {
        const faces = await document.fonts.load(
          '600 16px "Brand Numerals"',
          "0123456789",
        );
        return faces.some((face) => face.status === "loaded");
      });
      expect(loadedNumerals).toBe(true);
      await expect(
        header.locator(".volume-header__number-strut"),
      ).toHaveAttribute("aria-hidden", "true");
      const selectableTitle = await header
        .getByRole("heading")
        .evaluate((h1) => {
          const range = document.createRange();
          range.selectNodeContents(h1);
          const selection = getSelection()!;
          selection.removeAllRanges();
          selection.addRange(range);
          const text = selection.toString();
          selection.removeAllRanges();
          return text;
        });
      expect(selectableTitle).toBe("15班史记");
      const inkRatio = await header
        .getByRole("heading")
        .evaluate(async (h1) => {
          await document.fonts.ready;
          const context = document.createElement("canvas").getContext("2d")!;
          const inkHeight = (element: Element, text: string) => {
            const style = getComputedStyle(element);
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const metrics = context.measureText(text);
            return (
              metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent
            );
          };
          return (
            inkHeight(h1.querySelector(".volume-header__number")!, "15") /
            inkHeight(h1, "班史记")
          );
        });
      expect(inkRatio).toBeGreaterThan(0.8);
      expect(inkRatio).toBeLessThan(1.1);
      const seal = await header
        .getByText("班史编纂", { exact: true })
        .boundingBox();
      expect(seal).not.toBeNull();
      expect(Math.abs(seal!.width - seal!.height)).toBeLessThan(1);
      await end.scrollIntoViewIfNeeded();
      await expect(end.getByText("十五班史记", { exact: true })).toHaveCSS(
        "writing-mode",
        "vertical-rl",
      );
      const geometry = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
      }));
      expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
      await expect(header).not.toHaveCSS("background-image", /url\(/);
      await expect(end).not.toHaveCSS("background-image", /url\(/);
      const footer = page.getByRole("navigation", { name: "其他信息" });
      for (const [label, href] of [
        ["编纂宪章", "/principle"],
        ["投稿指南", "/contribute"],
        ["加入我们", "/joinus"],
        ["使用指南", "/guide"],
        ["MCP 接入", "/mcp-connect"],
        ["权利保障", "/rights"],
      ]) {
        await expect(
          footer.getByRole("link", { name: label, exact: true }),
        ).toHaveAttribute("href", href);
      }
      await expect(
        page.getByRole("contentinfo").getByRole("link", { name: "GitHub" }),
      ).toHaveAttribute(
        "href",
        "https://github.com/qingranawa/15class-history",
      );
      await footer.getByRole("link", { name: "使用指南" }).click();
      await expect(page).toHaveURL(/\/guide$/);
      await expect(page.getByRole("region", { name: "卷末" })).toHaveCount(0);
      await expect(
        page.getByRole("navigation", { name: "其他信息" }),
      ).toBeVisible();
    }
  }
});
