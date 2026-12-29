import { expect, test } from "@playwright/test";

const fixtures = [
  {
    tab: "committee",
    endpoint: "/api/committee-history",
    heading: "编辑：",
    fields: { body: "合成正文", event_date: "2026-01-01", status: "published" },
  },
  {
    tab: "topics",
    endpoint: "/api/topics",
    heading: "编辑：",
    fields: {
      summary: "合成摘要",
      sort_mode: "chronology",
      display_order: 0,
      status: "published",
      records: [],
    },
  },
  {
    tab: "commemorations",
    endpoint: "/api/commemorations",
    heading: "编辑：",
    fields: {
      month: 1,
      day: 1,
      event_year: 2026,
      yearsSince: 0,
      enabled: true,
      description: "合成说明",
    },
  },
  {
    tab: "biography",
    endpoint: "/api/biographies",
    heading: "编辑列传",
    fields: { body: "合成正文", status: "published", person_name: "合成人物" },
  },
  {
    tab: "timeline",
    endpoint: "/api/timeline",
    heading: "添加 / 更新年表来源",
    fields: {
      source_type: "record",
      event_date: "2026-01-01",
      summary: "合成摘要",
      importance: 1,
      display_order: 0,
    },
  },
  {
    tab: "materials",
    endpoint: "/api/materials",
    heading: "编辑素材",
    fields: {
      content: "合成正文",
      material_type: "text",
      submitter_id: 11,
      status: "submitted",
      decision: null,
    },
  },
] as const;

for (const fixture of fixtures) {
  test(`长列表中编辑按钮将用户带到明确的编辑面板：${fixture.tab}`, async ({
    page,
  }) => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      id: index + 1,
      revision: 2,
      access_level: 0,
      title: `合成条目 ${index + 1}`,
      source_id: index + 1,
      ...fixture.fields,
    }));
    const writes: string[] = [];
    const revisions: Array<string | undefined> = [];
    await page.addInitScript(() => {
      localStorage.setItem("admin_token", "synthetic-editor-focus");
    });
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        writes.push(path);
        revisions.push(request.headers()["if-match"]);
        return route.fulfill({ json: { id: 1, revision: 3 } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 11,
            username: "fixture",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (path === fixture.endpoint) return route.fulfill({ json: rows });
      if (path === "/api/records")
        return route.fulfill({
          json: rows.map(({ id, title }) => ({
            id,
            title,
            access_level: 0,
            status: "approved",
          })),
        });
      return route.fulfill({ json: [] });
    });
    await page.goto(`/admin?tab=${fixture.tab}`);
    const selected =
      fixture.tab === "materials"
        ? page.getByRole("row").filter({
            has: page.getByRole("button", {
              name: "查看素材：合成条目 25",
              exact: true,
            }),
          })
        : page.locator("li.editorial-card").first();
    await expect(selected).toBeVisible();
    if (fixture.tab !== "materials") {
      const filterTrigger = page.getByRole("button", { name: /搜索与筛选$/ });
      await filterTrigger.click();
      const search = page.getByRole("searchbox", { name: /^搜索/ });
      await expect(search).toBeFocused();
      await expect(page.locator("li.editorial-card")).toHaveCount(25);
      await search.fill("合成条目 25");
      await search.press("Enter");
      await expect(page.locator("li.editorial-card")).toHaveCount(1);
      await expect(
        selected.getByRole("button", { name: /合成条目 25/ }),
      ).toBeVisible();
      await filterTrigger.click();
      await expect(search).toHaveValue("合成条目 25");
      await search.fill("");
      await page.keyboard.press("Escape");
      await expect(page.locator("li.editorial-card")).toHaveCount(1);
      await filterTrigger.click();
      await expect(search).toHaveValue("合成条目 25");
      await search.fill("");
      await search.press("Enter");
      await expect(page.locator("li.editorial-card")).toHaveCount(25);
      if (["committee", "topics", "commemorations"].includes(fixture.tab)) {
        await expect(
          page.getByRole("textbox", { name: "标题", exact: true }),
        ).toHaveCount(0);
        await page.getByRole("button", { name: "新增条目" }).click();
        await expect(
          page.getByRole("textbox", { name: "标题", exact: true }),
        ).toBeVisible();
        await expect(page.locator("li.editorial-card")).toHaveCount(25);
        await page.getByRole("button", { name: "取消", exact: true }).click();
        await expect(page.locator("li.editorial-card")).toHaveCount(25);
      }
      await selected.getByRole("button", { name: /合成条目 1/ }).click();
      await expect(
        selected.getByRole("region", { name: "条目预览" }),
      ).toBeVisible();
      await selected.getByRole("button", { name: "关闭预览" }).click();
      await expect(
        selected.getByRole("region", { name: "条目预览" }),
      ).toHaveCount(0);
      expect(writes).toEqual([]);
    }
    const openMaterialEditor = async () => {
      const lastMaterial = selected.getByRole("button", {
        name: "查看素材：合成条目 25",
        exact: true,
      });
      await expect(
        page.getByRole("button", { name: /^查看素材：/ }),
      ).toHaveCount(25);
      await expect(
        page.getByRole("button", { name: /^查看素材：/ }).last(),
      ).toHaveAccessibleName("查看素材：合成条目 25");
      await lastMaterial.click();
      const preview = page.getByRole("dialog", { name: "素材详情" });
      await expect(
        preview.getByRole("heading", { name: "合成条目 25", exact: true }),
      ).toBeVisible();
      expect(writes).toEqual([]);
      await preview.getByRole("button", { name: "编辑", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "编辑素材" }),
      ).toBeVisible();
      await expect(page.getByLabel("标题", { exact: true })).toHaveValue(
        "合成条目 25",
      );
    };
    if (fixture.tab === "materials") {
      await openMaterialEditor();
    } else {
      await selected
        .getByRole("button", {
          name: fixture.tab === "timeline" ? "编辑年表条目" : "编辑",
          exact: true,
        })
        .click();
    }
    if (fixture.tab !== "materials") {
      await expect(page.locator("li.editorial-card")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "取消", exact: true }),
      ).toBeVisible();
    }
    const focus =
      fixture.tab === "materials"
        ? page.getByLabel("标题", { exact: true })
        : page.getByRole("heading", { name: new RegExp(fixture.heading) });
    await expect(focus).toBeFocused();
    await expect(focus).toBeInViewport();
    expect(writes).toEqual([]);
    const geometry = await page.evaluate(() => {
      const layout = document.querySelector<HTMLElement>(".admin-layout")!;
      const main = document.querySelector<HTMLElement>(".admin-main")!;
      return {
        windowScroll: window.scrollY,
        layoutTop: layout.getBoundingClientRect().top,
        height: layout.clientHeight,
        mainHeight: main.clientHeight,
        viewport: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
      };
    });
    expect(geometry.windowScroll).toBe(0);
    expect(geometry.layoutTop).toBe(0);
    expect(geometry.height).toBe(geometry.viewport);
    expect(geometry.mainHeight).toBeLessThanOrEqual(geometry.viewport);
    expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.viewport);
    if (fixture.tab === "committee") {
      await page
        .getByLabel("正文", { exact: true })
        .fill("[b]合成实时预览[/b]");
      await expect(
        page
          .getByRole("region", { name: "正文实时预览" })
          .getByText("合成实时预览", { exact: true }),
      ).toBeVisible();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "取消", exact: true }).click();
      expect(writes).toEqual([]);
      await expect(
        page.getByRole("button", { name: "新增条目" }),
      ).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
      await selected.getByRole("button", { name: "编辑", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: /编辑：/ }),
      ).toBeInViewport();
      await page.getByRole("button", { name: "阅读预览", exact: true }).click();
      await expect(
        page.getByRole("region", { name: "正文实时预览" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "编辑正文", exact: true }).click();
      await expect(page.getByLabel("正文", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.screenshot({
        path: test.info().outputPath("committee-mobile-dark.png"),
      });
    }
    if (fixture.tab === "materials") {
      await page.getByRole("button", { name: "取消", exact: true }).click();
      await expect(page.getByText("编辑素材", { exact: true })).toHaveCount(0);
      expect(writes).toEqual([]);
      await openMaterialEditor();
      await page.getByLabel("标题", { exact: true }).fill("修订合成素材");
      await page.getByRole("button", { name: "保存素材", exact: true }).click();
      await expect.poll(() => writes).toEqual(["/api/materials/25"]);
      expect(revisions).toEqual(['"2"']);
    } else if (fixture.tab === "biography") {
      await page.getByLabel("列传标题", { exact: true }).fill("修订合成列传");
      await page.getByRole("button", { name: "保存列传", exact: true }).click();
      await expect.poll(() => writes).toEqual(["/api/biographies/1"]);
    }
  });
}

test("列传修订工作台只对照真实可读取快照，关闭后返回列表", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-biography-history"),
  );
  const writes: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        writes.push(path);
        return route.fulfill({ status: 403, json: { error: "测试只读" } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 11,
            username: "fixture",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (path === "/api/biographies")
        return route.fulfill({
          json: [
            {
              id: 19,
              revision: 3,
              access_level: 0,
              title: "合成列传",
              body: "当前正文",
              status: "published",
              person_name: "合成人物",
            },
          ],
        });
      if (path === "/api/biographies/19/revisions")
        return route.fulfill({
          json: [
            {
              id: 32,
              snapshot: JSON.stringify({ title: "修订二", body: "第二次史料" }),
              editor_kind: "committee",
              created_at: "2026-12-02",
            },
            {
              id: 31,
              snapshot: JSON.stringify({ title: "初稿", body: "第一次史料" }),
              editor_kind: "self",
              created_at: "2026-12-01",
            },
            {
              id: 30,
              snapshot: "损坏快照",
              editor_kind: "committee",
              created_at: "2026-11-30",
            },
          ],
        });
      return route.fulfill({ json: [] });
    },
  );
  await page.goto("/admin?tab=biography");
  await page.getByRole("button", { name: "查看修订历史" }).click();
  const history = page.getByRole("region", { name: "列传修订历史" });
  await history.getByRole("button", { name: "对照修订" }).click();
  const comparison = history.getByRole("region", { name: "列传修订对照" });
  await expect(
    comparison.getByText("第二次史料", { exact: true }),
  ).toBeVisible();
  await expect(
    comparison.getByText("第一次史料", { exact: true }),
  ).toBeVisible();
  await expect(comparison.getByText("损坏快照")).toHaveCount(0);
  await expect(
    history.getByText("存在无法读取的修订快照。", { exact: true }),
  ).toBeVisible();
  await comparison.getByRole("button", { name: "关闭对照" }).click();
  await expect(comparison).toHaveCount(0);
  await page.getByRole("button", { name: "返回列传管理" }).click();
  await expect(
    page.getByRole("button", { name: "查看修订历史" }),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("纪念日历按循环日期过滤可见条目，保留闰日与服务器周年，预选日期不落库", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-calendar"),
  );
  const writes: string[] = [];
  const base = {
    revision: 2,
    event_year: 2021,
    yearsSince: 5,
    enabled: true,
    related_record_ids: [],
    related_topic_ids: [],
    description: "合成纪念说明",
  };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        writes.push(path);
        return route.fulfill({ status: 403, json: { error: "只读" } });
      }
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 11,
            username: "fixture",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (path === "/api/commemorations")
        return route.fulfill({
          json: [
            {
              ...base,
              id: 21,
              title: "合成闰日",
              month: 2,
              day: 29,
              access_level: 0,
            },
            {
              ...base,
              id: 22,
              title: "合成二月条目",
              month: 2,
              day: 1,
              access_level: 0,
            },
            {
              ...base,
              id: 23,
              title: "合成不可见条目",
              month: 2,
              day: 29,
              access_level: 5,
            },
            {
              ...base,
              id: 24,
              title: "合成四月条目",
              month: 4,
              day: 2,
              access_level: 0,
            },
          ],
        });
      return route.fulfill({ json: [] });
    },
  );
  await page.goto("/admin?tab=commemorations");
  await page.getByRole("button", { name: "纪念日历", exact: true }).click();
  const calendar = page.getByRole("region", { name: "循环纪念日历" });
  await calendar.getByRole("combobox", { name: "日历月份" }).click();
  await page.getByRole("option", { name: "2月", exact: true }).click();
  await expect(
    calendar.getByRole("button", { name: "2月29日，1项纪念日" }),
  ).toBeVisible();
  await expect(calendar.getByRole("button", { name: /2月30日/ })).toHaveCount(
    0,
  );
  await calendar.getByRole("button", { name: "2月29日，1项纪念日" }).click();
  const visible = page.locator("li.editorial-card");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("合成闰日");
  await expect(visible).toContainText("5 周年");
  await expect(page.getByText("合成不可见条目")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(
    await calendar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await calendar.screenshot({
    path: test.info().outputPath("纪念日历-手机暗色.png"),
  });
  await page.getByRole("button", { name: "新增条目" }).click();
  await expect(page.getByLabel("月份", { exact: true })).toHaveValue("2");
  await expect(page.getByLabel("日期", { exact: true })).toHaveValue("29");
  await page.getByLabel("标题", { exact: true }).fill("合成无效日期");
  await page.getByLabel("日期", { exact: true }).fill("30");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("纪念日日期无效");
  expect(writes).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(calendar).toBeVisible();
  await calendar.getByRole("button", { name: "显示全部日期" }).click();
  await expect(visible).toHaveCount(3);
  expect(writes).toEqual([]);
});
