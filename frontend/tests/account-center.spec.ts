import { expect, test } from "@playwright/test";

test("personal center supports eight workspaces, history, mobile directory and permission-sensitive shortcuts", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-account-center"),
  );
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    switch (path) {
      case "/api/auth/me":
        return route.fulfill({
          json: {
            id: 99,
            username: "synthetic_reader",
            role: "user",
            accessLevel: 1,
            rosterVerified: true,
          },
        });
      case "/api/auth/roster/identity":
        return route.fulfill({
          json: {
            rosterIdentity: { examNo: "0000000000", legalName: "合成测试用户" },
          },
        });
      case "/api/biographies/me":
        return route.fulfill({ json: null });
      case "/api/materials":
        return route.fulfill({
          json: [
            {
              id: 1,
              submitter_id: 99,
              title: "合成示例稿件",
              content: "合成正文",
              decision: "pending",
              created_at: "2026-12-01",
              decision_at: null,
            },
          ],
        });
      case "/api/plugin-credentials":
        return route.fulfill({ json: [] });
      case "/api/mcp/public/grants":
        return route.fulfill({ json: { enabled: true, grants: [] } });
      case "/api/publications/notices":
        return route.fulfill({
          json: { items: [], total: 0, page: 1, page_size: 20 },
        });
      case "/api/recruitment/my/applications":
        return route.fulfill({
          json: {
            items: [
              {
                application_id: "APP-00000000-0000-0000-0000-000000000001",
                role_id: "writer",
                status: "pending",
                workflow_status: "pending",
                revision: 1,
                created_at: "2026-12-01",
                updated_at: "2026-12-01",
                expires_at: null,
              },
            ],
            total: 1,
            page: 1,
            page_size: 20,
          },
        });
      default:
        return route.fulfill({
          status: 404,
          json: { error: "Synthetic fixture not provided" },
        });
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/account");
  await expect(
    page.getByRole("heading", { name: "个人事务中心" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "进入管理后台" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "个人事务分类" });
  for (const [label, tab] of [
    ["账户概览", "overview"],
    ["班级身份", "identity"],
    ["账户安全", "security"],
    ["应用授权", "apps"],
    ["我的投稿", "submissions"],
    ["岗位申请", "applications"],
    ["我的工单", "tickets"],
    ["消息通知", "notifications"],
  ]) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("tab=" + tab + "$"));
    await expect(
      nav.getByRole("link", { name: label, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByText(label + "工作区", { exact: true }),
    ).toBeAttached();
    if (tab === "submissions") {
      await expect(page.getByText("合成示例稿件")).toBeVisible();
      await page.getByText("查看投稿详情", { exact: true }).click();
      await expect(page.getByText("审核结果：待处理")).toBeVisible();
    }
    if (tab === "applications")
      await expect(
        page.getByRole("link", { name: "查看申请详情与反馈" }),
      ).toHaveAttribute(
        "href",
        "/joinus/apply/APP-00000000-0000-0000-0000-000000000001",
      );
  }
  await page.goBack();
  await expect(page).toHaveURL(/tab=tickets$/);
  await page.reload();
  await expect(
    nav.getByRole("link", { name: "我的工单", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account");
  await expect(nav).toBeVisible();
  await nav.getByRole("link", { name: "账户概览" }).click();
  await expect(nav).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "synthetic_reader" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "个人事务中心", exact: true }).click();
  await expect(nav).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("settings directory has real summaries, long identity wrapping, responsive touch rows and safe sign-out", async ({
  page,
}, testInfo) => {
  const username =
    "synthetic_very_long_account_identifier_for_responsive_validation";
  let signOuts = 0;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-stage-two"),
  );
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response = (json: unknown) => route.fulfill({ json });
    if (path === "/api/auth/me")
      return response({
        id: 123,
        username,
        role: "Chairperson",
        accessLevel: 5,
        rosterVerified: true,
      });
    if (path === "/api/auth/security")
      return response({
        password: { configured: true },
        email: { masked: null, verified: false },
        mfa: { totpEnabled: false, passkeyCount: 0, recoveryCodesRemaining: 0 },
        policy: { requiredMethods: [], enrollmentRequired: false },
        session: {
          id: "synthetic-session",
          authenticatedAt: 1800000000,
          expiresAt: 4102444800,
          methods: ["password"],
          assurance: "single",
        },
        available: {
          passkey: false,
          totp: false,
          emailOtp: false,
          recovery: false,
          turnstile: { enabled: false },
          socialProviders: [],
          passwordWriteEnabled: true,
        },
      });
    if (
      [
        "/api/auth/sessions",
        "/api/auth/trusted-devices",
        "/api/auth/social/accounts",
        "/api/auth/security-events",
      ].includes(path)
    )
      return response({ items: [] });
    if (path === "/api/auth/revoke-session") {
      signOuts++;
      return response({ revoked: true });
    }
    if (path === "/api/plugin-credentials")
      return response([{ revoked_at: null, expires_at: 4102444800 }]);
    if (path === "/api/mcp/public/grants")
      return response({
        enabled: true,
        grants: [
          { revoked: false, expires_at: 4102444800, client_available: true },
        ],
      });
    if (path === "/api/materials")
      return response([
        {
          id: 2,
          submitter_id: 123,
          title: "合成待处理投稿",
          content: "合成内容",
          decision: "pending",
          created_at: "2026-12-01",
        },
      ]);
    if (path === "/api/recruitment/my/applications")
      return response({
        items: [{ status: "pending" }],
        total: 1,
        page: 1,
        page_size: 20,
      });
    if (path === "/api/rights/mine")
      return response({
        items: [{ status: "processing" }],
        total: 1,
        page: 1,
        page_size: 20,
      });
    if (path === "/api/publications/notices")
      return response({
        items: [{ read_at: null }],
        total: 1,
        page: 1,
        page_size: 20,
      });
    return route.fulfill({
      status: 404,
      json: { error: "synthetic unimplemented route" },
    });
  });
  await page.goto("/account");
  const nav = page.getByRole("navigation", { name: "个人事务分类" });
  await expect(nav.getByText("2 项授权")).toBeVisible();
  await expect(nav.getByText("1 篇待处理")).toBeVisible();
  await expect(nav.getByText("1 项办理中")).toBeVisible();
  await expect(nav.getByText("1 件办理中")).toBeVisible();
  await expect(nav.getByText("1 条未读")).toBeVisible();
  await expect(nav.getByRole("link", { name: "管理后台" })).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const width of [320, 375, 390, 430, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: width <= 430 ? 844 : 900 });
      await expect(nav).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const rowBounds = await nav
        .locator(".settings-row a")
        .evaluateAll((rows) =>
          rows.map((row) => row.getBoundingClientRect().height),
        );
      expect(rowBounds.every((height) => height >= 44)).toBe(true);
      if (width === 390 || width === 1440)
        await page.screenshot({
          path: testInfo.outputPath("stage2-" + width + "-" + theme + ".png"),
          fullPage: true,
        });
    }
  }
  await page.setViewportSize({ width: 390, height: 650 });
  await nav
    .getByRole("link", { name: "账户安全", exact: true })
    .scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await nav.getByRole("link", { name: "账户安全", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "账户安全", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "个人事务中心", level: 1 }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "个人事务中心", exact: true }).click();
  await expect(nav).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => scrollY))
    .toBeGreaterThanOrEqual(Math.max(0, y - 2));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await nav.getByRole("link", { name: "账户安全", exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator(".account-center-work")
        .evaluate((el) => getComputedStyle(el).animationName),
    )
    .toBe("none");
  await page.screenshot({
    path: testInfo.outputPath("stage2-security-mobile-dark.png"),
    fullPage: true,
  });
  const passwordEntry = page.locator('[data-security-view="password"]');
  await expect(passwordEntry).toBeVisible();
  await passwordEntry.click();
  await expect(
    page.getByRole("heading", { name: "密码", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "修改密码" }).click();
  const dialog = page.getByRole("dialog", { name: "修改密码" });
  await expect(
    dialog.getByRole("button", { name: "保存新密码" }),
  ).toBeDisabled();
  await dialog.getByLabel("当前密码", { exact: true }).fill("synthetic-old");
  page.once("dialog", (d) => d.dismiss());
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("当前密码", { exact: true })).toHaveValue(
    "synthetic-old",
  );
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "面包屑" })
    .getByRole("link", { name: "账户安全", exact: true })
    .click();
  await page.getByRole("link", { name: "个人事务中心", exact: true }).click();
  page.once("dialog", (d) => d.dismiss());
  await nav.getByRole("button", { name: "退出登录" }).click();
  expect(signOuts).toBe(0);
  page.once("dialog", (d) => d.accept());
  await nav.getByRole("button", { name: "退出登录" }).click();
  await expect(
    page.getByRole("heading", { name: "账户", level: 1 }),
  ).toBeVisible();
  await expect.poll(() => signOuts).toBe(1);
});

test("authorization detail uses only owned records and deeper ticket parent is explicit", async ({
  page,
}, testInfo) => {
  const credential = "12345678-1234-4434-8234-123456789abc";
  const grant = "synthetic-public-grant";
  const ticket = "QR-0123456789abcdef0123456789abcdef";
  const now = Math.floor(Date.now() / 1000);
  const row = {
    case_id: ticket,
    type: "record_objection",
    status: "supplement",
    display_status: "supplement",
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
  };
  let writes = 0;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-owned-detail"),
  );
  await page.route(/^https?:\/\/[^/]+\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (json: unknown) => route.fulfill({ json });
    if (route.request().method() !== "GET") {
      writes++;
      return route.fulfill({
        status: 400,
        json: { error: "no synthetic writes" },
      });
    }
    if (path === "/api/auth/me")
      return send({
        id: 91,
        username: "synthetic_editor",
        role: "Chairperson",
        accessLevel: 5,
        rosterVerified: true,
      });
    if (path === "/api/plugin-credentials")
      return send([
        {
          id: credential,
          scopes: '["identity:read","records:read"]',
          created_at: now - 3600,
          expires_at: now + 3600,
          revoked_at: null,
        },
      ]);
    if (path === "/api/mcp/public/grants")
      return send({
        enabled: true,
        grants: [
          {
            id: grant,
            client_name: "合成智能体",
            scope: "history:guide",
            created_at: now - 3600,
            expires_at: now + 3600,
            updated_at: now,
            revoked: false,
            client_available: true,
          },
        ],
      });
    if (path === "/api/rights")
      return send({
        open: true,
        notice_version: "v-synthetic",
        privacy_notice: "合成告知",
        types: [],
        attachments: {
          max_count: 3,
          max_bytes: 100000,
          types: ["application/pdf"],
        },
        anonymous_submission_enabled: false,
        tracking_enabled: true,
      });
    if (path === "/api/rights/mine")
      return send({ items: [row], total: 1, page: 1, page_size: 20 });
    if (path === "/api/rights/cases/" + ticket)
      return send({
        ...row,
        record_id: null,
        description: "合成工单内容",
        feedback: "合成委员会回复",
        timeline: [
          {
            status: "pending",
            created_at: row.created_at,
            message: "合成提交",
          },
          {
            status: "supplement",
            created_at: row.updated_at,
            message: "合成请求补料",
          },
        ],
        attachments: [],
        revision: 1,
        supplements_allowed: true,
        withdraw_allowed: true,
      });
    if (path === "/api/materials")
      return send([
        {
          id: 1,
          submitter_id: 91,
          title: "合成稿件",
          content: "合成内容",
          decision: "pending",
          created_at: "2026-12-01",
        },
      ]);
    if (path === "/api/recruitment/my/applications")
      return send({ items: [], total: 0, page: 1, page_size: 20 });
    if (path === "/api/publications/notices")
      return send({ items: [], total: 0, page: 1, page_size: 20 });
    return route.fulfill({ status: 404, json: { error: "synthetic missing" } });
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/account");
  const nav = page.getByRole("navigation", { name: "个人事务分类" });
  await expect(nav.getByText("2 项授权")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("normal-desktop-dark.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("normal-mobile-dark.png"),
    fullPage: true,
  });
  await nav.getByRole("link", { name: "账户安全", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "账户安全", level: 1 }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("normal-security-mobile-dark.png"),
    fullPage: true,
  });
  await page.getByRole("link", { name: "个人事务中心", exact: true }).click();
  await nav.getByRole("link", { name: "应用授权", exact: true }).click();
  const mcp = page.getByRole("region", { name: "连接班史 MCP" });
  await mcp.getByRole("link", { name: "查看授权详情" }).click();
  await expect(page).toHaveURL(/credential=/);
  await expect(
    page.getByRole("heading", { name: "授权详情", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "本人授权详情" })).toContainText(
    "读取史事",
  );
  const appParent = page
    .getByRole("link", { name: "应用授权", exact: true })
    .filter({ visible: true });
  expect(
    await appParent.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("normal-app-detail-mobile-dark.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "应用授权", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(/tab=apps$/);
  await page
    .getByRole("region", { name: "公开智能体授权" })
    .getByRole("link", { name: "查看授权详情" })
    .click();
  await expect(page.getByText("合成智能体", { exact: true })).toBeVisible();
  await page.goto("/account?tab=apps&grant=unknown");
  await expect(
    page.getByText("未找到本人授权记录。该记录不存在或当前账户无权查看。"),
  ).toBeVisible();
  await expect(page.getByText("合成智能体", { exact: true })).toHaveCount(0);
  await page.goto("/account?tab=apps&credential=unknown");
  await expect(
    page.getByText("未找到本人授权记录", { exact: true }),
  ).toBeVisible();
  await page.goto("/account?tab=tickets&ticket=" + ticket);
  await expect(page.getByText("合成委员会回复", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "我的工单", exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  const ticketParent = page
    .getByRole("link", { name: "我的工单", exact: true })
    .filter({ visible: true });
  expect(
    await ticketParent.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("normal-ticket-detail-mobile-dark.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "我的工单", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(/tab=tickets$/);
  expect(writes).toBe(0);
});
