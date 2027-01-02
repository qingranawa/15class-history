import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "otplib";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
const { chromium } = await import(
  process.env.PASSKEY_TEST_PLAYWRIGHT_MODULE ||
    "../frontend/node_modules/playwright/index.mjs"
);
const origin = "https://history.qingran.vip";
const dist = fileURLToPath(new URL("../frontend/dist", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
for (const target of ["worker", "pages"])
  test(`${target}: real isolated router + built account UI continues passkey/TOTP actions`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    assert.ok(existsSync(resolve(dist, "index.html")), "build frontend first");
    const DB = new IsolatedD1();
    const browser = await chromium.launch({
      executablePath: process.env.PASSKEY_TEST_CHROMIUM || undefined,
      headless: true,
    });
    try {
      DB.database.exec(
        readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
      );
      const { hashPassword } = await import(
        target === "worker"
          ? "../worker/src/utils.js"
          : "../functions/_lib/utils.js"
      );
      const password = "synthetic-only-continuity-password";
      DB.database
        .prepare(
          "INSERT INTO users(id,username,role,password_hash) VALUES(1,'synthetic-continuity','user',?)",
        )
        .run(await hashPassword(password));
      for (const stage of ["passkeys", "totp"]) {
        const set = DB.database.prepare(
          "UPDATE system_config SET config_value=? WHERE config_key=?",
        );
        set.run("synthetic-approved", "auth_voluntary_" + stage + "_decision");
        set.run("1", "auth_voluntary_" + stage + "_started");
        set.run("open", "auth_voluntary_" + stage + "_enrollment");
      }
      const env = {
        DB,
        JWT_SECRET: "synthetic-only",
        AUTH_UNIFIED_ENABLED: "false",
        AUTH_PASSKEY_ENABLED: "false",
        AUTH_TOTP_ENABLED: "false",
        AUTH_FACTORS_KEY: "cd".repeat(32),
        CORS_ORIGIN: origin,
      };
      const routeWorker = (await import("../worker/src/index.js")).default;
      const onRequest = (await import("../functions/api/[[path]].js"))
        .onRequest;
      const ctx = {
        waitUntil(promise) {
          void promise.catch(() => {});
        },
      };
      let context = await browser.newContext();
      const seen = [];
      let totpSecret;
      const handleRoute = async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith("/api/")) {
          const method = req.method();
          const headers = await req.allHeaders();
          const body = req.postDataBuffer();
          const request = new Request(req.url(), {
            method,
            headers,
            ...(method !== "GET" && method !== "HEAD" && body ? { body } : {}),
          });
          const response =
            target === "worker"
              ? await routeWorker.fetch(request, env, ctx)
              : await onRequest({
                  request,
                  env,
                  params: { path: url.pathname.slice(5).split("/") },
                  ...ctx,
                });
          const buf = Buffer.from(await response.arrayBuffer());
          seen.push([url.pathname, method, response.status]);
          if (url.pathname === "/api/auth/mfa/totp/setup" && response.ok)
            totpSecret = JSON.parse(buf.toString()).manualKey;
          // HTTP cookies remain browser-managed for every real server response;
          // no token or response payload is logged by this harness.
          const responseHeaders = Object.fromEntries(
            response.headers.entries(),
          );
          delete responseHeaders["set-cookie"];
          for (const cookie of response.headers.getSetCookie()) {
            const first = cookie.split(";", 1)[0];
            const i = first.indexOf("=");
            const name = first.slice(0, i),
              value = first.slice(i + 1);
            if (!value || /Max-Age=0/i.test(cookie)) {
              await context.clearCookies({ name });
              continue;
            }
            await context.addCookies([
              {
                name,
                value,
                url: origin,
                httpOnly: /HttpOnly/i.test(cookie),
                secure: true,
                sameSite: "Lax",
              },
            ]);
          }
          return route.fulfill({
            status: response.status,
            headers: responseHeaders,
            body: buf,
          });
        }
        const file = resolve(dist, "." + decodeURIComponent(url.pathname));
        const staticFile =
          file.startsWith(dist + "/") &&
          existsSync(file) &&
          statSync(file).isFile()
            ? file
            : resolve(dist, "index.html");
        return route.fulfill({
          status: 200,
          contentType: mime[extname(staticFile)] || "application/octet-stream",
          body: readFileSync(staticFile),
        });
      };
      await context.route("**/*", handleRoute);
      let page = await context.newPage();
      await page.goto(origin + "/login");
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const firstAuthenticator = await cdp.send(
        "WebAuthn.addVirtualAuthenticator",
        {
          options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        },
      );
      async function signIn() {
        await page
          .locator('input[name="username"]')
          .fill("synthetic-continuity");
        await page.locator('input[name="password"]').fill(password);
        await page.getByRole("button", { name: "登录账户" }).click();
      }
      await signIn();
      await page.waitForURL((url) => url.pathname !== "/login");
      await page.goto(origin + "/account?tab=security&security=passkeys");
      await page
        .getByRole("button", { name: "添加通行密钥", exact: true })
        .click();
      await page.getByRole("dialog").getByLabel("当前密码").waitFor();
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/reauth/start").length,
        1,
      );
      await page.getByRole("button", { name: "取消身份确认" }).click();
      assert.equal(
        DB.database
          .prepare("SELECT COUNT(*) AS n FROM auth_voluntary_passkeys")
          .get().n,
        0,
      );
      await page
        .getByRole("button", { name: "添加通行密钥", exact: true })
        .click();
      await page.getByRole("dialog").getByLabel("当前密码").fill(password);
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/reauth/start").length,
        2,
      );
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "继续验证", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByText("通行密钥已添加，可选命名")
        .waitFor();
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM auth_voluntary_passkeys WHERE revoked_at IS NULL",
          )
          .get().n,
        1,
      );
      await page.getByRole("dialog").getByLabel("名称").fill("合成通行密钥");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "保存名称", exact: true })
        .click();
      await page.getByText("合成通行密钥", { exact: true }).waitFor();
      assert.equal(
        DB.database
          .prepare(
            "SELECT name FROM auth_voluntary_passkeys WHERE revoked_at IS NULL",
          )
          .get().name,
        "合成通行密钥",
      );
      assert.deepEqual(
        seen
          .filter((v) => v[0] === "/api/auth/passkeys/register/options")
          .map((v) => v[2]),
        [401, 401, 200],
      );
      assert.equal(
        seen.filter(
          (v) => v[0] === "/api/auth/passkeys/register/verify" && v[2] === 201,
        ).length,
        1,
      );
      // Register an independent device; a resident credential already present on
      // the first authenticator must be excluded by the real server options.
      await cdp.send("WebAuthn.removeVirtualAuthenticator", {
        authenticatorId: firstAuthenticator.authenticatorId,
      });
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await page
        .getByRole("button", { name: "添加通行密钥", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByText("通行密钥已添加，可选命名")
        .waitFor();
      await page.getByRole("button", { name: "暂不命名" }).click();
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM auth_voluntary_passkeys WHERE revoked_at IS NULL",
          )
          .get().n,
        2,
      );
      // Move only the synthetic session's proof clock beyond the allowed window.
      t.mock.timers.tick(301000);
      await page.goto(origin + "/account?tab=security&security=totp");
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "开始设置" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "继续验证", exact: true })
        .waitFor();
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/reauth/start").length,
        3,
      );
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/passkeys/reauth/options").length,
        0,
      );
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "继续验证", exact: true })
        .click();
      await page.getByText("步骤 2 / 3：绑定验证器").waitFor();
      assert.ok(totpSecret);
      await page
        .getByRole("dialog")
        .getByLabel("动态验证码")
        .fill(await generate({ secret: totpSecret }));
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "验证并启用", exact: true })
        .click();
      await page.getByText("步骤 3 / 3：保存恢复代码").waitFor();
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM auth_voluntary_totp WHERE revoked_at IS NULL",
          )
          .get().n,
        1,
      );
      assert.ok(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM auth_voluntary_recovery_codes WHERE consumed_at IS NULL",
          )
          .get().n > 0,
      );
      await page.keyboard.press("Escape");
      await page.getByText("步骤 3 / 3：保存恢复代码").waitFor();
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/mfa/totp/enable" && v[2] === 200)
          .length,
        1,
      );
      await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === "/api/auth/sessions/logout",
        ),
        page.getByRole("button", { name: "已保存", exact: true }).click(),
      ]);
      await page.waitForFunction(() => !localStorage.getItem("site_token"));
      await context.close();
      context = await browser.newContext();
      await context.route("**/*", handleRoute);
      page = await context.newPage();
      await page.goto(origin + "/login");
      t.mock.timers.tick(31000);
      await signIn();
      await page
        .locator('input[name="code"]')
        .fill(await generate({ secret: totpSecret }));
      await page
        .getByRole("button", { name: "验证并登录", exact: true })
        .click();
      await page.waitForURL((url) => url.pathname !== "/login");
      assert.equal(
        seen.filter((v) => v[0] === "/api/auth/mfa/totp/verify" && v[2] === 200)
          .length,
        1,
      );
      await context.close();
    } finally {
      await browser.close();
      DB.database.close();
    }
  });
