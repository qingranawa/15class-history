import { parseRouteSearch } from "../src/app/route-search";
import { selectSharedOption } from "./helpers/select";
import { expect, test, type Dialog, type Page } from "@playwright/test";

const origin =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");
const site = {
  id: 1001,
  username: "fixture-site",
  role: "user",
  accessLevel: 1,
  rosterVerified: true,
};
const staff = {
  id: 1002,
  username: "fixture-staff",
  role: "Reviewer",
  accessLevel: 3,
  rosterVerified: false,
};
const sample = {
  id: 702,
  revision: 3,
  author_id: 800,
  access_level: 1,
  title: "合成待审稿",
  grade: "八上",
  type: "zhengshi",
  status: "pending_review",
  date: "2026-12-14",
};
type Exchange = {
  path: string;
  method: string;
  bearer: string;
  tag?: string;
  key?: string;
  body?: unknown;
};
type Response = [number, unknown];
const token = (who: "site" | "staff") => `synthetic-integration-${who}`;

async function fakeApi(
  page: Page,
  options: {
    seed?: boolean;
    custom?: (request: Exchange) => Response | undefined;
  } = {},
) {
  const seen: Exchange[] = [];
  if (options.seed)
    await page.addInitScript(() => {
      if (sessionStorage.getItem("phase4-fixture")) return;
      sessionStorage.setItem("phase4-fixture", "1");
      localStorage.setItem("site_token", "synthetic-integration-site");
      localStorage.setItem("admin_token", "synthetic-integration-staff");
    });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === origin && url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const headers = req.headers();
      const exchange = {
        path: url.pathname + url.search,
        method: req.method(),
        bearer: headers.authorization ?? "",
        tag: headers["if-match"],
        key: headers["idempotency-key"],
        body: req.postData() ? req.postDataJSON() : undefined,
      };
      seen.push(exchange);
      const custom = options.custom?.(exchange);
      if (custom) return route.fulfill({ status: custom[0], json: custom[1] });
      if (url.pathname === "/api/auth/login" && exchange.method === "POST") {
        return route.fulfill({
          json: { token: token("site"), user: { id: site.id } },
        });
      }
      if (url.pathname === "/api/auth/me") {
        const identity =
          exchange.bearer === `Bearer ${token("site")}`
            ? site
            : exchange.bearer === `Bearer ${token("staff")}`
              ? staff
              : null;
        return route.fulfill({
          status: identity ? 200 : 401,
          json: identity ?? { error: "signed out" },
        });
      }
      if (url.pathname === "/api/auth/revoke-session")
        return route.fulfill({ json: { revoked: true } });
      if (url.pathname === "/api/config/public")
        return route.fulfill({ json: { defaultGrade: "八上" } });
      if (url.pathname === "/api/biographies/me")
        return route.fulfill({ json: null });
      if (
        url.pathname === "/api/mcp/public/grants" &&
        exchange.method === "GET"
      )
        return route.fulfill({ json: { enabled: true, grants: [] } });
      if (exchange.method === "GET") return route.fulfill({ json: [] });
      return route.fulfill({
        status: 404,
        json: { error: "unexpected synthetic request" },
      });
    },
  );
  return seen;
}

test("site credential login preserves old return URL and does not change staff credential", async ({
  page,
}) => {
  const seen = await fakeApi(page);
  await page.goto(
    origin + "/history/login.html?redirect=account.html%3Fsource%3Dsynthetic",
  );
  await page.evaluate(
    (value) => localStorage.setItem("admin_token", value),
    token("staff"),
  );
  await page.getByLabel("用户名").fill(site.username);
  await page
    .getByLabel("密码", { exact: true })
    .fill("synthetic-password/not-real");
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
  await expect(page).toHaveURL(origin + "/account?source=synthetic");
  await expect(page.locator(".account-menu > summary")).toContainText(
    site.username,
  );
  await page
    .getByRole("navigation", { name: "个人事务分类" })
    .getByRole("link", { name: "我的投稿", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "我的投稿", level: 1 }),
  ).toBeVisible();
  expect(seen.find(({ path }) => path === "/api/auth/login")?.bearer).toBe("");
  expect(
    seen.find(({ path }) => path === "/api/materials?mine=1")?.bearer,
  ).toBe(`Bearer ${token("site")}`);
  expect(await page.evaluate(() => localStorage.getItem("admin_token"))).toBe(
    token("staff"),
  );
});

test("anonymous legacy submission returns to the canonical form after site login", async ({
  page,
}) => {
  const seen = await fakeApi(page);
  const returnPath = "/submit?source=synthetic#draft";
  await page.goto(origin + "/history/submit.html?source=synthetic#draft");
  await expect(page).toHaveURL(origin + returnPath);
  await expect(page.getByLabel("稿件正文")).toHaveCount(0);
  await page.getByRole("link", { name: "登录账户", exact: true }).click();
  await expect(page).toHaveURL(
    origin + "/login?redirect=" + encodeURIComponent(returnPath),
  );

  await page.getByLabel("用户名").fill(site.username);
  await page
    .getByLabel("密码", { exact: true })
    .fill("synthetic-password/not-real");
  await page.getByRole("button", { name: "登录账户", exact: true }).click();
  await expect(page).toHaveURL(origin + returnPath);
  await expect(page.getByLabel("稿件标题")).toBeVisible();
  await expect(page.getByLabel("稿件正文")).toBeVisible();
  expect(
    seen
      .filter(({ method }) => method === "POST")
      .map(({ path, bearer }) => ({ path, bearer })),
  ).toEqual([{ path: "/api/auth/login", bearer: "" }]);
  expect(
    await page.evaluate(() => [
      localStorage.getItem("site_token"),
      localStorage.getItem("admin_token"),
    ]),
  ).toEqual([token("site"), null]);
});

test("admin rejects ordinary identity and never saves it in admin credentials", async ({
  page,
}) => {
  await fakeApi(page);
  await page.goto(origin + "/admin.html");
  await page.evaluate(
    (value) => localStorage.setItem("site_token", value),
    token("site"),
  );
  await page.getByLabel("用户名").fill(site.username);
  await page
    .getByLabel("密码", { exact: true })
    .fill("synthetic-password/not-real");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("管理系统仅限编纂委员");
  expect(
    await page.evaluate(() => [
      localStorage.getItem("site_token"),
      localStorage.getItem("admin_token"),
    ]),
  ).toEqual([token("site"), null]);
});

test("quoted or duplicated embedded flags never admit the editorial scope", async ({
  page,
}) => {
  const seen = await fakeApi(page, { seed: true });
  for (const entry of [
    "/editorial.html?embedded=%221%22&tab=review",
    "/history/editorial.html?embedded=1&embedded=0&tab=review",
    "/editorial?embedded=%221%22&tab=review",
    "/editorial?embedded=1&embedded=0&tab=review",
  ]) {
    await page.goto(origin + entry);
    await expect(page).toHaveURL(origin + "/");
    await expect(page.getByLabel(`账户菜单：${site.username}`)).toBeVisible();
  }
  expect(seen.some(({ bearer }) => bearer === `Bearer ${token("staff")}`)).toBe(
    false,
  );
  await page.goto(origin + "/history/editorial.html?embedded=1&tab=review");
  await expect(page).toHaveURL(origin + "/editorial?embedded=1&tab=review");
  await expect(page.getByRole("heading", { name: "稿件审核" })).toBeVisible();
  expect(
    seen.some(
      ({ path, bearer }) =>
        path === "/api/records?status=pending_review" &&
        bearer === `Bearer ${token("staff")}`,
    ),
  ).toBe(true);
});

test("public submission reuses the same operation ID after an uncertain response", async ({
  page,
}) => {
  let writes = 0;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "POST") {
        return ++writes === 1
          ? [503, { error: "synthetic failure" }]
          : [201, { id: 917, revision: 1 }];
      }
    },
  });
  await page.goto(origin + "/submit.html");
  await page.getByLabel("稿件标题").fill("合成标题");
  await page.getByLabel("稿件正文").fill("合成正文");
  await page.getByRole("button", { name: "提交草稿" }).click();
  await expect(page.getByRole("alert")).toContainText("操作未获确认");
  await expect(page.getByLabel("稿件标题")).toHaveValue("合成标题");
  await expect(page.getByLabel("稿件正文")).toHaveValue("合成正文");
  await expect(page.locator(".submission-count")).toHaveText("4 字");
  expect(writes).toBe(1);
  await page.getByRole("button", { name: "提交草稿" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "投稿成功" }),
  ).toBeVisible();
  await expect(page.getByLabel("稿件标题")).toHaveValue("");
  await expect(page.getByLabel("稿件正文")).toHaveValue("");
  await expect(page.locator(".submission-count")).toHaveText("0 字");
  const requests = seen.filter(({ method }) => method === "POST");
  expect(requests).toHaveLength(2);
  expect(requests[0]!.key).toMatch(/^[\w-]{16,128}$/);
  expect(requests[1]!.key).toBe(requests[0]!.key);
  expect(requests[0]).toMatchObject({
    bearer: `Bearer ${token("site")}`,
    body: { materialType: "text" },
  });
});

test("submission editor preserves validation, counts and links at narrow width", async ({
  page,
}) => {
  const seen = await fakeApi(page, { seed: true });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(origin + "/submit");
  const title = page.getByLabel("稿件标题");
  const body = page.getByLabel("稿件正文");
  const button = page.getByRole("button", { name: "提交草稿" });
  const count = page.locator(".submission-count");
  await expect(page.getByRole("heading", { name: "提交草稿。" })).toBeVisible();
  await expect(
    page.locator("main").getByRole("link", { name: "投稿指南", exact: true }),
  ).toHaveAttribute("href", "/contribute");
  await expect(
    page.locator(".submission-actions").getByRole("link", { name: "编纂宪章" }),
  ).toHaveAttribute("href", "/principle");
  await expect(count).toHaveText("0 字");
  await button.click();
  await expect(title).toBeFocused();
  await title.fill("合成标题");
  await body.fill(" ");
  await button.click();
  await expect(page.getByRole("alert")).toHaveText("请填写投稿标题和正文。");
  await body.fill("往事🙂".repeat(500));
  await expect(count).toHaveText("1500 字");
  await expect(body).toHaveValue("往事🙂".repeat(500));
  await expect(page.locator("main")).toHaveCount(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  expect(seen.filter(({ method }) => method !== "GET")).toHaveLength(0);
});

test("review conflicts do not resubmit until an explicit refresh; new decision gets new revision and ID", async ({
  page,
}) => {
  let reads = 3;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/records?status=pending_review")
        return [200, [{ ...sample, revision: reads }]];
      if (req.path === "/api/records/702/versions")
        return [
          200,
          [
            {
              id: 705,
              record_id: 702,
              is_original: 1,
              is_default: 1,
              revision: 2,
              default_revision: 1,
              access_level: 1,
              status: "draft",
              name: "原文",
              body: "合成稿件原文",
              sort_order: 0,
            },
          ],
        ];
      if (req.path === "/api/records/702/review") {
        if (req.tag === '"3"') {
          reads = 4;
          return [409, { currentRevision: 4, error: "stale" }];
        }
        return [200, { revision: 5, status: "rejected" }];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=review");
  await page.getByRole("button", { name: sample.title, exact: true }).click();
  await page.getByLabel("审核意见").fill("合成退回原因");
  const reject = page.getByRole("button", { name: "驳回并退回" });
  await reject.click();
  await expect(page.getByRole("alert")).toContainText("没有自动重试");
  await expect(reject).toBeDisabled();
  expect(seen.filter(({ method }) => method === "POST")).toHaveLength(1);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "重新读取" }).click();
  await page.getByLabel("审核意见").fill("二次核对后合成退回");
  await reject.click();
  await expect
    .poll(() => seen.filter(({ method }) => method === "POST").length)
    .toBe(2);
  const requests = seen.filter(({ method }) => method === "POST");
  expect(requests.map(({ tag, bearer }) => [tag, bearer])).toEqual([
    ['"3"', `Bearer ${token("staff")}`],
    ['"4"', `Bearer ${token("staff")}`],
  ]);
  expect(requests[0]!.key).not.toBe(requests[1]!.key);
});

test("批量调整等级为每条史事提交修订号并重新读取结果", async ({ page }) => {
  let current = 1;
  let revision = sample.revision;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        req.bearer === `Bearer ${token("staff")}`
      ) {
        return [200, { ...staff, role: "SupervisorGeneral", accessLevel: 1 }];
      }
      if (req.path === "/api/records" && req.method === "GET")
        return [200, [{ ...sample, access_level: current, revision }]];
      if (req.path === "/api/records/702" && req.method === "PUT") {
        current = 6;
        revision++;
        return [200, { id: 702, revision }];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=access");
  await page.getByRole("tab", { name: "史事访问等级" }).click();
  await page.getByRole("checkbox", { name: "选择史事 #702" }).check();
  await page.getByRole("combobox", { name: "批量目标访问等级" }).click();
  await page.getByRole("option", { name: "Lv.6", exact: true }).click();
  await page.getByRole("button", { name: "应用调整" }).click();
  await page
    .getByRole("dialog", { name: "调整史事访问等级" })
    .getByRole("button", { name: "确认调整" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "成功 1 条，失败 0 条" }),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: sample.title }),
  ).toContainText("Lv.6");
  expect(revision).toBe(4);
  const writes = seen.filter(({ method }) => method === "PUT");
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    path: "/api/records/702",
    tag: '"3"',
    body: { accessLevel: 6 },
  });
  expect(writes[0]?.key).toBeTruthy();
  expect(
    seen
      .slice(seen.indexOf(writes[0]!) + 1)
      .some(({ path, method }) => path === "/api/records" && method === "GET"),
  ).toBe(true);
});

test("legacy material without a positive revision is read-only", async ({
  page,
}) => {
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "GET")
        return [
          200,
          [
            {
              id: 914,
              title: "合成旧素材",
              content: "仅查看正文",
              submitter_id: 1002,
              material_type: "text",
              status: "submitted",
              revision: 0,
              decision: "pending",
            },
          ],
        ];
    },
  });
  await page.goto(origin + "/admin.html?tab=materials");
  await page.getByRole("button", { name: "查看素材：合成旧素材" }).click();
  const item = page.getByRole("dialog", { name: "素材详情" });
  await expect(item.getByText("此素材暂只读", { exact: false })).toBeVisible();
  await expect(item.getByRole("button", { name: "编辑" })).toBeDisabled();
  await expect(
    item.getByRole("button", { name: "采纳", exact: true }),
  ).toBeDisabled();
  await expect(
    item.getByRole("button", { name: "删除", exact: true }),
  ).toBeDisabled();
  await expect(item.getByText("仅查看正文")).toBeVisible();
  expect(
    seen.some(
      ({ path, method }) =>
        path.startsWith("/api/materials") && method !== "GET",
    ),
  ).toBe(false);
});

test("management entries with trailing separators reject or use only canonical management scope", async ({
  page,
}) => {
  const seen = await fakeApi(page, { seed: true });
  for (const entry of [
    "/admin.html/",
    "/history/admin.html/",
    "/history/editorial.html/?embedded=1&tab=review",
  ]) {
    const before = seen.length;
    await page.goto(origin + entry);
    const canonical = entry.includes("admin.html")
      ? "/admin"
      : entry.replace("/?", "?").replace(/\/$/, "");
    await expect
      .poll(
        async () =>
          page.url() === origin + canonical ||
          (await page.getByRole("heading", { name: "未找到页面" }).isVisible()),
      )
      .toBe(true);
    if (page.url() === origin + canonical) {
      // The local server can canonicalize the document URL before React starts.
      await expect(
        page.getByText(staff.username, { exact: false }).first(),
      ).toBeVisible();
      expect(
        seen.slice(before).find(({ path }) => path === "/api/auth/me")?.bearer,
      ).toBe(`Bearer ${token("staff")}`);
      expect(
        seen
          .slice(before)
          .some(({ bearer }) => bearer === `Bearer ${token("site")}`),
      ).toBe(false);
    } else {
      await expect(
        page.getByRole("heading", { name: "未找到页面" }),
      ).toBeVisible();
      await expect(page.getByLabel(`账户菜单：${site.username}`)).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "管理栏目" }),
      ).toHaveCount(0);
      expect(
        seen
          .slice(before)
          .some(({ bearer }) => bearer === `Bearer ${token("staff")}`),
      ).toBe(false);
    }
  }
});

test("switching record editors or changing version default never silently discards a dirty original", async ({
  page,
}) => {
  const published = { ...sample, title: "已发布合成稿", status: "approved" };
  let selected = 705;
  const versions = [
    {
      id: 705,
      record_id: 702,
      is_original: 1,
      is_default: 1,
      revision: 2,
      default_revision: 1,
      access_level: 1,
      status: "published",
      name: "原文",
      body: "合成原文",
      sort_order: 0,
    },
    {
      id: 706,
      record_id: 702,
      is_original: 0,
      is_default: 0,
      revision: 4,
      default_revision: 1,
      access_level: 1,
      status: "published",
      name: "第二版本",
      body: "合成次版",
      sort_order: 1,
    },
  ];
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        req.bearer === `Bearer ${token("staff")}`
      ) {
        return [200, { ...staff, role: "SupervisorGeneral", accessLevel: 4 }];
      }
      if (req.path === "/api/records?status=approved")
        return [200, [published]];
      if (req.path === "/api/records/702/versions") {
        return [
          200,
          versions.map((version) => ({
            ...version,
            is_default: version.id === selected,
          })),
        ];
      }
      if (
        req.path === "/api/records/702/default-version" &&
        req.method === "PUT"
      ) {
        selected = 706;
        return [200, { revision: 2 }];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=published");
  await page
    .getByRole("button", { name: published.title, exact: true })
    .click();
  await page.getByRole("button", { name: "编辑原文" }).click();
  const editor = page.getByRole("region", { name: "编辑史事" });
  await editor.getByLabel("原文正文").fill("未保存的合成原文");
  page.once("dialog", (dialog) => dialog.dismiss());
  await editor.getByRole("button", { name: "退出编辑" }).click();
  await expect(editor.getByLabel("原文正文")).toHaveValue("未保存的合成原文");
  page.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "退出编辑" }).click();
  await page.getByText(/^第二版本 · 已发布/).click();
  await page.getByRole("button", { name: "编辑阅读版本" }).click();
  const versionEditor = page.getByRole("region", { name: "当前编辑表单" });
  await expect(versionEditor).toBeFocused();
  await expect(
    versionEditor.getByRole("button", { name: "关闭当前编辑" }),
  ).toBeInViewport();
  await versionEditor.getByLabel("正文").fill("未保存的合成版本");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "设为默认阅读版本" }).click();
  await expect(versionEditor.getByLabel("正文")).toHaveValue(
    "未保存的合成版本",
  );
  expect(seen.filter(({ method }) => method === "PUT")).toEqual([]);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "设为默认阅读版本" }).click();
  await expect(
    page.getByText(/^第二版本 · 已发布 · Lv.1 · 默认版本$/),
  ).toBeVisible();
  await expect(versionEditor).toHaveCount(0);
  expect(seen.filter(({ method }) => method === "PUT")).toMatchObject([
    {
      path: "/api/records/702/default-version",
      tag: '"1"',
      body: { versionId: 706, versionRevision: 4 },
    },
  ]);
});

test("editorial lists retain dated headings, accessible topic counts and server anniversaries", async ({
  page,
}) => {
  const base = { revision: 1, access_level: 0, status: "published" };
  const topic = { ...base, sort_mode: "chronology", display_order: 0 };
  const memorial = {
    ...base,
    month: 4,
    day: 2,
    enabled: 1,
    event_year: 2020,
    description: "合成说明",
  };
  await fakeApi(page, {
    seed: true,
    custom({ path }) {
      if (path === "/api/records")
        return [
          200,
          [
            { ...sample, id: 41 },
            { ...sample, id: 999, access_level: 5 },
          ],
        ];
      if (path === "/api/committee-history")
        return [
          200,
          [
            { ...base, id: 1, title: "已定", event_date: "2025-04-06" },
            { ...base, id: 2, title: "未定", event_date: null },
          ],
        ];
      if (path === "/api/topics")
        return [
          200,
          [
            {
              ...topic,
              id: 3,
              title: "合成专题",
              records: [{ id: 41 }, { id: 999 }],
            },
            { ...topic, id: 4, title: "空专题", records: [] },
          ],
        ];
      if (path === "/api/commemorations?all=1")
        return [
          200,
          [
            {
              ...memorial,
              id: 5,
              title: "合成纪念日",
              yearsSince: 5,
              related_record_ids: [41, 999],
            },
            { ...memorial, id: 6, title: "当年", yearsSince: 0, enabled: 0 },
            {
              ...memorial,
              id: 7,
              title: "无年份",
              event_year: null,
              yearsSince: null,
            },
          ],
        ];
    },
  });
  const card = (name: string) =>
    page
      .locator(".editorial-card")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await page.goto(origin + "/admin.html?tab=committee");
  await expect(card("2025-04-06 · 已定")).toBeVisible();
  await expect(card("未定日期 · 未定")).toBeVisible();
  await page.goto(origin + "/admin.html?tab=topics");
  await expect(card("合成专题")).toContainText("1 条可访问史事");
  await expect(card("空专题")).toContainText("0 条可访问史事");
  await page.goto(origin + "/admin.html?tab=commemorations");
  await expect(card("合成纪念日")).toContainText("4 月 2 日 · 5 周年");
  await expect(card("合成纪念日")).toContainText("Lv.0 · 启用 · 关联史事 41");
  await expect(card("合成纪念日")).not.toContainText("999");
  await expect(card("合成纪念日")).toContainText("合成说明");
  await expect(card("当年")).toContainText("4 月 2 日 · 0 周年");
  await expect(card("当年")).toContainText("停用");
  await expect(card("无年份")).toContainText("周年待设");
});

for (const section of [
  { tab: "committee", label: "委员会史", endpoint: "/api/committee-history" },
  { tab: "topics", label: "专题史", endpoint: "/api/topics" },
  { tab: "commemorations", label: "纪念日", endpoint: "/api/commemorations" },
]) {
  test(`编纂栏目创建及修订保留可访问关联：${section.label}`, async ({
    page,
  }) => {
    const title = `合成${section.label}条目`;
    const revisedTitle = `${title}修订`;
    const id = 402;
    let row: Record<string, unknown> | null = null;
    const listPath =
      section.tab === "commemorations"
        ? section.endpoint + "?all=1"
        : section.endpoint;
    const seen = await fakeApi(page, {
      seed: true,
      custom({ path, method, body }) {
        if (path === "/api/records")
          return [
            200,
            [
              { ...sample, id: 41, title: "合成可见源甲" },
              { ...sample, id: 42, title: "合成可见源乙" },
              { ...sample, id: 99, title: "合成不可见源", access_level: 5 },
            ],
          ];
        if (path === "/api/characters")
          return [200, [{ id: 4, name: "合成关联人物" }]];
        if (path === "/api/topics" && section.tab === "commemorations")
          return [
            200,
            [
              {
                id: 5,
                revision: 1,
                access_level: 0,
                title: "合成上游专题",
                sort_mode: "chronology",
                display_order: 0,
                status: "published",
                records: [],
              },
            ],
          ];
        if (path === listPath && method === "GET")
          return [200, row ? [row] : []];
        if (
          (path === section.endpoint && method === "POST") ||
          (path === `${section.endpoint}/${id}` && method === "PUT")
        ) {
          const payload = body as Record<string, unknown>;
          row = {
            id,
            title: payload.title,
            revision: method === "POST" ? 1 : 2,
            access_level: payload.accessLevel,
            status: payload.status ?? "published",
            body: payload.body,
            event_date: payload.eventDate,
            related_record_ids: payload.relatedRecordIds,
            related_character_ids: payload.relatedCharacterIds,
            summary: payload.summary,
            sort_mode: payload.sortMode,
            display_order: payload.displayOrder,
            records: Array.isArray(payload.recordIds)
              ? payload.recordIds.map((id) => ({ id }))
              : [],
            month: payload.month,
            day: payload.day,
            event_year: payload.eventYear,
            yearsSince: 4,
            enabled: payload.enabled,
            description: payload.description,
            related_topic_ids: payload.relatedTopicIds,
            display_from: payload.displayFrom,
            display_until: payload.displayUntil,
          };
          return [method === "POST" ? 201 : 200, { id }];
        }
      },
    });
    await page.goto(origin + `/admin?tab=${section.tab}`);
    await page.getByRole("button", { name: "新增条目" }).click();
    const titleInput = page.getByLabel("标题", { exact: true });
    await titleInput.fill(title);
    await expect(
      page.getByRole("checkbox", { name: "合成不可见源" }),
    ).toHaveCount(0);
    await page
      .getByRole("checkbox", { name: "合成可见源甲", exact: true })
      .check();
    let expected: Record<string, unknown>;
    let heading = title;
    if (section.tab === "committee") {
      await page.getByLabel("日期", { exact: true }).fill("2026-12-10");
      await page.getByLabel("正文", { exact: true }).fill("合成委员会史正文");
      await page
        .getByRole("checkbox", { name: "合成关联人物", exact: true })
        .check();
      await expect(
        page.getByRole("combobox", { name: "发布状态" }),
      ).toHaveCount(0);
      expected = {
        body: "合成委员会史正文",
        eventDate: "2026-12-10",
        status: "draft",
        relatedRecordIds: [41],
        relatedCharacterIds: [4],
      };
      heading = `2026-12-10 · ${title}`;
    } else if (section.tab === "topics") {
      await selectSharedOption(
        page.getByRole("combobox", { name: "展示排序" }),
        "custom",
      );
      await page
        .getByRole("checkbox", { name: "合成可见源乙", exact: true })
        .check();
      await page.getByRole("button", { name: "上移合成可见源乙" }).click();
      const chosen = page.getByRole("list", { name: "已选关联史事" });
      const beta = chosen.locator("li").filter({ hasText: "合成可见源乙" });
      const alpha = chosen.locator("li").filter({ hasText: "合成可见源甲" });
      await expect(chosen.locator("li").first()).toContainText("合成可见源乙");
      await beta.getByText("拖动排序", { exact: true }).dragTo(alpha);
      await expect(chosen.locator("li").first()).toContainText("合成可见源甲");
      await beta.getByText("拖动排序", { exact: true }).dragTo(alpha);
      await expect(chosen.locator("li").first()).toContainText("合成可见源乙");
      expected = { sortMode: "custom", recordIds: [42, 41] };
    } else {
      await page.getByLabel("月份", { exact: true }).fill("4");
      await page.getByLabel("日期", { exact: true }).fill("2");
      await page.getByLabel("成立年份").fill("2022");
      await page.getByLabel("说明", { exact: true }).fill("合成纪念日说明");
      await page.getByRole("checkbox", { name: "启用首页横幅" }).check();
      await page.getByRole("checkbox", { name: "合成上游专题" }).check();
      expected = {
        month: 4,
        day: 2,
        eventYear: 2022,
        description: "合成纪念日说明",
        enabled: true,
        relatedRecordIds: [41],
        relatedTopicIds: [5],
      };
    }
    await page.getByRole("button", { name: "保存", exact: true }).click();
    const card = page.locator("li.editorial-card").filter({
      has: page.getByRole("heading", { name: heading, exact: true }),
    });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(titleInput).toHaveValue(title);
    await titleInput.fill(revisedTitle);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: new RegExp(revisedTitle) }),
    ).toBeVisible();

    const writes = seen.filter(({ method }) => method !== "GET");
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({
      path: section.endpoint,
      method: "POST",
      bearer: `Bearer ${token("staff")}`,
      body: { ...expected, title },
    });
    expect(writes[1]).toMatchObject({
      path: `${section.endpoint}/${id}`,
      method: "PUT",
      tag: '"1"',
      bearer: `Bearer ${token("staff")}`,
      body: { ...expected, title: revisedTitle },
    });
    expect(writes[0]?.key).toMatch(/^[A-Za-z0-9._~-]{16,128}$/);
    expect(writes[1]?.key).toMatch(/^[A-Za-z0-9._~-]{16,128}$/);
    expect(writes[1]?.key).not.toBe(writes[0]?.key);
  });
}

test("管理年表保存和移除仅改变条目，保留史事源和原修订要求", async ({
  page,
}) => {
  const timeline = {
    id: 406,
    revision: 2,
    title: "合成保留史事",
    access_level: 0,
    source_type: "record",
    source_id: 41,
    event_date: "2026-12-10",
    summary: "合成年表初始摘要",
    importance: 2,
    display_order: 0,
  };
  let present = true;
  const seen = await fakeApi(page, {
    seed: true,
    custom({ path, method, body }) {
      if (path === "/api/records")
        return [200, [{ ...sample, id: 41, title: timeline.title }]];
      if (path.startsWith("/api/timeline") && method === "GET")
        return [200, present ? [timeline] : []];
      if (path === "/api/timeline" && method === "POST") {
        timeline.summary = (body as { summary: string }).summary;
        timeline.revision = 3;
        return [200, { id: timeline.id }];
      }
      if (path === `/api/timeline/${timeline.id}` && method === "DELETE") {
        present = false;
        return [200, {}];
      }
    },
  });
  await page.goto(origin + "/admin?tab=timeline");
  await page.getByRole("button", { name: "年表搜索与筛选" }).click();
  await page.getByRole("spinbutton", { name: "年份" }).fill("2026");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect(page).toHaveURL((url) => {
    const search = parseRouteSearch(url.search);
    return (
      url.origin === origin &&
      url.pathname === "/admin" &&
      search.tab === "timeline" &&
      search.year === "2026"
    );
  });
  await expect(
    page.getByRole("button", { name: "移除条件：年份" }),
  ).toContainText("2026");
  await expect
    .poll(() =>
      seen.some(
        ({ path, method }) =>
          path === "/api/timeline?year=2026" && method === "GET",
      ),
    )
    .toBe(true);
  const entry = page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      name: `${timeline.event_date} · ${timeline.title}`,
      exact: true,
    }),
  });
  await entry.getByRole("button", { name: "编辑年表条目" }).click();
  const summary = page.getByRole("textbox", { name: "摘要", exact: true });
  await expect(summary).toHaveValue("合成年表初始摘要");
  await summary.fill("合成修订年表摘要");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    entry.getByText("合成修订年表摘要", { exact: true }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await entry.getByRole("button", { name: "移除年表条目" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "来源保留" }),
  ).toBeVisible();
  await expect(page.getByText("暂无年表条目。")).toBeVisible();
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    {
      path: "/api/timeline",
      method: "POST",
      tag: '"2"',
      body: { sourceType: "record", sourceId: 41, summary: "合成修订年表摘要" },
    },
    { path: "/api/timeline/406", method: "DELETE", tag: '"3"' },
  ]);
});

test("素材附件只生成安全 HTTP 链接，原始文本按字面显示", async ({ page }) => {
  const common = {
    revision: 1,
    material_type: "file",
    status: "submitted",
    submitter_id: 1010,
    submitter_name: "合成提交者",
    decision: "pending",
    content: "合成备注：<书名>与引号",
  };
  await fakeApi(page, {
    seed: true,
    custom({ path }) {
      if (path === "/api/materials")
        return [
          200,
          [
            {
              ...common,
              id: 451,
              title: "合成 HTTPS 附件",
              file_url: "https://example.test/paper.pdf",
            },
            {
              ...common,
              id: 452,
              title: "合成非 HTTP 附件",
              file_url: "mailto:fixture@example.test",
            },
          ],
        ];
    },
  });
  await page.goto(origin + "/admin?tab=materials");
  await page.getByRole("button", { name: "查看素材：合成 HTTPS 附件" }).click();
  const https = page.getByRole("dialog", { name: "素材详情" });
  const link = https.getByRole("link", { name: "打开外部附件链接（新窗口）" });
  await expect(link).toHaveAttribute("href", "https://example.test/paper.pdf");
  await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
  await expect(https.getByText(common.content, { exact: true })).toBeVisible();
  await https.getByRole("button", { name: "关闭对话框" }).click();
  await page
    .getByRole("button", { name: "查看素材：合成非 HTTP 附件" })
    .click();
  const invalid = page.getByRole("dialog", { name: "素材详情" });
  await expect(invalid.getByText("附件链接格式不受支持。")).toBeVisible();
  await expect(invalid.getByRole("link")).toHaveCount(0);
});

test("素材表格支持筛选、预览、编辑、采纳、拒绝和删除", async ({
  page,
}, testInfo) => {
  const rows = [
    {
      id: 451,
      title: "合成班级活动记录",
      content: "第一段\n第二段",
      material_type: "text",
      file_url: "",
      submitter_id: 1002,
      submitter_name: "合成提交者",
      status: "submitted",
      decision: "pending",
      created_at: "2026-12-14 10:30:00",
      revision: 1,
    },
  ];
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        req.bearer === `Bearer ${token("staff")}`
      )
        return [200, { ...staff, role: "SupervisorGeneral" }];
      if (req.path === "/api/materials" && req.method === "GET")
        return [200, rows];
      if (req.path === "/api/materials" && req.method === "POST") {
        const body = req.body as { title: string; content: string };
        rows.push({
          ...rows[0]!,
          id: 452,
          title: body.title,
          content: body.content,
          revision: 1,
        });
        return [201, { id: 452, revision: 1 }];
      }
      if (req.path === "/api/materials/452" && req.method === "PUT") {
        const body = req.body as { title: string; content: string };
        Object.assign(rows[1]!, body, { revision: 2 });
        return [200, { revision: 2 }];
      }
      if (req.path === "/api/materials/452/decision" && req.method === "PUT") {
        const body = req.body as { decision: string };
        Object.assign(rows[1]!, body, { revision: rows[1]!.revision + 1 });
        return [200, { revision: rows[1]!.revision }];
      }
      if (req.path === "/api/materials/452" && req.method === "DELETE") {
        rows.pop();
        return [200, { deleted: true }];
      }
    },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + "/admin?tab=materials");
  await expect(page.getByRole("table")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("素材列表.png") });
  await page.getByRole("button", { name: "素材搜索与筛选" }).click();
  await page.getByLabel("搜索素材").fill("不存在");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect(page.getByText("没有符合筛选条件的素材")).toBeVisible();
  await page.getByRole("button", { name: "素材搜索与筛选" }).click();
  await page.getByRole("button", { name: "重置条件" }).click();
  await page.getByRole("button", { name: "应用搜索" }).click();
  await page.getByRole("button", { name: "素材搜索与筛选" }).click();
  await selectSharedOption(
    page.getByRole("combobox", { name: "整理状态" }),
    "organized",
  );
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect(page.getByText("没有符合筛选条件的素材")).toBeVisible();
  await page.getByRole("button", { name: "素材搜索与筛选" }).click();
  await page.getByRole("button", { name: "重置条件" }).click();
  await page.getByRole("button", { name: "应用搜索" }).click();
  await page.getByRole("button", { name: "登记新素材" }).click();
  const create = page.getByRole("dialog", { name: "登记新素材" });
  await create.getByLabel("标题").fill("合成新素材");
  await create.getByLabel("内容").fill("合成正文");
  await create.getByRole("button", { name: "保存素材" }).click();
  await expect(create).toHaveCount(0);
  await page.getByRole("button", { name: "查看素材：合成新素材" }).click();
  const preview = page.getByRole("dialog", { name: "素材详情" });
  await expect(preview.getByRole("region", { name: "素材正文" })).toContainText(
    "合成正文",
  );
  await page.screenshot({ path: testInfo.outputPath("素材预览.png") });
  await preview.getByRole("button", { name: "编辑", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑素材" });
  await expect(edit.getByLabel("标题")).toBeFocused();
  await edit.getByLabel("标题").fill("合成修订素材");
  await edit.getByLabel("内容").fill("修订正文");
  await expect(
    edit.getByRole("region", { name: "正文实时预览" }),
  ).toContainText("修订正文");
  await edit.getByRole("button", { name: "保存素材" }).click();
  await expect(edit).toHaveCount(0);
  await page.getByRole("button", { name: "查看素材：合成修订素材" }).click();
  await preview.getByRole("button", { name: "采纳", exact: true }).click();
  await expect(preview.getByText("已采纳", { exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "不采纳", exact: true }).click();
  await expect(preview.getByText("未采纳", { exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "删除", exact: true }).click();
  await preview.getByRole("button", { name: "确认删除" }).click();
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "查看素材：合成修订素材" }),
  ).toHaveCount(0);
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    { path: "/api/materials", method: "POST", body: { title: "合成新素材" } },
    { path: "/api/materials/452", method: "PUT", tag: '"1"' },
    {
      path: "/api/materials/452/decision",
      method: "PUT",
      tag: '"2"',
      body: { decision: "accepted" },
    },
    {
      path: "/api/materials/452/decision",
      method: "PUT",
      tag: '"3"',
      body: { decision: "rejected" },
    },
    { path: "/api/materials/452", method: "DELETE", tag: '"4"' },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: testInfo.outputPath("素材列表移动端.png") });
  await page
    .getByRole("button", { name: "查看素材：合成班级活动记录" })
    .click();
  await expect(preview.getByRole("region", { name: "素材正文" })).toBeVisible();
  await preview.getByRole("button", { name: "关闭对话框" }).click();
});

test("素材工作区适配窄屏、深色、文字缩放和键盘操作", async ({
  page,
}, testInfo) => {
  const common = {
    submitter_id: 1002,
    submitter_name: "合成提交者",
    revision: 1,
    decision: "pending",
    status: "submitted",
    created_at: "2026-12-14 10:30:00",
  };
  await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "GET")
        return [
          200,
          [
            {
              ...common,
              id: 1,
              title: "合成文字材料",
              material_type: "text",
              content: "合成正文",
            },
            {
              ...common,
              id: 2,
              title: "合成图片材料",
              material_type: "image",
              file_url: "https://example.test/image.png",
              status: "organized",
            },
            {
              ...common,
              id: 3,
              title: "合成档案文件",
              material_type: "file",
              file_url: "https://example.test/file.pdf",
              decision: "accepted",
            },
          ],
        ];
    },
  });
  await page.goto(origin + "/admin?tab=materials");
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  async function checkContrast() {
    const ratios = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      function luminance() {
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        const linear = (n: number) =>
          n / 255 <= 0.04045
            ? n / 255 / 12.92
            : ((n / 255 + 0.055) / 1.055) ** 2.4;
        return 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
      }
      return [
        ".material-workspace__header h2",
        ".material-workspace__header [data-slot=button]",
        ".material-table thead th",
        ".material-state",
        ".material-state[data-decision=accepted]",
      ].map((selector) => {
        const element = document.querySelector(selector)!;
        const chain: Element[] = [];
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        )
          chain.unshift(node);
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 1, 1);
        for (const node of chain) {
          ctx.fillStyle = getComputedStyle(node).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
        }
        const background = luminance();
        ctx.fillStyle = getComputedStyle(element).color;
        ctx.fillRect(0, 0, 1, 1);
        const foreground = luminance();
        const style = getComputedStyle(element);
        return {
          selector,
          color:
            style.color +
            " bg=" +
            style.backgroundColor +
            " duration=" +
            style.transitionDuration +
            " delay=" +
            style.transitionDelay,
          ratio:
            (Math.max(background, foreground) + 0.05) /
            (Math.min(background, foreground) + 0.05),
        };
      });
    });
    for (const { selector, color, ratio } of ratios)
      expect(ratio, selector + " " + color).toBeGreaterThanOrEqual(4.5);
  }
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const sizes = await page
      .locator(".admin-main")
      .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(sizes.scroll).toBeLessThanOrEqual(sizes.client + 1);
  }
  await checkContrast();
  await page.screenshot({ path: testInfo.outputPath("素材管理桌面端.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: testInfo.outputPath("素材管理移动端.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
  await checkContrast();
  await page.screenshot({ path: testInfo.outputPath("素材列表深色.png") });
  const trigger = page.getByRole("button", { name: "查看素材：合成文字材料" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "素材详情" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 640, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
    document.documentElement.dir = "rtl";
  });
  const sizes = await page
    .locator(".admin-main")
    .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(sizes.scroll).toBeLessThanOrEqual(sizes.client + 1);
  await page.getByRole("button", { name: "查看素材：合成图片材料" }).click();
  await expect(
    dialog.getByRole("button", { name: "加载图片预览" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "打开外部附件链接（新窗口）" }),
  ).toHaveAttribute("href", "https://example.test/image.png");
  await page.route("https://example.test/image.png", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>',
    }),
  );
  await dialog.getByRole("button", { name: "加载图片预览" }).click();
  const image = dialog.getByRole("img", { name: "合成图片材料" });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(16);
});

test("素材编辑冲突保留草稿并要求显式载入最新修订", async ({ page }) => {
  let revision = 1;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "GET")
        return [
          200,
          [
            {
              id: 11,
              title: "合成冲突素材",
              content: revision === 1 ? "初始正文" : "服务器正文",
              material_type: "text",
              submitter_id: 1002,
              status: "submitted",
              revision,
            },
          ],
        ];
      if (req.path === "/api/materials/11" && req.method === "PUT") {
        revision = 2;
        return [409, { error: "revision conflict", currentRevision: 2 }];
      }
    },
  });
  await page.goto(origin + "/admin?tab=materials");
  await page.getByRole("button", { name: "查看素材：合成冲突素材" }).click();
  await page
    .getByRole("dialog", { name: "素材详情" })
    .getByRole("button", { name: "编辑" })
    .click();
  const editor = page.getByRole("dialog", { name: "编辑素材" });
  await selectSharedOption(
    editor.getByRole("combobox", { name: "类型" }),
    "image",
  );
  const dismissed = page
    .waitForEvent("dialog")
    .then((dialog) => dialog.dismiss());
  await editor.getByRole("button", { name: "关闭对话框" }).click();
  await dismissed;
  await expect(editor).toBeVisible();
  await selectSharedOption(
    editor.getByRole("combobox", { name: "类型" }),
    "text",
  );
  await editor.getByLabel("内容").fill("未保存的合成正文");
  await editor.getByRole("button", { name: "保存素材" }).click();
  await expect(editor.getByRole("alert")).toContainText("素材已变更");
  await expect(editor.getByLabel("未保存正文")).toHaveValue("未保存的合成正文");
  await expect(editor.getByRole("button", { name: "保存素材" })).toBeDisabled();
  await editor.getByRole("button", { name: "重新加载素材" }).click();
  await editor.getByRole("button", { name: "载入最新修订" }).click();
  await expect(editor.getByLabel("内容")).toHaveValue("服务器正文");
  await expect(editor.getByLabel("未保存正文")).toHaveValue("未保存的合成正文");
  expect(seen.filter(({ method }) => method === "PUT")).toHaveLength(1);
});

test("素材焦点竞争诊断", async ({ page }) => {
  let revision = 1;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "GET")
        return [
          200,
          [
            {
              id: 11,
              title: "合成冲突素材",
              content: revision === 1 ? "初始正文" : "服务器正文",
              material_type: "text",
              submitter_id: 1002,
              status: "submitted",
              revision,
            },
          ],
        ];
      if (req.path === "/api/materials/11" && req.method === "PUT") {
        revision = 2;
        return [409, { error: "revision conflict", currentRevision: 2 }];
      }
    },
  });
  await page.addInitScript(() => {
    const w = window as typeof window & {
      __delayFocusRestore?: boolean;
      __restoreDone?: boolean;
    };
    const timer = window.setTimeout.bind(window);
    window.setTimeout = ((
      cb: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (
        w.__delayFocusRestore &&
        typeof cb === "function" &&
        cb.toString().includes("dispatchEvent") &&
        cb.toString().includes("defaultPrevented") &&
        cb.toString().includes("removeEventListener")
      ) {
        w.__delayFocusRestore = false;
        return timer(() => {
          cb(...args);
          w.__restoreDone = true;
        }, 350);
      }
      return timer(cb, delay, ...args);
    }) as typeof window.setTimeout;
  });
  await page.goto(origin + "/admin?tab=materials");
  await page.getByRole("button", { name: "查看素材：合成冲突素材" }).click();
  await page
    .getByRole("dialog", { name: "素材详情" })
    .getByRole("button", { name: "编辑" })
    .click();
  const editor = page.getByRole("dialog", { name: "编辑素材" });
  await selectSharedOption(
    editor.getByRole("combobox", { name: "类型" }),
    "image",
  );
  const dismissed = page
    .waitForEvent("dialog")
    .then((dialog) => dialog.dismiss());
  await editor.getByRole("button", { name: "关闭对话框" }).click();
  await dismissed;
  await expect(editor).toBeVisible();
  const typeSelect = editor.getByRole("combobox", { name: "类型" });
  await typeSelect.click();
  await page.keyboard.press("Escape");
  await expect(typeSelect).toBeFocused();
  await page.evaluate(() => {
    (
      window as typeof window & { __delayFocusRestore: boolean }
    ).__delayFocusRestore = true;
  });
  await selectSharedOption(
    editor.getByRole("combobox", { name: "类型" }),
    "text",
  );
  const content = editor.getByLabel("内容");
  await content.focus();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __restoreDone?: boolean }).__restoreDone,
      ),
    )
    .toBe(true);
  await expect(content).toBeFocused();
  await content.press("ControlOrMeta+A");
  await page.keyboard.insertText("未保存的合成正文");
  await expect(content).toHaveValue("未保存的合成正文");
  await editor.getByRole("button", { name: "保存素材" }).click();
  await expect(editor.getByRole("alert")).toContainText("素材已变更");
  await expect(editor.getByLabel("未保存正文")).toHaveValue("未保存的合成正文");
  expect(seen.filter(({ method }) => method === "PUT")).toHaveLength(1);
  expect(seen.find(({ method }) => method === "PUT")).toMatchObject({
    path: "/api/materials/11",
    tag: '"1"',
    body: {
      title: "合成冲突素材",
      content: "未保存的合成正文",
      materialType: "text",
      fileUrl: "",
    },
  });
  await expect(editor.getByRole("button", { name: "保存素材" })).toBeDisabled();
  await editor.getByRole("button", { name: "重新加载素材" }).click();
  await editor.getByRole("button", { name: "载入最新修订" }).click();
  await expect(editor.getByLabel("内容")).toHaveValue("服务器正文");
  await expect(editor.getByLabel("未保存正文")).toHaveValue("未保存的合成正文");
  expect(seen.filter(({ method }) => method === "PUT")).toHaveLength(1);
});

test("an unavailable section save clears the draft, revalidates the list and does not resubmit", async ({
  page,
}) => {
  let disappeared = false;
  const title = "将撤回的合成委员会史";
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/committee-history" && req.method === "GET") {
        return [
          200,
          disappeared
            ? []
            : [
                {
                  id: 805,
                  revision: 2,
                  title,
                  status: "published",
                  access_level: 1,
                  body: "仅初始可见合成内容",
                },
              ],
        ];
      }
      if (req.path === "/api/committee-history/805" && req.method === "PUT") {
        disappeared = true;
        return [404, { error: "fixture not found" }];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=committee");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const body = page.locator('form textarea[name="body"]');
  await expect(body).toHaveValue("仅初始可见合成内容");
  await body.fill("不得保留的新合成草稿");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("原表单已清除");
  await expect(body).toHaveCount(0);
  await page.getByRole("button", { name: "新增条目" }).click();
  await expect(
    page.getByRole("heading", { name: "新增委员会史" }),
  ).toBeVisible();
  await expect(body).toHaveValue("");
  await expect(page.getByText(title)).toHaveCount(0);
  const put = seen.filter(({ method }) => method === "PUT");
  expect(put).toHaveLength(1);
  expect(seen.slice(seen.indexOf(put[0]!) + 1)).toContainEqual(
    expect.objectContaining({
      method: "GET",
      path: "/api/committee-history",
      bearer: `Bearer ${token("staff")}`,
    }),
  );
});

test("filtering and retrying the list preserves the new draft's unsaved guard", async ({
  page,
}) => {
  let attempts = 0;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/records?status=rejected") {
        return ++attempts === 1 ? [503, { error: "temporary" }] : [200, []];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=drafts");
  await page.getByRole("button", { name: "新建稿件" }).click();
  const body = page.getByLabel("原文正文");
  await body.fill("未保存的合成草稿");
  const prompts: string[] = [];
  let canceling = false;
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    if (canceling) await dialog.dismiss();
    else await dialog.accept();
  });
  await page.getByRole("button", { name: "稿件搜索与筛选" }).click();
  await selectSharedOption(
    page.getByRole("combobox", { name: "稿件状态", exact: true }),
    "rejected",
  );
  await page.getByRole("button", { name: "应用搜索" }).click();
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByText("暂无稿件。")).toBeVisible();
  await expect(body).toHaveValue("未保存的合成草稿");
  canceling = true;
  await page.getByRole("button", { name: "取消新建" }).click();
  await expect(body).toHaveValue("未保存的合成草稿");
  expect(prompts).toEqual(["当前编辑尚未保存，确定放弃吗？"]);
  expect(seen.filter(({ method }) => method !== "GET")).toEqual([]);
});

test("an empty rejection does not prevent a later confirmed approval without a comment", async ({
  page,
}) => {
  let approved = false;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/records?status=pending_review")
        return [200, approved ? [] : [sample]];
      if (req.path === "/api/records/702/versions")
        return [
          200,
          [
            {
              id: 705,
              record_id: 702,
              is_original: 1,
              is_default: 1,
              revision: 2,
              default_revision: 1,
              access_level: 1,
              status: "draft",
              name: "原文",
              body: "合成稿件原文",
              sort_order: 0,
            },
          ],
        ];
      if (req.path === "/api/records/702/review" && req.method === "POST") {
        approved = true;
        return [200, { revision: 4, status: "approved" }];
      }
    },
  });
  await page.goto(origin + "/admin.html?tab=review");
  await page.getByRole("button", { name: sample.title, exact: true }).click();
  await page.getByRole("button", { name: "驳回并退回" }).click();
  await expect(page.getByRole("alert")).toHaveText("请说明驳回原因。");
  await expect(page.getByLabel("审核意见")).toBeFocused();
  const approve = page.getByRole("button", { name: "通过并发布" });
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await approve.click();
  expect(prompts).toEqual(["确认通过审核并发布原文？"]);
  expect(seen.filter(({ method }) => method !== "GET")).toEqual([]);
  await approve.click();
  await expect(page.getByText("暂无稿件。")).toBeVisible();
  const writes = seen.filter(({ method }) => method !== "GET");
  expect(writes).toMatchObject([
    {
      path: "/api/records/702/review",
      method: "POST",
      tag: '"3"',
      bearer: `Bearer ${token("staff")}`,
      body: { action: "approve", comment: "" },
    },
  ]);
  expect(writes[0]!.key).toBeTruthy();
});

for (const status of [403, 404]) {
  test(`a ${status} on version save drops the stale editor and reloads the record list without resubmitting`, async ({
    page,
  }) => {
    const record = { ...sample, title: "合成留存史事", status: "approved" };
    const original = {
      id: 705,
      record_id: 702,
      is_original: 1,
      is_default: 1,
      revision: 2,
      default_revision: 1,
      access_level: 1,
      status: "published",
      name: "合成原文",
      body: "合成保留正文",
      sort_order: 0,
    };
    const version = {
      ...original,
      id: 706,
      is_original: 0,
      is_default: 0,
      revision: 4,
      name: "合成撤下版本",
      body: "合成撤下正文",
      sort_order: 1,
    };
    let retired = false;
    const seen = await fakeApi(page, {
      seed: true,
      custom(req) {
        if (
          req.path === "/api/auth/me" &&
          req.bearer === `Bearer ${token("staff")}`
        ) {
          return [200, { ...staff, role: "SupervisorGeneral", accessLevel: 4 }];
        }
        if (req.path === "/api/records?status=approved") return [200, [record]];
        if (req.path === "/api/records/702/versions")
          return [200, retired ? [original] : [original, version]];
        if (req.path === "/api/record-versions/706" && req.method === "PUT") {
          retired = true;
          return [status, { error: "synthetic inaccessible version" }];
        }
      },
    });
    await page.goto(origin + "/admin.html?tab=published");
    const select = page.getByRole("button", {
      name: record.title,
      exact: true,
    });
    await select.click();
    await page.getByText(/^合成撤下版本 · 已发布/).click();
    await page.getByRole("button", { name: "编辑阅读版本" }).click();
    const editor = page.getByRole("region", { name: "当前编辑表单" });
    await editor
      .getByRole("textbox", { name: "正文", exact: true })
      .fill("合成未保存异文");
    await editor.getByRole("button", { name: "保存阅读版本" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(editor).toHaveCount(0);
    await expect(page.getByText(version.body, { exact: true })).toHaveCount(0);
    await expect(select).toHaveAttribute("aria-pressed", "false");
    const writes = seen.filter(({ method }) => method !== "GET");
    expect(writes).toMatchObject([
      { method: "PUT", path: "/api/record-versions/706", tag: '"4"' },
    ]);
    const reads = seen.slice(seen.indexOf(writes[0]!) + 1);
    if (status === 403)
      expect(reads[0]).toMatchObject({
        method: "GET",
        path: "/api/auth/me",
        bearer: `Bearer ${token("staff")}`,
      });
    expect(reads).toContainEqual(
      expect.objectContaining({
        method: "GET",
        path: "/api/records?status=approved",
        bearer: `Bearer ${token("staff")}`,
      }),
    );
    await select.click();
    await expect(page.getByRole("region", { name: "史事原文" })).toContainText(
      original.body,
    );
    await expect(page.getByText(/合成撤下版本/)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(seen.filter(({ method }) => method !== "GET")).toHaveLength(1);
  });
}

test("a refused new draft retains the unsaved text and does not retry or falsely report a saved record", async ({
  page,
}) => {
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/records" && req.method === "POST")
        return [403, { error: "synthetic refusal" }];
    },
  });
  await page.goto(origin + "/admin.html?tab=drafts");
  await page.getByRole("button", { name: "新建稿件" }).click();
  await page.getByLabel("标题", { exact: true }).fill("合成草稿");
  await page.getByLabel("原文正文").fill("合成尚未保存正文");
  await page.getByRole("button", { name: "创建稿件" }).click();
  await expect(page.getByRole("alert")).toContainText("当前账户不能完成此操作");
  await expect(page.getByLabel("原文正文")).toHaveValue("合成尚未保存正文");
  await expect(page.getByRole("button", { name: "创建稿件" })).toBeDisabled();
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    { method: "POST", path: "/api/records" },
  ]);
});

test("an inaccessible save blocks same-task switching before digest registration and preserves the next draft", async ({
  page,
}) => {
  const draft = {
    ...sample,
    title: "合成旧草稿",
    author_id: staff.id,
    status: "draft",
  };
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        req.bearer === `Bearer ${token("staff")}`
      ) {
        return [200, { ...staff, role: "SupervisorGeneral", accessLevel: 4 }];
      }
      if (req.path === "/api/records" && req.method === "GET")
        return [200, [draft]];
      if (req.path === "/api/records/702/versions")
        return [
          200,
          [
            {
              id: 705,
              record_id: 702,
              is_original: 1,
              is_default: 1,
              revision: 2,
              default_revision: 1,
              access_level: 1,
              status: "draft",
              name: "合成原文",
              body: "合成初始正文",
              sort_order: 0,
            },
          ],
        ];
      if (req.path === "/api/records/702" && req.method === "PUT")
        return [404, { error: "synthetic removal" }];
    },
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(origin + "/api/records/702", async (route) => {
    await pending;
    await route.fallback();
  });
  await page.goto(origin + "/admin.html?tab=drafts");
  await page.getByRole("button", { name: draft.title, exact: true }).click();
  await page.getByRole("button", { name: "编辑原文" }).click();
  const save = page.getByRole("button", { name: "保存史事原文" });
  const create = page.getByRole("button", { name: "新建稿件" });
  const response = page.waitForResponse(origin + "/api/records/702");
  // A same-task attempt used to escape the guard before the async digest;
  // the now-synchronous operation barrier must refuse that attempt.
  await save.evaluate(
    (button, next) => {
      (button as HTMLButtonElement).click();
      (next as HTMLButtonElement).click();
    },
    await create.elementHandle(),
  );
  const cancel = page.getByRole("button", { name: "取消新建" });
  await expect(cancel).toHaveCount(0);
  await expect(save).toBeVisible();
  release();
  const refusal = await response;
  expect(refusal.status()).toBe(404);
  await refusal.finished();
  await expect(
    page.getByText("当前账户不能完成此操作，或记录已不可访问。"),
  ).toBeVisible();
  await page.getByRole("button", { name: "退出编辑", exact: true }).click();
  await expect(save).toHaveCount(0);
  await create.click();
  await expect(cancel).toBeVisible();
  const body = page.getByLabel("原文正文");
  await body.fill("合成新稿仍需保护");
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  await cancel.click();
  expect(prompts).toEqual(["当前编辑尚未保存，确定放弃吗？"]);
  await expect(body).toHaveValue("合成新稿仍需保护");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    { method: "PUT", path: "/api/records/702" },
  ]);
});

test("a successful save blocks same-task switching before digest registration and protects the next draft", async ({
  page,
}) => {
  const draft = {
    ...sample,
    title: "合成旧草稿",
    author_id: staff.id,
    status: "draft",
  };
  const saved = {
    ...draft,
    revision: draft.revision + 1,
    title: "合成旧稿已保存",
  };
  let committed = false;
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        req.bearer === `Bearer ${token("staff")}`
      ) {
        return [200, { ...staff, role: "SupervisorGeneral", accessLevel: 4 }];
      }
      if (req.path === "/api/records" && req.method === "GET")
        return [200, [committed ? saved : draft]];
      if (req.path === "/api/records/702/versions")
        return [
          200,
          [
            {
              id: 705,
              record_id: 702,
              is_original: 1,
              is_default: 1,
              revision: 2,
              default_revision: 1,
              access_level: 1,
              status: "draft",
              name: "合成原文",
              body: "合成初始正文",
              sort_order: 0,
            },
          ],
        ];
      if (req.path === "/api/records/702" && req.method === "PUT") {
        committed = true;
        return [200, { id: saved.id, revision: saved.revision }];
      }
    },
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(origin + "/api/records/702", async (route) => {
    await pending;
    await route.fallback();
  });
  await page.goto(origin + "/admin.html?tab=drafts");
  await page.getByRole("button", { name: draft.title, exact: true }).click();
  await page.getByRole("button", { name: "编辑原文" }).click();
  await page
    .getByRole("region", { name: "编辑史事" })
    .getByLabel("标题")
    .fill(saved.title);
  const save = page.getByRole("button", { name: "保存史事原文" });
  const create = page.getByRole("button", { name: "新建稿件" });
  const response = page.waitForResponse(origin + "/api/records/702");
  // A same-task attempt used to escape the guard before the async digest;
  // the now-synchronous operation barrier must refuse that attempt.
  await save.evaluate(
    (button, next) => {
      (button as HTMLButtonElement).click();
      (next as HTMLButtonElement).click();
    },
    await create.elementHandle(),
  );
  const cancel = page.getByRole("button", { name: "取消新建" });
  await expect(cancel).toHaveCount(0);
  await expect(save).toBeVisible();
  release();
  const result = await response;
  expect(result.status()).toBe(200);
  await expect(
    page.getByRole("button", { name: saved.title, exact: true }),
  ).toBeVisible();
  await expect(save).toHaveCount(0);
  await create.click();
  await expect(cancel).toBeVisible();
  const body = page.getByLabel("原文正文");
  await body.fill("合成新稿仍需保护");
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  await cancel.click();
  expect(prompts).toEqual(["当前编辑尚未保存，确定放弃吗？"]);
  await expect(body).toHaveValue("合成新稿仍需保护");
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    {
      method: "PUT",
      path: "/api/records/702",
      tag: '"3"',
      body: expect.objectContaining({ title: saved.title }),
    },
  ]);
});

test("submission guards dirty and pending work on same-document navigation", async ({
  page,
}) => {
  const seen = await fakeApi(page, {
    seed: true,
    custom(req) {
      if (req.path === "/api/materials" && req.method === "POST")
        return [201, { id: 917, revision: 1 }];
    },
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(origin + "/api/materials", async (route) => {
    if (route.request().method() === "POST") await pending;
    await route.fallback();
  });
  await page.goto(origin + "/submit.html");
  await expect(page).toHaveURL(origin + "/submit");
  const home = page.getByRole("link", { name: "15班史记", exact: true });
  const body = page.getByLabel("稿件正文");
  const prompts: string[] = [];
  let confirmDiscard = false;
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    if (confirmDiscard) await dialog.accept();
    else await dialog.dismiss();
  });
  const title = page.getByLabel("稿件标题");
  await title.fill("合成初始标题");
  await body.fill("合成未保存投稿");
  await home.click();
  await expect.poll(() => prompts).toEqual(["当前编辑尚未保存，确定退出吗？"]);
  await expect(page).toHaveURL(origin + "/submit");
  await expect(body).toHaveValue("合成未保存投稿");
  await expect(title).toHaveValue("合成初始标题");

  // Hold the lazy destination to exercise browser Back while the submit
  // form is still mounted, rather than relying on the timing of a fast run.
  let homeRequested = false;
  let releaseHome!: () => void;
  const homePending = new Promise<void>((resolve) => {
    releaseHome = resolve;
  });
  await page.route(
    /\/(?:assets\/ArchiveHome-[^/?]+\.js|src\/features\/records\/ArchiveHome\.tsx)(?:\?.*)?$/,
    async (route) => {
      homeRequested = true;
      await homePending;
      await route.continue();
    },
  );
  confirmDiscard = true;
  try {
    await home.click();
    await expect(page).toHaveURL(origin + "/");
    await expect.poll(() => homeRequested).toBe(true);
    await expect(page.locator("#app-root")).toHaveAttribute(
      "data-route-path",
      "/submit",
    );
    await page.goBack();
    await expect(page).toHaveURL(origin + "/submit");
    await expect(body).toBeVisible();
    await expect(body).toHaveValue("");
    await expect(title).toHaveValue("");
  } finally {
    releaseHome();
  }

  // The preceding brand-link push and Back were same-document; guard the POP as well.
  confirmDiscard = false;
  await body.fill("合成必须保护的投稿");
  const traversalPrompt = page.waitForEvent("dialog");
  await page.evaluate(() => history.forward());
  await traversalPrompt;
  await expect(page).toHaveURL(origin + "/submit");
  await expect(body).toHaveValue("合成必须保护的投稿");
  expect(prompts).toHaveLength(3);

  await page.getByLabel("稿件标题").fill("合成标题");
  const dispatched = page.waitForRequest(
    (req) => req.url() === origin + "/api/materials" && req.method() === "POST",
  );
  await page.getByRole("button", { name: "提交草稿" }).click();
  await dispatched;
  await expect(page.getByRole("button", { name: "正在提交…" })).toBeDisabled();
  await expect(body).toHaveAttribute("readonly", "");
  await expect(title).toHaveAttribute("readonly", "");
  await home.click();
  await expect(page).toHaveURL(origin + "/submit");
  expect(prompts).toHaveLength(3);
  release();
  await expect(
    page.getByRole("status").filter({ hasText: "投稿成功" }),
  ).toBeVisible();
  await expect(body).toHaveValue("");
  await home.click();
  await expect(page).toHaveURL(origin + "/");
  await expect(
    page.getByRole("heading", { name: "15班史记", exact: true }),
  ).toBeVisible();
  expect(prompts).toHaveLength(3);
  expect(seen.filter(({ method }) => method !== "GET")).toMatchObject([
    {
      path: "/api/materials",
      method: "POST",
      body: {
        title: "合成标题",
        content: "合成必须保护的投稿",
        materialType: "text",
      },
    },
  ]);
});

test("admin tab navigation guards an unsaved draft", async ({ page }) => {
  await fakeApi(page, { seed: true });
  await page.goto(origin + "/admin.html?tab=drafts");
  await page.getByRole("button", { name: "新建稿件" }).click();
  const body = page.getByLabel("原文正文");
  await body.fill("未保存的合成草稿");
  const otherTab = page
    .getByRole("navigation", { name: "管理栏目" })
    .locator('a[href*="tab=review"]');
  const prompts: Array<{ type: string; message: string }> = [];
  const outcomes: Array<Promise<unknown>> = [];
  const handleDialog = (dialog: Dialog) => {
    prompts.push({ type: dialog.type(), message: dialog.message() });
    const response = prompts.length === 2 ? dialog.accept() : dialog.dismiss();
    outcomes.push(
      response.then(
        () => undefined,
        (error: unknown) => error,
      ),
    );
  };
  // Keep the listener attached while handling both Firefox native dialogs.
  page.on("dialog", handleDialog);
  try {
    await Promise.all([page.waitForEvent("dialog"), otherTab.click()]);
    expect(await outcomes[0]).toBeUndefined();
    await expect(body).toHaveValue("未保存的合成草稿");
    expect(new URL(page.url()).searchParams.get("tab")).toBe("drafts");

    await Promise.all([page.waitForEvent("dialog"), otherTab.click()]);
    expect(await outcomes[1]).toBeUndefined();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("tab"))
      .toBe("review");

    expect(prompts).toEqual([
      { type: "confirm", message: "当前编辑尚未保存，确定退出吗？" },
      { type: "confirm", message: "当前编辑尚未保存，确定退出吗？" },
    ]);
  } finally {
    page.off("dialog", handleDialog);
  }
});

test("reader-to-admin editor waits for fresh record before showing a cached form", async ({
  page,
}) => {
  let offset = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delayed = false;
  let delayedAdminRequest = false;
  let recordReads = 0;
  const adminBearer = `Bearer ${token("staff")}`;
  const published = { ...sample, status: "approved", title: "合成公开原稿" };
  const updated = { ...published, title: "合成更新稿", revision: 4 };
  await page.addInitScript(() => {
    const original = Date.now;
    Date.now = () =>
      original() +
      (Number((window as unknown as { __testOffset?: number }).__testOffset) ||
        0);
  });
  await fakeApi(page, {
    seed: true,
    custom(req) {
      if (
        req.path === "/api/auth/me" &&
        (req.bearer === `Bearer ${token("site")}` || req.bearer === adminBearer)
      )
        return [
          200,
          {
            ...(req.bearer === adminBearer ? staff : site),
            role: "SupervisorGeneral",
            accessLevel: 4,
          },
        ];
      if (req.path === "/api/records" && req.bearer === adminBearer) {
        recordReads++;
        return [200, [delayed ? updated : published]];
      }
      if (
        req.path === "/api/records/702" ||
        req.path === "/api/records/702?view=reader" ||
        req.path === "/api/records/702/versions"
      ) {
        const record = delayed ? updated : published;
        const versions = [
          {
            id: 705,
            record_id: 702,
            is_original: 1,
            is_default: 1,
            revision: 2,
            access_level: 1,
            sort_order: 0,
            status: "published",
            name: "原文",
            body: delayed ? "合成更新正文" : "合成原文",
            notes: "",
            commentary: "",
          },
        ];
        return [
          200,
          req.path.endsWith("/versions")
            ? versions
            : req.path.endsWith("?view=reader")
              ? { record, versions }
              : record,
        ];
      }
    },
  });
  await page.route(origin + "/api/records", async (route) => {
    if (delayed && route.request().headers().authorization === adminBearer) {
      delayedAdminRequest = true;
      await pending;
    }
    await route.fallback();
  });
  await page.goto(origin + "/?view=zhengshi&readingRecord=702");
  const edit = page.getByRole("link", { name: "在后台编辑史事", exact: true });
  await edit.click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/admin" &&
      url.searchParams.get("tab") === "records" &&
      url.searchParams.get("editRecord") === "702",
  );
  const dialog = page.getByRole("region", { name: "编辑史事" });
  await expect(dialog.getByLabel("标题")).toHaveValue(published.title);
  await page.goBack();
  await expect(edit).toBeVisible();
  delayed = true;
  offset = 31_000;
  await page.evaluate((value) => {
    (window as unknown as { __testOffset: number }).__testOffset = value;
  }, offset);
  try {
    await edit.click();
    await expect.poll(() => delayedAdminRequest).toBe(true);
    await expect(dialog.getByLabel("标题")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(dialog.getByLabel("标题")).toHaveValue(updated.title);
  await expect(dialog.getByLabel("原文正文")).toHaveValue("合成更新正文");
  expect(recordReads).toBeGreaterThanOrEqual(2);
});

test("admin history navigation guards an unsaved draft", async ({ page }) => {
  await fakeApi(page, { seed: true });
  await page.addInitScript(() => {
    const prompts: string[] = [];
    const nativeConfirm = window.confirm.bind(window);
    window.confirm = (message) => {
      prompts.push(
        new URLSearchParams(window.location.search).get("tab") ?? "",
      );
      return nativeConfirm(message);
    };
    (window as unknown as { draftGuardPrompts: string[] }).draftGuardPrompts =
      prompts;
  });
  await page.goto(origin + "/admin.html?tab=review");
  await page
    .getByRole("navigation", { name: "管理栏目" })
    .locator('a[href*="tab=drafts"]')
    .click();
  await page.getByRole("button", { name: "新建稿件" }).click();
  const body = page.getByLabel("原文正文");
  await body.fill("未保存的合成草稿");
  const dismissal = page.waitForEvent("dialog");
  const firstBack = page.goBack();
  const first = await dismissal;
  expect(first.type()).toBe("confirm");
  expect(first.message()).toBe("当前编辑尚未保存，确定退出吗？");
  await first.dismiss();
  await firstBack;
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("tab") === "drafts",
  );
  const promptTabs = () =>
    page.evaluate(
      () =>
        (window as unknown as { draftGuardPrompts: string[] })
          .draftGuardPrompts,
    );
  expect(await promptTabs()).toEqual(["drafts"]);
  await expect(body).toHaveValue("未保存的合成草稿");
  await expect(body).toBeFocused();
  const confirmation = page.waitForEvent("dialog");
  const secondBack = page.goBack();
  const second = await confirmation;
  expect(second.type()).toBe("confirm");
  expect(second.message()).toBe("当前编辑尚未保存，确定退出吗？");
  await second.accept();
  await secondBack;
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("tab") === "review",
  );
  await expect(body).toHaveCount(0);

  // The accepted discard must not add or replace entries in browser history.
  await page.goForward();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("tab") === "drafts",
  );
  await expect(body).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("tab") === "review",
  );
  expect(await promptTabs()).toEqual(["drafts", "drafts"]);
});
