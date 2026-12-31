import { expect, test } from "@playwright/test";

const routes = [
  ["/guide", "使用指南", []],
  ["/contribute", "投稿指南", []],
  ["/principle", "编纂宪章", []],
  ["/joinus", "加入我们", []],
  ["/joinus/apply", "岗位申请", ["/joinus"]],
  [
    "/joinus/apply/fixture",
    "申请详情",
    ["/joinus", "/joinus/apply", "/joinus/apply?view=mine"],
  ],
  ["/rights", "权利保障", []],
  ["/rights/ticket", "业务大厅", ["/rights"]],
  ["/rights/ticket/delete", "申请删除史事", ["/rights", "/rights/ticket"]],
  ["/rights/query", "工单查询", ["/rights"]],
  ["/announcements", "公告与文件", []],
  ["/announcements/documents", "委员会文件", ["/announcements"]],
  ["/mcp-connect", "Agent MCP 接入", []],
  ["/authorize-agent", "连接智能体", ["/account"]],
  ["/submit", "提交草稿", []],
  ["/login", "登录账户", []],
  ["/account", "个人事务中心", []],
] as const;

test("public routes share a semantic breadcrumb with real parents, no horizontal overflow", async ({
  page,
}, testInfo) => {
  test.setTimeout(180000);
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill({
      status: pathname === "/api/auth/me" ? 401 : 200,
      json:
        pathname === "/api/rights"
          ? {
              open: false,
              notice_version: "synthetic-v1",
              privacy_notice: "合成告知",
              types: [],
              attachments: { max_count: 0, max_bytes: 0, types: [] },
              anonymous_submission_enabled: false,
              tracking_enabled: true,
              guardian_consent_enabled: false,
            }
          : pathname === "/api/config/public"
            ? { defaultGrade: "八上" }
            : [],
    });
  });
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const [path, current, parents] of routes) {
        await page.goto(path);
        const nav = page.getByRole("navigation", {
          name: "面包屑",
          exact: true,
        });
        await expect(nav).toHaveCount(1);
        await expect(nav.locator('[aria-current="page"]')).toHaveText(current);
        await expect(nav.locator('[aria-current="page"]')).not.toHaveAttribute(
          "href",
        );
        expect(
          await nav
            .locator("a")
            .evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
        ).toEqual(["/", ...parents]);
        expect(
          await nav.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBeTruthy();
        if (
          path === "/rights/ticket/delete" ||
          path === "/announcements/documents" ||
          path === "/login"
        ) {
          await page.screenshot({
            path: testInfo.outputPath(
              path.replaceAll("/", "-").slice(1) +
                `-${width}-${colorScheme}.png`,
            ),
          });
        }
      }
    }
  }
  await page.goto("/rights/ticket/delete");
  const parent = page
    .getByRole("navigation", { name: "面包屑", exact: true })
    .getByRole("link", { name: "业务大厅" });
  await parent.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/rights\/ticket$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/rights\/ticket\/delete$/);
  await page.goto("/");
  await expect(
    page.getByRole("navigation", { name: "面包屑", exact: true }),
  ).toHaveCount(0);
});
