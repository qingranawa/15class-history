import { expect as baseExpect, test } from "@playwright/test";
const expect = baseExpect.configure({ timeout: 15_000 });
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

// These real-browser flows may include multiple dialogs and D1 readbacks on shared runners.
test.describe.configure({ timeout: 90_000 });

test("正式史事普通修订保留原文并申请独立审定", async ({ page }, testInfo) => {
  const fixture = await startAdminRecordFixture();
  const submissions: {
    body: Record<string, unknown>;
    revision?: string;
    key?: string;
  }[] = [];
  const requests: object[] = [];
  let directWrite = false;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (!u.pathname.startsWith("/api/")) return route.continue();
      if (u.pathname.endsWith("/governance")) {
        if (req.method() === "GET")
          return route.fulfill({ json: { items: requests } });
        const body = req.postDataJSON();
        submissions.push({
          body,
          revision: req.headers()["if-match"],
          key: req.headers()["idempotency-key"],
        });
        requests.push({
          id: "7c6e4957-e7d4-48bb-87d1-689bd5405fed",
          operation: "revise",
          status: "pending",
          reason: body.reason,
          changes: body.changes,
          base_revision: Number(req.headers()["if-match"]?.replaceAll('"', "")),
          revision: 1,
          major_dispute: false,
          requester_id: 1,
        });
        return route.fulfill({ json: { success: true } });
      }
      if (/^\/api\/records\/\d+$/.test(u.pathname) && req.method() === "PUT")
        directWrite = true;
      const response = await route.fetch({
        url: fixture.url + u.pathname + u.search,
      });
      await route.fulfill({ response });
    });
    await page.goto("/admin?tab=records");
    await page
      .getByRole("button", { name: "编辑史事：合成已发布史事" })
      .click();
    const editor = page.getByRole("region", { name: "编辑史事" });
    await expect(
      editor.getByText("普通修订须经独立审定", { exact: false }),
    ).toBeVisible();
    await editor.getByLabel("修订理由及依据").fill("合成事实依据");
    await editor.getByLabel("原文正文").fill("合成拟修订正文");
    await editor.getByLabel("修订理由及依据").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("request-mobile-dark.png"),
      fullPage: true,
    });
    await editor
      .getByRole("button", { name: "提交修订申请", exact: true })
      .click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0].body).toMatchObject({
      operation: "revise",
      reason: "合成事实依据",
      major_dispute: false,
      changes: { content: "合成拟修订正文" },
    });
    expect(submissions[0].revision).toBeTruthy();
    expect(submissions[0].key).toBeTruthy();
    expect(directWrite).toBe(false);
    await expect(editor).toHaveCount(0);
    await expect(
      page.getByText(
        "修订申请已提交，尚未改变原文。打开史事详情查看审定进度。",
      ),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "编辑史事：合成已发布史事" })
      .click();
    await expect(editor.getByLabel("原文正文")).toHaveValue("合成正文");
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("审定人员不得自审，独立通过后才可执行精确获准变更", async ({
  page,
}, testInfo) => {
  const fixture = await startAdminRecordFixture();
  const own = {
    id: "7c6e4957-e7d4-48bb-87d1-689bd5405fee",
    operation: "revise",
    status: "pending",
    reason: "合成本人修订",
    changes: { title: "合成本人拟改" },
    base_revision: 0,
    revision: 1,
    major_dispute: false,
    requester_id: 1,
  };
  const reviewed = {
    ...own,
    id: "7c6e4957-e7d4-48bb-87d1-689bd5405fef",
    requester_id: 3,
    reason: "独立合成申请",
    changes: { title: "合成独立审定标题" },
  };
  const writes: {
    url: string;
    method: string;
    body: unknown;
    revision?: string;
    key?: string;
  }[] = [];
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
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
          url.pathname === "/api/records/10/governance" &&
          req.method() === "GET"
        )
          return route.fulfill({ json: { items: [own, reviewed] } });
        if (
          url.pathname.endsWith("/governance/" + reviewed.id + "/review") ||
          (url.pathname === "/api/records/10" && req.method() === "PUT")
        ) {
          writes.push({
            url: url.pathname,
            method: req.method(),
            body: req.postDataJSON(),
            revision: req.headers()["if-match"],
            key: req.headers()["idempotency-key"],
          });
          if (url.pathname.endsWith("/review")) {
            reviewed.status = "approved";
            reviewed.revision = 2;
          } else {
            reviewed.status = "executed";
            reviewed.revision = 3;
          }
          return route.fulfill({ json: { id: reviewed.id, success: true } });
        }
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await page.goto("/admin?tab=records");
    await page
      .getByRole("button", { name: "合成已发布史事", exact: true })
      .click();
    const details = page.getByRole("region", {
      name: "合成已发布史事",
      exact: true,
    });
    const review = details.getByRole("button", { name: "登记审定结果" });
    await expect(review).toHaveCount(1);
    await expect(
      details.getByRole("button", { name: "执行已审定修订原文" }),
    ).toHaveCount(0);
    const decision = details.getByRole("combobox", { name: "审定结果" });
    await decision.click();
    await page.getByRole("option", { name: "通过", exact: true }).click();
    await details
      .getByLabel("实际决定或会议记录依据")
      .fill("合成独立审定会议记录");
    await details.getByLabel("已实际完成独立审查，并核实上述依据。").check();
    await review.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("review-desktop-light.png"),
      fullPage: true,
    });
    await review.click();
    await expect(
      details.getByRole("button", { name: "执行已审定修订原文" }),
    ).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      method: "PUT",
      url: "/api/records/10/governance/" + reviewed.id + "/review",
      revision: '"1"',
      body: {
        action: "approve",
        decision_reference: "合成独立审定会议记录",
        review_confirmed: true,
        collective_confirmed: false,
      },
    });
    page.once("dialog", (dialog) => dialog.accept());
    await details.getByRole("button", { name: "执行已审定修订原文" }).click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toMatchObject({
      method: "PUT",
      url: "/api/records/10",
      revision: '"0"',
      body: { title: "合成独立审定标题", governance_request_id: reviewed.id },
    });
    expect(new Set(writes.map((w) => w.key)).size).toBe(2);
    await expect(
      details.getByRole("heading", { name: "修订原文 · 已执行" }),
    ).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("后续审议绑定实际修订与摘要并记录结果，过期候选不展示", async ({
  page,
}) => {
  const fixture = await startAdminRecordFixture();
  const expired = {
    id: "c18fbd79-415e-418e-9fac-4f4d5405febe",
    operation: "revise",
    status: "stale",
    reason: "合成已过期申请",
    changes: { title: "合成过期候选正文" },
    base_revision: 8,
    revision: 1,
    major_dispute: false,
    requester_id: 3,
  };
  const item = {
    ...expired,
    id: "c18fbd79-415e-418e-9fac-4f4d5405feba",
    status: "follow_up_pending",
    reason: "合成先行修订",
    changes: null,
    base_revision: 0,
    execution_revision: 2,
    execution_sha256: "a".repeat(64),
    reviewer_id: 3,
    follow_up_result: null as string | null,
  };
  const writes: unknown[] = [];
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
          url.pathname === "/api/records/10/governance" &&
          req.method() === "GET"
        )
          return route.fulfill({ json: { items: [expired, item] } });
        if (
          url.pathname.endsWith(item.id + "/follow-up") &&
          req.method() === "PUT"
        ) {
          writes.push({
            body: req.postDataJSON(),
            revision: req.headers()["if-match"],
          });
          item.status = "follow_up_reviewed";
          item.revision = 2;
          item.follow_up_result = "requires_revision";
          return route.fulfill({
            json: { id: item.id, status: item.status, revision: 2 },
          });
        }
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await page.goto("/admin?tab=records");
    await page
      .getByRole("button", { name: "合成已发布史事", exact: true })
      .click();
    const details = page.getByRole("region", {
      name: "合成已发布史事",
      exact: true,
    });
    await expect(
      details.getByText("申请基准已过期，不再展示过期拟改内容；请重新申请。"),
    ).toBeVisible();
    await expect(details.getByText("合成过期候选正文")).toHaveCount(0);
    await expect(
      details.getByRole("button", { name: "登记审定结果" }),
    ).toHaveCount(0);
    await expect(details.getByText(/实际执行修订：2/)).toBeVisible();
    await details.getByRole("combobox", { name: "后续审议结果" }).click();
    await page
      .getByRole("option", { name: "要求进一步修订", exact: true })
      .click();
    await details
      .getByLabel("实际决定或会议记录依据")
      .fill("合成实际集体后审议");
    await details.getByLabel("已实际完成独立审查，并核实上述依据。").check();
    await details.getByLabel("已实际完成委员会集体审议。").check();
    await details.getByRole("button", { name: "登记正式后续审议" }).click();
    await expect(
      details.getByText(/正式后续审议结果：要求进一步修订/),
    ).toBeVisible();
    expect(writes).toEqual([
      {
        revision: '"1"',
        body: {
          outcome: "requires_revision",
          execution_revision: 2,
          execution_sha256: "a".repeat(64),
          decision_reference: "合成实际集体后审议",
          review_confirmed: true,
          collective_confirmed: true,
        },
      },
    ]);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("访问等级页面要求正式审议依据，混合批量不部分执行", async ({ page }) => {
  const fixture = await startAdminRecordFixture();
  const writes: string[] = [];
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
        if (req.method() !== "GET")
          writes.push(req.method() + " " + url.pathname);
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await page.goto("/admin?tab=access");
    await page.getByRole("tab", { name: "史事访问等级" }).click();
    const published = page
      .getByRole("row")
      .filter({ hasText: "合成已发布史事" });
    await published.getByRole("button", { name: "调整" }).click();
    const dialog = page.getByRole("dialog", { name: "调整史事访问等级" });
    await dialog.getByRole("combobox", { name: "目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.4", exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "提交审议申请" }),
    ).toBeDisabled();
    await expect(dialog.getByLabel("申请理由及依据")).toBeVisible();
    page.once("dialog", (confirmation) => confirmation.accept());
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("checkbox", { name: "选择史事 #10" }).check();
    await page.getByRole("checkbox", { name: "选择史事 #11" }).check();
    await page.getByRole("combobox", { name: "批量目标访问等级" }).click();
    await page.getByRole("option", { name: "Lv.4", exact: true }).click();
    await page.getByRole("button", { name: "应用调整" }).click();
    await expect(
      dialog.getByRole("button", { name: "提交审议申请" }),
    ).toBeDisabled();
    await expect(
      dialog.getByText(/扩大正式史事的公开范围必须逐项提交独立审定/),
    ).toBeVisible();
    expect(writes).toEqual([]);
    expect(
      fixture.db.database
        .prepare("SELECT access_level FROM records WHERE id=10")
        .get(),
    ).toMatchObject({ access_level: 5 });
    expect(
      fixture.db.database
        .prepare("SELECT access_level FROM records WHERE id=11")
        .get(),
    ).toMatchObject({ access_level: 0 });
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("阅读版本保护性收紧直接生效，不修改正文及状态", async ({ page }) => {
  const fixture = await startAdminRecordFixture();
  fixture.db.database.exec(
    "INSERT INTO record_versions(id,record_id,name,body,access_level,status,is_original) VALUES (99,10,'合成独立阅读版本','合成版本保护正文',5,'published',0)",
  );
  const writes: unknown[] = [];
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
        if (url.pathname.endsWith("/governance") && req.method() === "GET")
          return route.fulfill({ json: { items: [] } });
        if (
          req.method() === "PUT" &&
          url.pathname === "/api/record-versions/99"
        )
          writes.push(req.postDataJSON());
        const response = await route.fetch({
          url: fixture.url + url.pathname + url.search,
        });
        await route.fulfill({ response });
      },
    );
    await page.goto("/admin?tab=records");
    await page
      .getByRole("button", { name: "合成已发布史事", exact: true })
      .click();
    const version = page.locator("details.editorial-card").filter({
      has: page.locator("summary", { hasText: /^合成独立阅读版本 ·/ }),
    });
    await version.locator("summary").click();
    await version.getByRole("button", { name: "收紧公开范围" }).click();
    await expect(
      version.getByRole("combobox", { name: "更严格的访问等级" }),
    ).toContainText("Lv.6");
    await version.getByLabel("确认仅实施上述保护性限制。").check();
    await version.getByRole("button", { name: "确认收紧公开范围" }).click();
    await expect(version.locator("summary")).toContainText("Lv.6");
    expect(writes).toEqual([{ accessLevel: 6 }]);
    expect(
      fixture.db.database
        .prepare(
          "SELECT body,status,access_level FROM record_versions WHERE id=99",
        )
        .get(),
    ).toMatchObject({
      body: "合成版本保护正文",
      status: "published",
      access_level: 6,
    });
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await fixture.close();
  }
});

test("触屏权限扩展进入统一待审议队列，独立审核不直接改动史事", async ({
  browser,
  baseURL,
}) => {
  const fixture = await startAdminRecordFixture();
  // Synthetic only: the independent reviewer has sufficient content clearance.
  fixture.db.database.exec("UPDATE users SET access_level=5 WHERE id=3");
  const first = await browser.newContext({
    baseURL,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const second = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    for (const [context, index] of [
      [first, 0],
      [second, 2],
    ] as const) {
      await context.addInitScript(
        (token) => localStorage.setItem("admin_token", token),
        fixture.tokens[index],
      );
      await context.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const u = new URL(route.request().url());
          await route.fulfill({
            response: await route.fetch({
              url: fixture.url + u.pathname + u.search,
            }),
          });
        },
      );
    }
    const applicant = await first.newPage();
    await applicant.goto("/admin?tab=access");
    await applicant.getByRole("tab", { name: "史事访问等级" }).tap();
    await applicant
      .getByRole("row")
      .filter({ hasText: "合成已发布史事" })
      .getByRole("button", { name: "调整" })
      .tap();
    const dialog = applicant.getByRole("dialog", { name: "调整史事访问等级" });
    await dialog.getByRole("combobox", { name: "目标访问等级" }).tap();
    await applicant.getByRole("option", { name: "Lv.4", exact: true }).tap();
    await dialog.getByLabel("申请理由及依据").fill("合成公开范围审议依据");
    await dialog.getByRole("button", { name: "提交审议申请" }).tap();
    await expect(applicant.getByText(/已提交.*审议/)).toBeVisible();
    expect(
      fixture.db.database
        .prepare("SELECT access_level FROM records WHERE id=10")
        .get(),
    ).toMatchObject({ access_level: 5 });
    const reviewer = await second.newPage();
    await reviewer.goto("/admin?tab=review");
    const inbox = reviewer.getByRole("region", { name: "治理审议队列" });
    await expect(
      inbox.getByText("合成已发布史事", { exact: true }),
    ).toBeVisible();
    await inbox.getByRole("combobox", { name: "审定结果" }).click();
    await reviewer.getByRole("option", { name: "通过", exact: true }).click();
    await inbox.getByLabel("实际决定或会议记录依据").fill("合成独立审定记录");
    await inbox.getByLabel("已实际完成独立审查，并核实上述依据。").check();
    await inbox.getByRole("button", { name: "登记审定结果" }).click();
    await expect(inbox.getByText(/审定通过.*待执行/)).toBeVisible();
    expect(
      fixture.db.database
        .prepare("SELECT access_level FROM records WHERE id=10")
        .get(),
    ).toMatchObject({ access_level: 5 });
  } finally {
    await first.close();
    await second.close();
    await fixture.close();
  }
});
