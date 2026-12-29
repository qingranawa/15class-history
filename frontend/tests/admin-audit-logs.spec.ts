import { expect, test } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

test("操作日志服务端分页、真实筛选、详情和移动端操作", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const fixture = await startAdminRecordFixture();
  try {
    const insert = fixture.db.database.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,target_id,details,created_at) VALUES(?,?,?,?,?,'2026-01-01')",
    );
    for (let index = 0; index < 53; index++)
      insert.run(
        1,
        "update_record",
        "record",
        index + 1,
        "合成日志 <img src=x>",
      );
    insert.run(3, "approve_record", "record", 200, "合成审核");
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    const writes: string[] = [];
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET")
        writes.push(route.request().method() + " " + url.pathname);
      await route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/admin?tab=logs");
    const main = page.getByRole("main", { name: "管理工作区" });
    const table = main.getByRole("table", { name: "操作日志" });
    await expect(table).toBeVisible({ timeout: 15000 });
    await expect(main.getByText("54 条结果")).toBeVisible();
    await expect(main.getByText("第 1/2 页")).toBeVisible();
    const action = table.getByRole("button", { name: "查看日志详情" }).first();
    const box = await action.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await main.getByRole("button", { name: "下一页" }).click();
    await expect(main.getByText("第 2/2 页")).toBeVisible();
    await table.getByRole("button", { name: "查看日志详情" }).first().click();
    const detail = page.getByRole("dialog", { name: "操作日志详情" });
    await expect(
      detail.getByText("合成日志 <img src=x>", { exact: true }),
    ).toBeVisible();
    await expect(detail.locator("img")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await main.getByRole("button", { name: "操作日志搜索与筛选" }).click();
    const search = page.getByRole("dialog", { name: "搜索与筛选 · 操作日志" });
    await search.getByRole("searchbox").fill("合成监制");
    await search.getByRole("button", { name: "应用搜索" }).click();
    await expect(main.getByText("1 条结果")).toBeVisible();
    await expect(main.getByText("第 1/1 页")).toBeVisible();
    await expect(main.getByRole("button", { name: "下一页" })).toBeDisabled();
    await page.screenshot({
      path: testInfo.outputPath("logs-mobile-dark.png"),
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.screenshot({
      path: testInfo.outputPath("logs-desktop-light.png"),
    });
    expect(writes).toEqual([]);
  } finally {
    await fixture.close();
  }
});
