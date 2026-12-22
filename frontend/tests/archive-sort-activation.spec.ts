import { expect, test, type Page } from "@playwright/test";

const origin =
  process.env.REACT_TEST_BASE_URL ??
  (process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173");

async function ready(page: Page) {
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
      await route.continue();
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
