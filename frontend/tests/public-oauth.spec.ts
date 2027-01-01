import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";
import worker from "../../worker/src/index.js";

const token = "synthetic-agent-browser-session";
const id = "a".repeat(64);
const consentPath = "/api/mcp/public/consent/" + id;
const requestPath = "/authorize-agent?request=" + id;
const grantId = "00000000-0000-4000-8000-000000000000";

async function fixture(
  page: Page,
  signedIn: boolean,
  dynamicCallback?: { registered: string; displayed: string },
  recentConfirmation: boolean | "late" = false,
) {
  if (signedIn)
    await page.addInitScript(
      (value) => localStorage.setItem("site_token", value),
      token,
    );
  const decisions: boolean[] = [];
  let revoked = false;
  let confirmed = false;
  await page.route("https://client.invalid/**", (route) =>
    route.fulfill({ body: "synthetic callback" }),
  );
  await page.route("http://localhost:8787/**", (route) =>
    route.fulfill({ body: "synthetic native callback" }),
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
      if (recentConfirmation && path === "/api/auth/reauth/start") {
        expect(req.postDataJSON().purpose).toBe("mcp_authorization");
        return route.fulfill({
          json: {
            transactionId: "synthetic-reauth",
            expiresAt: Math.floor(Date.now() / 1000) + 120,
            methods: ["password"],
          },
        });
      }
      if (recentConfirmation && path === "/api/auth/reauth/verify") {
        expect(req.postDataJSON().method).toBe("password");
        return route.fulfill({
          json: {
            status: "requires_factor",
            transactionId: "synthetic-factor",
            expiresAt: Math.floor(Date.now() / 1000) + 120,
            methods: ["totp"],
          },
        });
      }
      if (recentConfirmation && path === "/api/auth/mfa/totp/verify") {
        expect(req.postDataJSON().transactionId).toBe("synthetic-factor");
        confirmed = true;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === consentPath) {
        expect(req.headers().authorization).toBe("Bearer " + token);
        if (req.method() === "GET")
          return route.fulfill({
            json: {
              client_name: "Synthetic Agent",
              scope: "history:guide",
              expires_at: Math.floor(Date.now() / 1000) + 600,
              ...(recentConfirmation === true
                ? { recent_confirmation_required: true }
                : {}),
              redirect_origin: dynamicCallback
                ? new URL(dynamicCallback.registered).origin
                : "https://client.invalid",
              ...(dynamicCallback
                ? {
                    self_registered: true,
                    redirect_uri: dynamicCallback.registered,
                  }
                : {}),
            },
          });
        if (recentConfirmation === "late" && !confirmed)
          return route.fulfill({
            status: 401,
            json: {
              error: "近期身份确认已失效",
              code: "REAUTH_REQUIRED",
              purpose: "mcp_authorization",
            },
          });
        if (recentConfirmation) expect(confirmed).toBe(true);
        decisions.push(req.postDataJSON().approve);
        const suffix = decisions.at(-1)
          ? "code=" + "b".repeat(64)
          : "error=access_denied";
        return route.fulfill({
          json: {
            redirect:
              (dynamicCallback?.displayed ||
                "https://client.invalid/callback") +
              "?" +
              suffix +
              "&state=synthetic",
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
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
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
  await page.goto("/account?tab=apps");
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
  await page.goto("/account?tab=apps");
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
  await page.goto("https://history.qing-ran.cn/account?tab=apps");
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
    page.getByRole("heading", { name: "自助登记客户端" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "登记并获取 Client ID" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "管理已有授权" }),
  ).toHaveAttribute("href", "/account");
  expect(publicDataCalls).toBe(0);
});

test("shared lazy account route retains the account and public installation paths with a trailing slash", async ({
  page,
}) => {
  await fixture(page, true);
  await page.goto("/account/?tab=apps");
  await expect(
    page.getByRole("region", { name: "公开智能体授权" }),
  ).toBeVisible();
  await page.goto("/mcp-connect/");
  await expect(
    page.getByRole("heading", { name: "Agent MCP 接入" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
});

test("self-service registration has an honest result, responsive editorial layout and no site credential", async ({
  page,
}, testInfo) => {
  const endpoint = "https://history.qingran.vip/api/mcp/public/register";
  const callback = "https://synthetic-agent.example.com/callback";
  const clientId = "dcr_" + "d".repeat(64);
  let calls = 0;
  await fixture(page, true);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
  });
  await page.route(endpoint, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "content-type",
        },
      });
    expect(req.method()).toBe("POST");
    expect(req.headers().authorization).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    expect(req.postDataJSON().redirect_uris).toEqual([callback]);
    calls++;
    return route.fulfill({
      status: calls === 1 ? 429 : 201,
      headers: { "Access-Control-Allow-Origin": "*" },
      json:
        calls === 1
          ? { error: "rate_limited" }
          : {
              client_id: clientId,
              redirect_uris: [callback],
              scope: "history:guide",
              token_endpoint_auth_method: "none",
            },
    });
  });
  await page.goto("/mcp-connect");
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        colorScheme,
      );
      await expect(
        page.getByRole("heading", { name: "Agent MCP 接入" }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: testInfo.outputPath(`mcp-connect-${width}-${colorScheme}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "复制地址" }).click();
  await expect(page.getByText("已复制", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "自动登记（DCR）" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "手工登记（Client ID）" }),
  ).toBeVisible();
  const callbackField = page.getByLabel("客户端回调地址");
  await page.getByRole("button", { name: "填写登记表单" }).click();
  await expect(callbackField).toBeFocused();
  await callbackField.fill("https://history.qingran.vip/callback");
  await expect(callbackField).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "登记并获取 Client ID" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "回调须为固定公开 HTTPS 或本机 HTTP 回环",
  );
  expect(calls).toBe(0);
  await callbackField.fill(callback);
  await expect(callbackField).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "登记并获取 Client ID" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "登记暂达上限，请稍后重试。",
  );
  await expect(page.getByLabel("客户端回调地址")).toHaveValue(callback);
  await page.getByRole("button", { name: "登记并获取 Client ID" }).click();
  await expect(page.getByText("登记完成 · 尚未授权")).toBeVisible();
  await expect(page.getByText(clientId, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "复制 Client ID" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "复制回调地址" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "复制权限范围" }),
  ).toBeVisible();
  expect(calls).toBe(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("mcp-connect-result-mobile-dark.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("self-registered consent identifies the unverified callback and blocks a different same-origin path", async ({
  page,
}) => {
  const callback = "https://client.invalid/callback";
  const { decisions } = await fixture(page, true, {
    registered: callback,
    displayed: "https://client.invalid/wrong",
  });
  await page.goto(requestPath);
  await expect(page.getByText("自助登记客户端 · 身份未经核验")).toBeVisible();
  await expect(page.getByText(callback, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "同意并连接" }).click();
  await expect(page.getByRole("alert")).toContainText("未能完成授权");
  expect(decisions).toEqual([true]);
  await expect(page).toHaveURL(/\/authorize-agent\?request=/);
});

test("真实 Worker D1 自助登记允许精确 native 回环且拒绝普通 HTTP", async ({
  page,
}, testInfo) => {
  const DB = new IsolatedD1();
  DB.database.exec(
    readFileSync(new URL("../../worker/schema.sql", import.meta.url), "utf8"),
  );
  const env = {
    DB,
    PUBLIC_MCP_ISSUER: "https://history.qingran.vip",
    PUBLIC_MCP_CLIENTS: "[]",
    PUBLIC_MCP_DCR_ENABLED: "true",
    JWT_SECRET: "synthetic-loopback-only",
  };
  const registrations: string[] = [];
  const native = "http://localhost:8787/callback";
  const malicious = "http://localhost.evil:8787/callback";
  try {
    await page.route(
      "https://history.qingran.vip/api/mcp/public/register",
      async (route) => {
        const req = route.request();
        if (req.method() === "POST") {
          expect(req.headers().authorization).toBeUndefined();
          expect(req.headers().cookie).toBeUndefined();
          const body = req.postDataJSON();
          registrations.push(body.application_type);
        }
        const response = await worker.fetch(
          new Request(req.url(), {
            method: req.method(),
            headers: req.headers(),
            ...(req.postDataBuffer() ? { body: req.postDataBuffer()! } : {}),
          }),
          env,
          {},
        );
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      },
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/mcp-connect");
    const field = page.getByLabel("客户端回调地址");
    const submit = page.getByRole("button", { name: "登记并获取 Client ID" });
    await field.fill(malicious);
    await submit.click();
    await expect(page.getByRole("alert")).toContainText(
      "回调须为固定公开 HTTPS 或本机 HTTP 回环",
    );
    expect(await field.inputValue()).toBe(malicious);
    // A rejected shape is explained before consuming the public registration limit.
    expect(registrations).toEqual([]);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await page.screenshot({
      path: testInfo.outputPath("native-rejected.png"),
      fullPage: true,
      animations: "disabled",
    });
    await field.fill(native);
    await expect(page.getByText(/手机上的 localhost 指向手机/)).toBeVisible();
    await submit.click();
    await expect(page.getByText("登记完成 · 尚未授权")).toBeVisible();
    expect(registrations).toEqual(["native"]);
    const row = DB.database
      .prepare("SELECT client_id,redirect_uri FROM mcp_public_dynamic_clients")
      .get()!;
    expect(row.redirect_uri).toBe(native);
    await expect(
      page.getByText(String(row.client_id), { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: testInfo.outputPath("native-registered-mobile.png"),
      fullPage: true,
      animations: "disabled",
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.screenshot({
      path: testInfo.outputPath("native-registered-desktop.png"),
      fullPage: true,
      animations: "disabled",
    });
  } finally {
    DB.close();
  }
});

test("native loopback consent discloses same-device risk and allows only exact callback", async ({
  page,
}, testInfo) => {
  const registered = "http://localhost:8787/callback";
  const { decisions } = await fixture(page, true, {
    registered,
    displayed: registered,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(requestPath);
  await expect(
    page.getByText(/本机 HTTP 回环地址 · 仅会返回当前设备/),
  ).toBeVisible();
  await expect(page.getByText(registered, { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("native-consent-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "同意并连接" }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:8787\/callback\?code=/);
  expect(decisions).toEqual([true]);
});

for (const displayed of [
  "http://localhost:9999/callback",
  "http://localhost:8787/wrong",
]) {
  test(
    "native loopback consent rejects changed destination " + displayed,
    async ({ page }) => {
      const { decisions } = await fixture(page, true, {
        registered: "http://localhost:8787/callback",
        displayed,
      });
      await page.goto(requestPath);
      await page.getByRole("button", { name: "同意并连接" }).click();
      await expect(page.getByRole("alert")).toContainText("未能完成授权");
      await expect(page).toHaveURL(/\/authorize-agent\?request=/);
      expect(decisions).toEqual([true]);
    },
  );
}

test("explicit Agent consent waits for normal purpose-specific password and TOTP confirmation and a separate final decision", async ({
  page,
}) => {
  const { decisions } = await fixture(page, true, undefined, true);
  await page.goto(requestPath);
  await expect(
    page.getByText("Synthetic Agent", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "同意并连接" }).click();
  expect(decisions).toEqual([]);
  await page.getByRole("button", { name: "发起身份确认" }).click();
  await page.getByLabel("当前密码").fill("synthetic fixture proof");
  await page.getByRole("button", { name: "确认身份", exact: true }).click();
  await page.getByLabel("动态验证码").fill("123456");
  await page.getByRole("button", { name: "确认身份", exact: true }).click();
  await expect(page.getByRole("button", { name: "同意并连接" })).toBeEnabled();
  expect(decisions).toEqual([]);
  await page.getByRole("button", { name: "同意并连接" }).click();
  await expect(page).toHaveURL(/https:\/\/client.invalid\/callback\?code=/);
  expect(decisions).toEqual([true]);
});

test("Agent consent recovers when the server newly requests confirmation after the consent page loaded", async ({
  page,
}) => {
  const { decisions } = await fixture(page, true, undefined, "late");
  await page.goto(requestPath);
  await expect(
    page.getByText("Synthetic Agent", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "同意并连接" }).click();
  await page.getByRole("button", { name: "发起身份确认" }).click();
  await page.getByLabel("当前密码").fill("synthetic fixture proof");
  await page.getByRole("button", { name: "确认身份", exact: true }).click();
  await page.getByLabel("动态验证码").fill("123456");
  await page.getByRole("button", { name: "确认身份", exact: true }).click();
  await expect(page.getByRole("button", { name: "同意并连接" })).toBeEnabled();
  expect(decisions).toEqual([]);
  await page.getByRole("button", { name: "同意并连接" }).click();
  await expect(page).toHaveURL(/https:\/\/client.invalid\/callback\?code=/);
  expect(decisions).toEqual([true]);
});
