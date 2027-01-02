import { test, expect } from "@playwright/test";

test("account security continues an explicitly initiated action once after actual confirmation responses", async ({
  page,
}) => {
  const second = Math.floor(Date.now() / 1000);
  let failNextStart = false;
  let currentProof = false,
    revocations = 0,
    starts = 0,
    verifies = 0,
    setups = 0,
    enables = 0;
  let enrolled = false;
  const nowTx = (transactionId: string) => ({
    transactionId,
    expiresAt: second + 600,
  });
  await page.addInitScript(() =>
    localStorage.setItem("site_token", "synthetic-continuity"),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      switch (path) {
        case "/api/auth/me":
          return route.fulfill({
            json: {
              id: 73,
              username: "synthetic_reader",
              role: "user",
              accessLevel: 1,
              rosterVerified: true,
            },
          });
        case "/api/auth/security":
          return route.fulfill({
            json: {
              password: { configured: true },
              email: { masked: null, verified: false },
              mfa: {
                totpEnabled: enrolled,
                passkeyCount: 0,
                recoveryCodesRemaining: enrolled ? 8 : 0,
              },
              policy: { requiredMethods: [], enrollmentRequired: false },
              session: {
                id: "current",
                authenticatedAt: second,
                expiresAt: second + 1200,
                methods: ["password"],
                assurance: "single",
              },
              available: {
                passkey: true,
                passkeyRegistration: true,
                voluntaryPasskeys: true,
                totp: true,
                voluntaryTotp: true,
                totpRegistration: true,
                recovery: true,
                emailOtp: false,
                turnstile: { enabled: false },
                socialProviders: [],
                unifiedAuth: true,
              },
            },
          });
        case "/api/auth/passkeys":
        case "/api/auth/security-events":
          return route.fulfill({ json: { items: [] } });
        case "/api/auth/sessions":
          return route.fulfill({
            json: {
              items: [
                {
                  id: "other",
                  current: false,
                  createdAt: second,
                  lastSeenAt: second,
                  expiresAt: second + 1200,
                  methods: ["password"],
                  assurance: "single",
                  deviceLabel: "合成其他设备",
                },
              ],
            },
          });
        case "/api/auth/trusted-devices":
          return route.fulfill({ json: { items: [] } });
        case "/api/auth/sessions/other":
          revocations++;
          return currentProof
            ? route.fulfill({ json: { ok: true } })
            : route.fulfill({
                status: 401,
                json: { code: "REAUTH_REQUIRED", purpose: "credential_change" },
              });
        case "/api/auth/reauth/start":
          starts++;
          if (failNextStart) {
            failNextStart = false;
            return route.fulfill({
              status: 503,
              json: { error: "synthetic test" },
            });
          }
          return route.fulfill({
            json: { ...nowTx("synthetic-reauth"), methods: ["password"] },
          });
        case "/api/auth/reauth/verify":
          verifies++;
          currentProof = true;
          return route.fulfill({ json: { ok: true } });
        case "/api/auth/mfa/totp/setup":
          setups++;
          return currentProof
            ? route.fulfill({
                json: {
                  ...nowTx("synthetic-setup"),
                  otpAuthUri:
                    "otpauth://totp/Synthetic?secret=JBSWY3DPEHPK3PXP",
                  manualKey: "JBSWY3DPEHPK3PXP",
                },
              })
            : route.fulfill({
                status: 401,
                json: { code: "REAUTH_REQUIRED", purpose: "credential_change" },
              });
        case "/api/auth/mfa/totp/enable":
          enables++;
          enrolled = true;
          return route.fulfill({
            json: {
              ok: true,
              recoveryCodes: ["SYNTHETIC-RECOVERY-ONE"],
              reloginRequired: true,
            },
          });
        default:
          return route.fulfill({
            status: 404,
            json: { error: "not in synthetic fixture" },
          });
      }
    },
  );
  await page.goto("/account?tab=security&security=sessions");
  await page.getByRole("button", { name: "注销", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "注销此会话", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "确认您的身份" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("当前密码")).toBeVisible();
  await page.getByRole("button", { name: "取消身份确认" }).click();
  expect(revocations).toBe(1);
  expect(starts).toBe(1);
  await expect(page.getByRole("button", { name: /用通行密钥/ })).toHaveCount(0);
  failNextStart = true;
  await page.getByRole("button", { name: "注销", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "注销此会话", exact: true })
    .click();
  await page.getByRole("button", { name: "重试获取验证方式" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("当前密码")
    .fill("synthetic-only-proof");
  await page
    .getByRole("button", { name: "继续验证", exact: true })
    .last()
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(verifications()).toEqual([3, 1]);
  function verifications() {
    return [revocations, verifies];
  }
  currentProof = false;
  await page.goto("/account?tab=security&security=totp");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "开始设置" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("当前密码")
    .fill("synthetic-only-proof");
  await page
    .getByRole("button", { name: "继续验证", exact: true })
    .last()
    .click();
  await expect(page.getByText("步骤 2 / 3：绑定验证器")).toBeVisible();
  expect(setups).toBe(2);
  await page.getByRole("dialog").getByLabel("动态验证码").fill("123456");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "验证并启用", exact: true })
    .click();
  await expect(page.getByText("SYNTHETIC-RECOVERY-ONE")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("SYNTHETIC-RECOVERY-ONE")).toBeVisible();
  expect(enables).toBe(1);
  expect(starts).toBe(4);
});
