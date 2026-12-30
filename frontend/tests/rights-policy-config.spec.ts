import { expect, test } from "@playwright/test";

const base = {
  requested_open: false,
  notice_version: "pending",
  privacy_notice: "",
  retention_days: 0,
  allowed_handler_ids: [],
  conflict_screener_ids: [],
  approved_policy_reference: "",
  anonymous_submission_enabled: false,
  guardian_consent_enabled: false,
  guardian_verifier_ids: [],
  confirmed_contact: null,
  revision: 1,
  open: false,
  policy_approved: false,
  contact_approved: false,
  guardian_enabled: false,
  lookup_enabled: false,
  lifecycle_enabled: false,
  eligible_handlers: [
    { id: 1, username: "合成主任", role: "Chairperson" },
    { id: 3, username: "合成监制", role: "SupervisorGeneral" },
  ],
};
test("authorized policy configuration preserves drafts, loads, saves closed and refuses conflicts", async ({
  page,
}, testInfo) => {
  let fail = false;
  let denied = false;
  let writes = 0;
  let config = { ...base };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-policy-only"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 1,
            username: "合成主任",
            role: "Chairperson",
            accessLevel: 5,
            rosterVerified: false,
          },
        });
      if (path === "/api/rights/admin/config") {
        if (denied)
          return route.fulfill({ status: 403, json: { error: "无权" } });
        if (route.request().method() === "GET")
          return route.fulfill({ json: config });
        writes++;
        expect(route.request().headers()["if-match"]).toBe(
          '"' + config.revision + '"',
        );
        expect(route.request().headers()["idempotency-key"]).toBeTruthy();
        const body = route.request().postDataJSON();
        expect(body.requested_open).toBe(false);
        if (fail)
          return route.fulfill({ status: 409, json: { error: "配置已变化" } });
        config = { ...config, ...body, revision: config.revision + 1 };
        return route.fulfill({ json: config });
      }
      if (
        path === "/api/rights/admin/cases" ||
        path.startsWith("/api/rights/admin/guardian")
      )
        return route.fulfill({ status: 403, json: { error: "未授权" } });
      if (path === "/api/rights")
        return route.fulfill({
          json: {
            open: false,
            guardian_consent_enabled: false,
            notice_version: "pending",
          },
        });
      return route.fulfill({
        status: 404,
        json: { error: "synthetic route unavailable" },
      });
    },
  );
  await page.goto("/admin?tab=tickets");
  await page.getByRole("button", { name: "权利制度配置" }).click();
  await expect(
    page.getByRole("dialog", { name: "权利制度配置" }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("tab")).toBe("tickets");
  await expect(
    page.getByRole("heading", { name: "工单管理", includeHidden: true }),
  ).toHaveCount(1);
  await expect(page.getByText("当前未开放 · 修订 1")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "请求开放受理入口" }),
  ).toBeDisabled();
  await page.getByLabel("告知版本").fill("synthetic-v1");
  await page.getByLabel("个人信息处理说明").fill("合成政策说明");
  await page.getByLabel("实际批准依据").fill("合成批准记录");
  await page.getByLabel("保留天数").fill("90");
  await page
    .getByRole("group", { name: /获准办理人员/ })
    .getByRole("checkbox", { name: /合成主任/ })
    .check();
  await page
    .getByRole("group", { name: /获准办理人员/ })
    .getByRole("checkbox", { name: /合成监制/ })
    .check();
  await page
    .getByRole("group", { name: /独立回避筛查人员/ })
    .getByRole("checkbox", { name: /合成监制/ })
    .check();
  await page.getByRole("button", { name: "计算候选政策指纹" }).click();
  await expect(
    page.locator(".rights-policy-fingerprints code").first(),
  ).toHaveText(/^[a-f0-9]{64}$/);
  await page.screenshot({
    path: testInfo.outputPath("policy-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("heading", { name: "权利制度配置" })
    .scrollIntoViewIfNeeded();
  await expect(page.getByLabel("个人信息处理说明")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("policy-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "保存制度配置" }).click();
  await expect(page.getByText("配置已保存，受理入口保持关闭。")).toBeVisible();
  expect(writes).toBe(1);
  expect(config.allowed_handler_ids).toEqual([1, 3]);
  await page.getByRole("button", { name: "关闭对话框" }).click();
  await expect(page.getByRole("dialog", { name: "权利制度配置" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "权利制度配置" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "权利制度配置" }).click();
  await expect(page.getByLabel("保留天数")).toHaveValue("90");
  await page.getByLabel("保留天数").fill("100");
  fail = true;
  await page.getByRole("button", { name: "保存制度配置" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "配置修订冲突" }),
  ).toBeVisible();
  await expect(page.getByLabel("保留天数")).toHaveValue("100");
  await expect(
    page.getByRole("button", { name: "保存制度配置" }),
  ).toBeDisabled();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "关闭对话框" }).click();
  await expect(
    page.getByRole("dialog", { name: "权利制度配置" }),
  ).toBeVisible();
  await expect(page.getByLabel("保留天数")).toHaveValue("100");
  page.once("dialog", (dialog) => dialog.accept());
  denied = true;
  await page.getByRole("button", { name: "重新读取配置" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "当前会话无权" }),
  ).toBeVisible();
  await expect(page.getByLabel("个人信息处理说明")).toHaveCount(0);
});

test("non-manager has no policy entry and does not request policy data", async ({
  page,
}) => {
  let configReads = 0;
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-policy-reader"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 3,
            username: "合成监制",
            role: "SupervisorGeneral",
            accessLevel: 5,
            rosterVerified: false,
          },
        });
      if (path === "/api/rights/admin/config") configReads++;
      return route.fulfill({ status: 403, json: { error: "未授权" } });
    },
  );
  await page.goto("/admin?tab=tickets");
  await expect(page.getByRole("heading", { name: "工单管理" })).toBeVisible();
  await expect(page.getByRole("button", { name: "权利制度配置" })).toHaveCount(
    0,
  );
  expect(configReads).toBe(0);
});
