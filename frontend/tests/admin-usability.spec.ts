import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";
import { selectSharedOption } from "./helpers/select";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";
type Respond = (
  route: Route,
  url: URL,
  request: Request,
) => Promise<void> | undefined;
const token = "synthetic-admin-usability";
const identity = {
  id: 1,
  username: "合成委员",
  role: "ExecutiveDeputyChair",
  accessLevel: 5,
  rosterVerified: false,
};
const person = {
  id: 31,
  revision: 5,
  name: "合成人物甲",
  nicknames: [],
  description: "原合成描述",
};
const user = {
  id: 9,
  revision: 3,
  username: "合成其他账号",
  role: "DraftWriter",
  access_level: 0,
};
async function setup(page: Page, respond: Respond) {
  await page.addInitScript(
    (value) => localStorage.setItem("admin_token", value),
    token,
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: identity });
      const result = respond(route, url, request);
      return result ?? route.fulfill({ json: [] });
    },
  );
}
test("人物编辑取消保留未保存输入，成功保存后不误报草稿", async ({ page }) => {
  let writes = 0;
  await setup(page, (route, url, req) => {
    if (url.pathname === "/api/characters")
      return route.fulfill({ json: [person] });
    if (url.pathname === "/api/characters/31" && req.method() === "PUT") {
      writes++;
      return route.fulfill({ json: { revision: 6 } });
    }
  });
  const prompts: string[] = [];
  page.on("dialog", (d) => {
    prompts.push(d.message());
    void d.dismiss();
  });
  await page.goto("/admin?tab=characters");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "编辑人物" });
  await dialog.getByLabel("描述").fill("尚未保存的合成输入");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible({ timeout: 2000 });
  await expect(dialog.getByLabel("描述")).toHaveValue("尚未保存的合成输入");
  expect(prompts).toHaveLength(1);
  expect(writes).toBe(0);
  await dialog.getByRole("button", { name: "保存人物" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("link", { name: "工作台" }).click();
  await expect(page).toHaveURL(/tab=dashboard$/);
  expect(prompts).toHaveLength(1);
  expect(writes).toBe(1);
});
for (const [width, theme] of [
  [1440, "light"],
  [390, "dark"],
  [320, "light"],
] as const) {
  test(`人物档案表格及次级删除确认 ${width}px ${theme}`, async ({
    page,
  }, testInfo) => {
    let writes = 0;
    await setup(page, (route, url, request) => {
      if (url.pathname === "/api/characters")
        return route.fulfill({
          json: [
            {
              ...person,
              nicknames: ["合成别号"],
              gender: "女",
              first_age: "13",
              traits: "合成特征",
            },
          ],
        });
      if (
        url.pathname === "/api/characters/31" &&
        request.method() === "DELETE"
      ) {
        writes++;
        return route.fulfill({ json: { id: 31 } });
      }
    });
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/admin?tab=characters");
    const table = page.getByRole("table", { name: "人物档案" });
    const row = table.getByRole("row").filter({ hasText: person.name });
    await expect(table).toBeVisible();
    await expect(row.getByRole("rowheader")).toContainText(person.name);
    await expect(row.getByRole("button", { name: "删除" })).toHaveCount(0);
    const view = row.getByRole("button", { name: "查看" });
    const edit = row.getByRole("button", { name: "编辑" });
    const more = row.getByLabel("更多操作：合成人物甲");
    for (const control of [view, edit, more]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      if (width <= 390) {
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
    }
    await view.click();
    const detail = page.getByRole("dialog", { name: "查看人物" });
    await expect(detail.getByText(/初龄：13/)).toBeVisible();
    await expect(detail.getByText(/合成特征/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(view).toBeFocused();
    await more.focus();
    await page.keyboard.press("Enter");
    const remove = row.getByRole("button", { name: "删除" });
    await expect(remove).toBeVisible();
    await remove.focus();
    await page.keyboard.press("Escape");
    await expect(remove).toHaveCount(0);
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
    await remove.click();
    const confirmation = page.getByRole("dialog", { name: "删除人物" });
    await expect(confirmation.getByText(/确认删除“合成人物甲”/)).toBeVisible();
    await confirmation.getByRole("button", { name: "取消" }).click();
    await expect(confirmation).toHaveCount(0);
    expect(writes).toBe(0);
    await page.keyboard.press("Escape");
    await expect(remove).toHaveCount(0);
    expect(
      await table.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("character-directory.png"),
    });
  });
}
test("人物修订冲突后的失败刷新保留草稿及写入锁", async ({ page }) => {
  let failRead = false,
    writes = 0,
    readFailures = 0;
  await setup(page, (route, url, req) => {
    if (url.pathname === "/api/characters") {
      if (failRead) {
        readFailures++;
        return route.fulfill({ status: 503, json: { error: "合成读取失败" } });
      }
      return route.fulfill({ json: [person] });
    }
    if (url.pathname === "/api/characters/31" && req.method() === "PUT") {
      writes++;
      failRead = true;
      return route.fulfill({
        status: 409,
        json: { error: "合成冲突", currentRevision: 6 },
      });
    }
  });
  await page.goto("/admin?tab=characters");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "编辑人物" });
  await dialog.getByLabel("描述").fill("保留冲突草稿");
  const submit = dialog.getByRole("button", { name: "保存人物" });
  await submit.click();
  await expect(submit).toBeDisabled();
  await dialog.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect.poll(() => readFailures).toBeGreaterThan(0);
  await expect(
    dialog.getByText("重新读取失败，请稍后重试。", { exact: true }),
  ).toBeVisible({ timeout: 6000 });
  await expect(submit).toBeDisabled();
  await expect(dialog.getByLabel("描述")).toHaveValue("保留冲突草稿");
  expect(writes).toBe(1);
});
test("创建账号失败保留非敏感字段并清除密码", async ({ page }, testInfo) => {
  let writes = 0;
  await setup(page, (route, url, req) => {
    if (url.pathname === "/api/users") return route.fulfill({ json: [user] });
    if (url.pathname === "/api/auth/register" && req.method() === "POST") {
      writes++;
      return route.fulfill({ status: 409, json: { error: "合成用户已占用" } });
    }
  });
  await page.goto("/admin?tab=users");
  await page.getByRole("button", { name: "创建委员账号" }).click();
  await page.getByLabel("用户名", { exact: true }).fill("合成重复用户名");
  await page.getByLabel("初始密码").fill("synthetic-123");
  await selectSharedOption(
    page.getByRole("combobox", { name: "角色", exact: true }),
    "Reviewer",
  );
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await expect(
    page.getByText("用户名已被占用。", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("account-failed-safe.png"),
  });
  await expect(page.getByLabel("用户名", { exact: true })).toHaveValue(
    "合成重复用户名",
  );
  await expect(page.getByLabel("初始密码")).toHaveValue("");
  await expect(
    page.getByRole("combobox", { name: "角色", exact: true }),
  ).toContainText("审定委员");
  expect(writes).toBe(1);
});
test("职员角色冲突后的失败刷新不能解除写入锁", async ({ page }) => {
  let writes = 0,
    failRead = false,
    readFailures = 0;
  await setup(page, (route, url, req) => {
    if (url.pathname === "/api/users") {
      if (failRead) {
        readFailures++;
        return route.fulfill({ status: 503, json: { error: "合成读取失败" } });
      }
      return route.fulfill({ json: [user] });
    }
    if (url.pathname === "/api/users/9/role" && req.method() === "PUT") {
      writes++;
      failRead = true;
      return route.fulfill({
        status: 409,
        json: { error: "合成冲突", currentRevision: 4 },
      });
    }
  });
  page.on("dialog", (d) => void d.accept());
  await page.goto("/admin?tab=users");
  const row = page.getByRole("row").filter({ hasText: user.username });
  const edit = row.getByRole("button", { name: "改角色" });
  await edit.click();
  await selectSharedOption(
    row.getByRole("combobox", { name: "新角色" }),
    "Reviewer",
  );
  await row.getByRole("button", { name: "保存角色" }).click();
  await expect(page.getByText(/内容已有新修订/)).toBeVisible();
  await expect(edit).toBeDisabled();
  await page.getByRole("button", { name: "刷新用户" }).click();
  await expect.poll(() => readFailures).toBeGreaterThan(0);
  await expect(
    page.getByText("重新读取失败，暂不保存。", { exact: true }),
  ).toBeVisible({ timeout: 6000 });
  await expect(edit).toBeDisabled();
  expect(writes).toBe(1);
});
test("访问等级表格可被键盘明确聚焦且部分选择状态准确", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await setup(page, (route, url) => {
    if (url.pathname === "/api/users") return route.fulfill({ json: [user] });
    if (url.pathname === "/api/records")
      return route.fulfill({
        json: [1, 2].map((id) => ({
          id,
          title: "合成史事" + id,
          grade: "八上",
          type: "zhengshi",
          status: "approved",
          revision: 1,
          access_level: 0,
        })),
      });
  });
  await page.goto("/admin?tab=access");
  const region = page.getByRole("region", { name: "用户访问等级表格" });
  await expect(region).toBeVisible();
  await region.focus();
  await expect(region).toBeFocused();
  await page.getByRole("tab", { name: "史事访问等级" }).click();
  const records = page.getByRole("region", { name: "史事访问等级表格" });
  await expect(records).toBeVisible();
  await page.getByRole("checkbox", { name: "选择史事 #1" }).check();
  await expect(
    page.getByRole("checkbox", { name: "选择当前筛选的全部史事" }),
  ).toHaveJSProperty("indeterminate", true);
});
const pages = [
  ["dashboard", "工作台"],
  ["records", "全部史事"],
  ["materials", "素材管理"],
  ["drafts", "草稿与退回稿件"],
  ["review", "稿件审核"],
  ["characters", "相关人物"],
  ["committee", "委员会史"],
  ["biography", "列传管理"],
  ["timeline", "大事年表"],
  ["topics", "专题史"],
  ["commemorations", "纪念日"],
  ["roster", "名册与身份绑定"],
  ["users", "用户管理"],
  ["access", "访问等级"],
  ["system", "系统配置"],
  ["logs", "操作日志"],
] as const;
for (const width of [1440, 320]) {
  test(`真实隔离API逐页核验全部16个后台入口 ${width}px`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const fixture = await startAdminRecordFixture();
    // The fixture database is local and synthetic. Fix its visible timestamps
    // so the pre/post screenshot compares presentation, not insertion time.
    fixture.db.database
      .exec(`UPDATE users SET created_at='2026-01-01 00:00:00',updated_at='2026-01-01 00:00:00';
      UPDATE records SET created_at='2026-01-01 00:00:00',updated_at='2026-01-01 00:00:00';
      UPDATE record_versions SET created_at='2026-01-01 00:00:00',updated_at='2026-01-01 00:00:00';`);
    const pending = new Set<Promise<void>>();
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(
        (value) => localStorage.setItem("admin_token", value),
        fixture.tokens[0],
      );
      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        const promise = (async () => {
          const response = await route.fetch({
            url: fixture.url + url.pathname + url.search,
          });
          await route.fulfill({ response });
        })();
        pending.add(promise);
        try {
          await promise;
        } finally {
          pending.delete(promise);
        }
      });
      for (const [tab, heading] of pages) {
        await page.goto("/admin?tab=" + tab);
        const main = page.getByRole("main", { name: "管理工作区" });
        await expect(
          main.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
          ),
          tab,
        ).toBe(true);
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.screenshot({
          path: testInfo.outputPath(tab + ".png"),
          animations: "disabled",
        });
      }
    } finally {
      await Promise.allSettled(pending);
      await fixture.close();
    }
  });
}

test("系统配置明确重新读取后显示服务器值并清除已放弃的选择", async ({
  page,
}) => {
  await setup(page, (route, url) => {
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: {
          users: 2,
          records: 1,
          materials: 0,
          roles: ["ExecutiveDeputyChair"],
          defaultGrade: "八上",
          configRevision: 1,
        },
      });
  });
  page.on("dialog", (d) => void d.accept());
  await page.goto("/admin?tab=system");
  const grade = page.getByRole("combobox", { name: "首页默认学期" });
  await selectSharedOption(grade, "七上");
  await expect(grade).toContainText("七上");
  await page.getByRole("button", { name: "重新读取配置" }).click();
  await expect(
    page.getByText("已重新读取，请核对后再提交。", { exact: true }),
  ).toBeVisible();
  await expect(grade).toContainText("八上");
});

test("切换管理栏目时进入新工作区顶部", async ({ page }) => {
  const records = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    title: "合成史事" + (index + 1),
    grade: "八上",
    type: "zhengshi",
    status: "approved",
    revision: 1,
    access_level: 0,
    content: "合成正文",
    author_id: 1,
    date: "2026-01-01",
  }));
  const people = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    name: "合成人物" + (index + 1),
    revision: 1,
    nicknames: [],
  }));
  await page.setViewportSize({ width: 1440, height: 720 });
  await setup(page, (route, url) => {
    if (url.pathname === "/api/records")
      return route.fulfill({ json: records });
    if (url.pathname === "/api/characters")
      return route.fulfill({ json: people });
  });
  await page.goto("/admin?tab=characters");
  await expect(page.getByText("合成人物40", { exact: true })).toBeVisible();
  const main = page.getByRole("main", { name: "管理工作区" });
  await page.getByRole("link", { name: "全部史事" }).click();
  await expect(page.getByRole("heading", { name: "全部史事" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "合成史事40", exact: true }),
  ).toBeVisible();
  await main.evaluate((node) => (node.scrollTop = 700));
  expect(await main.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
  await page.getByRole("link", { name: "相关人物" }).click();
  await expect(page.getByRole("heading", { name: "相关人物" })).toBeVisible();
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "全部史事" })).toBeVisible();
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(700);
});

test("列传修订冲突后失败重新读取保留草稿及写入锁", async ({ page }) => {
  let failRead = false,
    writes = 0,
    failures = 0;
  const row = {
    id: 31,
    revision: 5,
    title: "合成列传",
    body: "合成原文",
    status: "published",
    access_level: 0,
    person_name: "合成人物",
  };
  await setup(page, (route, url, req) => {
    if (url.pathname === "/api/biographies") {
      if (failRead) {
        failures++;
        return route.fulfill({ status: 503, json: { error: "合成失败" } });
      }
      return route.fulfill({ json: [row] });
    }
    if (url.pathname === "/api/biographies/31" && req.method() === "PUT") {
      writes++;
      failRead = true;
      return route.fulfill({
        status: 409,
        json: { error: "合成冲突", currentRevision: 6 },
      });
    }
  });
  page.on("dialog", (d) => void d.accept());
  await page.goto("/admin?tab=biography");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByLabel("列传标题").fill("未保存的合成列传");
  const submit = page.getByRole("button", { name: "保存列传", exact: true });
  await submit.click();
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect.poll(() => failures).toBeGreaterThan(0);
  await expect(
    page.getByText("重新读取失败，请稍后重试。", { exact: true }),
  ).toBeVisible({ timeout: 6000 });
  await expect(submit).toBeDisabled();
  await expect(page.getByLabel("列传标题")).toHaveValue("未保存的合成列传");
  expect(writes).toBe(1);
});

for (const scenario of ["mismatch", "refresh-failed"] as const) {
  test(`创建委员账号结果待核验时保留草稿并锁定提交 ${scenario}`, async ({
    page,
  }, testInfo) => {
    let writes = 0,
      readsAfter = 0;
    const username = "合成待核验账号";
    await setup(page, (route, url, request) => {
      if (url.pathname === "/api/users") {
        if (writes) {
          readsAfter++;
          if (scenario === "refresh-failed")
            return route.fulfill({
              status: 503,
              json: { error: "合成核验失败" },
            });
        }
        return route.fulfill({ json: [user] });
      }
      if (
        url.pathname === "/api/auth/register" &&
        request.method() === "POST"
      ) {
        writes++;
        return route.fulfill({
          json: {
            id: 22,
            username: scenario === "mismatch" ? "合成非请求账号" : username,
            role: "Reviewer",
          },
        });
      }
    });
    await page.goto("/admin?tab=users");
    await page.getByRole("button", { name: "创建委员账号" }).click();
    await page.getByLabel("用户名", { exact: true }).fill(username);
    await page.getByLabel("初始密码").fill("synthetic-123");
    await selectSharedOption(
      page.getByRole("combobox", { name: "角色", exact: true }),
      "Reviewer",
    );
    const submit = page.getByRole("button", { name: "创建账号", exact: true });
    await submit.click();
    if (scenario === "refresh-failed")
      await expect.poll(() => readsAfter).toBeGreaterThan(0);
    await expect(
      page.getByText(
        scenario === "mismatch"
          ? "服务器返回的账号或角色与申请不同。请核对用户列表；不会再次提交。"
          : "未确认账号创建结果，请先刷新用户列表核对。",
        { exact: true },
      ),
    ).toBeVisible({ timeout: 6000 });
    await expect(page.getByLabel("用户名", { exact: true })).toHaveValue(
      username,
    );
    await expect(page.getByLabel("初始密码")).toHaveValue("");
    await expect(
      page.getByRole("combobox", { name: "角色", exact: true }),
    ).toContainText("审定委员");
    await expect(submit).toBeDisabled();
    expect(writes).toBe(1);
    await page.screenshot({
      path: testInfo.outputPath("pending-account-safe.png"),
    });
  });
}

test("新账号经新鲜列表确认后关闭表单且只写入一次", async ({ page }) => {
  let writes = 0,
    verifiedReads = 0;
  const username = "合成新建账号";
  const created = {
    id: 22,
    username,
    role: "Reviewer",
    revision: 1,
    access_level: 0,
  };
  await setup(page, (route, url, request) => {
    if (url.pathname === "/api/users") {
      if (writes) verifiedReads++;
      return route.fulfill({ json: writes ? [user, created] : [user] });
    }
    if (url.pathname === "/api/auth/register" && request.method() === "POST") {
      writes++;
      return route.fulfill({ json: created });
    }
  });
  await page.goto("/admin?tab=users");
  await page.getByRole("button", { name: "创建委员账号" }).click();
  await page.getByLabel("用户名", { exact: true }).fill(username);
  await page.getByLabel("初始密码").fill("synthetic-123");
  await selectSharedOption(
    page.getByRole("combobox", { name: "角色", exact: true }),
    "Reviewer",
  );
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await expect(page.getByText("账号已创建。", { exact: true })).toBeVisible();
  await expect(page.getByLabel("用户名", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("row").filter({ hasText: username }),
  ).toBeVisible();
  expect(verifiedReads).toBeGreaterThanOrEqual(1);
  expect(writes).toBe(1);
});

test("历史返回异步加载期间的鼠标主动操作取消旧位置恢复", async ({ page }) => {
  let hold = false,
    requested = false;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const records = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    title: "合成史事" + (i + 1),
    grade: "八上",
    type: "zhengshi",
    status: "approved",
    revision: 1,
    access_level: 0,
    content: "合成正文",
    author_id: 1,
    date: "2026-01-01",
  }));
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 720 });
  await setup(page, (route, url) => {
    if (url.pathname === "/api/records" && !url.search) {
      if (hold) {
        requested = true;
        return pending.then(() => route.fulfill({ json: records }));
      }
      return route.fulfill({ json: records });
    }
  });
  try {
    await page.goto("/admin?tab=records");
    const main = page.getByRole("main", { name: "管理工作区" });
    await expect(
      page.getByRole("button", { name: "合成史事40", exact: true }),
    ).toBeVisible();
    await main.evaluate((node) => {
      node.scrollTop = 700;
    });
    expect(await main.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
    await page.getByRole("link", { name: "相关人物" }).click();
    await expect(page.getByRole("heading", { name: "相关人物" })).toBeVisible();
    await page.clock.fastForward(310_000); // expire the unmounted records query
    hold = true;
    await page.goBack();
    await expect.poll(() => requested).toBe(true);
    // While the returned workbench is shorter than its old scroll position,
    // an actual mouse pointer starts a new interaction in that workbench.
    const bounds = await main.boundingBox();
    expect(bounds).toBeTruthy();
    await page.mouse.click(bounds!.x + 12, bounds!.y + 12);
    const interactionPosition = await main.evaluate((node) => node.scrollTop);
    // A loading skeleton may itself have a limited scrollable range. Preserve
    // the user's actual position at the time of the interaction, not a
    // fabricated zero, and never jump to the old 700px historical position.
    expect(interactionPosition).toBeLessThan(700);
    release();
    await expect(
      page.getByRole("button", { name: "合成史事40", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => main.evaluate((node) => node.scrollTop))
      .toBe(interactionPosition);
  } finally {
    release();
  }
});

test("阅读页人物快捷编辑复用失败刷新草稿保护", async ({ page }) => {
  let writes = 0;
  await page.addInitScript(
    (value) => localStorage.setItem("site_token", value),
    token,
  );
  await setup(page, (route, url, request) => {
    if (url.pathname === "/api/characters")
      return writes
        ? route.fulfill({ status: 503, json: { error: "合成读取失败" } })
        : route.fulfill({ json: [person] });
    if (url.pathname === "/api/characters/31" && request.method() === "PUT") {
      writes++;
      return route.fulfill({
        status: 409,
        json: { error: "合成冲突", currentRevision: 6 },
      });
    }
  });
  await page.goto(
    "/?view=characters&readingPerson=" + encodeURIComponent(person.name),
  );
  await page.getByRole("button", { name: "编辑人物", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "编辑人物" });
  await dialog.getByLabel("描述").fill("快捷编辑未保存");
  const submit = dialog.getByRole("button", { name: "保存人物" });
  await submit.click();
  await expect(submit).toBeDisabled();
  await dialog.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect(
    dialog.getByText("重新读取失败，请稍后重试。", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("描述")).toHaveValue("快捷编辑未保存");
  await expect(submit).toBeDisabled();
  expect(writes).toBe(1);
});

test("系统配置重新读取503后不再显示或允许提交旧默认学期", async ({ page }) => {
  let unavailable = false;
  await setup(page, (route, url) => {
    if (url.pathname === "/api/config")
      return route.fulfill(
        unavailable
          ? { status: 503, json: { error: "暂时无法读取默认学期，请稍后重试" } }
          : {
              json: {
                users: 2,
                records: 1,
                materials: 0,
                roles: ["ExecutiveDeputyChair"],
                defaultGrade: "八上",
                configRevision: 1,
              },
            },
      );
  });
  await page.goto("/admin?tab=system");
  const grade = page.getByRole("combobox", { name: "首页默认学期" });
  await expect(grade).toBeVisible();
  unavailable = true;
  await page.getByRole("button", { name: "重新读取配置" }).click();
  const failure = page.getByRole("heading", { name: "系统配置加载失败" });
  await expect(failure).toBeVisible({ timeout: 15000 });
  await expect(grade).toHaveCount(0);
  unavailable = false;
  await page.getByRole("button", { name: "重新读取配置" }).click();
  await expect(grade).toBeVisible();
  await expect(failure).toHaveCount(0);
});
