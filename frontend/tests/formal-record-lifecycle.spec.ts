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
  approveFromFixture?: { approve?: () => void },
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
  const governance: Record<string, unknown>[] = [];
  if (approveFromFixture)
    approveFromFixture.approve = () => {
      const pending = governance.findLast((row) => row.status === "pending");
      if (!pending) throw Error("No synthetic pending decision");
      pending.status = "approved";
      pending.revision = 2;
      pending.reviewer_id = 20;
      pending.decision_reference = "合成独立审定记录";
    };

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
        if (path.endsWith("/governance"))
          return respond({
            items:
              path === "/api/record-versions/502/governance" ? governance : [],
          });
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
      if (method === "POST" && path === "/api/record-versions/502/governance") {
        const id = crypto.randomUUID();
        governance.push({
          id,
          operation: body.operation,
          status: "pending",
          revision: 1,
          base_revision: Number(headers["if-match"]?.replaceAll('"', "")),
          requester_id: 10,
          major_dispute: body.major_dispute,
          reason: body.reason,
          changes: body.changes,
        });
        return respond({ id, status: "pending", revision: 1 });
      }
      if (method === "POST" && path === "/api/records/120/versions") {
        versions = [...versions, { ...alternate, status: body.status }];
        return respond({ id: 502, revision: 1 }, 201);
      }
      if (method === "PUT" && path === "/api/record-versions/502") {
        if (body.governance_request_id) {
          const decision = governance.find(
            (row) =>
              row.id === body.governance_request_id &&
              row.status === "approved",
          );
          if (!decision) return respond({}, 403);
          decision.status = "executed";
          decision.revision = 3;
          decision.changes = null;
        }
        versions = versions.map((row) =>
          row.id === 502
            ? {
                ...row,
                revision: row.revision + 1,
                body: body.body ?? row.body,
                status: body.status ?? row.status,
                sort_order: body.sortOrder ?? row.sort_order,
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
  test.setTimeout(120000);
  let releaseReadback!: () => void;
  const readback = new Promise<void>((resolve) => {
    releaseReadback = resolve;
  });
  const syntheticIndependentReviewer: { approve?: () => void } = {};
  const writes = await harness(
    page,
    false,
    readback,
    false,
    syntheticIndependentReviewer,
  );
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
  await expect(
    editor.getByRole("combobox", { name: "状态", exact: true }),
  ).toHaveCount(0);
  await editor.getByRole("button", { name: "保存阅读版本" }).click();
  await expect(versions.getByText(/^合成版本乙 · 草稿/)).toBeVisible();
  const openAlternate = async () => {
    const entry = versions
      .locator("details.editorial-card")
      .filter({ has: page.locator("summary", { hasText: /^合成版本乙 ·/ }) });
    if (!(await entry.evaluate((node) => (node as HTMLDetailsElement).open)))
      await entry.locator(":scope > summary").click();
    return entry;
  };
  const draftCard = await openAlternate();
  await draftCard.getByRole("button", { name: "提交发布审定" }).click();
  await draftCard.getByLabel("申请理由及依据").fill("合成发布依据");
  await draftCard.getByRole("button", { name: "提交发布申请" }).click();
  await expect(draftCard.getByText("发布阅读版本 · 待独立审定")).toBeVisible();
  syntheticIndependentReviewer.approve?.();
  await draftCard.getByRole("button", { name: "刷新审定记录" }).click();
  const reviewedCard = await openAlternate();
  page.once("dialog", (dialog) => dialog.accept());
  await reviewedCard
    .getByRole("button", { name: "执行已审定发布阅读版本" })
    .click();
  await expect(versions.getByText(/^合成版本乙 · 已发布/)).toBeVisible();
  await openAlternate();
  await versions.getByRole("button", { name: "设为默认阅读版本" }).click();
  await expect(
    versions.getByText(/^合成版本乙 · 已发布 · Lv.1 · 默认版本$/),
  ).toBeVisible();
  const alternateCard = versions
    .locator("details.editorial-card")
    .filter({ has: page.locator("summary", { hasText: /^合成版本乙 ·/ }) });
  if (
    !(await alternateCard.evaluate((node) => (node as HTMLDetailsElement).open))
  )
    await alternateCard.locator("summary").click();
  await alternateCard.getByRole("button", { name: "编辑阅读版本" }).click();
  await selectSharedOption(
    editor.getByRole("combobox", { name: "拟变更发布状态", exact: true }),
    "withdrawn",
  );
  await editor.getByLabel("修订理由及依据").fill("合成撤回依据");
  await editor.getByRole("button", { name: "提交修订" }).click();
  await expect(versions.getByText("修订阅读版本 · 待独立审定")).toBeVisible();
  syntheticIndependentReviewer.approve?.();
  await alternateCard.getByRole("button", { name: "刷新审定记录" }).click();
  const withdrawalCard = await openAlternate();
  page.once("dialog", (dialog) => dialog.accept());
  await withdrawalCard
    .getByRole("button", { name: "执行已审定修订阅读版本" })
    .click();
  await expect(versions.getByText(/^合成版本乙 · 已撤回/)).toBeVisible();
  await openAlternate();
  await expect(
    alternateCard.getByRole("button", { name: "设为默认阅读版本" }),
  ).toHaveCount(0);
  await alternateCard.getByRole("button", { name: "申请删除阅读版本" }).click();
  await alternateCard.getByLabel("申请理由及依据").fill("合成删除依据");
  await alternateCard.getByRole("button", { name: "提交删除申请" }).click();
  await expect(
    alternateCard.getByText("删除阅读版本 · 待独立审定"),
  ).toBeVisible();
  syntheticIndependentReviewer.approve?.();
  await alternateCard.getByRole("button", { name: "刷新审定记录" }).click();
  const deletionCard = await openAlternate();
  page.once("dialog", (dialog) => dialog.accept());
  await deletionCard
    .getByRole("button", { name: "执行已审定删除阅读版本" })
    .click();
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
        status: "draft",
        sortOrder: 7,
        body: "第二次合成异文",
      }),
    }),
    expect.objectContaining({
      method: "POST",
      path: "/api/record-versions/502/governance",
      tag: '"2"',
      body: expect.objectContaining({
        operation: "publish",
        changes: { status: "published" },
      }),
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/record-versions/502",
      tag: '"2"',
      body: expect.objectContaining({
        status: "published",
        governance_request_id: expect.any(String),
      }),
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/records/120/default-version",
      tag: '"5"',
      body: { versionId: 502, versionRevision: 3 },
    }),
    expect.objectContaining({
      method: "POST",
      path: "/api/record-versions/502/governance",
      tag: '"3"',
      body: expect.objectContaining({
        operation: "revise",
        changes: expect.objectContaining({ status: "withdrawn" }),
      }),
    }),
    expect.objectContaining({
      method: "PUT",
      path: "/api/record-versions/502",
      tag: '"3"',
      body: expect.objectContaining({
        status: "withdrawn",
        governance_request_id: expect.any(String),
      }),
    }),
    expect.objectContaining({
      method: "POST",
      path: "/api/record-versions/502/governance",
      tag: '"4"',
      body: expect.objectContaining({ operation: "delete", changes: {} }),
    }),
    expect.objectContaining({
      method: "DELETE",
      path: "/api/record-versions/502",
      tag: '"4"',
      body: { governance_request_id: expect.any(String) },
    }),
  ]);
  expect(
    writes.every((write) => /^[-a-f0-9]{36}$/i.test(write.key ?? "")),
  ).toBe(true);
  expect(new Set(writes.map((write) => write.key)).size).toBe(9);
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

for (const scenario of ["execute", "stale"] as const) {
  test(`已独立批准的正式史事删除：${scenario === "execute" ? "主动再次确认原决定" : "批准决定修订变化阻止原确认"}`, async ({
    page,
  }) => {
    const decision = {
      id: "a1234567-1234-4234-8234-123456789abc",
      operation: "delete",
      status: "approved",
      base_revision: 8,
      revision: 2,
      requester_id: 20,
      reviewer_id: 30,
      decision_reference: "合成独立批准决定",
      reason: "合成批准删除依据",
      major_dispute: false,
      changes: {},
    };
    let deleted = false,
      confirmed = false,
      starts = 0,
      attempts = 0;
    const writes: Write[] = [];
    await page.addInitScript(
      (value) => localStorage.setItem("admin_token", value),
      token,
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname,
          method = req.method();
        const headers = req.headers(),
          body = req.postData() ? req.postDataJSON() : undefined;
        const respond = (json: object, status = 200) =>
          route.fulfill({ json, status });
        if (headers.authorization !== "Bearer " + token)
          return respond({}, 401);
        if (method === "GET") {
          if (path === "/api/auth/me")
            return respond({
              id: 10,
              username: "合成编辑",
              role: "SupervisorGeneral",
              accessLevel: 4,
              rosterVerified: false,
            });
          if (path === "/api/records") return respond(deleted ? [] : [record]);
          if (path === "/api/records/120/versions")
            return respond([
              { ...original, is_default: true, default_revision: 5 },
            ]);
          if (path === "/api/records/120/governance")
            return respond({ items: [decision] });
          if (path.endsWith("/governance")) return respond({ items: [] });
          return respond({}, 404);
        }
        if (path === "/api/auth/reauth/start") {
          expect(body).toEqual({ purpose: "data_delete" });
          starts++;
          return respond({
            transactionId: "synthetic-delete-proof-" + starts,
            methods: ["password"],
            expiresAt: Math.floor(Date.now() / 1000) + 60,
          });
        }
        if (path === "/api/auth/reauth/verify") {
          attempts++;
          expect(body).toMatchObject({
            transactionId: "synthetic-delete-proof-" + starts,
            method: "password",
          });
          if (attempts === 1)
            return respond({ error: "synthetic denied proof" }, 401);
          confirmed = true;
          return respond({ ok: true });
        }
        if (path === "/api/records/120" && method === "DELETE") {
          writes.push({
            path,
            method,
            tag: headers["if-match"],
            key: headers["idempotency-key"],
            body,
          });
          if (!confirmed)
            return respond(
              {
                error: "正式史事删除需要近期身份确认",
                code: "REAUTH_REQUIRED",
                purpose: "data_delete",
              },
              401,
            );
          deleted = true;
          return respond({ deleted: true, revision: 9 });
        }
        return respond({}, 404);
      },
    );
    await page.goto("/admin?tab=records");
    await page.getByRole("button", { name: record.title, exact: true }).click();
    const execute = page.getByRole("button", { name: "执行已审定删除史事" });
    await expect(execute).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await execute.click();
    await expect(
      page.getByRole("form", { name: "正式史事删除身份确认" }),
    ).toBeVisible();
    await expect(execute).toBeDisabled();
    await expect(page.getByText(/审议依据：合成独立批准决定/)).toBeVisible();
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await expect(page.getByLabel("当前密码")).toBeVisible();
    await page.getByRole("button", { name: "取消身份确认" }).click();
    expect(writes).toHaveLength(1);
    await page.getByRole("button", { name: "重新确认身份" }).click();
    await expect(page.getByLabel("当前密码")).toHaveCount(0);
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await page.getByLabel("当前密码").fill("synthetic-test-proof");
    await page.getByRole("button", { name: "确认身份", exact: true }).click();
    await expect(page.getByText(/身份确认未完成/)).toBeVisible();
    expect(writes).toHaveLength(1);
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await page.getByLabel("当前密码").fill("synthetic-test-proof");
    await page.getByRole("button", { name: "确认身份", exact: true }).click();
    await expect(page.getByText(/身份确认已完成，尚未删除史事/)).toBeVisible();
    expect(writes).toHaveLength(1);
    if (scenario === "stale") {
      decision.revision = 3;
      decision.decision_reference = "合成更新批准决定";
      await page.getByRole("button", { name: "刷新审定记录" }).click();
      await expect(page.getByText(/目标史事或批准决定已变化/)).toBeVisible();
      await expect(execute).toBeDisabled();
      await expect(
        page.getByRole("form", { name: "正式史事删除身份确认" }),
      ).toHaveCount(0);
      expect(writes).toHaveLength(1);
      return;
    }

    page.once("dialog", (dialog) => dialog.dismiss());
    await execute.click();
    expect(writes).toHaveLength(1);
    page.once("dialog", (dialog) => dialog.accept());
    await execute.click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[0]).toMatchObject({
      path: "/api/records/120",
      method: "DELETE",
      tag: '"8"',
      body: { governance_request_id: decision.id },
    });
  });
}
