import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { startAdminRecordFixture } from "../../tests/fixtures/admin-record-server.mjs";

test("真实受控文本附件上传、下载与移除", async ({ page }, info) => {
  test.setTimeout(90000);
  const f = await startAdminRecordFixture(0, true);
  try {
    f.db.database.exec(
      "INSERT INTO materials(id,title,submitter_id) VALUES(1,'合成受控素材',1); INSERT INTO audit_logs(user_id,action,target_type,target_id) VALUES(1,'create_material','material',1)",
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
    await page.goto("/admin?tab=materials");
    await page.getByRole("button", { name: "查看素材：合成受控素材" }).click();
    const panel = page.getByRole("region", { name: "受控文本附件" });
    await expect(
      panel.getByRole("button", { name: "上传文本附件" }),
    ).toBeVisible();
    const bytes = Buffer.from("合成测试，非真实史料。\n");
    await panel.getByLabel("选择文本附件").setInputFiles({
      name: "fixture.txt",
      mimeType: "text/plain",
      buffer: bytes,
    });
    await page.screenshot({ path: info.outputPath("synthetic-upload.png") });
    await panel.getByRole("button", { name: "上传文本附件" }).click();
    const downloadButton = panel.getByRole("button", { name: "下载文本附件" });
    await expect(downloadButton).toBeVisible();
    const pending = page.waitForEvent("download");
    await downloadButton.click();
    const downloaded = await pending;
    expect(downloaded.suggestedFilename()).toBe("fixture.txt");
    expect(await readFile((await downloaded.path())!)).toEqual(bytes);
    await page.screenshot({ path: info.outputPath("synthetic-stored.png") });
    page.once("dialog", (dialog) => dialog.accept());
    await panel.getByRole("button", { name: "移除附件" }).click();
    await expect(
      panel.getByRole("button", { name: "上传文本附件" }),
    ).toBeVisible();
    expect(
      f.db.database
        .prepare("SELECT COUNT(*) AS n FROM material_attachments")
        .get().n,
    ).toBe(0);
  } finally {
    await f.close();
  }
});
