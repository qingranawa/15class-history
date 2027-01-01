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
  ).toHaveAttribute("href", "/joinus/apply");
  const role = main.getByRole("button", { name: "咨询岗位 执书委员" });
  await role.focus();
  await role.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "执书委员", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "申请岗位" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(role).toBeFocused();
  await main.getByRole("button", { name: "咨询岗位 宣传委员" }).click();
  await expect(
    dialog.getByRole("heading", { name: "宣传委员", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "关闭对话框" }).click();
  await expect(
    main.getByText("当前没有已获准公开的负责人联系方式。"),
  ).toBeVisible();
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
  await main.getByRole("link", { name: "提交加入申请" }).click();
  await expect(page).toHaveURL(/\/joinus\/apply$/);
  await expect(main.getByText("在线招募申请当前未开放")).toBeVisible();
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
          await expect(page).toHaveURL(/\/joinus\/apply$/);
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
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "首页", exact: true });
    await expect(link).toHaveCount(1);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/");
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
      await expect(navigation.getByRole("link")).toHaveCount(5);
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

test("recruitment distinguishes detail, age gate, receipt, retry and withdrawal", async ({
  page,
  baseURL,
}) => {
  const keys: string[] = [];
  const payloads: unknown[] = [];
  let withdrawn = false;
  const token = "a".repeat(64);
  const id = "APP-12345678-1234-4234-8234-123456789012";
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/recruitment")
      return route.fulfill({
        json: {
          open: true,
          workflow_enabled: true,
          notice_version: "test-v1",
          privacy_notice:
            "合成测试说明：仅供招募审核，限授权人员访问；可凭编号与凭据撤回。",
          withdrawal_supported: true,
          direct_application_min_age: 14,
          roles: [
            {
              id: "collector",
              name: "执书委员",
              description: "整理投稿",
              duties: ["整理资料"],
              requirements: [],
              collaboration: "与其他委员协作",
              workload: null,
              status: "recruiting",
            },
          ],
          contacts: [
            {
              id: "test",
              title: "合成负责人",
              name: "合成身份",
              wechat: "test-contact-not-real",
            },
          ],
        },
      });
    if (url.pathname === "/api/recruitment/applications") {
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      payloads.push(route.request().postDataJSON());
      if (keys.length === 1) return route.abort();
      return route.fulfill({
        status: 201,
        json: {
          application_id: id,
          status: "pending",
          workflow_status: "pending",
          role_id: "collector",
          created_at: "2026-12-29T00:00:00Z",
          mail_status: "failed",
          withdrawal_token: token,
        },
      });
    }
    if (url.pathname === "/api/recruitment/withdraw") {
      expect(route.request().postDataJSON()).toEqual({
        application_id: id,
        withdrawal_token: token,
      });
      withdrawn = true;
      return route.fulfill({
        json: { application_id: id, status: "withdrawn" },
      });
    }
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/joinus");
  await page.getByRole("button", { name: "咨询岗位 执书委员" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "执书委员", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "申请岗位", exact: true }).click();
  await expect(page).toHaveURL(/\/joinus\/apply\?position=collector$/);
  await expect(
    page.getByRole("heading", { name: "提交加入申请", exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("姓名", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "我已满14周岁，继续申请" }).click();
  await expect(page.getByRole("combobox", { name: "意向岗位" })).toHaveText(
    "执书委员",
  );
  await page.getByRole("button", { name: "提交申请", exact: true }).click();
  await expect(page.getByText("请填写姓名")).toBeVisible();
  await page.getByLabel(/姓名/).fill("合成申请者");
  await page.getByLabel(/联系邮箱/).fill("fixture@example.invalid");
  await page.getByLabel(/申请理由/).fill("合成申请理由");
  await page.getByLabel(/岗位理解/).fill("合成岗位理解");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "提交申请", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "未收到申请受理结果" }),
  ).toBeVisible();
  await expect(page.getByLabel(/姓名/)).toHaveValue("合成申请者");
  await page.getByRole("button", { name: "提交申请", exact: true }).click();
  await expect(page.getByRole("heading", { name: "申请已受理" })).toBeVisible();
  await expect(page.getByText(/邮件通知暂未投递，申请已登记/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "查询申请进度" }),
  ).toHaveAttribute("href", "/joinus/apply?view=mine");
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^[\da-f-]{36}$/i);
  expect(keys[0]).toBe(keys[1]);
  expect(payloads[0]).toEqual(payloads[1]);
  expect(payloads[0]).toMatchObject({
    age_14_or_over: true,
    role_id: "collector",
    consent: true,
    notice_version: "test-v1",
  });
  await page.getByText("撤回已提交的申请", { exact: true }).click();
  await page.getByLabel("申请编号", { exact: true }).fill(id);
  await page.getByLabel("撤回凭据", { exact: true }).fill(token);
  await page.getByRole("button", { name: "确认撤回申请" }).click();
  await expect(page.getByText("撤回申请已受理。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "申请已撤回" })).toBeVisible();
  await expect(page.getByText(token, { exact: true })).toHaveCount(0);
  expect(withdrawn).toBe(true);
  expect(
    await page.evaluate(
      () =>
        location.href.includes("123456789012") ||
        location.href.includes("fixture@example"),
    ),
  ).toBe(false);
});

test("under-14 recruitment requires an actual guardian confirmation before collecting application fields", async ({
  page,
  baseURL,
}) => {
  let enabled = false;
  const grant = "RG-12345678-1234-4234-8234-123456789012";
  const confirmationToken = "b".repeat(64);
  const submissionToken = "a".repeat(64);
  let confirms = 0;
  let revocations = 0;
  const applications: unknown[] = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/recruitment")
      return route.fulfill({
        json: {
          open: true,
          workflow_enabled: true,
          guardian_consent_enabled: enabled,
          notice_version: "guardian-test-v1",
          privacy_notice: "合成监护数据处理说明，仅供合成验证。",
          withdrawal_supported: true,
          direct_application_min_age: 14,
          contacts: [],
          roles: [
            {
              id: "collector",
              name: "执书委员",
              description: "合成岗位",
              duties: ["整理合成资料"],
              requirements: [],
              collaboration: "合成协作",
              workload: null,
              status: "recruiting",
            },
          ],
        },
      });
    if (url.pathname === "/api/recruitment/guardian/confirm") {
      confirms++;
      expect(route.request().postDataJSON()).toEqual({
        grant_id: grant,
        guardian_confirmation_token: confirmationToken,
        notice_version: "guardian-test-v1",
        consent: true,
      });
      if (confirms === 1)
        return route.fulfill({ status: 403, json: { error: "合成核验拒绝" } });
      return route.fulfill({
        json: {
          grant_id: grant,
          guardian_consent_token: submissionToken,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        },
      });
    }
    if (url.pathname === "/api/recruitment/guardian/revoke") {
      revocations++;
      expect(route.request().postDataJSON()).toEqual({
        grant_id: grant,
        guardian_confirmation_token: confirmationToken,
      });
      if (revocations === 1)
        return route.fulfill({ status: 403, json: { error: "合成撤回拒绝" } });
      return route.fulfill({
        json: {
          grant_id: grant,
          status: "revoked",
          application_withdrawn: true,
          external_copy_requires_cleanup: false,
        },
      });
    }
    if (url.pathname === "/api/recruitment/applications") {
      applications.push(route.request().postDataJSON());
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[a-f0-9-]{36}$/i,
      );
      return route.fulfill({
        status: 201,
        json: {
          application_id: "APP-12345678-1234-4234-8234-123456789012",
          status: "pending",
          workflow_status: "pending",
          role_id: "collector",
          created_at: "2026-12-29T00:00:00Z",
          mail_status: "pending",
          withdrawal_token: "c".repeat(64),
        },
      });
    }
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/joinus?role=collector#join-application");
  await expect(page.getByText(/在线监护核验入口当前未开放/)).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByRole("button", { name: "未满14周岁，由已核验的监护人办理" }),
  ).toHaveCount(0);
  await expect(page.getByLabel(/姓名/)).toHaveCount(0);
  enabled = true;
  await page.reload();
  await page
    .getByRole("button", { name: "未满14周岁，由已核验的监护人办理" })
    .click();
  await expect(page.getByLabel(/姓名/)).toHaveCount(0);
  await expect(page.getByLabel(/联系邮箱/)).toHaveCount(0);
  await page.getByLabel("监护确认编号", { exact: true }).fill(grant);
  await page
    .getByLabel("监护确认凭据", { exact: true })
    .fill(confirmationToken);
  await expect(
    page.getByRole("button", { name: "确认监护同意并核验" }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /我是已通过正式核验的监护人/ })
    .check();
  await page.getByRole("button", { name: "确认监护同意并核验" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "未能完成监护确认" }),
  ).toBeVisible();
  await expect(page.getByLabel(/姓名/)).toHaveCount(0);
  await page.getByRole("button", { name: "确认监护同意并核验" }).click();
  await expect(
    page.getByRole("heading", { name: "监护确认已核验" }),
  ).toBeVisible();
  await expect(page.getByLabel("监护确认凭据", { exact: true })).toHaveCount(0);
  await page.getByLabel(/姓名/).fill("合成申请者");
  await page.getByLabel(/联系邮箱/).fill("fixture@example.invalid");
  await page.getByLabel(/申请理由/).fill("合成理由");
  await page.getByLabel(/岗位理解/).fill("合成岗位理解");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "提交申请", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "申请已受理", exact: true }),
  ).toBeVisible();
  // Confirmation fields have disappeared, but the separately labelled,
  // independent guardian withdrawal remains available and must not reuse a
  // submission token. A failed revocation cannot falsify the prior receipt.
  await page.getByText("监护人撤回同意", { exact: true }).click();
  const revoke = page.locator("#join-guardian-withdrawal");
  await revoke.getByLabel("原监护确认编号", { exact: true }).fill(grant);
  await revoke
    .getByLabel("原监护确认凭据", { exact: true })
    .fill(confirmationToken);
  const revokeButton = revoke.getByRole("button", { name: "确认撤回监护同意" });
  await expect(revokeButton).toBeDisabled();
  await revoke.getByRole("checkbox", { name: /我确认撤回监护同意/ }).check();
  await revokeButton.click();
  await expect(revoke.getByRole("alert")).toContainText("无法确认监护同意撤回");
  await expect(
    page.getByRole("heading", { name: "申请已受理", exact: true }),
  ).toBeVisible();
  await revokeButton.click();
  await expect(revoke.getByRole("status")).toContainText("监护同意已撤回");
  await expect(
    page.getByRole("heading", { name: "申请已撤回", exact: true }),
  ).toBeVisible();
  await expect(
    revoke.getByLabel("原监护确认凭据", { exact: true }),
  ).toHaveCount(0);
  expect(revocations).toBe(2);
  expect(confirms).toBe(2);
  expect(applications).toHaveLength(1);
  expect(applications[0]).toMatchObject({
    age_14_or_over: false,
    guardian_grant_id: grant,
    guardian_consent_token: submissionToken,
    notice_version: "guardian-test-v1",
    consent: true,
  });
  expect(
    await page.evaluate(
      ({ confirmationToken, submissionToken }) =>
        [
          location.href,
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
        ].some(
          (value) =>
            value.includes(confirmationToken) ||
            value.includes(submissionToken),
        ),
      { confirmationToken, submissionToken },
    ),
  ).toBe(false);
});
