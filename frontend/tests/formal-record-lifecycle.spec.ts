import { selectSharedOption } from "./helpers/select";
import { expect, test, type Page } from "@playwright/test";

const token = "synthetic-formal-editor";
const record = {
  id: 120,
  revision: 8,
  author_id: 99,
  access_level: 1,
  title: "合成史事甲",
  grade: "八上",
  type: "zhengshi",
  status: "approved",
  date: "2026-10-03",
};
const original = {
  id: 501,
  record_id: 120,
  is_original: 1,
  revision: 2,
  access_level: 1,
  status: "published",
  name: "原文",
  body: "合成原稿",
  sort_order: 0,
};
const alternate = {
  ...original,
  id: 502,
  is_original: 0,
  name: "合成版本乙",
  body: "合成异文",
  sort_order: 3,
  revision: 1,
};

type Write = {
  path: string;
  method: string;
  tag: string | undefined;
  key: string | undefined;
  body: unknown;
};
async function harness(
  page: Page,
  reviewer = false,
  creationReadback?: Promise<void>,
  includeNeighbor = false,
) {
  await page.addInitScript(
    (value) => localStorage.setItem("admin_token", value),
    token,
  );
  const parent = reviewer ? { ...record, status: "pending_review" } : record;
  let versions = reviewer ? [original, alternate] : [original];
  let defaultId = original.id;
  let defaultRevision = 5;
  const writes: Write[] = [];

  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      const headers = request.headers();
      const body = request.postData() ? request.postDataJSON() : undefined;
      const respond = (json: object, status = 200) =>
        route.fulfill({ status, json });
      if (headers.authorization !== "Bearer " + token) return respond({}, 401);
      if (method === "GET") {
        if (path === "/api/auth/me")
          return respond({
            id: 10,
            username: "合成编辑",
            role: reviewer ? "Reviewer" : "SupervisorGeneral",
            accessLevel: reviewer ? 2 : 4,
            rosterVerified: false,
          });
        if (path === "/api/records") {
          // Make the version query settle before the separate parent readback.
          // This recreates the real race without changing the revision contract.
          if (creationReadback && writes.length === 1) await creationReadback;
          const status = url.searchParams.get("status");
          return respond(
            !status || status === parent.status
              ? [
                  parent,
                  ...(includeNeighbor
                    ? [{ ...parent, id: 121, title: "合成其他史事" }]
                    : []),
                ]
              : [],
          );
        }
        if (path === "/api/records/120/versions")
          return respond([
            ...versions.map((row) => ({
              ...row,
              is_default: row.id === defaultId,
              default_revision: defaultRevision,
            })),
            {
              ...alternate,
              id: 901,
              name: "合成高级条目",
              access_level: 5,
              is_default: false,
            },
            {
              ...alternate,
              id: 902,
              name: "合成异母条目",
              record_id: 999,
              is_default: false,
            },
          ]);
        return respond({}, 404);
      }
      writes.push({
        path,
        method,
        tag: headers["if-match"],
        key: headers["idempotency-key"],
        body,
      });
      if (reviewer) return respond({}, 403);
      if (method === "POST" && path === "/api/records/120/versions") {
        versions = [...versions, { ...alternate, status: body.status }];
        return respond({ id: 502, revision: 1 }, 201);
      }
      if (method === "PUT" && path === "/api/record-versions/502") {
        versions = versions.map((row) =>
          row.id === 502
            ? {
                ...row,
                revision: row.revision + 1,
                body: body.body,
                status: body.status,
                sort_order: body.sortOrder,
              }
            : row,
        );
        return respond({
          id: 502,
          revision: versions.find((row) => row.id === 502)?.revision,
        });
      }
      if (method === "PUT" && path === "/api/records/120/default-version") {
        defaultId = body.versionId;
        defaultRevision++;
        return respond({ versionId: defaultId, revision: defaultRevision });
      }
      if (method === "DELETE" && path === "/api/record-versions/502") {
        versions = versions.filter((row) => row.id !== 502);
        defaultId = original.id;
        defaultRevision++;
        return respond({
          id: 502,
          deleted: true,
          restoredDefaultVersionId: defaultId,
        });
      }
      return respond({}, 404);
    },
  );
  return writes;
}

test("published alternate versions carry version and default revisions through the complete editing lifecycle", async ({
  page,
}) => {
  let releaseReadback!: () => void;
  const readback = new Promise<void>((resolve) => {
    releaseReadback = resolve;
  });
  const writes = await harness(page, false, readback);
  const discardPrompts: string[] = [];
  page.on("dialog", (dialog) => {
    if (dialog.message().includes("尚未保存")) {
      discardPrompts.push(dialog.message());
      void dialog.dismiss();
    }
  });
  await page.goto("/admin.html?tab=records");
  await page.getByRole("button", { name: record.title, exact: true }).click();
  const editor = page.getByRole("region", { name: "当前编辑表单" });
  const versions = page.getByRole("region", { name: "阅读版本", exact: true });
  await versions.getByRole("button", { name: "新增阅读版本" }).click();
  await editor.getByLabel("版本名称").fill(alternate.name);
  await editor
    .getByRole("textbox", { name: "正文", exact: true })
    .fill(alternate.body);
  await editor.getByLabel("显示顺序").fill("3");
  await editor.getByRole("button", { name: "添加阅读版本" }).click();
  try {
    await expect(versions.getByText(/^合成版本乙 · 草稿/)).toBeVisible();
    await versions.getByText(/^合成版本乙 · 草稿/).click();
    await expect(versions).toHaveAttribute("aria-busy", "true");
    await expect(
      versions.getByRole("button", { name: "编辑阅读版本" }),
    ).toBeDisabled();
    await expect(
      versions.getByRole("button", { name: "设为默认阅读版本" }),
    ).toHaveCount(0);
  } finally {
    releaseReadback();
  }
  await expect(versions).toHaveAttribute("aria-busy", "false");
  await expect(editor.getByRole("status")).toHaveText("已保存。");
  await expect(
    versions.getByRole("button", { name: "编辑阅读版本" }),
  ).toBeEnabled();
  await versions.getByRole("button", { name: "编辑阅读版本" }).click();
  await expect(
    editor.getByRole("button", { name: "保存阅读版本" }),
  ).toBeVisible();
  await editor
    .getByRole("textbox", { name: "正文", exact: true })
    .fill("第二次合成异文");
  await editor.getByLabel("显示顺序").fill("7");
  await selectSharedOption(
    editor.getByRole("combobox", { name: "状态", exact: true }),
    "published",
  );
  await editor.getByRole("button", { name: "保存阅读版本" }).click();
  await versions.getByText(/^合成版本乙 · 已发布/).click();
  await versions.getByRole("button", { name: "设为默认阅读版本" }).click();
  await expect(
    versions.getByText(/^合成版本乙 · 已发布 · Lv.1 · 默认版本$/),
  ).toBeVisible();
  const alternateCard = versions
    .locator("details")
    .filter({ hasText: "合成版本乙" });
  if (
    !(await alternateCard.evaluate((node) => (node as HTMLDetailsElement).open))
  )
    await alternateCard.locator("summary").click();
  await alternateCard.getByRole("button", { name: "编辑阅读版本" }).click();
  await selectSharedOption(
    editor.getByRole("combobox", { name: "状态", exact: true }),
    "withdrawn",
  );
  await editor.getByRole("button", { name: "保存阅读版本" }).click();
  await versions.getByText(/^合成版本乙 · 已撤回/).click();
  await expect(
    alternateCard.getByRole("button", { name: "设为默认阅读版本" }),
  ).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await alternateCard.getByRole("button", { name: "删除阅读版本" }).click();
  await expect(versions.getByText(/合成版本乙/)).toHaveCount(0);
  await expect(
    versions.getByText(/^原文 · 已发布 · Lv.1 · 默认版本$/),
  ).toBeVisible();

  expect(writes).toEqual([
    expect.objectContaining({
      method: "POST",
      path: "/api/records/120/versions",
      tag: undefined,
      body: expect.objectContaining({
        name: alternate.name,
        status: "draft",
        sortOrder: 3,
        accessLevel: 1,
      }),
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/record-versions/502",
      tag: '"1"',
      body: expect.objectContaining({
        status: "published",
        sortOrder: 7,
        body: "第二次合成异文",
      }),
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/records/120/default-version",
      tag: '"5"',
      body: { versionId: 502, versionRevision: 2 },
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/record-versions/502",
      tag: '"2"',
      body: expect.objectContaining({ status: "withdrawn" }),
    }),
    expect.objectContaining({
      method: "DELETE",
      path: "/api/record-versions/502",
      tag: '"3"',
    }),
  ]);
  expect(
    writes.every((write) => /^[-a-f0-9]{36}$/i.test(write.key ?? "")),
  ).toBe(true);
  expect(new Set(writes.map((write) => write.key)).size).toBe(5);
  expect(discardPrompts).toEqual([]);
});

test("review-only identities cannot edit another author's versions or see mismatched or higher-level rows", async ({
  page,
}) => {
  const writes = await harness(page, true);
  await page.goto("/admin.html?tab=review");
  await page.getByRole("button", { name: record.title, exact: true }).click();
  const versions = page.getByRole("region", { name: "阅读版本", exact: true });
  await versions.getByText(/^合成版本乙/).click();
  await expect(versions.getByText("合成异文")).toBeVisible();
  await expect(versions.getByText(/合成高级条目|合成异母条目/)).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: /新增阅读版本|编辑阅读版本|删除阅读版本|设为默认阅读版本|编辑原文/,
    }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "驳回并退回" })).toBeVisible();
  expect(writes).toEqual([]);
});

test("reviewer compares only authorized reading versions and returns to the list", async ({
  page,
}) => {
  const writes = await harness(page, true, undefined, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin?tab=review");
  const neighbor = page.getByRole("button", {
    name: "合成其他史事",
    exact: true,
  });
  await expect(neighbor).toBeVisible();
  await page.getByRole("button", { name: "合成史事甲", exact: true }).click();
  await expect(neighbor).toHaveCount(0);
  const versions = page.getByRole("region", { name: "阅读版本", exact: true });
  await versions.getByText(/^合成版本乙 · 已发布/).click();
  const toggle = versions.getByRole("button", { name: "对照原文" });
  await toggle.click();
  const comparison = versions.getByRole("region", {
    name: "原文与阅读版本对照",
  });
  await expect(
    comparison.getByRole("heading", { name: "原文", exact: true }),
  ).toBeVisible();
  await expect(
    comparison.getByText(original.body, { exact: true }),
  ).toBeVisible();
  await expect(
    comparison.getByText(alternate.body, { exact: true }),
  ).toBeVisible();
  await expect(versions.getByText("合成高级条目")).toHaveCount(0);
  await expect(versions.getByText("合成异母条目")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await comparison.scrollIntoViewIfNeeded();
  await comparison.screenshot({
    path: test.info().outputPath("版本对照-桌面.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(comparison).toBeVisible();
  expect(
    await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await comparison.scrollIntoViewIfNeeded();
  await comparison.screenshot({
    path: test.info().outputPath("版本对照-手机.png"),
  });
  await comparison.getByRole("button", { name: "关闭对照" }).click();
  await expect(comparison).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await page.getByRole("button", { name: "返回史事列表" }).click();
  await expect(neighbor).toBeVisible();
  expect(writes).toEqual([]);
});
