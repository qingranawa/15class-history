import { selectSharedOption } from "./helpers/select";
import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

type Mock = (
  route: Route,
  url: URL,
  request: Request,
) => Promise<void> | undefined;
const adminToken = "synthetic-formal-admin";
const siteToken = "synthetic-formal-site";

async function setup(
  page: Page,
  role: string,
  accessLevel: number,
  respond: Mock,
) {
  const reads: string[] = [];
  const writes: Request[] = [];
  await page.addInitScript(
    ([admin, site]) => {
      localStorage.setItem("site_token", site);
      localStorage.setItem("admin_token", admin);
    },
    [adminToken, siteToken] as const,
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "GET") reads.push(url.pathname);
      else writes.push(request);
      if (request.headers().authorization !== "Bearer " + adminToken) {
        return route.fulfill({
          status: 401,
          json: { error: "仅合成管理员会话" },
        });
      }
      if (url.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 7,
            username: "合成管理员",
            role,
            accessLevel,
            rosterVerified: false,
          },
        });
      const handled = respond(route, url, request);
      if (handled) return handled;
      if (url.pathname === "/api/records") return route.fulfill({ json: [] });
      return route.fulfill({
        status: 404,
        json: { error: "未设定的合成端点" },
      });
    },
  );
  return { reads, writes, main: page.getByLabel("管理工作区") };
}

function mutation(
  request: Request | undefined,
  method: string,
  path: string,
  revision: number,
  data: unknown,
) {
  expect(request).toBeDefined();
  expect(request?.method()).toBe(method);
  expect(new URL(request!.url()).pathname).toBe(path);
  expect(request?.headers().authorization).toBe("Bearer " + adminToken);
  expect(request?.headers()["if-match"]).toBe('"' + revision + '"');
  expect(request?.headers()["idempotency-key"]).toMatch(
    /^[A-Za-z0-9._~-]{16,128}$/,
  );
  expect(request?.postDataJSON()).toEqual(data);
}

test("人物编辑保留 Lv.4 的姓名与删除限制，提交准确修订号", async ({ page }) => {
  const person = {
    id: 31,
    name: "合成人物",
    nicknames: ["合成别号"],
    first_age: "13",
    gender: "女",
    traits: "",
    description: "",
    revision: 5,
  };
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    4,
    (route, url, request) => {
      if (url.pathname === "/api/characters")
        return route.fulfill({ json: [person] });
      if (url.pathname === "/api/characters/31" && request.method() === "PUT") {
        person.revision++;
        person.description = "合成新描述";
        return route.fulfill({ json: { id: 31, revision: person.revision } });
      }
    },
  );
  await page.goto("/admin.html?tab=characters");
  const card = main.getByRole("listitem").filter({ hasText: "合成人物" });
  await expect(card.getByRole("button", { name: "删除" })).toBeDisabled();
  await card.getByRole("button", { name: "编辑" }).click();
  const dialog = page.getByRole("dialog", { name: "编辑人物" });
  await expect(dialog.getByLabel(/姓名/)).toHaveJSProperty("readOnly", true);
  await dialog.getByLabel("描述").fill("合成新描述");
  await dialog.getByRole("button", { name: "保存人物" }).click();
  await expect(dialog).toHaveCount(0);
  mutation(writes[0], "PUT", "/api/characters/31", 5, {
    name: "合成人物",
    nicknames: ["合成别号"],
    gender: "女",
    firstAge: "13",
    traits: "",
    desc: "合成新描述",
  });
});

test("Lv.5 名册只列同名候选，核验附双修订，冲突后不自动重试", async ({
  page,
}) => {
  const row = {
    exam_no: "0424251560",
    legal_name: "合成名册人员",
    revision: 3,
    username: "合成绑定账户",
    bound_at: "2026-01-01",
    revoked_at: null,
    activation_attempts: 0,
    character_id: null as number | null,
    biography_id: 99,
    biography_character_id: null as number | null,
    biography_revision: 8,
  };
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    5,
    (route, url, request) => {
      if (url.pathname === "/api/roster/meta")
        return route.fulfill({ json: { revision: 1, count: 1 } });
      if (url.pathname === "/api/roster") return route.fulfill({ json: [row] });
      if (url.pathname === "/api/characters")
        return route.fulfill({
          json: [
            { id: 21, name: row.legal_name },
            { id: 22, name: "合成不匹配" },
          ],
        });
      if (url.pathname.endsWith("/character") && request.method() === "POST") {
        if (row.revision === 3) {
          row.revision = 4;
          return route.fulfill({
            status: 409,
            json: { currentRevision: 4, error: "合成冲突" },
          });
        }
        row.character_id = 21;
        row.revision = 5;
        row.biography_character_id = 21;
        row.biography_revision = 9;
        return route.fulfill({ json: { revision: 5 } });
      }
    },
  );
  page.on("dialog", (dialog) => {
    void dialog.accept();
  });
  await page.goto("/admin.html?tab=roster");
  await expect(main.getByRole("columnheader")).toHaveText([
    "考号",
    "姓名",
    "绑定状态",
    "激活尝试次数",
    "操作",
  ]);
  await expect(
    main.getByRole("row").filter({ hasText: row.legal_name }).getByRole("cell"),
  ).toHaveCount(5);
  const options = main.getByLabel("核验人物");
  await options.click();
  await expect(page.getByRole("option")).toHaveText([
    "未关联",
    row.legal_name + " · 21",
  ]);
  await page.keyboard.press("Escape");
  await selectSharedOption(options, "21");
  const save = main.getByRole("button", { name: "核验并保存" });
  await save.click();
  await expect(main.getByText(/内容已有新修订/)).toBeVisible();
  await expect(save).toBeDisabled();
  expect(writes).toHaveLength(1);
  mutation(writes[0], "POST", "/api/roster/0424251560/character", 3, {
    characterId: 21,
    biographyRevision: 8,
  });
  await main.getByRole("button", { name: "重新读取名册" }).click();
  await expect(save).toBeEnabled();
  await selectSharedOption(options, "21");
  await save.click();
  await expect(main.getByText("人物归属已更新并核对。")).toBeVisible();
  mutation(writes[1], "POST", "/api/roster/0424251560/character", 4, {
    characterId: 21,
    biographyRevision: 8,
  });
});

test("名册导入只确认名册条目且不展示激活凭据", async ({ page }) => {
  const activationCredential = "synthetic-unused-activation-credential";
  let imported = false;
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    5,
    (route, url, request) => {
      if (url.pathname === "/api/roster/meta")
        return route.fulfill({
          json: { revision: imported ? 2 : 1, count: imported ? 1 : 0 },
        });
      if (url.pathname === "/api/roster" && request.method() === "GET")
        return route.fulfill({
          json: imported
            ? [
                {
                  exam_no: "0424251560",
                  legal_name: "合成名册人员",
                  revision: 1,
                  username: null,
                  bound_at: null,
                  revoked_at: null,
                  activation_attempts: 0,
                },
              ]
            : [],
        });
      if (url.pathname === "/api/roster" && request.method() === "POST") {
        imported = true;
        return route.fulfill({
          json: {
            issuedCount: 1,
            skippedCount: 0,
            revision: 2,
            issued: [{ examNo: "0424251560", activationCredential }],
          },
        });
      }
      if (url.pathname === "/api/characters")
        return route.fulfill({ json: [] });
    },
  );
  let confirmation = "";
  page.on("dialog", async (dialog) => {
    confirmation = dialog.message();
    await dialog.accept();
  });
  await page.goto("/admin.html?tab=roster");
  await main.getByLabel(/名册 JSON/).fill(
    JSON.stringify({
      entries: [{ examNo: "0424251560", legalName: "合成名册人员" }],
    }),
  );
  await main.getByRole("button", { name: "导入名册" }).click();
  await expect(main.getByText("已更新 1 条，跳过 0 条。")).toBeVisible();
  expect(confirmation).toContain("确认导入已核对的名册条目");
  expect(confirmation).not.toContain("凭据");
  await expect(
    page.getByText(activationCredential, { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("一次性激活凭据")).toHaveCount(0);
  expect(writes).toHaveLength(1);
  mutation(writes[0], "POST", "/api/roster", 1, {
    entries: [{ examNo: "0424251560", legalName: "合成名册人员" }],
  });
});

test("受委授权的副监制不能修改平级或停用已绑定账号", async ({ page }) => {
  const rows = [
    {
      id: 7,
      username: "合成管理员",
      role: "DeputySupervisor",
      access_level: 4,
      revision: 1,
    },
    {
      id: 8,
      username: "合成总监制",
      role: "SupervisorGeneral",
      access_level: 4,
      revision: 2,
    },
    {
      id: 9,
      username: "合成绑定委员",
      role: "DraftWriter",
      access_level: 1,
      revision: 6,
      roster_exam_no: "0424251560",
    },
  ];
  const { main, writes, reads } = await setup(
    page,
    "DeputySupervisor",
    4,
    (route, url, request) => {
      if (url.pathname === "/api/users") return route.fulfill({ json: rows });
      if (url.pathname === "/api/users/9/role" && request.method() === "PUT") {
        rows[2]!.role = "Reviewer";
        return route.fulfill({ json: { revision: 7 } });
      }
    },
  );
  await page.goto("/admin.html?tab=users");
  const peer = main.getByRole("row").filter({ hasText: "合成总监制" });
  const delegate = main.getByRole("row").filter({ hasText: "合成绑定委员" });
  await expect(peer.getByRole("cell", { name: "合成总监制" })).toBeVisible();
  await expect(main.getByRole("columnheader")).toHaveText([
    "账号",
    "职务角色",
    "访问等级",
    "创建时间",
    "操作",
  ]);
  await expect(peer.getByRole("button", { name: "改角色" })).toHaveCount(0);
  await expect(delegate.getByRole("button", { name: "停用" })).toHaveCount(0);
  await delegate.getByRole("button", { name: "改角色" }).click();
  await delegate.getByLabel("新角色").click();
  await expect(
    page.locator('[role="option"][data-value="SupervisorGeneral"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await selectSharedOption(delegate.getByLabel("新角色"), "Reviewer");
  await delegate.getByRole("button", { name: "保存角色" }).click();
  await expect(main.getByText("角色已更新。")).toBeVisible();
  mutation(writes[0], "PUT", "/api/users/9/role", 6, { role: "Reviewer" });
  await page.goto("/admin.html?tab=logs");
  await expect(main.getByRole("heading", { name: "操作日志" })).toHaveCount(0);
  expect(reads).not.toContain("/api/logs");
  expect(reads).not.toContain("/api/config");
});

test("委员会最高权限可管理其他最高层账号并创建任意委员会角色", async ({
  page,
}) => {
  const rows = [
    {
      id: 9,
      username: "合成主任",
      role: "Chairperson",
      access_level: 0,
      revision: 3,
    },
  ];
  const { main, writes } = await setup(
    page,
    "ExecutiveDeputyChair",
    0,
    (route, url, request) => {
      if (url.pathname === "/api/users") return route.fulfill({ json: rows });
      if (url.pathname === "/api/users/9/role" && request.method() === "PUT") {
        rows[0]!.role = "ExecutiveDeputyChair";
        return route.fulfill({ json: { revision: 4 } });
      }
    },
  );
  await page.goto("/admin.html?tab=users");
  const director = main.getByRole("row").filter({ hasText: "合成主任" });
  await expect(
    director.getByRole("cell", { name: "主任委员", exact: true }),
  ).toBeVisible();
  await expect(
    director.getByRole("cell", { name: "委员会最高权限" }),
  ).toBeVisible();
  await director.getByRole("button", { name: "改角色" }).click();
  await director.getByLabel("新角色").click();
  await expect(
    page.locator('[role="option"][data-value="ExecutiveDeputyChair"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await selectSharedOption(
    director.getByLabel("新角色"),
    "ExecutiveDeputyChair",
  );
  await director.getByRole("button", { name: "保存角色" }).click();
  await expect(main.getByText("角色已更新。", { exact: true })).toBeVisible();
  mutation(writes[0], "PUT", "/api/users/9/role", 3, {
    role: "ExecutiveDeputyChair",
  });
  await main.getByRole("button", { name: "创建委员账号" }).click();
  await main.getByLabel("角色").click();
  await expect(
    page.locator('[role="option"][data-value="Chairperson"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});

test("主任委员保存正式设置并按操作审计列表展示文本", async ({ page }) => {
  let defaultGrade = "八上",
    configRevision = 9;
  const details = "合成日志 <img src=x>";
  const { main, writes } = await setup(
    page,
    "Chairperson",
    5,
    (route, url, request) => {
      if (url.pathname === "/api/config") {
        if (request.method() === "PUT") {
          defaultGrade = "七下";
          configRevision++;
          return route.fulfill({ json: { revision: configRevision } });
        }
        return route.fulfill({
          json: {
            users: 1,
            records: 2,
            materials: 3,
            roles: ["Chairperson"],
            defaultGrade,
            configRevision,
          },
        });
      }
      if (
        url.pathname === "/api/logs" &&
        url.searchParams.get("limit") === "200"
      ) {
        return route.fulfill({
          json: [
            {
              id: 19,
              username: "合成管理员",
              action: "update_config",
              target_type: "config",
              target_id: null,
              details,
              created_at: "2026-01-01",
            },
          ],
        });
      }
    },
  );
  await page.goto("/admin.html?tab=config");
  await selectSharedOption(main.getByLabel("首页默认学期"), "七下");
  page.once("dialog", (dialog) => dialog.dismiss());
  await main.getByRole("button", { name: "操作日志" }).click();
  await expect(main.getByLabel("首页默认学期")).toHaveText("七下");
  await main.getByRole("button", { name: "保存默认学期" }).click();
  await expect(main.getByText("首页默认学期已更新。")).toBeVisible();
  mutation(writes[0], "PUT", "/api/config", 9, { defaultGrade: "七下" });
  await main.getByRole("button", { name: "操作日志" }).click();
  await expect(main.getByText(details, { exact: true })).toBeVisible();
  await expect(main.locator("img")).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test("名册与职员表格在窄屏和明暗主题中保持可访问的列关系", async ({
  page,
}, testInfo) => {
  const rows = [
    {
      exam_no: "0424251560",
      legal_name: "合成学生甲",
      revision: 3,
      username: "synthetic-bound",
      bound_at: "2026-01-01",
      revoked_at: null,
      activation_attempts: 2,
    },
    {
      exam_no: "0424251559",
      legal_name: "合成学生乙",
      revision: 1,
      username: null,
      bound_at: null,
      revoked_at: null,
      activation_attempts: 0,
    },
  ];
  const { main, writes } = await setup(
    page,
    "ExecutiveDeputyChair",
    5,
    (route, url) => {
      if (url.pathname === "/api/roster/meta")
        return route.fulfill({ json: { revision: 1, count: rows.length } });
      if (url.pathname === "/api/roster") return route.fulfill({ json: rows });
      if (url.pathname === "/api/characters")
        return route.fulfill({ json: [] });
      if (url.pathname === "/api/users")
        return route.fulfill({
          json: [
            {
              id: 8,
              username: "synthetic-staff",
              role: "DraftWriter",
              access_level: 1,
              revision: 3,
              created_at: "2026-01-01",
            },
          ],
        });
    },
  );
  for (const mobile of [false, true]) {
    await page.setViewportSize({ width: mobile ? 390 : 1440, height: 850 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/admin?tab=roster");
      const table = main.getByRole("table");
      await expect(table.getByRole("columnheader")).toHaveCount(5);
      const first = table.getByRole("row").filter({ hasText: "合成学生甲" });
      await expect(first.getByRole("cell")).toHaveText([
        "0424251560",
        "合成学生甲",
        "已绑定 · synthetic-bound",
        "2",
        /核验人物/,
      ]);
      const region = main.getByRole("region", { name: "班级名册表格" });
      expect(
        await region.evaluate(
          (element) =>
            element.getBoundingClientRect().right <= window.innerWidth + 1,
        ),
      ).toBe(true);
      const rosterScreenshot = testInfo.outputPath(
        "roster-" + mobile + "-" + theme + ".png",
      );
      await page.screenshot({ path: rosterScreenshot });
      await testInfo.attach("roster-" + mobile + "-" + theme, {
        path: rosterScreenshot,
        contentType: "image/png",
      });
      await page.goto("/admin?tab=users");
      await expect(main.getByRole("columnheader")).toHaveCount(5);
      const user = main.getByRole("row").filter({ hasText: "synthetic-staff" });
      await expect(user.getByRole("cell")).toHaveText([
        "synthetic-staff",
        "执笔委员",
        "班级访问等级 Lv.1",
        "2026-01-01",
        /改角色/,
      ]);
      await user.getByRole("button", { name: "改角色" }).click();
      await expect(user.getByLabel("新角色")).toBeVisible();
      await user.getByRole("button", { name: "取消" }).click();
      await expect(user.getByLabel("新角色")).toHaveCount(0);
      expect(
        await main
          .getByRole("region", { name: "职员管理表格" })
          .evaluate(
            (element) =>
              element.getBoundingClientRect().right <= window.innerWidth + 1,
          ),
      ).toBe(true);
      const usersScreenshot = testInfo.outputPath(
        "users-" + mobile + "-" + theme + ".png",
      );
      await page.screenshot({ path: usersScreenshot });
      await testInfo.attach("users-" + mobile + "-" + theme, {
        path: usersScreenshot,
        contentType: "image/png",
      });
    }
  }
  expect(writes).toHaveLength(0);
});

test("名册多表单独立：核验成功不误告警，另一个草稿不被清除，恢复原值可直接离开", async ({
  page,
}) => {
  test.setTimeout(90000);
  const row = {
    exam_no: "0424251560",
    legal_name: "合成名册人员",
    revision: 3,
    username: "合成账户",
    bound_at: "2026-01-01",
    revoked_at: null,
    activation_attempts: 0,
    character_id: null as number | null,
    biography_id: null,
    biography_character_id: null,
    biography_revision: null,
  };
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    5,
    (route, url, request) => {
      if (url.pathname === "/api/roster/meta")
        return route.fulfill({ json: { revision: 1, count: 1 } });
      if (url.pathname === "/api/roster") return route.fulfill({ json: [row] });
      if (url.pathname === "/api/characters")
        return route.fulfill({ json: [{ id: 21, name: row.legal_name }] });
      if (url.pathname.endsWith("/character") && request.method() === "POST") {
        row.revision++;
        row.character_id = 21;
        return route.fulfill({ json: { revision: row.revision } });
      }
    },
  );
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    if (dialog.message().includes("尚未保存")) await dialog.dismiss();
    else await dialog.accept();
  });
  await page.goto("/admin?tab=roster");
  const select = main.getByLabel("核验人物");
  const entries = main.getByLabel(/名册 JSON/);
  const draft = JSON.stringify({
    entries: [{ examNo: "0424251501", legalName: "合成未保存条目" }],
  });
  await entries.fill(draft);
  await selectSharedOption(select, "21");
  await main.getByRole("button", { name: "核验并保存" }).click();
  await expect(main.getByText("人物归属已更新并核对。")).toBeVisible();
  await expect(entries).toHaveValue(draft);
  await page.getByRole("link", { name: "工作台", exact: true }).click();
  await expect
    .poll(() => prompts.some((text) => text.includes("尚未保存")))
    .toBe(true);
  await expect(page).toHaveURL(/tab=roster/);
  expect(writes).toHaveLength(1);
  await entries.fill("");
  await select.click();
  await page.getByRole("option", { name: "未关联", exact: true }).click();
  await selectSharedOption(select, "21");
  const prior = prompts.length;
  await page.getByRole("link", { name: "工作台", exact: true }).click();
  await expect(page).toHaveURL(/tab=dashboard/);
  expect(prompts).toHaveLength(prior);
});
