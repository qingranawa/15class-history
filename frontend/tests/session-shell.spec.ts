import budget from "../performance-release-budget.json" with { type: "json" };
import { expect, test, type Browser, type Page } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

const syntheticIdentities = {
  "synthetic-token-a": {
    id: 71,
    username: "synthetic-editor-a",
    role: "DraftWriter",
    accessLevel: 2,
    rosterVerified: true,
  },
  "synthetic-token-b": {
    id: 72,
    username: "synthetic-reviewer-b",
    role: "Reviewer",
    accessLevel: 3,
    rosterVerified: false,
  },
} as const;

test("shell restores, switches and signs out synthetic identities", async ({
  page,
}) => {
  const started = new Map<string, () => void>();
  const releases = new Map<string, () => void>();
  const authTokens: string[] = [];
  const revokedTokens: string[] = [];

  await page.route("**/api/auth/me", async (route) => {
    const token = new Headers(route.request().headers()).get("authorization");
    const bearer = token?.replace(/^Bearer\s+/i, "") ?? "";
    authTokens.push(bearer);
    started.get(bearer)?.();

    await new Promise<void>((resolve) => releases.set(bearer, resolve));
    const identity =
      syntheticIdentities[bearer as keyof typeof syntheticIdentities];
    await route.fulfill({
      status: identity ? 200 : 401,
      contentType: "application/json",
      body: JSON.stringify(identity ?? { error: "invalid synthetic token" }),
    });
  });

  await page.route("**/api/auth/revoke-session", async (route) => {
    const token = new Headers(route.request().headers()).get("authorization");
    revokedTokens.push(token?.replace(/^Bearer\s+/i, "") ?? "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ revoked: true }),
    });
  });

  for (const token of Object.keys(syntheticIdentities)) {
    started.set(token, () => undefined);
  }
  let startA!: () => void;
  let startB!: () => void;
  const startedA = new Promise<void>((resolve) => {
    startA = resolve;
  });
  const startedB = new Promise<void>((resolve) => {
    startB = resolve;
  });
  started.set("synthetic-token-a", startA);
  started.set("synthetic-token-b", startB);

  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-token-a");
  });
  await page.goto(baseURL);
  await startedA;
  await expect(
    page.getByText("正在确认登录状态", { exact: true }),
  ).toBeVisible();
  expect(await page.getByRole("button", { name: "退出登录" }).count()).toBe(0);
  releases.get("synthetic-token-a")?.();

  await expect(page.getByLabel("账户菜单：synthetic-editor-a")).toBeVisible();
  await page.locator(".account-menu > summary").click();
  await expect(page.locator(".account-menu__identity")).toContainText(
    "执笔委员",
  );
  await expect(page.locator(".account-menu__identity")).toContainText(
    "班级访问等级 Lv.2",
  );
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    const oldValue = localStorage.getItem("site_token");
    const newValue = "synthetic-token-b";
    localStorage.setItem("site_token", newValue);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "site_token",
        oldValue,
        newValue,
        storageArea: localStorage,
      }),
    );
  });

  await startedB;
  await expect(
    page.getByText("正在确认登录状态", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("synthetic-editor-a")).toHaveCount(0);
  releases.get("synthetic-token-b")?.();
  await expect(page.getByLabel("账户菜单：synthetic-reviewer-b")).toBeVisible();
  await page.locator(".account-menu > summary").click();
  await expect(page.locator(".account-menu__identity")).toContainText(
    "审定委员",
  );
  await expect(page.locator(".account-menu__identity")).toContainText(
    "班级访问等级 Lv.3",
  );
  await page.keyboard.press("Escape");

  for (const viewport of [
    { width: 320, height: 760 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 801, height: 900 },
    { width: 1024, height: 900 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const dimensions = await page.evaluate(() => {
      const boxes = [
        ...document.querySelectorAll(
          ".site-header a:not(.site-account-status__identity), .account-menu > summary, .site-account-status > button",
        ),
      ].map((element) => {
        const rect = element.getBoundingClientRect();
        // Firefox exposes fractional grid edges as float32-backed DOMRects.
        // Normalize sub-layout-unit representation noise, not real overlaps.
        const edge = (value: number) => Math.round(value * 1_000) / 1_000;
        return {
          left: edge(rect.left),
          right: edge(rect.right),
          top: edge(rect.top),
          bottom: edge(rect.bottom),
        };
      });
      return {
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflow: [...document.querySelectorAll("body *")]
          .map((element) => ({
            tag: element.tagName,
            className: element.className,
            right: Math.round(element.getBoundingClientRect().right),
          }))
          .filter(
            (element) =>
              element.right > document.documentElement.clientWidth + 1,
          )
          .slice(0, 8),
        overlap: boxes.some((a, i) =>
          boxes
            .slice(i + 1)
            .some(
              (b) =>
                a.left < b.right &&
                b.left < a.right &&
                a.top < b.bottom &&
                b.top < a.bottom,
            ),
        ),
      };
    });
    expect(
      dimensions.scrollWidth,
      `page width at ${viewport.width}px: ${JSON.stringify(dimensions.overflow)}`,
    ).toBeLessThanOrEqual(dimensions.width);
    expect(dimensions.overlap, `signed-in header at ${viewport.width}px`).toBe(
      false,
    );
  }

  await page.locator(".account-menu > summary").click();
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("synthetic-reviewer-b")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("site_token")),
  ).toBeNull();
  expect(authTokens).toEqual(["synthetic-token-a", "synthetic-token-b"]);
  expect(revokedTokens).toEqual(["synthetic-token-b"]);
});

test("anonymous first load stays below its browser limit and defers session boot", async ({
  page,
}) => {
  test.skip(
    process.env.REACT_TEST_DEV_SERVER === "1",
    "Requires the Vite build",
  );
  const scriptRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(".js"))
      scriptRequests.push(request.url());
  });
  const requested = new Set<string>();
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === baseURL && url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      requested.add(url.pathname);
      if (url.pathname === "/api/config/public")
        return route.fulfill({ json: { defaultGrade: "八上" } });
      if (url.pathname === "/api/announcements/important")
        return route.fulfill({ json: { items: [] } });
      if (url.pathname === "/api/commemorations/today")
        return route.fulfill({
          json: [
            {
              title: "合成首页纪念日",
              enabled: true,
              yearsSince: null,
              access_level: 0,
            },
          ],
        });
      if (
        url.pathname === "/api/records" &&
        url.searchParams.get("status") === "approved"
      ) {
        return route.fulfill({
          json: [
            {
              id: 241,
              type: "zhengshi",
              grade: "八上",
              title: "合成首页已批准记录",
              date: "2026-10-01",
              status: "approved",
              access_level: 0,
            },
          ],
        });
      }
      return route.fulfill({
        status: 404,
        json: { error: "unexpected startup request" },
      });
    },
  );
  let identityRequests = 0;
  await page.route("**/api/auth/me", async (route) => {
    identityRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(syntheticIdentities["synthetic-token-a"]),
    });
  });

  await page.goto(baseURL);
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "合成首页已批准记录：阅读全文" }),
  ).toBeVisible();
  await expect(page.getByText("合成首页纪念日", { exact: true })).toBeVisible();
  await expect
    .poll(() => [...requested].sort())
    .toEqual([
      "/api/announcements/important",
      "/api/commemorations/today",
      "/api/config/public",
      "/api/records",
    ]);
  const loadedJavaScript = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .map((entry) => ({
        name: new URL(entry.name).pathname,
        bytes: (entry as PerformanceResourceTiming).decodedBodySize,
      })),
  );
  const entry = await page
    .locator('script[type="module"][src]')
    .getAttribute("src");
  expect(entry).toBeTruthy();
  expect(
    scriptRequests.filter((url) => new URL(url).pathname === entry),
  ).toHaveLength(1);
  expect(loadedJavaScript.length).toBeGreaterThan(0);
  expect(
    loadedJavaScript
      .map(({ name }) => name)
      .filter((name) =>
        /session-manager|record-detail-data|archive-people-data|ArchiveStats|PeopleGraph|AdminPage|query-provider|query-client|useQuery|\/client-/.test(
          name,
        ),
      ),
  ).toEqual([]);
  expect(identityRequests).toBe(0);

  await page.evaluate(() => {
    const key = "site_token";
    const newValue = "synthetic-token-a";
    localStorage.setItem(key, newValue);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key,
        newValue,
        storageArea: localStorage,
      }),
    );
  });
  await expect(page.getByLabel("账户菜单：synthetic-editor-a")).toBeVisible();
  expect(identityRequests).toBe(1);
  const bytes = loadedJavaScript.reduce((sum, script) => sum + script.bytes, 0);
  await test.info().attach("anonymous-startup-byte-count", {
    contentType: "application/json",
    body: JSON.stringify({ bytes, loadedJavaScript }),
  });
  expect(
    bytes,
    `Usable anonymous homepage JS: ${JSON.stringify(loadedJavaScript)}`,
  ).toBeLessThanOrEqual(budget.browserAnonymousJavaScriptRawBytes);
});

async function seedScopedSessions(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("synthetic-seeded")) return;
    sessionStorage.setItem("synthetic-seeded", "1");
    localStorage.setItem("admin_token", "synthetic-token-a");
    localStorage.setItem("site_token", "synthetic-token-b");
  });
  await page.route("**/api/auth/me", async (route) => {
    const token = route.request().headers().authorization?.slice(7);
    const identity =
      syntheticIdentities[token as keyof typeof syntheticIdentities];
    await route.fulfill({
      status: identity ? 200 : 401,
      json: identity ?? { error: "invalid synthetic token" },
    });
  });
}

for (const [path, link] of [
  ["/admin.html", "15班史记"],
  ["/history/admin.html", "15班史记"],
  ["/history/editorial.html?embedded=1", "首页"],
] as const) {
  test(`scope follows ${link} and browser history from ${path}`, async ({
    page,
  }) => {
    await seedScopedSessions(page);
    const admin = path.includes("editorial.html")
      ? page.getByLabel("账户菜单：synthetic-editor-a")
      : page
          .locator(".admin-sidebar")
          .first()
          .getByText(/^synthetic-editor-a · /);
    const site = page.getByLabel("账户菜单：synthetic-reviewer-b");
    await page.goto(baseURL + path);
    await expect(admin).toBeVisible();

    await page.getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(baseURL + "/");
    await expect(site).toBeVisible();
    await expect(admin).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(
      baseURL +
        (path.includes("admin.html") ? "/admin" : "/editorial?embedded=1"),
    );
    await expect(admin).toBeVisible();
    await expect(site).toHaveCount(0);
    await page.goForward();
    await expect(site).toBeVisible();
    await expect(admin).toHaveCount(0);
  });
}

test("pending admin revoke cannot block or sign out the site account", async ({
  page,
}) => {
  await seedScopedSessions(page);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<string | undefined>();
  const completed = Promise.withResolvers<void>();
  await page.route("**/api/auth/revoke-session", async (route) => {
    started.resolve(route.request().headers().authorization);
    await release.promise;
    await route
      .fulfill({ status: 401, json: { error: "expired" } })
      .catch(() => undefined);
    completed.resolve();
  });
  try {
    await page.goto(baseURL + "/admin.html");
    await page.getByRole("button", { name: "退出管理" }).click();
    expect(await started.promise).toBe("Bearer synthetic-token-a");
    await expect(
      page.getByRole("button", { name: "登录", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("synthetic-editor-a")).toHaveCount(0);
    await page.getByRole("link", { name: "返回首页", exact: true }).click();
    await expect(
      page.getByLabel("账户菜单：synthetic-reviewer-b"),
    ).toBeVisible();
    await page.locator(".account-menu > summary").click();
    await expect(page.getByRole("button", { name: "退出登录" })).toBeEnabled();
    await page.keyboard.press("Escape");
    release.resolve();
    await completed.promise;
    await expect(
      page.getByLabel("账户菜单：synthetic-reviewer-b"),
    ).toBeVisible();
    expect(
      await page.evaluate(() => [
        localStorage.getItem("admin_token"),
        localStorage.getItem("site_token"),
      ]),
    ).toEqual([null, "synthetic-token-b"]);
    await page.goBack();
    await expect(
      page.getByRole("button", { name: "登录", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("synthetic-reviewer-b")).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

test.describe("site header keeps three layout children across every session state", () => {
  const viewportWidths = [
    320, 375, 390, 395, 430, 699, 700, 701, 768, 799, 800, 801, 863, 864, 865,
    767, 768, 769, 1087, 1088, 1089, 1024, 1280, 1440, 1616, 1920,
  ];
  const longIdentity = {
    id: 73,
    username:
      "synthetic-reviewer-with-a-deliberately-long-account-name-".repeat(2),
    role: "Reviewer",
    accessLevel: 3,
    rosterVerified: false,
  };
  const committeeIdentity = {
    ...longIdentity,
    username: "committee-chair-with-a-long-display-name-".repeat(2),
    role: "Chairperson",
  };

  const states = [
    {
      name: "no credentials",
      token: null,
      response: "anonymous",
      colorScheme: "light" as const,
    },
    {
      name: "expired credentials",
      token: "expired-token",
      response: "expired",
      colorScheme: "dark" as const,
    },
    {
      name: "wrong scope",
      token: "scope-token",
      response: "scope",
      colorScheme: "light" as const,
    },
    {
      name: "network failure",
      token: "network-token",
      response: "network",
      colorScheme: "dark" as const,
    },
    {
      name: "service failure",
      token: "service-token",
      response: "service",
      colorScheme: "light" as const,
    },
    {
      name: "session restoring",
      token: "restoring-token",
      response: "restoring",
      colorScheme: "dark" as const,
    },
    {
      name: "signed in",
      token: "signed-in-token",
      response: "signed-in",
      colorScheme: "light" as const,
    },
    {
      name: "signed in with dark theme",
      token: "signed-in-token",
      response: "signed-in",
      colorScheme: "dark" as const,
    },
    {
      name: "committee account",
      token: "committee-token",
      response: "committee",
      colorScheme: "light" as const,
    },
  ];

  for (const state of states) {
    test(state.name, async ({ browser }) => verifyHeader(browser, state));
  }

  async function verifyHeader(
    browser: Browser,
    state: (typeof states)[number],
  ) {
    const context = await browser.newContext({
      viewport: { width: 1616, height: 980 },
      colorScheme: state.colorScheme,
    });
    const page = await context.newPage();
    await page.addInitScript((token) => {
      if (token) window.localStorage.setItem("site_token", token);
    }, state.token);

    let requestCount = 0;
    let releaseRestore: (() => void) | undefined;
    let signalRestoreStarted: (() => void) | undefined;
    const restoreGate = new Promise<void>((resolve) => {
      releaseRestore = resolve;
    });
    const restoreStarted = new Promise<void>((resolve) => {
      signalRestoreStarted = resolve;
    });
    await page.route("**/api/auth/me", async (route) => {
      requestCount += 1;
      if (state.response === "restoring" && requestCount === 1) {
        signalRestoreStarted?.();
        await restoreGate;
        await route.fulfill({ status: 200, json: longIdentity });
        return;
      }
      if (
        (state.response === "network" || state.response === "service") &&
        requestCount === 1
      ) {
        if (state.response === "network") {
          await route.abort("failed");
        } else {
          await route.fulfill({
            status: 503,
            json: { error: "synthetic service failure" },
          });
        }
        return;
      }
      if (state.response === "expired" || state.response === "scope") {
        await route.fulfill({
          status: state.response === "expired" ? 401 : 403,
          json: { error: "synthetic authentication failure" },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        json: state.response === "committee" ? committeeIdentity : longIdentity,
      });
    });

    try {
      await page.emulateMedia({ colorScheme: state.colorScheme });
      await page.goto(baseURL);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        state.colorScheme,
      );
      if (state.response === "restoring") {
        await restoreStarted;
        await expect(
          page.getByText("正在确认登录状态", { exact: true }),
        ).toBeVisible();
      } else if (
        ["expired", "scope", "network", "service"].includes(state.response)
      ) {
        const message = {
          expired: "登录凭据已失效，请重新登录。",
          scope: "此凭据不适用于当前入口，请使用对应账户重新登录。",
          network: "网络问题导致登录状态未能确认。已暂停读取账户资料。",
          service: "服务暂时未能确认登录状态。已暂停读取账户资料。",
        }[state.response];
        const notice = page.locator(".site-session-notice--compact");
        await expect(notice.locator("summary")).toHaveAttribute(
          "aria-label",
          `会话异常：${message}`,
        );
        await notice.locator("summary").click();
        await expect(notice.getByText(message, { exact: true })).toBeVisible();
      } else if (["signed-in", "committee"].includes(state.response)) {
        const identity =
          state.response === "committee" ? committeeIdentity : longIdentity;
        await expect(page.locator(".account-menu > summary")).toContainText(
          identity.username,
        );
        if (state.response === "committee") {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.locator(".account-menu > summary").click();
          await expect(
            page
              .locator(".account-menu__panel")
              .getByRole("link", { name: "管理后台", exact: true }),
          ).toBeVisible();
          await expect(
            page
              .locator(".account-menu__panel")
              .getByRole("button", { name: "退出登录" }),
          ).toBeVisible();
          await page.locator(".account-menu > summary").click();
          await page.setViewportSize({ width: 1616, height: 980 });
        }
      } else {
        await expect(
          page.getByRole("link", { name: "登录", exact: true }),
        ).toBeVisible();
        expect(
          requestCount,
          "an anonymous page must not restore a missing token",
        ).toBe(0);
      }

      if (state.response !== "restoring") {
        await expect(page.locator(".site-header__account-area")).toBeVisible();
      }
      if (["expired", "scope"].includes(state.response)) {
        await expect(
          page.getByRole("link", { name: "登录", exact: true }),
        ).toBeVisible();
      }

      for (const width of viewportWidths) {
        await page.setViewportSize({ width, height: 980 });
        const layout = await page.evaluate(() => {
          const header = document.querySelector(".site-header");
          const inner = document.querySelector(".site-header__inner");
          const brand = document.querySelector(".site-brand");
          const navigation = document.querySelector(".site-navigation");
          const accountArea = document.querySelector(
            ".site-header__account-area",
          );
          const boxes = [brand, navigation, accountArea].map((element) => {
            if (!element) return null;
            const style = getComputedStyle(element);
            if (
              style.display === "none" ||
              style.visibility === "hidden" ||
              (element === navigation && style.position === "fixed")
            ) {
              return null;
            }
            const rect = element?.getBoundingClientRect();
            return rect
              ? {
                  left: rect.left,
                  right: rect.right,
                  top: rect.top,
                  bottom: rect.bottom,
                }
              : null;
          });
          const overlaps = boxes.some(
            (first, index) =>
              first !== null &&
              boxes
                .slice(index + 1)
                .some(
                  (second) =>
                    second !== null &&
                    first.left < second.right &&
                    second.left < first.right &&
                    first.top < second.bottom &&
                    second.top < first.bottom,
                ),
          );
          const directChildCount = inner?.children.length ?? 0;
          const bounds = [brand, navigation, accountArea].map((element) =>
            element?.getBoundingClientRect(),
          );
          const headerRect = header?.getBoundingClientRect();
          const innerRect = inner?.getBoundingClientRect();
          const accountRect = accountArea?.getBoundingClientRect();
          return {
            width: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            headerHeight: header?.getBoundingClientRect().height ?? 0,
            directChildCount,
            brandHasWidth: (brand?.getBoundingClientRect().width ?? 0) > 0,
            hasThreeLayoutRegions: bounds.every(Boolean),
            accountWithinHeader: Boolean(
              headerRect &&
              innerRect &&
              accountRect &&
              accountRect.left >= innerRect.left &&
              accountRect.right <= innerRect.right &&
              accountRect.top >= headerRect.top &&
              accountRect.bottom <= headerRect.bottom,
            ),
            topLevelOverlap: overlaps,
            desktopRegionsShareRow:
              bounds.every(Boolean) &&
              Math.max(...bounds.map((rect) => rect!.top)) <
                Math.min(...bounds.map((rect) => rect!.bottom)),
          };
        });
        expect(layout.directChildCount, `${state.name} at ${width}px`).toBe(3);
        expect(
          layout.hasThreeLayoutRegions,
          `${state.name} at ${width}px`,
        ).toBe(true);
        expect(
          layout.brandHasWidth,
          `${state.name} brand width at ${width}px`,
        ).toBe(true);
        expect(
          layout.accountWithinHeader,
          `${state.name} account region at ${width}px`,
        ).toBe(true);
        expect(
          layout.topLevelOverlap,
          `${state.name} overlap at ${width}px`,
        ).toBe(false);
        expect(
          layout.scrollWidth,
          `${state.name} horizontal overflow at ${width}px`,
        ).toBeLessThanOrEqual(layout.width);
        if (width <= 1088) {
          expect(
            layout.headerHeight,
            `${state.name} closed mobile header height at ${width}px`,
          ).toBeLessThanOrEqual(64);
        }
        if (width >= 1089) {
          expect(
            layout.headerHeight,
            `${state.name} desktop header height at ${width}px`,
          ).toBeLessThanOrEqual(84);
          expect(
            layout.desktopRegionsShareRow,
            `${state.name} desktop header row at ${width}px`,
          ).toBe(true);
          if (["anonymous", "expired", "scope"].includes(state.response)) {
            await expect(page.locator(".site-navigation")).toBeVisible();
            const login = await page
              .getByRole("link", { name: "登录", exact: true })
              .boundingBox();
            const brand = await page.locator(".site-brand").boundingBox();
            const navigation = await page
              .locator(".site-navigation")
              .boundingBox();
            expect(
              login &&
                brand &&
                navigation &&
                Math.max(login.y, brand.y, navigation.y) <
                  Math.min(
                    login.y + login.height,
                    brand.y + brand.height,
                    navigation.y + navigation.height,
                  ),
              `${state.name} desktop login shares the brand/navigation row at ${width}px`,
            ).toBe(true);
          }
        }
        if (width === 1440 && state.response === "anonymous") {
          await page.screenshot({
            path: "test-results/header-desktop-after.png",
            fullPage: false,
          });
        }
      }

      if (state.response === "network" || state.response === "service") {
        await page.getByRole("button", { name: "重试确认登录" }).click();
        await expect(page.locator(".account-menu > summary")).toContainText(
          longIdentity.username,
        );
      } else if (state.response === "restoring") {
        releaseRestore?.();
        await expect(page.locator(".account-menu > summary")).toContainText(
          longIdentity.username,
        );
      }
    } finally {
      releaseRestore?.();
      await context.close();
    }
  }
});

test("mobile header menu opens, dismisses and follows navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(baseURL);
  const trigger = page.getByRole("button", { name: "打开导航菜单" });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("navigation", { name: "班史辅助导航" }),
  ).toBeHidden();

  await trigger.click();
  await expect(
    page.getByRole("navigation", { name: "班史辅助导航" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "班史辅助导航" })
      .locator('a[href="/"]'),
  ).toHaveAttribute("aria-current", "page");
  await expect
    .poll(() =>
      page
        .locator(".site-navigation")
        .evaluate((element) => getComputedStyle(element).opacity),
    )
    .toBe("1");
  await page.screenshot({
    path: "test-results/header-mobile-after.png",
    fullPage: false,
  });

  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole("link", { name: "指南", exact: true }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(
    page.getByRole("button", { name: "打开导航菜单" }),
  ).toHaveAttribute("aria-expanded", "false");

  await page.goto(baseURL);
  const outsideClickTrigger = page.getByRole("button", {
    name: "打开导航菜单",
  });
  await outsideClickTrigger.click();
  const menu = page.getByRole("navigation", { name: "班史辅助导航" });
  await expect(menu).toBeVisible();
  await page.getByRole("button", { name: "关闭导航菜单" }).click();
  await expect(outsideClickTrigger).toHaveAttribute("aria-expanded", "false");
});

for (const authenticated of [false, true]) {
  test(`mobile navigation presents a top-aligned editorial index (${authenticated ? "authenticated" : "anonymous"})`, async ({
    page,
  }, testInfo) => {
    await page.route(
      (url) => url.origin === baseURL && url.pathname.startsWith("/api/"),
      async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/auth/me" && authenticated) {
          return route.fulfill({
            json: syntheticIdentities["synthetic-token-a"],
          });
        }
        return route.fulfill({
          status: 401,
          json: { error: "synthetic isolation" },
        });
      },
    );
    if (authenticated) {
      await page.addInitScript(() => {
        localStorage.setItem("site_token", "synthetic-token-a");
      });
    }
    for (const viewport of [
      { width: 390, height: 844, theme: "dark" },
      { width: 320, height: 650, theme: "light" },
      { width: 768, height: 800, theme: "dark" },
    ] as const) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.emulateMedia({
        colorScheme: viewport.theme,
        reducedMotion: "no-preference",
      });
      await page.goto(authenticated ? "/submit" : "/guide");
      if (authenticated)
        await expect(page.locator(".account-menu > summary")).toBeVisible();
      const trigger = page.getByRole("button", { name: "打开导航菜单" });
      await trigger.click();
      const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
      await expect(navigation).toHaveCSS("opacity", "1");
      const links = navigation.getByRole("link");
      await expect(
        navigation.locator(".site-navigation__index-label"),
      ).toBeVisible();
      await expect(
        navigation.locator(".site-navigation__index-label"),
      ).toHaveText("十五班史记 · 卷目INDEX");
      await expect(
        navigation.locator(".site-navigation__index-number"),
      ).toHaveText(["壹", "贰", "叁", "肆", "伍"]);
      await expect(
        navigation.locator(".site-navigation__index-signature"),
      ).toContainText("壹拾伍班班史编纂委员会");
      const labels = navigation.locator(".site-navigation__link-label");
      await expect(labels).toHaveText([
        "首页",
        "公告",
        "提交草稿",
        "编纂宪章",
        "指南",
      ]);
      await expect(
        links.filter({ hasText: authenticated ? "提交草稿" : "指南" }),
      ).toHaveAttribute("aria-current", "page");
      const geometry = await navigation.evaluate((nav) => {
        const box = (element: Element) => {
          const r = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            color: style.color,
            background: style.backgroundColor,
            font: Number.parseFloat(style.fontSize),
            letterSpacing: style.letterSpacing,
          };
        };
        const style = getComputedStyle(nav);
        const navRect = nav.getBoundingClientRect();
        return {
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          headerBottom: document
            .querySelector(".site-header__inner")!
            .getBoundingClientRect().bottom,
          navTop: navRect.top,
          navBottom: navRect.bottom,
          top: navRect.top + Number.parseFloat(style.paddingTop),
          bottom: navRect.bottom - Number.parseFloat(style.paddingBottom),
          navWidth: navRect.width,
          docWidth: document.documentElement.scrollWidth,
          transition: style.transitionProperty,
          duration: Number.parseFloat(style.transitionDuration),
          title: box(nav.querySelector(".site-navigation__index-label")!),
          footer: box(nav.querySelector(".site-navigation__index-signature")!),
          labels: Array.from(
            nav.querySelectorAll(".site-navigation__link-label"),
            box,
          ),
          numbers: Array.from(
            nav.querySelectorAll(".site-navigation__index-number"),
            box,
          ),
          arrows: Array.from(
            nav.querySelectorAll(".site-navigation__index-arrow"),
            box,
          ),
          links: Array.from(nav.querySelectorAll("a"), box),
        };
      });
      expect(geometry.navWidth).toBe(viewport.width);
      expect(
        Math.abs(geometry.navTop - geometry.headerBottom),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(geometry.navBottom - geometry.viewportHeight),
      ).toBeLessThanOrEqual(1);
      expect(geometry.docWidth).toBeLessThanOrEqual(viewport.width);
      expect(geometry.transition).toContain("opacity");
      expect(geometry.duration).toBeGreaterThan(0);
      const rowHeight = geometry.links[0].height;
      expect(rowHeight).toBeGreaterThanOrEqual(44);
      expect(Math.abs(geometry.title.y - geometry.top)).toBeLessThanOrEqual(1);
      expect(
        geometry.links[0].y - geometry.title.y - geometry.title.height,
      ).toBeLessThanOrEqual(24);
      expect(geometry.footer.y).toBeGreaterThanOrEqual(
        geometry.links[4].y + rowHeight,
      );
      expect(geometry.footer.y + geometry.footer.height).toBeLessThanOrEqual(
        geometry.bottom + 1,
      );
      for (const [index, link] of geometry.links.entries()) {
        expect(Math.abs(link.x - geometry.title.x)).toBeLessThanOrEqual(1);
        expect(
          Math.abs(geometry.labels[index].x - geometry.labels[0].x),
        ).toBeLessThanOrEqual(1);
        expect(geometry.numbers[index].x).toBeLessThan(
          geometry.labels[index].x,
        );
        expect(geometry.labels[index].x).toBeLessThan(
          geometry.viewportWidth / 2,
        );
        expect(geometry.arrows[index].x).toBeGreaterThan(
          geometry.labels[index].x + geometry.labels[index].width,
        );
        expect(
          geometry.arrows[index].x + geometry.arrows[index].width,
        ).toBeLessThanOrEqual(link.x + link.width + 1);
        expect(link.width).toBeGreaterThan(viewport.width / 2);
        expect(Math.abs(link.height - rowHeight)).toBeLessThanOrEqual(1);
        expect(
          Math.abs(link.y - (geometry.links[0].y + index * rowHeight)),
        ).toBeLessThanOrEqual(1);
        expect(link.font).toBeGreaterThanOrEqual(28);
        expect(["normal", "0px"]).toContain(link.letterSpacing);
        expect(link.background).toBe("rgba(0, 0, 0, 0)");
        const activeIndex = authenticated ? 2 : 4;
        expect(link.color).toBe(
          index === activeIndex
            ? viewport.theme === "dark"
              ? "rgb(240, 156, 138)"
              : "rgb(148, 62, 52)"
            : geometry.links[0].color,
        );
      }
      await page.screenshot({
        path: testInfo.outputPath(
          `editorial-index-${viewport.width}-${viewport.theme}.png`,
        ),
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(navigation).toHaveCSS("transition-property", "none");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.press("Enter");
      const active = navigation.locator('[aria-current="page"]');
      await expect(active).toBeFocused();
      expect(
        await active.evaluate(
          (el) =>
            el.matches(":focus-visible") &&
            getComputedStyle(el).outlineStyle !== "none",
        ),
      ).toBe(true);
      await page.keyboard.press("Escape");
    }
    // A short viewport can scroll the group without hiding the first or last item.
    await page.setViewportSize({ width: 667, height: 240 });
    await page.goto(authenticated ? "/submit" : "/guide");
    await page.getByRole("button", { name: "打开导航菜单" }).click();
    const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
    const links = navigation.getByRole("link");
    expect(
      await navigation.evaluate((nav) => nav.scrollHeight > nav.clientHeight),
    ).toBe(true);
    await links.first().scrollIntoViewIfNeeded();
    await expect(links.first()).toBeInViewport({ ratio: 0.8 });
    expect(
      await links
        .first()
        .evaluate(
          (link) =>
            link.getBoundingClientRect().top >=
            document
              .querySelector(".site-header__inner")!
              .getBoundingClientRect().bottom -
              1,
        ),
    ).toBe(true);
    await links.last().scrollIntoViewIfNeeded();
    await expect(links.last()).toBeInViewport({ ratio: 0.8 });
    await page.keyboard.press("Escape");
  });
}
