import { test, expect, type Page } from "@playwright/test";

async function accountFixture(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-motion-account");
    const animate = Element.prototype.animate;
    const directions: string[] = [];
    Object.defineProperty(window, "__accountMotionDirections", {
      value: directions,
    });
    Element.prototype.animate = function (frames, options) {
      if (
        this.classList.contains("account-center-nav") ||
        this.classList.contains("account-center-work")
      ) {
        const transform = Array.isArray(frames)
          ? frames[0]?.transform
          : frames?.transform;
        if (transform)
          directions.push(
            String(Array.isArray(transform) ? transform[0] : transform),
          );
      }
      return animate.call(this, frames, options);
    };
  });
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me")
      return route.fulfill({
        json: {
          id: 99,
          username: "synthetic_reader",
          role: "user",
          accessLevel: 1,
          rosterVerified: true,
        },
      });
    return route.fulfill({ json: [] });
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("account-motion-feature"))
      requests.push(request.url());
  });
  return requests;
}

const directions = (page: Page) =>
  page.evaluate(
    () => Reflect.get(window, "__accountMotionDirections") as string[],
  );

for (const colorScheme of ["light", "dark"] as const) {
  test(`mobile account direction, cancellation and history (${colorScheme})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    const requests = await accountFixture(page);
    await page.goto("/account");
    const nav = page.getByRole("navigation", { name: "个人事务分类" });
    await expect(nav).toBeVisible();
    expect(requests).toHaveLength(0);
    await nav.getByRole("link", { name: "账户概览" }).click();
    await expect(
      page.getByRole("heading", { name: "synthetic_reader" }),
    ).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    // Wait for the optional feature to load; it must not restart this transition.
    await page.waitForTimeout(400);
    expect(await directions(page)).toEqual([]);
    const back = page.getByRole("link", { name: "个人事务中心", exact: true });
    await back.click();
    await expect(nav).toBeVisible();
    await expect(nav).toHaveAttribute("data-account-motion-enhanced", "");
    await expect.poll(() => directions(page)).toContain("translateX(-9px)");
    await expect
      .poll(() => nav.evaluate((el) => getComputedStyle(el).transform))
      .toBe("none");
    await nav.getByRole("link", { name: "账户概览" }).click();
    const work = page.locator(".account-center-work");
    await expect(work).toHaveAttribute("data-account-motion-enhanced", "");
    await expect.poll(() => directions(page)).toContain("translateX(9px)");
    await expect(
      page.getByRole("heading", { name: "synthetic_reader" }),
    ).toBeVisible();
    await page.goBack();
    await expect(nav).toBeVisible();
    await page.goForward();
    await expect(work).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(() =>
        work.evaluate((el) => [
          getComputedStyle(el).transform,
          getComputedStyle(el).opacity,
        ]),
      )
      .toEqual(["none", "1"]);
    const count = (await directions(page)).length;
    await back.click();
    await expect(nav).toBeVisible();
    expect(await nav.evaluate((el) => el.getAnimations().length)).toBe(0);
    expect(await directions(page)).toHaveLength(count);
    expect(requests).toHaveLength(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

for (const [width, reducedMotion] of [
  [1440, "no-preference"],
  [768, "no-preference"],
  [390, "reduce"],
] as const) {
  test(`no account Motion request at width ${width}, ${reducedMotion}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion });
    const requests = await accountFixture(page);
    await page.goto("/account");
    const nav = page.getByRole("navigation", { name: "个人事务分类" });
    await nav.getByRole("link", { name: "账户概览" }).click();
    await expect(
      page.getByRole("heading", { name: "synthetic_reader" }),
    ).toBeVisible();
    const work = page.locator(".account-center-work");
    expect(
      await work.evaluate((el) => [
        getComputedStyle(el).transform,
        getComputedStyle(el).opacity,
      ]),
    ).toEqual(["none", "1"]);
    expect(requests).toHaveLength(0);
    expect(await directions(page)).toEqual([]);
  });
}

test("optional feature failure retains immediate CSS navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const requests = await accountFixture(page);
  await page.route(/account-motion-feature[^/]*\.js/, (route) => route.abort());
  await page.goto("/account");
  const nav = page.getByRole("navigation", { name: "个人事务分类" });
  await nav.getByRole("link", { name: "账户概览" }).click();
  await expect(
    page.getByRole("heading", { name: "synthetic_reader" }),
  ).toBeVisible();
  await expect.poll(() => requests.length).toBe(1);
  await page.getByRole("link", { name: "个人事务中心", exact: true }).click();
  await expect(nav).toBeVisible();
  await expect(nav).not.toHaveAttribute("data-account-motion-enhanced");
  expect(await directions(page)).toEqual([]);
});
