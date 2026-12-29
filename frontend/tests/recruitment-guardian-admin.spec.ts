import { expect, test, type Page } from "@playwright/test";

const id = "RG-10000000-0000-4000-8000-000000000001";
const ref = "fixture-verified-01";
const grant = {
  grant_id: id,
  status: "pending",
  verification_reference: ref,
  verification_method: "in_person_verified",
  issued_by: 2,
  approved_by: null,
  created_at: "2026-12-29T00:00:00Z",
  expires_at: "2026-12-30T00:00:00Z",
  revision: 1,
};
async function attach(page: Page, ready = true) {
  let issue = 0,
    approval = 0,
    revoke = 0;
  let current = { ...grant };
  let issued: typeof grant | undefined;
  const token = "synthetic-confirmation-token-not-real";
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "fixture-guardian-review"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: 1,
            username: "合成主任",
            role: "Chairperson",
            accessLevel: 5,
            rosterVerified: false,
          },
        });
      if (path === "/api/recruitment/admin/config")
        return route.fulfill({ json: { notice_version: "fixture-policy" } });
      const base = "/api/recruitment/admin/guardian-grants";
      if (path === base && method === "GET") {
        return route.fulfill(
          ready
            ? {
                json: {
                  items: [
                    current,
                    ...(issued ? [issued] : []),
                    {
                      ...grant,
                      grant_id: "RG-20000000-0000-4000-8000-000000000002",
                      issued_by: 1,
                    },
                  ],
                  total: issued ? 3 : 2,
                },
              }
            : { status: 503, json: { error: "not configured" } },
        );
      }
      if (path === base && method === "POST") {
        issue++;
        expect(route.request().headers()["idempotency-key"]).toMatch(
          /^[0-9a-f-]{36}$/,
        );
        expect(route.request().postDataJSON()).toMatchObject({
          name: "合成申请人",
          email: "fixture@example.invalid",
          verification_reference: "fixture-first-01",
          identity_verified: true,
          relationship_verified: true,
          private_channel_verified: true,
          precheck_consent_verified: true,
          notice_version: "fixture-policy",
        });
        issued = {
          ...grant,
          grant_id: "RG-30000000-0000-4000-8000-000000000003",
          issued_by: 1,
          verification_reference: "fixture-first-01",
        };
        return route.fulfill({ status: 201, json: issued });
      }
      if (path === base + "/" + id + "/approve") {
        approval++;
        expect(route.request().headers()["if-match"]).toBe('"1"');
        expect(route.request().headers()["idempotency-key"]).toMatch(
          /^[0-9a-f-]{36}$/,
        );
        expect(route.request().postDataJSON()).toEqual({
          verification_reference: ref,
          independent_verified: true,
        });
        current = { ...current, status: "approved", revision: 2 };
        return route.fulfill({
          json: {
            ...current,
            approved_by: 1,
            guardian_confirmation_token: token,
          },
        });
      }
      if (path === base + "/" + id + "/revoke") {
        revoke++;
        expect(route.request().headers()["if-match"]).toBe('"2"');
        current = { ...current, status: "revoked", revision: 3 };
        return route.fulfill({ json: current });
      }
      if (path === "/api/recruitment/admin/applications")
        return route.fulfill({
          json: { items: [], total: 0, page: 1, page_size: 20 },
        });
      return route.fulfill({ json: [] });
    },
  );
  return { token, counts: () => ({ issue, approval, revoke }) };
}

test("监护核验真实双阶段交互、私人确认凭据和撤销", async ({ page }) => {
  const fixture = await attach(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/admin?tab=recruitment");
  await page.getByRole("button", { name: "监护核验", exact: true }).click();
  await expect(page.getByText("需由两名不同的获准人员实际核验")).toBeVisible();
  await page.getByLabel("申请人姓名").fill("合成申请人");
  await page.getByLabel("申请人联系邮箱").fill("fixture@example.invalid");
  await page.getByLabel("核验依据编号").fill("fixture-first-01");
  const issue = page.getByRole("button", { name: "登记首次核验", exact: true });
  await expect(issue).toBeDisabled();
  for (const label of [
    "已实际核验监护人身份",
    "已实际核验监护关系",
    "已实际核验私有确认渠道",
    "已核验监护人同意最小核验信息处理",
  ]) {
    await page.getByLabel(label).check();
  }
  await issue.click();
  await expect.poll(() => fixture.counts().issue).toBe(1);
  await expect(page.getByLabel("申请人姓名")).toHaveValue("");
  const target = page.getByRole("row").filter({ hasText: id });
  const own = page.getByRole("row").filter({ hasText: "RG-20000000" });
  await expect(own.getByRole("button", { name: "独立复核" })).toHaveCount(0);
  await target.getByRole("button", { name: "独立复核" }).click();
  const confirm = page.getByRole("dialog", { name: "独立核验确认" });
  await expect(
    confirm.getByRole("button", { name: "确认并签发" }),
  ).toBeDisabled();
  await confirm
    .getByLabel("已独立查核同一真实证据，确认监护关系及私有渠道")
    .check();
  await confirm.getByRole("button", { name: "确认并签发" }).click();
  const secret = page.getByRole("dialog", { name: "私有监护确认凭据" });
  await expect(secret.getByLabel("一次性确认凭据")).toHaveValue(fixture.token);
  await expect.poll(() => fixture.counts().approval).toBe(1);
  expect(
    await page.evaluate(
      () => JSON.stringify(localStorage) + JSON.stringify(sessionStorage),
    ),
  ).not.toContain(fixture.token);
  await secret.getByRole("button", { name: "已安全交接或关闭" }).click();
  await expect(page.getByText(fixture.token)).toHaveCount(0);
  await target.getByRole("button", { name: "撤销核验" }).click();
  await expect.poll(() => fixture.counts().revoke).toBe(1);
  await expect(target.getByText("已撤销")).toBeVisible();
});

test("未开通核验政策时不显示申请人采集或签发入口", async ({ page }) => {
  const fixture = await attach(page, false);
  await page.goto("/admin?tab=recruitment");
  await page.getByRole("button", { name: "监护核验", exact: true }).click();
  await expect(
    page.getByText("尚无可用的监护核验办理权限或已批准渠道"),
  ).toBeVisible();
  await expect(page.getByLabel("申请人姓名")).toHaveCount(0);
  expect(fixture.counts()).toEqual({ issue: 0, approval: 0, revoke: 0 });
});
