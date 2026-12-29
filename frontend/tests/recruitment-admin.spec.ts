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
  mail_status: "failed",
  mail_detail: "rejected",
  mail_attempts: 1,
  created_at: "2026-12-29T00:00:00Z",
  updated_at: "2026-12-29T00:00:00Z",
  revision: 2,
  review_note: "",
  internal_note: "",
  history: [],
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
    if (url.pathname === base + "/" + id + "/review") {
      reviewWrites++;
      expect(route.request().headers()["if-match"]).toBe('"2"');
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[0-9a-f-]{36}$/,
      );
      expect(route.request().postDataJSON()).toEqual({
        status: "reviewing",
        review_note: "合成审阅",
        internal_note: "",
      });
      detail = {
        ...detail,
        status: "reviewing",
        revision: 3,
        review_note: "合成审阅",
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
  const dialog = page.getByRole("dialog", { name: "招募申请详情" });
  await expect(dialog.getByText("synthetic@example.invalid")).toBeVisible();
  await selectSharedOption(
    dialog.getByRole("combobox", { name: "申请状态" }),
    "reviewing",
  );
  await dialog.getByLabel("审核意见", { exact: true }).fill("合成审阅");
  await dialog.getByRole("button", { name: "保存审核结果" }).click();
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
