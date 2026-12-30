import { expect, test, type Locator } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

for (const [theme, width, height] of [
  ["light", 1440, 900],
  ["light", 390, 844],
  ["dark", 390, 844],
] as const) {
  test(`已发布史事编辑、持久化与路由兼容 ${theme} ${width}px`, async ({
    page,
  }) => {
    const fixture = await startAdminRecordFixture();
    try {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(
        (token) => localStorage.setItem("admin_token", token),
        fixture.tokens[0],
      );
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      });
      await page.goto("/admin.html?tab=records");
      await expect(page).toHaveURL(/\/admin\?tab=records$/);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const edit = page.getByRole("button", {
        name: "编辑史事：合成已发布史事",
      });
      await expect(edit).toBeVisible();
      const card = page
        .locator(".editorial-card--management")
        .filter({ has: edit });
      await expect(card.locator(".editorial-management-excerpt")).toContainText(
        "合成正文",
      );
      const excerptBox = await card
        .locator(".editorial-management-excerpt")
        .boundingBox();
      if (!excerptBox) throw new Error("正文摘要未出现");
      await page.mouse.click(excerptBox.x + 4, excerptBox.y + 4);
      await expect(
        page.getByRole("region", { name: "史事原文" }),
      ).toBeVisible();
      const dialog = page.getByRole("region", { name: "编辑史事" });
      await expect(dialog).toHaveCount(0);
      await page.getByRole("button", { name: "返回史事列表" }).click();
      await edit.click();
      await expect(dialog).toBeVisible();
      await expect(page.getByRole("region", { name: "史事原文" })).toHaveCount(
        0,
      );
      await expect(card).toHaveCount(0);
      await expect(dialog.getByLabel("标题")).toHaveValue("合成已发布史事");
      await expect(
        dialog.getByRole("combobox", { name: "学期" }),
      ).toContainText("八上");
      await expect(dialog.getByLabel("日期")).toHaveValue("2026年4月2日");
      await expect(dialog.getByLabel("原文正文")).toHaveValue("合成正文");
      const preview = dialog.locator(".editorial-record-preview");
      await expect(preview).toContainText("合成正文");
      const gradeSelect = dialog.locator('button[role="combobox"]').nth(0);
      const categorySelect = dialog.locator('button[role="combobox"]').nth(1);
      await expect(gradeSelect).toHaveAccessibleName("学期");
      await expect(categorySelect).toHaveAccessibleName("史事栏目");
      await gradeSelect.click();
      await expect(gradeSelect).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("option", { name: "八上" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      // The semester options may cover the next trigger. Dismiss the list
      // as a user would rather than trying to click through a live option.
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(page.getByRole("listbox")).toBeHidden();
      await expect(gradeSelect).toHaveAttribute("aria-expanded", "false");
      await expect(gradeSelect).toBeFocused();
      await expect(gradeSelect).toContainText("八上");
      await categorySelect.click();
      await expect(categorySelect).toHaveAttribute("aria-expanded", "true");
      await page.getByRole("option", { name: "戏史", exact: true }).click();
      await expect(categorySelect).toContainText("戏史");
      await dialog
        .getByLabel("原文正文")
        .fill("[b]修订正文[/b]\n\n[poem]诗句甲\n\n诗句乙[/poem]");
      await expect(preview.locator("strong")).toHaveText("修订正文");
      await expect(preview.locator(".archive-poem")).toContainText("诗句甲");
      await expect(preview.locator(".archive-poem")).toContainText("诗句乙");
      await expect(preview.locator(".archive-text br")).toHaveCount(4);
      await expect(dialog.locator(".editorial-record-tools")).toContainText(
        /\d+ 字/,
      );
      await dialog.getByRole("button", { name: "撤销正文修改" }).click();
      await expect(dialog.getByLabel("原文正文")).toHaveValue("合成正文");
      await dialog.getByRole("button", { name: "重做正文修改" }).click();
      await expect(preview.locator("strong")).toHaveText("修订正文");
      await expect(dialog.getByLabel("史评及史称")).toHaveValue("合成史评");
      await expect(dialog.getByLabel("注释及史料来源")).toHaveValue("合成史料");
      await expect(dialog.getByLabel("访问等级")).toContainText("Lv.5");
      await expect(dialog.getByLabel("取消关联合成人物甲")).toBeVisible();
      await dialog.getByLabel("标题").fill("未保存标题");
      page.once("dialog", async (confirmation) => {
        expect(confirmation.message()).toContain("尚未保存");
        await confirmation.dismiss();
      });
      await dialog.getByRole("button", { name: "退出编辑" }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("标题")).toHaveValue("未保存标题");
      await dialog.getByLabel("标题").fill("合成修订史事");
      await dialog.getByRole("combobox", { name: "学期" }).click();
      await page.getByRole("option", { name: "九下", exact: true }).click();
      await dialog.getByLabel("日期").fill("2026年5月3日");
      await dialog.getByLabel("原文正文").fill("修订正文");
      await dialog.getByLabel("史评及史称").fill("修订史评");
      await dialog.getByLabel("注释及史料来源").fill("修订史料");
      await dialog.getByRole("combobox", { name: "史事栏目" }).click();
      await page.getByRole("option", { name: "戏史" }).click();
      await dialog.getByRole("combobox", { name: "访问等级" }).click();
      await page.getByRole("option", { name: "Lv.6" }).click();
      await dialog.getByLabel("取消关联合成人物甲").click();
      await dialog.getByLabel("合成人物乙").check();
      const bounds = await dialog.boundingBox();
      expect(bounds?.width).toBeLessThanOrEqual(width);
      if (width === 390) {
        const mobileDialog = page.getByRole("region", { name: "编辑史事" });
        const date = mobileDialog.getByLabel("日期");
        const bodyInput = mobileDialog.getByLabel("原文正文");
        await bodyInput.focus();
        await page.setViewportSize({ width: 390, height: 520 });
        await expect
          .poll(() =>
            mobileDialog.evaluate((element) =>
              Number.parseFloat(
                element
                  .closest<HTMLElement>(".admin-layout")!
                  .style.getPropertyValue("--editor-visual-height"),
              ),
            ),
          )
          .toBeLessThanOrEqual(520);
        await date.focus();
        await bodyInput.focus();
        const tools = mobileDialog.locator(".editorial-record-tools");
        await tools.scrollIntoViewIfNeeded();
        const toolsBox = await tools.boundingBox();
        const actions = mobileDialog.locator(".record-editor__toolbar");
        const actionsBox = await actions.boundingBox();
        expect(toolsBox).not.toBeNull();
        expect(actionsBox).not.toBeNull();
        expect(actionsBox!.y + actionsBox!.height).toBeLessThanOrEqual(
          toolsBox!.y,
        );
        await expect(actions).toBeInViewport();
        await expect(tools).toBeInViewport({ ratio: 1 });
        const scrollGeometry = await mobileDialog.evaluate((element) => {
          const main = element.closest<HTMLElement>(".admin-main")!;
          const fields = element.querySelector<HTMLElement>(
            ".record-editor__fields",
          )!;
          const tools = element.querySelector<HTMLElement>(
            ".editorial-record-tools",
          )!;
          const box = tools.getBoundingClientRect();
          return {
            mainScroll: main.scrollHeight - main.clientHeight,
            fieldsScroll: fields.scrollHeight - fields.clientHeight,
            toolsReachable: tools.contains(
              document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              ),
            ),
          };
        });
        expect(scrollGeometry.mainScroll).toBeLessThanOrEqual(1);
        expect(scrollGeometry.fieldsScroll).toBeGreaterThan(0);
        expect(scrollGeometry.toolsReachable).toBe(true);
        const save = mobileDialog.getByRole("button", { name: "提交修订申请" });
        const cancel = mobileDialog.getByRole("button", {
          name: "退出编辑",
          exact: true,
        });
        expect(
          await save.evaluate(
            (element) => getComputedStyle(element).backgroundColor,
          ),
        ).not.toBe(
          await cancel.evaluate(
            (element) => getComputedStyle(element).backgroundColor,
          ),
        );
        await page.screenshot({
          path: `test-results/uiux-editor-short-mobile-${theme}.png`,
          fullPage: false,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await dialog.locator(".record-editor__fields").evaluate((element) => {
          element.scrollTop = 0;
        });
        await expect(
          dialog.getByRole("heading", { name: "基本信息" }),
        ).toBeInViewport();
        await expect(
          dialog.getByRole("button", { name: "退出编辑", exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: `test-results/uiux-editor-mobile-${theme}.png`,
          fullPage: false,
        });
      }
      await dialog
        .getByLabel("修订理由及依据")
        .fill("合成紧急事实错误的先行修订依据");
      await dialog.getByLabel("先行修订（仅紧急情形）").check();
      await dialog
        .getByLabel("本人已确认符合宪章第三十三条的先行修订条件。")
        .check();
      await dialog.getByRole("button", { name: "确认先行修订" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(".admin-main")).toHaveCSS("overflow-y", "auto");
      const row = fixture.db.database
        .prepare("SELECT * FROM records WHERE id=10")
        .get();
      expect(row).toMatchObject({
        title: "合成修订史事",
        grade: "九下",
        date: "2026-05-03",
        type: "xishi",
        content: "修订正文",
        honorific: "修订史评",
        notes: "修订史料",
        access_level: 6,
        status: "approved",
        related_character_ids: "[2]",
        revision: 1,
      });
      expect(
        fixture.db.database
          .prepare(
            "SELECT access_level,status,body FROM record_versions WHERE record_id=10 AND is_original=1",
          )
          .get(),
      ).toMatchObject({
        access_level: 6,
        status: "published",
        body: "修订正文",
      });
      expect(
        fixture.db.database
          .prepare(
            "SELECT count(*) AS n FROM audit_logs WHERE target_id=10 AND action='change_access_level'",
          )
          .get(),
      ).toMatchObject({ n: 1 });
      await page.reload();
      await page
        .getByRole("button", { name: "编辑史事：合成修订史事" })
        .click();
      await expect(dialog.getByLabel("标题")).toHaveValue("合成修订史事");
      await expect(dialog.getByLabel("访问等级")).toContainText("Lv.6");
      await dialog.getByRole("button", { name: "退出编辑" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(".admin-main")).toHaveCSS("overflow-y", "auto");
      await page.goto("/admin.html?tab=drafts");
      await expect(
        page.getByRole("button", { name: "编辑史事：合成草稿" }),
      ).toBeVisible();
      await page.goto("/admin.html?tab=review");
      await page.getByRole("button", { name: "合成待审", exact: true }).click();
      await expect(page.getByLabel("审核意见")).toBeVisible();
    } finally {
      await fixture.close();
    }
  });
}

test("管理后台弹窗表单的共享选择器支持连续触屏切换", async ({
  browser,
  browserName,
}) => {
  test.skip(
    browserName === "firefox",
    "此项覆盖 Chromium/WebKit 的移动触屏输入",
  );
  const fixture = await startAdminRecordFixture();
  const baseURL =
    process.env.REACT_TEST_BASE_URL ??
    (process.env.REACT_TEST_DEV_SERVER === "1"
      ? "http://127.0.0.1:4174"
      : "http://127.0.0.1:4173");
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  try {
    await context.addInitScript((token) => {
      localStorage.setItem("admin_token", token);
      document.addEventListener(
        "pointerdown",
        (event) => {
          document.documentElement.dataset.lastPointerType = (
            event as PointerEvent
          ).pointerType;
        },
        true,
      );
    }, fixture.tokens[0]);
    await context.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });
    const page = await context.newPage();
    await page.goto("/admin.html?tab=records");
    await expect(
      page.getByRole("button", { name: "编辑史事：合成已发布史事" }),
    ).toBeVisible();
    const edit = page.getByRole("button", { name: "编辑史事：合成已发布史事" });
    const editBox = await edit.boundingBox();
    if (!editBox) throw new Error("后台编辑按钮未渲染");
    await page.touchscreen.tap(
      editBox.x + editBox.width / 2,
      editBox.y + editBox.height / 2,
    );
    const dialog = page.getByRole("region", { name: "编辑史事" });
    await expect(dialog).toBeVisible();
    const tap = async (locator: Locator) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error("触屏目标未渲染");
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };
    const grade = dialog.locator('button[role="combobox"]').nth(0);
    const category = dialog.locator('button[role="combobox"]').nth(1);
    await tap(category);
    await expect(category).toHaveAttribute("aria-expanded", "true");
    await tap(grade);
    await expect(category).toHaveAttribute("aria-expanded", "false");
    await expect(grade).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("html")).toHaveAttribute(
      "data-last-pointer-type",
      "touch",
    );
    await tap(page.getByRole("option", { name: "九下", exact: true }));
    await expect(grade).toContainText("九下");
    await expect(grade).toHaveAttribute("aria-expanded", "false");
  } finally {
    await context.close();
    await fixture.close();
  }
});

test("record edit preserves the draft after a revision conflict", async ({
  page,
}) => {
  const fixture = await startAdminRecordFixture();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (
        url.pathname === "/api/records/10/governance" &&
        route.request().method() === "POST"
      ) {
        return route.fulfill({
          status: 409,
          json: { error: "revision_conflict", currentRevision: 7 },
        });
      }
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });
    await page.goto("/admin.html?tab=records");
    await page
      .getByRole("button", { name: "编辑史事：合成已发布史事" })
      .click();
    const dialog = page.getByRole("region", { name: "编辑史事" });
    const body = dialog.getByLabel("原文正文");
    await body.fill("版本冲突后仍保留的正文");
    await dialog.getByLabel("修订理由及依据").fill("合成并发冲突测试");
    await dialog.getByRole("button", { name: "提交修订申请" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "服务器的数据可能已变化",
    );
    await expect(body).toHaveValue("版本冲突后仍保留的正文");
    await expect(body).toBeDisabled();
  } finally {
    await fixture.close();
  }
});

test("慢速后台请求保留侧栏并显示仪表盘及数据工作区骨架", async ({ page }) => {
  const fixture = await startAdminRecordFixture();
  try {
    let release!: () => void;
    let hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let delayRecords = true;
    let delayUsers = false;
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (
        ((delayRecords && url.pathname.startsWith("/api/records")) ||
          (delayUsers && url.pathname === "/api/users")) &&
        route.request().method() === "GET"
      )
        await hold;
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/admin.html?tab=dashboard");
    await expect(
      page.getByRole("navigation", { name: "管理栏目" }),
    ).toBeVisible();
    await expect(
      page.getByRole("status", { name: "正在加载工作台" }),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/uiux-skeleton-admin-dashboard-desktop-dark.png",
    });
    release();
    delayRecords = false;
    await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();

    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    delayRecords = true;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/admin.html?tab=records");
    await expect(
      page.getByRole("status", { name: "正在读取稿件" }),
    ).toBeVisible();
    await expect(
      page.locator(
        ".page-skeleton--editorial-records .page-skeleton__table-row",
      ),
    ).toHaveCount(5);
    await page.screenshot({
      path: "test-results/uiux-skeleton-admin-records-mobile-light.png",
    });
    release();
    delayRecords = false;
    await expect(page.getByRole("heading", { name: "全部史事" })).toBeVisible();

    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    delayRecords = true;
    delayUsers = true;
    await page.goto("/admin.html?tab=access");
    await expect(
      page.getByRole("status", { name: "正在加载数据表格" }).first(),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/uiux-skeleton-admin-table-mobile-light.png",
    });
    release();
    delayRecords = false;
    delayUsers = false;
    await expect(
      page.locator(".access-workspace__scroll table").first(),
    ).toBeVisible();
  } finally {
    await fixture.close();
  }
});

test("reader edit action opens the same authorized record in the admin editor", async ({
  page,
}) => {
  const fixture = await startAdminRecordFixture();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((token) => {
      localStorage.setItem("site_token", token);
      localStorage.setItem("admin_token", token);
    }, fixture.tokens[0]);
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });
    await page.goto("/");
    const story = page.getByRole("link", { name: "合成已发布史事：阅读全文" });
    await expect(story).toBeVisible();
    await story.click();
    const reader = page.getByRole("dialog", { name: "史事详情" });
    await expect(
      reader.getByRole("link", { name: "在后台编辑史事" }),
    ).toBeVisible();
    await reader.getByRole("link", { name: "在后台编辑史事" }).click();
    await expect(page).toHaveURL(/\/admin\?tab=records.*editRecord=10/);
    const dialog = page.getByRole("region", { name: "编辑史事" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("标题")).toHaveValue("合成已发布史事");
    await expect(dialog.getByLabel("原文正文")).toHaveValue("合成正文");
  } finally {
    await fixture.close();
  }
});

test("访问等级表支持单条、批量、冲突和刷新持久化", async ({ page }) => {
  const fixture = await startAdminRecordFixture();
  try {
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + url.pathname + url.search,
        }),
      });
    });
    await page.goto("/admin.html?tab=access");
    await expect(page.getByRole("tab", { name: "用户访问等级" })).toBeVisible();
    await page.getByRole("button", { name: "用户访问等级搜索与筛选" }).click();
    await page.getByLabel("搜索用户名").fill("合成读者");
    await page.getByRole("button", { name: "应用搜索" }).click();
    const user = page
      .getByRole("region", { name: "用户访问等级表格" })
      .getByRole("row")
      .filter({ hasText: "合成读者" });
    await user.getByRole("button", { name: "调整" }).click();
    const userDialog = page.getByRole("dialog", { name: "调整用户访问等级" });
    await userDialog.getByRole("combobox", { name: "目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.1", exact: true }).click();
    await expect(userDialog.getByRole("alert")).toContainText("班级身份认证");
    await expect(
      userDialog.getByRole("button", { name: "确认调整" }),
    ).toBeDisabled();
    await userDialog.getByRole("combobox", { name: "目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.2", exact: true }).click();
    const userPreview = userDialog.getByRole("region", {
      name: "权限变更预览",
    });
    await expect(
      userPreview
        .getByRole("row")
        .filter({ hasText: "合成读者" })
        .getByRole("cell"),
    ).toHaveText(["合成读者", "Lv.5", "Lv.2"]);
    await userDialog.getByRole("button", { name: "确认调整" }).click();
    await expect(userDialog).toHaveCount(0);
    await expect(user).toContainText("Lv.2");
    expect(
      fixture.db.database
        .prepare("SELECT access_level,revision FROM users WHERE id=2")
        .get(),
    ).toMatchObject({ access_level: 2, revision: 2 });
    await page.getByRole("tab", { name: "史事访问等级" }).click();
    const published = page
      .getByRole("region", { name: "史事访问等级表格" })
      .getByRole("row")
      .filter({ hasText: "合成已发布史事" });
    await published.getByRole("button", { name: "调整" }).click();
    const dialog = page.getByRole("dialog", { name: "调整史事访问等级" });
    await dialog.getByRole("combobox", { name: "目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.6", exact: true }).click();
    await dialog.getByRole("button", { name: "确认调整" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(published).toContainText("Lv.6");
    await page.reload();
    await page.getByRole("tab", { name: "史事访问等级" }).click();
    await expect(published).toContainText("Lv.6");
    await page.getByRole("checkbox", { name: "选择史事 #11" }).check();
    await page.getByRole("checkbox", { name: "选择史事 #12" }).check();
    await page.getByRole("combobox", { name: "批量目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.6", exact: true }).click();
    await page.getByRole("button", { name: "应用调整" }).click();
    await expect(dialog).toContainText("受影响史事 2 篇");
    await expect(
      dialog.getByRole("region", { name: "权限变更预览" }).getByRole("row"),
    ).toHaveCount(3);
    // 模拟另一位编辑者在确认前保存了其中一篇史事。
    fixture.db.database.exec(
      "UPDATE records SET revision=revision+1 WHERE id=12",
    );
    await dialog.getByRole("button", { name: "确认调整" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "成功 1 条，失败 1 条" }),
    ).toBeVisible();
    expect(
      fixture.db.database
        .prepare(
          "SELECT id,status,access_level,revision FROM records WHERE id IN (10,11,12) ORDER BY id",
        )
        .all(),
    ).toMatchObject([
      { id: 10, status: "approved", access_level: 6, revision: 1 },
      { id: 11, status: "draft", access_level: 6, revision: 1 },
      { id: 12, status: "pending_review", access_level: 0, revision: 1 },
    ]);
    expect(
      fixture.db.database
        .prepare(
          "SELECT count(*) AS n FROM audit_logs WHERE action='change_access_level'",
        )
        .get(),
    ).toMatchObject({ n: 3 });
    expect(
      fixture.db.database
        .prepare(
          "SELECT access_level,status FROM record_versions WHERE record_id=10 AND is_original=1",
        )
        .get(),
    ).toMatchObject({ access_level: 6, status: "published" });
  } finally {
    // Invalidation may still be refetching the admin summary after the
    // mutation result is visible. Drain forwarded requests before closing D1.
    try {
      await page.unrouteAll({ behavior: "wait" });
    } finally {
      await fixture.close();
    }
  }
});

for (const [theme, width] of [
  ["light", 1440],
  ["dark", 390],
] as const) {
  test(
    "访问等级表筛选与交互 " + theme + " " + width,
    async ({ page }, testInfo) => {
      const fixture = await startAdminRecordFixture();
      try {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript(
          (token) => localStorage.setItem("admin_token", token),
          fixture.tokens[0],
        );
        await page.route("**/api/**", async (route) => {
          const url = new URL(route.request().url());
          if (!url.pathname.startsWith("/api/")) return route.continue();
          return route.fulfill({
            response: await route.fetch({
              url: fixture.url + url.pathname + url.search,
            }),
          });
        });
        await page.goto("/admin.html?tab=access");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page
          .getByRole("button", { name: "用户访问等级搜索与筛选" })
          .click();
        await page.getByLabel("搜索用户名").fill("合成委员");
        await page.getByRole("button", { name: "应用搜索" }).click();
        await expect(
          page.getByRole("row").filter({ hasText: "合成委员" }),
        ).toContainText("全部访问");
        await page.getByRole("tab", { name: "史事访问等级" }).click();
        await page
          .getByRole("button", { name: "史事访问等级搜索与筛选" })
          .click();
        const searchDialog = page.getByRole("dialog", {
          name: "搜索与筛选 · 史事访问等级",
        });
        const keyword = searchDialog.getByRole("searchbox", {
          name: "搜索史事标题或编号",
          exact: true,
        });
        await expect(keyword).toBeFocused();
        const geometry = await searchDialog.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return {
            fits:
              rect.left >= 0 &&
              rect.right <= innerWidth + 1 &&
              rect.bottom <= innerHeight + 1,
            overflow: element.scrollWidth > element.clientWidth + 1,
            height: rect.height,
          };
        });
        expect(geometry.fits).toBe(true);
        expect(geometry.overflow).toBe(false);
        expect(geometry.height).toBeLessThanOrEqual(844);
        await page.screenshot({
          path: testInfo.outputPath(`search-filter-${theme}-${width}.png`),
        });
        await page.getByLabel("搜索史事标题或编号").fill("#10");
        await page.getByRole("button", { name: "应用搜索" }).click();
        await expect(
          page.getByRole("row").filter({ hasText: "合成已发布史事" }),
        ).toBeVisible();
        await expect(
          page.getByRole("row").filter({ hasText: "合成草稿" }),
        ).toHaveCount(0);
        const recordRow = page
          .getByRole("row")
          .filter({ hasText: "合成已发布史事" });
        const adjust = recordRow.getByRole("button", { name: "调整" });
        expect(
          await adjust.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth + 1;
          }),
        ).toBe(true);
        await page
          .getByRole("checkbox", { name: "选择当前筛选的全部史事" })
          .check();
        await expect(
          page.getByRole("checkbox", { name: "选择史事 #10" }),
        ).toBeChecked();
        await expect(
          page.getByRole("button", { name: "应用调整" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "取消选择" }).click();
        await expect(
          page.getByRole("button", { name: "应用调整" }),
        ).toHaveCount(0);
      } finally {
        await fixture.close();
      }
    },
  );
}

test("作者可以预览本人待审稿但不会出现自审操作", async ({ page }) => {
  const fixture = await startAdminRecordFixture();
  try {
    fixture.db.database.exec("UPDATE records SET author_id=1 WHERE id=12");
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const url = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({
            url: fixture.url + url.pathname + url.search,
          }),
        });
      },
    );
    await page.goto("/admin?tab=review");
    await page.getByRole("button", { name: "合成待审", exact: true }).click();
    await expect(
      page.getByText("本人提交的稿件须由其他获授权的审定人员审核。"),
    ).toBeVisible();
    await expect(page.getByLabel("审核意见")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "通过审核" })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await fixture.close();
  }
});
