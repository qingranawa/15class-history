import { expect, test, type BrowserContext } from "@playwright/test";

const origin =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");
const ids = {
  "synthetic-recovery-first": {
    id: 801,
    username: "restore-first",
    role: "Reviewer",
    accessLevel: 3,
    rosterVerified: true,
  },
  "synthetic-recovery-next": {
    id: 802,
    username: "restore-next",
    role: "DraftWriter",
    accessLevel: 2,
    rosterVerified: true,
  },
  "synthetic-recovery-staff": {
    id: 803,
    username: "restore-staff",
    role: "SupervisorGeneral",
    accessLevel: 4,
    rosterVerified: true,
  },
} as const;

async function mockSession(
  context: BrowserContext,
  failure: () => "network" | "expired" | null = () => null,
) {
  const identityRequests: string[] = [];
  await context.addInitScript(() => {
    // Persist only synthetic player tokens; a separate tab should observe the
    // first tab's storage changes instead of replaying an initial value.
    if (localStorage.getItem("synthetic-restoration-ready")) return;
    localStorage.setItem("synthetic-restoration-ready", "1");
    localStorage.setItem("site_token", "synthetic-recovery-first");
    localStorage.setItem("admin_token", "synthetic-recovery-staff");
  });
  await context.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await context.route(
    (url) => url.origin === origin && url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      const bearer =
        route
          .request()
          .headers()
          .authorization?.replace(/^Bearer /, "") ?? "";
      if (url.pathname === "/api/auth/me") {
        identityRequests.push(bearer);
        if (failure() === "network") return route.abort("failed");
        if (failure() === "expired" || !(bearer in ids))
          return route.fulfill({
            status: 401,
            json: { error: "synthetic expired" },
          });
        return route.fulfill({ json: ids[bearer as keyof typeof ids] });
      }
      if (url.pathname === "/api/config/public")
        return route.fulfill({ json: { defaultGrade: "八上" } });
      if (url.pathname === "/api/auth/revoke-session")
        return route.fulfill({ json: { revoked: true } });
      return route.fulfill({ json: [] });
    },
  );
  return identityRequests;
}

test("network interruption is not logout; explicit retry restores only verified identity", async ({
  page,
  context,
}) => {
  let offline = true;
  const requests = await mockSession(context, () =>
    offline ? "network" : null,
  );
  await page.goto(origin);
  const sessionNotice = page.locator(".site-session-notice--compact");
  await sessionNotice.locator("summary").click();
  await expect(sessionNotice.getByRole("alert")).toContainText(
    "网络问题导致登录状态未能确认",
  );
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".account-menu")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("site_token"))).toBe(
    "synthetic-recovery-first",
  );
  expect(requests).toEqual(["synthetic-recovery-first"]);
  offline = false;
  await page.getByRole("button", { name: "重试确认登录" }).click();
  await expect(page.getByLabel("账户菜单：restore-first")).toBeVisible();
  await expect(sessionNotice).toHaveCount(0);
  // Empty control live regions are not session errors. A real remaining
  // announcement with text still fails the recovery assertion.
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(
    0,
  );
  expect(requests).toEqual([
    "synthetic-recovery-first",
    "synthetic-recovery-first",
  ]);
});

test("failed runtime module stays closed and reloading can recover", async ({
  page,
  context,
}) => {
  test.skip(
    process.env.REACT_TEST_DEV_SERVER === "1",
    "Exercises a failed production dynamic script request",
  );
  const requests = await mockSession(context);
  let broken = true;
  await page.route("**/assets/session-manager-*.js", (route) =>
    broken ? route.abort("failed") : route.continue(),
  );
  await page.goto(origin);
  const sessionNotice = page.locator(".site-session-notice--compact");
  await sessionNotice.getByLabel(/会话异常：登录组件未能加载/).click();
  await expect(sessionNotice.getByRole("alert")).toContainText(
    "登录组件未能加载",
  );
  await expect(
    sessionNotice.getByRole("button", { name: "重试确认登录" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toHaveCount(0);
  expect(requests).toEqual([]);
  broken = false;
  await sessionNotice.getByRole("button", { name: "重新载入页面" }).click();
  await expect(page.getByLabel("账户菜单：restore-first")).toBeVisible();
  await expect(sessionNotice).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(
    0,
  );
  expect(requests).toEqual(["synthetic-recovery-first"]);
});

test("same-document account replacement, cross-tab exit and management scope do not mix", async ({
  page,
  context,
}) => {
  const requests = await mockSession(context);
  await page.goto(origin);
  await expect(page.getByLabel("账户菜单：restore-first")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("site_token", "synthetic-recovery-next");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByLabel("账户菜单：restore-next")).toBeVisible();
  await expect(page.getByLabel("账户菜单：restore-first")).toHaveCount(0);
  const other = await context.newPage();
  await other.goto(origin);
  await expect(other.getByLabel("账户菜单：restore-next")).toBeVisible();
  await other.evaluate(() => localStorage.removeItem("site_token"));
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("账户菜单：restore-next")).toHaveCount(0);
  const before = requests.length;
  await page.goto(origin + "/history/admin.html");
  await expect(
    page
      .locator(".admin-sidebar")
      .first()
      .getByText(/^restore-staff ·/),
  ).toBeVisible();
  expect(requests.slice(before)).toEqual(["synthetic-recovery-staff"]);
  await page.getByRole("link", { name: "15班史记", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".admin-sidebar")
      .first()
      .getByText(/^restore-staff ·/),
  ).toHaveCount(0);
  await other.close();
});

test("expiration clears only the current credential and offers login", async ({
  page,
  context,
}) => {
  await mockSession(context, () => "expired");
  await page.goto(origin);
  await page.locator(".site-session-notice--compact > summary").click();
  await expect(page.getByText("登录凭据已失效，请重新登录。")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "重试确认登录" })).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(() => [
      localStorage.getItem("site_token"),
      localStorage.getItem("admin_token"),
    ]),
  ).toEqual([null, "synthetic-recovery-staff"]);
});

test("a sign-in module load failure is actionable before any credential is sent", async ({
  page,
  context,
}) => {
  test.skip(
    process.env.REACT_TEST_DEV_SERVER === "1",
    "Exercises a failed production dynamic script request",
  );
  let loginAttempts = 0;
  let broken = true;
  await context.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await context.route("**/api/auth/login", (route) => {
    loginAttempts++;
    return route.fulfill({ status: 401, json: { error: "synthetic" } });
  });
  await page.route("**/assets/session-manager-*.js", (route) =>
    broken ? route.abort("failed") : route.continue(),
  );
  await page.goto(origin + "/login.html");
  await page.getByLabel("用户名", { exact: true }).fill("restore-first");
  await page.getByLabel("密码", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
  await expect(
    page.getByText("登录组件未能加载。已暂停读取账户资料。"),
  ).toBeVisible();
  expect(loginAttempts).toBe(0);
  expect(
    await page.evaluate(() => localStorage.getItem("site_token")),
  ).toBeNull();
  broken = false;
  await page.getByRole("button", { name: "重新载入页面" }).click();
  await expect(
    page.getByRole("button", { name: "登录账户", exact: true }),
  ).toBeVisible();
  expect(loginAttempts).toBe(0);
});
