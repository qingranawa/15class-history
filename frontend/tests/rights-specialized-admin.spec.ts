import { expect, test } from "@playwright/test";

const variants = [
  ["access", "record_access", "本人史事查询与核查", "scope", "查询及核验范围"],
  [
    "objection",
    "record_objection",
    "史事异议审查",
    "disputed_content",
    "争议定位",
  ],
  [
    "correction",
    "record_correction",
    "事实更正审查",
    "correction_reason",
    "更正理由及证据",
  ],
  ["anonymize", "privacy", "匿名与个人信息保护", "suggested_alias", "申请措施"],
  ["restrict", "privacy", "限制公开范围", "urgent_risk", "范围与紧急保护"],
  [
    "delete",
    "record_deletion",
    "删除申请审查",
    "deletion_detail",
    "删除对象与依据",
  ],
  [
    "review",
    "appeal",
    "原工单结果复核",
    "decision_objection",
    "原事项与复核依据",
  ],
  [
    "withdraw-consent",
    "other_rights",
    "撤回同意办理",
    "withdrawal_scope",
    "同意事项与身份核验",
  ],
] as const;
const rows = variants.map(([kind, type, , field], index) => {
  const fields: Record<string, string> = { [field]: "合成专属材料-" + kind };
  if (kind === "correction") {
    fields.original_content = "申请人合成引文";
    fields.proposed_correction = "申请人合成建议";
  }
  return {
    case_id: "QR-specialized-" + index,
    type,
    form_kind: kind,
    status: "pending",
    record_id: kind === "correction" ? 42 : null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    revision: 1,
    assigned_to: null,
    fields,
    contact: null,
    description: "合成陈述",
    requested_action: "合成诉求",
    audit: [],
    timeline: [],
    attachments: [],
    allowed_actions: ["accept"],
    execution: {
      required: false,
      verified: false,
      action: null,
      record_id: kind === "correction" ? 42 : null,
      record_revision: null,
    },
  };
});
for (const width of [1440, 390]) {
  test(`eight specialized backstage workbenches preserve typed materials and server actions at ${width}px`, async ({
    page,
  }, testInfo) => {
    // One scenario deliberately opens eight independent workbenches and captures screenshots.
    // Extend total budget only; keep every per-locator timeout and safety assertion.
    test.setTimeout(90_000);
    let mutations = 0;
    await page.addInitScript(() =>
      localStorage.setItem("admin_token", "synthetic-specialized-rights"),
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/auth/me")
          return route.fulfill({
            json: {
              id: 1,
              username: "合成负责人",
              role: "Chairperson",
              accessLevel: 5,
              rosterVerified: false,
            },
          });
        if (url.pathname === "/api/rights/admin/cases") {
          const formKind = url.searchParams.get("form_kind");
          const items = rows.filter(
            (row) => !formKind || row.form_kind === formKind,
          );
          return route.fulfill({
            json: {
              items,
              total: items.length,
              page: 1,
              page_size: 20,
              statistics: {
                pending: items.length,
                processing: 0,
                feedback: 0,
                closed: 0,
              },
            },
          });
        }
        if (url.pathname.endsWith("/action")) {
          mutations++;
          return route.fulfill({ status: 409, json: { error: "合成拒绝" } });
        }
        const row = rows.find(
          (item) => url.pathname === "/api/rights/admin/cases/" + item.case_id,
        );
        if (row) return route.fulfill({ json: row });
        if (url.pathname === "/api/records/42")
          return route.fulfill({
            json: {
              id: 42,
              title: "合成当前史事",
              revision: 7,
              content: "授权读取的合成现行正文",
            },
          });
        return route.fulfill({ json: [] });
      },
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin?tab=tickets");
    if (width < 500)
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
    await expect(
      page.getByRole("heading", { name: "工单管理", exact: true }),
    ).toBeVisible();
    for (let index = 0; index < variants.length; index++) {
      const [kind, , heading, , section] = variants[index];
      await page
        .getByRole("button", { name: "办理 " + rows[index].case_id })
        .click();
      const region = page.getByRole("region", { name: /工单详情/ });
      await expect(
        region.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("heading", { name: section, exact: true }),
      ).toBeVisible();
      await expect(
        region.getByText("合成专属材料-" + kind, { exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { name: "受理登记", exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { name: "形成处理决定", exact: true }),
      ).toHaveCount(0);
      if (kind === "correction") {
        await expect(
          region.getByText("申请人合成引文", { exact: true }),
        ).toBeVisible();
        await expect(
          region.getByText("申请人合成建议", { exact: true }),
        ).toBeVisible();
        await region
          .getByRole("region", { name: "申请人原文与建议对照" })
          .screenshot({
            path: testInfo.outputPath("specialized-correction-comparison.png"),
          });
        await region.getByText("查阅当前获准史事正文", { exact: true }).click();
        await expect(
          region.getByText("授权读取的合成现行正文", { exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath("specialized-correction.png"),
        });
      }
      if (kind === "restrict")
        await page.screenshot({
          path: testInfo.outputPath("specialized-restriction.png"),
        });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await region.getByRole("button", { name: "返回事项列表" }).click();
    }
    // The new kind is filtered by the actual server query parameter. It does
    // not reinterpret legacy cases or mutate the workflow.
    await page.getByRole("button", { name: "事项搜索与筛选" }).click();
    const formKind = page.getByLabel("专属办理事项", { exact: true });
    await formKind.click();
    await page
      .getByRole("option", { name: "限制公开范围", exact: true })
      .click();
    const filtered = page.waitForRequest(
      (req) => new URL(req.url()).searchParams.get("form_kind") === "restrict",
    );
    await page.getByRole("button", { name: "应用搜索" }).click();
    await filtered;
    await expect(
      page.getByRole("button", { name: "办理 " + rows[4].case_id }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "办理 " + rows[3].case_id }),
    ).toHaveCount(0);
    expect(mutations).toBe(0);
  });
}
