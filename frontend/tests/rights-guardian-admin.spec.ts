import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";
import worker from "../../worker/src/index.js";
import { signJWT } from "../../worker/src/utils.js";
import { selectSharedOption } from "./helpers/select";

const api = "/api/rights/admin/guardian-consents";
const syntheticSecret = "isolated-rights-guardian-browser-only";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

async function fixture() {
  const d = new IsolatedD1();
  d.database.exec(
    fs.readFileSync(
      new URL("../../worker/schema.sql", import.meta.url),
      "utf8",
    ),
  );
  const insert = d.database.prepare(
    "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
  );
  for (const [id, role] of [
    [1, "Chairperson"],
    [2, "ExecutiveDeputyChair"],
    [3, "ExecutiveDeputyChair"],
  ] as const)
    insert.run(id, `合成核验员${id}`, "synthetic-only", role);
  const policy = {
    notice_version: "synthetic-guardian-browser-v1",
    privacy_notice: "合成测试告知版本，不属于真实生产审批。",
    retention_days: 30,
    allowed_handler_ids: [1, 2, 3],
    conflict_screener_ids: [2],
    approved_policy_reference: "SYNTHETIC-POLICY-001",
    anonymous_submission_enabled: true,
    guardian_consent_enabled: true,
    guardian_verifier_ids: [1, 2],
  };
  const contact = "合成已审批测试渠道";
  const env = {
    DB: d,
    JWT_SECRET: syntheticSecret,
    RIGHTS_DATA_KEY: randomBytes(32).toString("hex"),
    RIGHTS_POLICY_SHA256: sha(JSON.stringify(policy)),
    RIGHTS_CONTACT_SHA256: sha(contact),
    RIGHTS_ACCEPTANCE_ENABLED: "true",
    RIGHTS_PRIVACY_APPROVED: "true",
    RIGHTS_RECUSAL_POLICY_APPROVED: "true",
    RIGHTS_NOTIFICATION_CHANNEL_APPROVED: "true",
    RIGHTS_GUARDIAN_POLICY_APPROVED: "true",
    RIGHTS_CONTACT_APPROVED: "true",
  };
  const tokens = await Promise.all(
    [1, 2, 3].map((userId) => signJWT({ userId }, syntheticSecret)),
  );
  const configured = await worker.fetch(
    new Request("https://synthetic.example/api/rights/admin/config", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "If-Match": '"1"',
        Authorization: `Bearer ${tokens[0]}`,
      },
      body: JSON.stringify({
        ...policy,
        requested_open: true,
        confirmed_contact: contact,
      }),
    }),
    env,
    {},
  );
  expect(configured.status, await configured.clone().text()).toBe(200);
  async function install(page: Page, index: number) {
    await page.addInitScript(
      (value) => localStorage.setItem("admin_token", value),
      tokens[index],
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      async (route) => {
        const req = route.request();
        const headers = new Headers(req.headers());
        headers.set("CF-Connecting-IP", "192.0.2.61");
        const response = await worker.fetch(
          new Request(req.url(), {
            method: req.method(),
            headers,
            ...(req.postDataBuffer() ? { body: req.postDataBuffer()! } : {}),
          }),
          env,
          {},
        );
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: await response.text(),
        });
      },
    );
  }
  return { d, env, policy, install, tokens };
}

test("real browser and isolated D1: issue, independent reviewer, one-time display and revoke", async ({
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const { d, policy, install } = await fixture();
  const ctx1 = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const ctx2 = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: "dark",
  });
  try {
    const first = await ctx1.newPage();
    await install(first, 0);
    await first.goto("/admin?tab=rights");
    await first.getByRole("button", { name: "展开核验工作台" }).click();
    const issue = first.getByRole("form", { name: "登记监护同意核验" });
    const submit = issue.getByRole("button", { name: "登记核验依据" });
    await expect(submit).toBeDisabled();
    await selectSharedOption(
      issue.getByRole("combobox", { name: "核验事项用途" }),
      "record_access",
    );
    const applicantReceipt = randomBytes(32).toString("hex");
    await issue
      .getByRole("textbox", { name: "查询凭证承诺码" })
      .fill(sha(applicantReceipt));
    await issue
      .getByRole("textbox", { name: "初次核验中性证据索引" })
      .fill("SYNTHETIC-VERIFICATION-001");
    await issue.getByRole("checkbox", { name: /已经通过依法批准/ }).check();
    await expect(submit).toBeDisabled();
    await issue.getByRole("checkbox", { name: /已真实核实监护人/ }).check();
    await expect(submit).toBeEnabled();
    const createdResponse = first.waitForResponse(
      (r) => r.url().endsWith(api) && r.request().method() === "POST",
    );
    await submit.click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    const publicResult = await created.json();
    expect(publicResult.status).toBe("awaiting_independent_review");
    expect(publicResult).not.toHaveProperty("guardian_confirmation_token");
    const id = publicResult.consent_id;
    await expect(
      first.getByRole("status").filter({ hasText: id }),
    ).toContainText("待另一名人员独立核验");
    // Registration is confirmed by a real GET, so closing and reopening the
    // saved panel must not produce a false unsaved warning.
    let spurious = 0;
    const dismissUnexpected = async (
      prompt: import("@playwright/test").Dialog,
    ) => {
      spurious++;
      await prompt.dismiss();
    };
    first.on("dialog", dismissUnexpected);
    await first.getByRole("button", { name: "收起核验工作台" }).click();
    await first.getByRole("button", { name: "展开核验工作台" }).click();
    expect(spurious).toBe(0);
    // A separate unsaved issuance must not be mistaken for the read-only detail.
    await first
      .getByRole("textbox", { name: "初次核验中性证据索引" })
      .fill("SYNTHETIC-NEXT-DRAFT");
    await first.getByRole("button", { name: `核验详情 ${id}` }).click();
    const firstDetail = first.getByRole("region", { name: "监护同意核验详情" });
    await expect(firstDetail).toContainText("初次登记人不得核验自己登记的事项");
    await expect(
      firstDetail.getByRole("heading", { name: "监护同意核验详情" }),
    ).toBeFocused();
    await expect(
      firstDetail.getByRole("button", { name: "签发监护本人确认票" }),
    ).toHaveCount(0);
    await firstDetail.getByRole("button", { name: "返回核验登记" }).click();
    expect(spurious).toBe(0);
    await expect(
      first.getByRole("textbox", { name: "初次核验中性证据索引" }),
    ).toHaveValue("SYNTHETIC-NEXT-DRAFT");
    await first.getByRole("button", { name: "收起核验工作台" }).click();
    expect(spurious).toBe(1);
    await expect(
      first.getByRole("textbox", { name: "初次核验中性证据索引" }),
    ).toHaveValue("SYNTHETIC-NEXT-DRAFT");
    first.off("dialog", dismissUnexpected);
    first.once("dialog", (p) => p.accept());
    await first.getByRole("button", { name: "收起核验工作台" }).click();
    await first.getByRole("button", { name: "展开核验工作台" }).click();
    await first
      .locator(".rights-guardian")
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    await first.screenshot({
      path: testInfo.outputPath("rights-guardian-admin-desktop-light.png"),
    });
    await first.emulateMedia({ colorScheme: "dark" });
    await expect(first.locator("html")).toHaveAttribute("data-theme", "dark");
    await first.screenshot({
      path: testInfo.outputPath("rights-guardian-admin-desktop-dark.png"),
    });

    // A different approved officer uses the actual same isolated case and
    // receives the one-time capability only when independently confirming.
    const second = await ctx2.newPage();
    await install(second, 1);
    await second.goto("/admin?tab=rights");
    await second.getByRole("button", { name: "展开核验工作台" }).click();
    await second.getByRole("button", { name: `核验详情 ${id}` }).click();
    const secondDetail = second.getByRole("region", {
      name: "监护同意核验详情",
    });
    await expect(secondDetail).toContainText("SYNTHETIC-VERIFICATION-001");
    await secondDetail
      .getByRole("textbox", { name: "撤销核验中性证据索引" })
      .fill("SYNTHETIC-OTHER-DRAFT");
    const approval = secondDetail.getByRole("form", {
      name: "独立核验签发确认票",
    });
    await approval
      .getByRole("textbox", { name: "独立核验中性证据索引" })
      .fill("SYNTHETIC-INDEPENDENT-002");
    await expect(
      approval.getByRole("button", { name: "签发监护本人确认票" }),
    ).toBeDisabled();
    await approval.getByRole("checkbox", { name: /我已独立核实真实/ }).check();
    const approvalResponse = second.waitForResponse(
      (r) =>
        r.url().endsWith(`${api}/${id}/approve`) &&
        r.request().method() === "PUT",
    );
    await approval.getByRole("button", { name: "签发监护本人确认票" }).click();
    const actualApproved = await approvalResponse;
    expect(actualApproved.status()).toBe(200);
    const approved = await actualApproved.json();
    expect(approved.guardian_confirmation_token).toMatch(/^[a-f0-9]{64}$/);
    const secret = secondDetail.getByRole("textbox", {
      name: "一次性监护确认票",
    });
    await expect(secret).toHaveValue(approved.guardian_confirmation_token);
    expect(approved).not.toHaveProperty("guardian_consent_token");
    await expect(secondDetail).toContainText("待监护本人");
    // No token in storage or URL; the only visible one-time value is removed
    // immediately after deliberate dismissal. Screenshot excludes the secret.
    expect(
      await second.evaluate(
        (value) =>
          JSON.stringify(localStorage).includes(value) ||
          JSON.stringify(sessionStorage).includes(value) ||
          location.href.includes(value),
        approved.guardian_confirmation_token,
      ),
    ).toBe(false);
    await secondDetail
      .getByRole("button", { name: "已妥善交付或不再显示" })
      .click();
    await expect(secret).toHaveCount(0);
    await expect(secondDetail).toContainText("待监护本人确认");
    await expect(
      secondDetail.getByRole("textbox", { name: "撤销核验中性证据索引" }),
    ).toHaveValue("SYNTHETIC-OTHER-DRAFT");
    await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await second.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    ).toBe(true);
    await second.screenshot({
      path: testInfo.outputPath("rights-guardian-admin-mobile-dark.png"),
    });
    await second.emulateMedia({ colorScheme: "light" });
    await expect(second.locator("html")).toHaveAttribute("data-theme", "light");
    await second.screenshot({
      path: testInfo.outputPath("rights-guardian-admin-mobile-light.png"),
    });
    const revoke = secondDetail.getByRole("form", { name: "依法撤销监护同意" });
    await revoke
      .getByRole("textbox", { name: "撤销核验中性证据索引" })
      .fill("SYNTHETIC-WITHDRAWAL-003");
    await expect(
      revoke.getByRole("button", { name: "登记撤销" }),
    ).toBeDisabled();
    await revoke
      .getByRole("checkbox", { name: /已依法核实真实撤销依据/ })
      .check();
    const revokedResponse = second.waitForResponse(
      (r) =>
        r.url().endsWith(`${api}/${id}/revoke`) &&
        r.request().method() === "POST",
    );
    await revoke.getByRole("button", { name: "登记撤销" }).click();
    expect((await revokedResponse).status()).toBe(200);
    await expect(secondDetail).toContainText("已撤销");
    expect(
      d.database
        .prepare(
          "SELECT revoked_at,confirmed_at FROM rights_guardian_consents WHERE consent_id=?",
        )
        .get(id).revoked_at,
    ).not.toBeNull();
    expect(
      d.database
        .prepare(
          "SELECT consumed_at FROM rights_guardian_consents WHERE consent_id=?",
        )
        .get(id).consumed_at,
    ).toBeNull();
    expect(
      await second.evaluate(
        (value) =>
          document.body.textContent?.includes(value) ||
          JSON.stringify(localStorage).includes(value) ||
          JSON.stringify(sessionStorage).includes(value),
        approved.guardian_confirmation_token,
      ),
    ).toBe(false);
    expect(policy.notice_version).toBe("synthetic-guardian-browser-v1");
    let afterSavePrompts = 0;
    const dismissSaved = async (prompt: import("@playwright/test").Dialog) => {
      afterSavePrompts++;
      await prompt.dismiss();
    };
    second.on("dialog", dismissSaved);
    await secondDetail.getByRole("button", { name: "返回核验登记" }).click();
    await expect(secondDetail).toHaveCount(0);
    // Desktop mobile menu varies; direct normal router link is in the drawer.
    await second.getByRole("button", { name: "管理菜单" }).click();
    await second.getByRole("link", { name: "监督举报" }).click();
    await expect(second).toHaveURL(/tab=reports/);
    expect(afterSavePrompts).toBe(0);
    second.off("dialog", dismissSaved);
  } finally {
    await ctx1.close();
    await ctx2.close();
    d.close();
  }
});

test("real browser denies unapproved reviewer and hides disabled guardian intake", async ({
  page,
  browser,
}) => {
  const { d, env, install, tokens, policy } = await fixture();
  const ctx = await browser.newContext();
  try {
    await install(page, 2);
    const denied = page.waitForResponse(
      (r) => r.url().includes(api + "?") && r.request().method() === "GET",
    );
    await page.goto("/admin?tab=rights");
    expect((await denied).status()).toBe(403);
    await expect(
      page.getByRole("heading", { name: "未满十四周岁监护同意核验" }),
    ).toHaveCount(0);
    const allowed = await ctx.newPage();
    // Verified role still cannot start new verification while the real
    // acceptance configuration is closed, and an unapproved policy hides all.
    for (let i = 0; i < 11; i++) {
      const issued = await worker.fetch(
        new Request("https://synthetic.example" + api, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens[0]}`,
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            type: "record_access",
            notice_version: policy.notice_version,
            receipt_commitment: sha(randomBytes(32).toString("hex")),
            guardian_relationship_verified: true,
            guardian_consent_verified: true,
            verification_reference: `SYNTHETIC-ROWS-${i}`,
          }),
        }),
        env,
        {},
      );
      expect(issued.status).toBe(201);
    }
    env.RIGHTS_ACCEPTANCE_ENABLED = "false";
    await install(allowed, 0);
    await allowed.goto("/admin?tab=rights");
    await allowed.getByRole("button", { name: "展开核验工作台" }).click();
    await expect(allowed.getByText("暂不签发新的核验凭证")).toBeVisible();
    await expect(
      allowed.getByRole("form", { name: "登记监护同意核验" }),
    ).toHaveCount(0);
    const panel = allowed.locator(".rights-guardian");
    await expect(panel.getByText("共 11 项 · 第 1 / 2 页")).toBeVisible();
    await panel.getByRole("button", { name: "下一页" }).click();
    await expect(panel.getByText("共 11 项 · 第 2 / 2 页")).toBeVisible();
    await expect(panel.getByRole("button", { name: "下一页" })).toBeDisabled();
    env.RIGHTS_GUARDIAN_POLICY_APPROVED = "false";
    const noPolicy = allowed.waitForResponse(
      (r) => r.url().includes(api + "?") && r.request().method() === "GET",
    );
    await allowed.getByRole("button", { name: "刷新核验登记" }).click();
    expect((await noPolicy).status()).toBe(403);
    await expect(
      allowed.getByRole("heading", { name: "未满十四周岁监护同意核验" }),
    ).toHaveCount(0);
  } finally {
    await ctx.close();
    d.close();
  }
});
