import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { generate, generateSecret } from "otplib";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";

for (const backend of ["Worker", "Pages"] as const) {
  test(
    backend +
      " real synthetic password/TOTP stages and recovery stay in the correct login flow",
    async ({ page }, info) => {
      test.setTimeout(90_000);
      const DB = new IsolatedD1();
      const origin =
        backend === "Worker"
          ? "https://history.qingran.vip"
          : "https://history.qing-ran.cn";
      const cookies = new Map<string, string>();
      const env = {
        DB,
        JWT_SECRET: "synthetic-local-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_PASSKEY_ENABLED: "false",
        AUTH_TOTP_ENABLED: "false",
        AUTH_FACTORS_KEY: "ab".repeat(32),
      };
      try {
        DB.database.exec(
          readFileSync(
            new URL("../../worker/schema.sql", import.meta.url),
            "utf8",
          ),
        );
        const { hashPassword } = await import("../../worker/src/utils.js");
        const { seal, digest, randomHex } =
          await import("../../worker/src/auth/factor-primitives.js");
        const { default: worker } = await import("../../worker/src/index.js");
        const { onRequest: pages } =
          await import("../../functions/api/[[path]].js");
        const password = "isolated-stage-test";
        const secret = generateSecret();
        const recovery = randomHex(16);
        const set = DB.database.prepare(
          "UPDATE system_config SET config_value=? WHERE config_key=?",
        );
        set.run("synthetic approved test", "auth_voluntary_totp_decision");
        set.run("1", "auth_voluntary_totp_started");
        set.run("open", "auth_voluntary_totp_enrollment");
        DB.database
          .prepare(
            "INSERT INTO users(id,username,password_hash,role) VALUES(81,'synthetic_ordinary',?,'user'),(82,'synthetic_recovery',?,'user'),(83,'synthetic_password',?,'user'),(84,'synthetic_staff',?,'user')",
          )
          .run(
            await hashPassword(password),
            await hashPassword(password),
            await hashPassword(password),
            await hashPassword(password),
          );
        for (const id of [81, 82, 84])
          DB.database
            .prepare(
              "INSERT INTO auth_voluntary_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step) VALUES(?,?,'v1',?,0)",
            )
            .run(
              id,
              await seal(env, "totp-voluntary:" + id, secret),
              Math.floor(Date.now() / 1000),
            );
        DB.database
          .prepare(
            "INSERT INTO auth_voluntary_recovery_codes(id,user_id,code_hash,created_at) VALUES('synthetic-recovery-row',82,?,?)",
          )
          .run(
            await digest(env, "recovery-voluntary:82", recovery),
            Math.floor(Date.now() / 1000),
          );
        DB.database
          .prepare(
            "INSERT INTO auth_voluntary_recovery_codes(id,user_id,code_hash,created_at) VALUES('synthetic-staff-recovery-row',84,?,?)",
          )
          .run(
            await digest(env, "recovery-voluntary:84", recovery),
            Math.floor(Date.now() / 1000),
          );
        // A subsequently appointed member keeps their factor but is not eligible
        // for the ordinary account's online recovery route.
        DB.database
          .prepare("UPDATE users SET role='Reviewer' WHERE id=84")
          .run();
        // Local browser transport relays in-memory synthetic cookies to actual backend
        // functions at their approved origins. No live HTTP request reaches either domain.
        const dispatch = async (
          path: string,
          method: string,
          body: string | null = null,
          sourceHeaders: Record<string, string> = {},
        ) => {
          const headers = new Headers(sourceHeaders);
          headers.set("Origin", origin);
          headers.delete("Cookie");
          if (cookies.size)
            headers.set(
              "Cookie",
              [...cookies.entries()].map(([k, v]) => k + "=" + v).join("; "),
            );
          const request = new Request(origin + path, {
            method,
            headers,
            ...(body !== null && method !== "GET" && method !== "HEAD"
              ? { body }
              : {}),
          });
          const result =
            backend === "Worker"
              ? await worker.fetch(request, env, { waitUntil() {} })
              : await pages({
                  request,
                  env,
                  params: { path: path.split("?")[0].slice(5).split("/") },
                  waitUntil() {},
                });
          for (const token of result.headers.getSetCookie()) {
            const first = token.split(";")[0],
              sep = first.indexOf("=");
            if (sep < 0) continue;
            const name = first.slice(0, sep),
              value = first.slice(sep + 1);
            if (value) cookies.set(name, value);
            else cookies.delete(name);
          }
          return result;
        };
        await page.route(
          (url) => url.pathname.startsWith("/api/"),
          async (route) => {
            const request = route.request(),
              url = new URL(request.url());
            const response = await dispatch(
              url.pathname + url.search,
              request.method(),
              request.postData(),
              request.headers(),
            );
            await route.fulfill({
              status: response.status,
              body: await response.text(),
              contentType:
                response.headers.get("content-type") ?? "application/json",
            });
          },
        );
        let pendingModuleRequestedAt: number | undefined;
        let loginRespondedAt: number | undefined;
        page.on("request", (request) => {
          if (new URL(request.url()).pathname.includes("PendingFactor"))
            pendingModuleRequestedAt ??= performance.now();
        });
        page.on("response", (response) => {
          if (new URL(response.url()).pathname === "/api/auth/login")
            loginRespondedAt ??= performance.now();
        });
        await page.emulateMedia({
          colorScheme: backend === "Worker" ? "dark" : "light",
        });
        const desktopViewports = [
          { width: 1440, height: 900 },
          { width: 1280, height: 720 },
          { width: 1024, height: 600 },
        ];
        const brand = page.locator(".editorial-auth__brand");
        const brandGeometry = async () =>
          brand.evaluate(async (el) => {
            await document.fonts.ready;
            return [
              el,
              ...el.querySelectorAll(
                ".editorial-auth__mark,.editorial-auth__eyebrow,.editorial-auth__title,.editorial-auth__identity",
              ),
            ].map((node) => {
              const rect = node.getBoundingClientRect();
              return {
                x: rect.x + scrollX,
                y: rect.y + scrollY,
                width: rect.width,
                height: rect.height,
                text: node.textContent,
              };
            });
          });
        const before = new Map<
          number,
          Awaited<ReturnType<typeof brandGeometry>>
        >();
        await page.setViewportSize(desktopViewports[0]);
        await page.goto("/login?redirect=/account");
        await expect(
          page.getByRole("button", { name: "登录账户", exact: true }),
        ).toBeVisible();
        const brandNode = await brand.elementHandle();
        for (const viewport of desktopViewports) {
          await page.setViewportSize(viewport);
          await expect(brand).toBeVisible();
          before.set(viewport.width, await brandGeometry());
        }
        await page.setViewportSize(desktopViewports[0]);
        await page.screenshot({
          path: info.outputPath("password-desktop.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_ordinary");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "两步验证" }),
        ).toBeVisible();
        await expect(page.getByText("账户密码已验证")).toBeVisible();
        expect(pendingModuleRequestedAt).toBeDefined();
        expect(loginRespondedAt).toBeDefined();
        // Only code is loaded in parallel with the actual password request.
        expect(pendingModuleRequestedAt!).toBeLessThan(loginRespondedAt!);
        await expect(page.getByText("步骤 2 / 2")).toBeVisible();
        await expect(brand).toHaveCount(1);
        expect(
          await brandNode!.evaluate(
            (el) =>
              el.isConnected &&
              el === document.querySelector(".editorial-auth__brand"),
          ),
        ).toBe(true);
        for (const viewport of desktopViewports) {
          await page.setViewportSize(viewport);
          await expect(brand).toBeVisible();
          const actual = await brandGeometry(),
            expected = before.get(viewport.width)!;
          expect(actual.length).toBe(expected.length);
          for (let i = 0; i < actual.length; i++) {
            expect(actual[i].text).toBe(expected[i].text);
            for (const key of ["x", "y", "width", "height"] as const)
              expect(
                Math.abs(actual[i][key] - expected[i][key]),
                `${viewport.width} ${i} ${key}`,
              ).toBeLessThanOrEqual(1);
          }
          await expect(
            page.locator(".editorial-auth__mast--cover"),
          ).toBeVisible();
          await expect(
            page.locator(".editorial-auth__mast--compact"),
          ).toBeHidden();
        }
        await page.setViewportSize(desktopViewports[0]);
        await page.screenshot({
          path: info.outputPath("otp-desktop.png"),
          fullPage: true,
          animations: "disabled",
        });
        const codeInput = page.getByLabel("动态验证码", { exact: true });
        await expect(codeInput).toHaveCount(1);
        await expect(codeInput).toHaveAttribute(
          "autocomplete",
          "one-time-code",
        );
        await expect(codeInput).toHaveAttribute("inputmode", "numeric");
        await expect(page.locator(".auth-otp-slots span")).toHaveCount(6);
        await expect(codeInput).toBeFocused();
        await codeInput.click();
        await codeInput.fill("01 23 45");
        await expect(codeInput).toHaveValue("012345");
        await codeInput.fill("12 34 56");
        await expect(codeInput).toHaveValue("123456");
        await expect(
          page.locator('.auth-otp-slots [data-filled="true"]'),
        ).toHaveCount(6);
        await codeInput.press("End");
        await codeInput.press("Backspace");
        await expect(codeInput).toHaveValue("12345");
        await expect(
          page.getByRole("button", { name: "验证并登录" }),
        ).toBeDisabled();
        await codeInput.clear();

        await expect(
          page.getByText("当前尚未登录", { exact: false }),
        ).toHaveCount(0);
        await expect(page.getByRole("tab", { name: "注册账户" })).toHaveCount(
          0,
        );
        await expect(
          page.getByRole("button", { name: "使用通行密钥登录" }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: /使用恢复代码/ }),
        ).toHaveCount(0);
        expect(cookies.has("__Host-history-session")).toBe(false);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(401);
        const expectSquareSlots = async () => {
          const slots = await page
            .locator(".auth-otp-slots span")
            .evaluateAll((nodes) =>
              nodes.map((node) => {
                const { width, height } = node.getBoundingClientRect();
                return { width, height };
              }),
            );
          console.log(
            `${info.project.name} ${backend} ${page.viewportSize()?.width}: ${slots.map((slot) => `${slot.width.toFixed(2)}×${slot.height.toFixed(2)}`).join(", ")}`,
          );
          expect(slots).toHaveLength(6);
          for (const slot of slots) {
            expect(Math.abs(slot.width - slot.height)).toBeLessThanOrEqual(1);
            expect(slot.width).toBeLessThanOrEqual(53);
          }
          const fieldBox = await page.locator(".auth-otp-field").boundingBox();
          const inputBox = await codeInput.boundingBox();
          expect(fieldBox).not.toBeNull();
          expect(inputBox).not.toBeNull();
          const labelBox = await page
            .locator(".auth-otp-field")
            .locator("..")
            .boundingBox();
          const buttonBox = await page
            .getByRole("button", { name: "验证并登录" })
            .boundingBox();
          expect(Math.abs(fieldBox!.x - labelBox!.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(fieldBox!.x - buttonBox!.x)).toBeLessThanOrEqual(1);
          expect(
            Math.abs(fieldBox!.width - inputBox!.width),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(fieldBox!.height - inputBox!.height),
          ).toBeLessThanOrEqual(1);
        };
        await expectSquareSlots();
        for (const width of [320, 390, 430, 768]) {
          await page.setViewportSize({
            width,
            height: width === 768 ? 1024 : 560,
          });
          await expect(brand).toBeHidden();
          await expect(
            page.locator(".editorial-auth__mast--compact"),
          ).toBeVisible();
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await expectSquareSlots();
          await page
            .locator(".editorial-auth__colophon")
            .scrollIntoViewIfNeeded();
          await expect(page.locator(".editorial-auth__colophon")).toBeVisible();
        }
        await page.setViewportSize({ width: 320, height: 560 });
        await page.screenshot({
          path: info.outputPath("otp-320-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
          path: info.outputPath("pending-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        const valid = await generate({ secret });
        const wrong = (valid[0] === "0" ? "1" : "0") + valid.slice(1);
        await page.getByLabel("动态验证码", { exact: true }).fill(wrong);
        await page.getByRole("button", { name: "验证并登录" }).click();
        await expect(page.getByRole("alert")).toContainText("验证未完成");
        expect(cookies.has("__Host-history-session")).toBe(false);
        const browserRequests: string[] = [];
        let documentRequests = 0;
        page.on("request", (request) => {
          if (request.resourceType() === "document") documentRequests++;
          const path = new URL(request.url()).pathname;
          if (path.startsWith("/api/auth/")) browserRequests.push(path);
        });
        await page.getByLabel("动态验证码", { exact: true }).fill(valid);
        await page.getByRole("button", { name: "验证并登录" }).click();
        await expect(page).toHaveURL(/\/account/);
        await expect(
          page.getByRole("heading", { name: "个人事务中心", exact: true }),
        ).toBeVisible();
        expect(cookies.has("__Host-history-session")).toBe(true);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(200);
        // Site navigation reuses only the freshly verified, epoch-bound identity.
        expect(documentRequests).toBe(0);
        expect(
          browserRequests.filter((path) => path === "/api/auth/me"),
        ).toHaveLength(1);
        await page.setViewportSize({ width: 1440, height: 900 });
        browserRequests.length = 0;
        await page
          .getByRole("navigation", { name: "个人事务分类" })
          .getByRole("link", { name: /账户安全/ })
          .click();
        await expect(page.locator(".security-directory")).toBeVisible();
        await expect(page.getByText("查看会话", { exact: true })).toBeVisible();
        await expect(page.getByText("查看设备", { exact: true })).toBeVisible();
        expect(browserRequests).toEqual(["/api/auth/security"]);
        browserRequests.length = 0;
        await page.locator('[data-security-view="sessions"]').click();
        await expect(page.locator(".security-detail")).toBeVisible();
        await expect
          .poll(() => browserRequests)
          .toEqual(["/api/auth/sessions"]);
        browserRequests.length = 0;
        await page.goBack();
        await expect(page.locator(".security-directory")).toBeVisible();
        expect(browserRequests).toEqual([]);
        await page.locator('[data-security-view="trusted"]').click();
        await expect(page.locator(".security-detail")).toBeVisible();
        await expect
          .poll(() => browserRequests)
          .toEqual(["/api/auth/trusted-devices"]);

        cookies.clear();
        await page.setViewportSize(desktopViewports[0]);
        await page.goto("/login?redirect=/account");
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .waitFor();
        const recoveryBefore = await brandGeometry();
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_recovery");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "两步验证" }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: /使用恢复代码/ }),
        ).toBeVisible();
        await expectSquareSlots();
        expect(await brandGeometry()).toEqual(recoveryBefore);
        await page.screenshot({
          path: info.outputPath("otp-desktop-with-recovery.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.getByRole("button", { name: /恢复代码/ }).click();
        await expect(
          page.getByRole("heading", { name: "使用恢复代码" }),
        ).toBeVisible();
        expect(await brandGeometry()).toEqual(recoveryBefore);
        await page.screenshot({
          path: info.outputPath("recovery-desktop.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole("button", { name: "返回动态验证码" }).click();
        await page.screenshot({
          path: info.outputPath("method-choice-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.getByRole("button", { name: /恢复代码/ }).click();
        await expect(
          page.getByRole("heading", { name: "使用恢复代码" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "返回动态验证码" }).click();
        await expect(
          page.getByRole("heading", { name: "两步验证" }),
        ).toBeVisible();
        await page.getByRole("button", { name: /恢复代码/ }).click();
        await expect(
          page.getByRole("heading", { name: "使用恢复代码" }),
        ).toBeVisible();

        await page.getByLabel("恢复代码", { exact: true }).fill(recovery);
        await page.getByRole("button", { name: "验证并继续" }).click();
        await expect(
          page.getByRole("heading", { name: "重新绑定动态验证码" }),
        ).toBeVisible();
        expect(cookies.has("__Host-history-session")).toBe(false);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(401);
        await page.screenshot({
          path: info.outputPath("recovery-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.getByRole("button", { name: "取消并返回登录" }).click();
        await expect(
          page.getByRole("button", { name: "登录账户", exact: true }),
        ).toBeVisible();
        expect(cookies.has("__Host-history-session")).toBe(false);
        // Both negative and positive ordinary login paths are actual backend
        // outcomes; no recovery button is fabricated from the global capability.
        cookies.clear();
        await page.goto("/login?redirect=/account");
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_staff");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "两步验证" }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: /使用恢复代码/ }),
        ).toHaveCount(0);
        expect(cookies.has("__Host-history-session")).toBe(false);
        await page
          .getByRole("button", { name: "返回登录", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "登录账户", exact: true }),
        ).toBeVisible();
        cookies.clear();

        // A separate legacy password-only account also gets one actual server
        // identity check, without a document reload or any previous identity.
        browserRequests.length = 0;
        documentRequests = 0;
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_password");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await page.waitForURL((url) => url.pathname === "/account");
        await expect(
          page
            .getByRole("navigation", { name: "个人事务分类" })
            .getByText("synthetic_password", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText("synthetic_ordinary", { exact: true }),
        ).toHaveCount(0);
        await expect(
          page.getByText("synthetic_recovery", { exact: true }),
        ).toHaveCount(0);
        expect(documentRequests).toBe(0);
        expect(
          browserRequests.filter((path) => path === "/api/auth/me"),
        ).toHaveLength(1);
        expect(cookies.has("__Host-history-session")).toBe(true);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(200);
      } finally {
        DB.close();
      }
    },
  );
}
