import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { IsolatedD1 } from "../../tests/helpers/d1-adapter.mjs";

test.use({ trace: "off", screenshot: "off" });
for (const backend of ["Worker", "Pages"] as const) {
  test(`${backend} recent verification uses the real metadata-only proof and original high-risk confirmation`, async ({
    page,
    baseURL,
  }, info) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(10_000);
    const DB = new IsolatedD1({ aggregateChanges: true });
    const origin = "https://history.qingran.vip";
    const local = new URL(baseURL!);
    expect(["127.0.0.1", "localhost"].includes(local.hostname)).toBe(true);
    const cookies = new Map<string, string>();
    let interruptEndResponse = false;
    let recentModuleRequests = 0;
    const env = {
      DB,
      JWT_SECRET: "synthetic-local-only",
      AUTH_UNIFIED_ENABLED: "false",
      AUTH_PASSKEY_ENABLED: "false",
      AUTH_TOTP_ENABLED: "false",
      AUTH_FACTORS_KEY: "ab".repeat(32),
    };
    const seen: Array<{
      path: string;
      method: string;
      status: number;
      purpose?: string;
    }> = [];
    const password = "synthetic-recent-" + randomUUID(),
      key = randomUUID();
    try {
      for (const file of [
        "schema.sql",
        "migration-auth-recent-grants.sql",
        "migration-auth-recent-grant-guards.sql",
      ])
        DB.database.exec(
          readFileSync(
            new URL("../../worker/" + file, import.meta.url),
            "utf8",
          ),
        );
      const { hashPassword } = await import("../../worker/src/utils.js");
      const { default: worker } = await import("../../worker/src/index.js");
      const { onRequest: pages } =
        await import("../../functions/api/[[path]].js");
      const set = DB.database.prepare(
        "UPDATE system_config SET config_value=? WHERE config_key=?",
      );
      set.run("synthetic approved test", "auth_voluntary_passkeys_decision");
      set.run("1", "auth_voluntary_passkeys_started");
      set.run("open", "auth_voluntary_passkeys_enrollment");
      DB.database
        .prepare(
          "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic_recent',?)",
        )
        .run(await hashPassword(password));
      // A synthetic stored metadata row only; no virtual or real authenticator is used in this UI test.
      DB.database
        .prepare(
          "INSERT INTO auth_voluntary_passkeys(id,user_id,credential_id,public_key,device_type,name,created_at) VALUES(?,1,?,'synthetic-fixture','singleDevice','合成通行密钥',?)",
        )
        .run(key, randomUUID(), Math.floor(Date.now() / 1000));
      await page.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== local.origin) return route.abort();
        if (
          /RecentVerificationStatus[-.].*\.(?:js|tsx)(?:$|\?)/.test(
            url.pathname,
          ) ||
          url.pathname.endsWith("/RecentVerificationStatus.tsx")
        )
          recentModuleRequests++;
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const method = req.method(),
          headers = new Headers(await req.allHeaders());
        headers.set("Origin", origin);
        headers.delete("Cookie");
        if (cookies.size)
          headers.set(
            "Cookie",
            [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          );
        const body = req.postData();
        const request = new Request(origin + url.pathname + url.search, {
          method,
          headers,
          ...(body !== null && method !== "GET" && method !== "HEAD"
            ? { body }
            : {}),
        });
        const response =
          backend === "Worker"
            ? await worker.fetch(request, env, { waitUntil() {} })
            : await pages({
                request,
                env,
                params: { path: url.pathname.slice(5).split("/") },
                waitUntil() {},
              });
        for (const cookie of response.headers.getSetCookie()) {
          const first = cookie.split(";")[0],
            index = first.indexOf("="),
            name = first.slice(0, index),
            value = first.slice(index + 1);
          if (value) cookies.set(name, value);
          else cookies.delete(name);
        }
        // Only operation labels/status and the non-sensitive purpose are tracked.
        seen.push({
          path: url.pathname,
          method,
          status: response.status,
          ...(url.pathname === "/api/auth/reauth/start"
            ? { purpose: req.postDataJSON()?.purpose }
            : {}),
        });
        if (
          url.pathname === "/api/auth/recent-verification/end" &&
          interruptEndResponse
        ) {
          interruptEndResponse = false;
          // Simulate transport loss after the real server has handled the explicit end request.
          return route.abort();
        }
        return route.fulfill({
          status: response.status,
          body: await response.text(),
          contentType:
            response.headers.get("content-type") ?? "application/json",
        });
      });
      const count = (path: string, method?: string) =>
        seen.filter((r) => r.path === path && (!method || r.method === method))
          .length;
      const section = page.getByRole("region", {
        name: "近期身份验证",
        exact: true,
      });
      const status = section.getByRole("status");
      const dialog = page.getByRole("dialog");
      async function confirmPassword() {
        await dialog
          .getByRole("button", { name: "账户密码（改用密码）", exact: true })
          .click();
        await dialog.getByLabel("当前密码").fill(password);
        await dialog
          .getByRole("button", { name: "继续验证", exact: true })
          .click();
        await expect(dialog).toBeHidden();
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/login");
      await page.locator('input[name="username"]').fill("synthetic_recent");
      await page.locator('input[name="password"]').fill(password);
      await page.getByRole("button", { name: "登录账户", exact: true }).click();
      await page.waitForURL((url) => url.pathname !== "/login");
      await page.goto("/account?tab=security");
      await expect(
        page.getByRole("button", { name: "确认身份", exact: true }),
      ).toBeVisible();
      await expect(section).toHaveCount(0);
      expect(count("/api/auth/recent-verification")).toBe(0);
      expect(recentModuleRequests).toBe(0);
      set.run("1", "auth_recent_verification_enabled");
      await page.goto("/account?tab=security&security=sessions");
      await expect(
        page.getByRole("heading", { name: "登录会话", exact: true }),
      ).toBeVisible();
      expect(count("/api/auth/recent-verification")).toBe(0);
      expect(recentModuleRequests).toBe(0);
      await page.goto("/account?tab=security");
      await expect(status).toHaveText("未验证");
      expect(recentModuleRequests).toBeGreaterThan(0);
      await section
        .getByRole("button", { name: "确认身份", exact: true })
        .click();
      await confirmPassword();
      await expect(status).toHaveText("已验证");
      expect(
        seen.filter((r) => r.path === "/api/auth/reauth/start").at(-1)?.purpose,
      ).toBe("account_metadata");
      const clock = section.locator("time");
      await expect(clock).toHaveText(/^\d{2}:\d{2}$/);
      const firstClock = await clock.textContent(),
        gets = count("/api/auth/recent-verification", "GET");
      await expect(clock).not.toHaveText(firstClock!);
      expect(count("/api/auth/recent-verification", "GET")).toBe(gets);
      // Directory screenshots have no input secrets. Themes and narrow viewports
      // use the same actual server-confirmed state.
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 900 });
          await expect(section).toBeVisible();
          const box = await section.boundingBox(),
            action = await section
              .getByRole("button", { name: "结束验证", exact: true })
              .boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
          expect(action!.height).toBeGreaterThanOrEqual(44);
          if (width !== 320)
            await section.screenshot({
              path: info.outputPath(
                `recent-status-${colorScheme}-${width}.png`,
              ),
              animations: "disabled",
            });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("link", { name: /通行密钥/ }).click();
      await expect(status).toHaveText("已验证");
      await page.getByRole("button", { name: "重命名", exact: true }).click();
      await dialog.getByLabel("名称").fill("合成名称已修改");
      const startBefore = count("/api/auth/reauth/start"),
        path = "/api/auth/passkeys/" + key;
      await dialog
        .getByRole("button", { name: "保存名称", exact: true })
        .click();
      await expect(
        page.getByText("合成名称已修改", { exact: true }),
      ).toBeVisible();
      expect(count(path, "PUT")).toBe(1);
      expect(count("/api/auth/reauth/start")).toBe(startBefore);
      // A real server denial for credential enrollment must request its original independent purpose.
      await page
        .getByRole("button", { name: "添加通行密钥", exact: true })
        .click();
      await expect(
        dialog.getByRole("button", { name: "继续验证", exact: true }),
      ).toBeVisible();
      expect(
        seen.filter((r) => r.path === "/api/auth/reauth/start").at(-1)?.purpose,
      ).toBe("credential_change");
      await dialog
        .getByRole("button", { name: "取消身份确认", exact: true })
        .click();
      await expect(dialog).toBeHidden();
      interruptEndResponse = true;
      await section
        .getByRole("button", { name: "结束验证", exact: true })
        .click();
      await expect(status).toHaveText("状态待确认");
      await expect(section.getByRole("alert")).toContainText("未能确认已结束");
      expect(count("/api/auth/recent-verification/end", "POST")).toBe(1);
      await section
        .getByRole("button", { name: "重新读取", exact: true })
        .click();
      await expect(status).toHaveText("已结束");
      expect(count("/api/auth/recent-verification/end", "POST")).toBe(1);
      await expect(
        page.getByRole("button", { name: "重命名", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "重命名", exact: true }).click();
      await dialog.getByLabel("名称").fill("合成再次修改");
      await dialog
        .getByRole("button", { name: "保存名称", exact: true })
        .click();
      await confirmPassword();
      await expect(
        page.getByText("合成再次修改", { exact: true }),
      ).toBeVisible();
      expect(
        seen
          .filter((r) => r.path === path && r.method === "PUT")
          .map((r) => r.status),
      ).toEqual([200, 401, 200]);
      await expect(status).toHaveText("已验证");
      await section
        .getByRole("button", { name: "结束验证", exact: true })
        .click();
      await expect(status).toHaveText("已结束");
      expect(count("/api/auth/recent-verification/end", "POST")).toBe(2);
      await section
        .getByRole("button", { name: "重新验证", exact: true })
        .click();
      await confirmPassword();
      await expect(status).toHaveText("已验证");
      // Model a genuinely expired stored proof in this isolated DB; do not fake a UI status.
      const expired = Math.floor(Date.now() / 1000);
      DB.database
        .prepare(
          "UPDATE auth_recent_grants SET verified_at=?,expires_at=? WHERE user_id=1 AND status='active'",
        )
        .run(expired - 900, expired);
      await page.reload();
      await expect(status).toHaveText("已过期");
      await expect(
        section.getByRole("button", { name: "重新验证", exact: true }),
      ).toBeEnabled();
      set.run("0", "auth_recent_verification_enabled");
      const defaultGets = count("/api/auth/recent-verification");
      await page.reload();
      await expect(
        page.getByRole("button", { name: "重命名", exact: true }),
      ).toBeVisible();
      await expect(section).toHaveCount(0);
      expect(count("/api/auth/recent-verification")).toBe(defaultGets);
    } finally {
      await page.close();
      DB.close();
    }
  });
}
