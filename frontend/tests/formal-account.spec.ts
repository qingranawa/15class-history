import { expect, test, type Page } from "@playwright/test";

const siteToken = "synthetic-account-suite-site";
const adminToken = "synthetic-account-suite-admin";

async function seed(page: Page, signedIn = false) {
  await page.addInitScript(
    ({ site, admin }) => {
      if (site) localStorage.setItem("site_token", site);
      localStorage.setItem("admin_token", admin);
    },
    { site: signedIn ? siteToken : "", admin: adminToken },
  );
}

test("/account is canonical and legacy account URLs redirect while preserving query and fragment", async ({
  page,
}) => {
  let credentialRequests = 0;
  await page.route(
    (url) => url.pathname === "/api/plugin-credentials",
    async (route) => {
      credentialRequests++;
      return route.fulfill({ status: 401, json: { error: "signed out" } });
    },
  );
  for (const path of [
    "/account",
    "/account.html?source=old#profile",
    "/history/account.html?source=history#profile",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "账户" })).toBeVisible();
    await expect(
      page.getByRole("region", { name: "连接班史 MCP" }),
    ).toHaveCount(0);
    const url = new URL(page.url());
    expect(url.pathname).toBe("/account");
    if (path.includes("account.html")) {
      expect(url.searchParams.get("source")).toBe(
        path.startsWith("/account.html") ? "old" : "history",
      );
      expect(url.hash).toBe("#profile");
    }
    expect(
      await page
        .locator("a[href]")
        .evaluateAll((links) =>
          links.map((link) => (link as HTMLAnchorElement).getAttribute("href")),
        ),
    ).not.toContain("/account.html");
  }
  expect(credentialRequests).toBe(0);
});

test("legacy login registration uses only public username/password and clears password", async ({
  page,
}) => {
  await seed(page, true);
  const calls: unknown[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      switch (new URL(request.url()).pathname) {
        case "/api/mcp/public/grants":
          expect(request.method()).toBe("GET");
          return route.fulfill({ json: { enabled: true, grants: [] } });
        case "/api/auth/me":
          return route.fulfill({
            status: 200,
            json: {
              id: 71,
              username: "synthetic_existing",
              role: "Chairperson",
              accessLevel: 5,
              rosterVerified: true,
            },
          });
        case "/api/auth/register":
          calls.push({
            method: request.method(),
            authorization: request.headers().authorization ?? null,
            body: request.postDataJSON(),
          });
          return route.fulfill({
            status: 201,
            json: {
              id: 72,
              username: "synthetic_new",
              role: "user",
              message: "注册成功，等待管理员分配权限",
            },
          });
        default:
          return route.abort();
      }
    },
  );
  await page.goto("/history/login.html");
  await page.getByRole("tab", { name: "注册账户", exact: true }).click();
  await page.getByLabel("用户名", { exact: true }).fill("synthetic_new");
  await page.getByLabel("密码", { exact: true }).fill("Synthetic-pass-01");
  await page.getByRole("button", { name: "注册账户" }).click();
  await expect(page.getByText("注册成功，请登录。")).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "登录账户", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("用户名", { exact: true })).toHaveValue(
    "synthetic_new",
  );
  await expect(page.getByLabel("密码", { exact: true })).toHaveValue("");
  expect(calls).toEqual([
    {
      method: "POST",
      authorization: null,
      body: { username: "synthetic_new", password: "Synthetic-pass-01" },
    },
  ]);
  expect(
    await page.evaluate(() => ({
      site: localStorage.getItem("site_token"),
      admin: localStorage.getItem("admin_token"),
    })),
  ).toEqual({ site: siteToken, admin: adminToken });
});

test("class activation is managed from Account, validates exact roster identity, and survives refresh", async ({
  page,
}) => {
  await seed(page, true);
  const synthetic = {
    examNo: "0424251560",
    legalName: "合成验收人物",
  };
  const calls: unknown[] = [];
  let activated = false;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 73,
            username: "synthetic_member",
            role: "user",
            accessLevel: activated ? 1 : 0,
            rosterVerified: activated,
          },
        });
      if (path === "/api/auth/roster/identity")
        return route.fulfill({
          json: {
            rosterVerified: activated,
            rosterIdentity: activated
              ? { examNo: synthetic.examNo, legalName: synthetic.legalName }
              : null,
          },
        });
      if (path === "/api/publications/notices") {
        expect(request.method()).toBe("GET");
        return route.fulfill({
          json: { items: [], total: 0, page: 1, page_size: 20 },
        });
      }
      if (path === "/api/materials" || path === "/api/plugin-credentials")
        return route.fulfill({ json: [] });
      if (path !== "/api/auth/roster/activate") return route.abort();
      const body = request.postDataJSON() as typeof synthetic;
      calls.push({
        method: request.method(),
        authorization: request.headers().authorization ?? null,
        body,
      });
      if (
        body.legalName !== synthetic.legalName ||
        body.examNo !== synthetic.examNo ||
        Object.keys(body).sort().join(",") !== "examNo,legalName"
      ) {
        return route.fulfill({
          status: 400,
          json: { error: "cannot identify roster" },
        });
      }
      activated = true;
      return route.fulfill({
        json: {
          message: "身份激活成功",
          rosterVerified: true,
          rosterIdentity: {
            examNo: synthetic.examNo,
            legalName: synthetic.legalName,
          },
        },
      });
    },
  );
  await page.goto("/account?tab=identity");
  await expect(page.getByText("班级身份：未激活")).toBeVisible();
  await expect(page.getByLabel("一次性激活凭据")).toHaveCount(0);
  const examNoInput = page.getByLabel("考号", { exact: true });
  const syntheticPrefix = synthetic.examNo.slice(0, -2);
  for (const [suffix, valid] of [
    ["00", false],
    ["01", true],
    ["60", true],
    ["61", false],
  ] as const) {
    await examNoInput.fill(syntheticPrefix + suffix);
    expect(
      await examNoInput.evaluate((input: HTMLInputElement) =>
        input.checkValidity(),
      ),
    ).toBe(valid);
  }
  await examNoInput.fill(synthetic.examNo);
  await page.getByLabel("姓名", { exact: true }).fill("不匹配的姓名");
  await page.getByRole("button", { name: "激活班级身份" }).click();
  await expect(page.getByRole("alert")).toContainText("无法完成身份激活");
  await expect(page.getByLabel("姓名", { exact: true })).toHaveValue(
    "不匹配的姓名",
  );
  await expect(page.getByText("班级身份：未激活")).toBeVisible();
  await page.getByLabel("姓名", { exact: true }).fill(synthetic.legalName);
  await page.getByLabel("考号", { exact: true }).fill(synthetic.examNo);
  await page.getByRole("button", { name: "激活班级身份" }).click();
  await expect(page.getByText("已认证", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(synthetic.legalName)).toBeVisible();
  await expect(page.getByText("•••••••560")).toBeVisible();
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({
    method: "POST",
    authorization: "Bearer " + siteToken,
    body: {
      examNo: synthetic.examNo,
      legalName: "不匹配的姓名",
    },
  });
  expect(calls[1]).toMatchObject({
    method: "POST",
    authorization: "Bearer " + siteToken,
    body: synthetic,
  });
  await page.reload();
  await expect(page.getByText("已认证", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(synthetic.legalName)).toBeVisible();
  const storage = await page.evaluate(() => ({
    site: localStorage.getItem("site_token"),
    admin: localStorage.getItem("admin_token"),
    values: Object.values(localStorage).join(" "),
  }));
  expect(storage.site).toBe(siteToken);
  expect(storage.admin).toBe(adminToken);
  for (const value of Object.values(synthetic))
    expect(storage.values).not.toContain(value);
});

test("ExecutiveDeputyChair is shown as committee highest permission at class level 0", async ({
  page,
}) => {
  await seed(page, true);
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 81,
            username: "synthetic_executive",
            role: "ExecutiveDeputyChair",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/config")
        return route.fulfill({
          json: {
            users: 1,
            records: 4,
            materials: 0,
            roles: ["Chairperson", "ExecutiveDeputyChair"],
            defaultGrade: "八上",
            configRevision: 0,
          },
        });
      if (request.method() === "GET") return route.fulfill({ json: [] });
      return route.fulfill({
        status: 403,
        json: { error: "synthetic read only" },
      });
    },
  );
  await page.goto("/account");
  await expect(page.locator(".account-profile-info")).toContainText(
    "委员会最高权限",
  );
  await page.locator(".account-menu > summary").click();
  await expect(page.locator(".account-menu__identity")).toContainText(
    "常务副主任委员",
  );
  await expect(page.locator(".account-menu__identity")).toContainText(
    "委员会最高权限",
  );
  await page.keyboard.press("Escape");
  await page.goto("/admin.html?tab=config");
  await expect(
    page.getByRole("combobox", { name: "首页默认学期" }),
  ).toBeVisible();
});

test("Account controls and shell navigation fit 320px and 390px viewports", async ({
  page,
}) => {
  await seed(page, true);
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 82,
            username: "synthetic_mobile",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/materials" || path === "/api/plugin-credentials")
        return route.fulfill({ json: [] });
      return route.abort();
    },
  );
  await page.goto("/account?tab=identity");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByRole("button", { name: "激活班级身份" }),
    ).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(
      dimensions.scrollWidth,
      `account overflow at ${width}px`,
    ).toBeLessThanOrEqual(dimensions.width);
    const button = await page
      .getByRole("button", { name: "激活班级身份" })
      .boundingBox();
    expect(button?.x ?? 0).toBeGreaterThanOrEqual(0);
    expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual(width);
  }
});

test("password change uses the site credential; wrong current password keeps a valid session", async ({
  page,
}) => {
  await page.addInitScript(
    ({ site, admin }) => {
      if (sessionStorage.getItem("password-fixture-seeded")) return;
      localStorage.setItem("site_token", site);
      localStorage.setItem("admin_token", admin);
      sessionStorage.setItem("password-fixture-seeded", "1");
    },
    { site: siteToken, admin: adminToken },
  );
  let checks = 0;
  const refreshedToken = "synthetic-account-suite-refreshed";
  let passwordChanged = false;
  const calls: unknown[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const authorization = request.headers().authorization ?? null;
      switch (new URL(request.url()).pathname) {
        case "/api/mcp/public/grants":
          expect(request.method()).toBe("GET");
          return route.fulfill({ json: { enabled: true, grants: [] } });
        case "/api/auth/me":
          if (
            authorization !==
            "Bearer " + (passwordChanged ? refreshedToken : siteToken)
          )
            return route.fulfill({ status: 401, json: { error: "未登录" } });
          checks++;
          return route.fulfill({
            json: {
              id: 71,
              username: "synthetic_existing",
              role: "user",
              accessLevel: 1,
              rosterVerified: true,
            },
          });
        case "/api/materials":
        case "/api/plugin-credentials":
          return route.fulfill({ json: [] });
        case "/api/biographies/me":
          return route.fulfill({ json: null });
        case "/api/auth/roster/identity":
          return route.fulfill({
            json: {
              rosterIdentity: { legalName: "合成姓名", examNo: "0000000560" },
            },
          });
        case "/api/auth/password":
          calls.push({
            method: request.method(),
            authorization,
            body: request.postDataJSON(),
          });
          if (calls.length === 1)
            return route.fulfill({
              status: 401,
              json: { error: "当前密码错误" },
            });
          passwordChanged = true;
          return route.fulfill({
            json: { message: "密码修改成功", token: refreshedToken },
          });
        default:
          return route.abort();
      }
    },
  );
  await page.goto("/history/account.html");
  await expect(page).toHaveURL("/account");
  await page.getByRole("link", { name: "班级身份", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "创建本人列传" }),
  ).toHaveAttribute("href", "/editorial?tab=biography&own=1");
  await page.getByRole("link", { name: "账户安全", exact: true }).click();
  await page.getByRole("button", { name: "修改密码" }).click();
  const passwordForm = page.getByRole("dialog", { name: "修改密码" });
  await expect(
    passwordForm.getByRole("button", { name: "保存新密码" }),
  ).toBeDisabled();
  async function attempt(currentPassword: string) {
    await passwordForm
      .getByLabel("当前密码", { exact: true })
      .fill(currentPassword);
    await passwordForm
      .getByLabel("新密码", { exact: true })
      .fill("Synthetic-password-new");
    await passwordForm
      .getByLabel("确认新密码", { exact: true })
      .fill("Synthetic-password-new");
    await passwordForm.getByRole("button", { name: "保存新密码" }).click();
  }
  await attempt("Synthetic-wrong-current");
  await expect(passwordForm.getByRole("alert")).toContainText("当前密码错误");
  await expect(
    passwordForm.getByLabel("当前密码", { exact: true }),
  ).toHaveValue("Synthetic-wrong-current");
  await expect(passwordForm.getByLabel("新密码", { exact: true })).toHaveValue(
    "Synthetic-password-new",
  );
  expect(checks).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => localStorage.getItem("site_token"))).toBe(
    siteToken,
  );
  await attempt("Synthetic-correct-current");
  await expect(
    page.getByRole("status").filter({ hasText: "密码已更新。" }),
  ).toBeVisible();
  await expect(passwordForm).toHaveCount(0);

  expect(calls).toEqual(
    ["Synthetic-wrong-current", "Synthetic-correct-current"].map(
      (currentPassword) => ({
        method: "PUT",
        authorization: "Bearer " + siteToken,
        body: { currentPassword, newPassword: "Synthetic-password-new" },
      }),
    ),
  );
  expect(
    await page.evaluate(() => ({
      site: localStorage.getItem("site_token"),
      admin: localStorage.getItem("admin_token"),
    })),
  ).toEqual({ site: refreshedToken, admin: adminToken });
  await page.reload();
  await expect(
    page.getByText("synthetic_existing", { exact: true }).first(),
  ).toBeVisible();
});

for (const loginPath of ["/login.html", "/history/login.html"]) {
  test(`login at ${loginPath} does not preload other legacy pages and keeps its return URL`, async ({
    page,
    baseURL,
  }) => {
    test.skip(
      process.env.REACT_TEST_DEV_SERVER === "1",
      "Requires the packaged browser entry",
    );
    await seed(page, true);
    if (!baseURL) throw new Error("Playwright baseURL is required");
    const origin = new URL(baseURL).origin;
    const scripts = new Set<string>();
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === origin && url.pathname.endsWith(".js"))
        scripts.add(url.pathname);
    });
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      (route) => {
        const request = route.request();
        if (
          request.method() !== "GET" ||
          new URL(request.url()).pathname !== "/api/auth/me" ||
          request.headers().authorization !== "Bearer " + siteToken
        )
          return route.abort();
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_existing",
            role: "user",
            accessLevel: 1,
            rosterVerified: true,
          },
        });
      },
    );
    const returnPath = "/history/index.html?view=waishi";
    await page.goto(loginPath + "?redirect=" + encodeURIComponent(returnPath));
    await expect(
      page.getByRole("heading", { name: "15班史记", level: 1 }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/login");
    await expect(page.getByRole("link", { name: "继续访问" })).toHaveAttribute(
      "href",
      returnPath,
    );
    expect(
      [...scripts].some((path) => /^\/assets\/LoginPage-/.test(path)),
    ).toBe(true);
    expect(
      [...scripts].some((path) =>
        /^\/assets\/(?:InformationPage|AccountPage|AdminPage|EditorialEntry|ArchiveHome|PrinciplePage)-/.test(
          path,
        ),
      ),
    ).toBe(false);
  });
}

test("login retains the destination of a canonical account entry", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/login" && request.method() === "POST") {
        expect(request.headers().authorization).toBeUndefined();
        return route.fulfill({ json: { token: siteToken, user: { id: 71 } } });
      }
      if (
        path === "/api/auth/me" &&
        request.method() === "GET" &&
        request.headers().authorization === "Bearer " + siteToken
      ) {
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_existing",
            role: "user",
            accessLevel: 1,
            rosterVerified: true,
          },
        });
      }
      return route.abort();
    },
  );

  const target = "/guide?source=account#search";
  await page.goto("/login?redirect=" + encodeURIComponent(target));
  await page.getByLabel("用户名", { exact: true }).fill("synthetic_existing");
  await page.getByLabel("密码", { exact: true }).fill("Synthetic-pass-01");
  await Promise.all([
    page.waitForURL((url) => url.pathname + url.search + url.hash === target, {
      waitUntil: "commit",
    }),
    page.getByRole("button", { name: "登录账户", exact: true }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "新手指南" })).toBeVisible();
});

test("failed site sign-in neither installs a session nor retains the password", async ({
  page,
}) => {
  let loginAttempts = 0;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const request = route.request();
      if (
        new URL(request.url()).pathname !== "/api/auth/login" ||
        request.method() !== "POST"
      ) {
        return route.abort();
      }
      loginAttempts++;
      return route.fulfill({
        status: 401,
        json: { error: "synthetic-service-detail" },
      });
    },
  );

  await page.goto("/login?redirect=%2Faccount");
  const username = page.getByLabel("用户名", { exact: true });
  const password = page.getByLabel("密码", { exact: true });
  await username.fill("synthetic_wrong_password_user");
  await password.fill("Synthetic-wrong-password");
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("用户名或密码错误");
  await expect(page.getByRole("alert")).toContainText("旧版共享密码");
  await expect(page.getByText("synthetic-service-detail")).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.pathname === "/login");
  await expect(username).toHaveValue("synthetic_wrong_password_user");
  await expect(password).toHaveValue("");
  expect(
    await page.evaluate(() => ({
      token: localStorage.getItem("site_token"),
      legacyUser: localStorage.getItem("site_user"),
      legacyAuth: "siteAuth" in window,
    })),
  ).toEqual({ token: null, legacyUser: null, legacyAuth: false });
  expect(loginAttempts).toBe(1);
});

test("MCP device linking requires explicit website confirmation and never sends private device credentials", async ({
  page,
}) => {
  await seed(page, true);
  const code = "ab".repeat(16);
  const calls: unknown[] = [];
  const id = "12345678-1234-4434-8234-123456789abc";
  let revokedAt: number | null = null;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_mcp",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/auth/roster/identity")
        return route.fulfill({
          json: { rosterVerified: false, rosterIdentity: null },
        });
      if (path === "/api/materials") return route.fulfill({ json: [] });
      if (path === "/api/plugin-credentials")
        return route.fulfill({
          json: [
            {
              id,
              scopes: '["identity:read"]',
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              revoked_at: revokedAt,
            },
          ],
        });
      if (path === "/api/plugin-credentials/" + id) {
        revokedAt = Math.floor(Date.now() / 1000);
        calls.push({
          method: req.method(),
          authorization: req.headers().authorization,
        });
        return route.fulfill({ json: { id, revoked: true } });
      }
      if (path === "/api/mcp/device/" + code) {
        if (req.method() === "GET")
          return route.fulfill({
            json: {
              scopes: ["identity:read", "roster:read"],
              expires_at: Math.floor(Date.now() / 1000) + 600,
              credential_ttl: 3600,
            },
          });
        calls.push({
          method: req.method(),
          authorization: req.headers().authorization,
          body: req.postDataJSON(),
        });
        return route.fulfill({ json: { approved: true } });
      }
      return route.abort();
    },
  );
  await page.goto("/account?mcp_link=" + code);
  await expect(
    page.getByRole("heading", { name: "连接班史 MCP" }),
  ).toBeVisible();
  const requestPanel = page.getByRole("region", { name: "连接申请" });
  await expect(
    requestPanel.getByText("查看名册摘要", { exact: true }),
  ).toBeVisible();
  await requestPanel.getByText("查看权限标识", { exact: true }).click();
  await expect(
    requestPanel.getByText("roster:read", { exact: true }),
  ).toBeVisible();
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "确认授权当前账户" }).click();
  await expect(
    page.getByText("已确认。请返回 ChatGPT 完成连接。"),
  ).toBeVisible();
  expect(calls).toEqual([
    {
      method: "POST",
      authorization: "Bearer " + siteToken,
      body: { approve: true },
    },
  ]);
  await page.goto("/account?mcp_link=manage");
  await page.getByRole("button", { name: /撤销连接，凭证/ }).click();
  await expect(
    page.getByRole("dialog", { name: "撤销此连接？" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  expect(calls).toHaveLength(1);
  await page.getByRole("button", { name: /撤销连接，凭证/ }).click();
  await page.getByRole("button", { name: "确认撤销" }).click();
  await expect(
    page.getByText("连接已撤销。该凭证不能再访问班史 MCP。"),
  ).toBeVisible();
  await expect(
    page.getByText("暂无有效连接。你可以在 ChatGPT 发起新的配对。"),
  ).toBeVisible();
  expect(calls.at(-1)).toEqual({
    method: "DELETE",
    authorization: "Bearer " + siteToken,
  });
});

test("MCP management distinguishes existing credentials, keeps history, and handles failed revoke without mutation", async ({
  page,
}) => {
  await seed(page, true);
  await page.setViewportSize({ width: 320, height: 790 });
  const calls: string[] = [];
  const now = Math.floor(Date.now() / 1000);
  const active = "12345678-1234-4434-8234-123456789abc";
  const expired = "12345678-1234-4434-8234-123456789def";
  let rejectList = true;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_long_mcp_account",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/auth/roster/identity")
        return route.fulfill({ json: { rosterIdentity: null } });
      if (path === "/api/materials") return route.fulfill({ json: [] });
      if (path === "/api/plugin-credentials") {
        if (rejectList)
          return route.fulfill({
            status: 503,
            json: { error: "synthetic failure" },
          });
        return route.fulfill({
          json: [
            {
              id: active,
              scopes: '["identity:read","records:read"]',
              created_at: now - 100,
              expires_at: now + 600,
              revoked_at: null,
            },
            {
              id: expired,
              scopes: '["identity:read"]',
              created_at: now - 2000,
              expires_at: now - 1,
              revoked_at: null,
            },
          ],
        });
      }
      if (path.startsWith("/api/plugin-credentials/")) {
        expect(req.method()).toBe("DELETE");
        expect(req.headers().authorization).toBe("Bearer " + siteToken);
        calls.push(path);
        return route.fulfill({
          status: 503,
          json: { error: "synthetic revoke failure" },
        });
      }
      return route.abort();
    },
  );
  await page.goto("/account?tab=apps");
  await expect(page).toHaveURL("/account?tab=apps");
  const panel = page.getByRole("region", { name: "连接班史 MCP" });
  await expect(
    panel.getByText("凭证列表读取失败", { exact: true }),
  ).toBeVisible();
  rejectList = false;
  await panel.getByRole("button", { name: "重试", exact: true }).click();
  const current = panel.getByRole("list", { name: "有效凭证" });
  await expect(current.getByText("凭证 · 56789abc")).toBeVisible();
  const expand = current.getByText("授权范围 · 2 项");
  await expand.focus();
  await page.keyboard.press("Enter");
  await expect(current.getByText("读取史事", { exact: true })).toBeVisible();
  await current.getByText("查看权限标识", { exact: true }).click();
  await expect(
    current.getByText("records:read", { exact: true }),
  ).toBeVisible();
  await panel.getByText("历史凭证 · 1 项").click();
  const history = panel.getByRole("list", { name: "历史凭证" });
  await expect(history.getByText("已过期", { exact: true })).toBeVisible();
  await expect(history.getByRole("button", { name: /撤销连接/ })).toHaveCount(
    0,
  );
  const action = current.getByRole("button", {
    name: "撤销连接，凭证 56789abc",
  });
  await expect(action).toBeVisible();
  await action.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "撤销此连接？" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(action).toBeFocused();
  expect(calls).toEqual([]);
  await action.click();
  await dialog.getByRole("button", { name: "确认撤销" }).click();
  await expect(dialog.getByRole("alert")).toContainText("撤销失败");
  expect(calls).toEqual(["/api/plugin-credentials/" + active]);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(current.getByText("凭证 · 56789abc")).toBeVisible();
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
});

test("MCP approval rejects expired or malformed requests, shows unknown scopes, respects server rejection", async ({
  page,
}) => {
  await seed(page, true);
  const calls: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_mcp",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/auth/roster/identity")
        return route.fulfill({ json: { rosterIdentity: null } });
      if (path === "/api/materials" || path === "/api/plugin-credentials")
        return route.fulfill({ json: [] });
      if (path.startsWith("/api/mcp/device/")) {
        if (req.method() !== "GET") {
          calls.push(req.method());
          expect(req.postDataJSON()).toEqual({ approve: true });
          return route.fulfill({
            status: 403,
            json: { error: "invalid scope" },
          });
        }
        if (path.endsWith("cd".repeat(16))) {
          return route.fulfill({
            json: {
              scopes: ["identity:read", "future:example", "constructor"],
              expires_at: Math.floor(Date.now() / 1000) + 600,
              credential_ttl: 3600,
            },
          });
        }
        return route.fulfill({
          json: {
            scopes: ["identity:read"],
            expires_at: Math.floor(Date.now() / 1000) - 1,
            credential_ttl: 3600,
          },
        });
      }
      return route.abort();
    },
  );
  for (const code of ["ab".repeat(16), "malformed"]) {
    await page.goto("/account?mcp_link=" + code);
    const panel = page.getByRole("region", { name: "连接班史 MCP" });
    await expect(panel.getByRole("alert")).toContainText(
      "连接申请无效、过期或已使用",
    );
    await expect(
      panel.getByRole("button", { name: "确认授权当前账户" }),
    ).toHaveCount(0);
  }
  expect(calls).toEqual([]);
  await page.goto("/account?mcp_link=" + "cd".repeat(16));
  const panel = page.getByRole("region", { name: "连接班史 MCP" });
  await expect(panel.getByText("查看账户身份", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("future:example", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    panel.getByText("constructor", { exact: true }).first(),
  ).toBeVisible();
  expect(calls).toEqual([]);
  await panel.getByRole("button", { name: "确认授权当前账户" }).click();
  await expect(panel.getByRole("alert")).toContainText("连接确认失败");
  await expect(
    panel.getByText("已确认。请返回 ChatGPT 完成连接。"),
  ).toHaveCount(0);
  expect(calls).toEqual(["POST"]);
});

test("ordinary account exposes MCP management before linking and never automatically authorizes", async ({
  page,
}) => {
  await seed(page, true);
  const methods: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/mcp/public/grants") {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { enabled: true, grants: [] } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 71,
            username: "synthetic_mcp",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/plugin-credentials") {
        methods.push(req.method());
        expect(req.headers().authorization).toBe("Bearer " + siteToken);
        return route.fulfill({ json: [] });
      }
      if (path.startsWith("/api/mcp/device/")) {
        methods.push(req.method());
        return route.abort();
      }
      if (path === "/api/materials") return route.fulfill({ json: [] });
      if (path === "/api/auth/roster/identity")
        return route.fulfill({ json: { rosterIdentity: null } });
      return route.abort();
    },
  );
  await page.goto("/account?tab=apps");
  await expect(page).toHaveURL("/account?tab=apps");
  const panel = page.getByRole("region", { name: "连接班史 MCP" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("尚未连接", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("暂无有效连接。你可以在 ChatGPT 发起新的配对。"),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "确认授权当前账户" }),
  ).toHaveCount(0);
  expect(methods).toEqual(["GET"]);
});
