import { expect, test } from "@playwright/test";

const positions = [
  ["collector", "执书委员"],
  ["writer", "执笔委员"],
  ["reviewer", "审定委员"],
  ["publicity", "宣传委员"],
] as const;

for (const [index, [roleId, roleName]] of positions.entries()) {
  test(`开放岗位 ${roleName} 可提交申请并进入查询`, async ({
    page,
    baseURL,
  }) => {
    const id = "APP-12345678-1234-4234-8234-123456789012";
    const credential = "d".repeat(64);
    let writes = 0;
    await page.setViewportSize(
      index % 2 === 0
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
    );
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(baseURL!).origin) return route.abort();
      if (url.pathname === "/api/recruitment")
        return route.fulfill({
          json: {
            open: true,
            workflow_enabled: true,
            notice_version: "fixture-positions-v1",
            privacy_notice: "合成测试信息处理说明",
            withdrawal_supported: true,
            direct_application_min_age: 14,
            contacts: [],
            roles: positions.map(([id, name]) => ({
              id,
              name,
              description: "合成岗位",
              duties: [],
              requirements: [],
              collaboration: "合成岗位协作",
              workload: null,
              status: "recruiting",
            })),
          },
        });
      if (url.pathname === "/api/recruitment/applications") {
        writes++;
        expect(request.method()).toBe("POST");
        expect(request.headers()["idempotency-key"]).toMatch(
          /^[a-f0-9-]{36}$/i,
        );
        expect(request.postDataJSON()).toMatchObject({
          role_id: roleId,
          consent: true,
          notice_version: "fixture-positions-v1",
          age_14_or_over: true,
        });
        return route.fulfill({
          status: 201,
          json: {
            application_id: id,
            role_id: roleId,
            status: "pending",
            workflow_status: "pending",
            mail_status: "sent",
            withdrawal_token: credential,
          },
        });
      }
      if (url.pathname.startsWith("/api/"))
        return route.fulfill({ status: 401, json: { error: "合成匿名会话" } });
      return route.continue();
    });
    await page.goto(`/joinus/apply?position=${roleId}`);
    await page.getByRole("button", { name: "我已满14周岁，继续申请" }).click();
    await expect(page.getByRole("combobox", { name: "意向岗位" })).toHaveText(
      roleName,
    );
    await page.getByRole("button", { name: "提交申请", exact: true }).click();
    await expect(page.getByText("请填写姓名")).toBeVisible();
    expect(writes).toBe(0);
    await page.getByLabel(/姓名/).fill("合成申请人");
    await page.getByLabel(/联系邮箱/).fill("fixture@example.invalid");
    await page.getByLabel(/申请理由/).fill("合成申请理由");
    await page.getByLabel(/岗位理解/).fill("合成岗位理解");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "提交申请", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "申请已受理" }),
    ).toBeVisible();
    await expect(page.getByText(`申请岗位：${roleName}`)).toBeVisible();
    expect(writes).toBe(1);
    await page.getByRole("link", { name: "查询申请进度" }).click();
    await expect(page).toHaveURL(/\/joinus\/apply\?view=mine$/);
    await expect(page.getByLabel("受理凭据", { exact: true })).toHaveValue("");
    expect(page.url()).not.toContain(credential);
  });
}
