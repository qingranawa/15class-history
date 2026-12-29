import { expect, test, type Page, type Route } from "@playwright/test";
import { selectSharedOption } from "./helpers/select";
const token = "synthetic-recruitment-admin";
const id = "APP-10000000-0000-4000-8000-000000000001";
const roles = ["collector", "writer", "reviewer", "publicity"];
const identity = {
  id: 1,
  username: "合成主任",
  role: "Chairperson",
  accessLevel: 5,
  rosterVerified: false,
};
const sample = {
  application_id: id,
  name: "合成申请者",
  role_id: "writer",
  email: "synthetic@example.invalid",
  wechat: "synthetic-contact",
  reason: "合成申请理由",
  experience: "",
  notes: "",
  status: "pending",
  workflow_status: "pending",
  assigned_to: null as number | null,
  allowed_actions: ["accept_intake"],
  role_understanding: "合成岗位理解",
  materials: "合成材料说明",
  messages: [] as { id: number; kind: string; text: string; at: string }[],
  timeline: [] as { action: string; status: string; at: string }[],
  mail_status: "failed",
  mail_detail: "rejected",
  mail_attempts: 1,
  created_at: "2026-12-29T00:00:00Z",
  updated_at: "2026-12-29T00:00:00Z",
  revision: 2,
  review_note: "",
  internal_note: "",
  history: [
    {
      action: "mail_result",
      status: "delivered",
      at: "2026-12-29T00:00:00Z",
      actor_id: null,
    },
  ],
};
const config = {
  open: false,
  requested_open: false,
  revision: 3,
  recruitment_email: null,
  privacy_notice: "合成说明",
  notice_version: "v1",
  readiness: { ready: false, missing: ["测试邮件尚未配置"] },
  roles: roles.map((id) => ({
    id,
    name: id,
    description: "合成简介",
    duties: ["合成职责"],
    requirements: ["合成条件"],
    collaboration: "合成协作",
    workload: null,
    status: "pending",
  })),
  contacts: [
    {
      id: "chairperson",
      title: "主任",
      name: "合成主任",
      wechat: "synthetic",
      public: true,
      consent_confirmed: true,
    },
    {
      id: "deputy",
      title: "副主任",
      name: "",
      wechat: "",
      public: false,
      consent_confirmed: false,
    },
  ],
};
async function setup(
  page: Page,
  onRequest: (route: Route, url: URL) => Promise<void> | undefined,
  role = "Chairperson",
) {
  await page.addInitScript(
    (value) => localStorage.setItem("admin_token", value),
    token,
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: { ...identity, role } });
      return onRequest(route, url) ?? route.fulfill({ json: [] });
    },
  );
}
test("主任招募列表分页、详情、状态审核与邮件重试独立执行", async ({ page }) => {
  let detail = { ...sample },
    pages: number[] = [],
    reviewWrites = 0,
    mailWrites = 0;
  await setup(page, (route, url) => {
    const base = "/api/recruitment/admin/applications";
    if (url.pathname === base) {
      const n = Number(url.searchParams.get("page") ?? 1);
      pages.push(n);
      return route.fulfill({
        json: {
          items: n === 1 ? [detail] : [],
          total: 21,
          page: n,
          page_size: 20,
        },
      });
    }
    if (url.pathname === base + "/" + id)
      return route.fulfill({ json: detail });
    if (url.pathname === base + "/" + id + "/workflow") {
      reviewWrites++;
      expect(route.request().headers()["if-match"]).toBe('"2"');
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[0-9a-f-]{36}$/,
      );
      expect(route.request().postDataJSON()).toEqual({
        action: "accept_intake",
        internal_note: "合成审阅",
      });
      detail = {
        ...detail,
        status: "reviewing",
        workflow_status: "reviewing",
        allowed_actions: ["assign", "contact"],
        revision: 3,
        internal_note: "合成审阅",
      };
      return route.fulfill({ json: detail });
    }
    if (url.pathname === base + "/" + id + "/retry-mail") {
      mailWrites++;
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[0-9a-f-]{36}$/,
      );
      detail = {
        ...detail,
        mail_status: "sent",
        mail_detail: "delivered",
        mail_attempts: 2,
        revision: 4,
      };
      return route.fulfill({ json: detail });
    }
  });
  await page.goto("/admin?tab=recruitment");
  await expect(page.getByRole("heading", { name: "招募管理" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "招募申请列表" }),
  ).toBeVisible();
  await expect(page.getByText("synthetic@example.invalid")).toHaveCount(0);
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.getByText("当前筛选没有申请。")).toBeVisible();
  await page.getByRole("button", { name: "上一页" }).click();
  await page.getByRole("button", { name: "查看与审核" }).click();
  const dialog = page.getByRole("region", { name: "招募申请详情" });
  await expect(dialog.getByText("synthetic@example.invalid")).toBeVisible();
  await expect(dialog.getByText(/邮件投递结果 · 已投递/)).toBeVisible();
  await selectSharedOption(
    dialog.getByRole("combobox", { name: "办理动作" }),
    "accept_intake",
  );
  await dialog.getByLabel("内部备注", { exact: true }).fill("合成审阅");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(
    dialog.getByText("已重新读取最新内容，请核对后再提交。"),
  ).toBeVisible();
  await expect.poll(() => reviewWrites).toBe(1);
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "重试通知邮件" }).click();
  await expect(dialog.getByText("已投递 · 尝试 2 次")).toBeVisible();
  expect(mailWrites).toBe(1);
  expect(pages).toContain(2);
});
test("非主任级不显示入口且直接访问不发出招募请求", async ({ page }) => {
  let calls = 0;
  await setup(
    page,
    (route, url) => {
      if (url.pathname.startsWith("/api/recruitment")) {
        calls++;
        return route.fulfill({ status: 403, json: { error: "forbidden" } });
      }
    },
    "Reviewer",
  );
  await page.goto("/admin?tab=recruitment");
  await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
  await expect(page.getByRole("link", { name: "招募管理" })).toHaveCount(0);
  expect(calls).toBe(0);
});
test("配置区保持服务端实际未开放，修改联系人撤销原公开同意", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let saved = 0,
    data = { ...config, contacts: config.contacts.map((c) => ({ ...c })) };
  await setup(page, (route, url) => {
    if (url.pathname.endsWith("/applications"))
      return route.fulfill({
        json: { items: [], total: 0, page: 1, page_size: 20 },
      });
    if (url.pathname.endsWith("/config")) {
      if (route.request().method() === "PUT") {
        saved++;
        expect(route.request().headers()["if-match"]).toBe('"3"');
        const body = route.request().postDataJSON();
        expect(body.contacts[0].consent_confirmed).toBe(false);
        expect(body.contacts[0].public).toBe(false);
        expect(body.open).toBe(false);
        data = {
          ...data,
          ...body,
          revision: 4,
          open: false,
          requested_open: false,
        };
      }
      return route.fulfill({ json: data });
    }
  });
  await page.goto("/admin?tab=recruitment");
  await page.getByRole("button", { name: "招募配置" }).click();
  await expect(page.getByText("线上申请入口：未开放")).toBeVisible();
  await expect(page.getByText("测试邮件尚未配置")).toBeVisible();
  const section = page
    .getByRole("heading", { name: "主任", exact: true })
    .locator("..");
  await expect(
    section.getByLabel("公开联系方式", { exact: true }),
  ).toBeChecked();
  await section.getByLabel("微信号").fill("synthetic-revised");
  await expect(
    section.getByLabel("已取得本人公开同意并留存依据"),
  ).not.toBeChecked();
  await expect(
    section.getByLabel("公开联系方式", { exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "保存招募配置" }).click();
  await expect(
    page.getByText("已重新读取最新内容，请核对后再提交。"),
  ).toBeVisible();
  expect(saved).toBe(1);
  expect(
    await page
      .locator("#admin-main-content")
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
});

test("recruitment workflow uses only server-allowed actions, active handlers, feedback and no appointment", async ({
  page,
}) => {
  // Five sequential real interactions, each with an independent read-back.
  test.setTimeout(90000);
  let detail = { ...sample, allowed_actions: ["accept_intake"] };
  const writes: Record<string, unknown>[] = [];
  let unexpected = 0;
  await setup(page, (route, url) => {
    const base = "/api/recruitment/admin/applications";
    if (url.pathname === base)
      return route.fulfill({
        json: { items: [detail], total: 1, page: 1, page_size: 20 },
      });
    if (url.pathname === base + "/" + id)
      return route.fulfill({ json: detail });
    if (url.pathname === "/api/recruitment/admin/handlers")
      return route.fulfill({
        json: {
          items: [
            { id: 21, username: "合成审核员", role: "ExecutiveDeputyChair" },
          ],
        },
      });
    if (url.pathname === base + "/" + id + "/workflow") {
      expect(route.request().headers()["if-match"]).toBe(
        `"${detail.revision}"`,
      );
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[a-f0-9-]{36}$/,
      );
      const body = route.request().postDataJSON();
      writes.push(body);
      if (body.action === "accept_intake")
        detail = {
          ...detail,
          status: "reviewing",
          workflow_status: "reviewing",
          allowed_actions: ["assign", "request_supplement"],
          revision: detail.revision + 1,
        };
      else if (body.action === "assign")
        detail = {
          ...detail,
          assigned_to: 21,
          revision: detail.revision + 1,
          allowed_actions: ["request_supplement"],
        };
      else if (body.action === "request_supplement")
        detail = {
          ...detail,
          status: "reviewing",
          workflow_status: "supplement",
          revision: detail.revision + 1,
          allowed_actions: ["contact"],
          messages: [
            {
              id: 1,
              kind: "supplement_request",
              text: body.message,
              at: sample.updated_at,
            },
          ],
        };
      else if (body.action === "contact")
        detail = {
          ...detail,
          status: "contact",
          workflow_status: "contact",
          revision: detail.revision + 1,
          allowed_actions: ["approve", "reject"],
          messages: [
            ...detail.messages,
            {
              id: 2,
              kind: "contact",
              text: body.message,
              at: sample.updated_at,
            },
          ],
        };
      else if (body.action === "approve")
        detail = {
          ...detail,
          status: "accepted",
          workflow_status: "accepted",
          revision: detail.revision + 1,
          allowed_actions: [],
          messages: [
            ...detail.messages,
            {
              id: 3,
              kind: "decision",
              text: body.message,
              at: sample.updated_at,
            },
          ],
        };
      return route.fulfill({ json: detail });
    }
    if (route.request().method() !== "GET") {
      unexpected++;
      return route.fulfill({
        status: 403,
        json: { error: "outside workflow" },
      });
    }
  });
  await page.goto("/admin?tab=recruitment");
  await page.getByRole("button", { name: "查看与审核" }).click();
  const dialog = page.getByRole("region", { name: "招募申请详情" });
  const select = dialog.getByRole("combobox", { name: "办理动作" });
  await select.click();
  await expect(page.getByRole("option", { name: "审核通过" })).toHaveCount(0);
  await page.getByRole("option", { name: "登记受理" }).click();
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(
    dialog.getByText("已重新读取最新内容，请核对后再提交。"),
  ).toBeVisible();
  await selectSharedOption(select, "assign");
  await selectSharedOption(
    dialog.getByRole("combobox", { name: "审核人员" }),
    "21",
  );
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("账号 #21", { exact: true })).toBeVisible();
  await selectSharedOption(select, "request_supplement");
  await dialog.getByLabel("向申请人公开的正式内容").fill("合成补料要求");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("合成补料要求", { exact: true })).toBeVisible();
  await selectSharedOption(select, "contact");
  await dialog.getByLabel("向申请人公开的正式内容").fill("合成交流确认");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("合成交流确认", { exact: true })).toBeVisible();
  await selectSharedOption(select, "approve");
  await dialog.getByLabel("向申请人公开的正式内容").fill("合成正式审核决定");
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(
    dialog.getByText("当前没有服务端核准的审核操作。"),
  ).toBeVisible();
  await expect(
    dialog.getByText("合成正式审核决定", { exact: true }),
  ).toBeVisible();
  expect(writes.map((w) => w.action)).toEqual([
    "accept_intake",
    "assign",
    "request_supplement",
    "contact",
    "approve",
  ]);
  expect(unexpected).toBe(0);
});

test("workbench uses actual aggregate counts and links to requested pending filter", async ({
  page,
}) => {
  let stats = 0;
  await setup(page, (route, url) => {
    if (url.pathname === "/api/recruitment/admin/statistics") {
      stats++;
      return route.fulfill({
        json: {
          counts: {
            pending: 3,
            reviewing: 2,
            supplement: 1,
            contact: 4,
            accepted: 5,
            rejected: 1,
            withdrawn: 0,
          },
          total: 16,
        },
      });
    }
    if (url.pathname === "/api/recruitment/admin/applications") {
      expect(url.searchParams.get("status")).toBe("pending");
      return route.fulfill({
        json: { items: [sample], total: 1, page: 1, page_size: 20 },
      });
    }
  });
  await page.goto("/admin");
  await expect(
    page.getByRole("link", { name: "待受理招募申请 · 3" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "待办理招募申请 · 7" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "待受理招募申请 · 3" }).click();
  await expect(
    page.getByRole("region", { name: "招募申请列表" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "招募申请搜索与筛选" }).click();
  const applicationSearch = page.getByRole("searchbox", {
    name: "搜索申请编号",
    exact: true,
  });
  await expect(applicationSearch).toBeFocused();
  await applicationSearch.fill("AB");
  const searched = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname ===
        "/api/recruitment/admin/applications" &&
      new URL(request.url()).searchParams.get("search") === "AB",
  );
  await page.getByRole("button", { name: "应用搜索" }).click();
  await searched;
  await expect(
    page.getByRole("button", { name: "移除条件：搜索申请编号" }),
  ).toContainText("AB");
  await page.getByRole("button", { name: "招募申请搜索与筛选" }).click();
  await expect(applicationSearch).toHaveValue("AB");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "搜索与筛选 · 招募申请" }),
  ).toHaveCount(0);
  expect(stats).toBeGreaterThan(0);
});

test("recruitment preserves written feedback when actual readback fails", async ({
  page,
}) => {
  let detail = { ...sample, allowed_actions: ["request_supplement"] };
  let writes = 0,
    failedRead = false;
  await setup(page, (route, url) => {
    const base = "/api/recruitment/admin/applications";
    if (url.pathname === base)
      return route.fulfill({
        json: { items: [detail], total: 1, page: 1, page_size: 20 },
      });
    if (url.pathname === base + "/" + id) {
      if (failedRead)
        return route.fulfill({
          status: 503,
          json: { error: "synthetic unavailable" },
        });
      return route.fulfill({ json: detail });
    }
    if (url.pathname === base + "/" + id + "/workflow") {
      writes++;
      failedRead = true;
      detail = {
        ...detail,
        workflow_status: "supplement",
        status: "contact",
        revision: detail.revision + 1,
        allowed_actions: [],
      };
      return route.fulfill({ json: detail });
    }
  });
  await page.goto("/admin?tab=recruitment");
  await page.getByRole("button", { name: "查看与审核" }).click();
  const dialog = page.getByRole("region", { name: "招募申请详情" });
  await selectSharedOption(
    dialog.getByRole("combobox", { name: "办理动作" }),
    "request_supplement",
  );
  await dialog.getByLabel("向申请人公开的正式内容").fill("合成保留反馈");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "未能确认操作结果" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("向申请人公开的正式内容")).toHaveValue(
    "合成保留反馈",
  );
  expect(writes).toBe(1);
  await expect(
    dialog.getByRole("button", { name: "提交办理操作" }),
  ).toBeDisabled();
  page.once("dialog", (d) => d.dismiss());
  await dialog
    .getByRole("button", { name: "关闭", exact: true })
    .last()
    .click();
  await expect(dialog).toBeVisible();
});

for (const [width, theme] of [
  [390, "dark"],
  [1440, "light"],
] as const) {
  test(`招募列表在 ${width}px ${theme} 可直接操作，分页不拆行`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    const requests: string[] = [];
    await setup(page, (route, url) => {
      if (url.pathname === "/api/recruitment/admin/applications") {
        requests.push(url.search);
        const number = Number(url.searchParams.get("page") ?? 1);
        return route.fulfill({
          json: {
            items: number === 1 ? [sample] : [],
            total: 21,
            page: number,
            page_size: 20,
          },
        });
      }
      if (url.pathname.endsWith("/applications/" + id))
        return route.fulfill({ json: sample });
    });
    await page.goto("/admin?tab=recruitment");
    const list = page.getByRole("region", { name: "招募申请列表" });
    const row = list.getByRole("row").filter({ hasText: id });
    await expect(row.getByRole("cell")).toHaveCount(8, { timeout: 15_000 });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const action = row.getByRole("button", { name: "查看与审核" });
    const geometry = await list.evaluate((node) => {
      const region = node.getBoundingClientRect();
      const button = [...node.querySelectorAll("button")].find(
        (btn) => btn.textContent?.trim() === "查看与审核",
      );
      const bounds = button?.getBoundingClientRect();
      return {
        scrollWidth: node.scrollWidth,
        width: node.clientWidth,
        left: region.left,
        right: region.right,
        buttonX: bounds?.left ?? -1,
        buttonRight: bounds?.right ?? -1,
        buttonHeight: bounds?.height ?? 0,
      };
    });
    expect(geometry.buttonX).toBeGreaterThanOrEqual(geometry.left);
    expect(geometry.buttonRight).toBeLessThanOrEqual(geometry.right + 1);
    if (width === 390) {
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
      expect(geometry.buttonHeight).toBeGreaterThanOrEqual(44);
    }
    const previous = page.getByRole("button", { name: "上一页" });
    const next = page.getByRole("button", { name: "下一页" });
    expect((await previous.boundingBox())?.y).toBe(
      (await next.boundingBox())?.y,
    );
    await next.click();
    await expect(page.getByText("当前筛选没有申请。")).toBeVisible();
    await previous.click();
    await action.click();
    await expect(
      page.getByRole("region", { name: "招募申请详情" }),
    ).toBeVisible();
    expect(
      requests.some((query) => new URLSearchParams(query).get("page") === "2"),
    ).toBe(true);
  });
}
