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
            body: "合成正文",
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
  await selectSharedOption(main.getByLabel("稿件状态"), "pending_review");
  await expect(
    main.getByRole("button", { name: rows[0]!.title, exact: true }),
  ).toHaveCount(0);
  await main.getByRole("button", { name: rows[2]!.title, exact: true }).click();
  const body = main.getByText("合成正文").first();
  await expect(body).toBeVisible();
  await expect(body).toHaveCSS("white-space", "pre-wrap");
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
  await selectSharedOption(main.getByLabel("稿件状态"), "rejected");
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
  const filter = main.getByLabel("稿件状态");
  await selectSharedOption(filter, "approved");
  const triggers = main.getByRole("button", { name: /^合成已发布篇 / });
  await expect(triggers).toHaveCount(24);
  const trigger = main.getByRole("button", { name: first.title, exact: true });
  const title = main.getByRole("heading", { name: first.title, exact: true });
  const body = main
    .getByRole("region", { name: "史事原文" })
    .getByText("合成首篇已发布正文");
  const back = main.getByRole("button", { name: "返回史事列表", exact: true });
  // Three detail opens each read versions once. Confirming discard refreshes
  // the editor cache once; closing the unchanged detail adds no read.
  await expect(trigger).toBeInViewport();
  await trigger.press("Enter");
  await expect(body).toBeInViewport();
  await expect.poll(() => versionReads).toBe(1);
  await expect(title).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(versionReads).toBe(1);
  fail = true;
  await page.keyboard.press("Enter");
  await expect(main.getByText("阅读版本加载失败")).toBeInViewport();
  await expect(title).toBeFocused();
  await expect(body).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(versionReads).toBe(2);
  fail = false;
  await page.keyboard.press("Enter");
  await expect(body).toBeInViewport();
  await expect.poll(() => versionReads).toBe(3);
  await main.getByRole("button", { name: "编辑原文" }).click();
  const dialog = page.getByRole("dialog", { name: "编辑史事" });
  const input = dialog.getByLabel("原文正文");
  await input.fill("合成尚未保存正文");
  page.once("dialog", (dialog) => dialog.dismiss());
  await dialog.getByRole("button", { name: "关闭对话框" }).click();
  await expect(input).toHaveValue("合成尚未保存正文");
  expect(versionReads).toBe(3);
  page.once("dialog", (dialog) => dialog.accept());
  await dialog.getByRole("button", { name: "关闭对话框" }).click();
  await expect.poll(() => versionReads).toBe(4);
  await back.click();
  await expect(input).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-pressed", "false");
  await expect(filter).toContainText("已发布");
  await expect(triggers).toHaveCount(24);
  expect(versionReads).toBe(4);
  expect(unexpected).toEqual([]);
});
