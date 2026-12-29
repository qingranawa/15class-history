import { expect, test } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";
import worker from "../../worker/src/index.js";
import { signJWT } from "../../worker/src/utils.js";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const secret = "synthetic-sensitive-admin-only";
const notice = "synthetic-admin-only-v1";
const comments = "/api/record-comments";
const rights = "/api/rights";
const commentBody = "合成待审评论，不含任何真实信息";
const ticketBody = "合成事实说明，仅用于隔离验证";
const reportBody = "SYNTHETIC REPORT CONTENT";

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`真实隔离 API 的权限拒绝、评论、工单及举报工作台 ${viewport.width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(90000);
    const db = new IsolatedD1();
    db.database.exec(
      readFileSync(new URL("../../worker/schema.sql", import.meta.url), "utf8"),
    );
    db.database.exec(`
      INSERT INTO users(id,username,password_hash,role,access_level) VALUES
        (1,'合成管理员','synthetic','ExecutiveDeputyChair',1),
        (2,'合成申请者','synthetic','user',1),
        (3,'合成独立审查员','synthetic','SupervisorGeneral',1),
        (4,'合成未授权人员','synthetic','SupervisorGeneral',1);
      INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251501','SYNTHETIC-ONLY',datetime('now'));
      UPDATE users SET roster_exam_no='0424251501' WHERE id=2;
      INSERT INTO records(id,title,grade,author_id,status,access_level,type,date)
        VALUES(10,'合成公开史事','八上',3,'approved',0,'zhengshi','2026-12-01');
      INSERT INTO record_versions(record_id,name,body,is_original,status,access_level)
        VALUES (10,'原文','合成原文',1,'published',0);
    `);
    const tokens = Object.fromEntries(
      await Promise.all(
        [1, 2, 3, 4].map(async (id) => [
          id,
          await signJWT({ userId: id }, secret),
        ]),
      ),
    );
    const env: Record<string, unknown> = { DB: db, JWT_SECRET: secret };
    const origin = "https://synthetic.example";
    async function call(
      method: string,
      path: string,
      user: number,
      body?: object,
      rev?: number,
    ) {
      const headers = new Headers({
        Authorization: "Bearer " + tokens[user],
        "CF-Connecting-IP": "192.0.2.5",
        "X-Record-Management": "true",
        "Idempotency-Key": randomUUID(),
      });
      if (body) headers.set("Content-Type", "application/json");
      if (rev !== undefined) headers.set("If-Match", '"' + rev + '"');
      return worker.fetch(
        new Request(origin + path, {
          method,
          headers,
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        env,
        {},
      );
    }
    const browserCalls: { method: string; path: string; status: number }[] = [];
    await page.setViewportSize(viewport);
    await page.emulateMedia({
      colorScheme: viewport.width === 390 ? "dark" : "light",
    });
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      tokens[1],
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const headers = new Headers(req.headers());
        headers.set("CF-Connecting-IP", "192.0.2.5");
        const response = await worker.fetch(
          // Preserve the browser's actual origin for the server's CSRF check.
          // This is an in-process Worker call against the isolated D1, not a network request.
          new Request(url.href, {
            method: req.method(),
            headers,
            ...(req.postDataBuffer() ? { body: req.postDataBuffer()! } : {}),
          }),
          env,
          {},
        );
        browserCalls.push({
          method: req.method(),
          path: url.pathname,
          status: response.status,
        });
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      },
    );
    const snapshot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(viewport.width + 1);
      await page.screenshot({
        path: info.outputPath(name + ".png"),
        animations: "disabled",
      });
    };
    const assertVisibleAction = async (
      locator: ReturnType<typeof page.getByRole>,
    ) => {
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box!.height).toBeGreaterThanOrEqual(
        viewport.width === 390 ? 44 : 24,
      );
    };
    try {
      for (const [tab, text, route] of [
        ["comments", "未获评论审议授权", comments + "/admin"],
        ["tickets", "未获事项办理授权", rights + "/admin/cases"],
        ["reports", "未获事项办理授权", rights + "/admin/cases"],
      ]) {
        expect((await call("GET", route!, 1)).status).toBe(403);
        await page.goto("/admin?tab=" + tab);
        await expect(
          page.getByRole("alert").getByRole("heading", { name: text }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: /搜索与筛选/ }).first(),
        ).toBeDisabled();
        await expect(page.getByText(/列表加载失败/)).toHaveCount(0);
        await snapshot(tab + "-403");
      }

      const commentPolicy = {
        notice_version: notice,
        privacy_notice: "仅供合成验证",
        approved_policy_reference: "SYNTHETIC",
        retention_days: 30,
        moderator_user_ids: [1],
        verified_author_user_ids: [],
      };
      Object.assign(env, {
        RECORD_COMMENTS_DATA_KEY: randomBytes(32).toString("hex"),
        RECORD_COMMENTS_POLICY_JSON: JSON.stringify(commentPolicy),
        RECORD_COMMENTS_POLICY_SHA256: digest(JSON.stringify(commentPolicy)),
        RECORD_COMMENTS_POLICY_APPROVED: "true",
        RECORD_COMMENTS_RETENTION_APPROVED: "true",
        RECORD_COMMENTS_ENABLED: "true",
      });
      const comment = await call("POST", comments, 2, {
        record_id: 10,
        text: commentBody,
        consent: true,
        age_confirmed_14_plus: true,
        notice_version: notice,
      });
      expect(comment.status, await comment.clone().text()).toBe(201);
      expect((await call("GET", comments + "/admin", 4)).status).toBe(403);

      const approved = {
        notice_version: notice,
        privacy_notice: "仅供合成验证",
        retention_days: 30,
        allowed_handler_ids: [1, 3],
        conflict_screener_ids: [1],
        approved_policy_reference: "SYNTHETIC",
        anonymous_submission_enabled: true,
        guardian_consent_enabled: false,
        guardian_verifier_ids: [],
      };
      Object.assign(env, {
        RIGHTS_DATA_KEY: randomBytes(32).toString("hex"),
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
        RIGHTS_POLICY_SHA256: digest(JSON.stringify(approved)),
      });
      const configured = await call(
        "PUT",
        rights + "/admin/config",
        1,
        { ...approved, requested_open: true, confirmed_contact: null },
        1,
      );
      expect(configured.status, await configured.clone().text()).toBe(200);
      const base = () => ({
        consent: true,
        age_confirmed_14_plus: true,
        notice_version: notice,
        receipt_token: randomBytes(32).toString("hex"),
        record_id: 10,
      });
      const ticket = await call("POST", rights + "/cases", 2, {
        ...base(),
        type: "record_correction",
        description: ticketBody,
        fields: {
          original_content: "原合成",
          proposed_correction: "新合成",
          correction_reason: "合成原因",
          factual_basis: "合成依据",
        },
      });
      expect(ticket.status, await ticket.clone().text()).toBe(201);
      const ticketId = (await ticket.json()).case_id;
      const report = await call("POST", rights + "/reports", 2, {
        ...base(),
        type: "record_report",
        description: reportBody,
        reported_user_ids: [3],
        fields: { report_category: "other" },
      });
      expect(report.status, await report.clone().text()).toBe(201);
      const reportId = (await report.json()).case_id;
      expect((await call("GET", rights + "/admin/cases", 4)).status).toBe(403);
      expect(
        (await call("GET", rights + "/admin/cases/" + reportId, 3)).status,
      ).toBe(404);
      const screenResponse = await call(
        "GET",
        rights + "/admin/cases/" + reportId,
        1,
      );
      expect(screenResponse.status).toBe(200);
      const screen = await screenResponse.json();
      expect(screen.admin_access).toBe("screen");
      expect(JSON.stringify(screen)).not.toContain(reportBody);
      const businessSnapshot = () =>
        [
          "rights_cases",
          "rights_events",
          "rights_actions",
          "record_comments",
        ].map((table) =>
          db.database
            .prepare("SELECT * FROM " + table + " ORDER BY rowid")
            .all(),
        );
      const before = businessSnapshot();

      await page.goto("/admin?tab=comments");
      await expect(page.getByText(commentBody)).toBeVisible();
      const review = page.getByRole("button", { name: "审核", exact: true });
      await assertVisibleAction(review);
      await snapshot("comments-list");
      await review.click();
      await expect(
        page.getByRole("heading", { name: "评论详情" }),
      ).toBeFocused();
      await expect(page.getByText(commentBody)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "通过并公开" }),
      ).toBeDisabled();
      await snapshot("comments-detail");
      await page.getByRole("button", { name: "返回评论列表" }).click();
      await expect(review).toBeFocused();

      await page.goto("/admin?tab=tickets");
      await expect(
        page.getByRole("cell", { name: ticketId, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("cell", { name: reportId, exact: true }),
      ).toHaveCount(0);
      const handleTicket = page.getByRole("button", {
        name: "办理 " + ticketId,
      });
      await assertVisibleAction(handleTicket);
      await snapshot("tickets-list");
      await handleTicket.click();
      await expect(
        page.getByRole("heading", { name: /工单详情/ }),
      ).toBeFocused();
      await expect(page.getByText(ticketBody)).toBeVisible();
      await snapshot("tickets-detail");

      await page.goto("/admin?tab=reports");
      await expect(
        page.getByRole("cell", { name: reportId, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("cell", { name: ticketId, exact: true }),
      ).toHaveCount(0);
      const handleReport = page.getByRole("button", {
        name: "办理 " + reportId,
      });
      await assertVisibleAction(handleReport);
      await snapshot("reports-list");
      await handleReport.click();
      await expect(
        page.getByRole("heading", { name: /工单详情/ }),
      ).toBeFocused();
      await expect(
        page.getByRole("region", { name: "回避筛查范围" }),
      ).toBeVisible();
      await expect(page.getByText(reportBody)).toHaveCount(0);
      await snapshot("reports-detail");
      // The case-scoped subject lookup is a read-only POST by design (not a workflow mutation).
      expect(browserCalls.filter((call) => call.method !== "GET")).toEqual([
        {
          method: "POST",
          path: "/api/rights/admin/subject-options",
          status: 200,
        },
      ]);
      expect(businessSnapshot()).toEqual(before);
    } finally {
      db.close();
    }
  });
}
