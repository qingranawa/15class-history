import { expect, test as base, type Page } from "@playwright/test";
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const test = base.extend<{}, { harnessURL: string }>({
  harnessURL: [async ({}, use) => {
    const harness = fileURLToPath(new URL("./fixtures/serve-foundation-harness.mjs", import.meta.url));
    // Keep Vite and its native build plugins isolated from the Playwright runner.
    const child = fork(harness, { stdio: ["ignore", "ignore", "inherit", "ipc"], execArgv: [] });
    const exited = once(child, "exit");
    try {
      const port = new Promise<number>((resolve, reject) => {
        child.once("error", reject);
        child.once("message", (message: { port?: number }) => {
          if (typeof message?.port !== "number") reject(new Error("未取得试验夹具地址"));
          else resolve(message.port);
        });
      });
      const address = await Promise.race([port, exited.then(() => { throw new Error("试验夹具提前退出"); })]);
      await use(`http://127.0.0.1:${address}`);
    } finally {
      if (child.connected) child.disconnect();
      if (child.exitCode === null && child.signalCode === null) await exited;
    }
  }, { scope: "worker" }],
});

async function mountHarness(page: Page, harnessURL: string) {
  await page.goto(harnessURL);
  await page.evaluate(async () => {
    const { mountFoundationHarness } =
      await import("/tests/fixtures/foundation-harness.tsx");
    const container = document.createElement("div");
    container.id = "foundation-test-root";
    document.body.append(container);
    mountFoundationHarness(container);
  });
}

test("entry theme follows system preference and updates without a reload", async ({
  page, harnessURL,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await mountHarness(page, harnessURL);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(
    await page
      .locator("html")
      .evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--background").trim(),
      ),
  ).toBe("#20201f");

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(
    await page
      .locator("html")
      .evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--background").trim(),
      ),
  ).toBe("#f7f5ef");
});

test("dialog is modal, closes on Escape and restores focus", async ({
  page, harnessURL,
}) => {
  await mountHarness(page, harnessURL);
  await page.setViewportSize({ width: 390, height: 844 });
  const opener = page.getByRole("button", { name: "打开对话框" });
  await opener.click();

  const dialog = page.getByRole("dialog", { name: "合成对话框" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(
    true,
  );
  expect((await dialog.boundingBox())?.width).toBeLessThanOrEqual(358);
  await expect(dialog).toHaveAccessibleDescription("测试键盘关闭与焦点恢复。");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("notifications and shared loading, empty and error states expose usable semantics", async ({
  page, harnessURL,
}) => {
  await mountHarness(page, harnessURL);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("status").filter({ hasText: "合成加载状态" }),
  ).toHaveAttribute("aria-busy", "true");
  await expect(
    page.getByRole("main", { name: "公共组件合成测试" }),
  ).toContainText("合成空状态");
  const harness = page.getByRole("main", { name: "公共组件合成测试" });
  await expect(harness.getByRole("alert")).toContainText("合成错误状态");

  await harness.getByRole("button", { name: "重试" }).click();
  await expect(page.getByTestId("retry-count")).toHaveText("1");

  await page.getByRole("button", { name: "显示成功通知" }).click();
  const successToast = page.getByRole("status").filter({
    hasText: "合成成功通知",
  });
  await expect(successToast).toBeVisible();
  const toastBox = await successToast.boundingBox();
  expect(toastBox?.x).toBeGreaterThanOrEqual(0);
  expect((toastBox?.x ?? 0) + (toastBox?.width ?? 0)).toBeLessThanOrEqual(390);
  await successToast
    .getByRole("button", { name: "关闭通知：合成成功通知" })
    .click();
  await expect(successToast).toHaveCount(0);

  await page.getByRole("button", { name: "显示错误通知" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "合成错误通知" }),
  ).toBeVisible();
});
