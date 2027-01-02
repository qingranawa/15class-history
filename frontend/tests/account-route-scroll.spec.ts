import { expect, test, type Page } from "@playwright/test";

const capabilities = {
  passkey: true,
  passkeyRegistration: true,
  totp: true,
  recovery: true,
  emailOtp: false,
  socialProviders: [],
  turnstile: { enabled: false },
  unifiedAuth: true,
  passwordWriteEnabled: true,
};
const seconds = 1798858800;
const activityRows = Array.from({ length: 20 }, (_, i) => ({
  id: `synthetic-event-${i}`,
  kind: "session_created",
  createdAt: seconds - i,
  deviceLabel: `合成设备 ${i + 1}`,
  method: null,
  methods: ["password"],
  result: "success",
}));
const submissions = Array.from({ length: 24 }, (_, i) => ({
  id: i + 1,
  submitter_id: 99,
  title: `合成稿件 ${i + 1}`,
  content: "仅用于界面滚动验收的合成测试文字。",
  decision: "pending",
  created_at: "2026-12-01",
  decision_at: null,
}));
async function fixture(page: Page) {
  let delayApplications = false;
  let identityId = 99;
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-account-scroll"),
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const send = (json: unknown) => route.fulfill({ json });
    switch (path) {
      case "/api/auth/me":
        return send({
          id: identityId,
          username:
            identityId === 99 ? "synthetic_scroll" : "synthetic_scroll_other",
          role: "user",
          accessLevel: 1,
          rosterVerified: true,
        });
      case "/api/auth/capabilities":
        return send(capabilities);
      case "/api/auth/security":
        return send({
          password: { configured: true },
          email: { masked: null, verified: false },
          mfa: {
            totpEnabled: true,
            passkeyCount: 1,
            recoveryCodesRemaining: 10,
          },
          policy: { requiredMethods: [], enrollmentRequired: false },
          session: {
            id: "synthetic-session",
            authenticatedAt: seconds,
            expiresAt: seconds + 1200,
            methods: ["password"],
            assurance: "single",
          },
          available: capabilities,
        });
      case "/api/auth/security-events":
        return send({ items: activityRows, nextCursor: null });
      case "/api/auth/passkeys":
        return send({
          items: [
            {
              id: "synthetic-passkey",
              name: "合成密钥",
              createdAt: seconds,
              lastUsedAt: null,
              deviceType: "multiDevice",
              backedUp: true,
              transports: ["internal"],
            },
          ],
        });
      case "/api/auth/sessions":
      case "/api/auth/trusted-devices":
      case "/api/auth/social/accounts":
        return send({ items: [] });
      case "/api/materials":
        return send(submissions);
      case "/api/plugin-credentials":
        return send([]);
      case "/api/mcp/public/grants":
        return send({ enabled: false, grants: [] });
      case "/api/recruitment/my/applications":
        if (delayApplications)
          await new Promise((resolve) => setTimeout(resolve, 850));
        return send({
          items: Array.from({ length: 20 }, (_, i) => ({
            application_id: `APP-00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
            role_id: "writer",
            status: "pending",
            workflow_status: "pending",
            revision: 1,
            created_at: "2026-12-01",
            updated_at: "2026-12-01",
            expires_at: null,
          })),
          total: 20,
          page: 1,
          page_size: 20,
        });
      case "/api/rights/mine":
      case "/api/publications/notices":
        return send({ items: [], total: 0, page: 1, page_size: 20 });
      case "/api/config/public":
        return send({});
      default:
        return route.fulfill({
          status: 404,
          json: { error: "Synthetic fixture not provided" },
        });
    }
  });
  return {
    delayApplications: () => {
      delayApplications = true;
    },
    switchIdentity: () => {
      identityId = 101;
    },
  };
}
const y = (page: Page) => page.evaluate(() => window.scrollY);
async function restore(page: Page, expected: number) {
  await expect
    .poll(async () => Math.abs((await y(page)) - expected))
    .toBeLessThanOrEqual(3);
}
async function workStart(page: Page) {
  const result = await page.evaluate(() => {
    const work = document.querySelector(".account-center-work")!;
    const height =
      document.querySelector(".site-header")?.getBoundingClientRect().height ??
      0;
    const top = scrollY + work.getBoundingClientRect().top - height - 12;
    return Math.min(
      Math.max(0, top),
      Math.max(0, document.documentElement.scrollHeight - innerHeight),
    );
  });
  await restore(page, result);
  return result;
}
for (const [width, height] of [
  [390, 844],
  [1440, 700],
] as const) {
  test(`account scroll remembers each route and history entry (${width}px)`, async ({
    page,
  }, info) => {
    const metrics: Record<string, number> = {};
    const data = await fixture(page);
    await page.setViewportSize({ width, height });
    await page.goto("/account?tab=security");
    const activity = page.locator('[data-security-view="activity"]');
    await expect(activity).toBeVisible();
    await activity.scrollIntoViewIfNeeded();
    // The captured offset is the actual visible click position, not a guessed one.
    metrics.directory = await y(page);
    expect(metrics.directory).toBeGreaterThan(0);
    const detailFrames = page.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const samples: number[] = [];
          const deadline = performance.now() + 3000;
          const sample = () => {
            if (
              new URLSearchParams(location.search).get("security") ===
                "activity" &&
              document.querySelector(".security-detail")
            )
              samples.push(window.scrollY);
            if (samples.length >= 8 || performance.now() > deadline)
              resolve(samples);
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }),
    );
    await activity.click();
    await expect(page.locator(".security-detail")).toBeVisible();
    await expect(page.getByText(/合成设备 20/)).toBeAttached();
    metrics.firstDetail = await workStart(page);
    expect(metrics.firstDetail).toBeGreaterThan(0);
    const detailSamples = await detailFrames;
    expect(detailSamples).toHaveLength(8);
    expect(
      detailSamples.every((position) => position > 0),
      `detail frames: ${detailSamples}`,
    ).toBe(true);
    console.log("detail-frames", width, info.project.name, detailSamples);
    await page.evaluate(() =>
      window.scrollTo({ top: 700, behavior: "instant" }),
    );
    await expect.poll(() => y(page)).toBeGreaterThan(500);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    metrics.detail = await y(page);
    await page.goBack();
    await expect(activity).toBeVisible();
    await restore(page, metrics.directory);
    await page.goForward();
    await expect(page.locator(".security-detail")).toBeVisible();
    await restore(page, metrics.detail);
    const breadcrumb = page
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "账户安全" });
    await breadcrumb.scrollIntoViewIfNeeded();
    metrics.breadcrumbClick = await y(page);
    const breadcrumbFrames = page.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const samples: number[] = [];
          const deadline = performance.now() + 3000;
          const sample = () => {
            if (
              new URLSearchParams(location.search).get("security") === null &&
              document.querySelector('[data-security-view="activity"]')
            )
              samples.push(window.scrollY);
            if (samples.length >= 8 || performance.now() > deadline)
              resolve(samples);
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }),
    );
    await breadcrumb.click();
    await expect(activity).toBeVisible();
    await restore(page, metrics.directory);
    metrics.returnDirectory = await y(page);
    const frames = await breadcrumbFrames;
    expect(frames).toHaveLength(8);
    const restored = frames.findIndex(
      (position) => Math.abs(position - metrics.directory!) <= 2,
    );
    expect(restored).toBeGreaterThanOrEqual(0);
    expect(
      frames
        .slice(restored)
        .every((position) => Math.abs(position - metrics.directory!) <= 2),
      `breadcrumb frames: ${frames}`,
    ).toBe(true);
    console.log(
      "breadcrumb-frames",
      width,
      info.project.name,
      metrics.breadcrumbClick,
      frames,
    );
    const password = page.locator('[data-security-view="password"]');
    await password.click();
    await expect(page.locator(".security-detail")).toBeVisible();
    metrics.shortDetail = await workStart(page);
    if (width < 640) {
      await page
        .getByRole("navigation", { name: "面包屑" })
        .getByRole("link", { name: "账户安全" })
        .click();
      await expect(activity).toBeVisible();
      await restore(page, metrics.directory);
    }
    await page
      .getByRole("navigation", { name: "面包屑" })
      .getByRole("link", { name: "个人事务中心" })
      .click();
    const deskNav = page.getByRole("navigation", { name: "个人事务分类" });
    await expect(deskNav).toBeVisible();
    await deskNav.getByRole("link", { name: "岗位申请", exact: true }).click();
    await expect(
      page.getByRole("link", { name: "查看申请详情与反馈" }).last(),
    ).toBeAttached();
    await page.mouse.move(width - 30, height - 30);
    await page.mouse.wheel(0, 700 - (await y(page)));
    await expect.poll(() => y(page)).toBeGreaterThan(500);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    metrics.applications = await y(page);
    data.delayApplications();
    await page.goBack();
    await expect(deskNav).toBeVisible();
    await page.goForward();
    await expect(
      page.locator('.account-center-work [aria-busy="true"]').first(),
    ).toBeVisible();
    await restore(page, metrics.applications);
    metrics.skeletonPosition = await y(page);
    await expect(
      page.getByRole("link", { name: "查看申请详情与反馈" }).last(),
    ).toBeAttached();
    await restore(page, metrics.applications);
    metrics.returnApplications = await y(page);
    console.log(
      "account-scroll",
      width,
      info.project.name,
      JSON.stringify(metrics),
    );
    await info.attach("account-scroll-positions", {
      body: JSON.stringify(metrics),
      contentType: "application/json",
    });
    await page.screenshot({
      path: info.outputPath(`account-restored-${width}.png`),
    });
  });
}

test("new authenticated scope does not inherit prior account scroll; external route still resets", async ({
  page,
}) => {
  const data = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/account?tab=security&security=activity");
  await expect(page.getByText(/合成设备 20/)).toBeAttached();
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
  await expect.poll(() => y(page)).toBeGreaterThan(500);
  data.switchIdentity();
  await page.evaluate(() => {
    const oldValue = localStorage.getItem("site_token");
    const newValue = "synthetic-account-scroll-other";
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
  await expect(
    page.getByLabel("账户菜单：synthetic_scroll_other"),
  ).toBeAttached();
  await expect(page.getByText(/合成设备 20/)).toBeAttached();
  const start = await workStart(page);
  expect(start).toBeLessThan(500);
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
  await expect.poll(() => y(page)).toBeGreaterThan(500);
  await page
    .locator(".site-header")
    .getByRole("link", { name: "首页", exact: true })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await restore(page, 0);
});
