import { expect, test } from "@playwright/test";

const baseURL =
  process.env.REACT_TEST_DEV_SERVER === "1"
    ? "http://127.0.0.1:4174"
    : "http://127.0.0.1:4173";

const syntheticIdentities = {
  "synthetic-token-a": {
    id: 71,
    username: "synthetic-editor-a",
    role: "DraftWriter",
    accessLevel: 2,
    rosterVerified: true,
  },
  "synthetic-token-b": {
    id: 72,
    username: "synthetic-reviewer-b",
    role: "Reviewer",
    accessLevel: 3,
    rosterVerified: false,
  },
} as const;

test("shell restores, switches and signs out synthetic identities", async ({
  page,
}) => {
  const started = new Map<string, () => void>();
  const releases = new Map<string, () => void>();
  const authTokens: string[] = [];
  const revokedTokens: string[] = [];

  await page.route("**/api/auth/me", async (route) => {
    const token = new Headers(route.request().headers()).get("authorization");
    const bearer = token?.replace(/^Bearer\s+/i, "") ?? "";
    authTokens.push(bearer);
    started.get(bearer)?.();

    await new Promise<void>((resolve) => releases.set(bearer, resolve));
    const identity =
      syntheticIdentities[bearer as keyof typeof syntheticIdentities];
    await route.fulfill({
      status: identity ? 200 : 401,
      contentType: "application/json",
      body: JSON.stringify(identity ?? { error: "invalid synthetic token" }),
    });
  });

  await page.route("**/api/auth/revoke-session", async (route) => {
    const token = new Headers(route.request().headers()).get("authorization");
    revokedTokens.push(token?.replace(/^Bearer\s+/i, "") ?? "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ revoked: true }),
    });
  });

  for (const token of Object.keys(syntheticIdentities)) {
    started.set(token, () => undefined);
  }
  let startA!: () => void;
  let startB!: () => void;
  const startedA = new Promise<void>((resolve) => {
    startA = resolve;
  });
  const startedB = new Promise<void>((resolve) => {
    startB = resolve;
  });
  started.set("synthetic-token-a", startA);
  started.set("synthetic-token-b", startB);

  await page.addInitScript(() => {
    localStorage.setItem("site_token", "synthetic-token-a");
  });
  await page.goto(baseURL);
  await startedA;
  await expect(
    page.getByText("正在确认登录状态", { exact: true }),
  ).toBeVisible();
  expect(await page.getByRole("button", { name: "退出登录" }).count()).toBe(0);
  releases.get("synthetic-token-a")?.();

  await expect(page.getByText("当前账户：synthetic-editor-a")).toBeVisible();
  await expect(
    page.getByText("服务端角色：DraftWriter · 权限级别：2"),
  ).toBeVisible();

  await page.evaluate(() => {
    const oldValue = localStorage.getItem("site_token");
    const newValue = "synthetic-token-b";
    localStorage.setItem("site_token", newValue);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "site_token",
        oldValue,
        newValue,
        storageArea: localStorage,
      }),
    );
  });

  await startedB;
  await expect(
    page.getByText("正在确认登录状态", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("synthetic-editor-a")).toHaveCount(0);
  releases.get("synthetic-token-b")?.();
  await expect(page.getByText("当前账户：synthetic-reviewer-b")).toBeVisible();
  await expect(
    page.getByText("服务端角色：Reviewer · 权限级别：3"),
  ).toBeVisible();

  for (const viewport of [
    { width: 320, height: 760 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
  }

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(
    page.getByRole("link", { name: "登录", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("synthetic-reviewer-b")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("site_token")),
  ).toBeNull();
  expect(authTokens).toEqual(["synthetic-token-a", "synthetic-token-b"]);
  expect(revokedTokens).toEqual(["synthetic-token-b"]);
});
