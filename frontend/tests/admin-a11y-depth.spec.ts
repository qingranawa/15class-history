import { expect, test, type Page } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

async function isolatedAdmin(page: Page) {
  const fixture = await startAdminRecordFixture();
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
  return fixture;
}

test("管理工作区可用键盘绕过重复的侧栏导航", async ({
  page,
  browserName,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await isolatedAdmin(page);
  try {
    await page.goto("/admin?tab=dashboard");
    const main = page.getByRole("main", { name: "管理工作区" });
    await expect(main.getByRole("heading", { name: "工作台" })).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "跳转到管理工作区" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath("admin-keyboard-skip.png"),
    });
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();
    // macOS WebKit's default link traversal is Option+Tab. The skip link
    // itself must still be reachable through the ordinary Tab above.
    await page.keyboard.press(
      process.platform === "darwin" && browserName === "webkit"
        ? "Alt+Tab"
        : "Tab",
    );
    await expect
      .poll(() => main.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    await expect(page).toHaveURL(/tab=dashboard/);
  } finally {
    await fixture.close();
  }
});

test("审核驳回理由缺失时焦点、错误关联及无写入均正确", async ({
  page,
}, testInfo) => {
  const fixture = await isolatedAdmin(page);
  let writes = 0;
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      new URL(req.url()).pathname.endsWith("/review")
    )
      writes++;
  });
  try {
    await page.goto("/admin?tab=review");
    await page.getByRole("button", { name: "合成待审", exact: true }).click();
    const reject = page.getByRole("button", { name: "驳回并退回" });
    await reject.focus();
    await page.keyboard.press("Enter");
    const reason = page.getByRole("textbox", { name: "审核意见" });
    await expect(reason).toBeFocused();
    await expect(reason).toHaveAttribute("aria-invalid", "true");
    await expect(reason).toHaveAccessibleDescription("请说明驳回原因。");
    await page.screenshot({
      path: testInfo.outputPath("review-invalid-reason.png"),
    });
    expect(writes).toBe(0);
    await page.keyboard.type("synthetic");
    await expect(reason).not.toHaveAttribute("aria-invalid", "true");
    await expect(reason).not.toHaveAccessibleDescription("请说明驳回原因。");
    expect(writes).toBe(0);
  } finally {
    await fixture.close();
  }
});

test("人物编辑成功后仍可读取明确状态消息", async ({ page }, testInfo) => {
  const fixture = await isolatedAdmin(page);
  try {
    await page.goto("/admin?tab=characters");
    const person = page.getByRole("row").filter({ hasText: "合成人物甲" });
    const trigger = person.getByRole("button", { name: "编辑", exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "编辑人物" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("描述").fill("合成状态反馈测试");
    await dialog.getByRole("button", { name: "保存人物" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "已保存人物。" }),
    ).toBeVisible();
    await expect(trigger).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath("character-save-status.png"),
    });
  } finally {
    await fixture.close();
  }
});

const entrances = [
  "dashboard",
  "records",
  "materials",
  "drafts",
  "review",
  "characters",
  "committee",
  "biography",
  "timeline",
  "topics",
  "commemorations",
  "roster",
  "users",
  "access",
  "system",
  "logs",
] as const;
const entranceHeadings: Record<(typeof entrances)[number], string> = {
  dashboard: "工作台",
  records: "全部史事",
  materials: "素材管理",
  drafts: "草稿与退回稿件",
  review: "稿件审核",
  characters: "相关人物",
  committee: "委员会史",
  biography: "列传管理",
  timeline: "大事年表",
  topics: "专题史",
  commemorations: "纪念日",
  roster: "名册与身份绑定",
  users: "用户管理",
  access: "访问等级",
  system: "系统配置",
  logs: "操作日志",
};

for (const [width, height, theme] of [
  [1440, 900, "light"],
  [390, 844, "dark"],
] as const) {
  test(`16 个后台入口可由键盘进入管理地标 ${width}px ${theme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const fixture = await isolatedAdmin(page);
    const checked: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    try {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      for (const tab of entrances) {
        await page.goto(`/admin?tab=${tab}`);
        const main = page.getByRole("main", { name: "管理工作区" });
        await expect(
          main.getByRole("heading", {
            name: entranceHeadings[tab],
            exact: true,
          }),
        ).toBeVisible({
          timeout: 15_000,
        });
        expect(await page.getByRole("main").count()).toBe(1);
        const skip = page.getByRole("link", { name: "跳转到管理工作区" });
        await page.keyboard.press("Tab");
        await expect(skip).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(main).toBeFocused();
        // A semantic tree test is not a screen reader speech test.
        const tree = await main.ariaSnapshot();
        expect(tree).toContain('main "管理工作区"');
        expect(tree).toMatch(/heading /);
        checked.push(`${tab}:${tree.slice(0, 450)}`);
        const bounds = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        expect(bounds.document).toBeLessThanOrEqual(bounds.viewport);
        if (tab === "dashboard" || tab === "review") {
          await page.screenshot({
            path: testInfo.outputPath(`${tab}-${theme}-${width}.png`),
          });
        }
      }
      expect(checked).toHaveLength(16);
      expect(errors).toEqual([]);
      await testInfo.attach("synthetic-semantic-tree-sample", {
        body: checked.join("\n\n"),
        contentType: "text/plain",
      });
    } finally {
      await fixture.close();
    }
  });
}

test("移动后台菜单的键盘开关、选择和焦点恢复", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const fixture = await isolatedAdmin(page);
  try {
    await page.goto("/admin?tab=dashboard");
    const opener = page.getByRole("button", { name: "管理菜单", exact: true });
    await opener.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: "管理菜单" });
    await expect(drawer).toBeVisible();
    await expect(opener).toHaveAttribute("aria-expanded", "true");
    expect(await drawer.evaluate((el) => el.matches(":modal"))).toBe(true);
    expect(
      await drawer.evaluate((el) => el.contains(document.activeElement)),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("mobile-menu-dark-open.png"),
    });
    // Real keyboard navigation within the native modal; keyboard focus must
    // never reach a background interactive element while it is open.
    for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(
        await drawer.evaluate(
          (el) =>
            el.contains(document.activeElement) ||
            document.activeElement === document.body,
        ),
      ).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(opener).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await drawer.getByRole("link", { name: "相关人物" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=characters$/);
    await expect(
      page
        .getByRole("main", { name: "管理工作区" })
        .getByRole("heading", { name: "相关人物" }),
    ).toBeVisible();
    await expect(drawer).toBeHidden();
    await page.screenshot({
      path: testInfo.outputPath("mobile-menu-dark-destination.png"),
    });
  } finally {
    await fixture.close();
  }
});

test("移动端编辑器加载、读取异常、键盘重试和预览切换可达", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  const fixture = await isolatedAdmin(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  let fail = true;
  let writes = 0;
  page.on("request", (req) => {
    if (
      ["PUT", "POST", "DELETE"].includes(req.method()) &&
      new URL(req.url()).pathname.startsWith("/api/")
    )
      writes++;
  });
  await page.route("**/api/records/10/versions", async (route) => {
    requested = true;
    await gate;
    if (fail)
      await route.fulfill({ status: 503, json: { error: "合成版本读取失败" } });
    else await route.fallback();
  });
  try {
    await page.goto("/admin?tab=records");
    const opener = page.getByRole("button", {
      name: "编辑史事：合成已发布史事",
    });
    await opener.focus();
    await page.keyboard.press("Enter");
    const modal = page.getByRole("region", { name: "编辑史事" });
    await expect(modal).toBeVisible();
    await expect.poll(() => requested).toBe(true);
    const loading = modal.getByRole("status", { name: "正在读取稿件编辑表单" });
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute("aria-busy", "true");
    await page.screenshot({
      path: testInfo.outputPath("mobile-editor-loading.png"),
    });
    release();
    const failure = modal
      .getByRole("alert")
      .filter({ hasText: "阅读版本加载失败" });
    await expect(failure).toBeVisible({ timeout: 20_000 });
    await page.screenshot({
      path: testInfo.outputPath("mobile-editor-error.png"),
    });
    fail = false;
    await failure.getByRole("button", { name: "重试" }).focus();
    await page.keyboard.press("Enter");
    const body = modal.getByLabel("原文正文");
    await expect(body).toHaveValue("合成正文", { timeout: 20_000 });
    const previewControl = modal.getByRole("button", {
      name: "阅读预览",
      exact: true,
    });
    await previewControl.focus();
    await page.keyboard.press("Enter");
    await expect(previewControl).toHaveAttribute("aria-pressed", "true");
    await expect(body).toBeHidden();
    await expect(
      modal.getByRole("region", { name: "正文实时预览" }),
    ).toContainText("合成正文");
    await page.screenshot({
      path: testInfo.outputPath("mobile-editor-preview.png"),
    });
    const editorControl = modal.getByRole("button", {
      name: "编辑正文",
      exact: true,
    });
    await editorControl.focus();
    await page.keyboard.press("Enter");
    await expect(editorControl).toHaveAttribute("aria-pressed", "true");
    await expect(body).toBeVisible();
    await expect(body).toHaveValue("合成正文");
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await expect(opener).toBeFocused();
    expect(writes).toBe(0);
  } finally {
    release();
    await fixture.close();
  }
});
