import { expect, test } from "@playwright/test";
import { selectSharedOption } from "./helpers/select";

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
]) {
  test(`new and existing manuscripts use one composer at ${viewport.width}px`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    const row = {
      id: 12,
      revision: 2,
      title: "合成已有稿件",
      grade: "八上",
      type: "zhengshi",
      status: "draft",
      access_level: 0,
      content: "合成已有正文",
      author_id: 10,
      date: "2026-01-02",
      related_character_ids: null,
    };
    const writes: { method: string; body: unknown }[] = [];
    await page.addInitScript(() =>
      localStorage.setItem("admin_token", "synthetic-composer"),
    );
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 10,
            username: "合成编纂",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (path === "/api/records" && req.method() === "GET")
        return route.fulfill({ json: [row] });
      if (path === "/api/records/12/versions")
        return route.fulfill({
          json: [
            {
              id: 31,
              revision: 2,
              record_id: 12,
              is_original: 1,
              is_default: 1,
              default_revision: 1,
              access_level: 0,
              sort_order: 0,
              status: "draft",
              name: "原文",
              body: row.content,
              notes: "合成注释",
              commentary: "合成史评",
            },
          ],
        });
      if (
        (path === "/api/records" && req.method() === "POST") ||
        (path === "/api/records/12" && req.method() === "PUT")
      ) {
        writes.push({ method: req.method(), body: req.postDataJSON() });
        return route.fulfill({ json: { id: 12, revision: 3 } });
      }
      return route.fulfill({ json: [] });
    });
    const chunks = new Set<string>();
    page.on("request", (req) => chunks.add(new URL(req.url()).pathname));
    await page.goto("/admin?tab=drafts");
    await expect(
      page.getByRole("button", { name: "新建稿件", exact: true }),
    ).toBeVisible();
    expect(
      [...chunks].filter((x) => /RecordComposerForm|RecordDetails/.test(x)),
    ).toEqual([]);
    await page.getByRole("button", { name: "新建稿件", exact: true }).click();
    let composer = page.locator("form.record-editor");
    const toolbar = composer.locator(".record-editor__toolbar");
    await expect(
      toolbar.getByRole("heading", { name: "新建稿件" }),
    ).toBeVisible();
    await expect(
      toolbar.getByRole("button", { name: "创建稿件" }),
    ).toBeVisible();
    await composer.getByLabel("标题", { exact: true }).fill("合成新稿件");
    await selectSharedOption(
      composer.getByRole("combobox", { name: "学期", exact: true }),
      "九下",
    );
    const body = composer.getByLabel("原文正文");
    if (viewport.width < 768) {
      await composer
        .getByRole("button", { name: "阅读预览", exact: true })
        .click();
      await toolbar.getByRole("button", { name: "创建稿件" }).click();
      await expect(body).toBeVisible();
      expect(writes).toHaveLength(0);
    }
    await body.fill("第一版");
    await body.fill("[b]第二版[/b]");
    await composer.getByRole("button", { name: "撤销正文修改" }).click();
    await expect(body).toHaveValue("第一版");
    await composer.getByRole("button", { name: "重做正文修改" }).click();
    await expect(body).toHaveValue("[b]第二版[/b]");
    if (viewport.width < 768) {
      await composer
        .getByRole("button", { name: "阅读预览", exact: true })
        .click();
      await expect(body).toBeHidden();
      await expect(
        composer.getByRole("region", { name: "正文实时预览" }),
      ).toBeVisible();
      await expect(composer.locator(".record-editor__paper strong")).toHaveText(
        "第二版",
      );
      await page.screenshot({ path: testInfo.outputPath("移动预览.png") });
      await composer
        .getByRole("button", { name: "编辑正文", exact: true })
        .click();
      await expect(body).toHaveValue("[b]第二版[/b]");
    } else {
      await expect(body).toBeVisible();
      await expect(
        composer.getByRole("region", { name: "正文实时预览" }),
      ).toBeVisible();
    }
    await body.fill(
      Array.from({ length: 40 }, () => "合成长正文用于验证滚动。").join("\n"),
    );
    await expect
      .poll(() => body.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
      .toBe(true);
    await composer.getByRole("button", { name: "撤销正文修改" }).click();
    await expect(body).toHaveValue("[b]第二版[/b]");
    await composer.getByLabel("史评及史称").fill("合成评述");
    await composer.getByLabel("注释及史料来源").fill("合成来源");
    await composer.getByLabel("创建后直接提交审核").check();
    expect(
      await composer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await toolbar.getByRole("button", { name: "创建稿件" }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({
      method: "POST",
      body: {
        title: "合成新稿件",
        grade: "九下",
        content: "[b]第二版[/b]",
        honorific: "合成评述",
        notes: "合成来源",
        status: "pending_review",
      },
    });
    await expect(composer).toHaveCount(0);
    await page.getByRole("button", { name: "编辑史事：合成已有稿件" }).click();
    const dialog = page.getByRole("dialog", { name: "编辑史事" });
    composer = dialog.locator("form.record-editor");
    await expect(
      composer
        .locator(".record-editor__toolbar")
        .getByRole("heading", { name: "编辑稿件" }),
    ).toBeVisible();
    await expect(dialog.getByLabel("原文正文")).toHaveValue("合成已有正文");
    await expect(dialog.getByLabel("史评及史称")).toHaveValue("合成史评");
    await expect(dialog.getByLabel("注释及史料来源")).toHaveValue("合成注释");
    expect([...chunks].some((x) => /RecordComposerForm/.test(x))).toBe(true);
    expect([...chunks].some((x) => /RecordDetails/.test(x))).toBe(false);
    await page.screenshot({ path: testInfo.outputPath("编辑稿件.png") });
    await dialog.getByLabel("原文正文").fill("合成修订正文");
    page.once("dialog", (confirmation) => confirmation.dismiss());
    await dialog.getByRole("button", { name: "关闭对话框" }).click();
    await expect(dialog.getByLabel("原文正文")).toHaveValue("合成修订正文");
    await dialog.getByRole("button", { name: "保存史事原文" }).click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toMatchObject({
      method: "PUT",
      body: { content: "合成修订正文" },
    });
    await expect(dialog).toHaveCount(0);
  });
}
