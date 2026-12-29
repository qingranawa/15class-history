import { expect, test } from "@playwright/test";
test("comment moderation requires actual policy, independent review and revision", async ({
  page,
}) => {
  let role = "Reviewer",
    allowed = false,
    policy = false,
    writes = 0;
  let failReadback = true;
  const keys: string[] = [];
  const data = {
    id: "RC-00000000000000000000000000000009",
    author: "留声者-AABBCC",
    text: "合成待审正文",
    created_at: "2026-12-29T01:00:00Z",
    updated_at: "2026-12-29T01:00:00Z",
    record_id: 2,
    revision: 3,
    status: "pending",
    can_moderate: false,
    reason: null,
  };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-comments-admin"),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 1,
          username: "合成账户",
          role,
          accessLevel: 2,
          rosterVerified: false,
        },
      });
    if (url.pathname === "/api/record-comments/admin/config")
      return route.fulfill({
        json: {
          enabled: policy,
          posting_open: policy,
          policy_approved: policy,
          notice_version: policy ? "v1" : null,
          privacy_notice: null,
          moderation_enabled: policy,
        },
      });
    if (url.pathname === "/api/record-comments/admin") {
      if (writes === 1 && failReadback)
        return route.fulfill({ status: 503, json: { error: "合成读回失败" } });
      return route.fulfill({
        json: {
          items: writes ? [] : [{ ...data, can_moderate: allowed }],
          total: writes ? 0 : 1,
          page: 1,
          page_size: 20,
          can_moderate: allowed,
          statistics: {
            pending: writes ? 0 : 1,
            approved: writes,
            rejected: 0,
            withdrawn: 0,
            active: 1,
          },
        },
      });
    }
    if (
      url.pathname ===
      "/api/record-comments/admin/RC-00000000000000000000000000000009"
    ) {
      expect(route.request().method()).toBe("PUT");
      expect(route.request().headers()["if-match"]).toBe('"3"');
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[a-f0-9-]{36}$/,
      );
      expect(route.request().postDataJSON()).toEqual({
        action: "approve",
        reason: "合成审议",
        review_confirmed: true,
      });
      keys.push(route.request().headers()["idempotency-key"] || "");
      writes++;
      return route.fulfill({
        json: { ...data, status: "approved", revision: 4 },
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/admin?tab=comments");
  await expect(page.getByRole("heading", { name: "评论审议" })).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText(/政策尚未启用/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "审核", exact: true }),
  ).toHaveCount(0);
  policy = true;
  allowed = true;
  await page.reload();
  await page.getByRole("button", { name: "审核", exact: true }).click();
  const approve = page.getByRole("button", { name: "通过并公开" });
  await expect(approve).toBeDisabled();
  await page.getByLabel("审核意见").fill("合成审议");
  await expect(approve).toBeDisabled();
  await page.getByLabel(/已独立核查内容适当/).check();
  page.once("dialog", (dialog) => dialog.accept());
  await approve.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "审核结果尚待核对" }),
  ).toBeVisible();
  await expect(page.getByLabel("审核意见")).toHaveValue("合成审议");
  await expect(page.getByText("审核通过。")).toHaveCount(0);
  failReadback = false;
  page.once("dialog", (dialog) => dialog.accept());
  await approve.click();
  await expect(page.getByText("审核通过。")).toBeVisible();
  await expect(
    page.getByText("当前评论只读。服务器未授权本项审核操作。"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "通过并公开" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "拒绝评论" })).toHaveCount(0);
  expect(writes).toBe(2);
  expect(keys[0]).toBe(keys[1]);
});

test("评论按真实史事编号筛选，已公开评论仅提供合法权利工单入口", async ({
  page,
}) => {
  const row = {
    id: "RC-00000000000000000000000000000077",
    author: "留声者-合成",
    text: "合成已审评论",
    created_at: "2026-12-29T02:00:00Z",
    updated_at: "2026-12-29T02:00:00Z",
    record_id: 77,
    revision: 2,
    status: "approved",
    can_moderate: false,
    reason: null,
  };
  const requested: string[] = [];
  let writes = 0;
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-comment-filter"),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 1,
          username: "合成审核员",
          role: "Reviewer",
          accessLevel: 2,
          rosterVerified: false,
        },
      });
    if (url.pathname === "/api/record-comments/admin/config")
      return route.fulfill({
        json: {
          enabled: true,
          posting_open: true,
          policy_approved: true,
          notice_version: "v1",
          privacy_notice: null,
          moderation_enabled: true,
        },
      });
    if (url.pathname === "/api/record-comments/admin") {
      requested.push(url.searchParams.get("record_id") ?? "all");
      const show =
        url.searchParams.get("status") === "approved" &&
        (!url.searchParams.has("record_id") ||
          url.searchParams.get("record_id") === "77");
      return route.fulfill({
        json: {
          items: show ? [row] : [],
          total: show ? 1 : 0,
          page: 1,
          page_size: 20,
          can_moderate: true,
          statistics: {
            pending: 0,
            approved: 1,
            rejected: 0,
            withdrawn: 0,
            active: 0,
          },
        },
      });
    }
    if (route.request().method() !== "GET") writes++;
    return route.fulfill({ json: [] });
  });
  await page.goto("/admin?tab=comments");
  await expect(page.getByRole("heading", { name: "评论审议" })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "评论搜索与筛选" }).click();
  await page
    .getByRole("searchbox", { name: "关联史事编号", exact: true })
    .fill("77x");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect(page.getByText("请输入有效的正整数史事编号。")).toBeVisible();
  expect(requested).not.toContain("77x");
  await page
    .getByRole("searchbox", { name: "关联史事编号", exact: true })
    .fill("77");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect.poll(() => requested.includes("77")).toBe(true);
  await page.getByRole("button", { name: "已公开 1", exact: true }).click();
  await page.getByRole("button", { name: "查看", exact: true }).click();
  const detail = page.getByRole("region", { name: "评论详情" });
  await expect(detail.getByText("合成已审评论")).toBeVisible();
  await expect(
    detail.getByRole("link", { name: "权利保障工单" }),
  ).toHaveAttribute("href", "/rights/ticket?type=other_rights&record=77");
  await expect(
    detail.getByRole("button", { name: /隐藏|恢复|删除|审核/ }),
  ).toHaveCount(0);
  await detail.getByRole("button", { name: "返回评论列表" }).click();
  await expect(
    page.getByRole("button", { name: "移除条件：关联史事编号" }),
  ).toContainText("77");
  await page.getByRole("button", { name: "评论搜索与筛选" }).click();
  await expect(
    page.getByRole("searchbox", { name: "关联史事编号", exact: true }),
  ).toHaveValue("77");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "移除条件：关联史事编号" }).click();
  await page.getByRole("button", { name: "评论搜索与筛选" }).click();
  await expect(
    page.getByRole("searchbox", { name: "关联史事编号", exact: true }),
  ).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect.poll(() => requested.at(-1)).toBe("all");
  expect(writes).toBe(0);
});
