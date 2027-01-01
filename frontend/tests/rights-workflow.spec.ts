import { expect, test } from "@playwright/test";
import { selectSharedOption } from "./helpers/select";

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

test("rights notice and independent routes preserve the selected record", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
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
      await page.getByRole("link", { name: /申请史事删除/ }).click();
      await expect(page).toHaveURL(/\/rights\/ticket\/delete$/);
      await expect(
        page.getByRole("heading", { name: "申请删除史事", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "提交工单" }),
      ).toBeDisabled();
      await expect(
        page.getByRole("main").locator('textarea,input[type="file"]'),
      ).toHaveCount(0);
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "申请删除史事", exact: true }),
      ).toBeVisible();
      const size = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: innerWidth,
      }));
      expect(size.width).toBeLessThanOrEqual(size.viewport);
    }
  }
  await page.goto("/rights?tab=apply&type=record_correction&record=42");
  await expect(
    page.getByText("已关联当前史事；权限仍由服务端核验。"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/rights\/ticket\/correction\?record=42$/);
  const queryLink = page.getByRole("link", { name: "查询工单", exact: true });
  await queryLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/rights\/query$/);
  await expect(
    page.getByRole("heading", { name: "工单查询", exact: true }),
  ).toBeVisible();
});

test("real client contract retries without changing idempotency or receipt then tracks, supplements and withdraws", async ({
  page,
  context,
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
    form_kind: null, // Legacy case metadata is null, not an omitted property.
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
      expect(body.form_kind).toBe("delete");
      expect(body.fields.deletion_detail).toBe("合成测试范围");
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
      expect((await route.request().allHeaders()).cookie).toBeUndefined();
      if (route.request().postDataJSON().receipt_token !== submittedToken)
        return route.fulfill({ status: 404, json: {} });
      tracked++;
      return route.fulfill({ json: detail });
    }
    if (path.endsWith("/supplements")) {
      expect((await route.request().allHeaders()).cookie).toBeUndefined();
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
      expect((await route.request().allHeaders()).cookie).toBeUndefined();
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
  const form = page.getByRole("main");
  await form.getByRole("button", { name: "本人已满14周岁" }).click();
  await form.getByLabel(/涉及的删除范围/).fill("合成测试范围");
  await form.getByLabel("已阅读个人信息处理说明").check();

  await form.getByRole("button", { name: "提交工单" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(form.getByLabel(/涉及的删除范围/)).toHaveValue("合成测试范围");
  await form.getByRole("button", { name: "提交工单" }).click();
  await expect(form.getByRole("heading", { name: "工单已登记" })).toBeVisible();
  expect(attempts).toBe(2);
  expect(page.url()).not.toContain(submittedToken);
  expect(
    await page.evaluate(
      (value) => JSON.stringify(localStorage).includes(value),
      submittedToken,
    ),
  ).toBe(false);
  await context.addCookies([
    {
      name: "synthetic_session",
      value: "not-a-real-session",
      url: new URL("/", page.url()).href,
    },
  ]);
  await form.getByRole("button", { name: "查询本工单" }).click();
  const tracking = page.getByRole("main");
  await tracking.getByLabel("工单编号", { exact: true }).fill(caseId);
  await tracking.getByLabel("安全查询凭证").fill("0".repeat(64));
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(tracking.getByRole("alert")).toBeVisible();
  await expect(tracking.getByRole("heading", { name: "工单详情" })).toHaveCount(
    0,
  );
  await tracking.getByLabel("安全查询凭证").fill(submittedToken);
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(
    tracking.getByRole("heading", { name: "工单详情" }),
  ).toBeVisible();
  expect(tracked).toBe(1);
  await tracking.getByLabel("补充说明（选填）").fill("合成补充说明");
  await tracking.getByRole("button", { name: "提交补充材料" }).click();
  await expect(
    tracking.getByText("合成收到补充材料", { exact: true }),
  ).toBeVisible();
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
  const form = page.getByRole("main");
  await expect(form.getByRole("button", { name: "提交工单" })).toBeDisabled();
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
  await form.getByLabel("查阅或核查范围（选填）").fill("合成查阅范围");
  await form.getByLabel("已阅读个人信息处理说明").check();
  await form.getByRole("button", { name: "提交工单" }).click();
  await expect(form.getByRole("heading", { name: "工单已登记" })).toBeVisible();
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
  await page.goto("/rights/guardian/confirm");
  const form = page.getByRole("main");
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
  await form.getByRole("link", { name: "监护人撤销同意", exact: true }).click();
  await expect(page).toHaveURL(/\/rights\/ticket\/withdraw-consent$/);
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
  await expect(page).toHaveURL(/\/rights\/query$/);
  await page.getByRole("link", { name: "提交工单", exact: true }).click();
  await expect(page).toHaveURL(/\/rights\/ticket$/);
  await page.locator('main a[href="/rights/query"]').first().click();
  const tracking = page.getByRole("main");
  await tracking.getByLabel("工单编号", { exact: true }).fill(receipt);
  await tracking.getByLabel("安全查询凭证").fill(receipt);
  await tracking.getByRole("button", { name: "查询办理进度" }).click();
  await expect(tracking.getByRole("alert")).toBeVisible();
  expect(caseRequests).toEqual([]);
  expect(page.url()).not.toContain(receipt);
});

for (const viewport of [
  { width: 1440, height: 900, colorScheme: "dark" },
  { width: 1440, height: 900, colorScheme: "light" },
  { width: 375, height: 844, colorScheme: "dark" },
  { width: 375, height: 844, colorScheme: "light" },
  { width: 320, height: 900, colorScheme: "dark" },
  { width: 390, height: 844, colorScheme: "light" },
  { width: 390, height: 844, colorScheme: "dark" },
  { width: 430, height: 900, colorScheme: "light" },
  { width: 430, height: 900, colorScheme: "dark" },
  { width: 768, height: 1024, colorScheme: "dark" },
] as const) {
  test(`rights frontispiece and service directory have responsive aligned layout (${viewport.width}, ${viewport.colorScheme})`, async ({
    page,
  }, testInfo) => {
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
          height: area.height,
          actionsBottom: bound(".editorial-hero__actions").bottom,
          title: style("h1").fontSize,
          titleFont: style("h1").fontFamily,
          backWidth: bound(".editorial-hero__back").width,
          backHeight: bound(".editorial-hero__back").height,
          backPadding: style(".editorial-hero__back").padding,
          backBorder: style(".editorial-hero__back").borderRadius,
          actionHeight: bound(".editorial-hero__actions a").height,
          actionRadius: style(".editorial-hero__actions a").borderRadius,
          actionPadding: style(".editorial-hero__actions a").padding,
          kickerX: bound(".editorial-hero__kicker").left,
          kickerTop: bound(".editorial-hero__kicker").top,
          titleTop: bound("h1").top,
          markOpacity: style(".editorial-hero__mark").opacity,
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
    await page.evaluate(() => document.fonts.ready);
    const rights = await geometry();
    await page.screenshot({
      path: testInfo.outputPath("rights-frontispiece.png"),
      animations: "disabled",
    });
    expect(rights.title).toBe(join.title);
    for (const key of [
      "left",
      "right",
      "backWidth",
      "backHeight",
      "actionHeight",
      "kickerX",
    ] as const) {
      expect(rights[key]).toBeCloseTo(join[key], 0);
    }
    for (const key of [
      "backPadding",
      "backBorder",
      "actionRadius",
      "actionPadding",
      "markOpacity",
    ] as const) {
      expect(rights[key]).toBe(join[key]);
    }
    if (viewport.width <= 560 || viewport.width > 850) {
      expect(Math.abs(rights.titleTop - join.titleTop)).toBeLessThanOrEqual(1);
    }
    expect(rights.titleFont).toContain("Rights Editorial Headings");
    expect(
      await page.evaluate(() =>
        document.fonts.check(
          '700 40px "Rights Editorial Headings"',
          "权利保障",
        ),
      ),
    ).toBe(true);
    const directoryList = await page
      .locator(".rights-directory-list")
      .boundingBox();
    const notices = await page.locator(".rights-disclosures").boundingBox();
    expect(directoryList!.x).toBeCloseTo(rights.left, 0);
    expect(notices!.x + notices!.width).toBeCloseTo(rights.right, 0);
    if (viewport.width <= 850) {
      expect(notices!.x).toBeCloseTo(rights.left, 0);
      expect(directoryList!.x + directoryList!.width).toBeCloseTo(
        rights.right,
        0,
      );
    }
    expect(rights.mark).toBeGreaterThanOrEqual(
      viewport.width > 850 ? 400 : 176,
    );
    expect(rights.markX).toBeGreaterThan(rights.contentX);
    expect(rights.backBottom).toBeLessThanOrEqual(rights.contentTop + 1);
    if (viewport.width > 850) {
      expect(rights.height).toBeGreaterThanOrEqual(440);
      const directory = await page.locator(".rights-directory").boundingBox();
      const notice = await page.locator(".rights-notice-section").boundingBox();
      expect(directory!.x + directory!.width).toBeLessThan(notice!.x);
      expect(directory!.y).toBeCloseTo(notice!.y, 0);
    } else {
      expect(rights.contentTop - rights.backBottom).toBeLessThanOrEqual(24);
      expect(rights.bottom - rights.actionsBottom).toBeLessThanOrEqual(48);
      expect(rights.bottom).toBeLessThan(viewport.height);
      await expect(
        page.getByRole("navigation", { name: "权利保障服务" }),
      ).toBeInViewport();
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height + 200,
      });
      expect((await geometry()).height).toBeCloseTo(rights.height, 0);
      await page.setViewportSize(viewport);
    }
    expect(rights.overflow).toBe(false);
    await expect(page.locator(".rights-hero-mark")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    const directory = page.getByRole("navigation", { name: "权利保障服务" });
    await expect(directory.getByRole("link")).toHaveCount(3);
    for (const [name, href] of [
      ["查询工单", "/rights/query"],
      ["我的工单", "/account?tab=tickets"],
      ["监督与举报", "/rights/report"],
    ]) {
      const link = directory.getByRole("link", { name, exact: true });
      await expect(link).toHaveAttribute("href", href);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const queryLink = directory.getByRole("link", {
      name: "查询工单",
      exact: true,
    });
    await queryLink.focus();
    await expect(queryLink).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/rights\/query$/);
    await page.goto("/rights");
    const hero = page.locator(".rights-hero");
    await expect(hero.getByRole("link")).toHaveCount(2);
    await hero.getByRole("link", { name: "提交权利保障工单" }).click();
    await expect(page).toHaveURL(/\/rights\/ticket$/);
    await expect(page.locator(".editorial-hero")).toHaveCount(0);
    await page.locator('main a[href="/rights/query"]').first().click();
    await expect(page).toHaveURL(/\/rights\/query$/);
  });
}

test("rights directory navigates all service destinations by keyboard", async ({
  page,
}) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me")
      return route.fulfill({ status: 401, json: {} });
    return route.fulfill({ json: { ...configuration, open: false } });
  });
  for (const [name, expected] of [
    ["查询工单", "/rights/query"],
    ["我的工单", "/account?tab=tickets"],
    ["监督与举报", "/rights/report"],
  ] as const) {
    await page.goto("/rights");
    const link = page
      .getByRole("navigation", { name: "权利保障服务" })
      .getByRole("link", { name, exact: true });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(
      (url) => url.pathname + url.search === expected,
    );
  }
  await page.goto("/rights");
  const summary = page.locator(".rights-disclosures summary").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(summary.locator("..")).toHaveAttribute("open", "");
  await expect(
    page.getByText("编纂宪章第十四条", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(summary.locator("..")).not.toHaveAttribute("open", "");
});

test("each independent rights workflow shows only applicable fields and preserves canonical links", async ({
  page,
}) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({ json: configuration }),
  );
  await page.goto("/rights");
  await expect(page.getByRole("tab")).toHaveCount(0);
  const services = page.locator(".rights-services");
  await expect(services.getByRole("link")).toHaveCount(6);
  await expect(
    services.getByRole("link", { name: /查询涉及本人的史事/ }),
  ).toHaveAttribute("href", "/rights/ticket/access");
  const cases = [
    ["record_access", "查阅或核查范围（选填）", "更正理由（选填）"],
    ["record_objection", "异议涉及的具体内容（选填）", "更正理由（选填）"],
    ["record_correction", "建议更正后的内容（选填）", "异议理由（选填）"],
    ["privacy_protection", "需保护的个人信息（选填）", "异议理由（选填）"],
    ["record_deletion", "涉及的删除范围（选填）", "更正理由（选填）"],
    ["other_rights", "事项主题（选填）", "更正理由（选填）"],
  ];
  for (const [type, field, irrelevant] of cases) {
    await page.goto(`/rights/ticket?type=${type}&unexpected=fixture#discard`);
    const mapping: Record<string, string> = {
      record_access: "access",
      record_objection: "objection",
      record_correction: "correction",
      privacy_protection: "privacy",
      record_deletion: "delete",
      other_rights: "other",
    };
    await expect(page).toHaveURL(
      new RegExp(`/rights/ticket/${mapping[type!]}$`),
    );
    await expect(page.getByLabel(field, { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "本人已满14周岁" }).click();
    await expect(
      type === "other_rights"
        ? page.getByRole("combobox", { name: field, exact: true })
        : page.getByLabel(field, { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel(irrelevant, { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  }
});

test("supervision uses independent categorized reporting; anonymous policy and credential separation stay enforced", async ({
  page,
  context,
}) => {
  let anonymousAllowed = false;
  let writes = 0;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-signed-in-reporter"),
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 42,
          username: "synthetic",
          role: "user",
          accessLevel: 0,
          rosterVerified: false,
        },
      });
    if (path === "/api/rights")
      return route.fulfill({
        json: {
          ...configuration,
          anonymous_submission_enabled: anonymousAllowed,
        },
      });
    if (path === "/api/rights/reports") {
      writes++;
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({
        type: "record_report",
        anonymous: true,
        contact: "",
        fields: {
          report_category: "charter_violation",
          alleged_behavior: "合成举报事实",
        },
      });
      const headers = await route.request().allHeaders();
      expect(headers.authorization).toBeUndefined();
      expect(headers.cookie).toBeUndefined();
      return route.fulfill({
        status: 201,
        json: {
          case_id: "QR-" + "1".repeat(32),
          type: body.type,
          status: "pending",
          created_at: "2026-12-29T00:00:00Z",
          receipt_token: body.receipt_token,
        },
      });
    }
    if (path === "/api/rights/cases")
      throw new Error("report entered ordinary rights API");
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/rights/report");
  await context.addCookies([
    {
      name: "synthetic_session",
      value: "not-a-real-session",
      url: new URL("/", page.url()).href,
    },
  ]);
  await page.getByRole("button", { name: "本人已满14周岁" }).click();
  await expect(
    page.getByRole("button", { name: "匿名举报", exact: true }),
  ).toHaveCount(0);
  anonymousAllowed = true;
  await page.reload();
  await page.getByRole("button", { name: "本人已满14周岁" }).click();
  await selectSharedOption(
    page.getByRole("combobox", { name: "举报分类 *", exact: true }),
    "charter_violation",
  );
  await page.getByLabel("涉嫌违规的具体事实（选填）").fill("合成举报事实");
  await expect(
    page.getByText(/匿名举报不绑定登录会话，不收集联系方式/),
  ).toBeVisible();
  await expect(page.getByText(/并非绝对匿名/)).toBeVisible();
  await page.getByRole("button", { name: "匿名举报", exact: true }).click();
  await expect(page.getByLabel(/联系方式/)).toHaveCount(0);
  await page.getByLabel("已阅读个人信息处理说明").check();
  await page.getByRole("button", { name: "提交监督工单" }).click();
  await expect(page.getByRole("heading", { name: "工单已登记" })).toBeVisible();
  expect(writes).toBe(1);
});

test("anonymous reporting respects the separately approved guardian scope", async ({
  page,
}) => {
  let guardianAnonymousAllowed = false;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/rights")
      return route.fulfill({
        json: {
          ...configuration,
          anonymous_submission_enabled: true,
          guardian_consent_enabled: true,
          confirmed_contact: "合成核验渠道",
          anonymous_guardian_submission_enabled: guardianAnonymousAllowed,
        },
      });
    if (path === "/api/rights/guardian/verify")
      return route.fulfill({ json: { valid: true } });
    if (path === "/api/rights/reports")
      throw new Error("unexpected report submission");
    return route.fulfill({ status: 401, json: {} });
  });
  for (const approved of [false, true]) {
    guardianAnonymousAllowed = approved;
    await page.goto("/rights/report");
    await page.getByRole("button", { name: /未满14周岁/ }).click();
    await page.getByRole("button", { name: "生成核验承诺码" }).click();
    await page.getByLabel("监护同意一次性票据").fill("b".repeat(64));
    await page.getByRole("button", { name: "核验监护同意票据" }).click();
    await expect(page.getByText(/监护同意票据已通过实际核验/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "匿名举报", exact: true }),
    ).toHaveCount(approved ? 1 : 0);
    await expect(
      page.getByRole("button", { name: "提交监督工单" }),
    ).toBeDisabled();
  }
});

test("personal records query is bound, explicitly consented, body-only and falls back to manual review", async ({
  page,
}) => {
  let posts = 0;
  let identityReads = 0;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-bound-records"),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    if (p === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 42,
          username: "synthetic",
          role: "user",
          accessLevel: 0,
          rosterVerified: true,
        },
      });
    if (p === "/api/rights") return route.fulfill({ json: configuration });
    if (p === "/api/rights/records")
      return route.fulfill({
        json: {
          bound: true,
          legal_name: null,
          query_enabled: true,
          notice_version: configuration.notice_version,
        },
      });
    if (p === "/api/rights/records/identity") {
      identityReads++;
      expect(url.search).toBe("");
      expect(route.request().postDataJSON()).toEqual({
        age_confirmed_14_plus: true,
        consent: true,
        notice_version: configuration.notice_version,
      });
      return route.fulfill({
        json: {
          bound: true,
          legal_name: "合成本人",
          query_enabled: true,
          notice_version: configuration.notice_version,
        },
      });
    }
    if (p === "/api/rights/records/query") {
      posts++;
      expect(url.search).toBe("");
      const b = route.request().postDataJSON();
      if (b.name !== "合成本人")
        return route.fulfill({ status: 403, json: {} });
      expect(b).toMatchObject({
        name: "合成本人",
        consent: true,
        age_confirmed_14_plus: true,
        notice_version: configuration.notice_version,
        page: 1,
        page_size: 20,
      });
      return route.fulfill({
        json: {
          items: [
            {
              id: 12,
              title: "合成获准史事",
              date: "2026-12-29",
              grade: "八上",
              type: "zhengshi",
              match_type: "own_name_candidate",
              detail_url: "/records/12",
            },
          ],
          total: 1,
          page: 1,
          page_size: 20,
        },
      });
    }
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/rights/records");
  const name = page.getByLabel("本人姓名 *", { exact: true });
  await expect(name).toHaveCount(0);
  await page.getByRole("button", { name: "未满14周岁或无法确认" }).click();
  await expect(name).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "监护人独立确认入口" }),
  ).toHaveAttribute("href", "/rights/guardian");
  expect(identityReads).toBe(0);
  expect(posts).toBe(0);
  await page
    .getByRole("button", { name: "本人已满14周岁", exact: true })
    .click();
  const verify = page.getByRole("button", { name: "确认并读取本人姓名" });
  await expect(verify).toBeDisabled();
  await expect(name).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: /已阅读并同意本次本人查询/ })
    .check();
  await verify.click();
  await expect(name).toHaveValue("合成本人");
  expect(identityReads).toBe(1);
  const submit = page.getByRole("button", { name: "查询涉及本人的史事" });
  await expect(submit).toBeEnabled();
  await name.fill("另一个合成人");
  await submit.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("合成获准史事")).toHaveCount(0);
  await name.fill("合成本人");
  await submit.click();
  await expect(page.getByText("合成获准史事", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "查看获准详情" }),
  ).toHaveAttribute("href", "/records/12");
  await expect(page.getByText("本人姓名候选（待人工核查）")).toBeVisible();
  expect(posts).toBe(2);
  expect(page.url()).not.toContain("合成本人");
  await expect(
    page.getByRole("link", { name: "申请委员会详细核查" }),
  ).toHaveAttribute("href", "/rights/ticket/access");
});

test("工单个人信息告知默认摘要，完整原文可键盘阅读且同意不自动勾选", async ({
  page,
}, info) => {
  const full =
    "合成告知一：仅限必要资料。合成告知二：办理人员保密。合成告知三：按测试期限留存。";
  await page.route("**/api/**", (route) =>
    route.fulfill({
      json: {
        ...configuration,
        privacy_notice: full,
        confirmed_contact: "测试联系渠道（合成）",
      },
    }),
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [width, scheme] of [
    [390, "dark"],
    [390, "light"],
    [1440, "light"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/rights/ticket");
    await page
      .locator('main a[href="/rights/ticket/objection"]')
      .first()
      .click();
    const notice = page.locator(".rights-privacy-notice");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("仅收集办理必要资料");
    await expect(notice).toContainText("测试联系渠道（合成）");
    const disclosure = notice.locator("summary");
    const original = notice.locator(".rights-privacy-full");
    await expect(original).not.toBeVisible();
    await expect(notice.locator("details")).not.toHaveAttribute("open");
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`notice-${width}-${scheme}-collapsed.png`),
      animations: "disabled",
    });
    await disclosure.focus();
    await page.keyboard.press("Enter");
    await expect(original).toBeVisible();
    expect(await original.textContent()).toBe(full);
    await expect(original.locator("p")).toHaveCount(3);
    await page.screenshot({
      path: info.outputPath(`notice-${width}-${scheme}-expanded.png`),
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.keyboard.press("Enter");
    await expect(original).not.toBeVisible();
    await page.getByRole("button", { name: "本人已满14周岁" }).click();
    await expect(
      page.getByRole("checkbox", { name: "已阅读个人信息处理说明" }),
    ).not.toBeChecked();
    await expect(page.getByRole("button", { name: "提交工单" })).toBeDisabled();
  }
  expect(errors).toEqual([]);
});
