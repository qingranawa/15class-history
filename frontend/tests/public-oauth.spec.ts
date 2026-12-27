import { expect, test, type Page } from "@playwright/test";

const token = "synthetic-agent-browser-session";
const id = "a".repeat(64);
const consentPath = "/api/mcp/public/consent/" + id;
const requestPath = "/authorize-agent?request=" + id;
const grantId = "00000000-0000-4000-8000-000000000000";

async function fixture(page: Page, signedIn: boolean) {
  if (signedIn)
    await page.addInitScript(
      (value) => localStorage.setItem("site_token", value),
      token,
    );
  const decisions: boolean[] = [];
  let revoked = false;
  await page.route("https://client.invalid/**", (route) =>
    route.fulfill({ body: "synthetic callback" }),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 1,
            username: "synthetic_agent_user",
            role: "user",
            accessLevel: 0,
            rosterVerified: false,
          },
        });
      if (path === "/api/auth/login")
        return route.fulfill({
          json: {
            token,
            user: {
              id: 1,
              username: "synthetic_agent_user",
              role: "user",
              accessLevel: 0,
              rosterVerified: false,
            },
          },
        });
      if (path === consentPath) {
        expect(req.headers().authorization).toBe("Bearer " + token);
        if (req.method() === "GET")
          return route.fulfill({
            json: {
              client_name: "Synthetic Agent",
              scope: "history:guide",
              expires_at: Math.floor(Date.now() / 1000) + 600,
              redirect_origin: "https://client.invalid",
            },
          });
        decisions.push(req.postDataJSON().approve);
        const suffix = decisions.at(-1)
          ? "code=" + "b".repeat(64)
          : "error=access_denied";
        return route.fulfill({
          json: {
            redirect:
              "https://client.invalid/callback?" + suffix + "&state=synthetic",
          },
        });
      }
      if (path === "/api/mcp/public/grants")
        return route.fulfill({
          json: {
            enabled: true,
            grants: [
              {
                id: grantId,
                client_name: "Synthetic Agent",
                scope: "history:guide",
                created_at: Math.floor(Date.now() / 1000),
                updated_at: Math.floor(Date.now() / 1000),
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                revoked,
                client_available: true,
              },
            ],
          },
        });
      if (
        path === "/api/mcp/public/grants/" + grantId &&
        req.method() === "DELETE"
      ) {
        revoked = true;
        return route.fulfill({ json: { revoked: true } });
      }
      return route.fulfill({ json: [] });
    },
  );
  return { decisions };
}
test("login deep link returns to the explicit Agent consent before any authorization", async ({
  page,
}) => {
  const { decisions } = await fixture(page, false);
  await page.goto(requestPath);
  await page.getByRole("link", { name: "登录班史网站" }).click();
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await page.getByLabel("用户名", { exact: true }).fill("synthetic_agent_user");
  await page.getByLabel("密码", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/authorize-agent\?request=/);
  await expect(
    page.getByText("Synthetic Agent", { exact: true }),
  ).toBeVisible();
  expect(decisions).toEqual([]);
  await page.getByRole("button", { name: "同意并连接" }).click();
  await expect(page).toHaveURL(/https:\/\/client.invalid\/callback\?code=/);
  expect(decisions).toEqual([true]);
});
test("consent is usable on mobile and explicit denial returns only an error", async ({
  page,
}, testInfo) => {
  const { decisions } = await fixture(page, true);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(requestPath);
  await expect(
    page.getByText("Synthetic Agent", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "拒绝授权" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.screenshot({
    path: testInfo.outputPath("mobile-consent.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("desktop-consent.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: testInfo.outputPath("desktop-dark-consent.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({
    path: testInfo.outputPath("mobile-dark-consent.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "拒绝授权" }).click();
  await expect(page).toHaveURL(
    /https:\/\/client.invalid\/callback\?error=access_denied/,
  );
  expect(decisions).toEqual([false]);
});
test("Account displays and revokes its public Agent grants separately", async ({
  page,
}, testInfo) => {
  await fixture(page, true);
  await page.goto("/account");
  const panel = page.getByRole("region", { name: "公开智能体授权" });
  await expect(panel.getByText("Synthetic Agent")).toBeVisible();
  await panel.getByRole("button", { name: "撤销授权" }).click();
  await panel.getByRole("button", { name: "取消" }).click();
  await expect(panel.getByText("已授权", { exact: true })).toBeVisible();
  await panel.screenshot({
    path: testInfo.outputPath("account-management.png"),
  });
  await panel.getByRole("button", { name: "撤销授权" }).click();
  await panel.getByRole("button", { name: "确认撤销" }).click();
  await expect(panel.getByText("已撤销", { exact: true })).toBeVisible();
  await expect(panel.getByText("授权已撤销；旧令牌不再有效。")).toBeVisible();
});

test("Account distinguishes enabled empty registry, disabled registry and unavailable service", async ({
  page,
}) => {
  await fixture(page, true);
  let enabled = true,
    disabledService = false;
  await page.route("**/api/mcp/public/grants", (route) =>
    disabledService
      ? route.fulfill({
          status: 503,
          json: { error: "public_oauth_not_configured" },
        })
      : route.fulfill({ json: { enabled, grants: [] } }),
  );
  await page.goto("/account");
  const region = page.getByRole("region", { name: "公开智能体授权" });
  await expect(region.getByText("暂无公开插件授权。")).toBeVisible();
  await expect(region.getByText(/暂无登记客户端/)).toHaveCount(0);
  enabled = false;
  await page.reload();
  await expect(
    region.getByText(/暂无登记客户端，暂不能新建连接/),
  ).toBeVisible();
  disabledService = true;
  await page.reload();
  await expect(region.getByText("公开插件尚未启用。")).toBeVisible();
});

test("the alternate origin offers canonical account login without sending an OAuth grants request", async ({
  page,
  baseURL,
}) => {
  // The alternate production host is emulated entirely through the local
  // candidate server. Never navigate or send an actual production request.
  expect(baseURL).toBeTruthy();
  await page.routeWebSocket("wss://history.qing-ran.cn/**", (ws) => ws.close());
  await page.route("https://history.qing-ran.cn/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/")) return route.fallback();
    const local = new URL(url.pathname + url.search, baseURL);
    const headers = { ...route.request().headers(), host: local.host };
    const response = await route.fetch({
      url: local.href,
      headers,
      maxRedirects: 0,
    });
    await route.fulfill({ response });
  });
  await fixture(page, true);
  let calls = 0;
  await page.route("**/api/mcp/public/grants", async (route) => {
    calls++;
    return route.fulfill({ json: { enabled: true, grants: [] } });
  });
  await page.goto("https://history.qing-ran.cn/account");
  const region = page.getByRole("region", { name: "公开智能体授权" });
  await expect(
    region.getByRole("link", { name: "前往官方主站账户设置" }),
  ).toHaveAttribute("href", "https://history.qingran.vip/account");
  expect(calls).toBe(0);
});

test("public installation instructions are discoverable without logging in or requesting personal data", async ({
  page,
}) => {
  let publicDataCalls = 0;
  await page.route("**/api/mcp/public/**", async (route) => {
    publicDataCalls++;
    return route.abort();
  });
  await page.goto("/mcp-connect");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "Agent MCP 接入" }),
  ).toBeVisible();
  await expect(
    page.getByText("https://history.qingran.vip/api/mcp/public", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "查看官方联系方式并申请登记" }),
  ).toHaveAttribute("href", "/contribute");
  expect(publicDataCalls).toBe(0);
});

test("shared lazy account route retains the account and public installation paths with a trailing slash", async ({
  page,
}) => {
  await fixture(page, true);
  await page.goto("/account/");
  await expect(
    page.getByRole("region", { name: "公开智能体授权" }),
  ).toBeVisible();
  await page.goto("/mcp-connect/");
  await expect(
    page.getByRole("heading", { name: "Agent MCP 接入" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
});
