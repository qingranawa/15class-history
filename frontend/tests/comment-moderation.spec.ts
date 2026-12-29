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
  expect(writes).toBe(2);
  expect(keys[0]).toBe(keys[1]);
});
