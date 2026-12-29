import { expect, test } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

for (const width of [1440, 390]) {
  test(`编纂工作区标题、主操作和空状态一致 ${width}px`, async ({ page }) => {
    const fixture = await startAdminRecordFixture();
    try {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(
        (token) => localStorage.setItem("admin_token", token),
        fixture.tokens[0],
      );
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      });
      const main = page.getByRole("main", { name: "管理工作区" });
      await page.goto("/admin?tab=published");
      await expect(
        main.getByRole("heading", { name: "已发布史事", exact: true }),
      ).toBeVisible();
      await expect(
        main.getByRole("heading", { name: "全部史事", exact: true }),
      ).toHaveCount(0);
      await page.goto("/admin?tab=review");
      const action = main.getByRole("button", { name: "预览审核：合成待审" });
      await expect(action).toBeVisible();
      expect(
        await action.evaluate((el) => getComputedStyle(el).backgroundColor),
      ).not.toBe("rgba(0, 0, 0, 0)");
      await action.click();
      await expect(
        main.getByRole("button", { name: "返回史事列表" }),
      ).toBeVisible();
      await expect(
        main.getByRole("button", { name: "通过并发布" }),
      ).toBeVisible();
      await main.getByRole("button", { name: "返回史事列表" }).click();
      await expect(action).toBeVisible();

      for (const [tab, heading, create] of [
        ["committee", "委员会史", "新增条目"],
        ["topics", "专题史", "新增条目"],
        ["timeline", "大事年表", "添加年表条目"],
        ["commemorations", "纪念日", "新增条目"],
        ["drafts", "草稿与退回稿件", "新建稿件"],
      ]) {
        await page.goto("/admin?tab=" + tab);
        const header = main.locator(".admin-workspace-heading");
        await expect(
          header.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
        const toolbar = main.locator(".workspace-search__toolbar");
        await expect(
          toolbar.getByRole("button", { name: create, exact: true }),
        ).toBeVisible();
        await expect(
          main
            .locator(".workspace-search__toolbar")
            .getByRole("button", { name: /搜索与筛选/ }),
        ).toBeVisible();
        if (tab === "committee" || tab === "topics" || tab === "timeline")
          await expect(main.locator(".ui-state--empty")).toBeVisible();
      }
    } finally {
      await fixture.close();
    }
  });
}
