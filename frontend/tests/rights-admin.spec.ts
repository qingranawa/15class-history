import { expect, test } from "@playwright/test";

const caseId = "QR-synthetic-only";
const row = {
  case_id: caseId,
  type: "record_correction",
  status: "pending",
  record_id: 42,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  assigned_to: null,
  revision: 1,
};
const initial = {
  ...row,
  related_matter: "合成关联事项",
  description: "合成事实说明",
  requested_action: "合成诉求",
  fields: { original_content: "旧合成正文", proposed_correction: "新合成正文" },
  contact: null,
  subject_user_id: null,
  applicant_user_id: null,
  internal_note: null,
  feedback: null,
  timeline: [
    { status: "pending", created_at: row.created_at, message: "申请登记" },
  ],
  attachments: [],
  audit: [],
  allowed_actions: ["accept"],
  execution: {
    required: false,
    verified: false,
    record_id: 42,
    record_revision: null,
    action: null,
  },
};
const admin = {
  id: 1,
  username: "合成负责人",
  role: "Chairperson",
  accessLevel: 5,
  rosterVerified: false,
};
test("rights admin uses actual stats, scoped detail, allowed actions and read-back", async ({
  page,
}, testInfo) => {
  let data: Record<string, unknown> = { ...initial };
  const writes: Record<string, unknown>[] = [];
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-rights-only"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url()),
        method = route.request().method();
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: admin });
      if (url.pathname === "/api/rights/admin/cases")
        return route.fulfill({
          json: {
            items: [data],
            total: 1,
            page: 1,
            page_size: 20,
            statistics: {
              pending: data.status === "pending" ? 1 : 0,
              processing: data.status === "processing" ? 1 : 0,
              feedback: 0,
              closed: 0,
            },
          },
        });
      if (
        url.pathname === `/api/rights/admin/cases/${caseId}` &&
        method === "GET"
      )
        return route.fulfill({ json: data });
      if (
        url.pathname === `/api/rights/admin/cases/${caseId}/action` &&
        method === "PUT"
      ) {
        expect(route.request().headers()["if-match"]).toBe(
          `"${data.revision}"`,
        );
        expect(route.request().headers()["idempotency-key"]).toMatch(
          /^[a-f0-9-]{36}$/i,
        );
        const body = route.request().postDataJSON();
        writes.push(body);
        if (body.action === "accept")
          data = {
            ...data,
            status: "processing",
            revision: 2,
            allowed_actions: ["process", "feedback"],
          };
        if (body.action === "feedback")
          data = {
            ...data,
            status: "feedback",
            revision: 3,
            feedback: body.public_message,
            internal_note: body.internal_note,
            allowed_actions: [],
          };
        return route.fulfill({ json: data });
      }
      if (url.pathname === "/api/records/42")
        return route.fulfill({
          json: { id: 42, title: "合成史事", revision: 7 },
        });
      if (url.pathname === "/api/records/42/versions")
        return route.fulfill({
          json: [
            {
              id: 7,
              record_id: 42,
              revision: 1,
              name: "原合成版本",
              status: "published",
            },
          ],
        });
      return route.fulfill({ json: [] });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin?tab=rights");
  await expect(
    page.getByRole("heading", { name: "工单管理", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".rights-metric").first()).toHaveText("待受理1");
  const searchButton = page.getByRole("button", { name: "事项搜索与筛选" });
  await searchButton.click();
  const caseSearch = page.getByRole("searchbox", {
    name: "搜索事项编号",
    exact: true,
  });
  await expect(caseSearch).toBeFocused();
  await caseSearch.fill("不应作为个人资料搜索");
  await page.getByRole("button", { name: "应用搜索" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "仅支持 QR-" }),
  ).toBeVisible();
  await caseSearch.fill("QR-ab");
  const searched = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === "/api/rights/admin/cases" &&
      new URL(request.url()).searchParams.get("search") === "QR-ab",
  );
  await caseSearch.press("Enter");
  await searched;
  await expect(
    page.getByRole("button", { name: "移除条件：搜索事项编号" }),
  ).toContainText("QR-ab");
  await page.getByRole("button", { name: "移除条件：搜索事项编号" }).click();
  expect(writes).toHaveLength(0);

  await page.screenshot({
    path: testInfo.outputPath("rights-admin-dashboard-light.png"),
  });
  await page.getByRole("button", { name: `办理 ${caseId}` }).click();
  const dialog = page.getByRole("region", { name: /工单详情/ });
  await expect(dialog.getByText("合成事实说明", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: /工单详情/ })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(dialog.locator(".rights-workbench-columns")).toHaveCSS(
    "display",
    "grid",
  );
  await expect(
    dialog.getByText(/合成史事 · 史事 #42 · 当前修订 7/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "受理登记", exact: true }).click();
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("操作已登记并重新核验。")).toBeVisible();
  expect(writes[0]).toEqual({ action: "accept" });
  await dialog
    .getByRole("button", { name: "反馈处理结果", exact: true })
    .click();
  await dialog.getByLabel(/内部办理意见/).fill("内部合成记录");
  await dialog.getByLabel(/向申请人公开的反馈/).fill("公开合成反馈");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("操作已登记并重新核验。")).toBeVisible();
  expect(writes[1]).toEqual({
    action: "feedback",
    internal_note: "内部合成记录",
    public_message: "公开合成反馈",
  });
  await expect(dialog.getByText("公开合成反馈", { exact: true })).toBeVisible();
  await expect(dialog.getByText("内部合成记录", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("rights-admin-detail-light.png"),
  });
  let spurious = 0;
  const rejectUnexpected = async (
    prompt: import("@playwright/test").Dialog,
  ) => {
    spurious++;
    await prompt.dismiss();
  };
  page.on("dialog", rejectUnexpected);
  await dialog.getByRole("button", { name: "返回事项列表" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `办理 ${caseId}` }),
  ).toBeFocused();
  await page
    .getByRole("navigation", { name: "管理栏目" })
    .getByRole("link", { name: "监督举报" })
    .click();
  await expect(page).toHaveURL(/tab=reports/);
  expect(spurious).toBe(0);
  page.off("dialog", rejectUnexpected);
});

test("rights admin fails closed on denied detail and unverified execution", async ({
  page,
}, testInfo) => {
  let writes = 0;
  const deniedRow = { ...row, case_id: "QR-denied-only", type: "staff_report" };
  const stillPending = {
    ...initial,
    status: "execution",
    allowed_actions: ["verify_execution", "close"],
    execution: {
      required: true,
      verified: false,
      record_id: 42,
      record_revision: 6,
      action: "correction",
    },
  };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-rights-denied"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: admin });
      if (url.pathname === "/api/rights/admin/cases")
        return route.fulfill({
          json: {
            items:
              url.searchParams.get("category") === "report"
                ? [deniedRow]
                : [stillPending],
            total: 1,
            page: 1,
            page_size: 20,
            statistics: { pending: 1, processing: 1, feedback: 0, closed: 0 },
          },
        });
      if (url.pathname === "/api/rights/admin/cases/QR-denied-only")
        return route.fulfill({ status: 403, json: { error: "合成回避拒绝" } });
      if (url.pathname === `/api/rights/admin/cases/${caseId}`)
        return route.fulfill({ json: stillPending });
      if (url.pathname.endsWith("/action")) {
        writes++;
        return route.fulfill({
          status: 409,
          json: { error: "未核验实际史事变更", currentRevision: 1 },
        });
      }
      if (url.pathname === "/api/records/42")
        return route.fulfill({
          json: { id: 42, title: "合成史事", revision: 7 },
        });
      if (url.pathname === "/api/records/42/versions")
        return route.fulfill({ json: [] });
      return route.fulfill({ json: [] });
    },
  );
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/admin?tab=rights");
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await expect(
    page.getByRole("heading", { name: "工单管理", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("rights-admin-dashboard-mobile-dark.png"),
  });
  await expect(
    page.getByRole("button", { name: "办理 QR-denied-only" }),
  ).toHaveCount(0);
  await page.goto("/admin?tab=reports");
  await expect(
    page.getByRole("heading", { name: "监督举报", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `办理 ${caseId}` }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "办理 QR-denied-only" }).click();
  const denied = page.getByRole("region", { name: /QR-denied-only/ });
  await expect(denied.getByText("无法读取此事项")).toBeVisible();
  await expect(
    denied.getByRole("button", { name: "提交办理操作" }),
  ).toHaveCount(0);
  await denied.getByRole("button", { name: "返回事项列表" }).click();
  await page.goto("/admin?tab=tickets");
  await page.getByRole("button", { name: `办理 ${caseId}` }).click();
  const dialog = page.getByRole("region", { name: /工单详情/ });
  await expect(dialog.getByText(/服务器执行核验：尚未核验/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "工单办结", exact: true }),
  ).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "核验执行结果", exact: true })
    .click();
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByText(/服务器执行核验：尚未核验/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "提交办理操作" }),
  ).toBeDisabled();
  expect(writes).toBe(1);
  await page.screenshot({
    path: testInfo.outputPath("rights-admin-unverified-mobile-dark.png"),
  });
});

test("only explicitly permitted rejection and reopen actions use reason/remedy with revision", async ({
  page,
}) => {
  let data: Record<string, unknown> = {
    ...initial,
    allowed_actions: ["reject"],
  };
  const writes: Record<string, unknown>[] = [];
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-ticket-lifecycle"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: admin });
      if (url.pathname === "/api/rights/admin/cases") {
        expect(url.searchParams.get("category")).toBe("non_report");
        return route.fulfill({
          json: {
            items: [data],
            total: 1,
            page: 1,
            page_size: 20,
            statistics: { pending: 1, processing: 0, feedback: 0, closed: 0 },
          },
        });
      }
      if (url.pathname === `/api/rights/admin/cases/${caseId}`)
        return route.fulfill({ json: data });
      if (
        url.pathname.endsWith("/action") &&
        route.request().method() === "PUT"
      ) {
        expect(route.request().headers()["if-match"]).toBe(
          `"${data.revision}"`,
        );
        expect(route.request().headers()["idempotency-key"]).toMatch(
          /^[a-f0-9-]{36}$/i,
        );
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (payload.action === "reject")
          data = {
            ...data,
            status: "closed",
            disposition: "not_accepted",
            display_status: "not_accepted",
            revision: 2,
            feedback: payload.public_message,
            remedy_guidance: payload.remedy_guidance,
            allowed_actions: ["reopen"],
          };
        if (payload.action === "reopen")
          data = {
            ...data,
            status: "pending",
            disposition: null,
            display_status: "pending",
            revision: 3,
            feedback: payload.public_message,
            allowed_actions: [],
          };
        return route.fulfill({ json: data });
      }
      if (url.pathname === "/api/records/42")
        return route.fulfill({ json: { id: 42, title: "合成", revision: 7 } });
      return route.fulfill({ json: [] });
    },
  );
  await page.goto("/admin?tab=tickets");
  await page.getByRole("button", { name: `办理 ${caseId}` }).click();
  const dialog = page.getByRole("region", { name: /工单详情/ });
  await dialog.getByRole("button", { name: "不予受理", exact: true }).click();
  await dialog.getByLabel("正式决定依据").fill("合成依据");
  await dialog.getByLabel("适用救济途径").fill("合成申诉渠道");
  await dialog.getByLabel("不予受理具体理由（向申请人公开）").fill("合成理由");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(dialog.getByText("不予受理决定")).toBeVisible();
  expect(writes[0]).toEqual({
    action: "reject",
    decision_reference: "合成依据",
    remedy_guidance: "合成申诉渠道",
    public_message: "合成理由",
  });
  await dialog.getByRole("button", { name: "重新开启", exact: true }).click();
  await dialog.getByLabel("正式决定依据").fill("合成重开依据");
  await dialog
    .getByLabel("向申请人公开的反馈（独立填写）")
    .fill("合成重开说明");
  await dialog.getByRole("button", { name: "提交办理操作" }).click();
  await expect(
    dialog.getByText(
      "当前没有服务端核准的办理操作。权限、回避及执行状态由服务端决定。",
    ),
  ).toBeVisible();
  expect(writes[1]).toEqual({
    action: "reopen",
    decision_reference: "合成重开依据",
    public_message: "合成重开说明",
  });
});

test("rights handler retains an unconfirmed draft and blocks navigation during actual read-back", async ({
  page,
}) => {
  test.setTimeout(60_000);
  let data: Record<string, unknown> = {
    ...initial,
    allowed_actions: ["process"],
  };
  let writeCount = 0,
    failWrite = true,
    failReadback = false;
  let readStarted!: () => void;
  let onReadStarted = new Promise<void>((r) => {
    readStarted = r;
  });
  let releaseRead!: () => void;
  let deferredRead = new Promise<void>((r) => {
    releaseRead = r;
  });
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-save-state-only"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: admin });
      if (url.pathname === "/api/rights/admin/cases")
        return route.fulfill({
          json: {
            items: [data],
            total: 1,
            page: 1,
            page_size: 20,
            statistics: { pending: 1, processing: 1, feedback: 0, closed: 0 },
          },
        });
      if (url.pathname === `/api/rights/admin/cases/${caseId}`) {
        if (failReadback) {
          readStarted();
          await deferredRead;
          return route.fulfill({
            status: 503,
            json: { error: "synthetic readback unavailable" },
          });
        }
        return route.fulfill({ json: data });
      }
      if (url.pathname === `/api/rights/admin/cases/${caseId}/action`) {
        writeCount++;
        if (failWrite)
          return route.fulfill({
            status: 503,
            json: { error: "synthetic write failure" },
          });
        data = {
          ...data,
          revision: 2,
          status: "processing",
          internal_note: "合成保存草稿",
          allowed_actions: ["process"],
        };
        failReadback = true;
        return route.fulfill({ json: data });
      }
      return route.fulfill({ json: [] });
    },
  );
  await page.goto("/admin?tab=tickets");
  await page.getByRole("button", { name: `办理 ${caseId}` }).click();
  const detail = page.getByRole("region", { name: /工单详情/ });
  await detail
    .getByRole("button", { name: "记录核查情况", exact: true })
    .click();
  const field = detail.getByLabel(/内部办理意见/);
  await field.fill("合成保存草稿");
  await detail.getByRole("button", { name: "提交办理操作" }).click();
  await expect(detail.getByRole("alert")).toBeVisible();
  expect(writeCount).toBe(1);
  await expect(field).toHaveValue("合成保存草稿");
  page.once("dialog", (prompt) => prompt.dismiss());
  await detail.getByRole("button", { name: "返回事项列表" }).click();
  await expect(field).toHaveValue("合成保存草稿");
  failWrite = false;
  await detail.getByRole("button", { name: "重新读取事项" }).click();
  await expect(
    detail.getByRole("button", { name: "提交办理操作" }),
  ).toBeEnabled();
  await detail.getByRole("button", { name: "提交办理操作" }).click();
  await onReadStarted;
  const backWhilePending = detail.getByRole("button", { name: "返回事项列表" });
  await expect(backWhilePending).toBeDisabled();
  // Even a programmatic activation cannot discard the pending transaction.
  await backWhilePending.evaluate((button: HTMLButtonElement) =>
    button.click(),
  );
  await expect(detail).toBeVisible();
  releaseRead();
  await expect(
    detail.getByRole("heading", { name: "无法读取此事项" }),
  ).toBeVisible();
  await expect(
    detail.getByText("合成保存草稿", { exact: true }),
  ).not.toBeVisible();
  failReadback = false;
  await detail.getByRole("button", { name: "重试" }).click();
  await expect(field).toHaveValue("合成保存草稿");
  page.once("dialog", (prompt) => prompt.dismiss());
  await detail.getByRole("button", { name: "返回事项列表" }).click();
  await expect(detail).toBeVisible();
  page.once("dialog", (prompt) => prompt.accept());
  await detail.getByRole("button", { name: "返回事项列表" }).click();
  await expect(detail).toHaveCount(0);
  expect(writeCount).toBe(2);
});

test("independent supervision workbench provides exact authorized recusal and assignee selection in both themes", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const reportId = "QR-00000000000000000000000000000001";
  const account = (
    id: number,
    username: string,
    role: string,
    active = true,
  ) => ({ id, username, role, active });
  const prior = account(10, "synthetic-required", "Reviewer", false),
    candidate = account(11, "synthetic-selected", "Reviewer");
  const handler = {
    id: 12,
    username: "synthetic-handler",
    role: "SupervisorGeneral",
  };
  let screened = true,
    assigned = false,
    revision = 1,
    lookups: unknown[] = [],
    writes: unknown[] = [];
  const base = {
    ...row,
    case_id: reportId,
    type: "staff_report",
    record_id: null,
    revision: 1,
  };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-recusal-workbench"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/auth/me")
        return route.fulfill({ json: admin });
      if (url.pathname === "/api/rights/admin/cases")
        return route.fulfill({
          json: {
            items: [{ ...base, revision }],
            total: 1,
            page: 1,
            page_size: 20,
            statistics: { pending: 1, processing: 0, feedback: 0, closed: 0 },
          },
        });
      if (url.pathname === `/api/rights/admin/cases/${reportId}`)
        return route.fulfill({
          json: screened
            ? {
                ...base,
                revision,
                admin_access: "screen",
                fields: { report_category: "other" },
                subject_resolution_mode: "multiple",
                conflict_user_ids: [10],
                allowed_actions: ["resolve_subject"],
                attachments: [],
                timeline: [],
                audit: [],
                execution: {
                  required: false,
                  verified: false,
                  action: null,
                  record_id: null,
                  record_revision: null,
                },
              }
            : {
                ...initial,
                ...base,
                revision,
                admin_access: "full",
                description: "合成举报正式正文",
                assigned_to: assigned ? 12 : null,
                assigned_handler: assigned ? handler : null,
                allowed_actions: assigned ? ["accept"] : ["assign", "accept"],
              },
        });
      if (url.pathname === "/api/rights/admin/subject-options") {
        expect(route.request().method()).toBe("POST");
        const body = route.request().postDataJSON();
        lookups.push(body);
        expect(url.search).toBe("");
        expect(body.case_id).toBe(reportId);
        return route.fulfill({
          json: {
            required_ids: [10],
            required: [prior],
            matches: body.username === candidate.username ? [candidate] : [],
          },
        });
      }
      if (url.pathname === "/api/rights/admin/assignees")
        return route.fulfill({ json: { items: [handler] } });
      if (url.pathname === `/api/rights/admin/cases/${reportId}/action`) {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        expect(route.request().headers()["if-match"]).toBe(`"${revision}"`);
        revision++;
        if (payload.action === "resolve_subject") screened = false;
        else if (payload.action === "assign") assigned = true;
        return route.fulfill({ json: {} });
      }
      return route.fulfill({ json: [] });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin?tab=reports");
  await page.getByRole("button", { name: `办理 ${reportId}` }).click();
  const detail = page.getByRole("region", { name: /工单详情/ });
  await expect(detail.getByText(/当前只获准核验回避对象/)).toBeVisible();
  await expect(detail.getByRole("heading", { name: "申请内容" })).toHaveCount(
    0,
  );
  await expect(
    detail.getByRole("heading", { name: "内部操作记录" }),
  ).toHaveCount(0);
  await expect(
    detail.getByRole("heading", { name: "关联史事与执行状态" }),
  ).toHaveCount(0);
  await expect(detail.getByLabel(/关联账号编号|被举报账号编号/)).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "提交办理操作" }),
  ).toBeDisabled();
  await detail.getByRole("button", { name: /synthetic-required/ }).click();
  const search = detail.getByLabel("查询完整账号名");
  await search.fill("synthetic-select");
  await search.press("Enter");
  await expect(
    detail.getByText("未找到完全匹配且可核验的账号。"),
  ).toBeVisible();
  await search.fill(candidate.username);
  await detail.getByRole("button", { name: "查询账号" }).click();
  await detail.getByRole("button", { name: /synthetic-selected/ }).click();
  await detail.getByLabel("核验举报对象的依据").fill("合成独立核验依据");
  expect(lookups).toEqual([
    { case_id: reportId },
    { case_id: reportId, username: "synthetic-select" },
    { case_id: reportId, username: candidate.username },
  ]);
  for (const width of [1440, 390])
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      const geometry = await detail.evaluate((element) => {
        const columns = element.querySelector(".rights-workbench-columns")!;
        return {
          scroll: element.scrollWidth,
          client: element.clientWidth,
          tracks:
            getComputedStyle(columns).gridTemplateColumns.split(" ").length,
        };
      });
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
      expect(geometry.tracks).toBe(width === 1440 ? 2 : 1);
      await detail.screenshot({
        path: testInfo.outputPath(`recusal-${width}-${colorScheme}.png`),
      });
    }
  await detail.getByRole("button", { name: "提交办理操作" }).click();
  await expect(detail.getByText("合成举报正式正文")).toBeVisible();
  expect(writes[0]).toEqual({
    action: "resolve_subject",
    subject_user_ids: [10, 11],
    decision_reference: "合成独立核验依据",
  });
  await detail
    .getByRole("button", { name: "分派办理人员", exact: true })
    .click();
  await detail.getByLabel("搜索办理人员").fill("无匹配候选");
  await expect(detail.getByText("没有符合条件的获准办理人员。")).toBeVisible();
  await detail.getByLabel("搜索办理人员").fill("synthetic-handler");
  await detail.getByRole("button", { name: /synthetic-handler/ }).click();
  await detail.getByRole("button", { name: "提交办理操作" }).click();
  await expect(detail.getByText(/办理人员：synthetic-handler/)).toBeVisible();
  expect(writes[1]).toEqual({ action: "assign", assignee_id: 12 });
  await detail.getByRole("button", { name: "返回事项列表" }).click();
  await expect(detail).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `办理 ${reportId}` }),
  ).toBeFocused();
});
