import { expect, test as base } from "@playwright/test";
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

// 预览仅在开发模式提供，使用隔离的 Vite 夹具验证真实页面。
const test = base.extend<{}, { previewURL: string }>({
  previewURL: [
    async ({}, use) => {
      const harness = fileURLToPath(
        new URL("./fixtures/serve-foundation-harness.mjs", import.meta.url),
      );
      const child = fork(harness, {
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        execArgv: [],
      });
      const exited = once(child, "exit");
      try {
        const port = new Promise<number>((resolve, reject) => {
          child.once("error", reject);
          child.once("message", (message: { port?: number }) => {
            if (typeof message?.port !== "number")
              reject(new Error("未取得预览地址"));
            else resolve(message.port);
          });
        });
        const address = await Promise.race([
          port,
          exited.then(() => {
            throw new Error("预览夹具提前退出");
          }),
        ]);
        await use(`http://127.0.0.1:${address}`);
      } finally {
        if (child.connected) child.disconnect();
        if (child.exitCode === null && child.signalCode === null) await exited;
      }
    },
    { scope: "worker" },
  ],
});

test("development UI preview renders shared controls, states and theme variants", async ({
  page,
  previewURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(previewURL + "/__ui-preview");
  await expect(
    page.getByRole("heading", { name: "共享界面组件" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开对话框" }).click();
  await expect(page.getByRole("dialog", { name: "对话框示例" })).toBeVisible();
  await page.getByRole("button", { name: "关闭对话框" }).click();
  await page.getByRole("tab", { name: "状态反馈" }).click();
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "暂时无法加载内容" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "切换至浅色主题" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.screenshot({
    path: "test-results/ui-components-preview-light-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 395, height: 651 });
  await page.screenshot({
    path: "test-results/ui-components-preview-light-mobile.png",
    fullPage: true,
  });
});
