import { expect, test } from "@playwright/test";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

test("常务副主任不能管理主任，访问等级自降保留并写安全审计", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const f = await startAdminRecordFixture();
  try {
    f.db.database.exec(
      "INSERT INTO users(id,username,password_hash,role,access_level) VALUES(4,'合成主任','test','Chairperson',3)",
    );
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      f.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const u = new URL(route.request().url());
      return route.fulfill({
        response: await route.fetch({ url: f.url + u.pathname + u.search }),
      });
    });
    await page.goto("/admin?tab=access");
    const main = page.getByRole("region", { name: "用户访问等级表格" });
    await expect(main).toBeVisible({ timeout: 15000 });
    const chair = main.getByRole("row").filter({ hasText: "合成主任" });
    await expect(chair.getByRole("button", { name: "调整" })).toHaveCount(0);
    const self = main.getByRole("row").filter({ hasText: "合成委员" });
    await self.getByRole("button", { name: "调整" }).click();
    const dialog = page.getByRole("dialog", { name: "调整用户访问等级" });
    await dialog.getByRole("combobox", { name: "目标访问等级" }).click();
    await expect(
      page.getByRole("option", { name: "Lv.5", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("option", { name: "Lv.0", exact: true }).click();
    await dialog.getByRole("button", { name: "确认调整" }).click();
    await expect(dialog).toHaveCount(0);
    const audit = JSON.parse(
      f.db.database
        .prepare(
          "SELECT details FROM audit_logs WHERE action='change_access_level' AND target_id=1",
        )
        .get().details,
    );
    expect(audit).toMatchObject({
      schema: "personnel-change/v1",
      field: "access_level",
      before: 1,
      after: 0,
      basis: { rule: "self_downgrade", revision: 1 },
    });
    const rejected = await fetch(f.url + "/api/users/4/access-level", {
      method: "PUT",
      headers: {
        Authorization: "Bearer " + f.tokens[0],
        "Content-Type": "application/json",
        "If-Match": '"1"',
        "Idempotency-Key": "c2-denied-fixture",
      },
      body: JSON.stringify({ accessLevel: 0 }),
    });
    expect(rejected.status).toBe(403);
    expect(
      f.db.database
        .prepare("SELECT count(*) AS n FROM audit_logs WHERE target_id=4")
        .get().n,
    ).toBe(0);
    // The fixture alone changes roles to test UI capability projection; all
    // real mutations above still passed through the actual Worker routes.
    f.db.database.exec("UPDATE users SET role='Chairperson' WHERE id=1");
    await page.reload();
    await expect(chair.getByRole("button", { name: "调整" })).toBeVisible({
      timeout: 15000,
    });
    f.db.database.exec("UPDATE users SET role='SupervisorGeneral' WHERE id=1");
    await page.reload();
    await expect(
      main
        .getByRole("row")
        .filter({ hasText: "合成读者" })
        .getByRole("button", { name: "调整" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      main
        .getByRole("row")
        .filter({ hasText: "合成监制" })
        .getByRole("button", { name: "调整" }),
    ).toHaveCount(0);
    await expect(chair.getByRole("button", { name: "调整" })).toHaveCount(0);
  } finally {
    await f.close();
  }
});

test("结构化权限变更前后与真实依据、重复和失败不产生审计副作用", async ({
  page,
}) => {
  const f = await startAdminRecordFixture();
  try {
    const send = (role: string, key: string, ifMatch: number) =>
      fetch(f.url + "/api/users/2/role", {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + f.tokens[0],
          "Content-Type": "application/json",
          "If-Match": `"${ifMatch}"`,
          "Idempotency-Key": key,
        },
        body: JSON.stringify({ role }),
      });
    expect((await send("Reviewer", "c2-role-fixture-001", 1)).status).toBe(200);
    expect(
      (await send("Reviewer", "c2-role-fixture-001", 1)).headers.get(
        "Idempotency-Replayed",
      ),
    ).toBe("true");
    expect(
      (await send("Chairperson", "c2-role-denied-fixture-001", 2)).status,
    ).toBe(403);
    const noop = await send("Reviewer", "c2-role-noop-fixture-001", 2);
    expect(await noop.json()).toMatchObject({ unchanged: true, revision: 2 });
    const logs = f.db.database
      .prepare(
        "SELECT details FROM audit_logs WHERE action='change_role' AND target_id=2",
      )
      .all();
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0].details)).toMatchObject({
      schema: "personnel-change/v1",
      field: "role",
      before: "user",
      after: "Reviewer",
      basis: { rule: "executive_deputy_without_chair", revision: 1 },
    });
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      f.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const u = new URL(route.request().url());
      return route.fulfill({
        response: await route.fetch({ url: f.url + u.pathname + u.search }),
      });
    });
    await page.goto("/admin?tab=logs");
    await page.getByRole("button", { name: "查看日志详情" }).first().click();
    const detail = page.getByRole("dialog", { name: "操作日志详情" });
    await expect(detail.getByText("普通用户 → 审定委员")).toBeVisible();
    await expect(detail.getByText(/常务副主任.*非主任/)).toBeVisible();
    await expect(detail.getByText(/基准修订/)).toBeVisible();
  } finally {
    await f.close();
  }
});

test("工作台区分真实零、配置未开放、未知统计及请求失败，不制造可用性", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const fixture = await startAdminRecordFixture();
  let mode: "known" | "unknown" | "error" | "denied" = "known";
  try {
    await page.addInitScript(
      (token) => localStorage.setItem("admin_token", token),
      fixture.tokens[0],
    );
    await page.route("**/api/**", async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/api/rights/admin/cases") {
        if (mode === "error") return route.fulfill({ status: 500, json: {} });
        if (mode === "denied") return route.fulfill({ status: 403, json: {} });
        return route.fulfill({
          json: {
            items: [],
            total: 0,
            page: 1,
            page_size: 1,
            statistics: {
              pending: 0,
              processing: 0,
              feedback: 0,
              closed: 0,
              ...(mode === "known" ? { active: 0 } : {}),
            },
          },
        });
      }
      if (u.pathname === "/api/rights")
        return route.fulfill({ json: { open: false } });
      return route.fulfill({
        response: await route.fetch({
          url: fixture.url + u.pathname + u.search,
        }),
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin?tab=dashboard");
    const task = page.locator(".dashboard-panel--tasks");
    await expect(
      task.getByRole("link", { name: "待受理工单 · 0" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      task.getByRole("link", { name: "待处理举报 · 0" }),
    ).toBeVisible();
    await expect(
      task.getByText("权利保障受理 · 新申请未配置或暂未开放"),
    ).toBeVisible();
    await expect(task.getByRole("link", { name: "登记素材" })).toBeVisible();
    await expect(task.getByRole("link", { name: "上传素材" })).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("dashboard-zero-config-mobile.png"),
    });
    mode = "unknown";
    await page.reload();
    await expect(
      task.getByRole("link", { name: "待处理举报 · 统计字段暂未提供" }),
    ).toBeVisible({ timeout: 15000 });
    mode = "error";
    await page.reload();
    await expect(
      task.getByRole("button", { name: "重试待受理工单" }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      task.getByRole("link", { name: "待受理工单 · 0" }),
    ).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("dashboard-failure-mobile.png"),
    });
    mode = "known";
    await task.getByRole("button", { name: "重试待受理工单" }).click();
    await expect(
      task.getByRole("link", { name: "待受理工单 · 0" }),
    ).toBeVisible();
    mode = "denied";
    await page.reload();
    await expect(
      task.getByText("当前账号未获此事项的办理授权。").first(),
    ).toBeVisible({ timeout: 20000 });
    await expect(task.getByRole("link", { name: /待受理工单/ })).toHaveCount(0);
  } finally {
    await fixture.close();
  }
});
