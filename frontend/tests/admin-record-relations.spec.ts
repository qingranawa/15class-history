import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const staff = { id: 10, username: "synthetic-editor", role: "SupervisorGeneral", accessLevel: 3, rosterVerified: false };
const records = [1, 2, 3].map((id) => ({ id, revision: 1, author_id: 10, access_level: 0,
  title: `合成史事${id}`, grade: "八上", type: "zhengshi", status: "draft", date: "2025-09-04" }));

async function setup(page: Page) {
  const writes: { path: string; method: string; body: unknown }[] = [];
  await page.addInitScript(() => localStorage.setItem("admin_token", "synthetic-admin-token"));
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== "GET") {
      writes.push({ path, method, body: request.postDataJSON() as unknown });
      return route.fulfill({ json: { id: 1, revision: 2 } });
    }
    if (path === "/api/auth/me") return route.fulfill({ json: staff });
    if (path === "/api/records/1/versions") return route.fulfill({ json: [{ id: 11, revision: 1,
      record_id: 1, is_original: 1, is_default: 1, default_revision: 1, access_level: 0,
      sort_order: 0, status: "draft", name: "原文", body: "合成正文" }] });
    if (path === "/api/records/1/relations") return route.fulfill({ json: [{ id: 21, revision: 1,
      target_record_id: 2, title: "合成史事2", type: "zhengshi", relation_type: "前因", description: "原说明" }] });
    if (path === "/api/records/2") return route.fulfill({ json: { title: "合成史事2", content: "关联正文", notes: "" } });
    if (path === "/api/records") return route.fulfill({ json: records });
    return route.fulfill({ json: [] });
  });
  return writes;
}

test("后台菜单与史事编辑在桌面和移动端保持一致，取消不写入", async ({ page }) => {
  const writes = await setup(page);
  const screenshots = resolve(".ui-review", "admin-relations");
  await mkdir(screenshots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin.html?tab=records");
  await expect(page.getByRole("navigation", { name: "管理栏目" })).toBeVisible();
  await expect(page.getByRole("link", { name: "史事关联", exact: true })).toHaveCount(0);
  await page.screenshot({ path: resolve(screenshots, "desktop-navigation.png") });
  await page.getByRole("button", { name: "合成史事1", exact: true }).click();
  await page.getByRole("button", { name: "编辑原文" }).click();
  const dialog = page.getByRole("region", { name: "编辑史事" });
  await expect(dialog).toBeFocused();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(dialog.getByLabel("关联类型")).toHaveValue("前因");
  await dialog.getByRole("button", { name: "合成史事2", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "关联史事详情" })).toContainText("关联正文");
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.getByRole("dialog", { name: "关联史事详情" }).getByRole("button", { name: "关闭对话框" }).click();
  await dialog.getByLabel("说明").fill("暂存说明");
  await dialog.locator(".record-relation-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(screenshots, "desktop-editor.png") });
  page.once("dialog", (confirm) => void confirm.accept());
  await dialog.getByRole("button", { name: "退出编辑" }).click();
  expect(writes).toHaveLength(0);

  await page.setViewportSize({ width: 395, height: 651 });
  await page.getByRole("button", { name: "管理菜单" }).click();
  await expect(page.getByRole("navigation", { name: "管理栏目" })).toBeVisible();
  await expect(page.getByRole("link", { name: "史事关联", exact: true })).toHaveCount(0);
  await page.screenshot({ path: resolve(screenshots, "mobile-navigation.png") });
  await page
    .getByRole("dialog", { name: "管理菜单" })
    .getByRole("button", { name: "关闭对话框" })
    .click();
  await page.getByRole("button", { name: "编辑原文" }).click();
  await expect(dialog.getByLabel("说明")).toHaveValue("原说明");
  await dialog.locator(".record-relation-editor").scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(screenshots, "mobile-editor.png") });
  await dialog.getByLabel("说明").fill("保存说明");
  await dialog.getByRole("button", { name: "移除合成史事2的关联" }).click();
  await dialog.getByLabel("搜索史事").fill("合成史事3");
  await dialog.getByRole("combobox", { name: "选择关联史事" }).click();
  await page.getByRole("option", { name: "合成史事3 · 正史" }).click();
  await dialog.getByRole("button", { name: "新增关联" }).click();
  await dialog.getByRole("button", { name: "保存史事原文" }).click();
  await expect.poll(() => writes.length).toBe(3);
  expect(writes.map(({ method }) => method)).toEqual(["PUT", "DELETE", "POST"]);
});

test("旧史事关联入口跳转至草稿工作区", async ({ page }) => {
  await setup(page);
  await page.goto("/admin.html?tab=relations");
  await expect(page).toHaveURL(/tab=drafts/);
});
