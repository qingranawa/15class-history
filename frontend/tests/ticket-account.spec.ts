import { expect, test } from "@playwright/test";
import { selectSharedOption } from "./helpers/select";
const ticket = "QR-0123456789abcdef0123456789abcdef";
const row = {
  case_id: ticket,
  type: "record_objection",
  status: "supplement",
  display_status: "supplement",
  created_at: "2026-12-29T00:00:00Z",
  updated_at: "2026-12-29T01:00:00Z",
};
const details = {
  ...row,
  record_id: null,
  description: "合成工单内容",
  feedback: "合成委员会回复",
  timeline: [
    { status: "pending", created_at: row.created_at, message: "合成提交" },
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
};
test("account ticket tab scopes list and opens shared detail without guest token", async ({
  page,
}) => {
  const filters: string[] = [];
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-ticket-identity"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 91,
            username: "synthetic_ticket_owner",
            role: "user",
            accessLevel: 1,
            rosterVerified: true,
          },
        });
      if (url.pathname === "/api/rights")
        return route.fulfill({
          json: {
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
          },
        });
      if (url.pathname === "/api/rights/mine") {
        expect(route.request().headers().authorization).toBe(
          "Bearer synthetic-ticket-identity",
        );
        filters.push(url.searchParams.get("status") ?? "");
        return route.fulfill({
          json: { items: [row], total: 1, page: 1, page_size: 20 },
        });
      }
      if (url.pathname === `/api/rights/cases/${ticket}`)
        return route.fulfill({ json: details });
      if (url.pathname === `/api/rights/cases/${ticket}/supplements`) {
        expect(route.request().headers().authorization).toBe(
          "Bearer synthetic-ticket-identity",
        );
        expect(route.request().postDataJSON()).not.toHaveProperty(
          "receipt_token",
        );
        return route.fulfill({
          json: {
            ...details,
            status: "processing",
            display_status: "processing",
            revision: 2,
          },
        });
      }
      return route.fulfill({ json: [] });
    },
  );
  await page.goto("/account?tab=tickets");
  await expect(
    page.getByRole("heading", { name: "我的工单", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "我的工单", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "工单身份核验" })).toHaveCount(
    0,
  );
  await selectSharedOption(
    page.getByRole("combobox", { name: "办理状态筛选" }),
    "supplement",
  );
  await expect.poll(() => filters.includes("supplement")).toBe(true);
  await page.getByRole("button", { name: "查看详情" }).click();
  await expect(page).toHaveURL(/ticketStatus=supplement.*ticket=QR-/);
  await expect(
    page.getByRole("combobox", { name: "办理状态筛选" }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("合成委员会回复", { exact: true })).toBeVisible();
  await expect(page.getByText("合成请求补料", { exact: true })).toBeVisible();
  await page.getByLabel("补充说明（选填）").fill("合成补充材料");
  await page.getByRole("button", { name: "提交补充材料" }).click();
  await expect(page.getByText("补充材料已登记。")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("combobox", { name: "办理状态筛选" })).toHaveText(
    "待补充材料",
  );
  await expect(page.getByRole("button", { name: "查看详情" })).toBeVisible();
});
