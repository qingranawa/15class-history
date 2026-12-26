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
        page.getByRole("heading", { name: "新增委员会史" }),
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
