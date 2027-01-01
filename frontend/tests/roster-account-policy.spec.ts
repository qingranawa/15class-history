import { expect, test } from "@playwright/test";

test("existing synthetic member can confirm self-unbinding, then sees only cooldown and unavailable verification notice", async ({
  page,
}) => {
  let bound = true;
  let mutations = 0;
  const cooldownUntil = Math.floor(Date.now() / 1000) + 7 * 86400;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-roster-account"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      switch (new URL(route.request().url()).pathname) {
        case "/api/auth/me":
          return route.fulfill({
            json: {
              id: 97,
              username: "synthetic_member",
              role: "SupervisorGeneral",
              accessLevel: bound ? 1 : 0,
              rosterVerified: bound,
            },
          });
        case "/api/auth/capabilities":
          return route.fulfill({ json: { unifiedAuth: false } });
        case "/api/auth/roster/identity":
          return route.fulfill({
            json: {
              rosterVerified: bound,
              rosterIdentity: bound
                ? { examNo: "0000000000", legalName: "Synthetic member" }
                : null,
              attemptsRemaining: 5,
              retryAt: null,
              cooldownUntil: bound ? null : cooldownUntil,
            },
          });
        case "/api/auth/roster/unbind":
          mutations++;
          expect(route.request().postDataJSON()).toEqual({
            confirm: true,
            currentPassword: "synthetic local confirmation",
          });
          bound = false;
          return route.fulfill({
            json: { rosterVerified: false, cooldownUntil },
          });
        default:
          return route.fulfill({
            status: 404,
            json: { error: "no synthetic fixture" },
          });
      }
    },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account?tab=identity");
  await expect(page.getByText("Synthetic member")).toBeVisible();
  await page.getByRole("button", { name: "解除班级身份绑定" }).click();
  await expect(page.getByText(/原账户进入7天冷却/)).toBeVisible();
  await expect(page.getByRole("button", { name: "确认解绑" })).toBeVisible();
  expect(mutations).toBe(0);
  await page
    .locator('input[name="currentPassword"]')
    .fill("synthetic local confirmation");
  await page.getByRole("button", { name: "确认解绑" }).click();
  await expect(page.getByText(/班级身份：未激活/)).toBeVisible();
  await expect(page.getByText(/冷却期至/)).toBeVisible();
  await expect(page.getByText(/在线核验暂不可用/)).toBeVisible();
  await expect(
    page.locator('input[name="legalName"], input[name="examNo"]'),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "激活班级身份" })).toHaveCount(
    0,
  );
  expect(mutations).toBe(1);
});
