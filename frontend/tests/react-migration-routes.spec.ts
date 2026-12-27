import { expect, test } from "@playwright/test";

const pages = [
  { route: "guide", title: /新手指南/, body: /随机品读/ },
  { route: "contribute", title: /如何投稿/, body: /投稿要求/ },
  { route: "joinus", title: /执笔当下，\s*留史未来。/, body: /班史编纂委员会/ },
] as const;

test.beforeEach(async ({ page, baseURL }) => {
  // Tests are hermetic: no production API, remote fonts, or external resources.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) {
      await route.abort();
    } else if (url.pathname.startsWith("/api/")) {
      await route.fulfill({
        status: 401,
        json: { error: "合成匿名会话" },
      });
    } else {
      await route.continue();
    }
  });
});

for (const { route, title, body } of pages) {
  for (const width of [390, 1440]) {
    test(`${route} supports both old URL families and refresh at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const obsoleteAssets = new Set<string>();
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (/^\/(?:history\/)?(?:data\.js|(?:js|css)\/)/i.test(pathname)) {
          obsoleteAssets.add(pathname);
        }
      });
      for (const prefix of ["/", "/history/"]) {
        await page.goto(
          `${prefix}${route}.html?source=fixture%2Broute#context`,
        );
        await expect.poll(() => new URL(page.url()).pathname).toBe(`/${route}`);
        expect(new URL(page.url()).searchParams.get("source")).toBe(
          "fixture+route",
        );
        expect(new URL(page.url()).hash).toBe("#context");
        await expect(page.getByRole("heading", { name: title })).toBeVisible();
        await expect(page.getByText(body).first()).toBeVisible();
        await expect(page.locator("iframe")).toHaveCount(0);
      }
      expect((await page.reload())?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      expect([...obsoleteAssets]).toEqual([]);
    });
  }
}

test("unknown business paths render the React not found page", async ({
  page,
}) => {
  await page.goto("/history/not-a-fixture-page.html");
  await expect(page.getByRole("heading", { name: "未找到页面" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "返回班史首页" }),
  ).toHaveAttribute("href", /^\/(?:\?|$)/);
});

test("the old directory entry preserves deep-link state", async ({ page }) => {
  for (const url of ["/history", "/history/"]) {
    await page.goto(`${url}?view=timeline&source=fixture%2Broute#context`);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/");
    const address = new URL(page.url());
    expect(address.searchParams.get("view")).toBe("timeline");
    expect(address.searchParams.get("source")).toBe("fixture+route");
    expect(address.hash).toBe("#context");
  }
});
