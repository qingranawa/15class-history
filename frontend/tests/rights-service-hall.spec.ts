import { expect, test } from "@playwright/test";

test("rights hall lists independent services instead of a type dropdown", async ({
  page,
}) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      json: {
        open: false,
        notice_version: "synthetic-v1",
        privacy_notice: "合成告知",
        types: [],
        attachments: { max_count: 0, max_bytes: 0, types: [] },
        anonymous_submission_enabled: false,
        tracking_enabled: true,
        guardian_consent_enabled: false,
      },
    }),
  );
  await page.goto("/rights/ticket");
  await expect(
    page.getByRole("heading", { name: "权利工单办理大厅" }),
  ).toBeVisible({ timeout: 8000 });
  for (const slug of [
    "access",
    "objection",
    "correction",
    "anonymize",
    "restrict",
    "delete",
    "review",
    "withdraw-consent",
    "other",
  ]) {
    await expect(
      page.locator(`main a[href="/rights/ticket/${slug}"]`).first(),
    ).toBeVisible();
  }
  await expect(page.getByLabel("工单类型")).toHaveCount(0);
  await page.goto("/rights/ticket?type=record_objection&record=42");
  await expect(page).toHaveURL(/\/rights\/ticket\/objection\?record=42$/);
  await expect(
    page.getByRole("heading", { name: "提出史事异议", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("监护人撤销同意", { exact: true })).toHaveCount(
    0,
  );
});

const types = [
  "record_access",
  "record_objection",
  "record_correction",
  "privacy",
  "record_deletion",
  "other_rights",
  "appeal",
  "record_report",
  "staff_report",
  "complaint",
];
const scenarios = [
  {
    slug: "access",
    type: "record_access",
    label: "查阅或核查范围（选填）",
    value: "合成人工核查范围",
    key: "scope",
  },
  {
    slug: "objection",
    type: "record_objection",
    label: "异议涉及的具体内容（选填）",
    value: "合成异议段落",
    key: "disputed_content",
  },
  {
    slug: "correction",
    type: "record_correction",
    label: "建议更正后的内容（选填）",
    value: "合成建议内容",
    key: "proposed_correction",
  },
  {
    slug: "anonymize",
    type: "privacy",
    label: "需要匿名化的信息（选填）",
    value: "合成需匿名信息",
    key: "personal_information",
  },
  {
    slug: "restrict",
    type: "privacy",
    label: "申请理由（选填）",
    value: "合成限制理由",
    key: "description",
  },
  {
    slug: "delete",
    type: "record_deletion",
    label: "涉及的删除范围（选填）",
    value: "合成删除段落",
    key: "deletion_detail",
  },
  {
    slug: "review",
    type: "appeal",
    label: "复核理由（选填）",
    value: "合成复核意见",
    key: "appeal_reason",
  },
  {
    slug: "withdraw-consent",
    type: "other_rights",
    label: "原同意事项（选填）",
    value: "合成原同意线索",
    key: "consent_reference",
  },
] as const;
for (const scenario of scenarios) {
  test(`独立办理 ${scenario.slug}：字段保护、失败保留、真实协议回执和移动端截图`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    let attempts = 0,
      key = "",
      token = "";
    const caseId = "QR-" + "a".repeat(32);
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/rights")
        return route.fulfill({
          json: {
            open: true,
            notice_version: "synthetic-v1",
            privacy_notice: "合成测试隐私告知",
            types: types.map((id) => ({ id, name: id, category: "rights" })),
            attachments: {
              max_count: 2,
              max_bytes: 1048576,
              types: ["text/plain"],
            },
            anonymous_submission_enabled: false,
            tracking_enabled: true,
            guardian_consent_enabled: false,
            confirmed_contact: null,
          },
        });
      if (path === "/api/rights/options/records")
        return route.fulfill({
          json: {
            items: [
              {
                id: 42,
                title: "合成可查史事",
                grade: "八上",
                date: "2026-12-20",
                type: "zhengshi",
                access_level: 0,
              },
            ],
            total: 1,
            page: 1,
            page_size: 20,
          },
        });
      if (path === "/api/rights/cases" && req.method() === "POST") {
        const body = req.postDataJSON();
        expect(body.type).toBe(scenario.type);
        expect(body.form_kind).toBe(scenario.slug);
        expect(
          scenario.key === "description"
            ? body.description
            : body.fields[scenario.key],
        ).toBe(scenario.value);
        if (scenario.slug === "anonymize")
          expect(body.fields.protection_measure).toBe("匿名化");
        if (scenario.slug === "restrict")
          expect(body.fields.protection_measure).toBe("限制公开范围");
        if (scenario.slug === "withdraw-consent")
          expect(body.fields.subject).toBe("撤回同意");
        if (scenario.slug === "objection") expect(body.record_id).toBe(42);
        if (!attempts) {
          key = req.headers()["idempotency-key"]!;
          token = body.receipt_token;
        }
        expect(req.headers()["idempotency-key"]).toBe(key);
        expect(body.receipt_token).toBe(token);
        attempts++;
        if (attempts === 1) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({
          status: 201,
          json: {
            case_id: caseId,
            type: scenario.type,
            status: "pending",
            created_at: "2026-12-30T00:00:00Z",
            receipt_token: token,
          },
        });
      }
      return route.fulfill({ status: 401, json: {} });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/rights/ticket/" + scenario.slug);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("button", { name: "本人已满14周岁", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("textbox", { name: scenario.label, exact: true }),
    ).toHaveCount(0);
    if (scenario.slug !== "withdraw-consent")
      await expect(
        main.getByText("监护人撤销同意", { exact: true }),
      ).toHaveCount(0);
    await main
      .getByRole("button", { name: "本人已满14周岁", exact: true })
      .click();
    if (scenario.slug === "objection") {
      await main.getByLabel("搜索史事（选填）").fill("合成");
      await main.getByRole("button", { name: "查找史事" }).click();
      await main.getByRole("button", { name: /合成可查史事/ }).click();
    }
    await main
      .getByRole("textbox", { name: scenario.label, exact: true })
      .fill(scenario.value);
    await main.getByLabel("已阅读个人信息处理说明").check();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: info.outputPath(scenario.slug + "-mobile-dark.png"),
      fullPage: true,
    });
    await main.getByRole("button", { name: "提交工单", exact: true }).click();
    await expect(main.getByRole("alert")).toBeVisible();
    await expect(
      main.getByRole("textbox", { name: scenario.label, exact: true }),
    ).toHaveValue(scenario.value);
    await main.getByRole("button", { name: "提交工单", exact: true }).click();
    await expect(page).toHaveURL(/\/rights\/ticket\/result$/);
    await expect(
      main.getByRole("heading", { name: "工单已登记" }),
    ).toBeVisible();
    await expect(main.getByText(caseId)).toBeVisible();
    expect(page.url()).not.toContain(token);
    expect(attempts).toBe(2);
  });
}

test("大厅及办理页适配桌面与移动端深浅色", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.route("**/api/**", (r) =>
    r.fulfill({
      json: {
        open: true,
        notice_version: "synthetic-v1",
        privacy_notice: "合成说明",
        types: types.map((id) => ({ id, name: id, category: "rights" })),
        attachments: { max_count: 2, max_bytes: 1024, types: ["text/plain"] },
        anonymous_submission_enabled: false,
        tracking_enabled: true,
        guardian_consent_enabled: false,
      },
    }),
  );
  for (const width of [390, 1440])
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/rights/ticket");
      await expect(
        page.getByRole("heading", { name: "权利工单办理大厅" }),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy();
      await page.screenshot({
        path: info.outputPath(`hall-${width}-${theme}.png`),
        fullPage: true,
      });
      await page.locator('main a[href="/rights/ticket/correction"]').click();
      await page
        .getByRole("button", { name: "本人已满14周岁", exact: true })
        .click();
      await expect(page.getByLabel("建议更正后的内容（选填）")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: info.outputPath(`correction-${width}-${theme}.png`),
        fullPage: true,
      });
    }
});
