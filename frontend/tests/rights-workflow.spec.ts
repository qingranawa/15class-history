import { expect, test } from "@playwright/test";

const ids = [
  "record_access",
  "record_objection",
  "record_correction",
  "privacy",
  "record_deletion",
  "other_rights",
  "record_report",
  "staff_report",
  "complaint",
  "appeal",
];
const configuration = {
  open: true,
  notice_version: "synthetic-v1",
  privacy_notice: "合成测试说明：仅限授权人员办理，按测试期限保存。",
  types: ids.map((id, index) => ({
    id,
    name: id,
    category: index < 6 ? "rights" : "supervision",
  })),
  attachments: {
    max_count: 3,
    max_bytes: 1048576,
    types: ["text/plain", "image/png", "image/jpeg", "application/pdf"],
  },
  anonymous_submission_enabled: false,
  tracking_enabled: true,
  guardian_consent_enabled: false,
  confirmed_contact: null,
};

test("rights notice, service types and deep URL preserve selected record and tab", async ({
  page,
}, testInfo) => {
  await page.route("**/api/**", async (route) => {
    await route.fulfill({
      status: 200,
      json: { ...configuration, open: false },
    });
  });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/rights");
      await expect(
        page.getByRole("heading", { name: "权利保障", exact: true }),
      ).toBeVisible();
      await page.getByText("知情与同意权", { exact: true }).click();
      await expect(
        page.getByText("编纂宪章第十四条", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "监督与举报" }),
      ).toBeVisible();
      if (process.env.SITE_FOOTER_SCREENSHOTS === "1") {
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(`rights-${width}-${colorScheme}.png`),
          fullPage: true,
          animations: "disabled",
        });
      }
      await page.getByRole("button", { name: /申请史事删除/ }).click();
      await expect(page).toHaveURL(/tab=apply&type=record_deletion/);
      await expect(page.getByRole("tab", { name: "办理申请" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(
        page.getByRole("button", { name: "提交事项" }),
      ).toBeDisabled();
      await expect(
        page
          .getByRole("tabpanel", { name: "办理申请" })
          .locator('textarea,input[type="file"]'),
      ).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("tab", { name: "办理申请" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      const size = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: innerWidth,
      }));
      expect(size.width).toBeLessThanOrEqual(size.viewport);
    }
  }
  await page.goto("/rights?tab=apply&type=record_correction&record=42");
  await expect(page.getByText("已关联史事编号：42")).toBeVisible();
  await page.getByRole("tab", { name: "办理申请" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/tab=mine/);
  await expect(page.getByRole("tab", { name: "我的申请" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("real client contract retries without changing idempotency or receipt then tracks, supplements and withdraws", async ({
  page,
}) => {
  let submittedKey = "";
  let submittedToken = "";
  let attempts = 0;
  let tracked = 0;
  let supplemented = 0;
  let withdrawn = 0;
  const caseId = "QR-a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
  const detail = {
    case_id: caseId,
    type: "record_deletion",
    status: "pending",
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:00Z",
    record_id: 42,
    description: "",
    related_matter: "",
    requested_action: "",
    fields: { deletion_scope: "合成测试范围" },
    feedback: null,
    timeline: [{ status: "pending", created_at: "2026-12-29T00:00:00Z" }],
    attachments: [],
    revision: 1,
    supplements_allowed: true,
    guardian_reverification_required: false,
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === "/api/rights" && method === "GET")
      return route.fulfill({ json: configuration });
    if (path === "/api/rights/cases" && method === "POST") {
      attempts++;
      const body = route.request().postDataJSON();
      const key = route.request().headers()["idempotency-key"]!;
      expect(body.record_id).toBe(42);
      expect(body.type).toBe("record_deletion");
      expect(body.description).toBe("");
      expect(body.fields.deletion_scope).toBe("合成测试范围");
      expect(body.attachments).toEqual([]);
      expect(body.consent).toBe(true);
      expect(body.age_confirmed_14_plus).toBe(true);
      expect(body.receipt_token).toMatch(/^[a-f0-9]{64}$/);
      if (attempts === 1) {
        submittedKey = key;
        submittedToken = body.receipt_token;
        return route.fulfill({
          status: 503,
          json: { error: "合成暂时不可用" },
        });
      }
      expect(key).toBe(submittedKey);
      expect(body.receipt_token).toBe(submittedToken);
      return route.fulfill({
        status: 201,
        json: {
          case_id: caseId,
          status: "pending",
          created_at: detail.created_at,
          receipt_token: submittedToken,
        },
      });
    }
    if (path.endsWith("/track")) {
      if (route.request().postDataJSON().receipt_token !== submittedToken)
        return route.fulfill({ status: 404, json: {} });
      tracked++;
      return route.fulfill({ json: detail });
    }
    if (path.endsWith("/supplements")) {
      supplemented++;
      expect(route.request().postDataJSON()).toMatchObject({
        receipt_token: submittedToken,
        message: "合成补充说明",
      });
      return route.fulfill({
        json: {
          ...detail,
          timeline: [
            ...detail.timeline,
            {
              status: "processing",
              created_at: detail.created_at,
              message: "合成收到补充材料",
            },
          ],
          revision: 2,
        },
      });
    }
    if (path.endsWith("/withdraw")) {
      withdrawn++;
      expect(route.request().postDataJSON().receipt_token).toBe(submittedToken);
      return route.fulfill({
        json: {
          ...detail,
          status: "withdrawn",
          revision: 3,
          supplements_allowed: false,
        },
      });
    }
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/rights?tab=apply&type=record_deletion&record=42");
  const form = page.getByRole("tabpanel", { name: "办理申请" });
  await form.getByRole("button", { name: "本人已满14周岁" }).click();
  await form.getByLabel(/涉及的删除范围/).fill("合成测试范围");
  await form.getByLabel("已阅读个人信息处理说明").check();

  await form.getByRole("button", { name: "提交事项" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(form.getByLabel(/涉及的删除范围/)).toHaveValue("合成测试范围");
  await form.getByRole("button", { name: "提交事项" }).click();
  await expect(form.getByRole("heading", { name: "事项已登记" })).toBeVisible();
  expect(attempts).toBe(2);
  expect(page.url()).not.toContain(submittedToken);
  expect(
    await page.evaluate(
      (value) => JSON.stringify(localStorage).includes(value),
      submittedToken,
    ),
  ).toBe(false);
  await form.getByRole("button", { name: "查询本事项" }).click();
  const tracking = page.getByRole("tabpanel", { name: "我的申请" });
  await tracking.getByLabel("安全查询凭证").fill("0".repeat(64));
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(tracking.getByRole("alert")).toBeVisible();
  await expect(tracking.getByRole("heading", { name: "事项详情" })).toHaveCount(
    0,
  );
  await tracking.getByLabel("安全查询凭证").fill(submittedToken);
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(
    tracking.getByRole("heading", { name: "事项详情" }),
  ).toBeVisible();
  expect(tracked).toBe(1);
  await tracking.getByLabel("补充说明（选填）").fill("合成补充说明");
  await tracking.getByRole("button", { name: "提交补充材料" }).click();
  await expect(tracking.getByText("合成收到补充材料")).toBeVisible();
  expect(supplemented).toBe(1);
  await tracking.getByRole("button", { name: "撤回事项" }).click();
  await tracking.getByRole("button", { name: "确认撤回" }).click();
  await expect(
    tracking.getByText("事项已撤回。", { exact: true }),
  ).toBeVisible();
  expect(withdrawn).toBe(1);
});

test("guardian preflight rejects before collecting private data and binds a valid ticket to the case", async ({
  page,
}) => {
  let verifyAttempts = 0;
  let submitAttempts = 0;
  let expectedReceipt = "";
  const ticket = "b".repeat(64);
  const validConfig = {
    ...configuration,
    guardian_consent_enabled: true,
    confirmed_contact: "合成核验渠道",
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/rights") return route.fulfill({ json: validConfig });
    if (path === "/api/rights/guardian/verify") {
      verifyAttempts++;
      const body = route.request().postDataJSON();
      expect(Object.keys(body).sort()).toEqual([
        "guardian_consent_token",
        "notice_version",
        "receipt_token",
        "type",
      ]);
      expectedReceipt = body.receipt_token;
      expect(expectedReceipt).toMatch(/^[a-f0-9]{64}$/);
      expect(body.type).toBe("record_access");
      if (body.guardian_consent_token !== ticket)
        return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ json: { valid: true } });
    }
    if (path === "/api/rights/cases") {
      submitAttempts++;
      const body = route.request().postDataJSON();
      expect(body.receipt_token).toBe(expectedReceipt);
      expect(body.guardian_consent_token).toBe(ticket);
      expect(body.age_confirmed_14_plus).toBe(false);
      return route.fulfill({
        status: 201,
        json: {
          case_id: "QR-b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2",
          status: "pending",
          created_at: "2026-12-29T00:00:00Z",
          receipt_token: expectedReceipt,
        },
      });
    }
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/rights?tab=apply&type=record_access");
  const form = page.getByRole("tabpanel", { name: "办理申请" });
  await expect(form.getByRole("button", { name: "提交事项" })).toBeDisabled();
  await expect(form.locator('textarea,input[type="file"]')).toHaveCount(0);
  await form.getByRole("button", { name: /未满14周岁/ }).click();
  await expect(form.getByText(/合成核验渠道/)).toBeVisible();
  await form.getByRole("button", { name: "生成核验承诺码" }).click();
  const code = await form
    .getByLabel("本事项承诺码（仅交核验人员）")
    .inputValue();
  expect(code).toMatch(/^[a-f0-9]{64}$/);
  await expect(form.locator('textarea,input[type="file"]')).toHaveCount(0);
  await form.getByLabel("监护同意一次性票据").fill("c".repeat(64));
  await form.getByRole("button", { name: "核验监护同意票据" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  expect(verifyAttempts).toBe(1);
  await expect(form.locator('textarea,input[type="file"]')).toHaveCount(0);
  const cryptoHash = await import("node:crypto");
  expect(code).toBe(
    cryptoHash.createHash("sha256").update(expectedReceipt).digest("hex"),
  );
  expect(page.url()).not.toContain(expectedReceipt);
  expect(page.url()).not.toContain(ticket);
  await form.getByLabel("监护同意一次性票据").fill(ticket);
  await form.getByRole("button", { name: "核验监护同意票据" }).click();
  await expect(form.getByText(/监护同意票据已通过实际核验/)).toBeVisible();
  await form.getByLabel("查阅范围（选填）").fill("合成查阅范围");
  await form.getByLabel("已阅读个人信息处理说明").check();
  await form.getByRole("button", { name: "提交事项" }).click();
  await expect(form.getByRole("heading", { name: "事项已登记" })).toBeVisible();
  expect(submitAttempts).toBe(1);
});

test("guardian expressly confirms only after valid server purpose preview", async ({
  page,
}) => {
  const consentId = "GC-" + "a".repeat(32);
  const confirmationToken = "b".repeat(64);
  const commitment = "c".repeat(64);
  const submissionTicket = "d".repeat(64);
  let confirmCount = 0;
  let revokeCount = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/rights")
      return route.fulfill({
        json: {
          ...configuration,
          guardian_consent_enabled: true,
          confirmed_contact: "合成核验渠道",
        },
      });
    if (path === "/api/rights/guardian/preview") {
      const body = route.request().postDataJSON();
      if (body.guardian_confirmation_token !== confirmationToken)
        return route.fulfill({ status: 404, json: {} });
      expect(body.consent_id).toBe(consentId);
      expect(body.receipt_commitment).toBe(commitment);
      expect(body.notice_version).toBe("synthetic-v1");
      return route.fulfill({
        json: {
          consent_id: consentId,
          type: "record_correction",
          notice_version: "synthetic-v1",
          expires_at: 2000000000,
        },
      });
    }
    if (path === "/api/rights/guardian/confirm") {
      confirmCount++;
      expect(route.request().postDataJSON()).toEqual({
        consent_id: consentId,
        guardian_confirmation_token: confirmationToken,
        receipt_commitment: commitment,
        notice_version: "synthetic-v1",
        consent: true,
      });
      return route.fulfill({
        status: 201,
        json: {
          consent_id: consentId,
          guardian_consent_token: submissionTicket,
          expires_at: 2000000000,
        },
      });
    }
    if (path === "/api/rights/guardian/revoke") {
      revokeCount++;
      expect(route.request().postDataJSON()).toEqual({
        consent_id: consentId,
        guardian_confirmation_token: confirmationToken,
        receipt_commitment: commitment,
      });
      return route.fulfill({ json: { revoked: true } });
    }
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/rights?tab=apply");
  const form = page.getByRole("tabpanel", { name: "办理申请" });
  await form.getByText("监护人本人确认（已获独立核验的确认凭证）").click();
  await expect(
    form.getByRole("button", { name: "由监护人本人确认同意" }),
  ).toHaveCount(0);
  await form.getByLabel("监护同意核验事项标识").fill(consentId);
  await form.getByLabel("监护人本人确认凭证").fill("e".repeat(64));
  await form.getByLabel("本事项承诺码", { exact: true }).fill(commitment);
  await form.getByRole("button", { name: "核验并查看本事项用途" }).click();
  await expect(form.getByText(/监护确认凭证未通过实际核验/)).toBeVisible();
  await expect(
    form.getByRole("button", { name: "由监护人本人确认同意" }),
  ).toHaveCount(0);
  await form.getByLabel("监护人本人确认凭证").fill(confirmationToken);
  await form.getByRole("button", { name: "核验并查看本事项用途" }).click();
  await expect(form.getByText(/本事项用途：申请事实更正/)).toBeVisible();
  await expect(
    form.getByRole("button", { name: "由监护人本人确认同意" }),
  ).toBeDisabled();
  await form.getByLabel(/我作为已核验的监护人本人/).check();
  await form.getByRole("button", { name: "由监护人本人确认同意" }).click();
  await expect(form.getByText(/监护同意已登记，提交票已获得/)).toBeVisible();
  await expect(form.getByLabel("本事项监护同意提交票")).toHaveValue(
    submissionTicket,
  );
  expect(confirmCount).toBe(1);
  expect(page.url()).not.toContain(submissionTicket);
  await form.getByText("监护人撤销同意", { exact: true }).click();
  await form.getByLabel("撤销事项标识").fill(consentId);
  await form.getByLabel("用于撤销的原监护确认凭证").fill(confirmationToken);
  await form.getByLabel("撤销事项承诺码").fill(commitment);
  await expect(
    form.getByRole("button", { name: "确认撤销监护同意" }),
  ).toBeDisabled();
  await form.getByLabel(/我确认撤销本人/).check();
  await form.getByRole("button", { name: "确认撤销监护同意" }).click();
  await expect(form.getByText(/监护同意已实际撤销/)).toBeVisible();
  expect(revokeCount).toBe(1);
});

// A receipt accidentally pasted into the case-number field must never become a URL path.
test("rights credentials cannot enter navigation or tracking URL paths", async ({
  page,
}) => {
  const receipt = "ab".repeat(32);
  const caseRequests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/rights") return route.fulfill({ json: configuration });
    if (path.startsWith("/api/rights/cases/")) caseRequests.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(
    "/rights?tab=mine&type=record_deletion&record=42&unexpected=fixture#untrusted-fragment",
  );
  await page.getByRole("tab", { name: "办理申请" }).click();
  await expect(page).toHaveURL(
    /\/rights\?tab=apply&type=record_deletion&record=42$/,
  );
  await page.getByRole("tab", { name: "我的申请" }).click();
  const tracking = page.getByRole("tabpanel", { name: "我的申请" });
  await tracking.getByLabel("事项编号", { exact: true }).fill(receipt);
  await tracking.getByLabel("安全查询凭证").fill(receipt);
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(tracking.getByRole("alert")).toBeVisible();
  expect(caseRequests).toEqual([]);
  expect(page.url()).not.toContain(receipt);
});

for (const viewport of [
  { width: 1440, height: 900, colorScheme: "dark" },
  { width: 390, height: 844, colorScheme: "light" },
] as const) {
  test(`rights frontispiece matches recruitment and fills the viewport (${viewport.width})`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: viewport.colorScheme });
    await page.route("**/api/**", (route) =>
      route.fulfill({ status: 200, json: { ...configuration, open: false } }),
    );
    const geometry = async () =>
      page.locator(".editorial-hero").evaluate((hero) => {
        const bound = (selector: string) =>
          hero.querySelector(selector)!.getBoundingClientRect();
        const style = (selector: string) =>
          getComputedStyle(hero.querySelector(selector)!);
        const area = hero.getBoundingClientRect();
        return {
          left: area.left,
          right: area.right,
          bottom: area.bottom,
          title: style("h1").fontSize,
          mark: parseFloat(style(".editorial-hero__mark").fontSize),
          markX: bound(".editorial-hero__mark").left,
          contentX: bound(".editorial-hero__content").left,
          backBottom: bound(".editorial-hero__back").bottom,
          contentTop: bound(".editorial-hero__content").top,
          heading: hero.querySelector("h1")?.textContent,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
    await page.goto("/joinus", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".join-hero")).toBeVisible();
    const join = await geometry();
    await page.goto("/rights", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".rights-hero")).toBeVisible();
    const rights = await geometry();
    expect(rights.left).toBeCloseTo(join.left, 0);
    expect(rights.right).toBeCloseTo(join.right, 0);
    expect(rights.title).toBe(join.title);
    expect(rights.mark).toBe(join.mark);
    expect(rights.mark).toBeGreaterThanOrEqual(
      viewport.width > 850 ? 400 : 180,
    );
    expect(rights.markX).toBeGreaterThan(rights.contentX);
    expect(rights.backBottom).toBeLessThanOrEqual(rights.contentTop + 1);
    expect(rights.bottom).toBeGreaterThanOrEqual(viewport.height - 2);
    expect(rights.overflow).toBe(false);
    await expect(page.locator(".rights-hero-mark")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await page.getByRole("button", { name: "行使我的权利" }).click();
    await expect(page.getByRole("tab", { name: "办理申请" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.getByRole("button", { name: "查询申请进度" }).click();
    await expect(page.getByRole("tab", { name: "我的申请" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
}
