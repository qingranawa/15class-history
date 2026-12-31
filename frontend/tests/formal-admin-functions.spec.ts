import {
  previewRoster,
  appendRosterEntry,
} from "../src/features/admin/roster-import";
import { syntheticRosterWorkbook } from "./helpers/roster-workbooks";
import { readFile } from "node:fs/promises";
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
  const card = main.getByRole("row").filter({ hasText: "合成人物" });
  await card.getByLabel("更多操作：合成人物").click();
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
  await expect(page.getByRole("option")).toHaveText(["未关联", row.legal_name]);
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
  await main.getByRole("button", { name: "批量导入 / 更新" }).click();
  await main
    .getByLabel(/名册表格文本/)
    .fill("考号,姓名\n0424251560,合成名册人员");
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
        rows[2]!.revision = 7;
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

test("主任与常务副主任的账号管理边界与后端一致", async ({ page }) => {
  const rows = [
    {
      id: 9,
      username: "合成副主任",
      role: "ExecutiveDeputyChair",
      access_level: 0,
      revision: 3,
    },
  ];
  const { main, writes } = await setup(
    page,
    "Chairperson",
    0,
    (route, url, request) => {
      if (url.pathname === "/api/users") return route.fulfill({ json: rows });
      if (url.pathname === "/api/users/9/role" && request.method() === "PUT") {
        rows[0]!.role = "Reviewer";
        rows[0]!.revision = 4;
        return route.fulfill({ json: { revision: 4 } });
      }
    },
  );
  await page.goto("/admin.html?tab=users");
  const director = main.getByRole("row").filter({ hasText: "合成副主任" });
  await expect(
    director.getByRole("cell", { name: "常务副主任委员", exact: true }),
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
  await selectSharedOption(director.getByLabel("新角色"), "Reviewer");
  await director.getByRole("button", { name: "保存角色" }).click();
  await expect(main.getByText("角色已更新。", { exact: true })).toBeVisible();
  mutation(writes[0], "PUT", "/api/users/9/role", 3, {
    role: "Reviewer",
  });
  await main.getByRole("button", { name: "创建委员账号" }).click();
  await main.getByRole("combobox", { name: "角色", exact: true }).click();
  await expect(
    page.locator('[role="option"][data-value="Chairperson"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});

test("常务副主任不能管理主任账号或创建主任角色", async ({ page }) => {
  const { main, writes } = await setup(
    page,
    "ExecutiveDeputyChair",
    0,
    (route, url) => {
      if (url.pathname === "/api/users")
        return route.fulfill({
          json: [
            {
              id: 9,
              username: "合成主任",
              role: "Chairperson",
              access_level: 0,
              revision: 3,
            },
            {
              id: 10,
              username: "合成审定",
              role: "Reviewer",
              access_level: 1,
              revision: 2,
            },
          ],
        });
    },
  );
  await page.goto("/admin?tab=users");
  const chair = main.getByRole("row").filter({ hasText: "合成主任" });
  await expect(
    chair.getByRole("cell", { name: "主任委员", exact: true }),
  ).toBeVisible();
  await expect(chair.getByRole("button", { name: "改角色" })).toHaveCount(0);
  await expect(chair.getByRole("button", { name: "停用" })).toHaveCount(0);
  await main.getByRole("button", { name: "创建委员账号" }).click();
  await main.getByRole("combobox", { name: "角色", exact: true }).click();
  await expect(
    page.locator('[role="option"][data-value="Chairperson"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[role="option"][data-value="ExecutiveDeputyChair"]'),
  ).toBeVisible();
  expect(writes).toHaveLength(0);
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
        url.searchParams.get("pageSize") === "50"
      ) {
        const page = Number(url.searchParams.get("page"));
        const filtered = url.searchParams.get("q") === "合成管理员";
        return route.fulfill({
          json: {
            items: [
              {
                id: page === 1 ? 19 : 18,
                username: "合成管理员",
                action: "update_config",
                target_type: "config",
                target_id: null,
                details,
                created_at: "2026-01-01",
              },
            ],
            page,
            pageSize: 50,
            total: filtered ? 1 : 51,
            hasMore: !filtered && page === 1,
          },
        });
      }
    },
  );
  await page.goto("/admin.html?tab=config");
  await selectSharedOption(
    main.getByRole("combobox", { name: "首页默认学期" }),
    "七下",
  );
  page.once("dialog", (dialog) => dialog.dismiss());
  await main.getByRole("button", { name: "操作日志" }).click();
  await expect(main.getByRole("combobox", { name: "首页默认学期" })).toHaveText(
    "七下",
  );
  await main.getByRole("button", { name: "保存默认学期" }).click();
  const confirmation = page.getByRole("dialog", {
    name: "确认修改首页默认学期",
  });
  await expect(confirmation).toBeVisible();
  expect(writes).toHaveLength(0);
  await confirmation.getByRole("button", { name: "取消" }).click();
  expect(writes).toHaveLength(0);
  await main.getByRole("button", { name: "保存默认学期" }).click();
  await confirmation.getByRole("button", { name: "确认修改" }).click();
  await expect(main.getByText("首页默认学期已更新并核对。")).toBeVisible();
  mutation(writes[0], "PUT", "/api/config", 9, { defaultGrade: "七下" });
  await main.getByRole("button", { name: "操作日志" }).click();
  await expect(main.getByRole("table", { name: "操作日志" })).toBeVisible();
  await main.getByRole("button", { name: "查看日志详情" }).click();
  const log = page.getByRole("dialog", { name: "操作日志详情" });
  await expect(log.getByText(details, { exact: true })).toBeVisible();
  await expect(log.locator("img")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await main.getByRole("button", { name: "下一页" }).click();
  await expect(main.getByText("第 2/2 页")).toBeVisible();
  await main.getByRole("button", { name: "操作日志搜索与筛选" }).click();
  const search = page.getByRole("dialog", { name: "搜索与筛选 · 操作日志" });
  await search.getByRole("searchbox").fill("合成管理员");
  await search.getByRole("button", { name: "应用搜索" }).click();
  await expect(main.getByText("第 1/1 页")).toBeVisible();
  await expect(main.getByRole("button", { name: "下一页" })).toBeDisabled();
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
      await expect(
        main.getByRole("heading", { name: "批量导入 / 更新未绑定条目" }),
      ).toHaveCount(0);
      if (mobile) {
        const edit = table.getByRole("button", { name: "编辑未绑定名册" });
        expect(
          await edit.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth + 1;
          }),
        ).toBe(true);
        await edit.click();
        await expect(main.getByLabel("单条考号")).toHaveValue("0424251559");
        await expect(main.getByLabel("单条考号")).toBeFocused();
        await expect(
          main.getByRole("region", { name: "班级名册表格" }),
        ).toHaveCount(0);
        await main.getByLabel("单条考号").fill("");
        await main.getByLabel("单条姓名").fill("");
        await main.getByRole("button", { name: "返回名册" }).click();
        await expect(
          main.getByRole("heading", { name: "名册与身份绑定" }),
        ).toBeFocused();
      }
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
      if (mobile) {
        const actionBox = await user
          .getByRole("button", { name: "改角色" })
          .boundingBox();
        expect(actionBox).not.toBeNull();
        expect(actionBox!.x).toBeGreaterThanOrEqual(0);
        expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(390);
        expect(actionBox!.height).toBeGreaterThanOrEqual(44);
      }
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
  const entries = main.getByLabel(/名册表格文本/);
  const draft = "考号,姓名\n0424251501,合成未保存条目";
  await main.getByRole("button", { name: "批量导入 / 更新" }).click();
  await entries.fill(draft);
  await main.getByRole("button", { name: "返回名册" }).click();
  await expect(
    main.getByRole("button", { name: "继续导入草稿" }),
  ).toBeVisible();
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
  await main.getByRole("button", { name: "继续导入草稿" }).click();
  await expect(entries).toHaveValue(draft);
  await entries.fill("");
  await main.getByRole("button", { name: "返回名册" }).click();
  await select.click();
  await page.getByRole("option", { name: "未关联", exact: true }).click();
  await selectSharedOption(select, "21");
  const prior = prompts.length;
  await page.getByRole("link", { name: "工作台", exact: true }).click();
  await expect(page).toHaveURL(/tab=dashboard/);
  expect(prompts).toHaveLength(prior);
});

test("名册支持真实Excel模板与工作簿、CSV重复逐行校验，不写入未确认数据", async ({
  page,
}) => {
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    5,
    (route, url) => {
      if (url.pathname === "/api/roster/meta")
        return route.fulfill({ json: { revision: 1, count: 0 } });
      if (url.pathname === "/api/roster" || url.pathname === "/api/characters")
        return route.fulfill({ json: [] });
    },
  );
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/admin?tab=roster");
  await main.getByRole("button", { name: "名册搜索与筛选" }).click();
  const rosterSearch = main.getByRole("searchbox", {
    name: "搜索名册",
    exact: true,
  });
  await expect(rosterSearch).toBeFocused();
  await rosterSearch.fill("合成");
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    main.getByRole("button", { name: "移除条件：搜索名册" }),
  ).toContainText("合成");
  await main.getByRole("button", { name: "移除条件：搜索名册" }).click();
  await expect(
    main.getByRole("button", { name: "移除条件：搜索名册" }),
  ).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await main.getByRole("button", { name: "批量导入 / 更新" }).click();
  await expect(
    main.getByRole("heading", { name: "批量导入 / 更新未绑定条目" }),
  ).toBeFocused();
  const file = main.getByLabel("导入表格文件");
  const entries = main.getByLabel(/名册表格文本/);
  const submit = main.getByRole("button", { name: "导入名册" });
  const downloadPromise = page.waitForEvent("download");
  await main.getByRole("button", { name: "下载空白名册模板（Excel）" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("roster-template.xlsx");
  const template = await readFile((await download.path())!);
  expect(template.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(template.includes(Buffer.from('numFmtId="49"'))).toBe(true);
  expect(template.includes(Buffer.from('min="1" max="1" style="1"'))).toBe(
    true,
  );
  await file.setInputFiles({
    name: "template.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: template,
  });
  await expect(entries).toHaveValue('"考号","姓名"');
  await expect(submit).toBeDisabled();
  await file.setInputFiles({
    name: "synthetic.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: syntheticRosterWorkbook(),
  });
  const table = main.getByRole("region", { name: "名册导入预览" });
  await expect(
    table.getByRole("row").filter({ hasText: "合成甲" }),
  ).toContainText("新增");
  await expect(
    table.getByRole("row").filter({ hasText: "合成乙" }),
  ).toContainText("新增");
  await expect(submit).toBeEnabled();
  expect(writes).toHaveLength(0);
  for (const unsafe of ["formula", "external", "macro"] as const) {
    await file.setInputFiles({
      name: "unsafe.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: syntheticRosterWorkbook(unsafe),
    });
    await expect(main.getByText(/无法读取文件。/)).toBeVisible();
    await expect(file).toBeEnabled();
    await expect(submit).toBeDisabled();
    await expect(
      table.getByRole("row").filter({ hasText: "合成甲" }),
    ).toContainText("新增");
    expect(writes).toHaveLength(0);
  }
  await file.setInputFiles({
    name: "synthetic.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("\uFEFF考号,姓名\r\n0424251501,合成CSV"),
  });
  await expect(
    table.getByRole("row").filter({ hasText: "合成CSV" }),
  ).toContainText("新增");
  await expect(submit).toBeEnabled();
  expect(writes).toHaveLength(0);
  await entries.fill(
    "考号,姓名\n0424251501,合成甲\n0424251501,合成乙\n错误号,合成丙",
  );
  await expect(table.getByText("错误：考号在本次导入中重复")).toHaveCount(2);
  await expect(table.getByText("错误：考号格式不符合本班名册")).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(writes).toHaveLength(0);
  await entries.fill("考号\t姓名\n0424251501\t合成甲");
  await main.getByLabel("单条考号").fill("0424251502");
  await main.getByLabel("单条姓名").fill("合成乙");
  await main.getByRole("button", { name: "加入导入预览" }).click();
  await expect(
    table.getByRole("row").filter({ hasText: "合成乙" }),
  ).toContainText("新增");
  await expect(submit).toBeEnabled();
  expect(writes).toHaveLength(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await table.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath("roster-preview-desktop.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await table.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath("roster-preview-mobile-dark.png"),
  });
});

test("人员目录搜索与职务过滤不产生写入，最高权限与班级等级分别展示", async ({
  page,
}) => {
  const { main, writes } = await setup(page, "Chairperson", 5, (route, url) => {
    if (url.pathname === "/api/users")
      return route.fulfill({
        json: [
          {
            id: 11,
            username: "合成甲账号",
            role: "Reviewer",
            access_level: 2,
            revision: 1,
          },
          {
            id: 12,
            username: "合成乙账号",
            role: "ExecutiveDeputyChair",
            access_level: 0,
            revision: 1,
          },
        ],
      });
    if (url.pathname === "/api/characters")
      return route.fulfill({
        json: [
          { id: 31, name: "合成人物甲", nicknames: ["史称甲"], revision: 1 },
          { id: 32, name: "合成人物乙", nicknames: ["史称乙"], revision: 1 },
        ],
      });
  });
  await page.goto("/admin?tab=users");
  await expect(
    main.getByRole("row").filter({ hasText: "合成乙账号" }),
  ).toContainText("委员会最高权限");
  await main.getByRole("button", { name: "账号搜索与筛选" }).click();
  await main
    .getByRole("searchbox", { name: "搜索账号", exact: true })
    .fill("合成甲");
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    main.getByRole("row").filter({ hasText: "合成乙账号" }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: "账号搜索与筛选" }).click();
  await main.getByRole("searchbox", { name: "搜索账号", exact: true }).fill("");
  await selectSharedOption(
    main.getByRole("combobox", { name: "筛选职员访问等级", exact: true }),
    "committee",
  );
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    main.getByRole("row").filter({ hasText: "合成甲账号" }),
  ).toHaveCount(0);
  await expect(
    main.getByRole("row").filter({ hasText: "合成乙账号" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "相关人物" }).click();
  await main.getByRole("button", { name: "人物档案搜索与筛选" }).click();
  await main
    .getByRole("searchbox", { name: "搜索人物档案", exact: true })
    .fill("史称甲");
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(main.getByText("合成人物甲", { exact: true })).toBeVisible();
  await expect(main.getByText("合成人物乙", { exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test("名册文本解析正确处理CSV和TSV安全边界", () => {
  expect(
    previewRoster('\uFEFF考号,姓名\n0424251501,"合成,甲"').rows[0]?.legalName,
  ).toBe("合成,甲");
  expect(
    previewRoster("考号\t姓名\n0424251501\t合成甲").rows[0]?.legalName,
  ).toBe("合成甲");
  expect(
    previewRoster(
      "考号,姓名\n0424251501,合成甲\n0424251501,合成乙",
    ).rows.filter((row) => row.error?.includes("重复")),
  ).toHaveLength(2);
  expect(previewRoster("考号,姓名\n0424251501,=1+1").rows[0]?.error).toContain(
    "公式",
  );
  expect(
    previewRoster("考号,姓名\n0424251500,合成甲").rows[0]?.error,
  ).toContain("考号格式");
  expect(previewRoster("序号,姓名\n0424251501,合成甲").error).toContain("首行");
  expect(previewRoster('考号,姓名\n0424251501,"合成甲').error).toContain(
    "引号",
  );
  expect(
    previewRoster("考号,姓名\n0424251501,合成甲,额外").rows[0]?.error,
  ).toContain("两列");
  expect(
    previewRoster(
      "考号,姓名\n" + Array(61).fill("0424251501,合成甲").join("\n"),
    ).error,
  ).toContain("60");
  expect(
    previewRoster(
      appendRosterEntry("考号\t姓名\n0424251501\t合成甲", {
        examNo: "0424251502",
        legalName: "合成乙",
      }),
    ).rows[1]?.legalName,
  ).toBe("合成乙");
});

test("普通角色恢复仅在专用确认后由用户主动保存原目标和修订", async ({
  page,
}) => {
  const rows = [
    {
      id: 7,
      username: "合成管理员",
      role: "SupervisorGeneral",
      access_level: 4,
      revision: 1,
    },
    {
      id: 9,
      username: "合成待恢复委员",
      role: "DraftWriter",
      access_level: 1,
      revision: 6,
    },
  ];
  let confirmed = false,
    starts = 0,
    attempts = 0;
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    4,
    (route, url, request) => {
      if (url.pathname === "/api/users") return route.fulfill({ json: rows });
      if (url.pathname === "/api/users/9/role" && request.method() === "PUT") {
        expect(request.postDataJSON()).toEqual({ role: "user" });
        if (!confirmed)
          return route.fulfill({
            status: 401,
            json: {
              error: "需要近期身份确认",
              code: "REAUTH_REQUIRED",
              purpose: "permission_change",
            },
          });
        rows[1]!.role = "user";
        rows[1]!.revision = 7;
        return route.fulfill({ json: { revision: 7 } });
      }
      if (url.pathname === "/api/auth/reauth/start") {
        expect(request.postDataJSON()).toEqual({
          purpose: "permission_change",
        });
        starts++;
        return route.fulfill({
          json: {
            transactionId: "synthetic-role-proof-" + starts,
            methods: ["password"],
            expiresAt: Math.floor(Date.now() / 1000) + 60,
          },
        });
      }
      if (url.pathname === "/api/auth/reauth/verify") {
        expect(request.postDataJSON()).toMatchObject({
          transactionId: "synthetic-role-proof-" + starts,
          method: "password",
        });
        attempts++;
        if (attempts === 1)
          return route.fulfill({
            status: 401,
            json: { error: "synthetic denied" },
          });
        confirmed = true;
        return route.fulfill({ json: { ok: true } });
      }
    },
  );
  const roleWrites = () =>
    writes.filter(
      (request) => new URL(request.url()).pathname === "/api/users/9/role",
    );
  await page.goto("/admin?tab=users");
  const target = main.getByRole("row").filter({ hasText: "合成待恢复委员" });
  await target.getByRole("button", { name: "改角色" }).click();
  await selectSharedOption(target.getByLabel("新角色"), "user");
  await target.getByRole("button", { name: "保存角色" }).click();
  await expect(
    target.getByRole("form", { name: "普通角色恢复身份确认" }),
  ).toBeVisible();
  await expect(target.getByRole("button", { name: "保存角色" })).toBeDisabled();
  await target.getByRole("button", { name: "发起身份确认" }).click();
  await expect(target.getByLabel("当前密码")).toBeVisible();
  await target.getByRole("button", { name: "取消身份确认" }).click();
  expect(roleWrites()).toHaveLength(1);
  await target.getByRole("button", { name: "重新确认身份" }).click();
  await expect(target.getByLabel("当前密码")).toHaveCount(0);
  await target.getByRole("button", { name: "发起身份确认" }).click();
  await target.getByLabel("当前密码").fill("synthetic-test-proof");
  await target.getByRole("button", { name: "确认身份", exact: true }).click();
  await expect(target.getByText(/身份确认未完成/)).toBeVisible();
  await expect(target.getByText(/新职务：普通用户/)).toBeVisible();
  expect(roleWrites()).toHaveLength(1);
  await target.getByRole("button", { name: "发起身份确认" }).click();
  await target.getByLabel("当前密码").fill("synthetic-test-proof");
  await target.getByRole("button", { name: "确认身份", exact: true }).click();
  await expect(target.getByText(/身份确认已完成，尚未修改角色/)).toBeVisible();
  expect(roleWrites()).toHaveLength(1);
  await target.getByRole("button", { name: "保存角色" }).click();
  await expect(main.getByText("角色已更新。")).toBeVisible();
  expect(roleWrites()).toHaveLength(2);
  mutation(roleWrites()[0], "PUT", "/api/users/9/role", 6, { role: "user" });
  mutation(roleWrites()[1], "PUT", "/api/users/9/role", 6, { role: "user" });
  expect(roleWrites()[0]?.headers()["idempotency-key"]).toEqual(
    roleWrites()[1]?.headers()["idempotency-key"],
  );
});

test("普通角色恢复切换合成目标后不继续旧确认或自动写入", async ({ page }) => {
  const rows = [
    {
      id: 9,
      username: "合成原目标委员",
      role: "DraftWriter",
      access_level: 1,
      revision: 6,
    },
    {
      id: 10,
      username: "合成另一目标委员",
      role: "DraftWriter",
      access_level: 1,
      revision: 8,
    },
  ];
  const { main, writes } = await setup(
    page,
    "SupervisorGeneral",
    4,
    (route, url) => {
      if (url.pathname === "/api/users") return route.fulfill({ json: rows });
      if (url.pathname === "/api/users/9/role")
        return route.fulfill({
          status: 401,
          json: {
            error: "需要近期身份确认",
            code: "REAUTH_REQUIRED",
            purpose: "permission_change",
          },
        });
      if (url.pathname === "/api/auth/reauth/start")
        return route.fulfill({
          json: {
            transactionId: "synthetic-retired-target",
            methods: ["password"],
            expiresAt: Math.floor(Date.now() / 1000) + 60,
          },
        });
    },
  );
  await page.goto("/admin?tab=users");
  const oldTarget = main.getByRole("row").filter({ hasText: "合成原目标委员" });
  const nextTarget = main
    .getByRole("row")
    .filter({ hasText: "合成另一目标委员" });
  await oldTarget.getByRole("button", { name: "改角色" }).click();
  await selectSharedOption(oldTarget.getByLabel("新角色"), "user");
  await oldTarget.getByRole("button", { name: "保存角色" }).click();
  await oldTarget.getByRole("button", { name: "发起身份确认" }).click();
  await expect(oldTarget.getByLabel("当前密码")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await nextTarget.getByRole("button", { name: "改角色" }).click();
  await expect(nextTarget.getByLabel("新角色")).toBeVisible();
  await expect(
    main.getByRole("form", { name: "普通角色恢复身份确认" }),
  ).toHaveCount(0);
  await expect(
    nextTarget.getByRole("button", { name: "保存角色" }),
  ).toBeDisabled();
  const roleWrites = writes.filter((r) =>
    new URL(r.url()).pathname.endsWith("/role"),
  );
  expect(roleWrites).toHaveLength(1);
  mutation(roleWrites[0], "PUT", "/api/users/9/role", 6, { role: "user" });
  expect(
    writes.some((r) => new URL(r.url()).pathname === "/api/auth/reauth/verify"),
  ).toBeFalsy();
});
