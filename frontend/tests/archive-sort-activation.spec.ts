import { expect, test, type Page } from "@playwright/test";

const origin =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

async function ready(page: Page, failLoad = false) {
  let loads = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.origin === origin && url.pathname.startsWith("/api/"),
    async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      return route.fulfill({
        json: pathname === "/api/config/public" ? { defaultGrade: "八上" } : [],
      });
    },
  );
  await page.route(
    (url) =>
      url.origin === origin &&
      /\/(?:assets\/OrderSortOptions-[^/]+\.js|src\/features\/records\/OrderSortOptions\.tsx)$/.test(
        url.pathname,
      ),
    async (route) => {
      loads++;
      await hold;
      if (failLoad) await route.abort();
      else await route.continue();
    },
  );
  await page.goto(origin + "/?view=zhengshi");
  const trigger = page.getByRole("combobox", { name: "排序方式" });
  await expect(trigger).toHaveText("时间顺序");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(loads).toBe(0);
  return { trigger, release, started: () => loads };
}

for (const key of ["Enter", "Space", "ArrowDown", "ArrowUp"] as const) {
  test(
    "first archive sort activation by " +
      key +
      " loads and opens the real selector",
    async ({ page }) => {
      const { trigger, release, started } = await ready(page);
      try {
        await trigger.press(key);
        await expect.poll(started).toBe(1);
        await expect(trigger).toHaveAttribute("aria-busy", "true");
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
      } finally {
        release();
      }
      await expect(
        page.getByRole("option", { name: "时间顺序", exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.press("Enter");
      await page.getByRole("option", { name: "字数最多" }).click();
      await expect(trigger).toHaveText("字数最多");
      await expect(page).toHaveURL(/recordSort=length/);
      expect(started()).toBe(1);
    },
  );
}

test.describe("touch sorting", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("the first archive sort tap opens options without a second tap", async ({
    page,
  }) => {
    const { trigger, release, started } = await ready(page);
    try {
      await trigger.tap();
      await expect.poll(started).toBe(1);
      await expect(trigger).toHaveAttribute("aria-busy", "true");
    } finally {
      release();
    }
    const choice = page.getByRole("option", { name: "字数最多" });
    await expect(choice).toBeVisible();
    await choice.tap();
    await expect(trigger).toHaveText("字数最多");
    await expect(page).toHaveURL(/recordSort=length/);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(started()).toBe(1);
  });
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test.describe("archive sort loading feedback (" + reducedMotion + ")", () => {
    test.use({ reducedMotion, viewport: { width: 390, height: 844 } });
    test("announces delay and failure without shifting the mobile toolbar", async ({
      page,
    }) => {
      test.skip(
        process.env.REACT_TEST_DEV_SERVER === "1",
        "Covers the styles emitted by the production build.",
      );
      const { trigger, release, started } = await ready(page, true);
      const toolbar = page.locator(".archive-sort");
      await expect(
        toolbar.getByRole("button", { name: "当前升序，切换为降序" }),
      ).toBeVisible();
      await trigger.focus();
      const before = await toolbar.boundingBox();
      const beforeTrigger = await trigger.boundingBox();
      expect(before).not.toBeNull();
      expect(beforeTrigger).not.toBeNull();
      const status = toolbar.getByRole("status").filter({
        hasText: "正在打开排序选项",
      });
      const alert = toolbar.getByRole("alert").filter({
        hasText: "排序选项加载失败",
      });

      try {
        await trigger.press("Enter");
        await expect.poll(started).toBe(1);
        await expect(trigger).toHaveAttribute("aria-busy", "true");
        await expect(trigger).toBeFocused();
        await expect(status).toHaveCSS("position", "absolute");
        await expect(status).toHaveCSS("width", "1px");
        await expect(status).toHaveCSS("height", "1px");
        await expect(status).toHaveCSS("overflow", "hidden");
        const spinner = trigger.locator(".ui-select__icon > :first-child");
        await expect(spinner).toHaveCSS("width", "16px");
        await expect(spinner).toHaveCSS("height", "16px");
        await expect(spinner).toHaveCSS(
          "animation-name",
          reducedMotion === "reduce" ? "none" : "ui-spin",
        );
        await expect(spinner).toHaveAttribute("aria-hidden", "true");
        expect(await toolbar.boundingBox()).toEqual(before);
        expect(await trigger.boundingBox()).toEqual(beforeTrigger);
      } finally {
        release();
      }

      await expect(alert).toHaveCSS("position", "absolute");
      await expect(alert).toHaveCSS("width", "1px");
      await expect(alert).toHaveCSS("height", "1px");
      await expect(alert).toHaveCSS("overflow", "hidden");
      await expect(status).toHaveCount(0);
      await expect(trigger).not.toHaveAttribute("aria-busy", "true");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(trigger).toBeFocused();
      expect(await toolbar.boundingBox()).toEqual(before);
      expect(await trigger.boundingBox()).toEqual(beforeTrigger);
    });
  });
}
