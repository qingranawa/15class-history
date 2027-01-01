import { expect, test, type BrowserContext } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { selectSharedOption } from "./helpers/select";

// All API calls are routed to isolated, in-process synthetic D1 and the real
// Worker or Pages entry point. No production host, account or record is used.
for (const target of ["Worker", "Pages"] as const) {
  test(`${target}: own submissions remain read-only in administration and independently processed`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const { IsolatedD1 } = await import("../../tests/helpers/d1-adapter.mjs");
    const { signJWT } = await import("../../worker/src/utils.js");
    const worker =
      target === "Worker"
        ? (await import("../../worker/src/index.js")).default
        : undefined;
    const pages =
      target === "Pages"
        ? await import("../../functions/api/[[path]].js")
        : undefined;
    const db = new IsolatedD1();
    const contexts: BrowserContext[] = [];
    const origin = "https://synthetic.example";
    const secret = "synthetic-ownership-contract-only";
    try {
      db.database.exec(
        await readFile(
          new URL("../../worker/schema.sql", import.meta.url),
          "utf8",
        ),
      );
      const insert = db.database.prepare(
        "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
      );
      for (const [id, role] of [
        [1, "Chairperson"],
        [2, "user"],
        [3, "SupervisorGeneral"],
        [4, "ExecutiveDeputyChair"],
        [5, "SupervisorGeneral"],
      ] as const)
        insert.run(id, `synthetic-staff-${id}`, "synthetic", role);
      const approved = {
        notice_version: "synthetic-visibility-v1",
        privacy_notice: "synthetic approved notice",
        retention_days: 30,
        allowed_handler_ids: [1, 3, 4],
        conflict_screener_ids: [3],
        approved_policy_reference: "synthetic approval",
        anonymous_submission_enabled: false,
        guardian_consent_enabled: false,
        guardian_verifier_ids: [],
      };
      const env = {
        DB: db,
        JWT_SECRET: secret,
        RIGHTS_DATA_KEY: randomBytes(32).toString("hex"),
        RIGHTS_ACCEPTANCE_ENABLED: "true",
        RIGHTS_PRIVACY_APPROVED: "true",
        RIGHTS_RECUSAL_POLICY_APPROVED: "true",
        RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
        RIGHTS_POLICY_SHA256: createHash("sha256")
          .update(JSON.stringify(approved))
          .digest("hex"),
      };
      const tokens = new Map<number, string>();
      for (const id of [1, 2, 3, 4, 5])
        tokens.set(id, await signJWT({ userId: id }, secret));
      async function run(request: Request) {
        return worker
          ? worker.fetch(request, env, {})
          : pages!.onRequest({
              request,
              env,
              params: {
                path: new URL(request.url).pathname.slice(5).split("/"),
              },
              waitUntil() {},
            });
      }
      const configured = await run(
        new Request(origin + "/api/rights/admin/config", {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${tokens.get(1)}`,
            "Content-Type": "application/json",
            "If-Match": '"1"',
            "Idempotency-Key": randomUUID(),
          },
          body: JSON.stringify({
            ...approved,
            requested_open: true,
            confirmed_contact: null,
          }),
        }),
      );
      expect(configured.status).toBe(200);
      async function session(id: number, width: number) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
        });
        contexts.push(context);
        await context.addInitScript((token) => {
          localStorage.setItem("site_token", token);
          localStorage.setItem("admin_token", token);
        }, tokens.get(id)!);
        context.setDefaultTimeout(12000);
        await context.route(
          (url) => url.pathname.startsWith("/api/"),
          async (route) => {
            const req = route.request(),
              url = new URL(req.url());
            const headers = new Headers({
              "CF-Connecting-IP": "192.0.2.5",
              "X-Record-Management": "true",
            });
            for (const [name, value] of Object.entries(req.headers()))
              if (
                [
                  "authorization",
                  "content-type",
                  "if-match",
                  "idempotency-key",
                ].includes(name)
              )
                headers.set(name, value);
            if (req.method() !== "GET") headers.set("Origin", origin);
            const body = req.postData();
            const response = await run(
              new Request(origin + url.pathname + url.search, {
                method: req.method(),
                headers,
                ...(body === null ? {} : { body }),
              }),
            );
            await route.fulfill({
              status: response.status,
              contentType:
                response.headers.get("Content-Type") ?? "application/json",
              body: Buffer.from(await response.arrayBuffer()),
            });
          },
        );
        return context.newPage();
      }
      const reporter = await session(4, 390);
      await reporter.goto(baseURL + "/rights/ticket/access");
      await reporter.getByRole("button", { name: "本人已满14周岁" }).click();
      await reporter
        .getByLabel("查阅或核查范围（选填）")
        .fill("synthetic ordinary request");
      await reporter.getByLabel("已阅读个人信息处理说明").check();
      await reporter
        .getByRole("button", { name: "提交工单", exact: true })
        .click();
      await expect(
        reporter.getByRole("heading", { name: "工单已登记" }),
      ).toBeVisible();
      await reporter.goto(baseURL + "/rights/report?type=staff_report");
      await reporter.getByRole("button", { name: "本人已满14周岁" }).click();
      await selectSharedOption(
        reporter.getByRole("combobox", { name: "举报分类 *", exact: true }),
        "charter_violation",
      );
      await reporter
        .getByLabel("涉嫌违规的具体事实（选填）")
        .fill("synthetic staff report");
      await reporter.getByLabel("已阅读个人信息处理说明").check();
      await reporter.getByRole("button", { name: "提交监督工单" }).click();
      await expect(
        reporter.getByRole("heading", { name: "工单已登记" }),
      ).toBeVisible();
      const rows = db.database
        .prepare("SELECT case_id,type FROM rights_cases ORDER BY type")
        .all() as { case_id: string; type: string }[];
      expect(rows).toHaveLength(2);
      const ordinary = rows.find((x) => x.type === "record_access")!.case_id;
      const report = rows.find((x) => x.type === "staff_report")!.case_id;
      for (const [tab, id] of [
        ["tickets", ordinary],
        ["reports", report],
      ] as const) {
        await reporter.goto(baseURL + `/admin?tab=${tab}`);
        const own = reporter.getByRole("region", {
          name: "本人提交的事项（只读）",
        });
        await expect(own.getByText(id, { exact: true })).toBeVisible();
        await expect(own.getByText("待受理", { exact: true })).toBeVisible();
        await expect(
          own.getByRole("link", { name: "查看本人进度" }),
        ).toHaveAttribute("href", `/account?tab=tickets&ticket=${id}`);
        await expect(
          reporter.getByRole("button", { name: `办理 ${id}` }),
        ).toHaveCount(0);
        await expect(
          own.getByRole("button", { name: /办理|审批|编辑/ }),
        ).toHaveCount(0);
        expect(
          await reporter.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const recused = await run(
          new Request(origin + `/api/rights/admin/cases/${id}`, {
            headers: { Authorization: `Bearer ${tokens.get(4)}` },
          }),
        );
        expect(recused.status).toBe(404);
      }
      const handler = await session(3, 1440);
      for (const [tab, id] of [
        ["tickets", ordinary],
        ["reports", report],
      ] as const) {
        await handler.goto(baseURL + `/admin?tab=${tab}`);
        await handler.getByRole("button", { name: `办理 ${id}` }).click();
        if (tab === "reports") {
          await handler
            .getByRole("button", { name: "核验举报对象与回避", exact: true })
            .click();
          await handler.getByLabel("查询完整账号名").fill("synthetic-staff-5");
          await handler
            .getByRole("button", { name: "查询账号", exact: true })
            .click();
          await handler
            .getByRole("button", { name: /synthetic-staff-5/ })
            .click();
          await handler
            .getByLabel("核验举报对象的依据")
            .fill("synthetic independent verification");
          await handler.getByRole("button", { name: "提交办理操作" }).click();
          await expect(
            handler.getByText("操作已登记并重新核验。", { exact: true }),
          ).toBeVisible();
        }
        for (const operation of [
          "受理登记",
          "记录核查情况",
          "形成处理决定",
          "反馈处理结果",
          "工单办结",
        ]) {
          await handler
            .getByRole("button", { name: operation, exact: true })
            .click();
          if (operation === "记录核查情况" || operation === "形成处理决定")
            await handler
              .getByLabel(/内部办理意见/)
              .fill("synthetic independent review");
          if (operation === "形成处理决定")
            await handler
              .getByLabel("正式处理决定依据")
              .fill("synthetic approved outcome");
          if (operation === "反馈处理结果")
            await handler
              .getByLabel(/向申请人公开的反馈/)
              .fill("synthetic public outcome");
          await handler.getByRole("button", { name: "提交办理操作" }).click();
          if (operation === "工单办结")
            await expect(
              handler.locator(".rights-case-workbench .rights-status"),
            ).toHaveText("已办结");
          else
            await expect(
              handler.getByText("操作已登记并重新核验。", { exact: true }),
            ).toBeVisible();
        }
        await expect(
          handler.locator(".rights-case-workbench .rights-status"),
        ).toHaveText("已办结");
      }
      for (const [tab, id] of [
        ["tickets", ordinary],
        ["reports", report],
      ] as const) {
        await reporter.goto(baseURL + `/admin?tab=${tab}`);
        const own = reporter.getByRole("region", {
          name: "本人提交的事项（只读）",
        });
        await expect(own.getByText(id, { exact: true })).toBeVisible();
        await expect(own.getByText("已办结", { exact: true })).toBeVisible();
        await own.getByRole("link", { name: "查看本人进度" }).click();
        await expect(
          reporter
            .getByRole("definition")
            .filter({ hasText: "synthetic public outcome" }),
        ).toBeVisible();
        await expect(
          reporter.getByText("synthetic independent review", { exact: true }),
        ).toHaveCount(0);
      }
      const other = await session(2, 390);
      await other.goto(baseURL + `/account?tab=tickets&ticket=${report}`);
      const unrelated = await run(
        new Request(origin + `/api/rights/cases/${report}`, {
          headers: { Authorization: `Bearer ${tokens.get(2)}` },
        }),
      );
      expect(unrelated.status).toBe(404);
      await expect(
        other.getByText("synthetic public outcome", { exact: true }),
      ).toHaveCount(0);
    } finally {
      await Promise.all(contexts.map((x) => x.close()));
      db.close();
    }
  });
}
