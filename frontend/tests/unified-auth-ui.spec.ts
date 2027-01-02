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
  await expect(page.getByLabel("验证码", { exact: true })).toHaveAttribute(
    "autocomplete",
    "one-time-code",
  );
  expect(requests).toBe(1);
});
test("security center shows real response metadata without inventing unknown devices", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const seconds = Math.floor(Date.now() / 1000);
  let sessionDeviceLabel: string | null | number = null;
  let newTotpEnrollmentOpen = true;
  let totpEnrolled = true;
  let voluntaryStage = false;
  let socialRequests = 0;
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
              email: voluntaryStage
                ? { masked: null, verified: false }
                : { masked: "s***@example.test", verified: true },
              mfa: {
                totpEnabled: totpEnrolled,
                passkeyCount: 5,
                recoveryCodesRemaining: totpEnrolled ? 8 : 0,
              },
              policy: { requiredMethods: [], enrollmentRequired: false },
              session: {
                id: "current",
                authenticatedAt: seconds,
                expiresAt: seconds + 1200,
                methods: ["password", "totp"],
                assurance: "multi_factor",
              },
              available: {
                ...capabilities,
                totp: newTotpEnrollmentOpen,
                ...(voluntaryStage
                  ? {
                      voluntaryPasskeys: true,
                      emailOtp: false,
                      socialProviders: [],
                    }
                  : {}),
              },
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
          socialRequests++;
          return route.fulfill({ json: { items: [] } });
        case "/api/auth/security-events":
          return route.fulfill({
            json: {
              items: [
                {
                  id: "event-login",
                  kind: "session_created",
                  createdAt: seconds,
                  deviceLabel: "合成浏览器",
                  method: null,
                  methods: ["password", "totp"],
                  result: "success",
                },
                {
                  id: "event-unknown",
                  kind: "synthetic_unknown_kind",
                  createdAt: seconds - 1,
                  deviceLabel: null,
                  method: null,
                  methods: [],
                  result: "recorded",
                },
              ],
              nextCursor: null,
            },
          });
        case "/api/auth/passkeys/register/options":
          return route.fulfill({
            status: 401,
            json: { code: "REAUTH_REQUIRED", purpose: "credential_change" },
          });
        case "/api/auth/reauth/start":
          return route.fulfill({
            json: {
              transactionId: "synthetic-reauth-only",
              expiresAt: seconds + 120,
              methods: ["passkey", "password"],
            },
          });
        default:
          return route.fulfill({
            status: 404,
            json: { error: "not in synthetic fixture" },
          });
      }
    },
  );
  await page.goto("/account?tab=security");
  const directory = page.locator(".security-directory");
  const viewLink = (name: string) =>
    directory.locator(`[data-security-view="${name}"]`);
  const securityParent = () =>
    page
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "账户安全", exact: true });
  await expect(
    directory.getByRole("heading", { name: "登录与身份验证" }),
  ).toBeVisible();
  await expect(
    directory.getByRole("heading", { name: "设备与会话" }),
  ).toBeVisible();
  await expect(
    directory.getByRole("heading", { name: "近期安全活动" }),
  ).toBeVisible();
  await expect(viewLink("passkeys")).toContainText("5 个已登记");
  await expect(page.getByText("合成手机通行密钥")).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [320, 375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: width > 768 ? 900 : 844 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBeTruthy();
      const heights = await directory
        .locator(".security-directory-link")
        .evaluateAll((rows) =>
          rows.map((row) => row.getBoundingClientRect().height),
        );
      expect(heights.length).toBeGreaterThanOrEqual(6);
      expect(heights.every((height) => height >= 44)).toBeTruthy();
      if (width === 390 || width === 1440)
        await page.screenshot({
          path: info.outputPath(
            `security-directory-${colorScheme}-${width}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
    }
  }
  await viewLink("passkeys").click();
  await expect(page).toHaveURL(/security=passkeys$/);
  await expect(
    page.getByRole("heading", { name: "通行密钥", level: 1 }),
  ).toBeVisible();
  await expect(securityParent()).toBeVisible();
  await expect(page.getByText("合成手机通行密钥")).toBeVisible();
  await expect(page.getByText("合成硬件密钥")).toBeVisible();
  await expect(page.getByText(/可同步 · 已备份$/)).toHaveCount(1);
  await expect(page.getByText(/可同步 · 尚未备份$/)).toHaveCount(1);
  await expect(page.getByText(/ · 设备绑定$/)).toHaveCount(1);
  await expect(page.getByText(/存储状态未知$/)).toHaveCount(2);
  await expect(page.getByText(/不代表已在多台设备使用/)).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width > 768 ? 900 : 844 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBeTruthy();
      await page.screenshot({
        path: info.outputPath(`security-passkeys-${colorScheme}-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await page.goBack();
  await expect(viewLink("passkeys")).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "已登记密钥" })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "重命名" }).first().click();
  await expect(
    page.getByRole("dialog", { name: "重命名通行密钥" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("security-rename-mobile-dark.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "关闭", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await securityParent().click();
  await viewLink("sessions").click();
  await expect(
    page.getByRole("heading", { name: "登录会话", level: 1 }),
  ).toBeVisible();
  const sessionPanel = page.getByRole("region", { name: "登录设备与会话" });
  await expect(
    sessionPanel.getByText("设备信息不可用 · 当前会话"),
  ).toBeVisible();
  await expect(
    sessionPanel.getByRole("button", { name: "注销其他会话" }),
  ).toHaveCount(0);
  sessionDeviceLabel = "合成浏览器";
  await page.reload();
  await expect(sessionPanel.getByText("合成浏览器 · 当前会话")).toBeVisible();
  sessionDeviceLabel = "";
  await page.reload();
  await expect(
    sessionPanel.getByText("设备信息不可用 · 当前会话"),
  ).toBeVisible();
  sessionDeviceLabel = 42;
  await page.reload();
  await expect(sessionPanel.getByText("读取失败")).toBeVisible();
  sessionDeviceLabel = null;
  await securityParent().click();
  await viewLink("trusted").click();
  await expect(page.getByText(/关联会话有效 · 登记期限至/)).toBeVisible();
  await expect(page.getByText(/关联会话已失效 · 登记期限至/)).toBeVisible();
  await securityParent().click();
  await viewLink("activity").click();
  await expect(
    page.getByRole("heading", { name: "安全活动", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("登录成功", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/合成浏览器.*密码、动态验证码.*成功/),
  ).toBeVisible();
  await expect(page.getByText("其他安全活动", { exact: true })).toBeVisible();
  await expect(page.getByText(/已记录$/)).toBeVisible();
  await expect(page.getByText("synthetic_unknown_kind")).toHaveCount(0);
  newTotpEnrollmentOpen = false;
  await page.goto("/account?tab=security&security=totp");
  await expect(page.getByText("已登记 · 新登记未开放")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "设置", exact: true }),
  ).toHaveCount(0);
  await securityParent().click();
  await viewLink("recovery").click();
  await expect(page.getByText("剩余 8 个")).toBeVisible();
  await expect(page.getByRole("button", { name: "重新生成" })).toBeVisible();
  totpEnrolled = false;
  await page.reload();
  await expect(page).toHaveURL(/tab=security$/);
  await expect(viewLink("recovery")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "重新生成" })).toHaveCount(0);
  voluntaryStage = true;
  const previousSocialRequests = socialRequests;
  await page.goto("/account?tab=security&security=social");
  await expect(page).toHaveURL(/tab=security$/);
  await expect(viewLink("email")).toHaveCount(0);
  await expect(viewLink("social")).toHaveCount(0);
  expect(socialRequests).toBe(previousSocialRequests);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width > 768 ? 900 : 844 });
      await expect(viewLink("passkeys")).toBeVisible();
      await page.screenshot({
        path: info.outputPath(
          `security-final-directory-${colorScheme}-${width}.png`,
        ),
        fullPage: true,
        animations: "disabled",
      });
      await viewLink("passkeys").click();
      await page
        .getByRole("button", { name: "添加通行密钥", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "确认您的身份" });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(
          "新增通行密钥前，请完成一次身份验证，以保护账户安全。",
        ),
      ).toBeVisible();
      const choices = dialog.getByRole("group", { name: "选择身份确认方式" });
      await expect(
        choices.getByRole("button", { name: "用通行密钥" }),
      ).toBeVisible();
      await expect(
        choices.getByRole("button", { name: "改用密码" }),
      ).toBeVisible();
      await expect(
        choices.getByRole("button", { name: "用通行密钥" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        dialog.getByRole("button", { name: "继续验证" }),
      ).toBeEnabled();
      const box = await dialog.boundingBox();
      expect(
        box && box.x >= 15 && box.x + box.width <= width - 15,
      ).toBeTruthy();
      for (const button of await dialog.getByRole("button").all()) {
        const rect = await button.boundingBox();
        expect(rect?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await dialog.screenshot({
        path: info.outputPath(
          `security-confirmation-${colorScheme}-${width}.png`,
        ),
        animations: "disabled",
      });
      await choices.getByRole("button", { name: "改用密码" }).click();
      await expect(
        dialog.getByLabel("当前密码", { exact: true }),
      ).toBeVisible();
      const emptyPassword = dialog.getByLabel("当前密码", { exact: true });
      await expect(emptyPassword).toHaveValue("");
      await expect(emptyPassword).toHaveAttribute("type", "password");
      await dialog.getByRole("button", { name: "显示密码" }).click();
      await expect(emptyPassword).toHaveAttribute("type", "text");
      await dialog.getByRole("button", { name: "隐藏密码" }).click();
      await expect(emptyPassword).toHaveAttribute("type", "password");
      // No credential is ever filled or captured in a screenshot.
      await expect(
        choices.getByRole("button", { name: "改用密码" }),
      ).toHaveAttribute("aria-pressed", "true");
      await dialog.screenshot({
        path: info.outputPath(
          `security-confirm-password-${colorScheme}-${width}.png`,
        ),
        animations: "disabled",
      });
      await dialog.getByRole("button", { name: "取消身份确认" }).click();
      await expect(dialog).toHaveCount(0);
      await securityParent().click();
    }
  }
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
