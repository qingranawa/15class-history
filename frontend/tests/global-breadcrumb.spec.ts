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
  test.setTimeout(300000);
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
  for (const width of [1440, 1024, 768, 390, 320]) {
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
        // A fixed chevron must contribute its full intrinsic width; when all
        // labels fit, no label should be ellipsized simply by flex sizing.
        const sizing = await nav.evaluate((el) => {
          const list = el.querySelector("ol")!;
          const items = [...list.children].filter(
            (item) => getComputedStyle(item).display !== "none",
          );
          let naturalWidth =
            (items.length - 1) * parseFloat(getComputedStyle(list).columnGap);
          const labels = items.map((item) => {
            const label = item.querySelector("a, span") as HTMLElement;
            const range = document.createRange();
            range.selectNodeContents(label);
            const arrow = item.querySelector("i");
            naturalWidth += range.getBoundingClientRect().width;
            if (arrow) {
              naturalWidth +=
                parseFloat(getComputedStyle(arrow).width) +
                parseFloat(getComputedStyle(item).columnGap);
            }
            return {
              text: label.textContent,
              clipped: label.scrollWidth > label.clientWidth + 1,
            };
          });
          return { naturalWidth, availableWidth: list.clientWidth, labels };
        });
        if (sizing.naturalWidth <= sizing.availableWidth - 1) {
          expect(sizing.labels.filter((label) => label.clipped)).toEqual([]);
        }
        expect(
          sizing.labels.find((label) => label.text === "首页")?.clipped ??
            false,
        ).toBe(false);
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

test("breadcrumb only truncates long labels when space is genuinely constrained", async ({
  page,
}) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/rights/ticket/delete");
  const nav = page.getByRole("navigation", { name: "面包屑", exact: true });
  await expect(nav).toBeVisible();
  await nav.evaluate((el) => {
    const links = el.querySelectorAll("a");
    links[1]!.textContent = "合成测试长栏目名称".repeat(3);
    links[2]!.textContent = "合成测试长标题".repeat(2);
  });
  await page.evaluate(() => document.fonts.ready);
  const measure = () =>
    nav.evaluate((el) => ({
      overflow: el.scrollWidth > el.clientWidth + 1,
      clipped: [...el.querySelectorAll("a, span")].map(
        (label) => label.scrollWidth > label.clientWidth + 1,
      ),
    }));
  expect(await measure()).toEqual({
    overflow: false,
    clipped: [false, false, false, false],
  });
  await page.setViewportSize({ width: 320, height: 900 });
  const narrow = await measure();
  expect(narrow.overflow).toBe(false);
  expect(narrow.clipped[0]).toBe(false);
  expect(narrow.clipped.slice(1).some(Boolean)).toBe(true);
});
