import { expect, test } from "@playwright/test";

test("supervisor all-records filters real lifecycle states and can return a pending draft", async ({ page }) => {
  const rows = ["draft", "rejected", "pending_review", "approved"].map((status, index) => ({
    id: index + 1, revision: 4, author_id: 20, access_level: 1, title: "合成稿件 " + status,
    grade: "八上", type: "zhengshi", status, date: "2026-09-01",
  }));
  const restricted = { ...rows[0]!, id: 9, access_level: 5, title: "合成超权限稿件" };
  await page.addInitScript(() => localStorage.setItem("admin_token", "synthetic-admin"));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/auth/me") return route.fulfill({ json: {
      id: 10, username: "合成总监制", role: "SupervisorGeneral", accessLevel: 4, rosterVerified: false,
    } });
    if (url.pathname === "/api/records") {
      const status = url.searchParams.get("status");
      return route.fulfill({ json: [...rows, restricted].filter((row) => !status || row.status === status) });
    }
    if (url.pathname === "/api/records/3/versions") return route.fulfill({ json: [{
      id: 31, record_id: 3, revision: 3, is_original: 1, is_default: 1, default_revision: 1,
      access_level: 1, sort_order: 0, status: "draft", name: "原文", body: "合成正文",
    }] });
    if (url.pathname === "/api/records/3/review" && request.method() === "POST") {
      const pending = rows[2]!;
      pending.status = "rejected";
      pending.revision++;
      return route.fulfill({ json: { status: pending.status, revision: pending.revision } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/admin.html?tab=records");
  const main = page.getByLabel("管理工作区");
  await expect(main.getByRole("heading", { name: "全部史事" })).toBeVisible();
  for (const row of rows) await expect(main.getByRole("button", { name: row.title })).toBeVisible();
  await expect(main.getByText(restricted.title)).toHaveCount(0);
  await main.getByLabel("稿件状态").selectOption("pending_review");
  await expect(main.getByRole("button", { name: rows[0]!.title })).toHaveCount(0);
  await main.getByRole("button", { name: rows[2]!.title }).click();
  const body = main.getByText("合成正文").first();
  await expect(body).toBeVisible();
  await expect(body).toHaveCSS("white-space", "pre-wrap");
  await expect(main.getByRole("button", { name: "提交审核", exact: true })).toHaveCount(0);
  await main.getByLabel("审核意见").fill("合成修改意见");
  const sent = page.waitForRequest((request) =>
    request.method() === "POST" && new URL(request.url()).pathname === "/api/records/3/review");
  await main.getByRole("button", { name: "驳回并退回" }).click();
  const request = await sent;
  expect(request.headers()["if-match"]).toBe('"4"');
  expect(request.headers()["idempotency-key"]).toBeTruthy();
  expect(request.postDataJSON()).toEqual({ action: "reject", comment: "合成修改意见" });
  await expect(main.getByRole("button", { name: rows[2]!.title })).toHaveCount(0);
  await main.getByLabel("稿件状态").selectOption("rejected");
  await expect(main.getByRole("button", { name: rows[2]!.title })).toBeVisible();
});
