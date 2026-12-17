import { expect, test, type Page } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173";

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

  await expect(page.getByText("当前账户：synthetic-editor-a")).toBeVisible();
  await expect(
    page.getByText("服务端角色：DraftWriter · 权限：班级访问等级 Lv.2"),
  ).toBeVisible();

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
  await expect(page.getByText("当前账户：synthetic-reviewer-b")).toBeVisible();
  await expect(
    page.getByText("服务端角色：Reviewer · 权限：班级访问等级 Lv.3"),
  ).toBeVisible();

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
      const boxes = [...document.querySelectorAll(
        ".site-header a, .site-account-status span, .site-account-status button",
      )].map((element) => element.getBoundingClientRect());
      return {
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overlap: boxes.some((a, i) => boxes.slice(i + 1).some((b) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        )),
      };
    });
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
    expect(dimensions.overlap, `signed-in header at ${viewport.width}px`).toBe(false);
  }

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

test("anonymous first load stays below its frozen limit and defers session boot", async ({
  page,
}) => {
  test.skip(process.env.REACT_TEST_DEV_SERVER === "1", "Requires the Vite build");
  const requested = new Set<string>();
  await page.route((url) => url.origin !== baseURL, (route) => route.abort());
  await page.route((url) => url.origin === baseURL && url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    requested.add(url.pathname);
    if (url.pathname === "/api/config/public") return route.fulfill({ json: { defaultGrade: "八上" } });
    if (url.pathname === "/api/commemorations/today") return route.fulfill({ json: [{
      title: "合成首页纪念日", enabled: true, yearsSince: null, access_level: 0,
    }] });
    if (url.pathname === "/api/records" && url.searchParams.get("status") === "approved") {
      return route.fulfill({ json: [{
        id: 241, type: "zhengshi", grade: "八上", title: "合成首页已批准记录", date: "2026-10-01",
        status: "approved", access_level: 0,
      }] });
    }
    return route.fulfill({ status: 404, json: { error: "unexpected startup request" } });
  });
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
  await expect(page.getByRole("link", { name: "登录", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "合成首页已批准记录：阅读全文" })).toBeVisible();
  await expect(page.getByText("合成首页纪念日", { exact: true })).toBeVisible();
  expect([...requested].sort()).toEqual(["/api/commemorations/today", "/api/config/public", "/api/records"]);
  const loadedJavaScript = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .map((entry) => ({
        name: new URL(entry.name).pathname,
        bytes: (entry as PerformanceResourceTiming).decodedBodySize,
      })),
  );
  expect(loadedJavaScript.length).toBeGreaterThan(0);
  expect(loadedJavaScript.map(({ name }) => name).filter((name) =>
    /session-manager|record-detail-data|archive-people-data|ArchiveStats|PeopleGraph|AdminPage|query-provider|query-client|useQuery|\/client-/.test(name),
  )).toEqual([]);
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
  await expect(page.getByText("当前账户：synthetic-editor-a")).toBeVisible();
  expect(identityRequests).toBe(1);
  const bytes = loadedJavaScript.reduce((sum, script) => sum + script.bytes, 0);
  await test.info().attach("anonymous-startup-byte-count", {
    contentType: "application/json", body: JSON.stringify({ bytes, loadedJavaScript }),
  });
  expect(bytes, `Usable anonymous homepage JS: ${JSON.stringify(loadedJavaScript)}`).toBeLessThanOrEqual(344_553);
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
    const identity = syntheticIdentities[token as keyof typeof syntheticIdentities];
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
  test(`scope follows ${link} and browser history from ${path}`, async ({ page }) => {
    await seedScopedSessions(page);
    const admin = path.includes("editorial.html")
      ? page.getByText("当前账户：synthetic-editor-a", { exact: true })
      : page.getByText(/^synthetic-editor-a · /);
    const site = page.getByText("当前账户：synthetic-reviewer-b");
    await page.goto(baseURL + path);
    await expect(admin).toBeVisible();

    await page.getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(baseURL + "/");
    await expect(site).toBeVisible();
    await expect(admin).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(baseURL + path);
    await expect(admin).toBeVisible();
    await expect(site).toHaveCount(0);
    await page.goForward();
    await expect(site).toBeVisible();
    await expect(admin).toHaveCount(0);
  });
}

test("pending admin revoke cannot block or sign out the site account", async ({ page }) => {
  await seedScopedSessions(page);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<string | undefined>();
  const completed = Promise.withResolvers<void>();
  await page.route("**/api/auth/revoke-session", async (route) => {
    started.resolve(route.request().headers().authorization);
    await release.promise;
    await route.fulfill({ status: 401, json: { error: "expired" } }).catch(() => undefined);
    completed.resolve();
  });
  try {
    await page.goto(baseURL + "/admin.html");
    await page.getByRole("button", { name: "退出管理" }).click();
    expect(await started.promise).toBe("Bearer synthetic-token-a");
    await expect(page.getByRole("button", { name: "登入管理系统" })).toBeVisible();
    await expect(page.getByText("synthetic-editor-a")).toHaveCount(0);
    await page.getByRole("link", { name: "← 返回班史", exact: true }).click();
    await expect(page.getByText("当前账户：synthetic-reviewer-b")).toBeVisible();
    await expect(page.getByRole("button", { name: "退出登录" })).toBeEnabled();
    release.resolve();
    await completed.promise;
    await expect(page.getByText("当前账户：synthetic-reviewer-b")).toBeVisible();
    expect(await page.evaluate(() => [
      localStorage.getItem("admin_token"),
      localStorage.getItem("site_token"),
    ])).toEqual([null, "synthetic-token-b"]);
    await page.goBack();
    await expect(page.getByRole("button", { name: "登入管理系统" })).toBeVisible();
    await expect(page.getByText("synthetic-reviewer-b")).toHaveCount(0);
  } finally {
    release.resolve();
  }
});
