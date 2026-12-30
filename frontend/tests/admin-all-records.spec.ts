import { selectSharedOption } from "./helpers/select";
import { expect, test } from "@playwright/test";

test("supervisor all-records filters real lifecycle states and can return a pending draft", async ({
  page,
}) => {
  const rows = ["draft", "rejected", "pending_review", "approved"].map(
    (status, index) => ({
      id: index + 1,
      revision: 4,
      author_id: 20,
      access_level: 1,
      title: "合成稿件 " + status,
      grade: "八上",
      type: "zhengshi",
      status,
      date: "2026-09-01",
    }),
  );
  const restricted = {
    ...rows[0]!,
    id: 9,
    access_level: 6,
    title: "合成六级稿件",
  };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-admin"),
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 10,
          username: "合成总监制",
          role: "SupervisorGeneral",
          accessLevel: 4,
          rosterVerified: false,
        },
      });
    if (url.pathname === "/api/records") {
      const status = url.searchParams.get("status");
      return route.fulfill({
        json: [...rows, restricted].filter(
          (row) => !status || row.status === status,
        ),
      });
    }
    if (url.pathname === "/api/records/3/versions")
      return route.fulfill({
        json: [
          {
            id: 31,
            record_id: 3,
            revision: 3,
            is_original: 1,
            is_default: 1,
            default_revision: 1,
            access_level: 1,
            sort_order: 0,
            status: "draft",
            name: "原文",
            body: "合成正文\n保留  双空格",
          },
        ],
      });
    if (
      url.pathname === "/api/records/3/review" &&
      request.method() === "POST"
    ) {
      const pending = rows[2]!;
      pending.status = "rejected";
      pending.revision++;
      return route.fulfill({
        json: { status: pending.status, revision: pending.revision },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/admin.html?tab=records");
  const main = page.getByLabel("管理工作区");
  await expect(main.getByRole("heading", { name: "全部史事" })).toBeVisible();
  for (const row of rows)
    await expect(
      main.getByRole("button", { name: row.title, exact: true }),
    ).toBeVisible();
  await expect(main.getByText(restricted.title)).toBeVisible();
  await main.getByRole("button", { name: "稿件搜索与筛选" }).click();
  await selectSharedOption(
    main.getByRole("combobox", { name: "稿件状态", exact: true }),
    "pending_review",
  );
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    main.getByRole("button", { name: rows[0]!.title, exact: true }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: rows[2]!.title, exact: true }).click();
  const body = main.getByLabel("史事原文").locator(".archive-text");
  await expect(body).toBeVisible();
  await expect(body).toHaveCSS("white-space", "pre-wrap");
  await expect(body.locator("br")).toHaveCount(1);
  expect(await body.textContent()).toContain("保留  双空格");
  await expect(
    main.getByRole("button", { name: "提交审核", exact: true }),
  ).toHaveCount(0);
  await main.getByLabel("审核意见").fill("合成修改意见");
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/records/3/review",
  );
  await main.getByRole("button", { name: "驳回并退回" }).click();
  const request = await sent;
  expect(request.headers()["if-match"]).toBe('"4"');
  expect(request.headers()["idempotency-key"]).toBeTruthy();
  expect(request.postDataJSON()).toEqual({
    action: "reject",
    comment: "合成修改意见",
  });
  await expect(
    main.getByRole("button", { name: rows[2]!.title, exact: true }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: "稿件搜索与筛选" }).click();
  await selectSharedOption(
    main.getByRole("combobox", { name: "稿件状态", exact: true }),
    "rejected",
  );
  await main.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    main.getByRole("button", { name: rows[2]!.title, exact: true }),
  ).toBeVisible();
});

test("a long admin list opens inline details in view and returns keyboard focus safely", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = Array.from({ length: 24 }, (_, i) => ({
    id: 101 + i,
    revision: 4,
    author_id: 20,
    access_level: 1,
    title: "合成已发布篇 " + String(i + 1).padStart(2, "0"),
    grade: "八上",
    type: "zhengshi",
    status: "approved",
    date: "2026-09-01",
  }));
  const first = rows[0]!;
  let fail = false;
  let versionReads = 0;
  let phase = "before-details";
  const versionEvents: string[] = [];
  const unexpected: string[] = [];
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-admin-long-list"),
  );
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === baseURL && url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        request.method() !== "GET" ||
        request.headers().authorization !== "Bearer synthetic-admin-long-list"
      ) {
        unexpected.push(request.method() + " " + url.pathname);
        return route.abort();
      }
      if (url.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 10,
            username: "合成总监制",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (url.pathname === "/api/records") {
        const status = url.searchParams.get("status");
        return route.fulfill({
          json: rows.filter((row) => !status || row.status === status),
        });
      }
      if (url.pathname === "/api/records/101/versions") {
        versionReads++;
        versionEvents.push(
          `${versionReads}:${phase}:${fail ? "failed" : "ok"}`,
        );
        if (fail)
          return route.fulfill({
            status: 503,
            json: { error: "synthetic versions unavailable" },
          });
        return route.fulfill({
          json: [
            {
              id: 301,
              record_id: first.id,
              revision: 4,
              is_original: 1,
              is_default: 1,
              default_revision: 1,
              access_level: 1,
              sort_order: 0,
              status: "published",
              name: "原文",
              body: "合成首篇已发布正文",
            },
          ],
        });
      }
      if (
        ["/api/records/101/relations", "/api/characters"].includes(url.pathname)
      )
        return route.fulfill({ json: [] });
      unexpected.push(url.pathname);
      return route.abort();
    },
  );

  await page.goto("/admin.html?tab=records");
  const main = page.getByLabel("管理工作区");
  await main.getByRole("button", { name: "稿件搜索与筛选" }).click();
  await selectSharedOption(
    main.getByRole("combobox", { name: "稿件状态", exact: true }),
    "approved",
  );
  await main.getByRole("button", { name: "应用搜索" }).click();
  const triggers = main.getByRole("button", { name: /^合成已发布篇 / });
  await expect(triggers).toHaveCount(24);
  const trigger = main.getByRole("button", { name: first.title, exact: true });
  const title = main.getByRole("heading", { name: first.title, exact: true });
  const body = main
    .getByRole("region", { name: "史事原文" })
    .getByText("合成首篇已发布正文");
  const back = main.getByRole("button", { name: "返回史事列表", exact: true });
  // Only opening a detail reads versions; discarding an unchanged draft does not.
  await expect(trigger).toBeInViewport();
  phase = "open-first";
  await trigger.press("Enter");
  await expect(body).toBeInViewport();
  await expect.poll(() => versionReads).toBe(1);
  await expect(title).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  phase = "close-first";
  await page.keyboard.press("Enter");
  await expect(title).toHaveCount(0);
  await expect(trigger).toBeFocused();
  fail = true;
  phase = "open-failed";
  await page.keyboard.press("Enter");
  await expect(main.getByText("阅读版本加载失败")).toBeInViewport();
  await expect(title).toBeFocused();
  await expect(body).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  phase = "close-failed";
  await page.keyboard.press("Enter");
  await expect(title).toHaveCount(0);
  await expect(trigger).toBeFocused();
  fail = false;
  phase = "open-success";
  await page.keyboard.press("Enter");
  await expect(body).toBeInViewport();
  await expect.poll(() => versionReads).toBe(3);
  phase = "open-editor";
  await main.getByRole("button", { name: "申请修订原文" }).click();
  const dialog = page.getByRole("region", { name: "编辑史事" });
  const input = dialog.getByLabel("原文正文");
  await input.fill("合成尚未保存正文");
  phase = "dismiss-discard-confirmation";
  page.once("dialog", (dialog) => dialog.dismiss());
  await dialog.getByRole("button", { name: "退出编辑" }).click();
  await expect(input).toHaveValue("合成尚未保存正文");
  phase = "confirm-discard";
  page.once("dialog", (dialog) => dialog.accept());
  await dialog.getByRole("button", { name: "退出编辑" }).click();
  expect(versionReads).toBe(3);
  phase = "close-detail";
  await back.click();
  await expect(input).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-pressed", "false");
  await expect(
    main.getByRole("button", { name: "移除条件：稿件状态" }),
  ).toContainText("已发布");
  await expect(triggers).toHaveCount(24);
  expect(versionEvents).toEqual([
    "1:open-first:ok",
    "2:open-failed:failed",
    "3:open-success:ok",
  ]);
  expect(versionReads).toBe(3);
  expect(unexpected).toEqual([]);
});

test("switching records ignores an older pending versions response", async ({
  page,
  baseURL,
}) => {
  const rows = [101, 102].map((id) => ({
    id,
    revision: 4,
    author_id: 20,
    access_level: 1,
    title: `合成切换史事 ${id}`,
    grade: "八上",
    type: "zhengshi",
    status: "approved",
    date: "2026-09-01",
  }));
  let releaseFirst!: () => void;
  let firstStarted!: () => void;
  let firstFinished!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const firstRequestStarted = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const firstRequestFinished = new Promise<void>((resolve) => {
    firstFinished = resolve;
  });
  const unexpected: string[] = [];
  const managementReads: string[] = [];
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-admin-switching"),
  );
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === baseURL && url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        request.method() !== "GET" ||
        request.headers().authorization !== "Bearer synthetic-admin-switching"
      ) {
        unexpected.push(request.method() + " " + url.pathname);
        return route.abort();
      }
      if (url.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 10,
            username: "合成总监制",
            role: "SupervisorGeneral",
            accessLevel: 4,
            rosterVerified: false,
          },
        });
      if (url.pathname === "/api/records") {
        const status = url.searchParams.get("status");
        return route.fulfill({
          json: rows.filter((row) => !status || row.status === status),
        });
      }
      const versionRecord = url.pathname.match(
        /^\/api\/records\/(101|102)\/versions$/,
      );
      if (versionRecord) {
        const id = Number(versionRecord[1]);
        managementReads.push(
          `${id}:${request.headers()["x-record-management"] ?? "missing"}`,
        );
        if (request.headers()["x-record-management"] !== "true")
          return route.abort();
        if (id === 101) {
          firstStarted();
          try {
            await firstGate;
            return await route.fulfill({
              json: [
                {
                  id: 301,
                  record_id: 101,
                  revision: 4,
                  is_original: 1,
                  is_default: 1,
                  default_revision: 1,
                  access_level: 1,
                  sort_order: 0,
                  status: "published",
                  name: "原文",
                  body: "不得串入第二篇的旧史事响应",
                },
              ],
            });
          } catch (error) {
            if (!request.failure()) throw error;
          } finally {
            firstFinished();
          }
          return;
        }
        return route.fulfill({
          json: [
            {
              id: 302,
              record_id: 102,
              revision: 4,
              is_original: 1,
              is_default: 1,
              default_revision: 1,
              access_level: 1,
              sort_order: 0,
              status: "published",
              name: "原文",
              body: "当前第二篇史事正文",
            },
          ],
        });
      }
      unexpected.push(url.pathname);
      return route.abort();
    },
  );

  await page.goto("/admin.html?tab=records");
  const main = page.getByLabel("管理工作区");
  await main.getByRole("button", { name: "稿件搜索与筛选" }).click();
  await selectSharedOption(
    main.getByRole("combobox", { name: "稿件状态", exact: true }),
    "approved",
  );
  await main.getByRole("button", { name: "应用搜索" }).click();
  const first = main.getByRole("button", {
    name: rows[0]!.title,
    exact: true,
  });
  const second = main.getByRole("button", {
    name: rows[1]!.title,
    exact: true,
  });
  await first.press("Enter");
  await firstRequestStarted;
  await expect(main.getByText("正在读取原文与阅读版本")).toBeVisible();
  const secondBody = main
    .getByRole("region", { name: "史事原文" })
    .getByText("当前第二篇史事正文");
  try {
    await main
      .getByRole("button", { name: "返回史事列表", exact: true })
      .click();
    await expect(first).toBeFocused();
    await second.press("Enter");
    await expect(
      main.getByRole("heading", { name: rows[1]!.title, exact: true }),
    ).toBeFocused();
    await expect(secondBody).toBeVisible();
  } finally {
    releaseFirst();
  }
  await firstRequestFinished;
  await expect(main.getByText("不得串入第二篇的旧史事响应")).toHaveCount(0);
  await expect(secondBody).toBeVisible();
  expect(managementReads).toEqual(["101:true", "102:true"]);
  expect(unexpected).toEqual([]);
});

test("management list previews only readable content and opens review actions directly", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const pending = {
    id: 41,
    revision: 4,
    author_id: 20,
    access_level: 1,
    title: "合成预览稿件",
    grade: "八上",
    type: "zhengshi",
    status: "pending_review",
    date: "2026-09-01",
    content:
      "[b]合成摘要[/b] **重点** [参考](https://example.test/) \n后续正文",
  };
  const empty = { ...pending, id: 42, title: "无可读版本", content: "" };
  const restricted = {
    ...pending,
    id: 43,
    access_level: 6,
    title: "不可读合成稿件",
    content: "不可读合成正文",
  };
  let versionReads = 0;
  let approvals = 0;
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-review-preview"),
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 10,
          username: "合成审核员",
          role: "Reviewer",
          accessLevel: 2,
          rosterVerified: false,
        },
      });
    if (url.pathname === "/api/records")
      return route.fulfill({
        json: [pending, empty, restricted].filter(
          (row) => row.status === "pending_review",
        ),
      });
    if (url.pathname === "/api/records/41/versions") {
      versionReads++;
      return route.fulfill({
        json: [
          {
            id: 311,
            revision: 4,
            record_id: 41,
            is_original: 1,
            is_default: 1,
            default_revision: 1,
            access_level: 1,
            sort_order: 0,
            status: "draft",
            name: "原文",
            body: "审核员可读合成原文",
          },
        ],
      });
    }
    if (url.pathname === "/api/records/42/versions")
      return route.fulfill({ json: [] });
    if (
      url.pathname === "/api/records/41/review" &&
      request.method() === "POST"
    ) {
      approvals++;
      expect(request.headers()["if-match"]).toBe('"4"');
      expect(request.postDataJSON()).toEqual({
        action: "approve",
        comment: "",
      });
      pending.status = "approved";
      return route.fulfill({ json: { status: "approved", revision: 5 } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/admin?tab=review");
  const main = page.getByLabel("管理工作区");
  await expect(main.getByText("合成摘要 重点 参考 后续正文")).toBeVisible();
  await expect(main.getByText("暂无可预览正文")).toBeVisible();
  await expect(main.getByText(restricted.title)).toHaveCount(0);
  await expect(main.getByText(restricted.content)).toHaveCount(0);
  await expect(main.getByRole("button", { name: /^编辑史事/ })).toHaveCount(0);
  expect(versionReads).toBe(0);
  await main.getByRole("button", { name: "无可读版本", exact: true }).click();
  await expect(
    main.getByText("没有可读取的原文。未开放原文编辑或审核操作。"),
  ).toBeVisible();
  await expect(main.getByRole("button", { name: "通过并发布" })).toHaveCount(0);
  await main.getByRole("button", { name: "返回史事列表" }).click();
  await main.getByRole("button", { name: "合成预览稿件", exact: true }).click();
  await expect(main.getByText("审核员可读合成原文").first()).toBeVisible();
  const approve = main.getByRole("button", { name: "通过并发布" });
  await expect(approve).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await approve.click();
  expect(approvals).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await approve.click();
  await expect(
    main.getByRole("button", { name: pending.title, exact: true }),
  ).toHaveCount(0);
  expect(approvals).toBe(1);
});
