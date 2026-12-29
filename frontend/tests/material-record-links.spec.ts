import { expect, test } from "@playwright/test";
test("素材工作台实际关联与解除，保留史事及素材原始状态", async ({ page }) => {
  let linked = false,
    revision = 1,
    mutations = 0;
  const material = {
    id: 51,
    title: "合成来源素材",
    content: "合成原始正文",
    material_type: "text",
    file_url: "",
    submitter_id: 2,
    submitter_name: "合成账号",
    status: "organized",
    decision: "accepted",
    created_at: "2026-12-29",
    revision: 1,
  };
  const record = { id: 71, title: "合成史事", status: "draft", revision: 2 };
  await page.addInitScript(() =>
    localStorage.setItem("admin_token", "synthetic-material-relation"),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 1,
          username: "合成管理者",
          role: "SupervisorGeneral",
          accessLevel: 2,
          rosterVerified: false,
        },
      });
    if (url.pathname === "/api/materials")
      return route.fulfill({ json: [{ ...material, revision }] });
    if (url.pathname === "/api/materials/51/records")
      return route.fulfill({
        json: {
          items: linked ? [record] : [],
          choices: linked ? [] : [record],
          total: linked ? 0 : 1,
          page: 1,
          page_size: 20,
          revision,
        },
      });
    if (url.pathname === "/api/materials/51/records/71") {
      expect(route.request().headers()["if-match"]).toBe(`"${revision}"`);
      expect(route.request().headers()["idempotency-key"]).toMatch(
        /^[a-f0-9-]{36}$/,
      );
      expect(route.request().postDataJSON()).toEqual({ record_revision: 2 });
      linked = route.request().method() === "PUT";
      mutations++;
      revision++;
      return route.fulfill({
        json: { material_id: 51, record_id: 71, linked, revision },
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/admin?tab=materials");
  await page
    .getByRole("button", { name: "查看素材：合成来源素材" })
    .click({ timeout: 15000 });
  const detail = page.getByRole("dialog", { name: "素材详情" });
  await detail.getByRole("button", { name: "管理关联史事" }).click();
  await expect(
    detail.getByRole("link", { name: "新建稿件（创建后返回关联）" }),
  ).toHaveAttribute("href", "/admin?tab=drafts&action=create");
  await detail.getByRole("button", { name: "关联", exact: true }).click();
  await expect(detail.getByText("已核实史事关联。")).toBeVisible();
  await expect(detail.getByText("#71 · 合成史事")).toBeVisible();
  await expect(detail.getByText("已采纳", { exact: true })).toBeVisible();
  await expect(detail.getByText("已整理", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await detail.getByRole("button", { name: "解除关联" }).click();
  await expect(detail.getByText("已核实关联解除。")).toBeVisible();
  await expect(detail.getByText("暂无可管理的关联。")).toBeVisible();
  expect(mutations).toBe(2);
});
