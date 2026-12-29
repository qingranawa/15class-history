import { expect, test } from "@playwright/test";

const pages = [
  { path: "/guide", heading: "新手指南", title: "使用指南" },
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

test("standalone new reader guide deep links, keyboard navigation, and truthful MCP instructions", async ({
  page,
  baseURL,
}) => {
  let apiCalls = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) {
      apiCalls++;
      return route.abort();
    }
    if (url.pathname.startsWith("/api/")) {
      if (
        url.pathname.startsWith("/api/mcp/") ||
        route.request().method() !== "GET"
      )
        apiCalls++;
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    }
    return route.continue();
  });
  await page.goto("/mcp-connect");
  const detail = page.getByRole("link", { name: "阅读详细接入指南" });
  await expect(detail).toHaveAttribute("href", "/guide#agent-mcp");
  await detail.focus();
  await detail.press("Enter");
  const guide = page.getByRole("main");
  const mcp = guide.getByRole("heading", { name: "Agent MCP 接入", level: 2 });
  await expect(page).toHaveURL(/\/guide#agent-mcp$/);
  await expect(mcp).toBeFocused();
  await expect(mcp).toBeInViewport();
  const chapterTop = await mcp.evaluate(
    (heading) => heading.parentElement!.getBoundingClientRect().top,
  );
  const navBottom = await page
    .locator(".site-header")
    .evaluate((header) => header.getBoundingClientRect().bottom);
  expect(chapterTop).toBeGreaterThanOrEqual(navBottom);
  await expect(
    guide.getByRole("heading", { name: "新手指南", level: 1 }),
  ).toHaveCount(1);
  await expect(guide.getByText("history:guide", { exact: true })).toBeVisible();
  await expect(guide.getByText("none", { exact: true })).toBeVisible();
  const tools = guide
    .locator("details")
    .filter({ hasText: "查看八项公开工具" });
  await expect(tools.locator("dt")).toHaveCount(8);
  await tools.locator("summary").focus();
  await tools.locator("summary").press("Enter");
  await expect(
    tools.getByText("get_connection_status", { exact: true }),
  ).toBeVisible();
  await expect(
    guide.getByText(/不会开放原有 75 项独立私有 MCP 工具/),
  ).toBeVisible();
  const index = guide.getByRole("navigation", { name: "指南目录" });
  await index.getByRole("link", { name: "常见问题" }).click();
  await expect(page).toHaveURL(/#troubleshooting$/);
  const questions = guide.getByRole("heading", { name: "常见问题", level: 2 });
  await expect(questions).toBeFocused();
  const faq = guide.locator("details").filter({ hasText: "提示回调无效" });
  await faq.locator("summary").press("Enter");
  await expect(faq.getByText(/路径也必须完全一致/)).toBeVisible();
  await page.reload();
  await expect(questions).toBeFocused();
  await expect(questions).toBeInViewport();
  expect(apiCalls).toBe(0);
});

test("reader guide has a responsive publication layout with usable controls in both themes", async ({
  page,
  baseURL,
}, testInfo) => {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    return route.continue();
  });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto("/guide");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(".guide-page__chapter")).toHaveCount(4);
      await expect(
        page.getByRole("navigation", { name: "指南目录" }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      for (const control of await page
        .locator(".guide-page__contents a, .guide-page__details summary")
        .all()) {
        expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(
          44,
        );
      }
      for (const numeral of await page
        .locator(".guide-page__contents a span")
        .all()) {
        await expect(numeral).toHaveCSS("white-space", "nowrap");
        await expect(numeral).toHaveCSS("flex-shrink", "0");
      }
      const mcpIndex = page
        .getByRole("navigation", { name: "指南目录" })
        .getByRole("link", { name: "MCP 接入", exact: true });
      expect((await mcpIndex.boundingBox())?.height).toBeLessThanOrEqual(44.5);
      if (width !== 320) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: testInfo.outputPath(`guide-${width}-${theme}.png`),
          animations: "disabled",
        });
        await page
          .getByRole("navigation", { name: "指南目录" })
          .getByRole("link", { name: "MCP 接入", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Agent MCP 接入", level: 2 }),
        ).toBeInViewport();
        await page.screenshot({
          path: testInfo.outputPath(`guide-mcp-${width}-${theme}.png`),
          animations: "disabled",
        });
      }
    }
  }
});

test("standalone information pages offer one keyboard-accessible home entry", async ({
  page,
  baseURL,
}) => {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (
      url.pathname.startsWith("/api/") ||
      url.pathname === "/documents/principle.pdf"
    ) {
      return route.fulfill({ status: 401, json: { error: "合成隔离" } });
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    "/guide",
    "/contribute",
    "/joinus",
    "/mcp-connect",
    "/principle",
  ]) {
    await page.goto(path);
    const link = page
      .getByRole("main")
      .getByRole("link", { name: "返回首页", exact: true });
    await expect(link).toHaveCount(1);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/");
    await expect(link).toHaveAttribute("data-slot", "button");
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Tab");
    await link.focus();
    expect(
      await link.evaluate(
        (element) =>
          element.matches(":focus-visible") &&
          getComputedStyle(element).outlineStyle !== "none",
      ),
    ).toBe(true);
    await link.press("Enter");
    await expect(page).toHaveURL((url) => url.pathname === "/");
  }
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 600 },
]) {
  test(`join recruitment keeps the compact original left-aligned hero at ${viewport.width}px`, async ({
    page,
    baseURL,
  }, testInfo) => {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(baseURL!).origin) return route.abort();
      if (url.pathname.startsWith("/api/"))
        return route.fulfill({ status: 401, json: { error: "合成隔离" } });
      return route.continue();
    });
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto("/joinus");
      const hero = page.locator(".join-hero");
      await expect(hero).toBeVisible();
      await expect(page.locator(".join-hero__mark")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      await page.evaluate(() => document.fonts.ready);
      const geometry = await hero.evaluate((element) => {
        const box = (selector: string) => {
          const r = document.querySelector(selector)!.getBoundingClientRect();
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            bottom: r.bottom,
          };
        };
        return {
          hero: box(".join-hero"),
          content: box(".join-hero__content"),
          mark: box(".join-hero__mark"),
          home: box(".join-hero__back"),
          actions: box(".join-actions"),
          mission: box(".join-mission"),
          header: box(".site-header"),
          textAlign: getComputedStyle(element).textAlign,
          minHeight: getComputedStyle(element).minHeight,
          paddingInlineStart: parseFloat(
            getComputedStyle(element).paddingInlineStart,
          ),
          paddingInlineEnd: parseFloat(
            getComputedStyle(element).paddingInlineEnd,
          ),
          docWidth: document.documentElement.scrollWidth,
        };
      });
      expect(geometry.hero.y).toBeGreaterThanOrEqual(
        geometry.header.bottom - 1,
      );
      if (viewport.width >= 390) {
        expect(geometry.hero.bottom).toBeLessThan(viewport.height);
        expect(geometry.mission.y).toBeLessThan(viewport.height);
      }
      expect(["start", "left"]).toContain(geometry.textAlign);
      expect(geometry.paddingInlineStart).toBe(0);
      expect(geometry.paddingInlineEnd).toBe(0);
      expect(geometry.content.x).toBeCloseTo(geometry.hero.x, 0);
      expect(geometry.actions.x).toBeCloseTo(geometry.content.x, 0);
      expect(geometry.home.bottom).toBeLessThanOrEqual(geometry.content.y);
      expect(geometry.actions.bottom).toBeLessThanOrEqual(geometry.hero.bottom);
      expect(geometry.mark.x + geometry.mark.width / 2).toBeGreaterThan(
        viewport.width / 2,
      );
      if (viewport.width > 850) {
        expect(geometry.mark.x).toBeGreaterThanOrEqual(
          geometry.content.x + geometry.content.width,
        );
      }
      if (viewport.width === 1440) {
        expect(geometry.minHeight).toBe("496px");
      }
      expect(geometry.docWidth).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({
        path: testInfo.outputPath(
          `joinus-${viewport.width}-${colorScheme}.png`,
        ),
        animations: "disabled",
      });
    }
  });
}

test("desktop recruitment and navigation share the stable public grid with long account names", async ({
  page,
  baseURL,
}) => {
  const username =
    "synthetic-reviewer-with-a-deliberately-long-account-name-".repeat(2);
  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-grid-token");
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/auth/me") {
      return route.fulfill({
        status: 200,
        json: {
          id: 71,
          username,
          role: "Reviewer",
          accessLevel: 3,
          rosterVerified: true,
        },
      });
    }
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 401, json: { error: "合成隔离" } });
    return route.continue();
  });
  await page.goto("/joinus");
  await expect(page.getByLabel(`账户菜单：${username}`)).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1089, 1100, 1280, 1440, 1600, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const link of await navigation.getByRole("link").all()) {
        await expect(link).toBeVisible();
      }
      await expect(navigation.getByRole("link")).toHaveCount(4);
      const grid = await page.evaluate(() => {
        const brand = document
          .querySelector(".site-brand")!
          .getBoundingClientRect();
        const content = document
          .querySelector("main h1")!
          .getBoundingClientRect();
        const layout = document
          .querySelector(".archive-information-layout--recruitment")!
          .getBoundingClientRect();
        const boxes = [
          ...document.querySelectorAll(
            ".site-header .site-brand, .site-header .site-navigation__link, .account-menu > summary",
          ),
        ].map((element) => element.getBoundingClientRect());
        return {
          brandX: brand.left,
          contentX: content.left,
          layoutWidth: layout.width,
          documentWidth: document.documentElement.scrollWidth,
          visibleWidth: document.documentElement.clientWidth,
          overlap: boxes.some((a, index) =>
            boxes
              .slice(index + 1)
              .some(
                (b) =>
                  a.left < b.right &&
                  a.right > b.left &&
                  a.top < b.bottom &&
                  a.bottom > b.top,
              ),
          ),
          outOfBounds: boxes.some(
            (box) =>
              box.left < -0.5 ||
              box.right > document.documentElement.clientWidth + 0.5,
          ),
        };
      });
      expect(Math.abs(grid.brandX - grid.contentX)).toBeLessThanOrEqual(1);
      expect(grid.layoutWidth).toBeGreaterThanOrEqual(1048);
      expect(grid.layoutWidth).toBeLessThanOrEqual(1056.5);
      expect(grid.documentWidth).toBeLessThanOrEqual(grid.visibleWidth);
      expect(grid.overlap).toBe(false);
      expect(grid.outOfBounds).toBe(false);
    }
  }
});
