import { test, expect } from "@playwright/test";

const id = "APP-12345678-1234-4234-8234-123456789012";
const credential = "b".repeat(64);
const date = "2026-12-29T01:00:00Z";

test("signed-in applicant sees own history, supplement, withdrawal and private feedback only", async ({
  page,
  baseURL,
}) => {
  let revision = 1;
  let state = "supplement";
  let message = "";
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-recruitment-account"),
  );
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 31,
          username: "synthetic",
          role: "user",
          accessLevel: 1,
          rosterVerified: true,
        },
      });
    const data = () => ({
      application_id: id,
      role_id: "collector",
      status: state === "supplement" ? "contact" : state,
      workflow_status: state,
      revision,
      created_at: date,
      updated_at: date,
      expires_at: null,
      review_note: state === "withdrawn" ? null : "合成公开意见",
      role_understanding: "合成岗位理解",
      materials: null,
      timeline: [
        { action: "submit", status: "pending", at: date },
        { action: "review", status: state, at: date },
      ],
      messages: message
        ? [{ id: "message-1", kind: "supplement", text: message, at: date }]
        : [],
      allowed_actions:
        state === "supplement"
          ? ["supplement", "withdraw"]
          : state === "withdrawn"
            ? []
            : ["withdraw"],
      internal_note: "禁止显示的合成内部备注",
    });
    if (url.pathname.startsWith("/api/recruitment/my/")) {
      expect(request.headers().authorization).toBe(
        "Bearer synthetic-recruitment-account",
      );
      if (url.pathname === "/api/recruitment/my/applications")
        return route.fulfill({
          json: { items: [data()], total: 1, page: 1, page_size: 20 },
        });
      if (
        url.pathname ===
        "/api/recruitment/my/applications/" + id + "/supplement"
      ) {
        expect(request.headers()["if-match"]).toBe("1");
        expect(request.headers()["idempotency-key"]).toMatch(/^[a-f0-9-]{36}$/);
        message = request.postDataJSON().text;
        revision++;
        state = "reviewing";
        return route.fulfill({ json: data() });
      }
      if (
        url.pathname ===
        "/api/recruitment/my/applications/" + id + "/withdraw"
      ) {
        expect(request.headers()["if-match"]).toBe("2");
        revision++;
        state = "withdrawn";
        message = "";
        return route.fulfill({ json: data() });
      }
      if (url.pathname === "/api/recruitment/my/applications/" + id)
        return route.fulfill({ json: data() });
      return route.fulfill({ status: 404, json: { error: "不存在" } });
    }
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 404, json: { error: "合成未定义" } });
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/joinus/apply?view=mine");
  const selected = page
    .getByRole("navigation", { name: "招募申请中心功能" })
    .locator('[aria-current="page"]');
  await expect(selected).toHaveCSS("color", "rgb(255, 254, 250)", {
    timeout: 15000,
  });
  await expect(selected).toHaveCSS("background-color", /^rgb\(/);
  await page.getByRole("link", { name: "执书委员", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(id + "$"));
  await expect(page.getByText("合成公开意见")).toBeVisible();
  await expect(page.getByText("禁止显示的合成内部备注")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "办理时间线" })).toBeVisible();
  await page.getByLabel("补充材料", { exact: true }).fill("合成补充资料");
  await page.getByRole("button", { name: "提交补充材料" }).click();
  await expect(page.getByText("合成补充资料", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "提交补充材料" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "撤回申请", exact: true }).click();
  await page.getByRole("button", { name: "确认撤回", exact: true }).click();
  await expect(page.getByText("申请已撤回。", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "撤回申请", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("已撤回", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("禁止显示的合成内部备注")).toHaveCount(0);
  await page.goto("/joinus/apply/APP-87654321-1234-4234-8234-123456789012");
  await expect(page.getByRole("alert")).toContainText("当前申请不可访问");
});

test("guest lookup is credential gated, works while closed, and never puts secrets in URL or storage", async ({
  page,
  baseURL,
}) => {
  let denied = true;
  let calls = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/recruitment/track") {
      calls++;
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({
        application_id: id,
        withdrawal_token: credential,
      });
      if (denied)
        return route.fulfill({ status: 404, json: { error: "查无记录" } });
      return route.fulfill({
        json: {
          application_id: id,
          role_id: "collector",
          status: "pending",
          workflow_status: "pending",
          revision: 1,
          created_at: date,
          updated_at: date,
          expires_at: null,
          review_note: null,
          timeline: [],
          messages: [],
          allowed_actions: ["withdraw"],
        },
      });
    }
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ status: 404, json: { error: "关闭" } });
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/joinus/apply?view=mine");
  const selected = page
    .getByRole("navigation", { name: "招募申请中心功能" })
    .locator('[aria-current="page"]');
  await expect(selected).toHaveCSS("color", "rgb(255, 254, 250)", {
    timeout: 15000,
  });
  await expect(selected).toHaveCSS("background-color", /^rgb\(/);
  await page.getByLabel("申请编号", { exact: true }).fill(id);
  await page.getByLabel("受理凭据", { exact: true }).fill(credential);
  await page.getByRole("button", { name: "查询申请", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("当前申请不可访问");
  await expect(page.getByRole("region", { name: "申请办理详情" })).toHaveCount(
    0,
  );
  denied = false;
  await page.getByRole("button", { name: "查询申请", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "申请办理详情" }),
  ).toBeVisible();
  await expect(page.getByLabel("受理凭据", { exact: true })).toHaveValue("");
  expect(calls).toBe(2);
  expect(
    await page.evaluate(
      (secret) =>
        [
          location.href,
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
        ].some((value) => value.includes(secret)),
      credential,
    ),
  ).toBe(false);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

test("all verified available positions reach the application center even when actual intake is closed", async ({
  page,
  baseURL,
}) => {
  let writes = 0;
  const positions = [
    ["collector", "执书委员"],
    ["writer", "执笔委员"],
    ["reviewer", "审定委员"],
    ["publicity", "宣传委员"],
  ] as const;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    if (url.pathname === "/api/recruitment")
      return route.fulfill({
        json: {
          open: false,
          workflow_enabled: false,
          notice_version: "test",
          privacy_notice: "合成",
          withdrawal_supported: true,
          contacts: [],
          roles: positions.map(([id, name]) => ({
            id,
            name,
            description: "合成岗位",
            duties: [],
            requirements: [],
            collaboration: "",
            workload: null,
            status: "recruiting",
          })),
        },
      });
    if (url.pathname.startsWith("/api/")) {
      if (route.request().method() !== "GET") writes++;
      return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
    }
    return route.continue();
  });
  await page.goto("/joinus");
  await expect(page.getByText("可申请", { exact: true })).toHaveCount(4, {
    timeout: 15000,
  });
  for (const [id, name] of positions) {
    await page
      .getByRole("button", { name: "申请岗位 " + name, exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp("/joinus/apply\\?position=" + id + "$"),
    );
    await expect(page.getByText("在线招募申请当前未开放")).toBeVisible();
    await expect(page.getByLabel(/联系邮箱/)).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "加入我们" })
      .click();
    await expect(page.getByText("可申请", { exact: true })).toHaveCount(4, {
      timeout: 15000,
    });
  }
  await page.getByRole("button", { name: "咨询岗位 审定委员" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "申请岗位", exact: true })
    .click();
  await expect(page).toHaveURL(/position=reviewer$/);
  await page.getByRole("link", { name: "我的申请", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "我的申请", level: 1 }),
  ).toBeVisible();
  expect(writes).toBe(0);
});
