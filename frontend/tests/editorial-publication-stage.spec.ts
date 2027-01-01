import { expect as baseExpect, test } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 90_000 });

test("分离审核与正式发布、依据服务端授权和集体审议操作", async ({
  page,
}, testInfo) => {
  const fixture = await startAdminRecordFixture();
  let reviewed = false,
    published = false,
    allowed = false,
    reauthenticated = false,
    proofAttempts = 0,
    starts = 0;
  const calls: {
    method: string;
    path: string;
    body: unknown;
    tag?: string;
    key?: string;
  }[] = [];
  try {
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (
          url.pathname === "/api/records/12/review" &&
          req.method() === "POST"
        ) {
          calls.push({
            method: req.method(),
            path: url.pathname,
            body: req.postDataJSON(),
            tag: req.headers()["if-match"],
            key: req.headers()["idempotency-key"],
          });
          reviewed = true;
          return route.fulfill({
            json: {
              status: "pending_review",
              publication_review: {
                reviewer_id: 1,
                review_revision: 1,
                major_dispute: true,
                can_publish: allowed,
              },
            },
          });
        }
        if (url.pathname === "/api/auth/reauth/start") {
          expect(req.postDataJSON()).toEqual({ purpose: "publication" });
          starts++;
          return route.fulfill({
            json: {
              transactionId: "synthetic-proof-" + starts,
              methods: ["password"],
              expiresAt: Math.floor(Date.now() / 1000) + 60,
            },
          });
        }
        if (url.pathname === "/api/auth/reauth/verify") {
          proofAttempts++;
          expect(req.postDataJSON()).toMatchObject({
            method: "password",
            transactionId: "synthetic-proof-" + starts,
          });
          if (proofAttempts === 1)
            return route.fulfill({
              status: 401,
              json: { error: "synthetic denied proof" },
            });
          return route.fulfill({
            json: {
              status: "requires_factor",
              transactionId: "synthetic-publication-totp",
              methods: ["totp"],
              expiresAt: Math.floor(Date.now() / 1000) + 60,
            },
          });
        }
        if (url.pathname === "/api/auth/mfa/totp/verify") {
          expect(req.postDataJSON()).toEqual({
            transactionId: "synthetic-publication-totp",
            code: "123456",
          });
          reauthenticated = true;
          return route.fulfill({ json: { ok: true } });
        }
        if (
          url.pathname === "/api/records/12/publish" &&
          req.method() === "POST"
        ) {
          calls.push({
            method: req.method(),
            path: url.pathname,
            body: req.postDataJSON(),
            tag: req.headers()["if-match"],
            key: req.headers()["idempotency-key"],
          });
          if (!reauthenticated)
            return route.fulfill({
              status: 401,
              json: {
                error: "正式发布需要近期身份确认",
                code: "REAUTH_REQUIRED",
                purpose: "publication",
              },
            });
          published = true;
          return route.fulfill({ json: { status: "approved", revision: 2 } });
        }
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        if (
          url.pathname === "/api/records" &&
          req.method() === "GET" &&
          response.ok()
        ) {
          const list = await response.json();
          return route.fulfill({
            json: list.flatMap((row: Record<string, unknown>) => {
              if (row.id !== 12) return [row];
              const next = {
                ...row,
                status: published ? "approved" : "pending_review",
                revision: published ? 2 : reviewed ? 1 : 0,
                publication_separated: true,
                publication_review:
                  reviewed && !published
                    ? {
                        reviewer_id: 1,
                        review_revision: 1,
                        major_dispute: true,
                        can_publish: allowed,
                      }
                    : null,
              };
              const filter = url.searchParams.get("status");
              return !filter || next.status === filter ? [next] : [];
            }),
          });
        }
        await route.fulfill({ response });
      },
    );
    await page.goto("/admin?tab=review");
    await page.getByRole("button", { name: "合成待审", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "通过审核", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "通过并发布" })).toHaveCount(
      0,
    );
    await page.getByLabel("重大争议需经集体审议").check();
    await page.getByLabel("审核意见").fill("合成审定意见");
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "通过审核", exact: true }).click();
    await expect(
      page.getByText("审核通过 · 待正式收录", { exact: false }).first(),
    ).toBeVisible();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: "/api/records/12/review",
      tag: '"0"',
      body: { action: "approve", comment: "合成审定意见", major_dispute: true },
    });
    await expect(
      page.getByRole("button", { name: "办理正式收录与发布" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "通过审核", exact: true }),
    ).toHaveCount(0);
    allowed = true;
    await page.reload();
    await page.getByRole("button", { name: "合成待审", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "办理正式收录与发布" }),
    ).toBeVisible();
    await page
      .getByLabel("正式收录决定依据")
      .fill("合成正式收录及集体审议记录");
    await page.getByLabel("确认已依法依章完成正式收录手续。").check();
    await page.getByLabel("确认委员会已实际完成集体审议。").check();
    await page.screenshot({ path: testInfo.outputPath("待正式收录.png") });
    await page.getByRole("button", { name: "办理正式收录与发布" }).click();
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]).toMatchObject({
      path: "/api/records/12/publish",
      tag: '"1"',
      body: {
        decision_reference: "合成正式收录及集体审议记录",
        publication_confirmed: true,
        collective_confirmed: true,
      },
    });
    await expect(
      page.getByRole("form", { name: "正式发布身份确认" }),
    ).toBeVisible();
    await expect(page.getByLabel("正式收录决定依据")).toHaveValue(
      "合成正式收录及集体审议记录",
    );
    await expect(
      page.getByLabel("确认委员会已实际完成集体审议。"),
    ).toBeChecked();
    await expect(
      page.getByRole("button", { name: "办理正式收录与发布" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await expect(page.getByLabel("当前密码")).toBeVisible();
    expect(starts).toBe(1);
    await page.getByRole("button", { name: "取消身份确认" }).click();
    expect(calls).toHaveLength(2);
    await page.getByRole("button", { name: "重新确认身份" }).click();
    await expect(page.getByLabel("当前密码")).toHaveCount(0);
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await expect(page.getByLabel("当前密码")).toBeVisible();
    expect(starts).toBe(2);
    await page.getByLabel("当前密码").fill("synthetic-test-proof");
    await page.getByRole("button", { name: "确认身份", exact: true }).click();
    await expect(
      page.getByText("身份确认未完成。原发布表单保留，请重新发起确认。"),
    ).toBeVisible();
    await expect(page.getByLabel("正式收录决定依据")).toHaveValue(
      "合成正式收录及集体审议记录",
    );
    expect(calls).toHaveLength(2);
    await page.getByRole("button", { name: "发起身份确认" }).click();
    await page.getByLabel("当前密码").fill("synthetic-test-proof");
    await page.getByRole("button", { name: "确认身份", exact: true }).click();
    await expect(page.getByLabel("动态验证码")).toBeVisible();
    expect(calls).toHaveLength(2);
    await page.getByLabel("动态验证码").fill("123456");
    await page.getByRole("button", { name: "确认身份", exact: true }).click();
    await expect(page.getByText(/身份确认已完成。尚未发布/)).toBeVisible();
    expect(calls).toHaveLength(2);
    await page.getByRole("button", { name: "办理正式收录与发布" }).click();
    await expect.poll(() => calls.length).toBe(3);
    expect(calls[2]).toEqual(calls[1]);
    expect(calls.every((call) => !!call.key)).toBe(true);
    expect(new Set(calls.map((call) => call.key)).size).toBe(2);
    await expect(
      page.getByRole("button", { name: "合成待审", exact: true }),
    ).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("委员会史依法归档与个人信息擦除区分，真实归档保留历史材料", async ({
  page,
}) => {
  const fixture = await startAdminRecordFixture();
  fixture.db.database.exec(
    "INSERT INTO committee_history(id,title,body,event_date,access_level,status,author_id) VALUES(99,'合成委员会史归档候选','合成历史材料','2026-10-01',0,'published',3)",
  );
  try {
    const proposal = await fetch(
      fixture.url + "/api/committee-history/99/governance",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + fixture.tokens[2],
          "Content-Type": "application/json",
          "If-Match": '"1"',
          "Idempotency-Key": crypto.randomUUID(),
          "X-Record-Management": "true",
        },
        body: JSON.stringify({
          operation: "delete",
          reason: "合成档案归档依据",
          major_dispute: false,
          changes: {},
        }),
      },
    );
    expect(proposal.ok).toBe(true);
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        await route.fulfill({
          response: await route.fetch({
            url: fixture.url + url.pathname + url.search,
          }),
        });
      },
    );
    await page.goto("/admin?tab=committee");
    await page
      .getByRole("button", { name: /合成委员会史归档候选/ })
      .first()
      .click();
    const panel = page.getByRole("region", { name: "条目预览" });
    await expect(
      panel.getByText("归档不等于依法擦除", { exact: false }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "申请归档委员会史" }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "申请删除史事" }),
    ).toHaveCount(0);
    await panel.getByRole("combobox", { name: "审定结果" }).click();
    await page.getByRole("option", { name: "通过", exact: true }).click();
    await panel.getByLabel("实际决定或会议记录依据").fill("合成独立归档审定");
    await panel.getByLabel("已实际完成独立审查，并核实上述依据。").check();
    await panel.getByRole("button", { name: "登记审定结果" }).click();
    await expect(
      panel.getByRole("button", { name: "执行已审定归档委员会史" }),
    ).toBeVisible();
    page.once("dialog", (dialog) => {
      expect(dialog.message()).toContain("不等于个人信息擦除");
      return dialog.accept();
    });
    await panel.getByRole("button", { name: "执行已审定归档委员会史" }).click();
    await expect(
      page.getByText("合成委员会史归档候选", { exact: false }),
    ).toHaveCount(0);
    const archived = fixture.db.database
      .prepare(
        "SELECT deleted_at,body,status FROM committee_history WHERE id=99",
      )
      .get();
    expect(archived).toMatchObject({
      body: "合成历史材料",
      status: "published",
    });
    expect(archived.deleted_at).toBeTruthy();
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("真实API合成授权：审核者不能自动发布，正式收录者依据当前审定版本发布", async ({
  browser,
  baseURL,
}, testInfo) => {
  // Synthetic fixture authorization is isolated from the real site's role policy.
  const fixture = await startAdminRecordFixture(0, false, {
    separatedPublicationRoles: ["ExecutiveDeputyChair"],
  });
  fixture.db.database.exec("UPDATE records SET author_id=2 WHERE id=12");
  const contexts = await Promise.all(
    [fixture.tokens[2], fixture.tokens[0]].map(async (token) => {
      const context = await browser.newContext({ baseURL });
      await context.addInitScript(
        (token) => localStorage.setItem("admin_token", token),
        token,
      );
      await context.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const url = new URL(route.request().url());
          await route.fulfill({
            response: await route.fetch({
              url: fixture.url + url.pathname + url.search,
            }),
          });
        },
      );
      return context;
    }),
  );
  try {
    const reviewer = await contexts[0]!.newPage();
    await reviewer.goto("/admin?tab=review");
    await reviewer
      .getByRole("button", { name: "合成待审", exact: true })
      .click();
    await reviewer.getByLabel("审核意见").fill("合成真实独立审定");
    await reviewer.getByLabel("重大争议需经集体审议").check();
    reviewer.once("dialog", (dialog) => dialog.accept());
    await reviewer
      .getByRole("button", { name: "通过审核", exact: true })
      .click();
    await expect(
      reviewer.getByRole("heading", { name: "审核通过 · 待正式收录" }),
    ).toBeVisible();
    await expect(
      reviewer.getByRole("button", { name: "办理正式收录与发布" }),
    ).toHaveCount(0);
    expect(
      fixture.db.database
        .prepare("SELECT status FROM records WHERE id=12")
        .get(),
    ).toMatchObject({ status: "pending_review" });
    expect(
      fixture.db.database
        .prepare(
          "SELECT status FROM record_versions WHERE record_id=12 AND is_original=1",
        )
        .get(),
    ).toMatchObject({ status: "draft" });
    const publisher = await contexts[1]!.newPage();
    await publisher.setViewportSize({ width: 390, height: 844 });
    await publisher.emulateMedia({ colorScheme: "dark" });
    await publisher.goto("/admin?tab=review");
    await publisher
      .getByRole("button", { name: "合成待审", exact: true })
      .click();
    await publisher
      .getByLabel("正式收录决定依据")
      .fill("合成正式授权、集体审议决定");
    await publisher.getByLabel("确认已依法依章完成正式收录手续。").check();
    await publisher.getByLabel("确认委员会已实际完成集体审议。").check();
    await publisher
      .getByRole("button", { name: "办理正式收录与发布" })
      .scrollIntoViewIfNeeded();
    await publisher.screenshot({
      path: testInfo.outputPath("真实收录-移动深色.png"),
    });
    await publisher.getByRole("button", { name: "办理正式收录与发布" }).click();
    await expect(
      publisher.getByRole("button", { name: "合成待审", exact: true }),
    ).toHaveCount(0);
    expect(
      fixture.db.database
        .prepare("SELECT status FROM records WHERE id=12")
        .get(),
    ).toMatchObject({ status: "approved" });
    expect(
      fixture.db.database
        .prepare(
          "SELECT status FROM record_versions WHERE record_id=12 AND is_original=1",
        )
        .get(),
    ).toMatchObject({ status: "published" });
  } finally {
    await Promise.all(
      contexts.map(async (context) => {
        await context.unrouteAll({ behavior: "wait" });
        await context.close();
      }),
    );
    await fixture.close();
  }
});
