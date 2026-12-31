import { expect, test } from "@playwright/test";

test("personal center supports eight workspaces, history, mobile directory and permission-sensitive shortcuts", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-account-center"),
  );
  await page.route("**/api/**", async (route) => {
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
