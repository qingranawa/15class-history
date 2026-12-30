import { expect, test } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

function urlOf(page: { url(): string }) {
  return new URL(page.url());
}

test("legacy index entries canonicalize without losing URL state and replace history", async ({
  page,
}) => {
  await page.goto(`${baseURL}/?view=characters`);
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.id = "legacy-index-link";
    link.href =
      "/index.html?view=grade&grade=%E5%85%AB%E4%B8%8A&readingRecord=42&source=workbench";
    link.textContent = "legacy index";
    document.body.append(link);
  });

  await page.locator("#legacy-index-link").click();
  await expect(page.locator("#app-root")).toHaveAttribute(
    "data-route-path",
    "/",
  );
  let current = urlOf(page);
  expect(current.pathname).toBe("/");
  expect(current.searchParams.get("view")).toBe("grade");
  expect(current.searchParams.get("grade")).toBe("八上");
  expect(current.searchParams.get("readingRecord")).toBe("42");
  expect(current.searchParams.get("source")).toBe("workbench");

  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/?view=characters`);
  await page.goForward();
  current = urlOf(page);
  expect(current.pathname).toBe("/");
  expect(current.searchParams.get("view")).toBe("grade");
  expect(current.searchParams.get("readingRecord")).toBe("42");
});

test("history-prefixed home entry keeps the same deep-link query state", async ({
  page,
}) => {
  await page.goto(
    `${baseURL}/history/index.html?view=timeline&source=shared-link&readingPerson=Sam`,
  );
  await expect(page.locator("#app-root")).toHaveAttribute("data-route-path", "/");
  const current = urlOf(page);
  expect(current.pathname).toBe("/");
  expect(current.searchParams.get("view")).toBe("timeline");
  expect(current.searchParams.get("source")).toBe("shared-link");
  expect(current.searchParams.get("readingPerson")).toBe("Sam");
});

test("direct legacy routes survive refresh and preserve entry query parameters", async ({
  page,
}) => {
  await page.goto(
    `${baseURL}/history/login.html?redirect=account.html&source=history-link`,
  );
  await expect(
    page.getByRole("heading", { name: "15班史记", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "登录账户", exact: true }),
  ).toBeVisible();
  expect(urlOf(page).pathname).toBe("/login");
  await expect(page.getByRole("navigation")).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "15班史记", level: 1 }),
  ).toBeVisible();
  expect(urlOf(page).searchParams.get("redirect")).toBe("account.html");
  expect(urlOf(page).searchParams.get("source")).toBe("history-link");
});

test("trailing slash links keep the right shell and never widen editorial admission", async ({
  page,
}) => {
  await page.goto(`${baseURL}/login/?source=bookmark#form`);
  await expect(page).toHaveURL(`${baseURL}/login?source=bookmark#form`);
  await expect(
    page.getByRole("button", { name: "登录账户", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".app-shell")).toHaveCount(0);

  await page.goto(`${baseURL}/editorial/?embedded=1`);
  await expect(page.getByRole("heading", { name: "未找到页面" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "编纂工作台" })).toHaveCount(
    0,
  );

  await page.goto(`${baseURL}/history/?view=timeline#main-content`);
  await expect(page).toHaveURL(`${baseURL}/?view=timeline#main-content`);
  await expect(page.locator("#app-root")).toHaveAttribute(
    "data-route-path",
    "/",
  );
});

test("numeric record route delegates to the current permission-checked reader", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/api/records/*", async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: 403,
      json: { error: "synthetic forbidden record" },
    });
  });
  for (const path of ["0", "-1", "abc", "%32%33", "9007199254740992"]) {
    await page.goto(`${baseURL}/records/${path}`);
    await expect(
      page.getByRole("heading", { name: "未找到页面" }),
    ).toBeVisible();
  }
  expect(requests).toEqual([]);

  await page.goto(
    `${baseURL}/records/23?view=waishi&readingRecord=44&source=shared#main-content`,
  );
  await expect(page).toHaveURL(
    `${baseURL}/?view=waishi&readingRecord=23&source=shared#main-content`,
  );
  const reader = page.getByRole("dialog", { name: "史事详情" });
  await expect(reader.getByRole("alert")).toContainText(
    "当前账户无权访问此史事",
  );
  expect(requests).toContain("/api/records/23");
  expect(requests).not.toContain("/api/records/44");
});

test("editorial entry guard keeps the existing embedded and own modes", async ({
  page,
}) => {
  await page.goto(`${baseURL}/editorial.html?tab=biography`);
  await expect(page).toHaveURL(`${baseURL}/`);

  await page.goto(
    `${baseURL}/history/editorial.html?own=1&tab=biography&source=account`,
  );
  await expect(
    page.getByRole("heading", { name: "本人列传", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "登录账户" }),
  ).toBeVisible();
  expect(urlOf(page).pathname).toBe("/editorial");
  expect(urlOf(page).searchParams.get("own")).toBe("1");
  expect(urlOf(page).searchParams.get("tab")).toBe("biography");

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "本人列传", level: 1 }),
  ).toBeVisible();

  await page.goto(`${baseURL}/editorial.html?embedded=1&tab=biography`);
  await expect(
    page.getByRole("heading", { name: "编纂工作台", level: 1 }),
  ).toBeVisible();
});

test("view navigation preserves unrelated state and restores browser history", async ({
  page,
}) => {
  await page.goto(
    `${baseURL}/?view=grade&grade=%E5%85%AB%E4%B8%8A&readingPerson=fixture&source=workbench`,
  );
  await page.getByRole("link", { name: "相关人物", exact: true }).click();

  let current = urlOf(page);
  expect(current.searchParams.get("view")).toBe("characters");
  expect(current.searchParams.get("grade")).toBeNull();
  expect(current.searchParams.get("readingPerson")).toBeNull();
  expect(current.searchParams.get("source")).toBe("workbench");
  expect(current.searchParams.get("sort")).toBe("popularity");
  expect(current.searchParams.get("order")).toBe("desc");

  await page.goBack();
  current = urlOf(page);
  expect(current.searchParams.get("view")).toBe("grade");
  expect(current.searchParams.get("grade")).toBe("八上");
  expect(current.searchParams.get("readingPerson")).toBe("fixture");

  await page.goForward();
  current = urlOf(page);
  expect(current.searchParams.get("view")).toBe("characters");
  expect(current.searchParams.get("source")).toBe("workbench");
});

test("each historical grade remains selectable through the URL router", async ({
  page,
}) => {
  await page.goto(`${baseURL}/?view=grade&grade=%E5%85%AB%E4%B8%8A`);
  const choices = page.getByRole("group", { name: "选择学期" });
  await expect(choices.getByRole("link")).toHaveText([
    "全部",
    "七上",
    "七下",
    "八上",
    "八下",
    "九上",
    "九下",
  ]);
  await expect(choices.getByRole("link", { name: "八上" })).toHaveAttribute("aria-current", "page");
  expect(urlOf(page).searchParams.get("grade")).toBe("八上");

  await choices.getByRole("link", { name: "九下" }).click();
  expect(urlOf(page).searchParams.get("view")).toBe("grade");
  expect(urlOf(page).searchParams.get("grade")).toBe("九下");
});

test("skip link and navigation remain keyboard reachable", async ({ page, browserName }) => {
  await page.goto(`${baseURL}/`);
  await expect(page.getByRole("link", { name: "15班史记", exact: true })).toBeVisible();
  // WebKit 跟随 Safari 默认设置：Tab 只遍历表单控件，链接需辅助技术焦点
  // 或开启完整键盘导航；这里保留 Enter 激活与焦点归还的跨引擎断言。
  if (browserName === "webkit") await page.getByRole("link", { name: "跳转到主内容" }).focus();
  else await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "跳转到主内容" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();

  const navigationPage = await page.context().newPage();
  await navigationPage.goto(`${baseURL}/`);
  await navigationPage.bringToFront();
  await expect(navigationPage.getByRole("link", { name: "15班史记", exact: true })).toBeVisible();
  if (browserName === "webkit") {
    await navigationPage.getByRole("link", { name: "跳转到主内容" }).focus();
  } else {
    await navigationPage.keyboard.press("Tab");
  }
  await expect(
    navigationPage.getByRole("link", { name: "跳转到主内容" }),
  ).toBeFocused();
  const personLink = navigationPage.getByRole("link", {
    name: "相关人物",
    exact: true,
  });
  if (browserName === "webkit") {
    await personLink.focus();
  } else {
    for (let step = 0; step < 24; step += 1) {
      if (
        await personLink.evaluate((element) => element === document.activeElement)
      ) {
        break;
      }
      await navigationPage.keyboard.press("Tab");
    }
  }
  await expect(personLink).toBeFocused();
  await navigationPage.keyboard.press("Enter");
  expect(urlOf(navigationPage).searchParams.get("view")).toBe("characters");
});

for (const width of [390, 1440]) {
  test(`focused skip link is visible above the header at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(`${baseURL}/`);
    await expect(page.getByRole("link", { name: "15班史记", exact: true })).toBeVisible();
    const skip = page.getByRole("link", { name: "跳转到主内容" });
    if (browserName === "webkit") await skip.focus();
    else await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect.poll(() => skip.evaluate((link) => {
      const { left, right, top, bottom } = link.getBoundingClientRect();
      if (left < 0 || right > window.innerWidth || top < 0 || bottom > window.innerHeight) return false;
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return link.contains(hit);
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });
}

test("shell navigation fits narrow viewports without document overflow", async ({
  page,
}) => {
  await page.goto(`${baseURL}/`);
  await expect(page.getByRole("heading", { name: "15班史记", level: 1 })).toBeVisible();
  for (const viewport of [
    { width: 320, height: 760 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    await page.setViewportSize(viewport);
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
    const trigger = page.getByRole("button", { name: /打开浏览档案/ });
    const navigation = page.getByRole("navigation", { name: "史事与栏目" });
    await expect
      .poll(
        async () =>
          (await trigger.isVisible()) || (await navigation.isVisible()),
      )
      .toBe(true);
    if (await trigger.isVisible()) {
      await trigger.click();
      const sheet = page.getByRole("dialog", { name: "浏览档案" });
      const person = sheet.getByRole("button", {
        name: "相关人物",
        exact: true,
      });
      expect((await person.boundingBox())?.height).toBeGreaterThanOrEqual(40);
      await sheet.getByRole("button", { name: "关闭对话框" }).click();
    } else {
      const person = page
        .getByRole("navigation", { name: "史事与栏目" })
        .getByRole("link", { name: "相关人物", exact: true });
      expect((await person.boundingBox())?.height).toBeGreaterThanOrEqual(40);
    }
  }
});

test("legacy header keeps its navigation groups and responsive row layout", async ({
  page,
}) => {
  await page.goto(`${baseURL}/`);

  const globalNavigation = page.getByRole("navigation", {
    name: "班史辅助导航",
  });
  const links = globalNavigation.getByRole("link");
  const expectedLinks = [
    ["首页", "/"],
    ["公告", "/announcements"],
    ["提交草稿", "/submit"],
    ["编纂宪章", "/principle"],
    ["指南", "/guide"],
  ];
  await expect(links).toHaveCount(expectedLinks.length);
  for (const [index, [name, href]] of expectedLinks.entries()) {
    await expect(links.nth(index)).toHaveAccessibleName(name);
    await expect(links.nth(index)).toHaveAttribute("href", href);
  }
  await expect(
    page.getByRole("navigation", { name: "史事与栏目" }).getByRole("link", {
      name: "相关人物",
      exact: true,
    }),
  ).toBeVisible();

  const brand = page.getByRole("link", { name: "15班史记", exact: true });
  const login = page.getByRole("link", { name: "登录", exact: true });
  const shell = page.locator(".site-header");
  const breakpoints = [
    { width: 1440, mobile: false },
    { width: 1089, mobile: false },
    { width: 1088, mobile: true },
    { width: 768, mobile: true },
    { width: 390, mobile: true },
    { width: 320, mobile: true },
  ];

  for (const breakpoint of breakpoints) {
    await page.setViewportSize({ width: breakpoint.width, height: 844 });
    const metrics = await page.evaluate(() => {
      const rect = (element: Element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      const header = document.querySelector(".site-header");
      const primary = document.querySelector(".site-navigation");
      const brandLink = document.querySelector(".site-brand");
      const loginLink = document.querySelector(".site-login-link");
      if (!header || !primary || !brandLink || !loginLink) {
        throw new Error("A shared header element is missing");
      }
      return {
        header: rect(header),
        primary: rect(primary),
        brand: rect(brandLink),
        login: rect(loginLink),
        position: getComputedStyle(header).position,
        headerScrollWidth: header.scrollWidth,
      };
    });

    expect(metrics.position).toBe("sticky");
    expect(metrics.headerScrollWidth).toBeLessThanOrEqual(breakpoint.width);
    expect(metrics.header.y).toBe(0);
    if (breakpoint.mobile) {
      const brandCenter = metrics.brand.y + metrics.brand.height / 2;
      const loginCenter = metrics.login.y + metrics.login.height / 2;
      expect(Math.abs(brandCenter - loginCenter)).toBeLessThanOrEqual(1);
      await expect(globalNavigation).toBeHidden();
      const menu = page.getByRole("button", { name: "打开导航菜单" });
      await menu.click();
      await expect(globalNavigation).toBeVisible();
      const rows = await globalNavigation
        .getByRole("link")
        .evaluateAll((links) =>
          links.map((link) => {
            const { x, y, width, height } = link.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
      expect(rows).toHaveLength(5);
      for (const [index, row] of rows.entries()) {
        expect(row.height).toBeGreaterThanOrEqual(44);
        expect(
          Math.abs(row.x + row.width / 2 - breakpoint.width / 2),
        ).toBeLessThanOrEqual(1);
        expect(Math.abs(row.height - rows[0].height)).toBeLessThanOrEqual(1);
        if (index > 0)
          expect(
            Math.abs(row.y - (rows[index - 1].y + rows[index - 1].height)),
          ).toBeLessThanOrEqual(1);
      }
      await expect(
        page.getByRole("button", { name: "关闭导航菜单" }),
      ).toHaveAttribute("aria-expanded", "true");
      await page.getByRole("button", { name: "关闭导航菜单" }).click();
      await expect(globalNavigation).toBeHidden();
    } else {
      const brandCenter = metrics.brand.y + metrics.brand.height / 2;
      const primaryCenter = metrics.primary.y + metrics.primary.height / 2;
      const loginCenter = metrics.login.y + metrics.login.height / 2;
      expect(Math.abs(brandCenter - primaryCenter)).toBeLessThanOrEqual(1);
      expect(Math.abs(loginCenter - primaryCenter)).toBeLessThanOrEqual(1);
      expect(metrics.header.height).toBeLessThanOrEqual(90);
    }
  }
});
