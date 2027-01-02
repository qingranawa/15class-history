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
            "INSERT INTO users(id,username,password_hash,role) VALUES(81,'synthetic_ordinary',?,'user'),(82,'synthetic_recovery',?,'user')",
          )
          .run(await hashPassword(password), await hashPassword(password));
        for (const id of [81, 82])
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
        await page.setViewportSize({ width: 320, height: 560 });
        await page.goto("/login?redirect=/account");
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_ordinary");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "输入动态验证码" }),
        ).toBeVisible();
        await expect(page.getByText("第一阶段已通过")).toBeVisible();
        await expect(
          page.getByText("当前尚未登录", { exact: false }),
        ).toHaveCount(0);
        await expect(page.getByRole("tab", { name: "注册账户" })).toHaveCount(
          0,
        );
        await expect(
          page.getByRole("button", { name: "使用通行密钥登录" }),
        ).toHaveCount(0);
        expect(cookies.has("__Host-history-session")).toBe(false);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(401);
        for (const width of [320, 390, 430]) {
          await page.setViewportSize({ width, height: 560 });
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await page
            .locator(".editorial-auth__colophon")
            .scrollIntoViewIfNeeded();
          await expect(page.locator(".editorial-auth__colophon")).toBeVisible();
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
          path: info.outputPath("pending-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        const valid = await generate({ secret });
        const wrong = (valid[0] === "0" ? "1" : "0") + valid.slice(1);
        await page.getByLabel("动态验证码", { exact: true }).fill(wrong);
        await page.getByRole("button", { name: "继续验证" }).click();
        await expect(page.getByRole("alert")).toContainText("验证未完成");
        expect(cookies.has("__Host-history-session")).toBe(false);
        await page.getByLabel("动态验证码", { exact: true }).fill(valid);
        await page.getByRole("button", { name: "继续验证" }).click();
        await expect(page).toHaveURL(/\/account/);
        expect(cookies.has("__Host-history-session")).toBe(true);
        expect((await dispatch("/api/auth/me", "GET")).status).toBe(200);

        cookies.clear();
        await page.goto("/login?redirect=/account");
        await page
          .getByLabel("用户名", { exact: true })
          .fill("synthetic_recovery");
        await page.getByLabel("密码", { exact: true }).fill(password);
        await page
          .getByRole("button", { name: "登录账户", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "输入动态验证码" }),
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath("method-choice-mobile.png"),
          fullPage: true,
          animations: "disabled",
        });
        await page.getByRole("button", { name: /恢复代码/ }).click();
        await expect(
          page.getByRole("heading", { name: "使用恢复代码" }),
        ).toBeVisible();
        await page.getByLabel("恢复代码", { exact: true }).fill(recovery);
        await page.getByRole("button", { name: "继续验证" }).click();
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
      } finally {
        DB.close();
      }
    },
  );
}
