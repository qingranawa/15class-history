import { expect, test } from "@playwright/test";

test("the desktop indicator activates only after navigation, with immediate CSS fallback and reduced-motion reset", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => route.fulfill({ json: [] }),
  );
  const motionRequests: string[] = [];
  const motionRequest =
    /(?:HeaderMotionIndicator|header-motion-dom-layout)[^/]*\.js/;
  page.on("request", (request) => {
    if (motionRequest.test(request.url())) motionRequests.push(request.url());
  });
  let allow = () => {};
  let requested = false;
  const gate = new Promise<void>((resolve) => {
    allow = resolve;
  });
  await page.route(/HeaderMotionIndicator[^/]*\.js/, async (route) => {
    requested = true;
    await gate;
    await route.continue();
  });
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "班史辅助导航" });
  await expect(navigation.getByRole("link", { name: "首页" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(motionRequests).toHaveLength(0);
  await navigation.getByRole("link", { name: "公告" }).click();
  await expect(navigation.getByRole("link", { name: "公告" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    navigation.locator("[data-header-motion-indicator]"),
  ).toHaveCount(0);
  const css = await navigation
    .locator('[aria-current="page"] .site-navigation__link-label')
    .evaluate((el) => getComputedStyle(el, "::after").height);
  expect(css).toBe("2px");
  allow();
  await expect.poll(() => requested).toBe(true);
  await expect(
    navigation.locator("[data-header-motion-indicator]"),
  ).toHaveCount(1);
  await navigation.getByRole("link", { name: "指南" }).click();
  await expect(navigation.getByRole("link", { name: "指南" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    navigation.locator('[aria-current="page"] [data-header-motion-indicator]'),
  ).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    navigation.locator("[data-header-motion-indicator]"),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = page.getByRole("button", { name: "打开导航菜单" });
  await trigger.click();
  await expect(navigation.getByRole("link", { name: "指南" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("desktop shared underline visibly travels and rapid route changes settle at the true current label", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => route.fulfill({ json: [] }),
  );
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "班史辅助导航" });
  await nav.getByRole("link", { name: "公告" }).click();
  await expect(nav.locator("[data-header-motion-indicator]")).toHaveCount(1);
  const samples = await nav.evaluate(async (node) => {
    const current = () =>
      node
        .querySelector<HTMLElement>("[data-header-motion-indicator]")!
        .getBoundingClientRect().left;
    const start = current();
    const guide = node.querySelector<HTMLAnchorElement>('a[href="/guide"]')!;
    const dest = guide
      .querySelector<HTMLElement>(".site-navigation__link-label")!
      .getBoundingClientRect().left;
    guide.click();
    const points: number[] = [];
    for (let i = 0; i < 20; i++)
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          const line = node.querySelector<HTMLElement>(
            "[data-header-motion-indicator]",
          );
          if (line) points.push(line.getBoundingClientRect().left);
          resolve();
        }),
      );
    return { start, dest, points };
  });
  expect(
    samples.points.some(
      (point) =>
        point > Math.min(samples.start, samples.dest) + 2 &&
        point < Math.max(samples.start, samples.dest) - 2,
    ),
  ).toBe(true);
  await nav.getByRole("link", { name: "首页" }).click();
  await nav.getByRole("link", { name: "编纂宪章" }).click();
  await nav.getByRole("link", { name: "公告" }).click();
  await expect(nav.getByRole("link", { name: "公告" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    nav.locator('[aria-current="page"] [data-header-motion-indicator]'),
  ).toHaveCount(1);
  await expect
    .poll(async () =>
      nav
        .locator('[aria-current="page"] .site-navigation__link-label')
        .evaluate((label) =>
          Math.abs(
            label.getBoundingClientRect().left -
              label
                .querySelector("[data-header-motion-indicator]")!
                .getBoundingClientRect().left,
          ),
        ),
    )
    .toBeLessThanOrEqual(1);
});
