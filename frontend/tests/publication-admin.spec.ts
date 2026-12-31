import { expect, test, type Page } from "@playwright/test";

type Kind = "announcement" | "document";
const base = process.env.REACT_TEST_BASE_URL ?? "http://127.0.0.1:4173";
const capability = {
  create: true,
  manage_categories: true,
  publish_enabled: false,
};
function record(kind: Kind) {
  return {
    id:
      (kind === "announcement" ? "ANN" : "DOC") +
      "-00000000-0000-4000-8000-000000000001",
    effect_applicable: kind === "document",
    kind,
    title: "合成发布草稿",
    number: kind === "document" ? "合成文号 001" : null,
    summary: "合成摘要",
    body: "**合成正文**",
    category_id: "CAT-00000000-0000-4000-8000-000000000001",
    category_name: "合成分类",
    issuer: "合成编委会",
    signatory: "合成职务",
    issue_date: "2026-12-29",
    effective_from: null,
    expires_at: null,
    visibility: "public",
    audience_user_ids: [],
    important: false,
    pinned: false,
    status: "draft",
    effect_status: kind === "document" ? "not_effective" : "not_applicable",
    publish_at: null,
    published_at: null,
    revision: 1,
    attachments: [],
    relations: [],
    allowed_actions: ["edit", "submit", "upload_attachment"],
  };
}
async function fixture(
  page: Page,
  director = true,
  options: {
    formal?: boolean;
    notice?: boolean;
    total?: number;
    failActionReadback?: boolean;
    failDraftReadback?: boolean;
  } = {},
) {
  const calls: {
    path: string;
    url: string;
    method: string;
    body?: unknown;
    revision?: string;
    operation?: string;
  }[] = [];
  await page.addInitScript(() => {
    localStorage.setItem("admin_token", "synthetic-publication-admin");
    localStorage.setItem("site_token", "synthetic-publication-site");
  });
  let noticeRead: string | null = null;
  let actionCommitted = false;
  const savedRows: Partial<Record<Kind, ReturnType<typeof record>>> = {};
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        method = request.method();
      const entry = {
        path: url.pathname,
        url: url.pathname + url.search,
        method,
        ...(method === "GET"
          ? {}
          : {
              body: request.postDataJSON(),
              revision: request.headers()["if-match"],
              operation: request.headers()["idempotency-key"],
            }),
      };
      calls.push(entry);
      const send = (json: unknown, status = 200) =>
        route.fulfill({ json, status });
      if (url.pathname === "/api/publications/notices")
        return send({
          items: options.notice
            ? [
                {
                  id: record("announcement").id,
                  kind: "announcement",
                  title: "合成已授权通知",
                  summary: "合成通知摘要",
                  published_at: "2026-12-29T00:00:00Z",
                  important: true,
                  read_at: noticeRead,
                },
              ]
            : [],
          total: options.notice ? 1 : 0,
          page: 1,
          page_size: 20,
        });
      if (
        url.pathname ===
          `/api/publications/notices/${record("announcement").id}/read` &&
        method === "PUT"
      ) {
        noticeRead = "2026-12-29T01:00:00Z";
        return send({ id: record("announcement").id, read_at: noticeRead });
      }
      if (url.pathname.endsWith("/action") && method === "POST") {
        actionCommitted = true;
        return send({ id: record("document").id, revision: 2 });
      }
      if (url.pathname.endsWith("/versions") && method === "GET")
        return send({
          items: [
            {
              version_id: "VER-synthetic",
              revision: 1,
              created_at: "2026-12-29T00:00:00Z",
              action: "publish",
              snapshot: {
                ...record("document"),
                status: "published",
                effect_status: "effective",
              },
            },
          ],
        });
      if (url.pathname.endsWith("/audit") && method === "GET")
        return send({
          items: [
            {
              id: "AUD-synthetic",
              actor_id: 901,
              revision: actionCommitted ? 2 : 1,
              at: "2026-12-29T00:00:00Z",
              action: "publish",
              reason: "合成审议",
              authority_reference: "FIXTURE-DECISION",
            },
          ],
        });
      if (url.pathname === "/api/auth/me")
        return send({
          id: 901,
          username: "synthetic-publication",
          role: director ? "Chairperson" : "Reviewer",
          accessLevel: 5,
          rosterVerified: true,
        });
      if (url.pathname === "/api/publications/admin/categories")
        return send({
          items: [
            {
              id: "CAT-00000000-0000-4000-8000-000000000001",
              kind: "announcement",
              name: "合成分类",
              revision: 1,
              active: true,
              allowed_actions: ["edit"],
            },
          ],
        });
      if (url.pathname === "/api/publications/admin/summary")
        return send({
          counts: {
            announcement: {
              draft: 1,
              pending_review: 0,
              approved: 0,
              scheduled: 0,
              published: 0,
            },
            document: {
              draft: 1,
              pending_review: 0,
              approved: 0,
              scheduled: 0,
              published: 0,
            },
          },
          recent: [],
          capabilities: capability,
        });
      const match =
        /^\/api\/publications\/admin\/(announcement|document)(?:\/([A-Za-z0-9-]+))?$/.exec(
          url.pathname,
        );
      if (match) {
        let kind = match[1] as Kind;
        if (method !== "GET") {
          const next = {
            ...record(kind),
            ...(entry.body as object),
            revision: method === "POST" ? 1 : 2,
          };
          savedRows[kind] = next;
          return send(next, method === "POST" ? 201 : 200);
        }
        if (match[2] && savedRows[kind] && options.failDraftReadback)
          return send({ error: "合成草稿回读失败" }, 503);
        if (match[2] && actionCommitted && options.failActionReadback)
          return send({ error: "合成回读失败" }, 503);
        const row = options.formal
          ? {
              ...record(kind),
              status: actionCommitted ? "published" : "approved",
              revision: actionCommitted ? 2 : 1,
              allowed_actions: actionCommitted ? [] : ["publish"],
            }
          : (savedRows[kind] ?? record(kind));
        return send(
          match[2]
            ? row
            : {
                items: [row],
                total: options.total ?? 1,
                page: Number(url.searchParams.get("page") ?? 1),
                page_size: 20,
                capabilities: capability,
              },
        );
      }
      return send([]);
    },
  );
  return calls;
}

test("公告与文件为独立后台管理入口，草稿权限与发布分开", async ({ page }) => {
  await fixture(page);
  await page.goto(base + "/admin?tab=announcements");
  await expect(
    page.getByRole("heading", { name: "公告管理", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("table")).toContainText("合成发布草稿");
  await page.getByRole("link", { name: "委员会文件", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "文件管理", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("table")).toContainText("合成文号 001");
  await expect(
    page.getByRole("button", { name: "新建草稿", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "正式发布", exact: true }),
  ).toHaveCount(0);
});

test("普通审核员不能打开正式发布管理入口", async ({ page }) => {
  const calls = await fixture(page, false);
  await page.goto(base + "/admin?tab=documents");
  await expect(
    page.getByRole("heading", { name: "工作台", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "委员会文件", exact: true }),
  ).toHaveCount(0);
  expect(calls.some((c) => c.path.startsWith("/api/publications/admin/"))).toBe(
    false,
  );
});

test("草稿保存通过既有修订与幂等写入机制，未自动发布", async ({ page }) => {
  const calls = await fixture(page);
  await page.goto(base + "/admin?tab=documents");
  await page.getByRole("button", { name: "查看详情：合成发布草稿" }).click();
  await expect(
    page.getByRole("heading", { name: "合成发布草稿", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "编辑草稿", exact: true }).click();
  await page.getByLabel("标题", { exact: true }).fill("修订后的合成文件");
  await page.getByLabel("正文（Markdown）").fill("**真实预览测试**");
  await expect(
    page
      .getByRole("region", { name: "正文实时预览" })
      .getByText("真实预览测试", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
  const write = calls.find(
    (c) =>
      c.method === "PUT" &&
      c.path === `/api/publications/admin/document/${record("document").id}`,
  );
  expect(write?.revision).toBe('"1"');
  expect(write?.operation).toMatch(/^[a-f0-9-]{36}$/i);
  expect(write?.body).toMatchObject({
    title: "修订后的合成文件",
    body: "**真实预览测试**",
    number: "合成文号 001",
  });
  expect(calls.some((c) => c.path.endsWith("/action"))).toBe(false);
  await expect(
    page.getByRole("heading", { name: "修订后的合成文件", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "提交审核", exact: true }),
  ).toBeVisible();
  expect(
    calls.filter(
      (c) => c.method === "GET" && c.path.endsWith(record("document").id),
    ).length,
  ).toBeGreaterThan(1);
});

test("正式文书仅在服务端允许动作时展示，提交真实授权编号独立于内容修订", async ({
  page,
}) => {
  const calls = await fixture(page, true, { formal: true });
  await page.goto(base + "/admin?tab=documents");
  await page.getByRole("button", { name: "查看详情：合成发布草稿" }).click();
  await expect(page.getByRole("button", { name: "编辑草稿" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "定时发布" })).toHaveCount(0);
  await page.getByRole("button", { name: "正式发布", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "正式发布" });
  await dialog.getByLabel("真实授权依据").fill("FIXTURE-DECISION");
  await dialog.getByRole("button", { name: "确认正式发布" }).click();
  await expect(dialog).toHaveCount(0);
  const write = calls.find(
    (c) => c.path.endsWith("/action") && c.method === "POST",
  );
  expect(write?.body).toEqual({
    action: "publish",
    authority_reference: "FIXTURE-DECISION",
  });
  expect(write?.revision).toBe('"1"');
  expect(write?.operation).toMatch(/^[a-f0-9-]{36}$/i);
  await page.getByRole("button", { name: "查看历史" }).click();
  await expect(page.getByText("授权依据：FIXTURE-DECISION")).toBeVisible();
});

test("服务器分页与搜索保持查询参数，非正式草稿不伪造发布", async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await fixture(page, true, { total: 41 });
  await page.goto(base + "/admin?tab=announcements");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "公告管理搜索与筛选" }).click();
  await page.getByRole("searchbox", { name: "搜索" }).fill("合成");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect
    .poll(() =>
      calls.some(
        (c) =>
          c.url.includes("q=合成") || c.url.includes("q=%E5%90%88%E6%88%90"),
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.getByText("共 41 项 · 第 2 页")).toBeVisible();
  await page.getByRole("button", { name: "新建草稿" }).click();
  await page.getByLabel("标题", { exact: true }).fill("新增合成公告");
  await page.getByLabel("发文机构").fill("合成机构");
  await page.getByLabel("摘要", { exact: true }).fill("合成摘要");
  await page.getByLabel("正文（Markdown）").fill("合成正文");
  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
  const write = calls.find(
    (c) =>
      c.method === "POST" && c.path === "/api/publications/admin/announcement",
  );
  expect(write?.body).toMatchObject({
    title: "新增合成公告",
    visibility: "committee",
    effect_applicable: false,
  });
  expect(write?.operation).toMatch(/^[a-f0-9-]{36}$/i);
});

test("账户通知仅使用服务端授权结果并在实际PUT确认后标记已读", async ({
  page,
}) => {
  const calls = await fixture(page, true, { notice: true });
  await page.goto(base + "/account?tab=notifications");
  const panel = page.getByRole("region", { name: "公告与文件通知" });
  await expect(
    panel.getByRole("link", { name: "合成已授权通知" }),
  ).toHaveAttribute("href", `/announcements/${record("announcement").id}`);
  await expect(panel.getByText(/未读/)).toBeVisible();
  await panel.getByRole("button", { name: "标记已读" }).click();
  await expect(panel.getByText(/^已读 ·/)).toBeVisible();
  expect(
    calls.some(
      (c) => c.method === "PUT" && c.path.endsWith("/read") && !!c.operation,
    ),
  ).toBe(true);
});

test("正式发布写入返回但回读失败时保留授权依据，核对后不重复写入", async ({
  page,
}) => {
  const options = { formal: true, failActionReadback: true };
  const calls = await fixture(page, true, options);
  await page.goto(base + "/admin?tab=documents");
  await page.getByRole("button", { name: "查看详情：合成发布草稿" }).click();
  await page.getByRole("button", { name: "正式发布", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "正式发布" });
  await dialog.getByLabel("真实授权依据").fill("FIXTURE-DECISION");
  await dialog.getByRole("button", { name: "确认正式发布" }).click();
  await expect(
    dialog.getByRole("button", { name: "重新核对操作" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("真实授权依据")).toHaveValue(
    "FIXTURE-DECISION",
  );
  await expect(
    dialog.getByRole("button", { name: "确认正式发布" }),
  ).toBeDisabled();
  options.failActionReadback = false;
  await dialog.getByRole("button", { name: "重新核对操作" }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    calls.filter(
      (call) => call.method === "POST" && call.path.endsWith("/action"),
    ),
  ).toHaveLength(1);
});

test("草稿保存回读失败时保留原内容并只重新读取", async ({ page }) => {
  test.setTimeout(90_000);
  const options = { failDraftReadback: true };
  const calls = await fixture(page, true, options);
  await page.goto(base + "/admin?tab=announcements");
  await page.getByRole("button", { name: "新建草稿" }).click();
  await page.getByLabel("标题", { exact: true }).fill("合成待核对");
  await page.getByLabel("发文机构").fill("合成机构");
  await page.getByLabel("摘要", { exact: true }).fill("合成摘要");
  await page.getByLabel("正文（Markdown）").fill("合成正文");
  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(
    page.getByRole("button", { name: "重新核对草稿" }),
  ).toBeVisible();
  await expect(page.getByLabel("标题", { exact: true })).toHaveValue(
    "合成待核对",
  );
  await expect(page.getByLabel("标题", { exact: true })).toBeDisabled();
  options.failDraftReadback = false;
  await page.getByRole("button", { name: "重新核对草稿" }).click();
  await expect(
    page.getByRole("heading", { name: "合成待核对", exact: true }),
  ).toBeVisible();
  expect(
    calls.filter(
      (c) =>
        c.method === "POST" &&
        c.path === "/api/publications/admin/announcement",
    ),
  ).toHaveLength(1);
});

for (const [width, theme] of [
  [390, "dark"],
  [1440, "light"],
] as const) {
  test(`公告文件工作队列在 ${width}px ${theme} 完整可发现并真实筛选`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    const calls = await fixture(page, true, { total: 41 });
    for (const [tab, title, kind] of [
      ["announcements", "公告管理", "announcement"],
      ["documents", "文件管理", "document"],
    ] as const) {
      await page.goto(base + "/admin?tab=" + tab);
      const queue = page.getByRole("navigation", { name: title + "工作队列" });
      await expect(queue).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByRole("button", { name: "下一页" }).click();
      await expect(page.getByText("共 41 项 · 第 2 页")).toBeVisible();
      const statuses = [
        "全部工作",
        "草稿",
        "待审核",
        "已审核通过",
        "已退回",
        "定时发布",
        "已发布",
        "已撤回",
        "已归档",
      ];
      if (width === 390) {
        const selector = queue.getByRole("combobox", {
          name: title + "工作队列状态",
        });
        await expect(selector).toBeVisible();
        await selector.click();
        for (const label of statuses)
          await expect(
            page.getByRole("option", { name: label, exact: true }),
          ).toBeVisible();
        await page.getByRole("option", { name: "已退回" }).click();
        await expect(selector).toContainText("已退回");
      } else {
        for (const label of statuses)
          await expect(
            queue.getByRole("button", { name: label, exact: true }),
          ).toBeVisible();
        await queue.getByRole("button", { name: "已退回" }).click();
        await expect(
          queue.getByRole("button", { name: "已退回" }),
        ).toHaveAttribute("aria-pressed", "true");
      }
      await expect(page.getByText("共 41 项 · 第 1 页")).toBeVisible();
      await expect
        .poll(() =>
          calls.some(
            (call) =>
              call.path === "/api/publications/admin/" + kind &&
              new URLSearchParams(call.url.split("?")[1]).get("status") ===
                "rejected" &&
              new URLSearchParams(call.url.split("?")[1]).get("page") === "1",
          ),
        )
        .toBe(true);
    }
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });
}
