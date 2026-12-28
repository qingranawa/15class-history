import { expect, test } from "@playwright/test";

const pages = [
  { path: "/guide", heading: "📘 新手指南", title: "使用指南" },
  { path: "/contribute", heading: "如何投稿", title: "投稿说明" },
  { path: "/joinus", heading: /执笔当下，\s*留史未来。/, title: "加入我们" },
] as const;

for (const { path, heading, title } of pages) {
  test(`${path} opens directly, survives reload and replaces old links`, async ({
    page,
  }) => {
    const queryAndHash = "?source=history&tag=%E6%8C%87%E5%8D%97#section";
    for (const entry of [path, `${path}.html`, `/history${path}.html`]) {
      await page.goto(entry + queryAndHash);
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      await expect(page).toHaveTitle(`${title} · 15班史记`);
      await expect(page).toHaveURL((url) => {
        return url.pathname + url.search + url.hash === path + queryAndHash;
      });
    }

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
  });
}

test("contribute explains and links the current submission and account routes", async ({
  page,
}) => {
  await page.goto("/contribute");
  await expect(
    page.getByRole("link", { name: "我要投稿", exact: true }).first(),
  ).toHaveAttribute("href", "/submit");
  await expect(
    page.getByRole("link", { name: "账户页", exact: true }),
  ).toHaveAttribute("href", "/account");
  await expect(
    page.getByText(
      "文字可直接在线投稿；图片、截图等素材可通过邮件或联系编委会提交。",
    ),
  ).toBeVisible();
});

test("join recruitment provides real role inquiries without sending a fake application", async ({
  page,
  baseURL,
}) => {
  let writes = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname.startsWith("/api/")) {
      if (route.request().method() !== "GET") writes++;
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/joinus");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(
    main.getByRole("link", { name: "探索招募岗位" }),
  ).toHaveAttribute("href", "#positions");
  await expect(
    main.getByRole("link", { name: "提交加入申请" }),
  ).toHaveAttribute("href", "#join-application");
  const role = main.getByRole("button", { name: "咨询岗位 执书委员" });
  await role.focus();
  await role.press("Enter");
  await expect(
    main.getByRole("heading", { name: "提交加入申请", level: 2 }),
  ).toBeFocused();
  await expect(main.getByRole("status")).toHaveText("已选择咨询意向：执书委员");
  await main.getByRole("button", { name: "咨询岗位 宣传委员" }).click();
  await expect(main.getByRole("status")).toHaveText("已选择咨询意向：宣传委员");
  await expect(main.getByText(/暂未开放在线招募申请表/)).toBeVisible();
  await expect(
    main.getByRole("link", { name: /阅读《15班史记》编纂宪章/ }),
  ).toHaveAttribute("href", "/principle");
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  expect(writes).toBe(0);
});

test("contribution uses responsive semantic sections and connected routes", async ({
  page,
  baseURL,
}) => {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) await route.abort();
    else if (url.pathname.startsWith("/api/")) {
      await route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    } else await route.continue();
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/contribute");
  await expect(
    page.getByRole("heading", { level: 1, name: "如何投稿", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "投稿方式" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "投稿要求" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "我要投稿" })).toHaveAttribute(
    "href",
    "/submit",
  );
  await expect(page.getByRole("link", { name: "账户页" })).toHaveAttribute(
    "href",
    "/account",
  );
  const joinLink = page
    .getByRole("main")
    .getByRole("link", { name: "加入我们", exact: true });
  await page.keyboard.press("Tab");
  await joinLink.focus();
  expect(
    await joinLink.evaluate(
      (element) =>
        element.matches(":focus-visible") &&
        getComputedStyle(element).outlineStyle !== "none",
    ),
  ).toBe(true);
  await expect(page.getByRole("main")).toHaveCount(1);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await joinLink.press("Enter");
  await expect(page).toHaveURL(/\/joinus$/);
  await expect(page.getByRole("main")).toHaveCount(1);
});

for (const width of [390, 1440]) {
  for (const theme of ["light", "dark"] as const) {
    test(`information surfaces and recruitment actions share the radius token at ${width}px ${theme}`, async ({
      page,
      baseURL,
    }) => {
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) return route.abort();
        if (url.pathname.startsWith("/api/")) {
          return route.fulfill({
            status: 401,
            json: { error: "合成匿名会话" },
          });
        }
        return route.continue();
      });
      await page.setViewportSize({ width, height: 900 });
      for (const [route, surfaceCount] of [
        ["/guide", 1],
        ["/contribute", 2],
        ["/joinus", 3],
      ] as const) {
        await page.goto(route);
        await page.locator("main h1").waitFor();
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        const layout = page.locator("main .archive-information-layout");
        await expect(layout).toHaveCount(1);
        const surfaces = layout.locator(".information-surface");
        await expect(surfaces).toHaveCount(surfaceCount);
        const sharedRadius = await page.evaluate(() => {
          const token = document.createElement("div");
          token.style.borderRadius = "var(--radius)";
          document.body.append(token);
          const value = getComputedStyle(token).borderRadius;
          token.remove();
          return value;
        });
        for (const surface of await surfaces.all()) {
          await expect(surface).toHaveCSS("border-radius", sharedRadius);
        }
        if (route === "/joinus") {
          const actions = layout.locator(".join-button");
          await expect(actions).toHaveCount(3);
          for (const action of await actions.all()) {
            await expect(action).toHaveAttribute("data-slot", "button");
            await expect(action).toHaveCSS("border-radius", sharedRadius);
          }
          await layout.getByRole("link", { name: "探索招募岗位" }).click();
          await expect(page).toHaveURL(/#positions$/);
          await layout.getByRole("link", { name: "加入编纂委员会" }).click();
          await expect(page).toHaveURL(/#join-application$/);
        }
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);
      }
    });
  }
}
