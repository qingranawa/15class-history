import { expect, test } from "@playwright/test";
const capabilities = {
  passkey: true,
  totp: true,
  emailOtp: true,
  turnstile: { enabled: false, loginRequired: false, registerRequired: false },
  socialProviders: ["github"],
  recovery: true,
  passwordMinLength: 15,
  passwordMaxLength: 128,
};
test("login methods are driven by actual capability response, failed lookup preserves password", async ({
  page,
}) => {
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({ json: capabilities }),
  );
  await page.goto("/login");
  await expect(
    page.getByRole("button", { name: "使用通行密钥登录" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "使用邮箱验证码登录" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "使用 GitHub 登录" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "使用 Apple 登录" })).toHaveCount(
    0,
  );
  await page.unroute("**/api/auth/capabilities");
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({ status: 503, json: { error: "not ready" } }),
  );
  await page.reload();
  await expect(page.getByRole("button", { name: "登录账户" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "使用通行密钥登录" }),
  ).toHaveCount(0);
});
test("email login requests a code only on user action and supports pasting", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({ json: capabilities }),
  );
  await page.route("**/api/auth/email/send", (route) => {
    requests++;
    expect(route.request().postDataJSON()).toMatchObject({
      purpose: "sign_in",
      email: "synthetic@example.test",
    });
    return route.fulfill({
      json: {
        ok: true,
        transactionId: "synthetic-transaction",
        expiresAt: Math.floor(Date.now() / 1000) + 120,
      },
    });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "使用邮箱验证码登录" }).click();
  expect(requests).toBe(0);
  await page.getByLabel("邮箱地址").fill("synthetic@example.test");
  await page.getByRole("button", { name: "发送验证码" }).click();
  await expect(page.getByLabel("验证码")).toHaveAttribute(
    "autocomplete",
    "one-time-code",
  );
  expect(requests).toBe(1);
});
test("security center shows real response metadata without inventing unknown devices", async ({
  page,
}, info) => {
  const seconds = Math.floor(Date.now() / 1000);
  let sessionDeviceLabel: string | null | number = null;
  let newTotpEnrollmentOpen = true;
  let totpEnrolled = true;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-security-ui"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      switch (new URL(route.request().url()).pathname) {
        case "/api/auth/me":
          return route.fulfill({
            json: {
              id: 73,
              username: "synthetic_reader",
              role: "user",
              accessLevel: 1,
              rosterVerified: true,
            },
          });
        case "/api/auth/security":
          return route.fulfill({
            json: {
              password: { configured: true },
              email: { masked: "s***@example.test", verified: true },
              mfa: {
                totpEnabled: totpEnrolled,
                passkeyCount: 5,
                recoveryCodesRemaining: 8,
              },
              policy: { requiredMethods: [], enrollmentRequired: false },
              session: {
                id: "current",
                authenticatedAt: seconds,
                expiresAt: seconds + 1200,
                methods: ["password", "totp"],
                assurance: "multi_factor",
              },
              available: { ...capabilities, totp: newTotpEnrollmentOpen },
            },
          });
        case "/api/auth/passkeys":
          return route.fulfill({
            json: {
              items: [
                {
                  id: "pass-one",
                  name: "合成手机通行密钥",
                  createdAt: seconds,
                  lastUsedAt: null,
                  deviceType: "multiDevice",
                  backedUp: true,
                  transports: ["internal"],
                },
                {
                  id: "pass-two",
                  name: "合成硬件密钥",
                  createdAt: seconds,
                  lastUsedAt: seconds,
                  deviceType: "singleDevice",
                  backedUp: false,
                  transports: ["usb"],
                },
                {
                  id: "pass-three",
                  name: "合成未备份通行密钥",
                  createdAt: seconds,
                  lastUsedAt: null,
                  deviceType: "multiDevice",
                  backedUp: false,
                  transports: ["internal"],
                },
                {
                  id: "pass-four",
                  name: "合成未知通行密钥",
                  createdAt: seconds,
                  lastUsedAt: null,
                  deviceType: "unknown",
                  backedUp: true,
                  transports: [],
                },
                {
                  id: "pass-five",
                  name: "合成矛盾状态通行密钥",
                  createdAt: seconds,
                  lastUsedAt: null,
                  deviceType: "singleDevice",
                  backedUp: true,
                  transports: [],
                },
              ],
            },
          });
        case "/api/auth/sessions":
          return route.fulfill({
            json: {
              items: [
                {
                  id: "current",
                  current: true,
                  createdAt: seconds,
                  lastSeenAt: seconds,
                  expiresAt: seconds + 1200,
                  methods: ["password", "totp"],
                  assurance: "multi_factor",
                  deviceLabel: sessionDeviceLabel,
                },
              ],
            },
          });
        case "/api/auth/trusted-devices":
          return route.fulfill({
            json: {
              items: [
                {
                  id: "active",
                  name: "合成当前登记",
                  createdAt: seconds,
                  lastUsedAt: null,
                  expiresAt: seconds + 86400,
                  sessionActive: true,
                },
                {
                  id: "inactive",
                  name: "合成失效登记",
                  createdAt: seconds,
                  lastUsedAt: null,
                  expiresAt: seconds + 86400,
                  sessionActive: false,
                },
              ],
            },
          });
        case "/api/auth/social/accounts":
        case "/api/auth/security-events":
          return route.fulfill({ json: { items: [] } });
        default:
          return route.fulfill({
            status: 404,
            json: { error: "not in synthetic fixture" },
          });
      }
    },
  );
  await page.goto("/account?tab=security");
  await expect(page.getByText("合成手机通行密钥")).toBeVisible();
  await expect(page.getByText("合成硬件密钥")).toBeVisible();
  await expect(page.getByText(/可同步 · 已备份$/)).toHaveCount(1);
  await expect(page.getByText(/可同步 · 尚未备份$/)).toHaveCount(1);
  await expect(page.getByText(/ · 设备绑定$/)).toHaveCount(1);
  await expect(page.getByText(/存储状态未知$/)).toHaveCount(2);
  await expect(page.getByText(/不代表已在多台设备使用/)).toBeVisible();
  await expect(page.getByText("未命名设备 · 当前会话")).toBeVisible();
  await expect(page.getByText(/关联会话有效 · 登记期限至/)).toBeVisible();
  await expect(page.getByText(/关联会话已失效 · 登记期限至/)).toBeVisible();
  await expect(page.getByRole("button", { name: "注销其他会话" })).toHaveCount(
    0,
  );
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: width > 768 ? 900 : 844 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBeTruthy();
      if (width === 390 || width === 1440)
        await page.screenshot({
          path: info.outputPath(
            "synthetic-security-" + colorScheme + "-" + width + ".png",
          ),
          fullPage: true,
          animations: "disabled",
        });
    }
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(
    page.getByRole("heading", { name: "我的通行密钥" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "重命名" }).first().click();
  await expect(
    page.getByRole("dialog", { name: "重命名通行密钥" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const sessionPanel = page.getByRole("region", { name: "登录设备与会话" });
  sessionDeviceLabel = "合成浏览器";
  await page.reload();
  await expect(sessionPanel.getByText("合成浏览器 · 当前会话")).toBeVisible();
  sessionDeviceLabel = "";
  await page.reload();
  await expect(sessionPanel.getByText("未命名设备 · 当前会话")).toBeVisible();
  sessionDeviceLabel = 42;
  await page.reload();
  await expect(sessionPanel.getByText("读取失败")).toBeVisible();
  sessionDeviceLabel = null;
  newTotpEnrollmentOpen = false;
  await page.reload();
  await expect(page.getByText("已登记 · 新登记未开放")).toBeVisible();
  await expect(page.getByText("剩余 8 个")).toBeVisible();
  await expect(page.getByRole("button", { name: "重新生成" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "设置", exact: true }),
  ).toHaveCount(0);
  totpEnrolled = false;
  await page.reload();
  await expect(page.getByText("仅已登记动态验证码的账户")).toBeVisible();
  await expect(page.getByRole("button", { name: "重新生成" })).toHaveCount(0);
});
test("staff enrollment outcome does not expose account actions or silently sign in", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/capabilities")
        return route.fulfill({ json: capabilities });
      if (path === "/api/auth/login")
        return route.fulfill({
          json: {
            status: "requires_enrollment",
            transactionId: "synthetic-staff-enrollment",
            methods: ["passkey"],
            expiresAt: Math.floor(Date.now() / 1000) + 300,
          },
        });
      return route.fulfill({
        status: 401,
        json: { error: "synthetic no business session" },
      });
    },
  );
  await page.goto("/login");
  await page.getByLabel("用户名").fill("synthetic_staff");
  await page
    .getByLabel("密码", { exact: true })
    .fill("SyntheticTestPassword-123");
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "首次登记通行密钥" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "开始登记通行密钥" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "继续访问" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "取消并返回登录" }).click();
  await expect(
    page.getByRole("button", { name: "登录账户", exact: true }),
  ).toBeVisible();
});

test("unified password write disabled preserves existing login and explains blocked registration", async ({
  page,
}) => {
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: { ...capabilities, passwordWriteEnabled: false, unifiedAuth: true },
    }),
  );
  await page.goto("/login");
  await expect(
    page.getByRole("button", { name: "使用邮箱验证码登录" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "登录账户", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "无法登录？恢复账户" }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "注册账户" }).click();
  await expect(
    page.getByRole("button", { name: "注册账户", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("当前暂不接受新密码注册，现有账户仍可正常登录。"),
  ).toBeVisible();
});

test("anonymous admin entry loads login without the protected workspace bundle", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) =>
    requested.push(new URL(request.url()).pathname),
  );
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({ json: capabilities }),
  );
  await page.goto("/admin");
  await expect(
    page.getByRole("tab", { name: "管理登录", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "使用通行密钥登录" }),
  ).toBeVisible();
  expect(
    requested.some((url) =>
      /(?:\/AdminPage\.tsx|\/AdminPage-[^/]+\.js)$/.test(url),
    ),
  ).toBeFalsy();
});
